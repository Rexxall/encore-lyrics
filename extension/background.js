// The service worker is the only place that talks to the local server:
// host_permissions exempt it from CORS and Local Network Access prompts.
const BASE = "http://127.0.0.1:8796";

async function call(path, method = "GET", body) {
  try {
    const r = await fetch(BASE + path, body ? { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : { method });
    return await r.json();
  } catch (e) {
    return { state: "offline", error: String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === "job") {
    const q = [msg.force && "force=1", msg.auto && "auto=1", msg.soon && "soon=1", msg.watch && "watch=1"].filter(Boolean).join("&");
    call(`/v1/jobs/${msg.vid}${q ? "?" + q : ""}`, msg.start ? "POST" : "GET").then(reply);
    return true;
  }
  if (msg.type === "batch") {
    call("/v1/batch", msg.ids ? "POST" : "GET", msg.ids ? { ids: msg.ids } : undefined).then(reply);
    return true;
  }
  if (msg.type === "netease") { serveNetease(); return; }
  if (msg.type === "leave") {
    call(`/v1/jobs/${msg.vid}/leave${msg.keep ? "?keep=1" : ""}`, "POST").then(reply);
    return true;
  }
  if (msg.type === "batchMode") {
    call("/v1/batch/mode", msg.mode ? "POST" : "GET", msg.mode ? { mode: msg.mode } : undefined).then(reply);
    return true;
  }
  if (msg.type === "settings") {
    call("/v1/settings", msg.set ? "POST" : "GET", msg.set).then(reply);
    return true;
  }
  if (msg.type === "health") {
    call("/v1/health").then(reply);
    return true;
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle-lyrics") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
});


// ---------- NetEase: lyrics, human translation and romaji, fetched with the user's own logged-in session (off unless enabled on the server) ----------
// The local server leaves "orders" (artist + title); we look them up on music.163.com from here, where the
// browser attaches the NetEase login by itself, and hand the raw JSON back. The cookie never leaves Chrome.
let neBusy = false;
async function serveNetease() {
  // nothing to do until the user grants music.163.com from the popup (asked only when the server has NetEase on)
  if (neBusy || !(await chrome.permissions.contains({ origins: ["https://music.163.com/*"] }))) return;
  neBusy = true;
  try {
    const { orders = [] } = await call("/v1/netease/pending");
    for (const { key, q } of orders) {
      const sr = await fetch(`https://music.163.com/api/search/get?s=${encodeURIComponent(q)}&type=1&limit=6`,
        { credentials: "include" }).then((r) => r.json()).catch(() => ({}));
      const songs = ((sr.result && sr.result.songs) || []).map((x) => ({
        id: x.id, name: x.name, duration: x.duration, artists: (x.artists || []).map((a) => ({ name: a.name })) }));
      const lyrics = {};
      for (const sg of songs.slice(0, 3)) {
        const l = await fetch(`https://music.163.com/api/song/lyric?id=${sg.id}&lv=1&tv=-1&rv=-1`,
          { credentials: "include" }).then((r) => r.json()).catch(() => null);
        if (l) lyrics[sg.id] = { lrc: l.lrc?.lyric || "", tlyric: l.tlyric?.lyric || "", romalrc: l.romalrc?.lyric || "" };
      }
      await fetch(`${BASE}/v1/netease/${key}`, { method: "POST", body: JSON.stringify({ songs, lyrics }),
        headers: { "Content-Type": "application/json" } }).catch(() => {});
    }
  } catch { /* server offline: try again next time */ }
  neBusy = false;
}
chrome.alarms.create("encore-netease", { periodInMinutes: 1 });  // background jobs: check for orders every minute
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "encore-netease") serveNetease(); });
serveNetease();
