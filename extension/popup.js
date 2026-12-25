const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const fmt = (s) => { s = Math.floor(s); const m = String(Math.floor(s / 60) % 60), ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${m.padStart(2, "0")}:${ss}` : `${m}:${ss}`; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DEF = { mode: "overlay", pos: "low", kana: "on", size: 1, showTr: "on" };
const CYCLE = {
  mode: [["overlay", "▭", T("字幕")], ["side", "▯", T("侧栏")], ["fullscreen", "⛶", T("仅全屏")]],
  pos: [["low", "↓", T("靠下")], ["high", "↑", T("抬高")]],
};
let tabId = null, P = { ...DEF }, last = null, blocksSig = "", health = null;
const send = (m) => (tabId ? chrome.tabs.sendMessage(tabId, m).catch(() => null) : Promise.resolve(null));

const nearest = (k, v) => CYCLE[k].find((b) => b[0] === v) || CYCLE[k][0];
async function paintPrefs() {
  P = { ...DEF, ...(await chrome.storage.local.get([...Object.keys(DEF), "autoOn", "nextUp"])) };
  for (const k of Object.keys(CYCLE)) {
    const [, icon, label] = nearest(k, P[k]);
    const t = $(`[data-cycle="${k}"]`);
    if (!t) continue;
    t.querySelector("b").textContent = icon; t.querySelector("span").textContent = label;
    t.classList.toggle("alt", P[k] !== DEF[k]);
  }
  $$("[data-flip]").forEach((t) => t.setAttribute("aria-pressed", String(P[t.dataset.flip] !== "off")));
  $("#autoOn").checked = !!P.autoOn;
  $("#nextUp").checked = P.nextUp !== "off";
  $("#nextUp").disabled = !P.autoOn;
  if (last) paintPreview(last);
}
$$("[data-cycle]").forEach((t) => t.addEventListener("click", async () => {
  const k = t.dataset.cycle, list = CYCLE[k], i = list.indexOf(nearest(k, P[k]));
  await chrome.storage.local.set({ [k]: list[(i + 1) % list.length][0] });
  paintPrefs();
}));
$$("[data-flip]").forEach((t) => t.addEventListener("click", async () => {
  const k = t.dataset.flip;
  await chrome.storage.local.set({ [k]: P[k] === "off" ? "on" : "off" });
  paintPrefs();
}));
$("#autoOn").addEventListener("change", async (e) => {
  const st = await send({ type: "state" });
  if (st && st.vid && !!(st.autoOn ?? st.on) !== e.target.checked) await send({ type: "toggle" }); // also starts / hides this video
  else await chrome.storage.local.set({ autoOn: e.target.checked });
  paintPrefs(); setTimeout(paintTab, 300);
});
$("#nextUp").addEventListener("change", (e) => chrome.storage.local.set({ nextUp: e.target.checked ? "on" : "off" }));

// timing nudge: the tile opens a small stepper
const paintNudge = (n) => {
  // positive = lyrics shown earlier (content.js looks up currentTime + nudge)
  const v = n || 0, a = Math.abs(v).toFixed(2);
  $("#nudge").textContent = v ? T(v > 0 ? "提前 {0} 秒" : "推后 {0} 秒", a) : "0.00";
  $("#nudgeV").textContent = v ? `${v > 0 ? "+" : "−"}${a}` : T("对时");
  $("#t-nudge").classList.toggle("alt", !!v);
  $("#nudge0").hidden = !v;
};
$("#t-nudge").addEventListener("click", () => {
  const open = $("#step").hidden;
  $("#step").hidden = !open; $("#t-nudge").setAttribute("aria-expanded", String(open));
});
$$("[data-nudge]").forEach((b) => b.addEventListener("click", async () => { const r = await send({ type: "nudge", delta: +b.dataset.nudge }); if (r) paintNudge(r.nudge); }));
$("#nudge0").addEventListener("click", async () => { const r = await send({ type: "nudge", reset: true }); if (r) paintNudge(r.nudge); });

// the stage: the video's own frame with the current lyric placed and sized the way the page will show it
const SIZE = [0.75, 1.4], BOTTOM = { low: 5.5, high: 17 };   // the overlay's two heights, % of the player from the bottom
const clampSize = (v) => Math.round(Math.min(SIZE[1], Math.max(SIZE[0], v)) * 20) / 20;
let thumbVid = "", dragging = false;
function paintThumb(st) {
  const img = $("#thumb"), id = st.site === "bili" ? "" : st.vid;
  if (id === thumbVid) return;
  thumbVid = id;
  if (!id) { img.removeAttribute("src"); return; }
  img.onerror = () => { if (img.src.includes("sddefault")) img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; else img.removeAttribute("src"); };
  img.src = `https://i.ytimg.com/vi/${id}/sddefault.jpg`;
}
function paintPreview(st) {
  $("#stage").hidden = !st?.vid;
  if (!st?.vid) return;
  paintThumb(st);
  const ly = $("#pv"), c = st.cue, w = $("#stage").clientWidth || 272;
  if (!dragging) ly.style.setProperty("--b", `${BOTTOM[P.pos] ?? BOTTOM.low}%`);
  const o = $("#pvo");
  // the overlay's own proportions (2.9% / 1.95% of the player width), a notch larger so a 300px popup stays readable
  o.style.fontSize = `${Math.max(9, w * 0.029 * 1.15 * P.size).toFixed(1)}px`;
  $("#pvt").style.fontSize = `${Math.max(8.5, w * 0.0195 * 1.15 * Math.max(0.72, P.size)).toFixed(1)}px`;
  if (!c) { o.textContent = T("歌词会出现在这里"); $("#pvt").hidden = true; ly.classList.add("idle"); return; }
  if (c.ruby && P.kana !== "off") o.innerHTML = c.ruby.map(([b, r]) => (r ? `<ruby>${esc(b)}<rt>${esc(r)}</rt></ruby>` : esc(b))).join("");
  else o.textContent = c.text;
  o.lang = st.data?.ja ? "ja" : "";
  $("#pvt").textContent = c.tr;
  $("#pvt").hidden = !c.tr || P.showTr === "off";
  ly.classList.toggle("idle", !c.live);
}
const badge = (txt) => { $("#badge").hidden = !txt; $("#badge").textContent = txt || ""; };
const sizeTxt = () => T("字号 {0}%", Math.round(P.size * 100));
const posTxt = () => T(P.pos === "high" ? "抬高" : "靠下");
function guides(on) {
  $$("#stage .guide").forEach((g) => g.remove());
  if (on) for (const b of Object.values(BOTTOM)) $("#stage").insertAdjacentHTML("beforeend", `<i class="guide" style="bottom:${b}%"></i>`);
}
// drag the block: up or down snaps to the overlay's two heights. Drag the corner: size, as the old slider did
$("#pv").addEventListener("pointerdown", (e) => {
  e.preventDefault();   // no text selection or native drag taking the pointer away
  const ly = $("#pv"), stage = $("#stage").getBoundingClientRect(), r = ly.getBoundingClientRect();
  // the corner handle is small: anywhere within 14px of the block's bottom-right corner counts as the corner
  const corner = e.target === $("#hd") || (r.right - e.clientX < 14 && r.bottom - e.clientY < 14);
  const y0 = e.clientY, x0 = e.clientX, s0 = P.size, b0 = BOTTOM[P.pos] ?? BOTTOM.low;
  try { ly.setPointerCapture(e.pointerId); } catch {}   // listeners sit on window too, so a refused capture still drags
  ly.classList.add("drag"); dragging = true;
  badge(corner ? sizeTxt() : posTxt()); if (!corner) guides(true);
  const move = (ev) => {
    if (corner) {
      const v = clampSize(s0 + ((ev.clientX - x0) - (ev.clientY - y0)) / 110);
      if (v !== P.size) { P.size = v; chrome.storage.local.set({ size: v }); if (last) paintPreview(last); badge(sizeTxt()); }
    } else {
      const b = Math.min(40, Math.max(2, b0 - ((ev.clientY - y0) / stage.height) * 100));
      ly.style.setProperty("--b", `${b}%`);
      const pos = b > (BOTTOM.low + BOTTOM.high) / 2 ? "high" : "low";
      if (pos !== P.pos) { P.pos = pos; badge(posTxt()); }
    }
  };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    if (!dragging) return;
    dragging = false; ly.classList.remove("drag"); guides(false);
    chrome.storage.local.set({ pos: P.pos }); ly.style.setProperty("--b", `${BOTTOM[P.pos]}%`);
    setTimeout(() => { if (!dragging) badge(""); }, 900);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
});
$("#pv").addEventListener("dblclick", () => { P.size = 1; chrome.storage.local.set({ size: 1 }); if (last) paintPreview(last); badge(sizeTxt()); setTimeout(() => badge(""), 900); });
// keyboard: ↑ ↓ position, + − (or ← →) size
$("#pv").addEventListener("keydown", (e) => {
  const k = e.key;
  if (k === "ArrowUp" || k === "ArrowDown") { P.pos = k === "ArrowUp" ? "high" : "low"; chrome.storage.local.set({ pos: P.pos }); badge(posTxt()); }
  else if (["+", "=", "-", "_", "ArrowLeft", "ArrowRight"].includes(k)) {
    P.size = clampSize(P.size + (k === "-" || k === "_" || k === "ArrowLeft" ? -0.05 : 0.05)); chrome.storage.local.set({ size: P.size }); badge(sizeTxt());
  } else return;
  e.preventDefault(); if (last) paintPreview(last); setTimeout(() => badge(""), 900);
});

async function paintServer() {
  const r = await chrome.runtime.sendMessage({ type: "health" });
  const ok = r && r.ok;
  $("#srv").className = "srv " + (ok ? "ok" : "bad");
  $("#srv span").textContent = T(!ok ? "本机服务没响应" : r.queue ? "正在处理你打开的视频" : "本机服务");
  $("#srv").title = ok ? "" : T("在仓库里运行 ./install.sh --restart");
  health = ok ? r : null;
  // no server: the ticket explains the no-server mode and how to get the rest; settings that need the server step aside
  $("#lite").hidden = ok; $("#srv").hidden = !ok; $("#trrow").hidden = !ok;
  if (!ok) $("#trp").hidden = true;
  paintTrTile();
  paintNetease();
  paintTrRow();
}

const SRC = { lite: T("免装模式"), studio: T("官方音轨对时"), youtube: T("视频自带字幕"), whisper: T("听歌对时") };
function sourceLine(d, songs) {
  const s = d.source || "";
  const from = [...new Set(songs.map((x) => T.server(x.lyrics_from)).filter(Boolean))];
  const tr = songs.map((x) => x.tr_from).filter(Boolean);
  const trKind = !tr.length ? "" : tr.every((t) => /人工|字幕/.test(t)) ? T("人工翻译") : tr.some((t) => /人工|字幕/.test(t)) ? T("部分人工翻译") : T("模型翻译");
  return [SRC[s] || (s.startsWith("reuse") ? T("复用同场演出") : ""), from.length && T("歌词 {0}", from.join(T("、"))), trKind].filter(Boolean).join(" · ");
}

function paintTimeline(st, songs) {
  const dur = st.dur || Math.max(0, ...songs.map((s) => s.t1 || s.t0));
  $("#tl").hidden = !songs.length || !dur;
  if ($("#tl").hidden) { $("#setlist").hidden = true; document.body.classList.remove("concert"); return; }
  $("#tl").classList.toggle("solo", songs.length === 1);
  $("#tl").style.setProperty("--at", `${Math.min(100, (st.now / dur) * 100)}%`);
  $("#now").textContent = fmt(st.now || 0);
  const sig = JSON.stringify([dur | 0, songs.map((s) => [s.t0, s.t1, s.track])]);
  if (sig !== blocksSig) {
    blocksSig = sig;
    // gaps between songs (talk, encore breaks) stay as empty track, so the blocks sit where the songs really are
    $("#blocks").innerHTML = songs.map((s, i) => {
      const t1 = s.t1 || songs[i + 1]?.t0 || dur;
      return `<button data-t="${s.t0}" style="left:${(s.t0 / dur) * 100}%;width:${Math.max(1.2, ((t1 - s.t0) / dur) * 100)}%"` +
        ` title="${fmt(s.t0)}  ${esc(s.track)}"><span>${esc(s.track)}</span></button>`;
    }).join("");
    $$("#blocks button").forEach((b) => b.addEventListener("click", async () => { await send({ type: "seek", t: +b.dataset.t }); setTimeout(paintTab, 250); }));
    $("#dur").textContent = fmt(dur);
  }
  paintSetlist(st, songs, dur);
  $("#ph").style.left = `${Math.min(100, (st.now / dur) * 100)}%`;
  $$("#blocks button").forEach((b, i) => {
    const s = songs[i], t1 = s.t1 || songs[i + 1]?.t0 || dur;
    b.classList.toggle("on", st.now >= s.t0 && st.now < t1);
    b.classList.toggle("past", st.now >= t1);
  });
}

let setSig = "";
function paintSetlist(st, songs, dur) {
  const list = $("#setlist");
  list.hidden = songs.length < 6;   // a handful of songs still reads fine on the strip
  document.body.classList.toggle("concert", !list.hidden);   // keeps the popup under 600px: rarely used rows fold
  if (list.hidden) return;
  const sig = JSON.stringify(songs.map((s) => [s.t0, s.track]));
  if (sig !== setSig) {
    setSig = sig;
    list.innerHTML = songs.map((s, i) => `<li><button data-t="${s.t0}"><span class="n">${String(i + 1).padStart(2, "0")}</span>` +
      `<span class="t" title="${esc(s.track)}">${esc(s.track)}</span><time>${fmt(s.t0)}</time></button></li>`).join("");
    list.querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => { await send({ type: "seek", t: +b.dataset.t }); setTimeout(paintTab, 250); }));
  }
  let cur = -1;
  list.querySelectorAll("button").forEach((b, i) => {
    const s = songs[i], t1 = s.t1 || songs[i + 1]?.t0 || dur, on = st.now >= s.t0 && st.now < t1;
    b.classList.toggle("on", on); if (on) cur = i;
  });
  // keep the current song in view unless the pointer is in the list (someone is browsing it)
  if (cur >= 0 && !list.matches(":hover")) {   // scroll the list only, never the popup
    const li = list.children[cur], top = li.offsetTop - list.offsetTop, bottom = top + li.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
  }
}

async function paintTab() {
  const forced = +new URLSearchParams(location.search).get("tab"); // used by the screenshot harness
  const [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  let st;
  try { st = await chrome.tabs.sendMessage(tab.id, { type: "state" }); } catch { st = null; }
  document.body.classList.toggle("novideo", !st || !st.vid);
  if (!st) return; // not a YouTube / Bilibili page, or opened before the extension loaded
  tabId = tab.id; last = st;
  paintBatch(st);
  if (!st.vid) { $("#song").textContent = T(st.list ? "播放列表" : "打开一个视频再试"); return; }
  paintNudge(st.nudge);
  const d = st.data, songs = d?.songs || [];
  const artists = [...new Set(songs.map((s) => s.artist))];
  const cur = songs.findIndex((s, i) => st.now >= s.t0 && st.now < (s.t1 || songs[i + 1]?.t0 || Infinity));
  $("#kick").textContent = songs.length ? (artists.length === 1 ? artists[0] : T("{0} 位歌手", artists.length)) : "Encore";
  $("#nth").textContent = songs.length > 1 ? (cur >= 0 ? `${cur + 1} / ${songs.length}` : T("{0} 首", songs.length)) : "";
  $("#song").textContent = songs.length ? (cur >= 0 ? songs[cur].track : songs.length === 1 ? songs[0].track : T("歌与歌之间")) : (st.title || T("这个视频"));
  $("#song").title = st.title || "";
  const busy = d && (d.state === "queued" || d.state === "running");
  const fresh = !d || ["none", "offline", "error"].includes(d.state) || d.skipped;
  $("#cta").hidden = !fresh && !busy;
  $("#go").hidden = !fresh;
  $("#go").textContent = T(d?.skipped ? "仍然对时" : "开始对时");
  $("#pbar").hidden = !busy;
  if (busy) $("#pfill").style.width = `${Math.round((d.progress || 0.04) * 100)}%`;
  $("#sub").textContent = !d || d.state === "none" ? T("还没对过时") : d.state === "offline" ? T("免装模式只对得上官方 MV 和录音室版") : d.state === "error" ? T("上次没对上，可以再试一次")
    : d.skipped ? T("不是音乐视频，已跳过") : busy ? T.server(d.state === "queued" && d.position > 1 ? `排队中 · 前面还有 ${d.position - 1} 个` : d.stage) || T("对时中…")
    : songs.length ? sourceLine(d, songs) : T("没认出能对上的歌");
  const done = d && d.state === "done" && !d.skipped && songs.length;
  $("#acts").hidden = !done;
  if (done) $("#hide").textContent = T(st.on ? "这个视频不显示" : "在这个视频显示");
  $("#t-kana").hidden = !d?.ja;
  paintTrTile();
  paintTimeline(st, songs);
  paintPreview(st);
  paintNext(st);
}

// next-up: which song it is and how far its preparation got
const nextCache = {};
async function paintNext(st) {
  const note = $("#nextNote");
  const nx = st.next;
  if (!nx || !P.autoOn || P.nextUp === "off") { note.hidden = true; return; }
  const j = await chrome.runtime.sendMessage({ type: "job", vid: nx, start: false });
  if (st.nextTitle) nextCache[nx] = st.nextTitle; else if (j && j.title) nextCache[nx] = j.title;
  const raw = (nextCache[nx] || "").replace(/^.*?\s[-–—|]\s/, "").replace(/[【\[(（「].*?[】\])）」]/g, " ").trim();
  const name = raw ? ` · ${raw}` : "";
  const s = j && j.state;
  const txt = !j || s === "offline" ? "" :
    s === "done" ? T(j.skipped ? "下一首不是音乐，不用准备{0}" : (j.cues || []).length ? "下一首已对好{0}" : "下一首没找到歌词{0}", name) :
    s === "running" ? T("下一首准备中 {0}%{1}", Math.round((j.progress || 0.02) * 100), name) :
    s === "queued" ? T(j.stage === "看看是不是音乐…" ? "下一首：看是不是音乐{0}" : "下一首排队中，这首对完就开始{0}", name) :
    s === "error" ? T("下一首没对上{0}", name) :
    T(st.nextSent ? "下一首已交给后台{0}" : "这首对好后开始准备下一首{0}", name);
  note.textContent = txt;
  note.className = s === "done" && !j.skipped && (j.cues || []).length ? "ok" : s === "running" ? "busy" : "";
  note.hidden = !txt;
}

async function paintBatch(st) {
  const r = await chrome.runtime.sendMessage({ type: "batch" });
  const has = r && r.total > 0;
  $("#batch").hidden = !st?.list && !has;
  if ($("#batch").hidden) return;
  $("#btitle").textContent = st?.list ? `${T(st.site === "bili" ? "这个视频的分 P" : "这个播放列表")}${st.listCount ? ` · ${st.listCount}` : ""}` : T("后台队列");
  $("#bgo").hidden = !st?.list;
  if (r && document.activeElement !== $("#bmode")) $("#bmode").value = r.mode;
  $("#bfill").style.width = has ? `${Math.round((r.done / r.total) * 100)}%` : "0";
  $("#bnote").textContent = !has ? T("整个列表放到后台对好") : r.done + r.error >= r.total ? T("{0} 个都对好了", r.total)
    : `${r.done} / ${r.total}${r.error ? ` · ${T("{0} 个打不开", r.error)}` : ""} · ${r.active ? T("正在跑") : T.server(r.why)}`;
}
$("#bmode").addEventListener("change", async (e) => { await chrome.runtime.sendMessage({ type: "batchMode", mode: e.target.value }); paintTab(); });
$("#bgo").addEventListener("click", async () => {
  $("#bgo").textContent = T("正在读列表…");
  const r = await send({ type: "prefetch" });
  $("#bgo").textContent = T(r && r.sent ? "已加入后台" : "没读到视频");
  setTimeout(paintTab, 400);
});
$("#go").addEventListener("click", async () => { await send({ type: "start" }); setTimeout(paintTab, 300); });
$("#hide").addEventListener("click", async () => { await send({ type: "toggleVideo" }); setTimeout(paintTab, 300); });
$("#redo").addEventListener("click", async () => { await send({ type: "start", force: true }); setTimeout(paintTab, 300); });
$("#more").addEventListener("click", () => {
  const open = !document.body.classList.contains("more-open");
  document.body.classList.toggle("more-open", open); $("#more").setAttribute("aria-expanded", String(open));
});
$("#keysbtn").addEventListener("click", () => {
  const open = $("#keys").hidden;
  $("#keys").hidden = !open; $("#keysbtn").setAttribute("aria-expanded", String(open));
});

// translation tile only when there is (or could be) a translation: this video already has one, or a backend is set
function paintTrTile() {
  const d = last?.vid ? last.data : null;
  $("#t-tr").hidden = d?.songs?.length ? !d.tr : health?.translation === "off";
}
// NetEase (opt-in on the server) needs access to music.163.com, asked for only when that source is on
async function paintNetease() {
  const want = !!health?.sources?.includes("netease");
  const has = want && (await chrome.permissions.contains({ origins: ["https://music.163.com/*"] }));
  $("#ne").hidden = !want || has;
}
$("#negrant").addEventListener("click", async () => {
  if (await chrome.permissions.request({ origins: ["https://music.163.com/*"] })) chrome.runtime.sendMessage({ type: "netease" });
  paintNetease();
});

T.dom(document.body);
paintPrefs(); paintServer(); paintTab();
setInterval(paintTab, 1000);
setInterval(paintServer, 3000);

// translation settings: the row shows what translates; the panel writes the server's config file
const TR = { off: "关闭", gemini: "Gemini", openai: "OpenAI 兼容", ollama: "Ollama（本机）", agy: "agy" };
let trS = null;
function paintTrRow() {
  const m = health?.model;
  $("#trval").textContent = !health ? "" : m || T(TR.off);
}
function uiBackend(s) {  // the server knows gemini/openai/agy/off; a local Ollama is shown as its own choice
  if (s.ollama_auto || (s.backend === "openai" && /^http:\/\/(127\.0\.0\.1|localhost):11434/.test(s.openai_base))) return "ollama";
  return s.choice === "auto" ? s.backend : s.choice;
}
function paintTrPanel() {
  const b = $("#trb").value;
  for (const el of document.querySelectorAll("#trp [data-for]")) el.hidden = el.dataset.for !== b;
  if (b === "ollama") { $("#lpick").hidden = !trS.ollama.length; $("#lnone").hidden = !!trS.ollama.length; }
  $("#trb").querySelector('[value="agy"]').hidden = trS.choice !== "agy";
}
async function openTr() {
  const s = await chrome.runtime.sendMessage({ type: "settings" });
  if (!s || s.state === "offline" || s.error) { $("#trmsg").textContent = T("本机服务没响应"); $("#trmsg").className = "bad"; return; }
  trS = s;
  $("#trb").value = uiBackend(s);
  $("#gkey").value = ""; $("#gkey").placeholder = s.gemini_key ? T("已保存 {0}", s.gemini_key) : T("粘贴 API key，只存在本机");
  $("#okey").value = ""; $("#okey").placeholder = s.openai_key ? T("已保存 {0}", s.openai_key) : T("没有就留空");
  $("#obase").value = /:11434/.test(s.openai_base) ? "" : s.openai_base;
  $("#omodel").value = /:11434/.test(s.openai_base) ? "" : s.openai_model;
  const cur = s.ollama_auto || (/:11434/.test(s.openai_base) ? s.openai_model : "");
  $("#lmodel").replaceChildren(...s.ollama.map((n) => new Option(n, n, false, n === cur)));
  $("#trt").value = [...$("#trt").options].some((o) => o.value === s.target) ? s.target : "zh-Hans";
  $("#trmsg").textContent = ""; $("#trmsg").className = "";
  paintTrPanel();
}
$("#trrow").addEventListener("click", () => {
  const open = $("#trp").hidden;
  $("#trp").hidden = !open; $("#trrow").setAttribute("aria-expanded", String(open));
  if (open) openTr();
});
$("#trb").addEventListener("change", paintTrPanel);
$("#trsave").addEventListener("click", async () => {
  const b = $("#trb").value, set = { ENCORE_TARGET: $("#trt").value };
  if (b === "off") set.ENCORE_LLM = "off";
  if (b === "agy") set.ENCORE_LLM = "agy";
  if (b === "gemini") {
    if (!$("#gkey").value.trim() && !trS.gemini_key) return say(T("先填 API key"), "bad");
    set.ENCORE_LLM = "gemini";
    if ($("#gkey").value.trim()) set.GEMINI_API_KEY = $("#gkey").value.trim();
  }
  if (b === "openai") {
    if (!$("#obase").value.trim() || !$("#omodel").value.trim()) return say(T("填上地址和模型"), "bad");
    Object.assign(set, { ENCORE_LLM: "openai", ENCORE_OPENAI_BASE_URL: $("#obase").value.trim(), ENCORE_OPENAI_MODEL: $("#omodel").value.trim() });
    // a saved key belongs to its address: moving to another address without typing a key clears it, so it is never sent elsewhere
    if ($("#okey").value.trim()) set.ENCORE_OPENAI_API_KEY = $("#okey").value.trim();
    else if (set.ENCORE_OPENAI_BASE_URL !== (trS.openai_base || "")) set.ENCORE_OPENAI_API_KEY = "";
  }
  if (b === "ollama") {
    if (!$("#lmodel").value) return say(T("先安装 Ollama 并下载一个模型"), "bad");
    Object.assign(set, { ENCORE_LLM: "openai", ENCORE_OPENAI_BASE_URL: "http://127.0.0.1:11434/v1", ENCORE_OPENAI_MODEL: $("#lmodel").value, ENCORE_OPENAI_API_KEY: "" });
  }
  $("#trsave").disabled = true;
  if (b !== "off") say(T("保存并试译一句…"), "");
  const r = await chrome.runtime.sendMessage({ type: "settings", set: { ...set, test: "1" } });
  $("#trsave").disabled = false;
  if (!r || r.error || r.state === "offline") return say(T("没保存上：{0}", r?.error || T("本机服务没响应")), "bad");
  trS = r;
  if (r.test && !r.test.ok) say(T("已保存，但试译失败：{0}", T.server(r.test.error)), "bad");
  else if (r.test) say(T("试译成功：{0}", r.test.sample), "ok");
  else say(T("已保存，之后对时的视频生效"), "ok");
  $("#gkey").value = ""; $("#okey").value = "";
  paintServer();
});
function say(t, cls) { $("#trmsg").textContent = t; $("#trmsg").className = cls; }

// break the Chinese line between phrases, not in the middle of 直接
$("#liteSub").innerHTML = esc(T("官方 MV 和录音室版直接出歌词")).replace("版直接", "版<wbr>直接");
$("#litecopy").addEventListener("click", async () => {
  await navigator.clipboard.writeText("git clone https://github.com/Rexxall/encore-lyrics.git && cd encore-lyrics && ./install.sh");
  const b = $("#litecopy"); b.textContent = T("已复制"); b.title = T("粘到“终端”里回车");
  $("#liteSub").classList.remove("phr");
  $("#liteSub").textContent = T("打开“终端”，粘贴后回车。装好后这张票会自己消失");
  setTimeout(() => { b.textContent = T("复制安装命令"); }, 2400);
});
