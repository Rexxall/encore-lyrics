"""Song candidates from title, chapters, description and YouTube's own music fields."""
import re

from rapidfuzz import fuzz

from .text import norm

_NOISE = re.compile(
    r"[\(\[【（「]?\s*(official|live|lyric|lyrics|mv|music video|video|audio|hd|4k|remaster(ed)?|full|"
    r"concert|performance|ライブ|歌詞|字幕|现场|現場|演唱会|官方)[^\)\]】）」]*[\)\]】）」]?", re.I)
_BRACKETS = re.compile(r"[\(\[【（][^\)\]】）]*[\)\]】）]")
_TS = re.compile(r"^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*[-–—|.)]?\s*(.+?)\s*$")


def clean(s: str) -> str:
    s = _BRACKETS.sub(" ", s or "")  # whole bracketed parts first: "(Acoustic Perez Hilton Performance)"
    s = _NOISE.sub(" ", s)
    s = re.sub(r"[\"“”‘’「」『』]", " ", s)
    return re.sub(r"\s+", " ", s).strip(" -–—|/·・:：'")


def channel_artist(info) -> str:
    ch = info.get("channel") or info.get("uploader") or ""
    return re.sub(r"\s*(- Topic|VEVO|Official|オフィシャル|官方).*$", "", ch, flags=re.I).strip()


_DATE = re.compile(r"^\s*[\[(【]?(?:19|20)\d{2}[.\-/]?\d{2}[.\-/]?\d{2}[\])】]?\s*[-–—|｜]?\s*")


def _split_title(title: str):
    """-> (artist | None, [tracks])"""
    t = title or ""
    t = _DATE.sub("", t)  # "20230629 - AURORA - Full Concert": a leading date is not the artist
    multi = re.findall(r"[《「『]([^》」』]+)[》」』]", t)
    if multi:
        artist = re.split(r"[《「『]", t)[0]
        return clean(artist) or None, [clean(x) for x in multi]
    for sep in (" - ", " – ", " — ", " | ", "｜", " / ", "....", "...", "…"):
        if sep in t:
            a, b = t.split(sep, 1)
            b = re.split(r" [-–—|/｜] |｜|//", b)[0]  # "炎 / THE FIRST TAKE", "Song | Live at X", "A//B"
            return clean(a) or None, [clean(b)]
    m = re.match(r"(.+?)\s*[\"“'](.+?)[\"”']", t)
    if m:
        return clean(m.group(1)), [clean(m.group(2))]
    return None, [clean(t)]


_NUM = re.compile(r"^\s*(?:\d{1,2}[.)、]|[-•·*])\s*(.{2,60})$")


def has_setlist(info) -> bool:
    return bool(info.get("chapters")) or sum(bool(_TS.match(l)) for l in (info.get("description") or "").splitlines()) >= 2


def candidates(info, extra_stamps=()) -> list[dict]:
    """[{artist, track, t0, t1}] with t0/t1 = None when the window is unknown.
    extra_stamps: [(seconds, name)] from elsewhere, e.g. a setlist posted in the comments."""
    out = []
    ch_artist = channel_artist(info)
    t_artist, tracks = _split_title(info.get("title", ""))
    # "Song - Artist" on the artist's own channel: the half that names the channel is the artist
    swapped = bool(ch_artist and t_artist and len(tracks) == 1 and tracks[0]
                   and fuzz.ratio(norm(ch_artist), norm(tracks[0])) >= 90 > fuzz.ratio(norm(ch_artist), norm(t_artist)))
    if swapped:
        t_artist, tracks = tracks[0], [t_artist]
    artist = t_artist or info.get("artist") or ch_artist
    if info.get("track"):
        out.append({"artist": info.get("artist") or artist, "track": info["track"], "t0": None, "t1": None})
    for ch in info.get("chapters") or []:
        a, ts = _split_title(ch.get("title", ""))
        for tr in ts:
            if tr:
                out.append({"artist": a or artist, "track": tr, "t0": ch["start_time"], "t1": ch["end_time"]})
    stamps = []
    for ln in (info.get("description") or "").splitlines():
        m = _TS.match(ln)
        if m:
            sec = int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
            stamps.append((sec, m.group(4)))
    if len(stamps) < 2 and extra_stamps:
        stamps = [tuple(x) for x in extra_stamps]
    if len(stamps) >= 2 and not info.get("chapters"):
        for k, (sec, name) in enumerate(stamps):
            a, ts = _split_title(name)
            end = stamps[k + 1][0] if k + 1 < len(stamps) else info.get("duration")
            for tr in ts:
                if tr:
                    out.append({"artist": a or artist, "track": tr, "t0": sec, "t1": end})
    # an untimed setlist in the description ("1. Heathens", "- The River"): titles only, the aligner finds where
    if not stamps and not info.get("chapters"):
        for ln in (info.get("description") or "").splitlines():
            m = _NUM.match(ln)
            if m and not re.search(r"https?://|@|#", m.group(1)):
                a, ts = _split_title(m.group(1))
                for tr in ts:
                    if tr:
                        out.append({"artist": a or artist, "track": tr, "t0": None, "t1": None})
    for tr in tracks:
        if tr:
            out.append({"artist": artist, "track": tr, "t0": None, "t1": None, "from_title": len(tracks) == 1})
    # uploaders also write "Song - Artist": the swap is a fallback, tried only when the title order found nothing
    # (a title-only search can turn up a junk record for the wrong pair and give the song the wrong names)
    if t_artist and len(tracks) == 1 and tracks[0] and not swapped:
        out.append({"artist": tracks[0], "track": t_artist, "t0": None, "t1": None, "fallback": True})
    seen, uniq = set(), []
    for c in out:
        k = (c["track"].lower(), c["t0"])
        if k not in seen:
            seen.add(k)
            uniq.append(c)
    return uniq
