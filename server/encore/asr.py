"""Chunked mlx-whisper transcription with word timestamps. Each chunk is cached on disk."""
import json
import re

import numpy as np

from .config import CHUNK_SEC, WHISPER_MODEL, vdir

SR = 16000
OVERLAP = 3.0


def load(wav: str) -> np.ndarray:
    from mlx_whisper.audio import load_audio
    return load_audio(wav)


# ---- first run: the Whisper weights (0.5–1.6 GB) download once; say how far it got instead of looking stuck ----
_SIZE = {"mlx-community/whisper-large-v3-turbo": 1.62e9, "mlx-community/whisper-large-v3-turbo-q4": 0.46e9}


def _repo_dir():
    from huggingface_hub import constants
    from pathlib import Path
    return Path(constants.HF_HUB_CACHE) / ("models--" + WHISPER_MODEL.replace("/", "--"))


def model_ready() -> bool:
    """True when the weights are already on disk (or the model is a local folder)."""
    if "/" not in WHISPER_MODEL or WHISPER_MODEL.startswith(("/", ".", "~")):
        return True
    snaps = _repo_dir() / "snapshots"
    return snaps.is_dir() and any(f.suffix in (".safetensors", ".npz") for f in snaps.rglob("*"))


def ensure_model(report):
    """Download the weights before the first chunk, calling report(done_bytes, total_bytes or 0, seconds) every second.
    The byte count is a best effort (some downloaders write in big bursts), so the elapsed time goes along with it."""
    if model_ready():
        return
    import threading
    from huggingface_hub import snapshot_download
    err, done = [], threading.Event()

    def get():
        try:
            snapshot_download(WHISPER_MODEL)
        except Exception as e:  # mlx_whisper will try again and raise the real error
            err.append(e)
        finally:
            done.set()

    import os
    from pathlib import Path
    from huggingface_hub import constants
    # newer huggingface_hub writes through its xet chunk cache first, so count growth there and in the repo folder
    places = [_repo_dir(), Path(getattr(constants, "HF_XET_CACHE", "") or Path(constants.HF_HOME) / "xet")]

    def size():
        n = 0
        for p in places:
            for root, _, files in os.walk(p):
                for f in files:
                    try:
                        n += os.lstat(os.path.join(root, f)).st_size
                    except OSError:
                        pass
        return n

    import time
    base, t0 = size(), time.monotonic()
    threading.Thread(target=get, daemon=True).start()
    total = _SIZE.get(WHISPER_MODEL, 0)
    while not done.wait(1.0):
        report(min(max(0, size() - base), total or 1e12), total, time.monotonic() - t0)


FIRST = 75.0  # a short first piece so the first lines appear quickly


def chunks(duration: float, step: float = CHUNK_SEC):
    """[(start, owned_end)]: the chunk owns words in [start, owned_end)."""
    s, size = 0.0, min(FIRST, step)
    while s < duration:
        e = min(duration, s + size)
        yield s, e if e < duration else duration + 1
        s, size = e, step


_JUNK = re.compile(r"^\s*(thank you\.?|thanks for watching.*|subtitles? by.*|you|\.+|♪+)\s*$", re.I)
# phrases Whisper is known to hallucinate over music and crowds (credits and channel slogans from its training data)
_HALLU = re.compile(r"优优独播剧场|YoYo Television|字幕(由|製作|制作|组)|不得翻唱|请不吝|点赞.{0,4}订阅|訂閱|明镜|Zither Harp|"
                    r"Amara\.org|ご視聴ありがとう|チャンネル登録", re.I)


def _segments(r, offset, lo, hi):
    """whisper result -> our segments, shifted by offset and kept inside [lo, hi)."""
    segs = []
    for s in r.get("segments", []):
        if s.get("no_speech_prob", 0) > 0.8 or s.get("compression_ratio", 0) > 2.6 or _JUNK.match(s.get("text", "")) \
                or _HALLU.search(s.get("text", "")):
            continue
        words = [{"t": round(w["start"] + offset, 2), "e": round(w["end"] + offset, 2), "w": w["word"]}
                 for w in s.get("words", [])]
        words = [w for w in words if lo <= w["t"] < hi]
        if words:
            segs.append({"t": words[0]["t"], "e": words[-1]["e"], "text": "".join(w["w"] for w in words).strip(),
                         "words": words})
    return segs


def _run(piece, language):
    import mlx_whisper
    return mlx_whisper.transcribe(piece, path_or_hf_repo=WHISPER_MODEL, language=language, word_timestamps=True,
                                  condition_on_previous_text=False, hallucination_silence_threshold=2.0, verbose=None)


GAP = 8.0


def transcribe_chunk(video_id: str, audio, start: float, own_end: float, language: str | None):
    end = own_end + OVERLAP
    p = vdir(video_id) / f"asr3_{int(start):06d}_{int(own_end):06d}_{language or 'auto'}.json"
    if p.exists():
        return json.loads(p.read_text())
    if callable(audio):
        audio = audio()
    audio = np.asarray(audio, dtype=np.float32)
    a = max(0.0, start - OVERLAP)
    piece = audio[int(a * SR): int(end * SR)]
    r = _run(piece, language)
    segs = _segments(r, a, start, own_end)
    # Whisper tends to jump over sung passages that follow speech or a long intro, treating them as music.
    # Any long stretch that has sound but no words gets a second, separate pass.
    rms = lambda x0, x1: float(np.sqrt(np.mean(audio[int(x0 * SR): int(x1 * SR)] ** 2) + 1e-12))
    loud = 0.25 * float(np.median([rms(t, t + 2) for t in np.arange(start, max(start + 2, own_end - 2), 2)] or [0]))
    times = [start] + [w["t"] for sg in segs for w in sg["words"]] + [min(own_end, len(audio) / SR)]
    extra = []
    for g0, g1 in zip(times, times[1:]):
        if g1 - g0 >= GAP and rms(g0, g1) > loud:
            s0, s1 = max(0.0, g0 - 0.5), g1 + 0.5
            extra += _segments(_run(audio[int(s0 * SR): int(s1 * SR)], language), s0, g0 + 0.3, g1 - 0.3)
    segs = sorted(segs + extra, key=lambda x: x["t"])
    # loudness per second: lets the aligner tell a crowd singing along (loud, few words) from a real gap
    secs = np.arange(start, min(own_end, len(audio) / SR))
    out = {"start": start, "end": end, "language": r.get("language"), "segments": segs, "refilled": len(extra),
           "rms": [round(rms(t, t + 1), 4) for t in secs]}
    p.write_text(json.dumps(out, ensure_ascii=False))
    return out
