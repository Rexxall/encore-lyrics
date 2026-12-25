# Changelog

## Unreleased

- The popup's timing buttons said the opposite of what they did: − now reads "lyrics too early, show them later", + "lyrics too late, show them earlier", and the readout says "0.25 s earlier" instead of a bare +0.25
- The 60-day / 300 MB cache cleanup skipped the current transcript files, so they were never removed

## 0.4.0

- New popup: the song sits on a ticket stub, and a frame from the video shows the lyrics where they will appear. Drag them up or down to move them, drag the corner to resize (or use the arrow and +/− keys). The timeline is a thin strip under it; whole concerts fold the rarely used settings so the popup stays within Chrome's 600 px
- Videos that are not music (a cartoon whose title shares a song's name) are no longer transcribed when lyrics are kept on: a lyric hit has to match the artist or the length, and transcription stops after three minutes if nothing sung matches
- Live videos fill in lyrics every 90 seconds while the song plays, instead of all at once after a long wait
- Lyrics results moved from `~/Library/Caches` to `~/Library/Application Support/encore-lyrics`: macOS empties Caches when the disk runs low, and every video already done started over (the old folder is moved over on first start)
- The Whisper model starts downloading as soon as the server is installed, not when the first video needs it; an interrupted download no longer leaves a partial file of up to 1.6 GB behind
- Not enough disk space or no network for the model download now says so at once, instead of sitting at 0.0 GB for minutes
- Faster start on every video: lyrics sources, comments, YouTube captions and the audio download now run side by side; captions come straight from the video info instead of a second round of YouTube's checks
- Encore keeps its own yt-dlp and updates it daily: when YouTube changes its player an old yt-dlp is throttled or refused (403), which made videos slow or fail
- `install.sh` tells you when the port is taken by another Encore server

## 0.3.1

- Japanese songs without readings are no longer taken for Chinese in no-server mode, so their lyrics stay on the picture instead of moving to the side panel
- Long lines: the translation now shrinks along with the original, both have a minimum size, and Japanese lines use Japanese glyphs (Hiragino)
- Translation settings translate one line right after saving and say what is wrong (wrong key, wrong address or model, nothing answering, quota, timeout)
- Whole concerts (6 songs or more) get a scrollable setlist under the timeline: number, title, start time, current song highlighted, click to jump
- The first run shows the Whisper model download as its own step, with size and minutes, instead of looking stuck
- On a Mac, shortcuts read ⌥ and ⇧ instead of Alt and Shift
- README: badges and the two ways to use Encore at the top

## 0.3.0

- No-server mode: with only the extension loaded, official music videos and studio uploads get synced lyrics from LRCLIB in about a second
- The popup explains no-server mode with a ticket and copies the install command for live videos and translation
- Changing the translation address without a new key clears the old key; translations are cached per target language
- Times over an hour show as H:MM:SS; `install.sh` finds Homebrew, checks the port, and lists what `--remove` leaves behind
