// Load the unpacked extension into Playwright's Chromium, open a YouTube video, seek, and screenshot at 2x.
// usage: node shot.mjs VIDEO_ID SECONDS OUT.png [mode=overlay|side|fullscreen] [width=1440] [height=900] [dark=1]
import { chromium } from "playwright";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const [vid, sec, out, mode = "overlay", W = "1440", H = "900", dark = "1"] = process.argv.slice(2);
const ext = path.resolve(import.meta.dirname, "../../extension");
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "encore-prof-"));
const ctx = await chromium.launchPersistentContext(prof, {
  headless: false,
  viewport: { width: +W, height: +H },
  deviceScaleFactor: 2,
  colorScheme: dark === "1" ? "dark" : "light",
  locale: "zh-CN",
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
await sw.evaluate(([m, p, a]) => chrome.storage.local.set({ mode: m, pos: p, ...(a ? { autoOn: true, nextUp: "on" } : {}) }), [mode, process.env.POS || "low", !!process.env.AUTO]);
const page = ctx.pages()[0] || (await ctx.newPage());
await page.goto(`https://www.youtube.com/watch?v=${vid}${process.env.LIST ? `&list=RD${vid}` : ""}`, { waitUntil: "domcontentloaded" });
// decline the consent wall if it shows up (EU-style), choose the non-essential "reject"
const reject = page.locator('button:has-text("Reject all"), button:has-text("全部拒绝")');
if (await reject.count()) await reject.first().click().catch(() => {});
await page.waitForSelector("#movie_player video", { timeout: 30000 });
await page.waitForTimeout(2500);
// skip ads if any
for (let i = 0; i < 20; i++) {
  const ad = await page.evaluate(() => document.querySelector("#movie_player")?.classList.contains("ad-showing"));
  if (!ad) break;
  await page.locator(".ytp-skip-ad-button, .ytp-ad-skip-button-modern").click({ timeout: 1000 }).catch(() => {});
  await page.waitForTimeout(1500);
}
if (process.env.CLICK) { await page.waitForSelector(".encore-btn", { timeout: 30000 }); await page.waitForTimeout(3000); await page.evaluate(() => document.querySelector(".encore-btn").click()); }
await page.waitForFunction(() => !!document.getElementById("encore-overlay"), null, { timeout: 30000 });
if (process.env.CC) await page.evaluate(() => document.getElementById("movie_player").toggleSubtitlesOn?.() ?? document.querySelector(".ytp-subtitles-button")?.click());
await page.evaluate((t) => { const v = document.querySelector("#movie_player video"); v.currentTime = +t; v.play(); }, sec);
await page.waitForFunction(() => { const v = document.querySelector("#movie_player video"); return v.readyState >= 3 && !v.seeking && !document.getElementById("movie_player").classList.contains("buffering-mode"); }, null, { timeout: 45000 }).catch(() => {});
await page.waitForTimeout(2200);
if (mode === "fullscreen" || process.env.FS) {
  await page.evaluate(() => document.getElementById("movie_player").requestFullscreen().catch(() => {}));
  await page.waitForTimeout(1500);
  // entering fullscreen takes a moment; seek again so every direction shows the same line
  await page.evaluate((t) => { const v = document.querySelector("#movie_player video"); v.currentTime = +t; }, sec);
  await page.waitForFunction(() => { const v = document.querySelector("#movie_player video"); return v.readyState >= 3 && !v.seeking; }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(600);
}
if (process.env.PAUSE !== "0") await page.evaluate(() => document.querySelector("#movie_player video").pause());
await page.mouse.move(5, 5);
await page.waitForTimeout(process.env.WAIT ? +process.env.WAIT : 3500); // let controls auto-hide
const clip = process.env.CLIP === "side" ? await page.locator("#encore-side").boundingBox() : process.env.CLIP === "player"
  ? await page.locator("#movie_player").boundingBox()
  : undefined;
if (process.env.LONGTITLE) await page.evaluate(() => {
  const long = "Everything Matters (feat. Pomme) [Live from the Very Long Festival Name Session, Remastered 2026]";
  const r = document.getElementById("encore-overlay")?.shadowRoot;
  if (r) { const s = r.querySelector(".song"); s.replaceChildren(Object.assign(document.createElement("span"), { textContent: long + " · AURORA" })); s.classList.add("show"); }
  const sr = document.getElementById("encore-side")?.shadowRoot;
  if (sr) { sr.querySelector(".ttl span").textContent = long + " · AURORA"; const g = sr.querySelector(".sg"); if (g) g.firstChild.textContent = long; }
});
if (process.env.LONG) await page.evaluate(() => {
  const r = document.getElementById("encore-overlay").shadowRoot;
  r.querySelector(".tr").replaceChildren(...["你可曾拿战场上的一个龙套角色，","换来牢笼里的主角，","还以为自己终于分清了天堂和地狱、","晴空和苦痛"].map(t=>Object.assign(document.createElement("span"),{className:"ph",textContent:t}))); void "拿战场上的一个龙套角色，换来牢笼里的主角，还以为自己终于分清了天堂和地狱、晴空和苦痛";
  r.querySelector(".orig").textContent = "And did you exchange a walk-on part in the war for a lead role in a cage, thinking you could finally tell heaven from hell";
  r.querySelector(".tr").style.display = ""; r.querySelector(".line").classList.remove("solo", "out");
});
if (process.env.DEBUG) console.log(await page.evaluate(() => JSON.stringify({side: !!document.getElementById("encore-side"), inDom: document.getElementById("encore-side")?.parentElement?.id, sec: !!document.querySelector("#secondary-inner"), secs: document.querySelectorAll("#secondary-inner").length, vis: [...document.querySelectorAll("#secondary-inner")].map(e=>e.offsetParent!==null)})));
// screenshot hygiene: drop YouTube promos and ad slots that have nothing to do with the extension
await page.evaluate(() => document.querySelectorAll([
  "ytd-popup-container", "tp-yt-iron-overlay-backdrop", "ytd-mealbar-promo-renderer", "#player-ads", "ytd-ad-slot-renderer",
  "ytd-companion-slot-renderer", "ytd-in-feed-ad-layout-renderer", "#masthead-ad", "ytd-banner-promo-renderer",
  "ytd-statement-banner-renderer", "yt-mealbar-promo-renderer", ".ytp-paid-content-overlay"].join(",")).forEach((e) => e.remove()));
await page.waitForTimeout(300);
await page.screenshot({ path: out, clip: clip || undefined });
if (process.env.POPUP) {
  const id = new URL(sw.url()).host;
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
  const pp = await ctx.newPage();
  await pp.setViewportSize({ width: 300, height: 900 });
  if (process.env.KEYS) await pp.addInitScript(() => { localStorage.keysOpen = "1"; });
  await pp.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
  await pp.waitForTimeout(+(process.env.PWAIT || 1500));
  const h = await pp.evaluate(() => document.body.scrollHeight);
  await pp.screenshot({ path: process.env.POPUP, clip: { x: 0, y: 0, width: 300, height: h } });
  console.log("saved", process.env.POPUP, "height", h);
}
console.log("saved", out);
await ctx.close();
fs.rmSync(prof, { recursive: true, force: true });
