// Popup screenshots in a hidden, separate Google Chrome: load EXT_DIR unpacked, open a video at a time,
// let Encore show its lyrics, then shoot the popup for that tab at 2x, light and dark.
// usage: node popup_shot.mjs EXT_DIR OUT_PREFIX VIDEO_ID SECONDS [port]
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path"; import os from "node:os"; import fs from "node:fs";
const [extDir, outPrefix, vid, sec, port = "9351"] = process.argv.slice(2);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "encore-pop-"));
execFileSync("open", ["-g", "-j", "-n", "-a", "Google Chrome", "--args", `--user-data-dir=${prof}`, `--remote-debugging-port=${port}`,
  "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", "--mute-audio",
  "--autoplay-policy=no-user-gesture-required", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling", "--lang=zh-CN", "--window-size=1280,800", "about:blank"]);
let browser;
for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise((r) => setTimeout(r, 500)); } }
const cdp = await browser.newBrowserCDPSession();
const { id } = await cdp.send("Extensions.loadUnpacked", { path: path.resolve(extDir) });
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
const setup = await ctx.newPage();
await setup.goto(`chrome-extension://${id}/popup.html`);
await setup.evaluate((s) => chrome.storage.local.set(s), { autoOn: true, nextUp: "off", pos: process.env.POS || "low", size: +(process.env.SIZE || 1) });
await setup.close();
await page.goto(`https://www.youtube.com/watch?v=${vid}`);
await page.waitForTimeout(3000);
const rej = page.locator('button:has-text("Reject all"), button:has-text("全部拒绝")'); if (await rej.count()) await rej.first().click().catch(() => {});
await page.waitForSelector("#movie_player video", { timeout: 30000 });
for (let i = 0; i < 60 && await page.evaluate(() => !!document.querySelector("#movie_player.ad-showing")); i++) {
  await page.locator(".ytp-skip-ad-button, .ytp-ad-skip-button-modern").click({ timeout: 1000 }).catch(() => {}); await page.waitForTimeout(500);
}
await page.waitForFunction(() => !!document.getElementById("encore-overlay"), null, { timeout: 60000 }).catch(() => {});
await page.evaluate((t) => { const v = document.querySelector("#movie_player video"); v.currentTime = +t; v.play(); }, sec);
await page.waitForTimeout(+(process.env.WAIT || 6000));
await page.evaluate(() => document.querySelector("#movie_player video").pause());
for (const scheme of (process.env.SCHEMES || "light,dark").split(",")) {
  const pp = await ctx.newPage();
  const s = await ctx.newCDPSession(pp);
  await s.send("Emulation.setDeviceMetricsOverride", { width: 300, height: 900, deviceScaleFactor: 2, mobile: false });
  await s.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  await pp.goto(`chrome-extension://${id}/popup.html`);
  // the video tab is the one whose content script answers with this video id (no "tabs" permission needed)
  const tid = await pp.evaluate(async (v) => {
    for (const t of await chrome.tabs.query({})) { try { const r = await chrome.tabs.sendMessage(t.id, { type: "state" }); if (r && r.vid === v) return t.id; } catch {} }
  }, vid);
  await pp.goto(`chrome-extension://${id}/popup.html?tab=${tid}`);
  await pp.waitForTimeout(2500);
  if (process.env.MORE) await pp.evaluate(() => document.getElementById("more")?.click());
  if (process.env.DRAG) {   // drag the lyric block up, then its corner out; report what got stored, shoot mid-drag
    const b = await pp.locator("#pv").boundingBox();
    await pp.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await pp.mouse.down();
    await pp.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 30, { steps: 6 }); await pp.waitForTimeout(150);
    await pp.screenshot({ path: `${outPrefix}_${scheme}_drag.png`, clip: { x: 0, y: 0, width: 300, height: 330 } });
    await pp.mouse.up(); await pp.waitForTimeout(400);
    const c = await pp.locator("#hd").boundingBox();
    await pp.mouse.move(c.x + 6, c.y + 6); await pp.mouse.down();
    await pp.mouse.move(c.x + 40, c.y + 6, { steps: 6 }); await pp.waitForTimeout(150);
    await pp.screenshot({ path: `${outPrefix}_${scheme}_size.png`, clip: { x: 0, y: 0, width: 300, height: 330 } });
    await pp.mouse.up(); await pp.waitForTimeout(300);
    console.log("stored", JSON.stringify(await pp.evaluate(() => chrome.storage.local.get(["pos", "size"]))));
    const ov = await page.evaluate(() => { const r = document.getElementById("encore-overlay")?.shadowRoot?.querySelector(".wrap"); return r && getComputedStyle(r).getPropertyValue("--u"); });
    console.log("page overlay --u", ov);
  }
  const h = await pp.evaluate(() => document.body.scrollHeight);
  await pp.screenshot({ path: `${outPrefix}_${scheme}.png`, clip: { x: 0, y: 0, width: 300, height: h } });
  console.log(`${outPrefix}_${scheme}.png`, "height", h);
  await pp.close();
}
await browser.close().catch(() => {});
try { execFileSync("pkill", ["-f", prof]); } catch {}
fs.rmSync(prof, { recursive: true, force: true });
