"""LRCLIB client (https://lrclib.net/docs). Lyrics are fetched at run time and cached locally only."""
import hashlib
import json
import re
import urllib.parse
import urllib.request

from rapidfuzz import fuzz

from .config import CACHE, USER_AGENT
from .text import _cc, lang_of, norm

_DIR = CACHE / "lrclib"
_DIR.mkdir(parents=True, exist_ok=True)


def _get(path: str, params: dict):
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v not in (None, "")})
    url = f"https://lrclib.net{path}?{q}"
    key = _DIR / (hashlib.sha1(url.encode()).hexdigest() + ".json")
    if key.exists():
        return json.loads(key.read_text())
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 404:
            data = None
        else:
            raise
    key.write_text(json.dumps(data, ensure_ascii=False))
    return data


# credit lines that lyric files carry as if they were sung ("Written by：Tyler Joseph", "作词 : 朴树")
_CREDIT = re.compile(r"(written|composed|produced|arranged|lyrics|music)\s*by|^\s*(作词|作曲|编曲|作詞|編曲|制作人|监制|和声|混音|"
                     r"母带|录音|吉他|贝斯|鼓|词|曲|OP|SP|Lyricist|Composer|Arranger|Producer)\s*[:：]", re.I)


def parse_synced(lrc: str):
    out = []
    for ln in (lrc or "").splitlines():
        stamps = re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", ln)
        text = re.sub(r"\[[^\]]*\]", "", ln).strip()
        if not stamps or not norm(text) or _CREDIT.search(text):
            continue
        for m, s in stamps:
            out.append((int(m) * 60 + float(s), text))
    out.sort()
    return out


_LIVE = re.compile(r"\b(live|remaster|demo|acoustic|version|karaoke|instrumental|cover|mix)\b", re.I)


def _score(item, artist, track):
    s = fuzz.ratio(norm(item.get("trackName", "")), norm(track))
    s = max(s, fuzz.partial_ratio(norm(track), norm(item.get("trackName", ""))) - 5)
    if artist:
        s += 0.5 * fuzz.partial_ratio(norm(artist), norm(item.get("artistName", "")))
    if _LIVE.search(item.get("trackName", "") + " " + (item.get("albumName") or "")):
        s -= 15  # studio timing is the cleanest reference
    if not item.get("syncedLyrics"):
        s -= 100
    return s


def find(artist: str | None, track: str, alts=4):
    """Up to `alts` distinct synced-lyrics records for (artist, track), best first.
    Several are kept because user-submitted LRCs differ; the aligner picks the one that fits."""
    if not track:
        return []
    cands = []
    for params in ({"track_name": track, "artist_name": artist}, {"q": f"{artist or ''} {track}".strip()},
                   {"track_name": track}):
        cands += _get("/api/search", params) or []
    cands = [c for c in cands if c.get("syncedLyrics") and not c.get("instrumental")]
    cands.sort(key=lambda c: -_score(c, artist, track))
    out, seen = [], set()
    floor = None
    for c in cands:
        sc = _score(c, artist, track)
        if floor is None:
            if sc < (100 if artist else 80):
                return []
            floor = sc - 60
        if sc < floor:
            break
        lines = parse_synced(c["syncedLyrics"])
        if lang_of([t for _, t in lines]) == "zh":  # translations target simplified Chinese
            lines = [(t, _cc.convert(x)) for t, x in lines]
        sig = norm("".join(t for _, t in lines))[:400]
        if c["id"] in seen or sig in seen or len(lines) < 4:
            continue
        seen |= {c["id"], sig}
        out.append({"id": c["id"], "artist": c["artistName"], "track": c["trackName"],
                    "duration": c.get("duration") or 0, "lines": lines})
        if len(out) >= alts:
            break
    return out


def by_duration(artist: str, track: str, duration: float):
    """The record of (artist, track) whose length is within 2 s of `duration` (LRCLIB's own matching), or None.
    Official MVs often run a little longer or shorter than the album cut and have a record of their own."""
    try:
        c = _get("/api/get", {"artist_name": artist, "track_name": track, "duration": round(duration)})
    except Exception:
        return None
    if not c or not c.get("syncedLyrics") or abs(float(c.get("duration") or 0) - duration) > 2:
        return None
    lines = parse_synced(c["syncedLyrics"])
    if len(lines) < 4:
        return None
    return {"id": c["id"], "artist": c["artistName"], "track": c["trackName"], "duration": c["duration"], "lines": lines}


def artist_catalog(artist: str, limit=20):
    """A few of the artist's tracks, used as extra candidates for concerts."""
    res = _get("/api/search", {"q": artist}) or []
    seen, out = set(), []
    for c in res:
        if not c.get("syncedLyrics") or fuzz.partial_ratio(norm(artist), norm(c["artistName"])) < 85:
            continue
        k = norm(re.sub(r"\(.*?\)|-.*$", "", c["trackName"]))
        if k in seen:
            continue
        seen.add(k)
        out.append((c["artistName"], c["trackName"]))
    return out[:limit]
