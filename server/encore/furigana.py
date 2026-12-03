"""Readings (furigana) for Japanese lyric lines, computed locally with MeCab (fugashi + UniDic).

annotate("去りゆく背中に") -> [["去", "さ"], ["りゆく", ""], ["背中", "せなか"], ["に", ""]]
Only kanji carry a reading; okurigana and kana stay plain.
"""
import functools
import re

KANA = re.compile(r"[぀-ヿ]")
KANJI = re.compile(r"[㐀-鿿々〆ヶ]")


@functools.lru_cache(maxsize=1)
def _tagger():
    import fugashi  # MeCab + UniDic: readings chosen from the sentence context (君 = きみ, 藻掻く = もがく)
    return fugashi.Tagger()


def _to_hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s or "")


_NANI_NEXT = set("もをがかにへや")  # 何で/何の/何と read なん


@functools.lru_cache(maxsize=4096)
def _annotate(text):
    toks = list(_tagger()(text))
    out = []
    for k, w in enumerate(toks):
        orig = w.surface
        hira = _to_hira(getattr(w.feature, "kana", None) or "")
        if orig == "何" and k + 1 < len(toks) and toks[k + 1].surface[:1] in _NANI_NEXT:
            hira = "なに"  # UniDic reads 何も as なんも; lyrics almost always mean なにも
        if not KANJI.search(orig) or not hira or _to_hira(orig) == hira:
            out.append([orig, ""])
            continue
        # kana inside a word (投げ捨て): split into kanji / kana runs and match the reading run by run
        runs = re.findall(r"[\u3400-\u9fff々〆ヶ]+|[^\u3400-\u9fff々〆ヶ]+", orig)
        if len(runs) > 1:
            pat = "".join("(.+?)" if KANJI.match(r) else re.escape(_to_hira(r)) for r in runs)
            m = re.fullmatch(pat, hira)
            if m:
                gi = iter(m.groups())
                out.extend([r, next(gi)] if KANJI.match(r) else [r, ""] for r in runs)
                continue
        head, tail = "", ""  # peel shared kana (okurigana) so the reading sits on the kanji only
        while orig and hira and not KANJI.match(orig[0]) and _to_hira(orig[0]) == hira[0]:
            head += orig[0]; orig, hira = orig[1:], hira[1:]
        while orig and hira and not KANJI.match(orig[-1]) and _to_hira(orig[-1]) == hira[-1]:
            tail = orig[-1] + tail; orig, hira = orig[:-1], hira[:-1]
        if head:
            out.append([head, ""])
        out.append([orig, hira] if orig else [hira, ""])
        if tail:
            out.append([tail, ""])
    merged = []
    for seg in out:
        if merged and not seg[1] and not merged[-1][1]:
            merged[-1][0] += seg[0]
        else:
            merged.append(list(seg))
    return merged


# ---- human romaji (NetEase romalrc, one token per mora: "su be te wa su re ra re ta na ra") ----
_K2R = {}
for row, cons in (("あいうえお", ""), ("かきくけこ", "k"), ("さしすせそ", "s"), ("たちつてと", "t"), ("なにぬねの", "n"),
                  ("はひふへほ", "h"), ("まみむめも", "m"), ("やゆよ", "y"), ("らりるれろ", "r"), ("わを", "w"),
                  ("がぎぐげご", "g"), ("ざじずぜぞ", "z"), ("だぢづでど", "d"), ("ばびぶべぼ", "b"), ("ぱぴぷぺぽ", "p")):
    vows = {"やゆよ": "auo", "わを": "ao"}.get(row, "aiueo")
    for ch, v in zip(row, vows):
        _K2R[ch] = cons + v
_K2R.update({"し": "shi", "ち": "chi", "つ": "tsu", "ふ": "fu", "じ": "ji", "ぢ": "ji", "づ": "zu", "を": "wo",
             "ん": "n", "ぁ": "a", "ぃ": "i", "ぅ": "u", "ぇ": "e", "ぉ": "o", "ゔ": "vu"})
_YOON = {"ゃ": "ya", "ゅ": "yu", "ょ": "yo"}
_ALT = {"は": "(?:ha|wa)", "へ": "(?:he|e)", "を": "(?:wo|o)"}  # particles are written as pronounced
_R2K = {v: k for k, v in _K2R.items() if k not in "ぁぃぅぇぉぢづを"}
_R2K.update({"wo": "を", "o": "お", "e": "え", "ji": "じ", "zu": "ず"})


def _mora(kana):
    """hiragana string -> list of (romaji token pattern)"""
    out, i = [], 0
    while i < len(kana):
        c = kana[i]
        nxt = kana[i + 1] if i + 1 < len(kana) else ""
        if nxt in _YOON and c in _K2R:
            base = _K2R[c]
            stem = {"shi": "sh", "chi": "ch", "ji": "j"}.get(base, base[:-1] + "y" if len(base) > 1 else "y")
            y = _YOON[nxt][1]
            out.append(re.escape(stem + y) if stem.endswith(("sh", "ch", "j")) else re.escape(stem + y))
            i += 2
            continue
        if c == "っ":
            out.append(r"(?:[a-z] )?")  # optional geminate token (っ is often written as its own consonant)
        elif c == "ー":
            out.append(r"(?:[aeiou] )?")
        elif c in _ALT:
            out.append(_ALT[c])
        elif c in _K2R:
            out.append(_K2R[c])
        i += 1
    return out


def _roma_to_hira(tokens):
    out = []
    for t in tokens:
        if t in _R2K:
            out.append(_R2K[t])
        elif len(t) == 1 and t.isalpha():
            out.append("っ")
        elif len(t) == 3 and t[1] == "y" and t[0] + "i" in _R2K:          # kya -> き + ゃ
            out.append(_R2K[t[0] + "i"] + {"a": "ゃ", "u": "ゅ", "o": "ょ"}.get(t[2], ""))
        elif t[:2] in ("sh", "ch") and len(t) == 3 and t[:2] + "i" in _R2K:  # sha -> し + ゃ
            out.append(_R2K[t[:2] + "i"] + {"a": "ゃ", "u": "ゅ", "o": "ょ"}.get(t[2], ""))
        elif len(t) == 2 and t[0] == "j":                                  # ja -> じ + ゃ
            out.append("じ" + {"a": "ゃ", "u": "ゅ", "o": "ょ"}.get(t[1], ""))
        else:
            return None
    return "".join(out)


@functools.lru_cache(maxsize=4096)
def _annotate_with_roma(text, roma):
    tokens = [t for t in re.split(r"\s+", re.sub(r"[^a-z\s]", " ", roma.lower())) if t]
    if not tokens:
        return None
    runs = re.findall(r"[\u3400-\u9fff々〆ヶ]+|[^\u3400-\u9fff々〆ヶ]+", text)
    pat = []
    for r in runs:
        if KANJI.match(r):
            pat.append(r"((?:\S+ )+?)")
        else:
            for m in _mora(_to_hira(r)):
                pat.append(m + (" " if not m.endswith("?") else ""))
    m = re.fullmatch("".join(pat), " ".join(tokens) + " ")
    if not m:
        return None
    out, gi = [], iter(m.groups())
    mecab = _annotate(text)  # used only to split a long kanji run where MeCab agrees with the human reading
    for r in runs:
        if KANJI.match(r):
            reading = _roma_to_hira(next(gi).split())
            if not reading:
                return None
            parts = _split_by_mecab(r, reading, mecab)
            out.extend(parts if parts else [[r, reading]])
        else:
            out.append([r, ""])
    return out


def _split_by_mecab(run, reading, mecab):
    """事出来 + ことでき -> [[事, こと], [出来, でき]] when MeCab's pieces for this run concatenate to `reading`."""
    if len(run) < 2:
        return None
    joined, pieces = "", []
    for base, read in mecab:
        if base in run and read:
            pieces.append([base, read])
            joined += base
    if joined == run and "".join(p[1] for p in pieces) == reading and len(pieces) > 1:
        return pieces
    return None


def add(cues):
    """Attach `ruby` to Japanese cues (lines with kana and at least one kanji); always recomputed, it is cheap."""
    for c in cues:
        t = c.get("text", "")
        if KANA.search(t) and KANJI.search(t):
            try:
                # a human romaji line beats any analyser; fall back to MeCab when it can't be aligned
                c["ruby"] = (c.get("roma") and _annotate_with_roma(t, c["roma"])) or _annotate(t)
            except Exception:
                pass
    return cues
