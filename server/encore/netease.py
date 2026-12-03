"""NetEase Cloud Music, fetched by the extension in the user's own logged-in Chrome (the cookie never leaves the
browser): the server posts an order here, the extension's service worker picks it up, queries music.163.com
and posts the raw search + lyric JSON back. Gives lyrics, a human Chinese translation and, for Japanese songs,
human romaji that corrects the furigana.
"""
import hashlib
import json
import threading
import time

from .config import CACHE
from .lrclib import parse_synced
from .text import _cc, lang_of, norm

_DIR = CACHE / "netease"
_DIR.mkdir(parents=True, exist_ok=True)
_pending: dict[str, dict] = {}       # key -> {"q": query, "at": time}
_done: dict[str, threading.Event] = {}
_lock = threading.Lock()
last_seen = 0.0                      # when the extension last asked for orders (is anyone there to serve them?)
interrupt = lambda: False             # set by the pipeline: True when the current job should give way
wait_default = 10.0                  # the pipeline raises this for background jobs (the extension polls once a minute)


def _key(q):
    return hashlib.sha1(q.encode()).hexdigest()[:16]


def pending():
    global last_seen
    last_seen = time.time()
    with _lock:
        now = time.time()
        for k in [k for k, v in _pending.items() if now - v["at"] > 300]:
            _pending.pop(k, None)
        return [{"key": k, "q": v["q"]} for k, v in _pending.items()]


def fulfil(key, data):
    (_DIR / f"{key}.json").write_text(json.dumps(data, ensure_ascii=False))
    with _lock:
        _pending.pop(key, None)
        ev = _done.pop(key, None)
    if ev:
        ev.set()


def _fetch(q, wait):
    k = _key(q)
    f = _DIR / f"{k}.json"
    if f.exists():
        return json.loads(f.read_text())
    if time.time() - last_seen > 180:  # no browser has checked in recently: don't stall the pipeline
        return None
    with _lock:
        _pending[k] = {"q": q, "at": time.time()}
        ev = _done.setdefault(k, threading.Event())
    end = time.time() + wait
    while not ev.is_set() and time.time() < end and not interrupt():
        ev.wait(0.5)  # short steps so a background job can step aside for the video the user just opened
    return json.loads(f.read_text()) if f.exists() else None


def _is_meta(text):
    return ":" in text[:8] or "：" in text[:8]


def find(artist, track, wait=None, alts=2):
    """Records shaped like lrclib.find(), plus tr = {line: human zh} and roma = {line: romaji}."""
    from rapidfuzz import fuzz
    data = _fetch(f"{artist or ''} {track}".strip(), wait if wait is not None else wait_default)
    if not data:
        return []

    def score(s):
        sc = fuzz.ratio(norm(s.get("name", "")), norm(track))
        sc = max(sc, fuzz.partial_ratio(norm(track), norm(s.get("name", ""))) - 5)
        if artist:
            sc += 0.5 * max((fuzz.partial_ratio(norm(artist), norm(a.get("name", ""))) for a in s.get("artists", [])),
                            default=0)
        return sc

    out = []
    for s in sorted(data.get("songs", []), key=lambda s: -score(s)):
        if score(s) < (100 if artist else 75):
            continue
        ly = (data.get("lyrics") or {}).get(str(s["id"]))
        if not ly:
            continue
        lines = [(t, x) for t, x in parse_synced(ly.get("lrc", "")) if not _is_meta(x)]
        if len(lines) < 4:
            continue
        zh = lang_of([x for _, x in lines]) == "zh"
        if zh:
            lines = [(t, _cc.convert(x)) for t, x in lines]
        by_t = lambda raw: {round(t, 1): x for t, x in parse_synced(raw or "") if x.strip() and not _is_meta(x)}
        trm, rom = by_t(ly.get("tlyric")), by_t(ly.get("romalrc"))
        tr = {} if zh else {x: _cc.convert(trm[round(t, 1)]) for t, x in lines if round(t, 1) in trm}
        roma = {x: rom[round(t, 1)] for t, x in lines if round(t, 1) in rom}
        out.append({"id": f"ne{s['id']}", "artist": ",".join(a["name"] for a in s.get("artists", [])),
                    "track": s.get("name", ""), "duration": (s.get("duration") or 0) / 1000,
                    "lines": lines, "tr": tr, "roma": roma})
        if len(out) >= alts:
            break
    return out
