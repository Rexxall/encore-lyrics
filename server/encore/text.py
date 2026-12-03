import re

import opencc

_cc = opencc.OpenCC("t2s")
_cc_trad = opencc.OpenCC("s2t")
CJK = re.compile(r"[぀-ヿ一-鿿가-힯]")
HAN = re.compile(r"[一-鿿]")
KANA = re.compile(r"[぀-ヿ]")


def norm(s: str) -> str:
    return re.sub(r"[^\w]", "", _cc.convert(s or "").lower())


def tokens(s: str) -> list[str]:
    """Latin text -> words, CJK text -> characters (after t2s)."""
    out = []
    for piece in re.findall(r"[぀-ヿ一-鿿가-힯]|[^\W_]+'?[^\W_]*", _cc.convert(s or "").lower()):
        out.append(re.sub(r"[^\w]", "", piece))
    return [t for t in out if t]


def lang_of(lines: list[str]) -> str:
    txt = "".join(lines)
    if KANA.search(txt):
        return "ja"
    if len(HAN.findall(txt)) > 0.3 * max(1, len(re.sub(r"\s", "", txt))):
        return "zh"
    if re.search(r"[가-힯]", txt):
        return "ko"
    return "en"
