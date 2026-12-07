"""Investigation sessions and jobs (design §4): in-memory, instance-scoped ids, one worker slot, idle TTL,
tombstones answering 410 with the reload recipe, explicit failed/cancelled job semantics, graceful shutdown.
Jobs: "ingestion" (one per session) and "timeline" (predictions at many cut times on a ready session). Single
predictions also run in the worker slot (run_in_slot), so model work never runs concurrently (RF n_jobs = -1).

Session states: queued -> loading -> verifying -> ready | failed; ended sessions become tombstones
(expired | closed | cancelled). Job states: queued -> running -> done | failed | cancelled.
"""
import re
import secrets
import sys
import threading
import time
import traceback
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone

from src.backend.integrity import Cancelled

ID = re.compile(r"([A-Za-z0-9_-]{8})\.[A-Za-z0-9_-]{22}")
RELOAD = "POST /api/v1/sessions with details.recipe as the body"
ACTIVE = ("queued", "loading", "verifying")


def iso(t):
    return None if t is None else datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds")


class StoreError(Exception):
    def __init__(self, status, code, message, **details):
        super().__init__(message)
        self.status, self.code, self.details = status, code, details


class JobError(Exception):
    def __init__(self, code, message, retryable=False, **details):
        super().__init__(message)
        self.code, self.retryable, self.details = code, retryable, details


@dataclass
class Job:
    job_id: str
    kind: str
    session_id: str
    created: float
    cancel: threading.Event
    state: str = "queued"
    finished: float | None = None
    progress: dict | None = None
    result: dict | None = None
    error: dict | None = None


@dataclass
class Session:
    session_id: str
    recipe: dict
    model: dict
    created: float
    last_used: float
    cancel: threading.Event = field(default_factory=threading.Event)
    state: str = "queued"
    job_id: str | None = None
    alerts: object = None                 # immutable 4-column frame once ready
    report: dict | None = None
    integrity: dict | None = None
    data: dict | None = None
    seconds: float | None = None
    error: dict | None = None
    active_jobs: int = 0


class SessionStore:
    def __init__(self, instance_id, settings, audit=None, clock=time.time):
        self.instance_id, self.s, self.clock = instance_id, settings, clock
        self.audit = audit or (lambda *a, **k: None)
        self.lock = threading.RLock()
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="backend-worker")   # the worker slot
        self.sessions, self.jobs = {}, {}
        self.tombstones, self.job_tombstones = OrderedDict(), OrderedDict()
        self.closing, self.busy = False, False

    # --- ids and lookups ------------------------------------------------------------------------------------------
    def _new_id(self):
        return f"{self.instance_id}.{secrets.token_urlsafe(16)}"

    def _parse(self, x, what):
        m = ID.fullmatch(x) if isinstance(x, str) else None
        if not m:
            raise StoreError(400, "invalid_request", f"malformed {what} id")
        if m.group(1) != self.instance_id:
            raise StoreError(410, f"{what}_lost_on_restart",
                             f"this {what} belonged to an earlier server instance; the backend was restarted",
                             instance_id=m.group(1), current_instance_id=self.instance_id, reload=RELOAD)

    def get(self, sid, touch=True):
        self._parse(sid, "session")
        with self.lock:
            self.sweep()
            s = self.sessions.get(sid)
            if s is not None:
                if touch:
                    s.last_used = self.clock()
                return s
            t = self.tombstones.get(sid)
            if t is not None:
                code = "session_expired" if t["state"] == "expired" else "session_closed"
                raise StoreError(410, code, f"session {t['state']} at {t['ended_utc']}", **tombstone_view(t),
                                 reload=RELOAD)
        raise StoreError(404, "session_not_found", "no such session")

    def get_job(self, jid):
        self._parse(jid, "job")
        with self.lock:
            self.sweep()
            j = self.jobs.get(jid)
            if j is not None:
                return j
            t = self.job_tombstones.get(jid)
            if t is not None:
                raise StoreError(410, "job_expired", f"job result expired at {t['ended_utc']}", **tombstone_view(t))
        raise StoreError(404, "job_not_found", "no such job")

    # --- creation, deletion, expiry --------------------------------------------------------------------------------
    def create_session(self, recipe, model, work):
        """work(session, set_state) -> payload dict; runs in the worker slot."""
        with self.lock:
            self.sweep()
            if self.closing:
                raise StoreError(503, "not_ready", "server is shutting down")
            if len(self.sessions) >= self.s.max_sessions:
                raise StoreError(429, "session_limit", f"at most {self.s.max_sessions} live sessions; delete one first")
            self._check_queue()
            now = self.clock()
            s = Session(self._new_id(), recipe, model, now, now)
            j = Job(self._new_id(), "ingestion", s.session_id, now, s.cancel)
            s.job_id = j.job_id
            self.sessions[s.session_id], self.jobs[j.job_id] = s, j
            self._audit_session(s)
            self.audit("job_state", job_id=j.job_id, kind=j.kind, session_id=s.session_id, state="queued")
        self.executor.submit(self._run_ingestion, s, j, work)
        return s

    def ready_session(self, sid):
        """A ready session (touched), or 409 while it is still being ingested / after its ingestion failed."""
        s = self.get(sid)
        if s.state in ACTIVE:
            raise StoreError(409, "session_not_ready", f"session is {s.state}; poll GET /api/v1/jobs/{s.job_id}",
                             state=s.state, job_id=s.job_id)
        if s.state == "failed":
            raise StoreError(409, "session_failed", "session ingestion failed; create a new session from its recipe",
                             error=s.error)
        return s

    def run_in_slot(self, fn):
        """Submit fn to the worker slot; returns a concurrent.futures.Future."""
        with self.lock:
            if self.closing:
                raise StoreError(503, "not_ready", "server is shutting down")

            def slot():
                with self.lock:
                    self.busy = True
                try:
                    return fn()
                finally:
                    with self.lock:
                        self.busy = False

            return self.executor.submit(slot)

    def create_timeline(self, sid, total, work):
        """work(job, session) -> list of prediction envelopes; runs in the worker slot. The session cannot expire
        meanwhile; deleting it (or shutdown) stops the job at its next cut time."""
        with self.lock:
            self.sweep()
            if self.closing:
                raise StoreError(503, "not_ready", "server is shutting down")
            s = self.ready_session(sid)
            self._check_queue()
            j = Job(self._new_id(), "timeline", s.session_id, self.clock(), threading.Event(),
                    progress={"done": 0, "total": total})
            self.jobs[j.job_id] = j
            s.active_jobs += 1
            self.audit("job_state", job_id=j.job_id, kind=j.kind, session_id=s.session_id, state="queued",
                       total=total)
        self.executor.submit(self._run_timeline, s, j, work)
        return j

    def _run_timeline(self, s, j, work):
        try:
            with self.lock:
                if j.cancel.is_set() or self.sessions.get(s.session_id) is not s:
                    return self._finish(j, "cancelled", error=self._cancel_error())
                j.state, self.busy = "running", True
                self.audit("job_state", job_id=j.job_id, kind=j.kind, session_id=j.session_id, state="running")
            try:
                predictions = work(j, s)
            except Cancelled:
                with self.lock:
                    self._finish(j, "cancelled", error=self._cancel_error())
            except JobError as e:
                with self.lock:
                    self._finish(j, "failed", error={"code": e.code, "message": str(e)[:500],
                                                     "retryable": e.retryable, **e.details})
            except Exception:
                traceback.print_exc(file=sys.stderr)
                with self.lock:
                    self._finish(j, "failed", error={"code": "internal_error",
                                                     "message": "internal error during the timeline", "retryable": True})
            else:
                with self.lock:
                    self._finish(j, "done", result={"predictions": predictions})
        finally:
            with self.lock:
                self.busy = False
                s.active_jobs -= 1
                s.last_used = self.clock()                 # the idle TTL restarts when the job ends

    def _check_queue(self):
        if sum(j.state == "queued" for j in self.jobs.values()) >= self.s.max_queued_jobs:
            raise StoreError(429, "job_queue_full", f"at most {self.s.max_queued_jobs} queued jobs")

    def delete(self, sid):
        with self.lock:
            s = self.get(sid, touch=False)
            state = "cancelled" if s.state in ACTIVE else "closed"
            s.cancel.set()
            for j in self.jobs.values():                   # stop this session's timelines at their next cut time
                if j.session_id == sid and j.kind == "timeline" and j.state in ("queued", "running"):
                    j.cancel.set()
            self._tombstone(s, state, "deleted by client")
            return {"session_id": sid, "state": state}

    def _tombstone(self, s, state, reason):
        self.sessions.pop(s.session_id, None)
        s.alerts = None
        now = self.clock()
        self.tombstones[s.session_id] = {"session_id": s.session_id, "state": state, "ended_utc": iso(now),
                                         "ended_epoch": now, "reason": reason, "recipe": s.recipe}
        while len(self.tombstones) > self.s.max_tombstones:
            self.tombstones.popitem(last=False)
        self.audit("session_state", session_id=s.session_id, scenario=s.recipe["scenario"], state=state,
                   reason=reason)

    def sweep(self):
        with self.lock:
            now = self.clock()
            for s in list(self.sessions.values()):
                if s.state in ("ready", "failed") and s.active_jobs == 0 and now - s.last_used > self.s.idle_ttl_s:
                    self._tombstone(s, "expired", f"idle for more than {self.s.idle_ttl_s} s")
            for jid, j in list(self.jobs.items()):
                if j.finished is not None and now - j.finished > self.s.job_result_ttl_s:
                    del self.jobs[jid]
                    self.job_tombstones[jid] = {"job_id": jid, "state": j.state, "ended_utc": iso(j.finished),
                                                "ended_epoch": j.finished}
            for d in (self.tombstones, self.job_tombstones):
                for k in [k for k, t in d.items() if now - t["ended_epoch"] > self.s.tombstone_ttl_s]:
                    del d[k]
                while len(d) > self.s.max_tombstones:
                    d.popitem(last=False)

    # --- the worker slot -------------------------------------------------------------------------------------------
    def _set_state(self, s, state):
        with self.lock:
            if self.sessions.get(s.session_id) is s:
                s.state = state
                self._audit_session(s)

    def _finish(self, j, state, result=None, error=None):
        j.state, j.finished, j.result, j.error = state, self.clock(), result, error
        self.audit("job_state", job_id=j.job_id, kind=j.kind, session_id=j.session_id, state=state,
                   code=(error or {}).get("code"))

    def _run_ingestion(self, s, j, work):
        with self.lock:
            if j.cancel.is_set() or self.sessions.get(s.session_id) is not s:
                return self._finish(j, "cancelled", error=self._cancel_error())
            j.state, self.busy = "running", True
            self.audit("job_state", job_id=j.job_id, kind=j.kind, session_id=j.session_id, state="running")
        self._set_state(s, "loading")
        try:
            payload = work(s, lambda st: self._set_state(s, st))
        except Cancelled:
            with self.lock:
                self._finish(j, "cancelled", error=self._cancel_error())
                if self.sessions.get(s.session_id) is s:
                    self._tombstone(s, "cancelled", j.error["code"])
        except Exception as e:
            if isinstance(e, JobError):
                err = {"code": e.code, "message": str(e)[:500], "retryable": e.retryable, **e.details}
            else:
                traceback.print_exc(file=sys.stderr)
                err = {"code": "internal_error", "message": "internal error during ingestion", "retryable": True,
                       "exception": type(e).__name__}
            with self.lock:
                if self.sessions.get(s.session_id) is s:
                    s.alerts, s.error = None, {k: v for k, v in err.items() if k != "exception"}
                    s.last_used = self.clock()
                    s.state = "failed"
                    self._audit_session(s)
                self._finish(j, "failed", error={k: v for k, v in err.items() if k != "exception"})
        else:
            with self.lock:
                if self.sessions.get(s.session_id) is s and not s.cancel.is_set():
                    for k in ("alerts", "report", "integrity", "data", "seconds"):
                        setattr(s, k, payload[k])
                    s.recipe = {**s.recipe, "expect": payload["expect"]}
                    s.last_used = self.clock()
                    s.state = "ready"
                    self._audit_session(s, integrity=s.integrity)
                    self._finish(j, "done", result={"session": session_view(s, self)})
                else:
                    self._finish(j, "cancelled", error=self._cancel_error())
        finally:
            with self.lock:
                self.busy = False

    def _cancel_error(self):
        if self.closing:
            return {"code": "cancelled_by_shutdown", "message": "server shut down", "retryable": True}
        return {"code": "session_closed", "message": "session deleted before the job finished", "retryable": True}

    def _audit_session(self, s, **extra):
        self.audit("session_state", session_id=s.session_id, scenario=s.recipe["scenario"], state=s.state,
                   model_key=s.model["key"], code=(s.error or {}).get("code"), **extra)

    def shutdown(self):
        with self.lock:
            self.closing = True
            for s in list(self.sessions.values()):
                if s.state in ACTIVE:
                    s.cancel.set()
            for j in self.jobs.values():
                if j.state == "running":
                    j.cancel.set()
                if j.state == "queued":
                    j.cancel.set()
                    self._finish(j, "cancelled", error=self._cancel_error())
                    s = self.sessions.get(j.session_id)
                    if s is not None and s.state in ACTIVE:
                        self._tombstone(s, "cancelled", "cancelled_by_shutdown")
        self.executor.shutdown(wait=True, cancel_futures=True)
        with self.lock:
            return self.counts()

    def counts(self):
        with self.lock:
            st = {}
            for s in self.sessions.values():
                st[s.state] = st.get(s.state, 0) + 1
            jb = {}
            for j in self.jobs.values():
                jb[j.state] = jb.get(j.state, 0) + 1
            return {"sessions": st, "jobs": jb, "tombstones": len(self.tombstones), "worker_busy": self.busy}


# --- views -----------------------------------------------------------------------------------------------------------

def session_view(s, store, full=True):
    ended = s.state in ("ready", "failed")
    v = {"session_id": s.session_id, "instance_id": store.instance_id, "state": s.state,
         "created_utc": iso(s.created), "last_used_utc": iso(s.last_used),
         "expires_utc": iso(s.last_used + store.s.idle_ttl_s) if ended and not s.active_jobs else None,
         "recipe": s.recipe, "model": s.model, "job_id": s.job_id, "integrity": s.integrity, "data": s.data,
         "error": s.error}
    if full:
        v["ingestion"] = None if s.report is None else {"job_id": s.job_id, "seconds": s.seconds, "report": s.report}
    return v


def job_view(j):
    return {"job_id": j.job_id, "kind": j.kind, "session_id": j.session_id, "state": j.state, "progress": j.progress,
            "created_utc": iso(j.created), "finished_utc": iso(j.finished), "result": j.result, "error": j.error}


def tombstone_view(t):
    return {k: v for k, v in t.items() if k != "ended_epoch"}
