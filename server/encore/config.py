"""Paths and settings.

Everything is read from environment variables. For convenience the server also reads
~/.config/encore-lyrics/config.env (KEY=VALUE lines, created by install.sh); real environment
variables win over the file. API keys belong in that file, never in the repository.
"""
import os
from pathlib import Path

CONFIG_FILE = Path(os.environ.get("ENCORE_CONFIG", Path.home() / ".config/encore-lyrics/config.env"))


def _load_config_file():
    try:
        text = CONFIG_FILE.read_text()
    except OSError:
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and v and k not in os.environ:
            os.environ[k] = v


_load_config_file()

HOST = "127.0.0.1"
PORT = int(os.environ.get("ENCORE_PORT", "8796"))
CACHE = Path(os.environ.get("ENCORE_CACHE", Path.home() / "Library/Caches/encore-lyrics"))
WHISPER_MODEL = os.environ.get("ENCORE_WHISPER", "mlx-community/whisper-large-v3-turbo")
TARGET_LANG = os.environ.get("ENCORE_TARGET", "zh-Hans")
CHUNK_SEC = 240          # transcribe in 4-minute pieces so long concerts show lyrics early
USER_AGENT = "encore-lyrics/0.2 (local lyrics aligner)"

# ---- translation / song identification backend ----
# ENCORE_LLM = auto | gemini | openai | agy | off
#   auto  : gemini if GEMINI_API_KEY is set, else openai if ENCORE_OPENAI_BASE_URL is set, else off
#   gemini: Google Gemini API (GEMINI_API_KEY)
#   openai: any OpenAI-compatible chat endpoint, including a local Ollama (http://127.0.0.1:11434/v1)
#   agy   : the Antigravity CLI, if it is installed and logged in
#   off   : no translation; songs are identified from the title, chapters and description only
LLM_BACKEND = os.environ.get("ENCORE_LLM", "auto").strip().lower()
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = os.environ.get("ENCORE_GEMINI_MODEL", "gemini-flash-latest")
OPENAI_BASE_URL = os.environ.get("ENCORE_OPENAI_BASE_URL", "").rstrip("/")
OPENAI_API_KEY = os.environ.get("ENCORE_OPENAI_API_KEY", "")
OPENAI_MODEL = os.environ.get("ENCORE_OPENAI_MODEL", "")
AGY_CMD = os.environ.get("ENCORE_AGY_CMD", "agy")
AGY_MODEL = os.environ.get("ENCORE_AGY_MODEL", "")

if LLM_BACKEND == "auto":
    LLM_BACKEND = "gemini" if GEMINI_API_KEY else "openai" if OPENAI_BASE_URL else "off"

# ---- lyrics sources ----
# YouTube's own captions are always used, LRCLIB is the default lyrics database.
# qqmusic and netease use unofficial endpoints and stay off unless listed, e.g. ENCORE_SOURCES=lrclib,qqmusic
SOURCES = {s.strip().lower() for s in os.environ.get("ENCORE_SOURCES", "lrclib").split(",") if s.strip()}

CACHE.mkdir(parents=True, exist_ok=True)


def vdir(video_id: str) -> Path:
    d = CACHE / "videos" / video_id
    d.mkdir(parents=True, exist_ok=True)
    return d
