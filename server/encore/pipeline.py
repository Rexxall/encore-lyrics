"""video id -> aligned bilingual cues, published progressively while long videos are transcribed."""
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

from . import asr, cleanup, fingerprint, furigana, identify, llm, lrclib, media, netease, qqmusic
from .align import build_cues, coarse_region, fine_align, word_stream
from . import config
from .config import SOURCES, vdir
from .text import _cc, _cc_trad, lang_of, norm

VERSION = 10


def _same_artist(a, b):
    from rapidfuzz import fuzz
    from .text import norm
    return bool(a and b) and fuzz.partial_ratio(norm(a), norm(b)) >= 80


def display_title(t):
    """'炎 - From THE FIRST TAKE' -> '炎', 'Wish you were here (live unplugged)' -> 'Wish you were here'."""
    t = re.sub(r"\s+[-–—]\s+(from|live|remaster|version|acoustic|demo).*$", "", t, flags=re.I)
    t = re.sub(r"\s*[\(\[（【][^\)\]）】]*(live|unplugged|remaster|version|acoustic|from|feat|demo)[^\)\]）】]*[\)\]）】]", "", t, flags=re.I)
    return t.strip() or t
WHISPER_LANG = {"en": "en", "ja": "ja", "zh": "zh", "ko": "ko"}


class Preempted(Exception):
    """A background job steps aside because the user opened a video; it resumes later from its cached chunks."""


class Cancelled(Exception):
    """The user skipped this video within seconds: stop working on it (cached chunks stay for a later visit)."""


should_yield = lambda: False  # set by the server: True while a video the user opened is waiting


def _checkpoint(job):
    if getattr(job, "cancelled", False):
        raise Cancelled()
    if job.prefetch and should_yield():
        raise Preempted()


class Job:
    def __init__(self, video_id, force=False, prefetch=False, auto=False):
        self.video_id = video_id
        self.force = force
        self.prefetch = prefetch
        self.auto = auto  # started by "keep lyrics on" rather than a click: skip videos that are not music
        self.state = {"video_id": video_id, "state": "queued", "stage": "排队中", "progress": 0.0,
                      "songs": [], "cues": [], "updated": time.time(), "source": None, "title": None}

    def update(self, **kw):
        self.state = {**self.state, **kw, "updated": time.time()}


def cached(video_id):
    p = vdir(video_id) / "result.json"
    if p.exists():
        d = json.loads(p.read_text())
        # results are kept for good: a newer pipeline only applies on "重新对时" (force), never by silently redoing work
        if d.get("cues") is not None:
            cleanup.touch(p.parent)
            furigana.add(d["cues"])  # older results get readings on the way out
            return d
    return None


def _translations(song):
    """-> (translation map, where it came from); cached per lyrics record and target language."""
    p = vdir("_tr") / f"{song['id']}.{config.TARGET_LANG}.json"
    if not p.exists() and config.TARGET_LANG == "zh-Hans" and (vdir("_tr") / f"{song['id']}.json").exists():
        p = vdir("_tr") / f"{song['id']}.json"  # written before the cache knew the language (always Simplified Chinese)
    if p.exists():
        d = json.loads(p.read_text())
        return (d["tr"], d["from"]) if "from" in d else (d, "模型翻译" if d else "")
    uniq_lines = list(dict.fromkeys(t for _, t in song["lines"]))
    human = song.get("tr") or {}
    if lang_of([t for _, t in song["lines"]]) == config.TARGET_LANG.split("-")[0].lower():  # already in the target language
        tr, src = {}, ""
    elif config.TARGET_LANG.startswith("zh") and sum(t in human for t in uniq_lines) >= 0.8 * len(uniq_lines):  # a Chinese lyrics site has a human translation
        tr, src = human, "网易云人工翻译" if str(song["id"]).startswith("ne") else "QQ 音乐人工翻译"
    else:
        out = llm.translate(uniq_lines, song["artist"], song["track"])
        if out is None:  # translation off or failed: show originals, try again next time
            return {}, ""
        tr, src = dict(zip(uniq_lines, out)), "模型翻译"
    p.write_text(json.dumps({"tr": tr, "from": src}, ensure_ascii=False))
    return tr, src


def _sources(fast=False):
    """Lyrics databases in use. LRCLIB by default; QQ Music / NetEase only when enabled in ENCORE_SOURCES.
    fast: skip NetEase (it waits on the browser extension), for quick yes/no checks."""
    table = (("lrclib", lrclib.find), ("qqmusic", qqmusic.find), ("netease", netease.find))
    return [f for name, f in table if name in SOURCES and not (fast and name == "netease")]


def _lookup(c):
    """Every enabled lyrics database at once: the slowest one (NetEase waits on the extension) sets the pace,
    not the sum of all of them."""
    def one(src):
        for attempt in range(2):
            try:
                return src(c["artist"], c["track"])
            except Exception as e:
                if attempt:
                    print(f"[lyrics] {getattr(src, '__module__', src)} failed for {c['artist']} - {c['track']}: {e}", flush=True)
        return []
    srcs = _sources()
    if len(srcs) < 2:
        return [r for f in srcs for r in one(f)]
    with ThreadPoolExecutor(len(srcs)) as ex:
        return [r for part in ex.map(one, srcs) for r in part]  # in table order, so the preferred source stays first


def _add_song(c, recs, pool):
    recs = [r for r in recs if all(r["id"] not in s["ids"] for s in pool)]
    if recs:
        pool.append({**recs[0], "alts": recs, "ids": {r["id"] for r in recs}, "want_artist": c["artist"], "want_track": c["track"], "from_title": c.get("from_title", False),
                     "t0": c.get("t0"), "t1": c.get("t1"), "hint": c.get("hint")})


def _key(c):
    return c["artist"].lower(), c["track"].lower()


def _fetch_song(c, pool, tried):
    if _key(c) in tried:
        return
    tried.add(_key(c))
    _add_song(c, _lookup(c), pool)


def _lookup_all(cands, found=None):
    """{_key(c): records} for every candidate, looked up in parallel; keys already in found are not asked again."""
    found = {} if found is None else found
    todo = list({_key(c): c for c in cands if _key(c) not in found}.values())
    if todo:
        with ThreadPoolExecutor(min(4, len(todo))) as ex:  # 4: polite to LRCLIB (about 90 requests a minute)
            for c, recs in zip(todo, ex.map(_lookup, todo)):
                found[_key(c)] = recs
    return found


def _fetch_songs(cands, pool, tried, found=None):
    """Look up a whole candidate list in parallel, then add the songs in list order (same result as one by one).
    Fallback candidates (artist/track swapped) are only tried when nothing else was found, as before.
    found: lookups already done, keyed by _key(c), reused instead of asking again."""
    main = [c for c in cands if not c.get("fallback")]
    found = _lookup_all([c for c in main if _key(c) not in tried], found)
    for c in main:
        if _key(c) not in tried:
            tried.add(_key(c))
            _add_song(c, found.get(_key(c), []), pool)
    for c in cands:
        if c.get("fallback") and not pool:
            _fetch_song(c, pool, tried)
    return found


def _place(pool, segments, W):
    """Align every candidate, keep the non-overlapping set that explains the most lines."""
    placed = []
    for s in pool:
        if s.get("t0") is not None:
            region = (s["t0"] - 15, (s["t1"] or s["t0"] + 900) + 15)
        else:
            r = coarse_region(segments, s["lines"], s["duration"])
            if s.get("hint") is not None:
                lo, hi = s["hint"] - 90, s["hint"] + (s["duration"] or 300) * 1.7 + 90
                r = (max(lo, r[0]), min(hi, r[1])) if r and r[0] < hi and r[1] > lo else (lo, hi)
            region = r[:2] if r else None
        if not region:
            continue
        best = None
        for alt in s.get("alts", [s]):
            al = fine_align(W, alt["lines"], *region)
            hit = [a for a in al if a[1] is not None]
            # text explained, with a small nudge towards records that cover more of what was sung. Counted in
            # characters, not lines: a record that splits every line into single words must not win by line count
            # (it makes the lyrics flash one word at a time)
            size = lambda a: len(norm(a[2])) / 10
            key = (sum(size(a) for a in hit) - 0.15 * sum(size(a) for a in al if a[1] is None)
                   + (4 if _same_artist(alt["artist"], s.get("want_artist")) else 0))  # covers share lyrics
            if best is None or key > best[0]:
                best = (key, alt, al, hit)
        _, alt, al, hit = best
        # a song the model named at this time needs less transcript evidence than a guess from the title
        # songs the model named at a time, or the one song a single-song video's title names, need less evidence
        sure = s.get("hint") is not None or (len(pool) <= 2 and s.get("from_title"))
        need = max(3, (0.1 if sure else 0.2) * len(al))
        if len(hit) < need:
            continue
        placed.append({"song": {**s, **{k: alt[k] for k in ("id", "artist", "track", "duration", "lines")},
                                "tr": alt.get("tr") or {}, "roma": alt.get("roma") or {}},
                       "aligned": al, "hit": len(hit),
                       "span": (min(a[1] for a in hit), max(a[1] for a in hit))})
    placed.sort(key=lambda p: -p["hit"])
    keep = []
    for p in placed:
        a0, a1 = p["span"]
        ok = all(min(a1, k["span"][1]) - max(a0, k["span"][0]) < 0.25 * max(1, a1 - a0) for k in keep)
        if ok:
            keep.append(p)
    keep.sort(key=lambda p: p["span"][0])
    return keep


def _human_tr(cues, zh):
    """Uploaded Chinese subtitles as the translation: for each cue, the zh line overlapping it most."""
    out = []
    for c in cues:
        best, ov = "", 0.0
        for z in zh:
            o = min(c["e"], z["e"]) - max(c["t"], z["t"])
            if o > ov:
                best, ov = z["text"], o
        out.append(best if ov >= 0.4 * (c["e"] - c["t"]) else "")
    return out


def _publish(job, keep, segments, W, translate=True):
    songs, cues = [], []
    zh = media.zh_subtitles(job.video_id) if config.TARGET_LANG.startswith("zh") else []  # uploader's Chinese captions as translation
    conv = _cc_trad if config.TARGET_LANG == "zh-Hant" else _cc  # in the script the user asked for, whatever the uploader used
    zh = [{**x, "text": conv.convert(x["text"])} for x in zh]
    for n, p in enumerate(keep):
        s = p["song"]
        sc = build_cues(p["aligned"], segments, W, loud=getattr(job, "loud", None))
        human = _human_tr(sc, zh) if zh else []
        if human and sum(bool(h) for h in human) >= 0.6 * len(sc):  # the uploader translated it: use theirs
            tr, tr_src = {}, "上传者字幕"
            sc = [{**c, "tr_human": h} for c, h in zip(sc, human)]
        else:
            tr, tr_src = _translations(s) if translate else ({}, "")
        want = s.get("want_artist")
        artist = (min(s["artist"], want, key=len) if _same_artist(s["artist"], want) else want) if want else s["artist"]
        sid = str(s["id"])
        want_t = s.get("want_track")
        title = want_t if want_t and _same_artist(want_t, s["track"]) else display_title(s["track"])
        songs.append({"artist": artist, "track": title, "lrclib_id": s["id"],
                      "lyrics_from": "QQ 音乐" if sid.startswith("qq") else "网易云" if sid.startswith("ne") else "LRCLIB",
                      "tr_from": tr_src,
                      "t0": sc[0]["t"] if sc else p["span"][0], "t1": sc[-1]["e"] if sc else p["span"][1],
                      "matched": p["hit"], "lines": len(p["aligned"]),
                      "offset": [round(min(a[1] - a[0] for a in p["aligned"] if a[1] is not None), 1),
                                 round(max(a[1] - a[0] for a in p["aligned"] if a[1] is not None), 1)]})
        roma = s.get("roma") or {}
        cues += [{**{k: v for k, v in c.items() if k != "tr_human"}, "tr": c.get("tr_human") or tr.get(c["text"], ""),
                  "song": n, **({"roma": roma[c["text"]]} if c["text"] in roma else {})} for c in sc]
    cues.sort(key=lambda c: c["t"])
    furigana.add(cues)
    job.update(songs=songs, cues=cues)


_MUSIC_TAG = re.compile(r"music|音乐|音樂|live|演唱会|演唱會|现场|現場|\bmv\b|歌|翻唱|cover|乐队|樂團|ライブ|歌ってみた|"
                        r"concert|acoustic|unplugged|official video|official audio|lyric", re.I)


def precheck_music(video_id):
    """Fast decision for auto-started videos, run before queueing: metadata + lyric lookups only (seconds)."""
    info = media.info(video_id)
    if _meta_music(info):
        return True, info
    for c in identify.candidates(info)[:4]:  # deciding "is this music" should not wait on NetEase
        for src in _sources(fast=True):
            try:
                recs = src(c["artist"], c["track"])
                if recs and is_music(info, [{**r, "want_artist": c["artist"]} for r in recs]):
                    return True, info
            except Exception:
                continue
    return False, info


GIVE_UP_SEC = 180  # auto-started, not labelled music, no lyrics matched after this much audio: stop


def _meta_music(info):
    """Category 'Music' or music-ish tags (Bilibili has no category field)."""
    return "Music" in (info.get("categories") or []) or any(_MUSIC_TAG.search(t or "") for t in (info.get("tags") or []))


def is_music(info, pool):
    """Labelled music (_meta_music), or a title that finds lyrics by the artist it names."""
    if _meta_music(info):
        return True
    # a lyric hit only counts when it is the artist the video names, or a song as long as the video: otherwise it is
    # a title clash ("The Dark Age - Animator vs. Animation 14" finds Axenstar's "The Dark Age")
    dur = float(info.get("duration") or 0)
    return any(_named_artist(s["artist"], s.get("want_artist"))
               or (dur and s.get("duration") and abs(s["duration"] - dur) <= max(20, 0.15 * dur)) for s in pool)


def _names(a):
    from .text import norm
    return {norm(x) for x in re.split(r"\s*(?:,|&|\+|/|、|\bfeat\.?|\bft\.?|\bx\b|\bwith\b)\s*", a or "", flags=re.I) if norm(x)}


def _named_artist(a, b):
    """Stricter than _same_artist: one whole name on each side must agree, not a fragment of a longer one."""
    from rapidfuzz import fuzz
    return any(fuzz.ratio(x, y) >= 85 for x in _names(a) for y in _names(b))


_LIVEISH = re.compile(r"live|现场|現場|ライブ|演唱会|concert|acoustic|unplugged|cover|翻唱|カバー|remix|session|版\b|ver\.|version|"
                      r"sped up|slowed|nightcore|reaction|karaoke", re.I)


def _studio_match(info, pool, dur):
    """An official MV / audio / '- Topic' upload whose length matches the studio track within 2 s plays the studio
    master, so the lyric file's own timing is already right: no download, no transcription."""
    if not dur or dur > 900 or info.get("chapters") or _LIVEISH.search(info.get("title") or ""):
        return None
    best = None
    for s in pool:
        for alt in s.get("alts", [s]):
            d = float(alt.get("duration") or 0)
            if d and abs(d - dur) <= 2.0 and (best is None or abs(d - dur) < best[0]):
                best = (abs(d - dur), s, alt)
    if not best and "lrclib" in SOURCES:  # only a few records are kept per song: ask for one of this length
        for s in pool[:2]:
            if (alt := lrclib.by_duration(s["artist"], s["track"], dur)):
                return s, alt
    return best and (best[1], best[2])


def _studio_publish(job, s, alt, caps):
    lines = alt["lines"]
    offset = 0.0
    if caps:  # YouTube's own transcript is free to check: catches a short black intro before the song
        W = word_stream(caps)
        al = fine_align(W, lines, -5, (job.state.get("duration") or 1e9) + 5)
        diffs = sorted(a[1] - a[0] for a in al if a[1] is not None)
        if len(diffs) >= max(4, 0.4 * len(lines)):
            offset = diffs[len(diffs) // 2]
    aligned = [(t, t + offset, x) for t, x in lines]
    song = {**s, **{k: alt[k] for k in ("id", "artist", "track", "duration", "lines")}, "tr": alt.get("tr") or {}}
    keep = [{"song": song, "aligned": aligned, "hit": len(lines),
             "span": (lines[0][0] + offset, lines[-1][0] + offset)}]
    _publish(job, keep, [], [], translate=False)
    job.update(stage="翻译中", progress=0.7, source="studio", studio_offset=round(offset, 2))
    _publish(job, keep, [], [], translate=True)


def run(job: Job):
    vid = job.video_id
    if not job.force and (c := cached(vid)):
        job.update(**c)
        return
    job.update(state="running", stage="读取视频信息", progress=0.02)
    info = media.info(vid)
    _checkpoint(job)
    dur = float(info.get("duration") or 0)
    pool, tried = [], set()
    netease.wait_default = 75.0 if job.prefetch else 10.0  # background jobs wait for the once-a-minute pickup
    netease.interrupt = lambda: getattr(job, "cancelled", False) or (job.prefetch and should_yield())
    # what does not depend on each other runs side by side: comments, YouTube captions, lyrics lookups
    ex = ThreadPoolExecutor(4)
    want_comments = dur > 480 and not identify.has_setlist(info)  # long video, no chapters/timestamps: look in the comments
    comments = ex.submit(media.comment_setlist, vid) if want_comments else None
    guess = info.get("language")
    caps_guess = ex.submit(media.captions, vid, guess)  # usually the song's language; checked once the lyrics are in
    job.update(stage="找评论里的曲目表" if want_comments else "查歌词", title=info.get("title"), duration=dur)
    # while the comments load, look up what the title and description already name
    found = _lookup_all([c for c in identify.candidates(info) if not c.get("fallback")]) if comments else {}
    extra = []
    if comments:
        try:
            extra = comments.result()
        except Exception:
            extra = []
    _fetch_songs(identify.candidates(info, extra), pool, tried, found)
    if job.auto and not is_music(info, pool):  # kept-on lyrics landed on a talk, vlog, tutorial...: leave it alone
        ex.shutdown(wait=False)
        job.update(songs=[], cues=[], skipped="not_music", title=info.get("title"), source="skip")
        return _finish(job, vid)
    langs = {lang_of([t for _, t in s["lines"]]) for s in pool}
    wl = WHISPER_LANG.get(langs.pop()) if len(langs) == 1 else None
    job.update(stage="查 YouTube 字幕", progress=0.04, title=info.get("title"), duration=dur)
    studio = _studio_match(info, pool, dur)  # official MV / audio: the lyric file's timing already fits
    # anything else needs the audio (transcription, or at least the re-upload fingerprint): start fetching it now
    audio_dl = None if studio else ex.submit(media.audio, vid)
    lang = wl or guess
    same = (lang or "").split("-")[0].lower() == (guess or "").split("-")[0].lower()
    try:
        caps = caps_guess.result() if same else media.captions(vid, lang)
    except Exception:
        caps = media.captions(vid, lang)
    ex.shutdown(wait=False)

    def wav():
        try:
            return audio_dl.result() if audio_dl else media.audio(vid)
        except Exception:
            return media.audio(vid)  # once more, in the foreground, so the real error reaches the job
    if studio:
        _studio_publish(job, *studio, caps)
        return _finish(job, vid)
    if caps and pool:
        W = word_stream(caps)
        keep = _place(pool, caps, W)
        hit = sum(p["hit"] for p in keep)
        total = sum(len(p["aligned"]) for p in keep)
        if keep and hit >= 0.6 * total:  # YouTube's transcript is good enough: no download, no ASR
            _publish(job, keep, caps, W, translate=False)
            job.update(stage="翻译中", progress=0.7, source="youtube")
            _publish(job, keep, caps, W, translate=True)
            _finish(job, vid)
            try:  # after the result is out: fingerprint it too, so re-uploads of this video are recognised
                fingerprint.save(vid, lambda: asr.load(wav()))
            except Exception:
                pass
            return
    job.update(stage="准备音频", progress=0.05, source="whisper")
    loaded = {}

    def audio():  # downloaded only if a transcript chunk or the fingerprint is missing
        if "a" not in loaded:
            _checkpoint(job)
        if "a" not in loaded:
            job.update(stage="下载音频")
            loaded["a"] = asr.load(wav())
        return loaded["a"]

    dur = dur or len(audio()) / asr.SR
    # same performance uploaded by someone else? reuse what we already aligned, shifted onto this timeline
    job.update(stage="比对已处理过的视频", progress=0.07)
    fp = fingerprint.save(vid, audio)
    # "重新对时" means really redo it, not borrow from a re-upload (which may have borrowed from this video)
    if not job.force and (m := fingerprint.find_reupload(vid, fp)):
        src, shift, ber, overlap = m
        songs, cues = fingerprint.reuse(src, shift, dur)
        if cues:
            job.update(songs=songs, cues=cues, source=f"reuse:{src}", reuse={"from": src, "shift": round(shift, 2),
                                                                           "ber": round(ber, 3)})
            return _finish(job, vid)
    segments, asked = [], set()
    loudness = {}
    # background jobs work in short pieces so they can step aside within half a minute when the user opens a video
    chunks = list(asr.chunks(dur, 90 if job.prefetch else asr.CHUNK_SEC))
    def model_stage(got, total, secs):  # e.g. "第一次使用：下载听写模型 0.4 / 1.6 GB · 2 分钟"
        size = f"{got / 1e9:.1f} / {total / 1e9:.1f} GB" if total else f"{got / 1e9:.1f} GB"
        job.update(stage=f"第一次使用：下载听写模型 {size} · {int(secs // 60)} 分钟", progress=0.07 + (0.01 * got / total if total else 0))
    if not all((vdir(vid) / f"asr3_{int(a):06d}_{int(b):06d}_{wl or 'auto'}.json").exists() for a, b in chunks):
        asr.ensure_model(model_stage)   # only when something is left to transcribe
    for k, (a, b) in enumerate(chunks):
        _checkpoint(job)
        job.update(stage=f"听写 {int(a // 60)}–{int(min(b, dur) // 60)} 分", progress=0.08 + 0.85 * k / len(chunks))
        part = asr.transcribe_chunk(vid, audio, a, b, wl)
        segments += part["segments"]
        for n, v in enumerate(part.get("rms") or []):
            loudness[int(part["start"]) + n] = v
        if loudness:
            vals = sorted(loudness.values())
            floor = vals[len(vals) // 2]  # median loudness of what we have heard so far
            job.loud = lambda t, L=loudness, f=floor: max((L.get(int(t) + d, 0) for d in (-2, -1, 0, 1, 2)), default=0) > 0.5 * f
        W = word_stream(segments)
        keep = _place(pool, segments, W)
        # stretches with singing that no known song explains -> ask the model what was sung
        covered = [(p["span"][0] - 10, p["span"][1] + 10) for p in keep]
        loose = [(s["t"], s["text"]) for s in part["segments"]
                 if not any(x <= s["t"] <= y for x, y in covered)]
        if llm.enabled() and sum(len(t) for _, t in loose) > 120 and k not in asked:
            asked.add(k)
            ctx = [(s["t"], s["text"]) for s in segments if s["t"] >= a - 120]
            for g in llm.identify(ctx, info.get("title", ""), info.get("channel", ""), info.get("description", "")):
                before = len(pool)
                _fetch_song({**g, "t0": None, "t1": None}, pool, tried)
                if len(pool) > before:
                    pool[-1]["hint"] = g["start"]
            keep = _place(pool, segments, W)
        if job.auto and not keep and min(b, dur) >= GIVE_UP_SEC and not _meta_music(info):
            # kept-on lyrics, and minutes in nothing sung matches any lyrics: a talk or cartoon whose title happens to
            # name a song. Stop here instead of transcribing the whole thing
            job.update(songs=[], cues=[], skipped="not_music", source="skip")
            return _finish(job, vid)
        _publish(job, keep, segments, W, translate=False)  # show originals at once
        job.update(stage="翻译中")
        _publish(job, keep, segments, W, translate=True)
    _finish(job, vid)


def _finish(job, vid):
    job.update(state="done", stage="完成", progress=1.0)
    result = {k: job.state[k] for k in ("video_id", "songs", "cues", "title", "source", "reuse", "studio_offset", "skipped") if k in job.state} | {
        "state": "done", "stage": "完成", "progress": 1.0, "version": VERSION}
    (vdir(vid) / "result.json").write_text(json.dumps(result, ensure_ascii=False))
    cleanup.touch(vdir(vid))
