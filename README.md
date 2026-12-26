<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a></p>

<img src="docs/cover.png" width="100%" alt="Encore cover: a singer leaps over a crossed-out lyric and lands on the next line, held up by the crowd. Lyrics that keep up with the live version.">

# Encore

<p><img alt="Chrome extension" src="https://img.shields.io/badge/Chrome-extension-3fd6c6?logo=googlechrome&logoColor=white"> <img alt="Live mode: Apple Silicon Mac" src="https://img.shields.io/badge/Live%20mode-Apple%20Silicon%20Mac-555?logo=apple"> <img alt="MIT" src="https://img.shields.io/badge/license-MIT-555"></p>

Time-synced, bilingual lyrics for **live** music on YouTube and Bilibili: full concerts, festival sets, medleys and covers. Encore listens to what is actually sung and lines the studio lyrics up with it, so lyrics stay on time when the band slows down, skips a verse, or runs three songs together.

**Two ways to use it.** Extension only: official music videos and studio uploads, in Chrome on any computer. With the local server: live videos, whole concerts, translation and furigana, on an Apple Silicon Mac.

https://github.com/user-attachments/assets/29f2fac5-c52b-4000-9b77-1ecfea0ddb61

<sub>Demo: Korean, Japanese (with furigana), English and Chinese live videos, each with its translation (the Chinese one translated into English), then the popup: drag the lyrics on its frame of the video and they move on the page too. Video credits at the end.</sub>

## What it does

- **Live versions, not just studio cuts.** Lyrics are aligned to the performance itself, line by line, so tempo changes, extended intros and skipped verses don't throw the timing off.
- **Whole concerts.** Songs are found from chapters, the description's setlist, a setlist posted in the comments, or (optionally) a language model reading the transcript. Lyrics switch songs on their own.
- **Bilingual.** Original lyrics with a translation underneath (Simplified Chinese by default), and furigana over Japanese kanji.
- **Fast the second time.** Results are cached for good. Re-uploads of the same performance are recognised by audio fingerprint and reuse the work.
- **Playlists in the background.** Queue a whole playlist and it gets prepared while you're away; the video you open always jumps the queue.

## Requirements

For the extension alone, Chrome is enough. The local server needs:

- A Mac with **Apple Silicon** (M1 or later). Transcription runs locally on [mlx-whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper). Intel Macs, Windows and Linux are not supported yet.
- Google Chrome (or another Chromium browser that can load unpacked extensions)
- [Homebrew](https://brew.sh), used by the installer to add `uv`, `yt-dlp`, `ffmpeg` and `node` if they are missing
- About 3 GB of disk for the Python environment and the Whisper model

## Install

**Try it first, without the server.** Download the ZIP (green **Code** button → **Download ZIP**), unzip it, and load only the `extension` folder (steps 1–2 below; skip `./install.sh`). Official music videos and studio uploads then get synced lyrics straight from LRCLIB within a second: click the ticket button. Live videos, translation and furigana need the local server, which the popup offers to set up.

```bash
git clone https://github.com/Rexxall/encore-lyrics.git
cd encore-lyrics
./install.sh
```

The installer checks for Apple Silicon, installs the tools above, sets up the Python environment, starts the local server at login (`127.0.0.1:8796`, LaunchAgent `local.encore-lyrics`) and opens `chrome://extensions`. There:

1. Turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder. The installer has put its path on your clipboard: press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd> in the file picker and paste.

Right after install the server downloads the Whisper model (about 1.6 GB) once, in the background; at a typical 2 MB/s that takes about 15 minutes. A video opened before it finishes waits for it, and the overlay shows how far it got.

```bash
./install.sh --restart   # after editing the config
./install.sh --remove    # stop the server and remove the login item
```

## Translation (optional)

Without a model, Encore shows the original lyrics only and identifies songs from the title, chapters and description. A model adds translations and finds songs in concerts that have no setlist.

- **Local [Ollama](https://ollama.com):** if Ollama is running with a chat model pulled (for example `ollama pull qwen2.5:7b`), Encore uses it on its own. Nothing leaves your Mac and there is nothing to set up.
- **In the popup:** open **Translate** at the bottom of the toolbar popup, pick Gemini, an OpenAI-compatible API or a local Ollama model, paste a key if needed, choose the language to translate into and press **Save**. It applies right away, to videos aligned from then on.

The popup writes `~/.config/encore-lyrics/config.env`. You can also edit that file and run `./install.sh --restart`:

| Backend | Settings |
|---|---|
| Google Gemini API | `GEMINI_API_KEY=...` |
| OpenAI or any compatible API | `ENCORE_OPENAI_BASE_URL=https://api.openai.com/v1`, `ENCORE_OPENAI_API_KEY=...`, `ENCORE_OPENAI_MODEL=gpt-4o-mini` |
| Local [Ollama](https://ollama.com) (nothing leaves your Mac) | `ENCORE_OPENAI_BASE_URL=http://127.0.0.1:11434/v1`, `ENCORE_OPENAI_MODEL=qwen2.5:7b` |
| Off | `ENCORE_LLM=off` |

`ENCORE_TARGET` sets the translation language (default `zh-Hans`). The config file lives outside the repository with permissions `600`; keys are stored only there, and the popup only ever sees their last four characters.

## Lyrics sources

- **[LRCLIB](https://lrclib.net)** (default): a free, open database of synced lyrics built by its community. Encore searches it at run time with artist and title; no lyrics ship with this repository or the extension. Thanks to the LRCLIB maintainers and contributors.
- **The video's own captions** (always): uploader subtitles and YouTube's automatic captions tell Encore what was sung before it falls back to local transcription. Chinese subtitles from the uploader are used as the translation when present.
- **QQ Music** and **NetEase Cloud Music** (off by default): wider coverage of Chinese, Japanese and Korean songs, often with human translations. Both use **unofficial, undocumented endpoints** that can change or break at any time and may conflict with those services' terms. NetEase is fetched by the extension with your own music.163.com login in Chrome; once it is enabled, the popup asks for access to music.163.com. Use them at your own risk: `ENCORE_SOURCES=lrclib,qqmusic,netease`.

## Use

- A ticket button appears at the bottom right of the player (or press <kbd>⌥ Option</kbd><kbd>L</kbd>). The first click starts aligning; after that it shows and hides the lyrics.
- The toolbar popup shows the setlist on a timeline and sets the layout (overlay, side panel, fullscreen only), text size, translation and furigana.
- Slightly early or late? <kbd>⌥ Option</kbd><kbd>]</kbd> / <kbd>⌥ Option</kbd><kbd>[</kbd> shifts lyrics by 0.25 s, remembered per video.
- On a playlist page, **Prepare all in background** queues the whole list.

The extension's interface follows Chrome's language: Chinese, or English for every other language.

## How it works

```
YouTube / Bilibili page ── extension (draws only) ── service worker ── 127.0.0.1:8796 local server
                                                                       │
  yt-dlp: title, chapters, description  →  candidate songs  →  LRCLIB: studio lyrics (a few versions each)
  uploader / auto captions, or download audio → mlx-whisper in chunks (first 75 s, then every 4 min)
  per chunk: coarse placement + per-line candidates + dynamic programming → show originals → translate
  audio fingerprint: a re-upload of the same performance reuses the existing alignment
```

## Privacy

- The server listens on `127.0.0.1` only and rejects requests from web pages; only the extension and local tools can call it.
- No cookies and no login: yt-dlp fetches public videos only. Audio is deleted as soon as it has been transcribed.
- What leaves your Mac: LRCLIB searches (artist + title; in no-server mode the browser searches with the video title), and, only if you configure a translation backend, the lyrics to translate and transcript text for song identification. With Ollama, nothing leaves.
- Cache: `~/Library/Application Support/encore-lyrics`. Lyrics results and fingerprints are kept (a few KB per video); transcripts are dropped after 60 days unused or when the cache passes 300 MB.

## Settings

All settings live in `~/.config/encore-lyrics/config.env`; see [`config.example.env`](config.example.env). Environment variables override the file.

| Variable | Default | |
|---|---|---|
| `ENCORE_LLM` | `auto` | `auto`, `gemini`, `openai`, `agy` (Antigravity CLI), `off` |
| `ENCORE_SOURCES` | `lrclib` | add `qqmusic`, `netease` |
| `ENCORE_TARGET` | `zh-Hans` | translation language |
| `ENCORE_WHISPER` | `mlx-community/whisper-large-v3-turbo` (the 4-bit `-q4` build on Macs with 8 GB of memory) | transcription model |
| `ENCORE_PORT` | `8796` | if changed, also change `BASE` in `extension/background.js` |

## License

[MIT](LICENSE). Lyrics belong to their rights holders; Encore does not store or distribute them beyond your local cache.

## Demo videos

The demo uses short excerpts of these videos, published by their channels under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Changes: cut to a few seconds each and shown with Encore's lyrics overlay.

- [SEVENTEEN — 동갑내기 (96ers) + Water + Rain + 청춘찬가 (Cheers to youth) @ Tecate Pa’l Norte 2025](https://www.youtube.com/watch?v=vU1nGlp5XWw), SEVENTEEN
- [WHITE JAM — あいのデータ (Official Live Video)](https://www.youtube.com/watch?v=UbCSMcH6IGI), WHITE JAM Official
- [Teddy Swims — Funeral (NZ Live Acoustic Session)](https://www.youtube.com/watch?v=5v_Z0IfSt8Q), Warner Music New Zealand
- [G.E.M. 鄧紫棋 — 我只在乎你 (Queen of Hearts World Tour, live)](https://www.youtube.com/watch?v=FZSVQRLVFy0), GEM鄧紫棋
