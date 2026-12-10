#!/bin/zsh
# Encore installer for Apple Silicon Macs.
#   ./install.sh            install dependencies, start the server at login, open Chrome's extension page
#   ./install.sh --restart  restart the server (after editing ~/.config/encore-lyrics/config.env)
#   ./install.sh --remove   stop the server and remove the login item (cache and config are kept)
# The LaunchAgent label can be changed with ENCORE_LABEL=... ./install.sh
set -euo pipefail

LABEL=${ENCORE_LABEL:-local.encore-lyrics}
PLIST=~/Library/LaunchAgents/$LABEL.plist
ROOT=${0:A:h}
SERVER=$ROOT/server
CONF_DIR=~/.config/encore-lyrics
CONF=$CONF_DIR/config.env
LOG=~/Library/Logs/encore-lyrics.log
PORT=8796
[[ -f $CONF ]] && PORT=$(sed -n 's/^ENCORE_PORT=\([0-9]*\).*/\1/p' $CONF | tail -1) && PORT=${PORT:-8796}

say() { print -P "%F{cyan}==>%f $*"; }
die() { print -P "%F{red}error:%f $*" >&2; exit 1; }

case ${1:-} in
  --remove)
    launchctl bootout gui/$UID $PLIST 2>/dev/null || true
    rm -f $PLIST
    say "removed $LABEL. Kept, delete by hand if you want them gone:"
    print -l "  config and API keys: $CONF" "  cache and lyrics results: ~/Library/Application Support/encore-lyrics" \
      "  Whisper model (~1.6 GB): ~/.cache/huggingface/hub/models--mlx-community--whisper-* and, with newer" \
      "    huggingface_hub, the big file it links to under ~/.cache/huggingface/hub/blobs/" "  log: $LOG" \
      "  the extension: remove it on chrome://extensions"
    exit 0 ;;
  --restart)
    [[ -f $PLIST ]] || die "not installed yet, run ./install.sh first"
    launchctl kickstart -k gui/$UID/$LABEL
    say "restarted"; exit 0 ;;
  "") ;;
  *) die "unknown option $1" ;;
esac

# 1. Platform: mlx-whisper needs Apple Silicon.
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || die "Encore needs an Apple Silicon Mac (mlx-whisper). Other platforms are not supported yet."

# 2. Tools: uv (Python), yt-dlp, ffmpeg, node (yt-dlp's YouTube JS runtime).
# Homebrew installed but its PATH lines never added to the shell profile (a common first-time miss): use it anyway.
if ! command -v brew >/dev/null && [[ -x /opt/homebrew/bin/brew ]]; then eval "$(/opt/homebrew/bin/brew shellenv)"; fi
need=()
for t in yt-dlp ffmpeg node; do command -v $t >/dev/null || need+=$t; done
if (( ${#need} )); then
  command -v brew >/dev/null || die "missing ${need[*]}. Install Homebrew (https://brew.sh) or install them yourself, then rerun."
  say "brew install ${need[*]}"
  brew install ${need[@]}
fi
if ! command -v uv >/dev/null; then
  if command -v brew >/dev/null; then say "brew install uv"; brew install uv
  else die "missing uv. Install it from https://docs.astral.sh/uv/ and rerun."; fi
fi

# 3. Python environment.
say "uv sync (first time downloads mlx-whisper and friends)"
(cd $SERVER && uv sync --quiet)

# 4. Config file (API keys live here, outside the repository).
mkdir -p $CONF_DIR
if [[ ! -f $CONF ]]; then
  cp $ROOT/config.example.env $CONF
  chmod 600 $CONF
  say "created $CONF  (set up translation in the extension popup, or just run Ollama)"
fi

# 5. Start at login, restart if it crashes. Only listens on 127.0.0.1.
mkdir -p ~/Library/LaunchAgents ~/Library/Logs
TOOL_PATH=${$(command -v yt-dlp):h}:${$(command -v ffmpeg):h}:${$(command -v node):h}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin
cat > $PLIST <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$(command -v uv)</string><string>run</string><string>--project</string><string>$SERVER</string><string>encore-server</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$TOOL_PATH</string>
    <key>ENCORE_CONFIG</key><string>$CONF</string>
  </dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
P
launchctl bootout gui/$UID $PLIST 2>/dev/null || true
# something else already on the port would answer the health check and the extension would talk to it
for i in {1..5}; do lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 1; done   # our old copy shutting down
if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  curl -fs http://127.0.0.1:$PORT/v1/health 2>/dev/null | grep -q '"translation"' &&
    die "another Encore server is already running on port $PORT (installed from a different folder or under a different ENCORE_LABEL). Remove that one first, or set ENCORE_PORT in $CONF and BASE in extension/background.js, then rerun."
  die "port $PORT is already in use by: $(lsof -nP -iTCP:$PORT -sTCP:LISTEN | awk 'NR==2{print $1" (pid "$2")"}'). Stop it, or set ENCORE_PORT in $CONF and BASE in extension/background.js, then rerun."
fi
launchctl bootstrap gui/$UID $PLIST
say "server installed as $LABEL, waiting for it to come up"
for i in {1..60}; do
  curl -fs http://127.0.0.1:$PORT/v1/health 2>/dev/null | grep -q '"translation"' && break
  sleep 1
done
curl -fs http://127.0.0.1:$PORT/v1/health >/dev/null 2>&1 && say "server is up: http://127.0.0.1:$PORT/v1/health" \
  || print "  server not answering yet, see $LOG"

# 6. Chrome extension: has to be loaded by hand (it is not on the Chrome Web Store).
print -l "" \
  "Last step, in Chrome:" \
  "  1. turn on Developer mode (top right of chrome://extensions)" \
  "  2. click \"Load unpacked\" and choose:  $ROOT/extension" \
  "     (the path is on your clipboard: press Cmd+Shift+G in the file picker and paste)" \
  "" \
  "The Whisper model (~1.6 GB) is downloading in the background now (about 15 minutes at 2 MB/s)." \
  "A video opened before it finishes waits for it."
print -n "$ROOT/extension" | pbcopy
open -a "Google Chrome" "chrome://extensions" 2>/dev/null || true
