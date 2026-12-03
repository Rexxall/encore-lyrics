// Record the README demo (the lower two thirds of the player, where the lyrics sit): a concert plays with Encore's overlay while the video picture itself is hidden,
// so only Encore's own drawing is on screen. Frames come from a CDP screencast at 2x device pixels and are
// assembled by ffmpeg into a high-bitrate H.264 MP4 plus a poster PNG.
//
// usage: ENCORE_PORT=8796 [SIZE=1.4] node demo.mjs VIDEO_ID OUT_DIR "t0:seconds,t0:seconds,..."
//   each "t0:seconds" is one segment: start playing at t0 (video seconds) and keep it for that long.
//   The server must already have a finished result for VIDEO_ID (open the video once, or run encore-run).
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const [vid, outDir, spec] = process.argv.slice(2);
const W = +(process.env.W || 1280), H = +(process.env.H || 720), FPS = 30;
// page.waitForFunction trips over YouTube's Trusted Types policy in headless mode: poll with evaluate instead
async function until(page, fn, timeout = 30000, arg) {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(250))
    if (await page.evaluate(fn, arg).catch(() => false)) return true;
  return false;
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
setTimeout(() => { console.error("demo: gave up after 10 minutes"); process.exit(2); }, 600000).unref();
const segs = spec.split(",").map((s) => s.split(":").map(Number));
fs.mkdirSync(outDir, { recursive: true });

// the extension, pointed at whichever port the server runs on
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "encore-demo-"));
const ext = path.join(tmp, "ext");
fs.cpSync(path.resolve(import.meta.dirname, "../../extension"), ext, { recursive: true });
const bg = path.join(ext, "background.js");
fs.writeFileSync(bg, fs.readFileSync(bg, "utf8").replace("127.0.0.1:8796", `127.0.0.1:${process.env.ENCORE_PORT || 8796}`));

const ctx = await chromium.launchPersistentContext(path.join(tmp, "prof"), {
  // the new headless mode runs extensions and keeps the recording off the screen
  headless: true, channel: "chromium", viewport: null, colorScheme: "dark", locale: "zh-CN",
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio",
    // no viewport emulation: the screencast grabs the real window surface, and headless Chromium still reserves
    // 139 px of window height for browser UI it doesn't draw, so the window is sized to leave a W x H page
    `--window-size=${W},${H + 139}`, "--force-device-scale-factor=2"],
});
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
await sw.evaluate((size) => chrome.storage.local.set({ mode: "overlay", pos: "low", autoOn: true, size }), +(process.env.SIZE || 1.4));
const page = ctx.pages()[0] || (await ctx.newPage());
log("extension ready");
const inner = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
if (inner[0] !== W || inner[1] !== H || inner[2] !== 2) throw new Error(`page is ${inner.join("x")}, expected ${W}x${H}@2`);

// YouTube stops buffering after an in-page seek in headless mode, so every segment opens its own ?t= URL
async function openAt(t0) {
  await page.goto(`https://www.youtube.com/watch?v=${vid}&t=${t0}s`, { waitUntil: "domcontentloaded" });
  const reject = page.locator('button:has-text("Reject all"), button:has-text("全部拒绝")');
  if (await reject.count()) await reject.first().click().catch(() => {});
  await page.waitForSelector("#movie_player video", { timeout: 30000 });
  for (let i = 0; i < 30; i++) {  // let any pre-roll ad finish or skip it
    const ad = await page.evaluate(() => document.querySelector("#movie_player")?.classList.contains("ad-showing"));
    if (!ad) break;
    await page.locator(".ytp-skip-ad-button, .ytp-ad-skip-button-modern").click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (!(await until(page, () => !!document.getElementById("encore-overlay"), 60000)))
    throw new Error("no Encore overlay: is the server running with a result for this video?");
  // hide the video picture and every piece of YouTube's own UI; keep a dark stage behind Encore's overlay
  await page.addStyleTag({ content: `
    #movie_player video, .html5-video-container, .ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top,
    .ytp-gradient-bottom, .ytp-ce-element, .ytp-paid-content-overlay, .ytp-spinner, .ytp-cued-thumbnail-overlay,
    .ytp-pause-overlay, .ytp-watermark, .ytp-iv-player-content, .ytp-caption-window-container, .ytp-bezel,
    .ytp-tooltip, .ytp-autonav-endscreen-countdown-overlay, .ytp-suggested-action { opacity: 0 !important; }
    #movie_player { background: radial-gradient(120% 90% at 50% 115%, #12302d 0%, #0b1213 45%, #07090a 100%) !important;
      cursor: none !important; position: fixed !important; inset: 0 !important; width: 100vw !important;
      height: 100vh !important; z-index: 2147483000 !important; }
    ytd-app { overflow: hidden !important; visibility: hidden !important; }
    html, body { background: #07090a !important; }
    #movie_player { visibility: visible !important; }
    /* YouTube re-stacks the video above later children; hiding it outright keeps Encore's overlay on top */
    #movie_player video, .html5-video-container { visibility: hidden !important; }
    #encore-overlay { z-index: 2147483647 !important; }` });
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.mouse.move(W - 2, H - 2);
  await page.evaluate(() => document.querySelector("#movie_player video").play().catch(() => {}));
  // wait until the video really advances, then give the overlay a moment to catch up
  const p0 = await page.evaluate(() => document.querySelector("#movie_player video").currentTime);
  if (!(await until(page, (p) => document.querySelector("#movie_player video").currentTime > p + 1.5, 60000, p0)))
    throw new Error(`video does not play at ${t0}s`);
  await page.waitForTimeout(1200);
}

const cdp = await ctx.newCDPSession(page);
const frames = [];  // [timestamp seconds, file]
let rec = false, n = 0;
cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  if (!rec) return;
  const f = path.join(tmp, `f${String(n++).padStart(6, "0")}.jpg`);
  fs.writeFileSync(f, Buffer.from(data, "base64"));
  frames.at(-1).push([metadata.timestamp, f]);
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: W * 2, maxHeight: H * 2, everyNthFrame: 1 });

for (const [t0, len] of segs) {
  await openAt(t0);
  log(`segment at ${t0}s playing`);

  frames.push([]);
  rec = true;
  // nudge the compositor every frame so the screencast keeps a steady rate even when nothing moves
  await page.evaluate(() => { const d = document.createElement("i"); d.id = "tick";
    d.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;background:#07090a;z-index:2147483647";
    document.getElementById("movie_player").append(d);
    window.__t = setInterval(() => (d.style.transform = `translateX(${Math.random()}px)`), 16); });
  await page.waitForTimeout(len * 1000);

  rec = false;
  await page.evaluate(() => clearInterval(window.__t));
}
await cdp.send("Page.stopScreencast");

// resample every segment to a constant 30 fps, fade each one in and out, and join them
const parts = [];
segs.forEach(([, len], k) => {
  const fr = frames[k];
  if (!fr.length) throw new Error(`segment ${k}: no frames captured`);
  const t0 = fr[0][0];
  const list = path.join(tmp, `seg${k}.txt`);
  const lines = [];
  for (let i = 0; i < fr.length; i++) {
    const d = i + 1 < fr.length ? fr[i + 1][0] - fr[i][0] : 1 / FPS;
    lines.push(`file '${fr[i][1]}'`, `duration ${d.toFixed(4)}`);
  }
  lines.push(`file '${fr.at(-1)[1]}'`);
  fs.writeFileSync(list, lines.join("\n"));
  const dur = Math.min(len, fr.at(-1)[0] - t0);
  const out = path.join(tmp, `seg${k}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list,
    "-vf", `fps=${FPS},scale=${W * 2}:${H * 2}:flags=lanczos,crop=iw:ih*2/3:0:ih/3,fade=t=in:st=0:d=0.35,fade=t=out:st=${(dur - 0.45).toFixed(2)}:d=0.45,format=yuv420p`,
    "-t", dur.toFixed(2), "-c:v", "libx264", "-preset", "slow", "-crf", "12", "-tune", "animation", out]);
  parts.push(out);
  console.log(`segment ${k}: ${fr.length} frames over ${dur.toFixed(1)} s (${(fr.length / dur).toFixed(1)} fps captured)`);
});
const joined = path.join(tmp, "parts.txt");
fs.writeFileSync(joined, parts.map((p) => `file '${p}'`).join("\n"));
const mp4 = path.join(outDir, "demo.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", joined, "-c", "copy", "-movflags", "+faststart", mp4]);
console.log("saved", mp4);

await ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
