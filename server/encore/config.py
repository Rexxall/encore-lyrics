"""Paths and settings.

Everything is read from environment variables. For convenience the server also reads
~/.config/encore-lyrics/config.env (KEY=VALUE lines, created by install.sh); real environment
variables win over the file. API keys belong in that file, never in the repository.
"""
import json
import os
import re
import subprocess
import urllib.request
from pathlib import Path

CONFIG_FILE = Path(os.environ.get("ENCORE_CONFIG", Path.home() / ".config/encore-lyrics/config.env"))


_FROM_FILE: set[str] = set()  # keys the file put into os.environ, so a reload can replace them


def _load_config_file():
    try:
        text = CONFIG_FILE.read_text()
    except OSError:
        text = ""
    seen = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and v:
            seen[k] = v
    for k in _FROM_FILE - seen.keys():  # removed from the file since the last read
        os.environ.pop(k, None)
    for k, v in seen.items():
        if k not in os.environ or k in _FROM_FILE:
            os.environ[k] = v
            _FROM_FILE.add(k)
    _FROM_FILE.intersection_update(seen.keys())


_load_config_file()

HOST = "127.0.0.1"
PORT = int(os.environ.get("ENCORE_PORT", "8796"))
# results live in Application Support: macOS empties ~/Library/Caches when the disk runs low,
# which made every video already done start over
_OLD_CACHE = Path.home() / "Library/Caches/encore-lyrics"
CACHE = Path(os.environ.get("ENCORE_CACHE", Path.home() / "Library/Application Support/encore-lyrics"))
if "ENCORE_CACHE" not in os.environ and _OLD_CACHE.is_dir() and not CACHE.exists():
    try:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        _OLD_CACHE.rename(CACHE)
    except OSError:
        pass


def _ram_gb() -> float:
    try:
        return int(subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True).stdout) / 2**30
    except Exception:
        return 16.0


# an 8 GB Mac runs out of memory with the full model next to Chrome (video stutters, transcription stalls):
# the 4-bit build of the same model is a quarter of the size
WHISPER_MODEL = os.environ.get("ENCORE_WHISPER") or (
    "mlx-community/whisper-large-v3-turbo-q4" if _ram_gb() <= 8.5 else "mlx-community/whisper-large-v3-turbo")
CHUNK_SEC = 90           # 90-second pieces: lyrics fill in while the song plays, even on a busy Mac
USER_AGENT = "encore-lyrics/0.2 (local lyrics aligner)"

# ---- translation / song identification backend ----
# ENCORE_LLM = auto | gemini | openai | agy | off
#   auto  : gemini if GEMINI_API_KEY is set, else openai if ENCORE_OPENAI_BASE_URL is set,
#           else a local Ollama if one is running, else off
#   gemini: Google Gemini API (GEMINI_API_KEY)
#   openai: any OpenAI-compatible chat endpoint, including a local Ollama (http://127.0.0.1:11434/v1)
#   agy   : the Antigravity CLI, if it is installed and logged in
#   off   : no translation; songs are identified from the title, chapters and description only
OLLAMA_URL = "http://127.0.0.1:11434"


def ollama_models() -> list[str]:
    """Models of a local Ollama, [] when it is not running. Chat models only, most suitable first."""
    try:
        with urllib.request.urlopen(OLLAMA_URL + "/api/tags", timeout=0.6) as r:
            names = [m["name"] for m in json.loads(r.read()).get("models", [])]
    except Exception:
        return []
    names = [n for n in names if not re.search(r"embed|bge|nomic|minilm|rerank", n, re.I)]
    return sorted(names, key=lambda n: (not re.search(r"qwen", n, re.I), n))


def load_llm():
    """(Re)read the translation settings: at start-up and after the popup saves new ones."""
    global LLM_BACKEND, LLM_CHOICE, GEMINI_API_KEY, GEMINI_MODEL, OPENAI_BASE_URL, OPENAI_API_KEY, OPENAI_MODEL
    global AGY_CMD, AGY_MODEL, TARGET_LANG, OLLAMA_AUTO
    _load_config_file()
    TARGET_LANG = os.environ.get("ENCORE_TARGET", "zh-Hans")
    LLM_CHOICE = os.environ.get("ENCORE_LLM", "auto").strip().lower()
    GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
    GEMINI_MODEL = os.environ.get("ENCORE_GEMINI_MODEL", "gemini-flash-latest")
    OPENAI_BASE_URL = os.environ.get("ENCORE_OPENAI_BASE_URL", "").rstrip("/")
    OPENAI_API_KEY = os.environ.get("ENCORE_OPENAI_API_KEY", "")
    OPENAI_MODEL = os.environ.get("ENCORE_OPENAI_MODEL", "")
    AGY_CMD = os.environ.get("ENCORE_AGY_CMD", "agy")
    AGY_MODEL = os.environ.get("ENCORE_AGY_MODEL", "")
    OLLAMA_AUTO = False
    LLM_BACKEND = LLM_CHOICE
    if LLM_BACKEND == "auto":
        LLM_BACKEND = "gemini" if GEMINI_API_KEY else "openai" if OPENAI_BASE_URL else "off"
        if LLM_BACKEND == "off" and (models := ollama_models()):
            # nothing configured but Ollama is running here: use it, nothing leaves the Mac
            LLM_BACKEND, OPENAI_BASE_URL, OPENAI_MODEL, OLLAMA_AUTO = "openai", OLLAMA_URL + "/v1", models[0], True


load_llm()

# keys the popup may change, written to the config file
EDITABLE = ("ENCORE_LLM", "GEMINI_API_KEY", "ENCORE_GEMINI_MODEL", "ENCORE_OPENAI_BASE_URL", "ENCORE_OPENAI_API_KEY",
            "ENCORE_OPENAI_MODEL", "ENCORE_TARGET")


def save(changes: dict):
    """Write KEY=VALUE changes into the config file (mode 600), keeping its comments, then reload."""
    try:
        lines = CONFIG_FILE.read_text().splitlines()
    except OSError:
        lines = []
    for k, v in changes.items():
        if k not in EDITABLE:
            continue
        v = re.sub(r"[\r\n]", "", str(v)).strip()
        row = f"{k}={v}"
        i = next((i for i, l in enumerate(lines) if re.match(rf"\s*#?\s*{k}=", l)), None)
        if i is None:
            lines.append(row)
        else:
            lines[i] = row
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text("\n".join(lines) + "\n")
    CONFIG_FILE.chmod(0o600)
    load_llm()


# ---- lyrics sources ----
# YouTube's own captions are always used, LRCLIB is the default lyrics database.
# qqmusic and netease use unofficial endpoints and stay off unless listed, e.g. ENCORE_SOURCES=lrclib,qqmusic
SOURCES = {s.strip().lower() for s in os.environ.get("ENCORE_SOURCES", "lrclib").split(",") if s.strip()}

CACHE.mkdir(parents=True, exist_ok=True)


def cdir(name: str) -> Path:
    """A cache folder, made again if something emptied it while the server runs."""
    d = CACHE / name
    d.mkdir(parents=True, exist_ok=True)
    return d


def vdir(video_id: str) -> Path:
    d = CACHE / "videos" / video_id
    d.mkdir(parents=True, exist_ok=True)
    return d
