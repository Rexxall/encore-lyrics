"""Tiny HTTP service on 127.0.0.1. Only the extension (chrome-extension:// origin) or local tools may call it.

GET  /v1/health
POST /v1/jobs/<video_id>[?force=1]   start (or return the cached result)
GET  /v1/jobs/<video_id>             current state, partial cues while running
"""
import collections
import json
import re
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import asr, cleanup, config, llm, media, netease, pipeline, schedule
from .config import CACHE, HOST, PORT, SOURCES

VID = re.compile(r"^(?:[A-Za-z0-9_-]{11}|BV[0-9A-Za-z]{10}(?:_p\d{1,3})?)$")  # YouTube id, or Bilibili BV + part
jobs: dict[str, pipeline.Job] = {}
lock = threading.Condition()
urgent: "collections.deque[pipeline.Job]" = collections.deque()  # videos the user opened: always first
batch: "collections.deque[pipeline.Job]" = collections.deque()   # playlist prefetch: whenever idle
BATCH_FILE = CACHE / "batch.json"
REDO_FILE = CACHE / "batch_redo.json"  # videos queued for a forced redo, kept across restarts until redone


def _redo_ids():
    try:
        return set(json.loads(REDO_FILE.read_text()))
    except Exception:
        return set()


def _set_redo(ids):
    REDO_FILE.parent.mkdir(parents=True, exist_ok=True)
    REDO_FILE.write_text(json.dumps(sorted(ids)))


def _queued():
    return list(urgent) + list(batch)


def _enqueue(job, prefetch=False, front=False):
    job.prefetch = prefetch
    q = batch if prefetch else urgent
    q.appendleft(job) if front else q.append(job)
    lock.notify()


current: list = [None]  # the job the worker is on right now


pipeline.should_yield = lambda: bool(urgent)  # background jobs give way between chunks


def _batch_ids():
    try:
        return json.loads(BATCH_FILE.read_text())
    except Exception:
        return []


def _release_model():
    """Give the Whisper weights back to the system when nothing is about to use them (16 GB Macs feel it)."""
    try:
        import mlx.core as mx
        from mlx_whisper.transcribe import ModelHolder
        ModelHolder.model, ModelHolder.model_path = None, None
        import gc
        gc.collect()
        mx.clear_cache() if hasattr(mx, "clear_cache") else mx.metal.clear_cache()
    except Exception:
        pass


def worker():
    while True:
        with lock:
            while True:
                if urgent:
                    job = urgent.popleft()
                    break
                # the next song of the playlist the user is listening to: prepare it now, whatever the batch schedule says
                soon = next((j for j in batch if getattr(j, "soon", False)), None)
                if soon:
                    batch.remove(soon)
                    job = soon
                    break
                ok = bool(batch) and schedule.allowed()[0]
                if ok:
                    job = batch.popleft()
                    break
                lock.wait(timeout=60)  # re-check the schedule (night / idle / memory) every minute
            job.update(state="running")
            current[0] = job
        try:
            pipeline.run(job)
            if job.force and job.state.get("state") == "done":
                with lock:
                    _set_redo(_redo_ids() - {job.video_id})
        except pipeline.Cancelled:
            with lock:
                if jobs.get(job.video_id) is job:
                    jobs.pop(job.video_id)  # forgotten: a later visit starts afresh (from cached chunks)
        except pipeline.Preempted:
            job.keep_audio = True  # it resumes soon: keep the download
            with lock:
                job.update(state="queued", stage="让给你正在看的视频")
                batch.appendleft(job)  # first in line once the user's video is done
        except Exception as e:  # keep serving other videos
            traceback.print_exc()
            job.update(state="error", stage="出错", message=str(e)[:300])
        finally:
            current[0] = None
            try:
                if not getattr(job, "keep_audio", False):
                    media.drop_audio(job.video_id)
                job.keep_audio = False
                with lock:
                    busy = {j.video_id for j in _queued()}
                print("cleanup", cleanup.sweep(busy), flush=True)
                with lock:
                    nothing_next = not urgent and not (batch and schedule.allowed()[0])
                if nothing_next:
                    _release_model()
            except Exception:
                traceback.print_exc()


def leave(vid, keep):
    """The user moved on from a video whose lyrics were still being made.
    keep=False (left within seconds: didn't want it) -> drop the job; keep=True -> finish it in the background."""
    with lock:
        job = jobs.get(vid)
        if not job or job.state["state"] not in ("queued", "running"):
            return {"video_id": vid, "action": "none"}
        if job in urgent:
            urgent.remove(job)
            if keep:
                job.prefetch = True
                batch.append(job)
                return {"video_id": vid, "action": "background"}
            jobs.pop(vid)
            return {"video_id": vid, "action": "dropped"}
        if job in batch:
            if getattr(job, "soon", False) and not keep:  # a next-up song the user skipped past: forget it
                batch.remove(job)
                jobs.pop(vid)
                return {"video_id": vid, "action": "dropped"}
            return {"video_id": vid, "action": "none"}  # it was a playlist prefetch anyway
        if keep:
            job.prefetch = True       # running: steps aside at its next checkpoint if something else waits
            return {"video_id": vid, "action": "background"}
        job.cancelled = True          # running: stops at its next checkpoint
        return {"video_id": vid, "action": "cancelling"}


def _watching(job):
    """The page showing this video asked about it just now: it goes first, and urgent jobs nobody has asked about
    for a while (a closed tab, a page the user left without a goodbye) step back into the background lane."""
    now = time.time()
    job.watched = now
    for j in list(urgent):
        if j is not job and now - getattr(j, "watched", 0) > 20:
            urgent.remove(j)
            j.prefetch = True
            batch.append(j)
    cur = current[0]
    if cur is not None and cur is not job and not cur.prefetch and now - getattr(cur, "watched", 0) > 20:
        cur.prefetch = True  # steps aside at its next checkpoint
    if job in batch:            # waiting in the background lane: jump to the very front
        batch.remove(job)
        job.prefetch = False
        urgent.appendleft(job)
        lock.notify()
    elif job in urgent:         # already urgent: make it the first one
        if urgent[0] is not job:
            urgent.remove(job)
            urgent.appendleft(job)
    elif job is cur:            # running: never preempt the video being watched
        job.prefetch = False
    # otherwise its music check is still running; it is queued at the front when that finishes
    job.soon = False


def _precheck_then_queue(job):
    """Auto-started video: decide music / not-music right away instead of after the queue."""
    try:
        music, info = pipeline.precheck_music(job.video_id)
    except Exception:
        music, info = True, {}  # unsure: let the full pipeline decide
    if not music:
        job.update(state="running", title=info.get("title"))
        job.update(songs=[], cues=[], skipped="not_music", source="skip")
        pipeline._finish(job, job.video_id)
        return
    with lock:
        soon = getattr(job, "soon", False)
        job.update(stage="排队中")
        _enqueue(job, prefetch=soon, front=True)


def add_batch(ids, force=False):
    """Queue videos for background processing; remembered across restarts until done.
    force: redo them even if a result exists (e.g. after an aligner improvement)."""
    known = _batch_ids()
    known += [v for v in ids if VID.match(v) and v not in known]
    BATCH_FILE.parent.mkdir(parents=True, exist_ok=True)
    BATCH_FILE.write_text(json.dumps(known))
    redo = _redo_ids()  # survives restarts until each one is redone
    if force:
        redo |= {v for v in ids if VID.match(v)}
        _set_redo(redo)
    n = 0
    with lock:
        for v in known + [r for r in redo if r not in known]:
            j = jobs.get(v)
            again = v in redo
            if (j and j.state["state"] in ("queued", "running")) or (pipeline.cached(v) and not again):
                continue
            jobs[v] = pipeline.Job(v, force=again)
            jobs[v].prior = pipeline.cached(v) if again else None
            _enqueue(jobs[v], prefetch=True)
            n += 1
    return n


def batch_status():
    ids = _batch_ids()
    rows = []
    for v in ids:
        j = jobs.get(v)
        st = j.state if j else (pipeline.cached(v) or {"state": "none"})
        rows.append({"id": v, "state": st.get("state"), "title": st.get("title"),
                     "songs": len(st.get("songs") or []), "message": st.get("message", "")})
    count = lambda k: sum(r["state"] == k for r in rows)
    ok, why = schedule.allowed()
    return {"total": len(rows), "done": count("done"), "running": count("running"),
            "queued": count("queued"), "error": count("error"), "mode": schedule.get(), "active": ok, "why": why,
            "items": rows}


def llm_label():
    """Short name of what translates, for the popup's row: "Gemini", "Ollama · qwen2.5:7b", "gpt-4o-mini"."""
    b = config.LLM_BACKEND
    if b == "openai":
        local = config.OPENAI_BASE_URL.startswith(config.OLLAMA_URL)
        return ("Ollama · " if local else "") + (config.OPENAI_MODEL or "OpenAI")
    return {"gemini": "Gemini", "agy": "agy"}.get(b, "")


def settings():
    """What the popup shows. Keys never leave the server: only whether one is set and its last four characters."""
    tail = lambda k: k and "…" + k[-4:]
    return {"choice": config.LLM_CHOICE, "backend": config.LLM_BACKEND, "target": config.TARGET_LANG,
            "gemini_key": tail(config.GEMINI_API_KEY), "gemini_model": config.GEMINI_MODEL,
            "openai_base": "" if config.OLLAMA_AUTO else config.OPENAI_BASE_URL,
            "openai_key": tail(config.OPENAI_API_KEY), "openai_model": "" if config.OLLAMA_AUTO else config.OPENAI_MODEL,
            "ollama": config.ollama_models(), "ollama_auto": config.OLLAMA_AUTO and config.OPENAI_MODEL}


class H(BaseHTTPRequestHandler):
    server_version = "encore/0.1"

    def _ok_origin(self):
        o = self.headers.get("Origin")
        # the Host check keeps out pages that rebind their own domain name to 127.0.0.1
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        return (o is None or o.startswith("chrome-extension://")) and host in ("127.0.0.1", "localhost", "")

    def _send(self, code, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _route(self, method):
        if not self._ok_origin():
            return self._send(403, {"error": "origin"})
        u = urlparse(self.path)
        if u.path == "/v1/health":
            with lock:
                cur = current[0]
                return self._send(200, {"ok": True, "translation": config.LLM_BACKEND, "model": llm_label(), "sources": sorted(SOURCES),
                                        "queue": len(urgent), "background": len(batch),
                                        "background_active": schedule.allowed()[0],
                                        "running": cur and {"id": cur.video_id, "prefetch": cur.prefetch,
                                                            "soon": getattr(cur, "soon", False)}})
        if u.path == "/v1/settings":  # translation settings, read and written by the popup
            if method == "POST":
                try:
                    body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
                    config.save({k: v for k, v in body.items() if k in config.EDITABLE and isinstance(v, str)})
                except Exception as e:
                    return self._send(400, {"error": str(e)[:200]})
                if body.get("test") and config.LLM_BACKEND != "off":  # try one line right away, so a typo shows now
                    return self._send(200, {**settings(), "test": llm.probe()})
            else:
                config.load_llm()  # notices an Ollama started since the last look
            return self._send(200, settings())
        if u.path == "/v1/netease/pending":  # orders for the extension to fetch from music.163.com
            return self._send(200, {"orders": netease.pending()})
        nm = re.match(r"^/v1/netease/([0-9a-f]{16})$", u.path)
        if nm and method == "POST":
            try:
                netease.fulfil(nm.group(1), json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0))))
            except Exception:
                return self._send(400, {"error": "bad json"})
            return self._send(200, {"ok": True})
        if u.path == "/v1/batch/mode":
            if method == "POST":
                try:
                    schedule.set_mode(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))["mode"])
                except Exception:
                    return self._send(400, {"error": "mode must be one of " + ", ".join(schedule.MODES)})
                with lock:
                    lock.notify()
            ok, why = schedule.allowed()
            return self._send(200, {"mode": schedule.get(), "active": ok, "why": why})
        if u.path == "/v1/batch":
            if method == "POST":
                try:
                    body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                except Exception:
                    return self._send(400, {"error": "bad json"})
                added = add_batch([str(x) for x in body.get("ids", [])][:500], force=bool(body.get("force")))
                return self._send(200, {"added": added, **batch_status()})
            return self._send(200, batch_status())
        lv = re.match(r"^/v1/jobs/([^/]+)/leave$", u.path)
        if lv and method == "POST" and VID.match(lv.group(1)):
            return self._send(200, leave(lv.group(1), keep=parse_qs(u.query).get("keep") == ["1"]))
        m = re.match(r"^/v1/jobs/([^/]+)$", u.path)
        if not m or not VID.match(m.group(1)):
            return self._send(404, {"error": "not found"})
        vid = m.group(1)
        force = parse_qs(u.query).get("force") == ["1"]
        auto = parse_qs(u.query).get("auto") == ["1"]
        soon = parse_qs(u.query).get("soon") == ["1"]  # next-up prepare: background lane, front, preemptible
        watch = parse_qs(u.query).get("watch") == ["1"]  # asked by the page that is showing this video
        with lock:
            job = jobs.get(vid)
            if method == "POST":
                if job and job.state["state"] in ("queued", "running") and soon:
                    # already queued, but maybe as a plain playlist prefetch that waits for night / idle:
                    # it is the next song now, so it goes first and ignores the schedule
                    if job in batch and not getattr(job, "soon", False):
                        batch.remove(job)
                        job.soon = True
                        batch.appendleft(job)
                        lock.notify()
                elif job and job.state["state"] in ("queued", "running"):
                    job.soon = False
                    if job in batch:  # the user opened a video that was waiting in the prefetch queue: jump ahead
                        batch.remove(job)
                        job.prefetch = False
                        urgent.appendleft(job)
                        lock.notify()
                    elif job.state["state"] == "running" and job.prefetch:
                        job.prefetch = False  # it is the user's video now: never preempt it
                elif (c := (None if force else pipeline.cached(vid))) and not (c.get("skipped") and not auto):
                    job = jobs[vid] = pipeline.Job(vid)
                    job.update(**c)
                else:  # a click on a previously skipped video means "do it anyway"
                    job = jobs[vid] = pipeline.Job(vid, force=force or bool(c and c.get("skipped")), auto=auto)
                    job.soon = soon
                    if auto and not c:
                        job.update(stage="看看是不是音乐…")
                        threading.Thread(target=_precheck_then_queue, args=(job,), daemon=True).start()
                    else:
                        _enqueue(job, prefetch=soon, front=True)
            elif not job:
                c = pipeline.cached(vid)
                return self._send(200, c if c else {"video_id": vid, "state": "none"})
            if watch and not soon and job.state["state"] in ("queued", "running"):
                _watching(job)
            q = _queued()
            pos = q.index(job) + 1 if job in q else 0
        s = dict(job.state)
        prior = getattr(job, "prior", None)
        if prior and s["state"] in ("queued", "running"):  # redo pending: keep showing the old lyrics until it lands
            s["cues"], s["songs"] = prior.get("cues", []), prior.get("songs", [])
        s["position"] = pos
        if s["state"] == "queued" and pos > 1 and not getattr(job, "soon", False) and s.get("stage") in (None, "排队中", "看看是不是音乐…"):
            s["stage"] = f"排队中 · 前面还有 {pos - 1} 个"
        return self._send(200, s)

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def log_message(self, *a):
        pass


def main():
    print("cleanup", cleanup.sweep(), flush=True)
    threading.Thread(target=worker, daemon=True).start()
    if (n := add_batch([])):
        print(f"resuming {n} prefetch jobs", flush=True)
    srv = ThreadingHTTPServer((HOST, PORT), H)
    print(f"encore listening on http://{HOST}:{PORT}  translation={config.LLM_BACKEND}  sources={','.join(sorted(SOURCES))}",
          flush=True)
    media.keep_ytdlp_fresh()  # an outdated yt-dlp gets throttled or refused by YouTube
    asr.prefetch_model()  # the first video should not wait 10+ minutes for the 1.6 GB of weights
    srv.serve_forever()


if __name__ == "__main__":
    main()
