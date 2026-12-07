// Encore · 现场歌词 — content script for youtube.com and bilibili.com
// Reads the video id and currentTime, asks the local server (through the service worker)
// for aligned cues, and draws them. No lyrics ship with the extension.
(() => {
  const ACCENT = "#3fd6c6"; // stage teal
  const S = {
    vid: null, data: null, on: false, idx: -1, song: -1, raf: 0, poll: 0,
    mode: "overlay", nudge: 0, lastScroll: 0, sideSig: "", doneShown: false,
  };

  let pip = null; // picture-in-picture state, see openPip()

  // ---------- helpers ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  // ---------- site adapters: everything that differs between YouTube and Bilibili lives here ----------
  const BILI = location.hostname.endsWith("bilibili.com");
  const SITE = BILI ? {
    vid() {
      const u = new URL(location.href);
      const m = u.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})/);
      if (!m) return null;
      const p = u.searchParams.get("p");
      return p && p !== "1" ? `${m[1]}_p${p}` : m[1];
    },
    player: () => $(".bpx-player-container"),           // carries the control-bar / screen-mode state
    overlayParent: () => $(".bpx-player-video-area"),   // over the picture only, not the danmaku input bar
    video: () => $(".bpx-player-video-wrap video, .bpx-player-video-wrap bwp-video"),
    controlsShown: (p) => p.getAttribute("data-ctrl-hidden") === "false",
    controlsPx: 44,
    buttonBar: () => $(".bpx-player-control-bottom-right"),
    sideColumn: () => $(".right-container-inner"),
    sideAnchor: () => $("#danmukuBox"),                 // our card goes just above the danmaku list
    sideUsable() {
      const col = $(".right-container"), r = col && col.getBoundingClientRect();
      const screen = SITE.player()?.getAttribute("data-screen");
      return !!r && r.width > 240 && !document.fullscreenElement && screen !== "web" && screen !== "full";
    },
    miniActive: () => SITE.player()?.getAttribute("data-screen") === "mini",
    ccCss: ".bpx-player-container.encore-lyric-showing .bpx-player-subtitle-wrap{visibility:hidden!important}",
    watchAttrs: ["class", "data-ctrl-hidden", "data-screen"],
  } : {
    vid() {
      const u = new URL(location.href);
      if (u.pathname === "/watch") return u.searchParams.get("v");
      const m = u.pathname.match(/^\/live\/([\w-]{11})/);
      if (m) return m[1];
      // miniplayer: the URL has moved on; yt-main.js publishes what the player is really playing
      if (document.querySelector("ytd-app[miniplayer-is-active]")) return document.documentElement.getAttribute("data-encore-vid");
      return null;
    },
    player: () => document.getElementById("movie_player"),
    overlayParent: () => document.getElementById("movie_player"),
    video: () => $("#movie_player video"),
    controlsShown: (p) => !p.classList.contains("ytp-autohide") && !p.classList.contains("ytp-hide-controls"),
    controlsPx: 52,
    buttonBar: () => $("#movie_player .ytp-right-controls"),
    sideColumn: () => $("#secondary-inner") || $("#secondary"),
    sideAnchor: () => null,
    sideUsable() {
      const col = $("#secondary"), r = col && col.getBoundingClientRect();
      return !!r && r.width > 240 && !document.fullscreenElement && !$("ytd-watch-flexy[theater]");
    },
    miniActive: () => !!document.querySelector("ytd-app[miniplayer-is-active]"),
    ccCss: "#movie_player.encore-lyric-showing .ytp-caption-window-container{visibility:hidden!important}",
    watchAttrs: ["class"],
  };
  const player = SITE.player;
  const video = () => pip?.v || SITE.video();
  const send = (msg) => new Promise((res) => {
    try { chrome.runtime.sendMessage(msg, (r) => res(r || { state: "offline" })); }
    catch { res({ state: "offline" }); } // extension reloaded under us
  });
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const vidFromUrl = () => SITE.vid() || (SITE.miniActive() ? S.vid : null);
  const fmt = (s) => { s = Math.floor(s); const m = String(Math.floor(s / 60) % 60), ss = String(s % 60).padStart(2, "0");
    return s >= 3600 ? `${Math.floor(s / 3600)}:${m.padStart(2, "0")}:${ss}` : `${m}:${ss}`; };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ---------- overlay (inside the player, so fullscreen follows it) ----------
  const OV_CSS = `
  :host { all: initial; }
  .wrap { position: absolute; inset: 0; pointer-events: none; container-type: inline-size;
    font-family: -apple-system, "PingFang SC", "Hiragino Sans", "Helvetica Neue", sans-serif; }
  .stage { position: absolute; left: 6%; right: 6%; bottom: var(--lift, 5.5%);
    display: flex; flex-direction: column; align-items: center; gap: .28em; text-align: center;
    transition: bottom .22s cubic-bezier(.2,.8,.2,1); }
  .line { display: flex; flex-direction: column; align-items: center; gap: .18em;
    transition: opacity .18s ease, transform .22s cubic-bezier(.2,.8,.2,1); }
  .line.out { opacity: 0; transform: translateY(.25em); }
  .tr, .orig { color: #fff; text-wrap: balance; word-break: auto-phrase; overflow-wrap: anywhere; max-width: 100%;
    text-shadow: 0 0 2px rgba(0,0,0,.85), 0 1px 3px rgba(0,0,0,.7), 0 0 14px rgba(0,0,0,.45); }
  .orig { font-size: max(11px, calc(clamp(12.5px, 2.9cqw, 44px) * var(--k, 1) * var(--u, 1))); font-weight: 600; letter-spacing: .01em; line-height: 1.25; }
  /* the translation shrinks with a long original (less), so it never ends up larger than the line it translates;
     colour instead of opacity keeps the dark shadow at full strength on bright stages */
  .tr { font-size: max(10px, calc(clamp(10.5px, 1.95cqw, 29px) * max(.72, var(--k, 1)) * var(--u, 1))); font-weight: 500; color: rgba(255,255,255,.88); line-height: 1.3; }
  .orig:lang(ja) { font-family: -apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "PingFang SC", sans-serif; }
  .ph { white-space: nowrap; }
  .orig.has-ruby { line-height: 1.75; }
  rt { font-size: .5em; font-weight: 500; opacity: .88; letter-spacing: 0; text-align: center; }
  .solo .orig { font-size: max(11px, calc(clamp(12.5px, 2.9cqw, 44px) * var(--k, 1) * var(--u, 1))); }
  .song { display: flex; align-items: center; gap: .55em; font-size: clamp(11px, 1.25cqw, 17px); font-weight: 600;
    letter-spacing: .04em; color: ${ACCENT}; text-shadow: 0 0 2px rgba(0,0,0,.9), 0 1px 6px rgba(0,0,0,.6);
    opacity: 0; transition: opacity .4s ease; }
  .song::before { content: ""; width: 1.25em; height: .8em; flex: none; border-radius: .15em; background: currentColor;
    filter: drop-shadow(0 1px 2px rgba(0,0,0,.6));
    -webkit-mask: radial-gradient(circle at 0 50%, transparent .14em, #000 .17em) left/51% 100% no-repeat,
                  radial-gradient(circle at 100% 50%, transparent .14em, #000 .17em) right/51% 100% no-repeat; }
  .song.show { opacity: .95; }
  .song { max-width: 100%; }
  .song span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip { position: absolute; left: 12px; top: 12px; display: flex; align-items: center; gap: 8px;
    padding: 6px 11px 6px 9px; border-radius: 999px; background: rgba(12,16,18,.62);
    backdrop-filter: blur(10px) saturate(1.4); -webkit-backdrop-filter: blur(10px) saturate(1.4);
    color: rgba(255,255,255,.92); font-size: 12.5px; font-weight: 500; line-height: 1;
    opacity: 0; transform: translateY(-4px); transition: opacity .2s ease, transform .2s ease; }
  .chip.show { opacity: 1; transform: none; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: ${ACCENT}; flex: none; }
  .busy .dot { animation: breathe 1.6s ease-in-out infinite; }
  .err .dot { background: #ff6b6b; }
  .bar { width: 46px; height: 3px; border-radius: 2px; background: rgba(255,255,255,.18); overflow: hidden; }
  .bar i { display: block; height: 100%; width: 0; background: ${ACCENT}; transition: width .4s ease; }
  @keyframes breathe { 50% { opacity: .35; } }
  @media (prefers-reduced-motion: reduce) { .line, .stage, .chip, .song { transition: none; } .busy .dot { animation: none; } }
  `;
  const ccStyle = document.createElement("style");
  ccStyle.textContent = SITE.ccCss;
  (document.head || document.documentElement).appendChild(ccStyle);
  let ovHost, ov;
  const watched = new WeakSet();
  function ensureOverlay() {
    const p = SITE.overlayParent();
    if (!p) return null;
    if (ovHost && ovHost.isConnected && ovHost.parentNode === p) return ov;
    if (getComputedStyle(p).position === "static") p.style.position = "relative";
    ovHost = document.createElement("div");
    ovHost.id = "encore-overlay";
    ovHost.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:38;";
    const sr = ovHost.attachShadow({ mode: "open" });
    sr.innerHTML = `<style>${OV_CSS}</style><div class="wrap">
      <div class="chip" role="status" aria-live="polite"><span class="dot"></span><span class="msg"></span><span class="bar"><i></i></span></div>
      <div class="stage"><div class="song"></div><div class="line"><div class="orig"></div><div class="tr"></div></div></div></div>`;
    p.appendChild(ovHost);
    // follow the control bar: lift above it while it shows, drop back as soon as it auto-hides (also when paused)
    const ctl = player() || p;
    if (!watched.has(ctl)) { watched.add(ctl); new MutationObserver(liftOverlay).observe(ctl, { attributes: true, attributeFilter: SITE.watchAttrs }); }
    ov = { root: sr, stage: $(".stage", sr), line: $(".line", sr), tr: $(".tr", sr), orig: $(".orig", sr),
      song: $(".song", sr), chip: $(".chip", sr), msg: $(".msg", sr), bar: $(".bar i", sr) };
    applySize();
    return ov;
  }
  // the right column only exists in the two-column layout; elsewhere (narrow window, theater, fullscreen) use the overlay
  const sideUsable = () => SITE.sideUsable();
  const zhOnly = () => {
    const c = S.data?.cues || [];
    // kanji alone is not Chinese: Japanese lines without readings (no-server mode) carry kana
    return c.length > 0 && !c.some((x) => x.tr) && !c.some((x) => x.ruby) && /[\u4e00-\u9fff]/.test(c[0].text || "")
      && !c.some((x) => /[ぁ-ヿ]/.test(x.text || ""));
  };
  function mode() {
    let m = S.mode;
    // a Chinese song has nothing to translate, and uploads often burn its lyrics into the picture: keep it in the side panel
    if (m === "overlay" && zhOnly() && !S.zhOverlay) m = "side";
    if (m === "side" && (!sideUsable() || SITE.miniActive())) m = "overlay";
    return m;
  }
  function overlayVisible() {
    if (!S.on) return false;
    if (mode() === "side") return false;
    if (mode() === "fullscreen") return !!document.fullscreenElement;
    return true;
  }
  function liftOverlay() {
    if (!ov) return;
    const p = player();
    const controls = p && SITE.controlsShown(p);
    // "high" or fullscreen: one notch up, clear of broadcaster logos that sit in the lower third's corner/centre
    const base = S.pos === "high" ? 17 : 5.5;
    ov.stage.style.setProperty("--lift", controls ? `calc(${base}% + ${SITE.controlsPx}px)` : `${base}%`);
  }

  // ---------- side panel (right column, scrolls with the song) ----------
  const SIDE_CSS = `
  :host { all: initial; display: block; margin: 0 0 16px; --fg: #0f0f0f; --dim: rgba(15,15,15,.42); --mut: rgba(15,15,15,.6);
    --card: #f2f2f2; --hl: rgba(15,15,15,.06); --sb: rgba(15,15,15,.2); }
  :host([data-dark]) { --fg: #f1f1f1; --dim: rgba(241,241,241,.42); --mut: rgba(241,241,241,.55); --card: #212121;
    --hl: rgba(255,255,255,.07); --sb: rgba(255,255,255,.18); }
  ::selection { background: ${ACCENT}55; }
  .card { background: var(--card); color: var(--fg); border-radius: 12px; overflow: hidden;
    font-family: -apple-system, "PingFang SC", "Hiragino Sans", "Roboto", sans-serif; }
  [lang="ja"] { font-family: -apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "PingFang SC", sans-serif; }
  header { display: flex; align-items: center; gap: 10px; padding: 12px 10px 12px 14px; }
  .mark { width: 20px; height: 13px; flex: none; border-radius: 2.5px; background: ${ACCENT};
    -webkit-mask: radial-gradient(circle at 0 50%, transparent 2.2px, #000 2.7px) left/51% 100% no-repeat,
                  radial-gradient(circle at 100% 50%, transparent 2.2px, #000 2.7px) right/51% 100% no-repeat; }
  .ttl { flex: 1; min-width: 0; }
  .ttl b { display: block; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ttl span { display: block; font-size: 12px; color: var(--mut); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  button { all: unset; cursor: pointer; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; color: var(--fg); }
  button:hover { background: var(--hl); }
  button:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 1px; }
  button svg { width: 18px; height: 18px; transition: transform .2s ease; }
  .closed button.fold svg { transform: rotate(-90deg); }
  .list { position: relative; max-height: min(56vh, 520px); overflow-y: auto; padding: 8px 6px 18px; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--sb) transparent;
    -webkit-mask: linear-gradient(transparent, #000 8px, #000 calc(100% - 36px), transparent);
            mask: linear-gradient(transparent, #000 8px, #000 calc(100% - 36px), transparent); }
  .closed .list { display: none; }
  .sg { font-size: 11.5px; font-weight: 600; letter-spacing: .06em; color: ${ACCENT}; padding: 14px 8px 4px; }
  :host(:not([data-dark])) .sg { color: #0f8a7f; }
  .sg em { font-style: normal; color: var(--mut); font-weight: 500; letter-spacing: 0; margin-left: 6px; }
  .ln { padding: 8px 8px; border-radius: 8px; cursor: pointer; color: var(--dim); outline: none;
    transform-origin: 0 50%; transition: color .25s ease, background .2s ease, transform .35s cubic-bezier(.2,.8,.2,1), filter .35s ease; }
  .ln:hover { background: var(--hl); color: var(--fg); }
  .ln:focus-visible { box-shadow: inset 0 0 0 2px ${ACCENT}; }
  .ln.now { color: var(--fg); transform: scale(1.12); }
  .ln.now:hover { background: none; }
  .ln .a { font-size: 15px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; max-width: 89%; }
  .ln .b { font-size: 12.5px; line-height: 1.35; margin-top: 2px; overflow-wrap: anywhere; max-width: 89%; }
  .ln.now .a { font-weight: 700; }
  .ln .a.has-ruby { line-height: 1.95; }
  .ln .a rt { font-size: .6em; font-weight: 500; opacity: .9; }
  .ln.now .b { opacity: .8; }
  .empty { padding: 4px 14px 16px; font-size: 13px; color: var(--mut); line-height: 1.6; text-wrap-style: pretty; }
  @media (prefers-reduced-motion: reduce) { .ln, button svg { transition: none; } }
  `;
  let sideHost, side;
  function ensureSide() {
    const col = SITE.sideColumn();
    if (!col) return null;
    if (sideHost && sideHost.isConnected) return side;
    sideHost = document.createElement("div");
    sideHost.id = "encore-side";
    const sr = sideHost.attachShadow({ mode: "open" });
    sr.innerHTML = `<style>${SIDE_CSS}</style><div class="card">
      <header><span class="mark" aria-hidden="true"></span><div class="ttl"><b>Encore</b><span></span></div>
      <button class="pipbtn" aria-label="${T("画中画：视频和歌词一起悬浮 (Alt+P)")}" title="${T("画中画 (Alt+P)")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><rect x="12" y="11.5" width="7" height="5.5" rx="1.2" fill="currentColor" stroke="none"/></svg></button>
      <button class="fold" aria-label="${T("收起歌词")}" title="${T("收起")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button></header>
      <div class="list" tabindex="0" aria-label="${T("歌词")}"></div></div>`;
    const anchor = SITE.sideAnchor();
    if (anchor && anchor.parentNode === col) col.insertBefore(sideHost, anchor);
    else col.prepend(sideHost);
    side = { root: sr, card: $(".card", sr), title: $(".ttl b", sr), sub: $(".ttl span", sr), list: $(".list", sr), fold: $(".fold", sr) };
    $(".pipbtn", sr).onclick = () => openPip();
    side.fold.onclick = () => {
      const c = side.card.classList.toggle("closed");
      side.fold.setAttribute("aria-label", T(c ? "展开歌词" : "收起歌词"));
    };
    side.list.addEventListener("wheel", () => (S.lastScroll = performance.now()), { passive: true });
    side.list.addEventListener("touchmove", () => (S.lastScroll = performance.now()), { passive: true });
    side.list.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.closest?.(".ln")) { e.preventDefault(); e.target.click(); }
    });
    side.list.addEventListener("click", (e) => {
      const ln = e.target.closest(".ln");
      const v = video();
      if (ln && v) { v.currentTime = Math.max(0, +ln.dataset.t - S.nudge + 0.05); v.play?.(); }
    });
    return side;
  }
  function pageIsDark() {
    if (!BILI) return document.documentElement.hasAttribute("dark");
    // Bilibili (and themes like BewlyBewly) have no single flag: read the colour actually behind the column
    for (let e = SITE.sideColumn(); e; e = e.parentElement) {
      const m = getComputedStyle(e).backgroundColor.match(/\d+(\.\d+)?/g);
      if (m && (m.length < 4 || +m[3] > 0.5)) return (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) < 110;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function syncDark() { if (sideHost) sideHost.toggleAttribute("data-dark", pageIsDark()); }
  function buildSide() {
    if (!side) return;
    const d = S.data || {};
    const cues = d.cues || [];
    const sig = `${cues.length}|${cues.filter((c) => c.tr).length}|${(d.songs || []).length}|${S.kana}|${S.showTr}`;
    if (sig === S.sideSig) return;
    S.sideSig = sig;
    let html = "";
    let last = -1;
    cues.forEach((c, i) => {
      if (c.song !== last) {
        last = c.song;
        const s = d.songs[c.song];
        if (s) html += `<div class="sg">${esc(s.track)}<em>${esc(s.artist)} · ${fmt(s.t0)}</em></div>`;
      }
      const main = c.ruby && S.kana ? `<div class="a has-ruby" lang="ja">${rubyHtml(c.ruby)}</div>` : `<div class="a"${/[ぁ-ヿ]/.test(c.text) ? ' lang="ja"' : ""}>${esc(c.text)}</div>`;
      html += `<div class="ln" role="button" tabindex="0" data-i="${i}" data-t="${c.t}">${main}${c.tr && S.showTr ? `<div class="b">${esc(c.tr)}</div>` : ""}</div>`;
    });
    side.list.innerHTML = html || `<div class="empty">${T(S.data?.state === "done" ? "没认出能对上的歌。<br>LRCLIB 里可能没有这首，或者现场改得太多。" : "歌词对好后会出现在这里。")}</div>`;
    S.idx = -2; // force re-highlight
  }

  // ---------- status ----------
  let chipTimer = 0;
  function status(text, { busy = false, err = false, progress = null, hold = false } = {}) {
    const o = ensureOverlay();
    if (o) {
      o.chip.classList.toggle("busy", busy);
      o.chip.classList.toggle("err", err);
      o.msg.textContent = text;
      o.bar.parentNode.style.display = progress == null ? "none" : "";
      if (progress != null) o.bar.style.width = `${Math.round(progress * 100)}%`;
      o.chip.classList.toggle("show", !!text && mode() !== "side" && (mode() !== "fullscreen" || !!document.fullscreenElement));
      clearTimeout(chipTimer);
      if (text && !busy && !err && !hold) chipTimer = setTimeout(() => o.chip.classList.remove("show"), 2600);
    }
    if (side) side.sub.textContent = text || summary();
  }
  function summary() {
    const s = S.data?.songs || [];
    if (!s.length) return "";
    return s.length === 1 ? `${s[0].track} · ${s[0].artist}` : T("{0} 首 · {1}", s.length, s.map((x) => x.track).join(" / "));
  }

  function applySize() {
    for (const el of [ov?.root.querySelector(".wrap"), pip && pip.line?.closest(".pipwrap")]) if (el) el.style.setProperty("--u", S.size);
  }
  function setSize(v) {
    S.size = Math.max(0.6, Math.min(1.6, v));
    chrome.storage.local.set({ size: S.size });
    applySize();
    flash(T("歌词字号 {0}%", Math.round(S.size * 100)));
  }
  function zhNotice() {
    if (S.mode === "overlay" && zhOnly() && !S.zhOverlay && mode() === "side")
      flash(T("中文歌，歌词放在右侧栏；想放到画面上，在弹窗选「字幕」"));
  }
  function flash(text) {
    const o = ensureOverlay();
    if (!o) return;
    S.flashUntil = performance.now() + 2400;
    o.root.host.style.display = "";
    o.stage.style.visibility = overlayVisible() ? "" : "hidden";
    o.chip.classList.remove("busy", "err");
    o.msg.textContent = text;
    o.bar.parentNode.style.display = "none";
    o.chip.classList.add("show");
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => { o.chip.classList.remove("show"); tick(); }, 2400);
  }

  // ---------- data ----------
  async function fetchJob(start, force = false, auto = false) {
    const vid = S.vid;
    let r = await send({ type: "job", vid, start, force, auto, watch: true });
    if (vid !== S.vid) return null;
    // no local server: official videos / studio uploads still get LRCLIB's own timing (YouTube only)
    let liteMiss = false;
    if (r.state === "offline" && !BILI && (start || S.on || S.autoOn)) {
      const L = await liteJob(vid);
      if (vid !== S.vid) return null;
      if (L) { clearTimeout(S.retry); r = L; } else liteMiss = true;
    }
    if (r.state === "offline") {
      // only speak up when asked; a passive page visit with the server off stays silent
      if (start || S.on) {
        status(liteMiss ? T("没开本机服务：免装模式只对得上官方 MV 和录音室版") : T("连不上本机服务，正在重试…"), liteMiss ? { hold: true } : { err: true });
        // the service restarts in a few seconds (launchd); keep trying instead of leaving a stale error up
        clearTimeout(S.retry);
        S.retry = setTimeout(() => { if (vid === S.vid) fetchJob(start, force).then((x) => {
          if (x && (x.state === "queued" || x.state === "running")) startPoll();
          paintButton();
        }); }, 3000);
      }
      return r;
    }
    clearTimeout(S.retry);
    if (r.state === "none") {
      // we were waiting on a job the service no longer knows (it restarted): ask again instead of hanging on "排队"
      if (S.poll && !start) return fetchJob(true, force);
      return r;
    }
    S.data = r;
    if (r.state === "error") {
      // our own Chinese messages (download blocked, video unavailable...) are worth showing; raw exceptions are not
      const m = r.message || "";
      status(/[\u4e00-\u9fff]/.test(m) ? T("没对上：{0}", T.server(m)) : T("处理出错了，再点一次票根重试"), { err: true });
      stopPoll();
    } else if (r.state === "done" && r.skipped) {
      stopPoll();
      if (!S.doneShown) { S.doneShown = true; status(T("不是音乐视频，已跳过")); }
    } else if (r.state === "done") {
      stopPoll();
      setTimeout(prepareNext, 1500);
      if (!S.doneShown) {
        S.doneShown = true;
        const n = (r.cues || []).length;
        status(!n ? T("没认出能对上的歌") : r.lite ? T("免装模式 · {0} · {1} 句", r.songs[0].track, n) : T("已对好 {0} 首 · {1} 句", (r.songs || []).length, n), { hold: !n });
        if (n) setTimeout(zhNotice, 2700);
        if (!n) setTimeout(() => status(""), 6000);
      } else status("");
    } else {
      const msg = r.state === "queued" && r.stage !== "看看是不是音乐…"
        ? (r.position > 1 ? T("等另外 {0} 个视频先对完", r.position - 1) : T("马上开始")) : T.server(r.stage) || T("准备中");
      status(msg, { busy: true, progress: r.progress || 0 });
    }
    S.idx = -2;
    if (side) buildSide();
    syncTrack();
    tick();
    return r;
  }
  // the page-world script publishes the playing video's title, channel and length; wait briefly for this video's
  async function liteJob(vid) {
    for (let i = 0; i < 20; i++) {
      let m = null;
      try { m = JSON.parse(document.documentElement.getAttribute("data-encore-meta") || "null"); } catch { /* half written */ }
      if (m && m.id === vid && m.len) return send({ type: "lite", meta: m }).then((r) => (r && r.state === "done" ? r : null));
      await new Promise((ok) => setTimeout(ok, 250));
    }
    return null;
  }
  function startPoll() {
    stopPoll();
    send({ type: "netease" });
    // while a job runs, also let the background serve NetEase orders promptly (the server waits for them)
    S.poll = setInterval(() => { fetchJob(false); send({ type: "netease" }); }, 2000);
  }
  function stopPoll() { clearInterval(S.poll); S.poll = 0; }

  async function start(force = false, auto = false) {
    S.on = true;
    S.doneShown = false;
    mount();
    status(T(auto ? "自动对时…" : "开始对时…"), { busy: true, progress: 0 });
    const r = await fetchJob(true, force, auto);
    if (r && (r.state === "queued" || r.state === "running")) startPoll();
    paintButton();
  }
  // Ticket button / Alt+L: the master switch. On stays on for every following video (cached lyrics show, new
  // music videos get aligned automatically, non-music ones are skipped); off turns Encore off everywhere.
  function toggle() {
    if (!S.vid) return;
    const turnOn = !(S.autoOn ?? S.on);
    S.autoOn = turnOn;
    chrome.storage.local.set({ autoOn: turnOn });
    if (turnOn) {
      chrome.storage.local.remove(`off:${S.vid}`);
      if (!S.data || ["none", "offline", "error"].includes(S.data.state) || S.data.skipped) return start();
      S.on = true;
    } else {
      S.on = false;
      stopPoll();
      status("");
    }
    mount();
    paintButton();
  }
  // Popup "这个视频不显示": just this video, remembered (pictures that already carry lyrics)
  function toggleVideo() {
    if (!S.vid) return;
    if (!S.data || ["none", "offline", "error"].includes(S.data.state)) return start();
    S.on = !S.on;
    if (S.on) chrome.storage.local.remove(`off:${S.vid}`); else chrome.storage.local.set({ [`off:${S.vid}`]: 1 });
    mount();
    paintButton();
  }

  // ---------- drawing ----------
  function lastStarted(t) {
    const c = S.data?.cues;
    if (!c || !c.length) return -1;
    let lo = 0, hi = c.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (c[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1;
    }
    return ans;
  }
  function find(t) {
    const i = lastStarted(t);
    return i >= 0 && t < S.data.cues[i].e ? i : -1;
  }
  let songTimer = 0;
  // Long lines shrink so they stay on one row: estimate the line's width in "em" (CJK ≈ 1, Latin ≈ 0.55)
  // and scale the original down past ~24em, never below 62%. Latin also sits a notch smaller than CJK,
  // because at the same size it reads larger.
  function fitScale(text) {
    let w = 0, cjk = false;
    for (const ch of text) {
      if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch)) { w += 1; cjk = true; } else w += ch === " " ? 0.3 : 0.55;
    }
    const k = Math.max(0.62, Math.min(1, 24 / Math.max(1, w))) * (cjk ? 1 : 0.88);
    return k.toFixed(3);
  }
  // CJK lines only break between clauses (after punctuation or spaces), never inside a word
  const KANA = /[\u3040-\u30ff]/, HAN = /[\u4e00-\u9fff]/;
  // Japanese readings: segments [[base, reading], ...] -> <ruby>base<rt>reading</rt></ruby>, wrapped by clause
  function rubyInto(el, segs) {
    el.lang = "ja";
    el.replaceChildren();
    el.classList.add("has-ruby");
    let span = document.createElement("span");
    span.className = "ph";
    for (const [base, read] of segs) {
      if (read) {
        const r = document.createElement("ruby");
        r.append(base);
        const rt = document.createElement("rt");
        rt.textContent = read;
        r.append(rt);
        span.append(r);
      } else {
        // break clauses after punctuation / spaces so long lines wrap between phrases
        const parts = base.split(/(?<=[、。！？!?,，\s　])/);
        parts.forEach((part, i) => {
          span.append(part);
          if (i < parts.length - 1) { el.append(span); span = document.createElement("span"); span.className = "ph"; }
        });
      }
    }
    el.append(span);
  }
  const rubyHtml = (segs) => segs.map(([b, r]) => (r ? `<ruby>${esc(b)}<rt>${esc(r)}</rt></ruby>` : esc(b))).join("");
  function phrase(el, text) {
    el.classList.remove("has-ruby");
    el.lang = KANA.test(text) ? "ja" : HAN.test(text) ? "zh-Hans" : "";
    el.replaceChildren();
    if (!HAN.test(text) && !KANA.test(text)) { el.textContent = text; return; }
    for (const part of text.split(/(?<=[，、。！？；：,.!?;:\s　])/)) {
      const span = document.createElement("span");
      if ([...part].length <= 16) span.className = "ph";
      span.textContent = part;
      el.append(span);
    }
  }
  function render(i) {
    const c = i >= 0 ? S.data.cues[i] : null;
    if (ov && overlayVisible()) {
      const swap = () => {
        phrase(ov.tr, c ? c.tr || "" : "");
        if (c && c.ruby && S.kana) rubyInto(ov.orig, c.ruby); else phrase(ov.orig, c ? c.text : "");
        ov.line.style.setProperty("--k", fitScale(c ? c.text : ""));
        ov.orig.lang = c && /[ぁ-ヿ]/.test(c.text) ? "ja" : "";   // Japanese glyphs for kanji in Japanese lines
        ov.line.classList.toggle("solo", !!c && !c.tr);
        ov.tr.style.display = c && c.tr && S.showTr ? "" : "none";
        ov.line.classList.remove("out");
      };
      if (reduce.matches || !ov.orig.textContent) swap();
      else { ov.line.classList.add("out"); setTimeout(swap, 120); }
      if (c && c.song !== S.song) {
        ov.song.classList.remove("show");
        S.song = c.song;
        const s = S.data.songs[c.song];
        const opening = i === 0 || S.data.cues[i - 1].song !== c.song; // first line of the song, reached by playing
        if (s && opening) {
          ov.song.replaceChildren(Object.assign(document.createElement("span"), { textContent: `${s.track} · ${s.artist}` }));
          ov.song.classList.add("show");
          clearTimeout(songTimer);
          songTimer = setTimeout(() => ov.song.classList.remove("show"), 4200);
        }
      }
    }
    if (pip) {  // the PiP window always shows the lyric, whatever the page's display mode
      phrase(pip.tr, c ? c.tr || "" : "");
      if (c && c.ruby && S.kana) rubyInto(pip.orig, c.ruby); else phrase(pip.orig, c ? c.text : "");
      pip.line.style.setProperty("--k", fitScale(c ? c.text : ""));
      pip.orig.lang = c && /[ぁ-ヿ]/.test(c.text) ? "ja" : "";
      pip.line.classList.toggle("solo", !!c && !c.tr);
      pip.tr.style.display = c && c.tr && S.showTr ? "" : "none";
    }
    if (side) {
      // between lines the panel keeps the last sung line lit, so it never jumps back to the top
      const v = video();
      const k = i >= 0 ? i : v && v.currentTime + S.nudge < (S.data.cues[0]?.t ?? 0) ? -1 : lastStarted((v?.currentTime || 0) + S.nudge);
      side.root.querySelectorAll(".ln.now").forEach((x) => x.classList.remove("now"));
      if (k >= 0) {
        const el = side.root.querySelector(`.ln[data-i="${k}"]`);
        if (el) {
          el.classList.add("now");
          if (performance.now() - S.lastScroll > 3500 && !side.card.classList.contains("closed")) {
            const L = side.list;
            const want = el.offsetTop - L.clientHeight * 0.32;
            // land on a line boundary so the top row is never cut in half under the header
            const rows = [...L.querySelectorAll(".ln, .sg")];
            const first = rows.find((r) => r.offsetTop >= want) || el;
            L.scrollTo({ top: Math.max(0, first.offsetTop - 8), behavior: reduce.matches ? "auto" : "smooth" });
          }
        }
      }
    }
  }
  function tick() {
    const v = video();
    if (!v || !S.data) return;
    if (ov) {
      const show = overlayVisible();
      // a style-change notice stays up even in side / fullscreen-only modes, without the lyric line
      ov.root.host.style.display = show || performance.now() < (S.flashUntil || 0) ? "" : "none";
      ov.stage.style.visibility = show ? "" : "hidden";
    }
    liftOverlay();
    const i = find(v.currentTime + S.nudge);
    if (i !== S.idx) { S.idx = i; render(i); }
    // two subtitle layers on top of each other help nobody: for the whole of a song we have lyrics for, YouTube's CC
    // steps aside. Only per line, the CC flashed back in every gap between lines (talk between songs still shows)
    const t = v.currentTime + S.nudge;
    const inSong = (S.data.songs || []).some((s) => t >= s.t0 - 3 && t <= s.t1 + 3);
    player()?.classList.toggle("encore-lyric-showing", overlayVisible() && (i >= 0 || inSong));
  }
  function loop() {
    tick();
    const v = video();
    S.raf = v && !v.paused && S.on ? requestAnimationFrame(loop) : 0;
  }
  function kick() { if (!S.raf) S.raf = requestAnimationFrame(loop); }

  // ---------- system picture-in-picture: lyrics as a native subtitle track ----------
  // Chrome's own PiP window shows only the video element; a text track on that element is the one thing that can
  // travel with it. It stays hidden on the page (our overlay draws there) and is shown only while in system PiP.
  const tracks = new WeakMap();
  function syncTrack() {
    const v = SITE.video();
    const cues = S.data?.cues || [];
    if (!v || !cues.length) return;
    let t = tracks.get(v);
    if (!t) { t = v.addTextTrack("subtitles", "Encore", "zh"); t.mode = "hidden"; tracks.set(v, t); }
    const sig = `${S.vid}|${cues.length}|${cues.filter((c) => c.tr).length}`;
    if (t._sig === sig) return;
    t._sig = sig;
    for (const c of [...(t.cues || [])]) t.removeCue(c);
    for (const c of cues) {
      try { t.addCue(new VTTCue(c.t, c.e, c.tr ? `${c.tr}\n${c.text}` : c.text)); } catch { /* odd timing */ }
    }
    t.mode = document.pictureInPictureElement === v ? "showing" : "hidden";
  }
  document.addEventListener("enterpictureinpicture", (e) => {
    syncTrack();
    const t = tracks.get(e.target);
    if (t && S.data?.cues?.length) t.mode = "showing";
  }, true);
  document.addEventListener("leavepictureinpicture", (e) => { const t = tracks.get(e.target); if (t) t.mode = "hidden"; }, true);

  // ---------- picture-in-picture: the video plus lyrics in an always-on-top window ----------
  // Native video PiP only shows the picture; Document PiP (Chrome 116+) takes any HTML, so the video element moves
  // into it for the duration and goes back to its place when the window closes.
  const PIP_CSS = `html,body{margin:0;height:100%;background:#000;overflow:hidden}
    .pipwrap{position:fixed;inset:0;container-type:inline-size;font-family:-apple-system,"PingFang SC","Hiragino Sans",sans-serif}
    .pipwrap video,.pipwrap bwp-video{position:absolute;inset:0;width:100%!important;height:100%!important;object-fit:contain;
      transform:none!important;left:0!important;top:0!important}
    .stage{position:absolute;left:5%;right:5%;bottom:6%;display:flex;flex-direction:column;align-items:center;text-align:center;pointer-events:none}
    .line{display:flex;flex-direction:column;align-items:center;gap:.18em}
    .tr,.orig{color:#fff;text-wrap:balance;overflow-wrap:anywhere;max-width:100%;
      text-shadow:0 0 2px rgba(0,0,0,.9),0 1px 3px rgba(0,0,0,.75),0 0 12px rgba(0,0,0,.5)}
    .orig{font-size:max(11px,calc(clamp(12px,3.9cqw,34px) * var(--k,1) * var(--u,1)));font-weight:600;line-height:1.25}
    .orig:lang(ja){font-family:-apple-system,"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","PingFang SC",sans-serif}
    .tr{font-size:max(10px,calc(clamp(10px,2.7cqw,24px) * max(.72,var(--k,1)) * var(--u,1)));font-weight:500;color:rgba(255,255,255,.88);line-height:1.3}
    .orig.has-ruby{line-height:1.75} rt{font-size:.5em;opacity:.88} .ph{white-space:nowrap}`;
  async function openPip() {
    if (pip && !pip.win.closed) { pip.win.close(); return; }
    pip = null;  // a window closed behind our back (e.g. while the page navigated) no longer counts
    const v = SITE.video();
    if (!v) { flash(T("这一页没有可以画中画的视频")); return; }
    if (!("documentPictureInPicture" in window)) { flash(T("这个 Chrome 版本还不支持带歌词的画中画")); return; }
    // The video element itself moves into the PiP window (Chrome then treats it as visible, so it keeps decoding
    // while the page sits in a background tab) and returns to its place when the window closes.
    const ratio = v.videoWidth && v.videoHeight ? v.videoHeight / v.videoWidth : 9 / 16;
    let win;
    try {
      win = await documentPictureInPicture.requestWindow({ width: 640, height: Math.round(640 * ratio) });
    } catch {
      flash(T("画中画没打开：先点一下视频画面，再按 Alt+P"));  // Chrome wants a fresh click or key on the page
      return;
    }
    const st = win.document.createElement("style");
    st.textContent = PIP_CSS + `.pipwrap{cursor:pointer}`;
    win.document.head.append(st);
    win.document.title = "Encore";
    win.document.body.innerHTML = `<div class="pipwrap"><div class="stage"><div class="line"><div class="orig"></div><div class="tr"></div></div></div></div>`;
    const wrap = win.document.querySelector(".pipwrap");
    const holder = document.createComment("encore-pip");
    const oldCss = v.style.cssText, wasPlaying = !v.paused;
    v.parentNode.insertBefore(holder, v);
    wrap.prepend(v);
    if (wasPlaying) v.play().catch(() => {});
    pip = { win, v, tr: wrap.querySelector(".tr"), orig: wrap.querySelector(".orig"), line: wrap.querySelector(".line") };
    S.pipWin = win;
    applySize();
    const step = () => { if (!pip) return; tick(); win.requestAnimationFrame(step); };  // the PiP window's own clock
    win.requestAnimationFrame(step);
    wrap.addEventListener("click", () => (v.paused ? v.play() : v.pause()));
    win.addEventListener("keydown", (e) => {
      if (e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_") {  // size, right where it's being watched
        e.preventDefault();
        setSize(Math.round((S.size + (e.key === "-" || e.key === "_" ? -0.1 : 0.1)) * 100) / 100);
        return;
      }
      if (e.code === "Space") { e.preventDefault(); v.paused ? v.play() : v.pause(); }
      if (e.code === "ArrowLeft") v.currentTime -= 5;
      if (e.code === "ArrowRight") v.currentTime += 5;
    });
    win.addEventListener("pagehide", () => {
      const playing = !v.paused;
      v.style.cssText = oldCss;
      if (holder.parentNode) holder.replaceWith(v);
      pip = null; S.pipWin = null;
      if (playing) v.play().catch(() => {});
      S.raf = 0; S.idx = -2; tick(); kick();
    });
    S.idx = -2; tick();
  }

  function mount() {
    if (!S.on) {
      player()?.classList.remove("encore-lyric-showing");
      if (ovHost) ovHost.style.display = "none";
      if (sideHost) sideHost.remove(), (sideHost = null), (side = null);
      return;
    }
    ensureOverlay();
    if (mode() === "side") { ensureSide(); syncDark(); S.sideSig = ""; buildSide(); status(""); }
    else if (sideHost) { sideHost.remove(); sideHost = null; side = null; }
    S.idx = -2;
    tick();
    kick();
  }

  // ---------- player button ----------
  let btn;
  function ensureButton() {
    const bar = SITE.buttonBar();
    if (!bar || (btn && btn.isConnected)) return;
    btn = document.createElement(BILI ? "div" : "button");
    btn.className = BILI ? "bpx-player-ctrl-btn encore-btn" : "ytp-button encore-btn";
    if (BILI) { btn.setAttribute("role", "button"); btn.tabIndex = 0; btn.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }; }
    const tip = T("Encore 歌词 (Alt+L) · 画中画：Shift+点击或 Alt+P");
    btn.setAttribute("aria-label", tip);
    btn.setAttribute("data-tooltip-title", tip);
    btn.title = tip;
    // the plugin's own object: a ticket stub with two lyric lines; outlined when off, filled stage-teal when on
    btn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;vertical-align:top;";
    btn.innerHTML = `<svg viewBox="7 6 22 24" width="${BILI ? 22 : 24}" height="${BILI ? 22 : 24}" style="display:block" aria-hidden="true">
      <path class="encore-stub" d="M11 11.5h14a2 2 0 0 1 2 2v2.6a1.9 1.9 0 0 0 0 3.8v2.6a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2v-2.6a1.9 1.9 0 0 0 0-3.8v-2.6a2 2 0 0 1 2-2z"
        fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>
      <path class="encore-lines" d="M13.6 16.2h8.8M13.6 19.8h5.8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); if (e.shiftKey) openPip(); else toggle(); });
    bar.prepend(btn);
    paintButton();
  }
  function paintButton() {
    const stub = btn?.querySelector(".encore-stub"), lines = btn?.querySelector(".encore-lines");
    const lit = S.autoOn ?? S.on;
    if (stub) {
      stub.setAttribute("fill", lit ? ACCENT : "none");
      stub.setAttribute("stroke", lit ? ACCENT : "#fff");
      lines.setAttribute("stroke", lit ? "#062b27" : "#fff");
    }
    btn?.setAttribute("aria-pressed", String(!!lit));
  }

  // ---------- navigation ----------
  async function onNavigate() {
    await ready;
    if (!SITE.vid() && S.vid) {
      // leaving the watch page may just mean "continue in the miniplayer": the mini flag lands a moment later
      await new Promise((r) => setTimeout(r, 800));
      if (SITE.miniActive() || (video() && !video().paused && player()?.closest("ytd-miniplayer"))) return;
    }
    const vid = vidFromUrl();
    ensureButton();
    if (vid === S.vid) return;
    // leaving a video whose lyrics are still being made: skipped within 45 s = not wanted (cancel);
    // listened longer = maybe later (finish it in the background). Either way the new video goes first.
    const busy = S.data && (S.data.state === "queued" || S.data.state === "running");
    if (S.vid && busy) send({ type: "leave", vid: S.vid, keep: performance.now() - (S.navAt || 0) >= 45000 });
    // a next-up song we prepared but the user went somewhere else: stop preparing it
    for (const nx of prepared) if (nx !== vid) send({ type: "leave", vid: nx, keep: false });
    prepared.clear();
    stopPoll();
    S.navAt = performance.now();
    S.vid = vid; S.data = null; S.idx = -1; S.song = -1; S.sideSig = ""; S.doneShown = true;
    S.on = false;
    mount();
    paintButton();
    if (!vid) return;
    loadParts();
    const st = await chrome.storage.local.get([`nudge:${vid}`, `zhOverlay:${vid}`]);
    S.nudge = st[`nudge:${vid}`] || 0;
    S.zhOverlay = !!st[`zhOverlay:${vid}`];
    const r = await fetchJob(false);
    if (vid !== S.vid || S.autoOn === false) return;   // master switch off: stay quiet
    const off = (await chrome.storage.local.get([`off:${vid}`]))[`off:${vid}`];
    if (off || !r) return;                               // hidden for this video only
    if (r.state === "done" && (r.cues || []).length) { S.on = true; mount(); paintButton(); zhNotice(); setTimeout(prepareNext, 3000); }
    else if (r.state === "queued" || r.state === "running") {
      // it may be waiting in the background queue: say "this one is being watched now" so it jumps to the front
      S.on = true; S.doneShown = false; mount(); paintButton();
      await fetchJob(true, false, false);
      startPoll();
    }
    else if (r.state === "none" && S.autoOn) start(false, true);  // switch on: align this one by itself (music only)
  }

  // ---------- wiring ----------
  const ready = chrome.storage.local.get(["mode", "pos", "kana", "autoOn", "size", "showTr", "nextUp"]).then((s) => {
    S.mode = s.mode || "overlay"; S.pos = s.pos || "low"; S.kana = s.kana !== "off"; S.autoOn = s.autoOn;
    S.showTr = s.showTr !== "off"; S.nextUp = s.nextUp !== "off";
    S.size = typeof s.size === "number" ? s.size : 1;
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.mode) {
      S.mode = ch.mode.newValue;
      // choosing 字幕 on a Chinese song means "yes, on the picture" for this video
      if (S.vid && zhOnly()) { S.zhOverlay = S.mode === "overlay"; chrome.storage.local.set({ [`zhOverlay:${S.vid}`]: S.zhOverlay ? 1 : 0 }); }
      // picking a style means "show me lyrics like this": reveal them, and always say what happened
      const has = (S.data?.cues || []).length > 0;
      if (has && !S.on) { S.on = true; paintButton(); }
      mount();
      const name = T({ overlay: "字幕", side: "侧栏", fullscreen: "仅全屏" }[S.mode]);
      const msg = !S.vid ? "" : !has ? (S.poll ? "" : T("这个视频还没对时，点播放器里的票根按钮开始"))
        : S.mode === "fullscreen" && !document.fullscreenElement ? T("仅全屏：全屏时才显示歌词")
        : S.mode === "side" && mode() !== "side" ? T("窗口太窄，侧栏放不下，先用字幕显示") : T("已切到{0}", name);
      if (msg) flash(msg);
    }
    if (ch.pos) { S.pos = ch.pos.newValue; liftOverlay(); }
    if (ch.size && typeof ch.size.newValue === "number") { S.size = ch.size.newValue; applySize(); }
    if (ch.showTr) { S.showTr = ch.showTr.newValue !== "off"; S.idx = -2; S.sideSig = ""; if (side) buildSide(); tick(); }
    if (ch.nextUp) S.nextUp = ch.nextUp.newValue !== "off";
    if (ch.kana) { S.kana = ch.kana.newValue !== "off"; S.idx = -2; S.sideSig = ""; if (side) buildSide(); tick(); }
  });
  // ---------- next up: prepare the next song of a playlist / mix (or the next part on Bilibili) ----------
  const prepared = new Set(), preparedAt = new Map();
  function nextUp() {
    if (BILI) {
      const i = S.parts.indexOf(S.vid);
      return i >= 0 && i + 1 < S.parts.length ? S.parts[i + 1] : "";
    }
    if (!new URL(location.href).searchParams.get("list")) return "";  // no playlist: nothing to prepare
    return document.documentElement.getAttribute("data-encore-next") || "";
  }
  function nextTitle(nx) {
    if (!nx || BILI) return "";
    const a = [...document.querySelectorAll("ytd-playlist-panel-video-renderer a")].find((x) => x.href.includes(`v=${nx}`));
    return (a?.closest("ytd-playlist-panel-video-renderer")?.querySelector("#video-title")?.textContent || "").trim();
  }
  function prepareNext() {
    if (!S.autoOn || !S.nextUp) return;
    const nx = nextUp();
    // re-announce every 20 s: harmless on the service, and it survives a service restart (which forgets "next")
    if (!nx || nx === S.vid || (prepared.has(nx) && performance.now() - (preparedAt.get(nx) || 0) < 20000)) return;
    prepared.add(nx); preparedAt.set(nx, performance.now());
    send({ type: "job", vid: nx, start: true, auto: true, soon: true });  // music check first; skipping the song cancels it
  }

  // ---------- playlist prefetch ----------
  // Bilibili multi-part videos (分P): parts come from the public pagelist API, not the (theme-dependent) DOM
  S.parts = [];
  async function loadParts() {
    S.parts = [];
    const bv = (S.vid || "").split("_p")[0];
    if (!BILI || !bv) return;
    try {
      const r = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${bv}`).then((x) => x.json());
      const pages = (r && r.data) || [];
      if (pages.length > 1) S.parts = pages.map((pg) => (pg.page === 1 ? bv : `${bv}_p${pg.page}`));
    } catch { /* no parts list: single video */ }
  }
  const listId = () => (BILI ? (S.parts.length > 1 ? (S.vid || "").split("_p")[0] : null) : new URL(location.href).searchParams.get("list"));
  function playlistIds() {
    if (BILI) return S.parts;
    const sel = location.pathname === "/playlist" ? "ytd-playlist-video-renderer a#video-title"
      : "ytd-playlist-panel-video-renderer a#wc-endpoint, ytd-playlist-panel-video-renderer a";
    const ids = [...document.querySelectorAll(sel)].map((a) => (a.href.match(/[?&]v=([\w-]{11})/) || [])[1]).filter(Boolean);
    return [...new Set(ids)];
  }
  async function collectPlaylist() {
    if (BILI) { if (!S.parts.length) await loadParts(); return S.parts; }
    // the playlist page loads 100 at a time; scroll until the count stops growing
    let ids = playlistIds(), last = -1;
    for (let k = 0; location.pathname === "/playlist" && ids.length !== last && k < 20; k++) {
      last = ids.length;
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 900));
      ids = playlistIds();
    }
    if (location.pathname === "/playlist") window.scrollTo(0, 0);
    return ids;
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type === "prefetch") {
      collectPlaylist().then((ids) => send({ type: "batch", ids }).then((r) => reply({ ...r, sent: ids.length })));
      return true;
    }
    if (msg.type === "toggle") toggle();
    if (msg.type === "toggleVideo") toggleVideo();
    if (msg.type === "seek") { const v = video(); if (v) { v.currentTime = Math.max(0, msg.t - S.nudge); v.play?.(); } }
    if (msg.type === "nudge") {
      S.nudge = msg.reset ? 0 : Math.round((S.nudge + msg.delta) * 100) / 100;
      chrome.storage.local.set({ [`nudge:${S.vid}`]: S.nudge });
      S.idx = -2; tick();
      reply({ nudge: S.nudge });
    }
    if (msg.type === "start") start(!!msg.force);
    if (msg.type === "state") {
      const v = video(), now = (v?.currentTime || 0) + S.nudge, cs = S.data?.cues || [];
      const ci = lastStarted(now), cue = cs[ci >= 0 ? ci : 0];
      S.popupExtra = { dur: v?.duration || 0, now, cue: cue && { text: cue.text, tr: cue.tr || "", ruby: cue.ruby || null, live: ci >= 0 && now < cue.e } };
    }
    if (msg.type === "state") reply({ ...S.popupExtra, next: nextUp(), nextSent: prepared.has(nextUp()), nextTitle: nextTitle(nextUp()), site: BILI ? "bili" : "yt", vid: S.vid, on: S.on, autoOn: S.autoOn, nudge: S.nudge,
      title: S.data?.title || document.title.replace(/ - YouTube$|_哔哩哔哩_bilibili$/, ""), list: listId(), listCount: playlistIds().length, data: S.data && { state: S.data.state, stage: S.data.stage, songs: S.data.songs, n: (S.data.cues || []).length, skipped: S.data.skipped, source: S.data.source, ja: (S.data.cues || []).some((c) => c.ruby), tr: (S.data.cues || []).some((c) => c.tr), position: S.data.position, progress: S.data.progress } });
  });
  document.addEventListener("yt-navigate-finish", onNavigate);
  let neTick = 0;
  setInterval(() => {
    if (vidFromUrl() !== S.vid) return onNavigate();
    // a next-up song is being prepared: serve its NetEase lookups promptly instead of once a minute
    neTick++;
    if (prepared.size && !S.poll && neTick % 4 === 0) send({ type: "netease" });
    if (S.on && S.data?.state === "done" && neTick % 5 === 0) prepareNext();
    ensureButton();
    // YouTube re-renders the right column and the player; put our pieces back if they were dropped
    const want = S.on && mode() === "side";
    if (want !== !!(sideHost && sideHost.isConnected)) { if (!want && sideHost) sideHost.remove(); sideHost = null; side = null; mount(); }
    if (S.on && ovHost && !ovHost.isConnected) { ovHost = null; ov = null; mount(); }
  }, 1000);
  for (const ev of ["play", "playing", "seeked", "ratechange"]) document.addEventListener(ev, (e) => { if (e.target === video()) { S.idx = -2; kick(); } }, true);
  document.addEventListener("timeupdate", (e) => { if (e.target === video() && !S.raf) tick(); }, true);
  document.addEventListener("fullscreenchange", () => { S.idx = -2; status(""); tick(); });
  new MutationObserver(syncDark).observe(document.documentElement, { attributes: true, attributeFilter: ["dark"] });
  addEventListener("keydown", (e) => {
    if (e.altKey && (e.code === "KeyP")) {
      const tag = (e.composedPath()[0]?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.composedPath()[0]?.isContentEditable) return; // typing somewhere
      e.preventDefault(); e.stopPropagation(); openPip();
      return;
    }
  }, true);
  addEventListener("keydown", (e) => {
    if (!S.on || !e.altKey || (e.key !== "[" && e.key !== "]" && e.code !== "BracketLeft" && e.code !== "BracketRight")) return;
    const tag = (e.composedPath()[0]?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || e.composedPath()[0]?.isContentEditable) return;
    e.preventDefault();
    S.nudge = Math.round((S.nudge + (e.code === "BracketRight" ? 0.25 : -0.25)) * 100) / 100;
    chrome.storage.local.set({ [`nudge:${S.vid}`]: S.nudge });
    status(S.nudge === 0 ? T("歌词时间已复原") : T(S.nudge > 0 ? "歌词提前 {0} 秒" : "歌词推后 {0} 秒", Math.abs(S.nudge)));
    S.idx = -2; tick();
  }, true);
  ready.then(onNavigate);
})();
