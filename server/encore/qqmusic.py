"""QQ Music: synced lyrics with wide coverage of Chinese/Japanese/Korean songs and, often, a human Chinese
translation. Works without an account. Only (artist, title) and the song id leave the machine.
(NetEase was tried first: its anonymous search now returns decoy results, so it is not used.)"""
import base64
import hashlib
import json
import urllib.parse
import urllib.request

from .config import CACHE
from .lrclib import parse_synced
from .text import _cc, lang_of, norm

_DIR = CACHE / "qqmusic"
_DIR.mkdir(parents=True, exist_ok=True)
_H = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Referer": "https://y.qq.com/"}


def _cached(key, fetch):
    p = _DIR / (hashlib.sha1(key.encode()).hexdigest() + ".json")
    if p.exists():
        return json.loads(p.read_text())
    data = fetch()
    p.write_text(json.dumps(data, ensure_ascii=False))
    return data


def search(q, n=8):
    def fetch():
        u = "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?" + urllib.parse.urlencode(
            {"w": q, "format": "json", "n": n, "p": 1, "cr": 1})
        with urllib.request.urlopen(urllib.request.Request(u, headers=_H), timeout=15) as r:
            return json.loads(r.read())["data"]["song"]["list"]
    return _cached("s:" + q, fetch)


def lyric(mid):
    def fetch():
        body = {"comm": {"ct": 24, "cv": 0}, "req": {"module": "music.musichallSong.PlayLyricInfo",
                "method": "GetPlayLyricInfo", "param": {"songMID": mid, "trans": 1, "roma": 0, "crypt": 0}}}
        req = urllib.request.Request("https://u.y.qq.com/cgi-bin/musicu.fcg", data=json.dumps(body).encode(),
                                     headers={**_H, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as r:
            d = json.loads(r.read()).get("req", {}).get("data", {})
        dec = lambda s: base64.b64decode(s).decode("utf-8", "ignore") if s else ""
        return {"lrc": dec(d.get("lyric")), "trans": dec(d.get("trans"))}
    return _cached(f"l:{mid}", fetch)


def _is_meta(text, track, artist):
    t = norm(text)
    return not t or t in (norm(track), norm(f"{track}{artist}")) or ":" in text[:6] or "：" in text[:6]


def find(artist, track, alts=2):
    """Records shaped like lrclib.find(), plus tr = {original line: human Chinese line}."""
    from rapidfuzz import fuzz
    try:
        songs = search(f"{artist or ''} {track}".strip())
    except Exception:
        return []

    def score(s):
        sc = fuzz.ratio(norm(s.get("songname", "")), norm(track))
        sc = max(sc, fuzz.partial_ratio(norm(track), norm(s.get("songname", ""))) - 5)
        if artist:
            sc += 0.5 * max((fuzz.partial_ratio(norm(artist), norm(a.get("name", ""))) for a in s.get("singer", [])), default=0)
        return sc

    out = []
    for s in sorted(songs, key=lambda s: -score(s))[:4]:
        if score(s) < (100 if artist else 75):
            continue
        try:
            ly = lyric(s["songmid"])
        except Exception:
            continue
        singer = ",".join(a["name"] for a in s.get("singer", []))
        lines = [(t, x) for t, x in parse_synced(ly["lrc"]) if not _is_meta(x, s["songname"], singer)]
        if len(lines) < 4:
            continue
        zh_song = lang_of([x for _, x in lines]) == "zh"
        if zh_song:
            lines = [(t, _cc.convert(x)) for t, x in lines]
        by_time = {round(t, 1): x for t, x in parse_synced(ly["trans"]) if x.strip() not in ("//", "")}
        tr = {} if zh_song else {x: _cc.convert(by_time[round(t, 1)]) for t, x in lines if round(t, 1) in by_time}
        out.append({"id": f"qq{s['songmid']}", "artist": singer, "track": s["songname"],
                    "duration": s.get("interval") or 0, "lines": lines, "tr": tr})
        if len(out) >= alts:
            break
    return out
