// Check the no-server mode end to end: an extension copy pointed at a dead port, a real watch page, the ticket button.
// usage: node lite_check.mjs OUT_DIR VIDEO_ID [SEEK_SECONDS]
import { chromium } from "playwright";
import path from "node:path"; import os from "node:os"; import fs from "node:fs";
const [out, vid, seek = "45"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "encore-lite-"));
const ext = path.join(tmp, "ext");
fs.cpSync(path.resolve(import.meta.dirname, "../../extension"), ext, { recursive: true });
const bg = path.join(ext, "background.js");
fs.writeFileSync(bg, fs.readFileSync(bg, "utf8").replace("127.0.0.1:8796", `127.0.0.1:${process.env.ENCORE_PORT || 8799}`));   // 8799: nothing listens there
const ctx = await chromium.launchPersistentContext(path.join(tmp, "prof"), {
  headless: true, channel: "chromium", viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, colorScheme: process.env.SCHEME || "dark", locale: process.env.LOC || "zh-CN",
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio", `--lang=${process.env.LOC || "zh-CN"}`],
});
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const extId = new URL(sw.url()).host;
const page = ctx.pages()[0] || (await ctx.newPage());
const until = async (fn, ms = 30000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(250)) if (await page.evaluate(fn).catch(() => false)) return true; return false; };
await page.goto(`https://www.youtube.com/watch?v=${vid}`);
const rej = page.locator('button:has-text("Reject all"), button:has-text("全部拒绝")');
await page.waitForTimeout(2500); if (await rej.count()) await rej.first().click().catch(() => {});
for (let i = 0; i < 40 && await page.evaluate(() => !!document.querySelector("#movie_player.ad-showing")); i++) {
  await page.locator(".ytp-skip-ad-button, .ytp-ad-skip-button-modern").click({ timeout: 1000 }).catch(() => {}); await page.waitForTimeout(500);
}
if (!(await until(() => !!document.querySelector(".encore-btn"), 60000))) throw new Error("no Encore button");
const meta = await page.evaluate(() => document.documentElement.getAttribute("data-encore-meta"));
console.log("meta", meta);
const t0 = Date.now();
await page.locator(".encore-btn").click();
const chip = () => page.evaluate(() => { const h = document.querySelector("#encore-overlay"); const r = h && h.shadowRoot; return r ? [...r.querySelectorAll(".chip, .msg")].map((e) => e.textContent).join(" | ") : ""; });
let said = ""; for (let i = 0; i < 40; i++) { said = await chip(); if (/免装|LRCLIB|No-server|官方|official/i.test(said)) break; await page.waitForTimeout(250); }
console.log("chip after", Date.now() - t0, "ms:", said);
await page.screenshot({ path: path.join(out, `${vid}_chip.png`) });
await page.evaluate((s) => { const v = document.querySelector("video"); v.currentTime = +s; v.play(); }, seek);
await page.waitForTimeout(3500);
const line = await page.evaluate(() => { const r = document.querySelector("#encore-overlay")?.shadowRoot; return r ? (r.querySelector(".orig")?.textContent || "") : ""; });
console.log("line at", seek, "s:", line);
await page.screenshot({ path: path.join(out, `${vid}_line.png`) });
const [tab] = await sw.evaluate(() => chrome.tabs.query({}).then((t) => t.map((x) => x.id)));
const pop = await ctx.newPage(); await pop.setViewportSize({ width: 340, height: 640 });
await pop.goto(`chrome-extension://${extId}/popup.html?tab=${tab}`); await pop.waitForTimeout(1500);
console.log("state probe:", JSON.stringify(await pop.evaluate((t) => chrome.tabs.sendMessage(t, { type: "state" }).then((x) => x && x.vid, (e) => String(e)), tab)));
await pop.screenshot({ path: path.join(out, `${vid}_popup.png`), fullPage: true });
console.log("popup text:", (await pop.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 300));
await ctx.close();
