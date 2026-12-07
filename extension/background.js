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
  if (msg.type === "lite") {
    lite(msg.meta).then(reply, () => reply(null));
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


// ---------- No-server mode: official videos and studio uploads straight from LRCLIB ----------
// Without the local server nothing can listen to a live performance, but a video whose length matches a
// synced LRCLIB record within 2 s carries the studio recording, so that record's own timing is the alignment
// (the server's "studio" path does the same). Results, misses included, are kept so a page revisit costs nothing.
const LRCLIB = "https://lrclib.net/api";
const LITE_VERSION = 1;
const JUNK = /\b(official|music|video|lyrics?|lyric video|audio|mv|m\/v|hd|4k|remaster(ed)?|visuali[sz]er|performance video|color coded)\b/gi;

const fold = (s) => String(s || "").normalize("NFKC").toLowerCase()
  .replace(/[‘’'"“”`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function liteCandidates(title, author) {
  const out = [], add = (artist, track) => {
    artist = artist.trim(); track = track.trim();
    if (track && !out.some((c) => c.artist === artist && c.track === track)) out.push({ artist, track });
  };
  const channel = author.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").replace(/\b(official|channel)\b|公式|オフィシャル/gi, "").trim();
  // 「曲名」『曲名』《曲名》 usually hold the song title in Japanese / Chinese uploads
  const quoted = title.match(/[『「《〈](.+?)[』」》〉]/);
  const bare = title.replace(/[(\[【（][^)\]】）]*[)\]】）]/g, " ").replace(/[『「《〈』」》〉"“”‘’]|(^|\s)'|'(\s|$)/g, " ")
    .replace(/\s+(ft|feat)\.?\s.*$/i, "").replace(JUNK, " ").replace(/\s{2,}/g, " ").trim();
  const parts = bare.split(/\s+[-–—|]\s+|\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2) { add(parts[0], parts[1]); add(parts[1], parts[0]); }
  else if (channel && fold(bare).startsWith(fold(channel) + " ")) add(channel, bare.slice(channel.length).replace(/^[\s'’:]+/, ""));
  if (quoted) add(parts.length >= 2 ? parts[0] : channel, quoted[1]);
  if (channel) add(channel, parts.length >= 2 ? parts[1] : bare);
  return { cands: out.slice(0, 4), query: [bare, fold(bare).includes(fold(channel)) ? "" : channel].join(" ").trim() };
}

function parseLrc(text) {
  const rows = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const words = line.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of stamps) rows.push({ t: +m[1] * 60 + +m[2], text: words });
  }
  rows.sort((a, b) => a.t - b.t);
  const cues = [];
  rows.forEach((r, i) => {
    if (!r.text) return;                                  // empty lines mark instrumental gaps: they only end a cue
    const next = rows[i + 1];
    cues.push({ t: +r.t.toFixed(2), e: +Math.min(next ? next.t : r.t + 6, r.t + 10).toFixed(2), text: r.text, kind: "studio", song: 0 });
  });
  return cues;
}

async function lrclib(path) {
  const r = await fetch(LRCLIB + path, { headers: { "Lrclib-Client": `Encore/${chrome.runtime.getManifest().version} (https://github.com/Rexxall/encore-lyrics)` } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("LRCLIB " + r.status);
  return r.json();
}

async function liteLookup({ title, author, len }) {
  const near = (rec) => rec && rec.syncedLyrics && Math.abs(rec.duration - len) <= 2;
  const { cands, query } = liteCandidates(title, author);
  for (const c of cands) {
    if (!c.artist) continue;
    const q = new URLSearchParams({ artist_name: c.artist, track_name: c.track, duration: String(Math.round(len)) });
    const rec = await lrclib("/get?" + q);
    if (near(rec)) return rec;
  }
  // free search: same length, and the record's track name must appear in the title (its artist in title or channel)
  const hay = fold(title + " " + author);
  const found = (await lrclib("/search?" + new URLSearchParams({ q: query }))) || [];
  const ok = found.filter((r) => near(r) && fold(r.trackName) && hay.includes(fold(r.trackName)));
  ok.sort((a, b) => (hay.includes(fold(b.artistName)) - hay.includes(fold(a.artistName))) || Math.abs(a.duration - len) - Math.abs(b.duration - len));
  return ok.find((r) => hay.includes(fold(r.artistName))) || null;
}

async function lite(meta) {
  if (!meta || !meta.id || !meta.len || meta.live || meta.len > 15 * 60) return null;
  const key = `lite:${meta.id}`;
  const hit = (await chrome.storage.local.get(key))[key];
  if (hit && hit.v === LITE_VERSION && (hit.r || Date.now() - hit.at < 7 * 864e5)) return hit.r;   // misses retry after a week
  let r = null;
  try {
    const rec = await liteLookup(meta);
    const cues = rec ? parseLrc(rec.syncedLyrics) : [];
    if (cues.length >= 4) r = {
      state: "done", lite: true, source: "lite", title: meta.title, cues,
      songs: [{ artist: rec.artistName, track: rec.trackName, lrclib_id: rec.id, lyrics_from: "LRCLIB",
        t0: cues[0].t, t1: cues[cues.length - 1].e, lines: cues.length, matched: cues.length }],
    };
  } catch { return null; }                               // network trouble: say nothing, try again next time
  chrome.storage.local.set({ [key]: { v: LITE_VERSION, r, at: Date.now() } });
  return r;
}
