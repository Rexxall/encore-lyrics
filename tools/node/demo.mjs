// Record the README demo: a few short clips on real YouTube watch pages, each a line or two of a song in a
// different language, joined into one MP4. A clip can open with the cursor clicking Encore's ticket button
// (lyrics start switched off) and can show the toolbar popup over the page. Frames come from a CDP screencast
// at 2x device pixels; ffmpeg resamples each clip to 30 fps, fades it, and joins them at high bitrate.
//
// usage: ENCORE_PORT=8797 node demo.mjs OUT_DIR CLIP [CLIP ...]
//   CLIP = VIDEO_ID@START+SECONDS[:click][:popup][:high]   e.g. vU1nGlp5XWw@152+8:click
//   :high raises the lyrics, for videos with subtitles burned into the picture
//   START is where playback begins (video seconds). The server must already hold a finished result for every
//   video (run encore-run VIDEO_ID first). Use videos whose licence allows reuse and credit them in the README.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const [outDir, ...specs] = process.argv.slice(2);
const W = 1280, H = 720, FPS = 30;
const clips = specs.map((s) => {
  const m = s.match(/^([\w-]{11})@([\d.]+)\+([\d.]+)((?::\w+)*)$/);
  if (!m) throw new Error(`bad clip: ${s}`);
  return { vid: m[1], start: +m[2], len: +m[3], click: m[4].includes(":click"), popup: m[4].includes(":popup"), high: m[4].includes(":high") };
});
async function until(page, fn, timeout = 30000, arg) {  // waitForFunction trips over YouTube's Trusted Types
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(250))
    if (await page.evaluate(fn, arg).catch(() => false)) return true;
  return false;
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
setTimeout(() => { console.error("demo: gave up after 15 minutes"); process.exit(2); }, 900000).unref();
fs.mkdirSync(outDir, { recursive: true });

// a copy of the extension: pointed at the server's port, and with the popup frameable so a clip can show it
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "encore-demo-"));
const ext = path.join(tmp, "ext");
fs.cpSync(path.resolve(import.meta.dirname, "../../extension"), ext, { recursive: true });
const bg = path.join(ext, "background.js");
fs.writeFileSync(bg, fs.readFileSync(bg, "utf8").replace("127.0.0.1:8796", `127.0.0.1:${process.env.ENCORE_PORT || 8796}`));
const i18 = path.join(ext, "i18n.js");  // the README is English: the popup too, whatever this Mac's language is
fs.writeFileSync(i18, fs.readFileSync(i18, "utf8").replace(/const zh = [^;]+;/, "const zh = false;"));
const mf = path.join(ext, "manifest.json"), man = JSON.parse(fs.readFileSync(mf, "utf8"));
man.web_accessible_resources = [{ resources: ["popup.html", "popup.css", "popup.js", "i18n.js"], matches: ["https://www.youtube.com/*"] }];
fs.writeFileSync(mf, JSON.stringify(man));

// the system's Google Chrome, headless (no window), with the extension loaded over the debugging port
const port = +(process.env.DEMO_PORT || 9391);
execFileSync("open", ["-g", "-j", "-n", "-a", "Google Chrome", "--args", "--headless=new", `--user-data-dir=${path.join(tmp, "prof")}`,
  `--remote-debugging-port=${port}`, "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--lang=en-US", `--window-size=${W},${H + 87}`, "--force-device-scale-factor=2",
  "--force-dark-mode", "--disable-gpu", "about:blank"]);
let browser;
for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise((r) => setTimeout(r, 500)); } }
if (!browser) throw new Error("Chrome did not open its debugging port");
const { id: extId } = await (await browser.newBrowserCDPSession()).send("Extensions.loadUnpacked", { path: ext });
const ctx = browser.contexts()[0];
await new Promise((r) => setTimeout(r, 1500));
const sw = ctx.serviceWorkers().find((w) => w.url().includes(extId)) || (await ctx.waitForEvent("serviceworker"));
const page = await ctx.newPage();
await (await ctx.newCDPSession(page)).send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
await (await ctx.newCDPSession(page)).send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
const inner = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
if (inner[0] !== W || inner[1] !== H || inner[2] !== 2) throw new Error(`page is ${inner.join("x")}, expected ${W}x${H}@2`);

const cdp = await ctx.newCDPSession(page);
let frames = null, n = 0;  // frames of the clip being recorded, or null between clips
cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  if (!frames) return;
  const f = path.join(tmp, `f${String(n++).padStart(6, "0")}.jpg`);
  fs.writeFileSync(f, Buffer.from(data, "base64"));
  frames.push([metadata.timestamp, f]);
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: W * 2, maxHeight: H * 2, everyNthFrame: 1 });

// headless draws no pointer: a drawn one follows every move, with a ring on each click
let cur = [W * 0.6, H * 0.4];
const placeCursor = () => page.evaluate(([x, y]) => { const c = document.getElementById("demo-cursor"); c.style.left = x + "px"; c.style.top = y + "px"; }, cur);
async function addCursor() {
  await page.evaluate(() => {
    const c = document.createElement("div"); c.id = "demo-cursor";
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    for (const [k, v] of [["width", 22], ["height", 30], ["viewBox", "0 0 22 30"]]) svg.setAttribute(k, v);
    for (const [k, v] of [["d", "M2 2 L2 24 L8 18.5 L12.5 28 L16 26.4 L11.6 17.2 L19.5 17.2 Z"], ["fill", "#fff"], ["stroke", "#000"],
      ["stroke-width", 1.6], ["stroke-linejoin", "round"]]) p.setAttribute(k, v);
    svg.append(p); c.append(svg);
    c.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-2px,-2px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.5))";
    document.documentElement.append(c);
    window.__ring = (x, y) => { const r = document.createElement("div");
      r.style.cssText = `position:fixed;left:${x - 18}px;top:${y - 18}px;width:36px;height:36px;border-radius:50%;z-index:2147483646;
        pointer-events:none;border:2px solid rgba(255,255,255,.9);transform:scale(.3);opacity:1;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .45s`;
      document.documentElement.append(r); requestAnimationFrame(() => { r.style.transform = "scale(1)"; r.style.opacity = "0"; });
      setTimeout(() => r.remove(), 600); };
    // keep the compositor producing frames at a steady rate even when nothing on the page moves
    const d = document.createElement("i");
    d.style.cssText = "position:fixed;left:0;bottom:0;width:2px;height:2px;background:transparent;z-index:2147483647";
    document.documentElement.append(d); setInterval(() => (d.style.transform = `translateX(${Math.random()}px)`), 16);
  });
  await placeCursor();
}
async function moveTo(x, y, ms = 700) {  // eased glide; the real mouse moves too, so hover states respond
  const [x0, y0] = cur, steps = Math.max(8, Math.round(ms / 24));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    cur = [x0 + (x - x0) * e, y0 + (y - y0) * e];
    await page.mouse.move(...cur);
    await placeCursor();
  }
}
async function click() { await page.evaluate(([a, b]) => window.__ring(a, b), cur); await page.mouse.click(...cur); }

async function record(c, k) {
  await sw.evaluate((c) => chrome.storage.local.set({ mode: "overlay", pos: c.high ? "high" : "low", autoOn: !c.click, size: 1.15, kana: "on" }), c);
  await page.goto(`https://www.youtube.com/watch?v=${c.vid}&t=${Math.floor(c.start)}s`, { waitUntil: "domcontentloaded" });
  const reject = page.locator('button:has-text("Reject all")');
  if (await reject.count()) await reject.first().click().catch(() => {});
  await page.waitForSelector("#movie_player video", { timeout: 30000 });
  for (let i = 0; i < 30; i++) {  // let a pre-roll ad finish or skip it
    if (!(await page.evaluate(() => document.querySelector("#movie_player")?.classList.contains("ad-showing")))) break;
    await page.locator(".ytp-skip-ad-button, .ytp-ad-skip-button-modern").click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (!(await until(page, () => !!document.querySelector(".encore-btn"), 60000))) throw new Error(`${c.vid}: no Encore button`);
  for (let i = 0; i < 10 && !(await page.evaluate(() => document.querySelector("ytd-watch-flexy")?.hasAttribute("theater"))); i++) {
    await page.locator("#movie_player").hover().catch(() => {});  // theater mode: a wide player
    await page.keyboard.press("t");
    await page.waitForTimeout(800);
  }
  // YouTube's end cards, info cards, promo pop-ups and paid-promotion badge are not part of what is being shown
  await page.addStyleTag({ content: `.ytp-ce-element, .ytp-paid-content-overlay, .ytp-suggested-action, .ytp-cards-teaser,
    .ytp-pause-overlay, .ytp-chrome-top, ytd-mealbar-promo-renderer, tp-yt-paper-dialog, ytd-popup-container { display: none !important; } html { scrollbar-width: none; }` });
  await page.evaluate(() => document.querySelector("#movie_player video").play().catch(() => {}));
  const p0 = await page.evaluate(() => document.querySelector("#movie_player video").currentTime);
  if (!(await until(page, (p) => document.querySelector("#movie_player video").currentTime > p + 1, 60000, p0)))
    throw new Error(`${c.vid}: video does not play`);
  await page.evaluate(() => document.querySelector("#movie_player video").pause());
  if (!c.click && !(await until(page, () => !!document.querySelector("#encore-overlay"), 20000))) throw new Error(`${c.vid}: no lyrics`);
  await page.waitForTimeout(1500);  // let the overlay settle on the current line
  await addCursor();
  if (!c.click && !c.popup) {  // nothing to point at: no cursor, and the real mouse parked off the player
    await page.evaluate(() => (document.getElementById("demo-cursor").style.display = "none"));
    await page.mouse.move(W - 4, H - 4);
  } else await page.mouse.move(...cur);

  let popUrl, popH;
  if (c.popup) {  // measured first in its own tab, then framed over the page's top right as the toolbar shows it
    const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.id);
    popUrl = `chrome-extension://${extId}/popup.html?tab=${tabId}`;
    const probe = await ctx.newPage();
    await probe.goto(popUrl);
    await probe.waitForTimeout(1500);
    popH = Math.min(H - 24, 2 + await probe.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height)));
    await probe.close();
    await page.bringToFront();
  }

  frames = [];
  await page.evaluate(() => document.querySelector("#movie_player video").play());
  const t0 = Date.now(), at = (s) => page.waitForTimeout(Math.max(0, t0 + s * 1000 - Date.now()));
  if (c.click) {
    await at(0.4);
    const b = await page.locator(".encore-btn").boundingBox();
    await moveTo(b.x + b.width / 2, b.y + b.height / 2, 1000);
    await at(1.8);
    await click();
    await at(2.6);
    await moveTo(W * 0.66, H * 0.3, 800);  // off the controls so they fade out
  }
  if (c.popup) {
    await at(0.8);
    await moveTo(W - 60, 14, 800);
    await page.evaluate(([src, h]) => { const f = document.createElement("iframe"); f.id = "demo-popup"; f.src = src;
      f.style.cssText = `position:fixed;top:10px;right:12px;width:300px;height:${h}px;border:0;border-radius:12px;z-index:2147483645;
        box-shadow:0 12px 40px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08);background:#1c1d1f;opacity:0;transform:translateY(-6px) scale(.98);
        transform-origin:top right;transition:opacity .18s ease-out,transform .22s cubic-bezier(.2,.8,.2,1)`;
      document.documentElement.append(f); f.onload = () => setTimeout(() => { f.style.opacity = 1; f.style.transform = "none"; }, 120); }, [popUrl, popH]);
    // in the popup: drag the lyrics on the video frame up, and the page's lyrics follow
    const box = (sel) => page.frameLocator("#demo-popup").locator(sel).boundingBox({ timeout: 10000 });
    await at(2.4);
    let b = await box("#pv");
    await moveTo(b.x + b.width / 2, b.y + b.height / 2, 800);
    await at(3.6);
    await page.mouse.down();
    await moveTo(b.x + b.width / 2, b.y + b.height / 2 - 30, 1100);
    await page.mouse.up();
    if (process.env.DEMO_DEBUG) log("after move drag", JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(["pos", "size"]))), JSON.stringify(b));
    await at(5.2);
    await moveTo(W * 0.36, H * 0.62, 1000);  // over to the page, where the lyrics just moved up
  }
  await at(c.len);
  const fr = frames;
  frames = null;
  log(`clip ${k} ${c.vid}: ${fr.length} frames`);
  return fr;
}

const parts = [];
for (const [k, c] of clips.entries()) {
  const fr = (await record(c, k)).sort((a, b) => a[0] - b[0]);  // acks are async, so frames can land out of order
  const list = path.join(tmp, `clip${k}.txt`), lines = [];
  for (let i = 0; i < fr.length; i++) {
    const d = i + 1 < fr.length ? fr[i + 1][0] - fr[i][0] : 1 / FPS;
    lines.push(`file '${fr[i][1]}'`, `duration ${Math.max(d, 0.001).toFixed(4)}`);
  }
  lines.push(`file '${fr.at(-1)[1]}'`);
  fs.writeFileSync(list, lines.join("\n"));
  const dur = Math.min(c.len, fr.at(-1)[0] - fr[0][0]), out = path.join(tmp, `clip${k}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list,
    "-vf", `fps=${FPS},scale=${W * 2}:${H * 2}:flags=lanczos,fade=t=in:st=0:d=0.3,fade=t=out:st=${(dur - 0.35).toFixed(2)}:d=0.35,format=yuv420p`,
    "-t", dur.toFixed(2), "-c:v", "libx264", "-preset", "slow", "-crf", "14", out]);
  parts.push(out);
}
await cdp.send("Page.stopScreencast");
const joined = path.join(tmp, "parts.txt");
fs.writeFileSync(joined, parts.map((p) => `file '${p}'`).join("\n"));
const mp4 = path.join(outDir, "demo.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", joined, "-c", "copy", "-movflags", "+faststart", mp4]);
console.log("saved", mp4);
await browser.close().catch(() => {});
try { execFileSync("pkill", ["-f", tmp]); } catch {}
fs.rmSync(tmp, { recursive: true, force: true });
