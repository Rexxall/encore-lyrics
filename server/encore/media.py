"""yt-dlp: metadata and 16 kHz mono audio. No cookies are passed; public videos only."""
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.request
from pathlib import Path

# YouTube changes its player every few weeks; an old yt-dlp then fails the JS checks and every download is
# throttled or refused (403). Encore keeps its own copy, updated daily, and falls back to the one on PATH.
_OWN_DIR = Path.home() / "Library/Application Support/encore-lyrics/yt-dlp"
_OWN = _OWN_DIR / "bin" / "yt-dlp"
_upd = {"last": 0.0, "lock": threading.Lock()}
# the best track, not a smaller one: tried 60 kbps (12-10) and Whisper lost quiet spoken lines at the start of a song
AUDIO_FMT = "bestaudio/best"


def _yt():
    return [str(_OWN) if os.access(_OWN, os.X_OK) else "yt-dlp", "--js-runtimes", "node", "--no-playlist"]


def _uv():
    for c in (os.environ.get("UV"), shutil.which("uv"), str(Path.home() / ".local/bin/uv"),
              "/opt/homebrew/bin/uv", "/usr/local/bin/uv"):
        if c and os.access(c, os.X_OK):
            return c
    return None


def update_ytdlp(min_gap=3600):
    with _upd["lock"]:
        if time.time() - _upd["last"] < min_gap:
            return
        _upd["last"] = time.time()
    uv = _uv()
    if not uv:
        return
    env = {**os.environ, "UV_TOOL_DIR": str(_OWN_DIR / "tools"), "UV_TOOL_BIN_DIR": str(_OWN_DIR / "bin")}
    try:
        out = subprocess.run([uv, "tool", "install", "--upgrade", "--quiet", "yt-dlp[default]"],
                             env=env, capture_output=True, text=True, timeout=600)
        ver = subprocess.run([str(_OWN), "--version"], capture_output=True, text=True, timeout=60).stdout.strip() \
            if os.access(_OWN, os.X_OK) else ""
        print("yt-dlp", ver or "update failed: " + out.stderr.strip()[-200:], flush=True)
    except Exception as e:
        print("yt-dlp update failed:", e, flush=True)


def keep_ytdlp_fresh():
    def loop():
        while True:
            update_ytdlp(min_gap=0)
            time.sleep(86400)
    threading.Thread(target=loop, daemon=True).start()


def _check(stderr: str):
    """yt-dlp still answers when it cannot solve YouTube's checks, just slowly or with missing formats."""
    if "challenge solving failed" in stderr or "Signature solving failed" in stderr:
        threading.Thread(target=update_ytdlp, daemon=True).start()


def _fresh(p: Path) -> bool:
    return p.exists() and time.time() - p.stat().st_mtime < 4 * 3600  # YouTube media links last about 6 hours

from .config import vdir


def url_for(video_id: str) -> str:
    if video_id.startswith("BV"):  # "BVxxxxxxxxxx" or "BVxxxxxxxxxx_p3" for part 3 of a multi-part video
        bv, _, p = video_id.partition("_p")
        return f"https://www.bilibili.com/video/{bv}" + (f"?p={p}" if p and p != "1" else "")
    return f"https://www.youtube.com/watch?v={video_id}"


def info(video_id: str) -> dict:
    p = vdir(video_id) / "info.json"
    if p.exists():
        d = json.loads(p.read_text())
        if "categories" in d:  # older caches lack the fields used to tell music from other videos
            return d
    for wait in (0, 10, 30):  # transient "page unavailable" / bot walls
        time.sleep(wait)
        out = subprocess.run([*_yt(), "-J", "--skip-download", url_for(video_id)],
                             capture_output=True, text=True, timeout=120)
        _check(out.stderr)
        if out.returncode == 0 or "Private video" in out.stderr or "removed" in out.stderr:
            break
    if out.returncode:
        raise RuntimeError("yt-dlp 取不到视频信息：" + out.stderr.strip().splitlines()[-1][:200])
    d = json.loads(out.stdout)
    # the full answer (media links, caption links) lets audio and captions skip asking YouTube again
    (vdir(video_id) / "info_full.json").write_text(out.stdout)
    keep = {k: d.get(k) for k in ("id", "title", "channel", "uploader", "description", "duration",
                                   "chapters", "track", "artist", "album", "language", "categories", "tags")}
    p.write_text(json.dumps(keep, ensure_ascii=False))
    return keep


def audio(video_id: str) -> str:
    d = vdir(video_id)
    wav = d / "audio.wav"
    if wav.exists():
        return str(wav)
    src = d / "src.%(ext)s"
    full = d / "info_full.json"
    # Bilibili's CDN only serves ranged requests with a referer; force chunked downloads there
    extra = ["--http-chunk-size", "5M", "--add-header", "Referer:https://www.bilibili.com/"] \
        if video_id.startswith("BV") else []
    tries = [(0, ["--load-info-json", str(full)])] if _fresh(full) else []
    tries += [(w, [url_for(video_id)]) for w in (0, 20, 60)]  # YouTube's "not a bot" wall is usually short-lived
    for wait, target in tries:
        time.sleep(wait)
        out = subprocess.run([*_yt(), *extra, "-f", AUDIO_FMT, "-o", str(src), *target],
                             capture_output=True, text=True, timeout=1800)
        _check(out.stderr)
        if out.returncode == 0:
            break
        if target[0] != "--load-info-json" and "not a bot" not in out.stderr:
            break
    if out.returncode:
        if "not a bot" in out.stderr:
            raise RuntimeError("YouTube 暂时拦了下载，过几分钟再点“重新对时”")
        raise RuntimeError("下载音频失败：" + out.stderr.strip().splitlines()[-1][:160])
    srcf = next(p for p in d.iterdir() if p.name.startswith("src."))
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(srcf), "-ac", "1", "-ar", "16000", str(wav)],
                   check=True, timeout=1800)
    srcf.unlink()
    return str(wav)


_ZH = re.compile(r"^zh(?:[-_](?:Hans|Hant|CN|TW|HK|SG))?(?:-.*)?$", re.I)


def _json3_segments(f):
    segs = []
    for e in json.loads(f.read_text()).get("events", []):
        t0 = e.get("tStartMs", 0) / 1000
        words = []
        for sg in e.get("segs") or []:
            w = re.sub(r"[♪♫♬]", " ", sg.get("utf8", ""))
            if not w.strip() or w.strip().startswith("["):
                continue
            words.append({"t": round(t0 + sg.get("tOffsetMs", 0) / 1000, 2), "w": w})
        if not words:
            continue
        end = t0 + e.get("dDurationMs", 2000) / 1000
        for i, w in enumerate(words):
            w["e"] = words[i + 1]["t"] if i + 1 < len(words) else round(end, 2)
        text = re.sub(r"\s+", " ", re.sub(r"\([^)]*\)|\[[^\]]*\]|（[^）]*）", " ", "".join(w["w"] for w in words))).strip()
        if not text:  # only sound descriptions such as "(birds chirping)"
            continue
        if len(words) == 1:
            words[0]["w"] = text
        if text:
            segs.append({"t": words[0]["t"], "e": round(end, 2), "text": text, "words": words})
    return segs


def captions(video_id: str, lang: str | None = None):
    """YouTube's own transcript, as ASR-like segments: subtitles the uploader added (often the lyrics) first,
    else the auto-generated original-language track. None when there is neither (common for live music).
    lang: the language the song is sung in, so an official MV with a dozen subtitle tracks gives the lyrics,
    not a translation of them. An uploaded Chinese track, if any, is kept separately as a human translation."""
    d = vdir(video_id)
    lang = (lang or "").split("-")[0].lower()
    done = d / f"captions.{lang or 'any'}.json"
    if done.exists():
        return json.loads(done.read_text())
    if video_id.startswith("BV"):
        return None
    subs = _subs_from_info(d, lang)
    if subs is None:
        subs = _subs_with_ytdlp(video_id, d)
    zh = [k for k in subs if _ZH.match(k)]
    if zh:
        (d / "zh_subtitles.json").write_text(json.dumps(
            [{"t": x["t"], "e": x["e"], "text": x["text"]} for x in _json3_segments(subs[zh[0]])], ensure_ascii=False))
    primary = [k for k in subs if k not in zh] or zh
    primary.sort(key=lambda k: k.split("-")[0].lower() != lang)  # the song's own language first
    segs = _json3_segments(subs[primary[0]]) if primary else []
    # 2) otherwise the automatic transcript in the original language
    if not segs:
        f = _auto(video_id, d)
        segs = _json3_segments(f) if f else []
    out = segs or None
    done.write_text(json.dumps(out, ensure_ascii=False))
    return out


def _get(url: str, path: Path):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read()
        if body.lstrip().startswith(b"{"):
            path.write_bytes(body)
            return path
    except Exception:
        pass
    return None


def _json3_url(tracks):
    return next((t["url"] for t in tracks or [] if t.get("ext") == "json3" and t.get("url")), None)


def _subs_from_info(d: Path, lang: str):
    """Uploaded caption tracks straight from the links in the video info: no second round of YouTube's checks,
    and only the tracks we use. None when the info is missing or a link does not work."""
    full = d / "info_full.json"
    if not _fresh(full):
        return None
    up = {k: v for k, v in (json.loads(full.read_text()).get("subtitles") or {}).items()
          if k != "live_chat" and _json3_url(v)}
    zh = [k for k in up if _ZH.match(k)]
    primary = [k for k in up if k not in zh]
    primary.sort(key=lambda k: k.split("-")[0].lower() != lang)
    out = {}
    for k in primary[:1] + zh[:1]:
        if not (f := _get(_json3_url(up[k]), d / f"sub.{k}.json3")):
            return None
        out[k] = f
    return out


def _auto(video_id: str, d: Path):
    """The automatic transcript in the original language, from the info's link, else via yt-dlp."""
    full = d / "info_full.json"
    if _fresh(full):
        auto = (json.loads(full.read_text()).get("automatic_captions") or {})
        u = _json3_url(next((v for k, v in auto.items() if k.endswith("-orig")), None))
        if not u:
            return None
        if f := _get(u, d / "cap.auto.json3"):
            return f
    subprocess.run([*_yt(), "--skip-download", "--write-auto-subs", "--sub-langs", ".*-orig",
                    "--sub-format", "json3", "-o", str(d / "cap"), url_for(video_id)],
                   capture_output=True, text=True, timeout=120)
    return next((p for p in d.glob("cap*.json3")), None)


def _subs_with_ytdlp(video_id: str, d: Path):
    # uploaded subtitles, every language ("all" without --write-auto-subs means uploaded only)
    subprocess.run([*_yt(), "--skip-download", "--write-subs", "--sub-langs", "all,-live_chat",
                    "--sub-format", "json3", "-o", str(d / "sub"), url_for(video_id)],
                   capture_output=True, text=True, timeout=120)
    return {p.name.split(".")[-2]: p for p in d.glob("sub*.json3")}


def zh_subtitles(video_id: str):
    p = vdir(video_id) / "zh_subtitles.json"
    return json.loads(p.read_text()) if p.exists() else []


def drop_audio(video_id: str):
    """Audio is only needed for transcription and the fingerprint; both are kept, the audio is not."""
    d = vdir(video_id)
    for p in list(d.glob("audio.wav")) + list(d.glob("src.*")) + list(d.glob("info_full.json")):
        p.unlink(missing_ok=True)


_STAMP = re.compile(r"^\s*[\[(]?((?:\d+:)?\d{1,2}:\d{2})[\])]?\s*[-–—|.:)]?\s*(.{2,})$")


def comment_setlist(video_id: str):
    """Timestamped setlist from the comment section (fans often post one for full concerts):
    the top comment with the most 'm:ss Song' lines, as [(seconds, name)], or []."""
    d = vdir(video_id)
    p = d / "comment_setlist.json"
    if p.exists():
        return json.loads(p.read_text())
    out = subprocess.run([*_yt(), "--skip-download", "--write-comments", "-J", "--extractor-args",
                          "youtube:max_comments=80,all,0,0;comment_sort=top", url_for(video_id)],
                         capture_output=True, text=True, timeout=180)
    best = []
    if out.returncode == 0:
        for c in json.loads(out.stdout).get("comments") or []:
            rows = []
            for ln in c.get("text", "").splitlines():
                m = _STAMP.match(ln)
                if m:
                    parts = [int(x) for x in m.group(1).split(":")]
                    sec = parts[-1] + 60 * parts[-2] + (3600 * parts[0] if len(parts) == 3 else 0)
                    rows.append((sec, m.group(2).strip()))
            # a setlist: several stamped lines, in time order, mostly short names rather than sentences
            if len(rows) >= 3 and all(a[0] < b[0] for a, b in zip(rows, rows[1:])) \
                    and sum(len(r[1]) <= 60 for r in rows) >= 0.8 * len(rows) and len(rows) > len(best):
                best = rows
    p.write_text(json.dumps(best, ensure_ascii=False))
    return best
