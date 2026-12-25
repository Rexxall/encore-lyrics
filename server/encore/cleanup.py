"""Keep the cache small without losing anything that makes a video open instantly.

Kept for good (a few KB to a few hundred KB per video): result.json (the lyrics), fp.npy (re-upload check).
Dropped:
- audio right after a job (media.drop_audio), plus any leftovers from a crash, on every sweep;
- transcripts, captions and metadata of videos not opened for STALE_DAYS (only needed for "重新对时");
- if the cache still exceeds CAP_MB, those working files of the least recently opened videos first.
"""
import shutil
import time

from .config import CACHE

STALE_DAYS = 60
CAP_MB = 300
_WORK = ("asr*.json", "captions*.json", "cap*.json3", "sub*.json3", "info.json")  # asr*: every transcript version (asr_, asr2_, asr3_ …)


def touch(video_dir):
    (video_dir / ".used").touch()


def _last_used(d):
    u = d / ".used"
    return (u if u.exists() else d).stat().st_mtime


def _size(path):
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


def sweep(busy: set[str] = frozenset()):
    vids = CACHE / "videos"
    if not vids.exists():
        return {}
    freed = 0
    now = time.time()
    dirs = [d for d in vids.iterdir() if d.is_dir() and not d.name.startswith("_") and d.name not in busy]
    for d in dirs:
        for pat in ("audio.wav", "src.*"):
            for f in d.glob(pat):
                freed += f.stat().st_size
                f.unlink(missing_ok=True)
        if not (d / "result.json").exists() and now - _last_used(d) > 2 * 86400:
            freed += _size(d)  # an abandoned job: nothing worth keeping
            shutil.rmtree(d, ignore_errors=True)
    dirs = [d for d in dirs if d.exists()]

    def drop_work(d):
        n = 0
        for pat in _WORK:
            for f in d.glob(pat):
                n += f.stat().st_size
                f.unlink(missing_ok=True)
        return n

    for d in dirs:
        if now - _last_used(d) > STALE_DAYS * 86400:
            freed += drop_work(d)
    total = _size(CACHE)
    for d in sorted(dirs, key=_last_used):
        if total <= CAP_MB * 1e6:
            break
        n = drop_work(d)
        total -= n
        freed += n
    return {"freed_mb": round(freed / 1e6, 1), "total_mb": round(_size(CACHE) / 1e6, 1)}
