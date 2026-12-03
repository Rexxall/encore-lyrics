"""Align studio lyrics (LRCLIB) to a live transcript.

Generalised from lyrics-sync-lab/align2.py + make_subs.py:
1. coarse: find the stretch of the video where this song's lines show up;
2. fine: every line gets candidate positions, DP keeps the highest-scoring time-ordered set;
3. cues: fill unmatched lines by interpolating neighbour offsets, drop them in silent gaps,
   add live-only repeats, prefer the line the singer actually sang, keep each cue >= 1.6 s.
"""
import bisect

from rapidfuzz import fuzz, process

from .text import CJK, norm, tokens

MIN_SHOW = 1.6
LEAD = 0.15


def word_stream(segments):
    """[(time, token)] with CJK words split into characters spread over the word's duration."""
    W = []
    for s in segments:
        for w in s["words"]:
            toks = tokens(w["w"])
            if not toks:
                continue
            if len(toks) > 1 and CJK.search(w["w"]):
                step = max(0.0, w["e"] - w["t"]) / len(toks)
                W += [(w["t"] + i * step, t) for i, t in enumerate(toks)]
            else:
                W += [(w["t"], t) for t in toks]
    return W


def _line_len(text):
    return max(1, len(tokens(text)))


def coarse_region(segments, lines, dur):
    """(t0, t1, hits) where this song most plausibly sits, or None."""
    if not segments:
        return None
    L = [norm(t) for _, t in lines]
    hits = []
    for s in segments:
        n = norm(s["text"])
        if len(n) < 3:
            continue
        m = process.extractOne(n, L, scorer=fuzz.partial_ratio, score_cutoff=72)
        if m and len(L[m[2]]) >= 3:
            hits.append((s["t"], m[1], m[2]))
    if not hits:
        return None
    span = max(dur * 1.7, dur + 120) if dur else 600
    best, bi, bj, j = (-1, 0), 0, 0, 0
    for i in range(len(hits)):
        while j < len(hits) and hits[j][0] - hits[i][0] <= span:
            j += 1
        win = hits[i:j]
        distinct = len({h[2] for h in win})
        score = (distinct, sum(h[1] - 60 for h in win))
        if score > best:
            best, bi, bj = score, i, j
    win = hits[bi:bj]
    return win[0][0] - 40, win[-1][0] + 40, best[0]


def _cands(W, toks, text, lo, hi, k=25):
    t = norm(text)
    n = _line_len(text)
    out = []
    for i in range(lo, hi):
        b = (0, 0)
        for sp in {max(1, n - 2), max(1, n - 1), n, n + 1, n + 2}:
            if i + sp <= hi:
                sc = fuzz.ratio(t, "".join(toks[i:i + sp]))
                if sc > b[0]:
                    b = (sc, i + sp)
        if b[0] >= 65:
            out.append((b[0], i, b[1]))
    out.sort(reverse=True)
    # keep the best few per neighbourhood so repeats elsewhere in the song still get a chance
    kept = []
    for c in out:
        if all(abs(c[1] - d[1]) > 2 for d in kept):
            kept.append(c)
        if len(kept) >= k:
            break
    return kept


def fine_align(W, lines, t0, t1):
    """[(studio_t, live_t | None, text)] for one song inside [t0, t1]."""
    times = [w[0] for w in W]
    lo, hi = bisect.bisect_left(times, t0), bisect.bisect_right(times, t1)
    toks = [w[1] for w in W]
    C = [_cands(W, toks, tx, lo, hi) for _, tx in lines]
    best = {}
    order = [(k, ci) for k in range(len(lines)) for ci in range(len(C[k]))]
    for k, ci in order:
        sc, i, j = C[k][ci]
        v, p = sc, None
        for (k2, cj), (v2, _) in best.items():
            if k2 >= k:
                continue
            sc2, i2, j2 = C[k2][cj]
            if j2 > i:
                continue
            gap = (W[i][0] - W[i2][0]) - (lines[k][0] - lines[k2][0])
            pen = 0 if abs(gap) < 25 else (abs(gap) - 25) * 0.5
            if v2 + sc - pen > v:
                v, p = v2 + sc - pen, (k2, cj)
        best[(k, ci)] = (v, p)
    chosen = {}
    if best:
        node = max(best, key=lambda x: best[x][0])
        while node:
            chosen[node[0]] = W[C[node[0]][node[1]][1]][0]
            node = best[node][1]
    return [(lines[k][0], chosen.get(k), lines[k][1]) for k in range(len(lines))]


def build_cues(aligned, segments, W, loud=None):
    """Turn aligned lines into on-screen cues: [{t, e, text, kind}].
    loud(t) -> True where the audio is loud (a crowd singing along transcribes as almost nothing)."""
    wt = [w[0] for w in W]

    known = [(i, a[0], a[1]) for i, a in enumerate(aligned) if a[1] is not None]  # (index, studio t, live t)
    if not known:
        return []
    # few lines matched usually means a crowd drowning the singer: then loud audio counts as singing.
    # Otherwise only transcribed words do, so instrumental bridges the live version skipped stay empty.
    weak = len(known) < 0.5 * len(aligned)

    def silent(t, win=4.0, edge=False):
        i = bisect.bisect_left(wt, t - win)
        words_near = i < len(wt) and wt[i] < t + win
        # loudness counts as singing for crowd-heavy songs, and for lines before the first / after the last match
        # (soft openings that transcribe as nothing)
        return not words_near and not ((weak or edge) and loud and loud(t))
    # overall pace of this performance: live ≈ slope · studio + b (least squares over the matched lines)
    if len(known) >= 3:
        xs, ys = [k[1] for k in known], [k[2] for k in known]
        mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
        var = sum((x - mx) ** 2 for x in xs)
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / var if var else 1.0
        slope = min(1.6, max(0.6, slope))
    else:
        slope = 1.0
    reach = 8 if weak else 6  # how many lines past the first/last match we dare to place (loudness guards it)
    cues = []
    for i, (ts, tl, tx) in enumerate(aligned):
        kind = "asr"
        if tl is None:
            prev = [k for k in known if k[0] < i]
            nxt = [k for k in known if k[0] > i]
            if prev and nxt:  # between two matches: follow their actual tempo, not just an average offset
                (_, s0, l0), (_, s1, l1) = prev[-1], nxt[0]
                tl = l0 + (ts - s0) * ((l1 - l0) / (s1 - s0) if s1 > s0 else 1.0)
            else:  # before the first / after the last match: extend with the song's overall pace
                ref = nxt[0] if nxt else prev[-1]
                if abs(ref[0] - i) > reach:
                    continue
                tl = ref[2] + (ts - ref[1]) * slope
            kind = "interp"
            if tl < 0 or silent(tl, edge=not (prev and nxt)):
                continue  # the live version skipped this part
        cues.append({"t": tl, "text": tx, "kind": kind})
    lo, hi = min(c["t"] for c in cues) - 5, max(c["t"] for c in cues) + 8
    texts = list(dict.fromkeys(tx for _, _, tx in aligned))
    ntexts = [norm(t) for t in texts]
    span_segs = [s for s in segments if lo <= s["t"] <= hi]

    def best_line(seg_text):
        m = process.extractOne(norm(seg_text), ntexts, scorer=fuzz.ratio)
        return (texts[m[2]], m[1]) if m else (None, 0)

    # live-only repeats
    for s in span_segs:
        if any(abs(c["t"] - s["t"]) < 2.5 for c in cues):
            continue
        line, sc = best_line(s["text"])
        if line and sc >= 80 and len(norm(line)) >= 4:
            cues.append({"t": s["t"], "text": line, "kind": "extra"})
    # the line actually sung wins over the studio order
    for c in cues:
        seg = next((x for x in span_segs if x["t"] - 0.3 <= c["t"] < x["e"]), None)
        if not seg:
            continue
        line, sc = best_line(seg["text"])
        if line and sc >= 85 and sc > fuzz.ratio(norm(c["text"]), norm(seg["text"])) + 10:
            c["text"], c["t"] = line, seg["t"]
    cues.sort(key=lambda c: c["t"])
    cues = [c for k, c in enumerate(cues) if not (k and abs(c["t"] - cues[k - 1]["t"]) < 0.5)]
    for c in cues:
        c["t"] = max(0.0, c["t"] - LEAD)
    for k, c in enumerate(cues):
        nxt = cues[k + 1]["t"] if k + 1 < len(cues) else c["t"] + 6
        c["e"] = min(nxt - 0.05, c["t"] + 6.5)
    for k in range(1, len(cues)):
        if cues[k]["e"] - cues[k]["t"] < MIN_SHOW:
            new = max(cues[k - 1]["t"] + MIN_SHOW, cues[k]["e"] - MIN_SHOW)
            cues[k]["t"] = new
            cues[k - 1]["e"] = new - 0.05
    return [dict(c, t=round(c["t"], 2), e=round(c["e"], 2)) for c in cues if c["e"] > c["t"]]
