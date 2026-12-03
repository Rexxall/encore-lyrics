"""Audio fingerprints, so a re-upload of a performance we already aligned reuses its lyrics.

Per 32 ms frame, a 16-bit code from the signs of band-energy differences across frequency and time
(Haitsma & Kalker style). Codes survive re-encoding and volume changes well enough that a few percent
of them match exactly; voting on (stored position - query position) finds the shift, and the bit error
rate at that shift confirms it. A different performance of the same song does not pass the check.
"""
import json

import numpy as np

from .config import CACHE, vdir

SR, HOP, NFFT, BANDS = 16000, 512, 2048, 17
FRAME = HOP / SR  # 0.032 s


def compute(audio) -> np.ndarray:
    audio = np.asarray(audio, dtype=np.float32)
    n = (len(audio) - NFFT) // HOP
    if n <= 2:
        return np.zeros(0, np.uint16)
    freqs = np.fft.rfftfreq(NFFT, 1 / SR)
    edges = np.geomspace(300, 3000, BANDS + 1)
    W = np.stack([(freqs >= a) & (freqs < b) for a, b in zip(edges[:-1], edges[1:])], 1).astype(np.float32)
    win = np.hanning(NFFT).astype(np.float32)
    E = np.empty((n, BANDS), np.float32)
    for s in range(0, n, 4096):  # blocks keep memory flat on hour-long concerts
        k = np.arange(s, min(n, s + 4096))
        idx = np.arange(NFFT)[None, :] + HOP * k[:, None]
        spec = np.abs(np.fft.rfft(audio[idx] * win, axis=1)) ** 2
        E[k] = spec.astype(np.float32) @ W
    E = np.log(E + 1e-9)
    d = (E[:, :-1] - E[:, 1:])
    bits = (d[1:] - d[:-1]) > 0  # (n-1, 16)
    return (bits * (1 << np.arange(16))).sum(1).astype(np.uint16)


def save(video_id: str, audio: np.ndarray) -> np.ndarray:
    p = vdir(video_id) / "fp.npy"
    if p.exists():
        return np.load(p)
    fp = compute(audio() if callable(audio) else audio)
    np.save(p, fp)
    return fp


def _popcount16(x: np.ndarray) -> np.ndarray:
    x = x.astype(np.uint32)
    x = x - ((x >> 1) & 0x5555)
    x = (x & 0x3333) + ((x >> 2) & 0x3333)
    x = (x + (x >> 4)) & 0x0F0F
    return (x + (x >> 8)) & 0x1F


def match(q: np.ndarray, ref: np.ndarray):
    """-> (shift_seconds, ber, overlap_seconds): ref_time = query_time + shift; None if no plausible shift."""
    if len(q) < 300 or len(ref) < 300:
        return None
    order = np.argsort(ref, kind="stable")
    sref = ref[order]
    qi = np.arange(0, len(q), 2)
    codes = q[qi]
    lo, hi = np.searchsorted(sref, codes, "left"), np.searchsorted(sref, codes, "right")
    cnt = np.minimum(hi - lo, 8)  # very common codes carry little information
    keep = cnt > 0
    qi, lo, cnt = qi[keep], lo[keep], cnt[keep]
    if not len(qi):
        return None
    rep_q = np.repeat(qi, cnt)
    starts = np.repeat(lo, cnt)
    within = np.arange(len(rep_q)) - np.repeat(np.cumsum(cnt) - cnt, cnt)
    rpos = order[starts + within]
    off = rpos - rep_q + len(q)
    votes = np.bincount(off, minlength=len(q) + len(ref))
    smooth = votes + np.r_[votes[1:], 0] + np.r_[0, votes[:-1]]
    best = int(np.argmax(smooth)) - len(q)
    a0, a1 = max(0, -best), min(len(q), len(ref) - best)
    if a1 - a0 < 300:
        return None
    seg_q, seg_r = q[a0:a1], ref[a0 + best:a1 + best]
    ber = float(_popcount16(seg_q ^ seg_r).mean() / 16)
    return best * FRAME, ber, (a1 - a0) * FRAME


def find_reupload(video_id: str, fp: np.ndarray):
    """Best earlier video whose aligned performance covers this one, or None."""
    best = None
    for d in (CACHE / "videos").iterdir():
        if d.name == video_id or not (d / "fp.npy").exists() or not (d / "result.json").exists():
            continue
        r = match(fp, np.load(d / "fp.npy"))
        if not r:
            continue
        shift, ber, overlap = r
        # measured: unrelated audio and other performances 0.496–0.503; same take re-encoded 0.08, remastered 0.33
        if ber < 0.42 and overlap >= 0.8 * len(fp) * FRAME:  # must cover (almost) this whole video
            if best is None or ber < best[2]:
                best = (d.name, shift, ber, overlap)
    return best


def reuse(src_id: str, shift: float, duration: float):
    """Source result moved onto this video's timeline: t_here = t_src - shift."""
    src = json.loads((vdir(src_id) / "result.json").read_text())
    cues = [{**c, "t": round(c["t"] - shift, 2), "e": round(c["e"] - shift, 2)} for c in src["cues"]]
    cues = [c for c in cues if c["e"] > 0 and c["t"] < duration]
    used = sorted({c["song"] for c in cues})
    remap = {s: i for i, s in enumerate(used)}
    songs = [{**src["songs"][s], "t0": round(src["songs"][s]["t0"] - shift, 1),
              "t1": round(src["songs"][s]["t1"] - shift, 1)} for s in used]
    cues = [{**c, "song": remap[c["song"]]} for c in cues]
    return songs, cues
