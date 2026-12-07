"""Translation and song identification through a pluggable model backend (see config.LLM_BACKEND).

Backends: Gemini API, any OpenAI-compatible endpoint (OpenAI, OpenRouter, a local Ollama...),
the Antigravity `agy` CLI, or off. Keys come from the environment / config file, never from the repo.
"""
import hashlib
import json
import re
import subprocess
import urllib.error
import urllib.request

from . import config
from .config import CACHE

_DIR = CACHE / "llm"
_DIR.mkdir(parents=True, exist_ok=True)


def enabled() -> bool:
    return config.LLM_BACKEND in ("gemini", "openai", "agy")


def _model() -> str:
    return {"gemini": config.GEMINI_MODEL, "openai": config.OPENAI_MODEL, "agy": config.AGY_MODEL}.get(
        config.LLM_BACKEND, "")


def _post(url, body, headers, timeout):
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def _gemini(prompt, timeout):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{config.GEMINI_MODEL}:generateContent"
    d = _post(url, {"contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": {"temperature": 0.3}},
              {"x-goog-api-key": config.GEMINI_API_KEY}, timeout)
    parts = (d.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
    return "".join(p.get("text", "") for p in parts)


def _openai(prompt, timeout):
    if not config.OPENAI_MODEL:
        raise RuntimeError("ENCORE_OPENAI_MODEL is not set")
    headers = {"Authorization": f"Bearer {config.OPENAI_API_KEY}"} if config.OPENAI_API_KEY else {}
    d = _post(config.OPENAI_BASE_URL + "/chat/completions",
              {"model": config.OPENAI_MODEL, "temperature": 0.3,
               "messages": [{"role": "user", "content": prompt}]}, headers, timeout)
    return d["choices"][0]["message"]["content"] or ""


def _agy(prompt, timeout):
    cmd = [config.AGY_CMD, "--output-format", "json", "--disable-slash-commands", "-p", prompt]
    if config.AGY_MODEL:
        cmd[1:1] = ["--model", config.AGY_MODEL]
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=str(_DIR))
    if out.returncode:
        raise RuntimeError("agy failed: " + (out.stderr or out.stdout)[-200:])
    d = json.loads(out.stdout)
    if d.get("conversation_id"):  # don't leave one conversation per song behind
        subprocess.run([config.AGY_CMD, "conversations", "clean", "-y", d["conversation_id"]],
                       capture_output=True, timeout=30)
    return d.get("response", "")


def ask(prompt: str, timeout=240) -> str:
    """Raises if the backend is off or the call fails; successful answers are cached on disk."""
    if not enabled():
        raise RuntimeError("translation backend is off")
    key = _DIR / (hashlib.sha1((config.LLM_BACKEND + _model() + prompt).encode()).hexdigest() + ".txt")
    if key.exists():
        return key.read_text()
    text = {"gemini": _gemini, "openai": _openai, "agy": _agy}[config.LLM_BACKEND](prompt, timeout)
    if text.strip():
        key.write_text(text)
    return text


def probe() -> dict:
    """Translate one short line, uncached, to check a just-saved backend: -> {"ok": True, "sample": ...} or {"ok": False, "error": ...}."""
    if not enabled():
        return {"ok": False, "error": "翻译已关闭"}
    prompt = (f"把这句歌词译成{LANG_NAMES.get(config.TARGET_LANG, config.TARGET_LANG)}，只输出译文：\n"
              "I can see the city lights from here")
    try:
        text = {"gemini": _gemini, "openai": _openai, "agy": _agy}[config.LLM_BACKEND](prompt, 25)
    except urllib.error.HTTPError as e:
        why = {401: "key 不对", 403: "key 没有权限", 404: "地址或模型名不对", 429: "额度用完或请求太频繁"}.get(e.code, f"HTTP {e.code}")
        return {"ok": False, "error": why}
    except urllib.error.URLError as e:
        return {"ok": False, "error": "连不上这个地址" if "refused" in str(e.reason).lower() else f"连不上：{e.reason}"[:120]}
    except TimeoutError:
        return {"ok": False, "error": "25 秒没有回应"}
    except Exception as e:
        return {"ok": False, "error": str(e)[:120]}
    text = text.strip().splitlines()[0].strip() if text.strip() else ""
    return {"ok": bool(text), "sample": text[:80]} if text else {"ok": False, "error": "模型没有返回内容"}


def _json(text: str):
    m = re.search(r"(\[.*\]|\{.*\})", text, re.S)
    try:
        return json.loads(m.group(1)) if m else None
    except ValueError:
        return None


LANG_NAMES = {"zh-Hans": "简体中文", "zh-Hant": "繁體中文", "en": "English", "ja": "日本語", "ko": "한국어"}


def translate(lines: list[str], artist: str, track: str) -> list[str] | None:
    """One call per song so the translation keeps the song's context.
    -> one line per input line, or None when there is no backend or the call failed (nothing gets cached)."""
    if not lines:
        return []
    if not enabled():
        return None
    numbered = "\n".join(f"{i + 1}. {t}" for i, t in enumerate(lines))
    prompt = (
        f"把歌曲《{track}》（{artist}）的歌词逐行译成{LANG_NAMES.get(config.TARGET_LANG, config.TARGET_LANG)}。"
        "译文要像用这种语言写的歌词：短、自然、有韵味，不逐字硬译；拟声词（oh, la, ah-ah）保留原样或省略为原样；"
        "专有名词保留。行数必须和原文一致，一行对一行。\n"
        f"只输出一个 JSON 字符串数组，长度 {len(lines)}，不要任何其他文字。\n\n{numbered}"
    )
    for _ in range(2):
        try:
            arr = _json(ask(prompt))
        except Exception as e:
            print(f"[llm] translate failed: {e}", flush=True)
            return None
        if isinstance(arr, list) and len(arr) == len(lines):
            return [str(x).strip() for x in arr]
        prompt += "\n（上次行数不对，请严格一行对一行。）"
    return None


def identify(snippets: list[tuple[float, str]], title: str, channel: str, description: str) -> list[dict]:
    """Guess which songs are sung in a stretch of a live video from its transcript ([] when the backend is off)."""
    if not enabled():
        return []
    body = "\n".join(f"[{int(t // 60)}:{int(t % 60):02d}] {s}" for t, s in snippets)
    prompt = (
        "下面是一个现场演出视频的语音转写（带时间，可能有错字），以及视频标题和简介。"
        "判断转写里唱的是哪些已发行的歌（歌手 + 歌名，用歌曲正式发行时的写法），以及每首大约从几分几秒开始。"
        "只列有把握的，说话、报幕、观众声不算。只输出 JSON 数组："
        '[{"artist": "...", "track": "...", "start": "m:ss"}]，没有就输出 []。\n\n'
        f"标题：{title}\n频道：{channel}\n简介：{(description or '')[:800]}\n\n转写：\n{body[:12000]}"
    )
    try:
        arr = _json(ask(prompt)) or []
    except Exception as e:
        print(f"[llm] identify failed: {e}", flush=True)
        return []
    out = []
    for x in arr if isinstance(arr, list) else []:
        try:
            m, s = str(x.get("start", "0:00")).split(":")[-2:]
            out.append({"artist": x.get("artist") or "", "track": x["track"], "start": int(m) * 60 + int(s)})
        except Exception:
            continue
    return out
