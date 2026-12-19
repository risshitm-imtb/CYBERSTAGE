"""Stage 4.6 backend HTTP app (design §3, §6, §9, §11). Endpoints 1-8 and 12: health, status, model, scenarios,
sessions (create / list / get / delete), jobs, endpoints 10-11: predictions and timelines, and endpoint 13: the
reference-only ground-truth overlay (overlay.py; kept apart from every prediction path).

Request path: Guard (request id, exact Host allowlist, exact Origin allowlist, JSON-only POST, body limit, security
headers, audit, generic 500) -> CORSMiddleware (credential-free, exact origins) -> routes.
"""
import asyncio
import contextlib
import os
import secrets
import sys
import time
import traceback

from starlette.applications import Starlette
from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse
from starlette.routing import Route

from src.backend.audit import AuditLog, utc_now
from src.backend import overlay, service
from src.backend.integrity import scenario_files
from src.backend.models import ModelSet
from src.backend.schemas import (SCENARIO, RequestError, activity_request, alerts_request, parse_json, prediction_request,
                                 session_request, timeline_request)
from src.backend.integrity import Cancelled
from src.backend.sessions import SessionStore, StoreError, job_view, session_view, tombstone_view
from src.backend.settings import load_settings
from src.data import raw_manifest as rm
from src.data.labels import load_config
from src.predict import artifacts as art
from src.predict.predictor import InputError
from src.range import api as range_api

API = "/api/v1"
BODY_METHODS = ("POST", "PUT", "PATCH")


def error(scope, status, code, message, **details):
    """Uniform error body; the code is remembered for the audit record."""
    state = scope.setdefault("state", {})
    state["error_code"] = code
    body = {"code": code, "message": str(message)[:500], "request_id": state.get("request_id")}
    if details:
        body["details"] = details
    return JSONResponse({"error": body}, status_code=status)


class Runtime:
    """Process-wide state shared by the guard and the routes (also exposed as app.state.*)."""

    def __init__(self, settings, models_dir, manifest_path, data_root):
        self.settings, self.manifest_path, self.data_root = settings, manifest_path, data_root or rm.ROOT
        self.instance_id = secrets.token_urlsafe(6)          # 8 URL-safe characters: the session/job id prefix
        self.started_utc = None
        self.audit = None
        self.models = ModelSet(settings.model_id, load_config()["scenarios"], models_dir or art.MODELS_DIR)
        self.manifest = {"ok": False, "manifest_sha256": None, "files": 0, "error": "not loaded"}
        self.manifest_obj = None
        self.store = SessionStore(self.instance_id, settings, audit=self.event)

    def event(self, name, **fields):
        if self.audit is not None:
            self.audit.event(name, **fields)

    def load_manifest(self):
        try:
            m = rm.load_manifest(self.manifest_path)
            if m["scenarios"] != load_config()["scenarios"]:
                raise rm.ManifestError("manifest scenarios differ from configs/pipeline.yaml")
            self.manifest = {"ok": True, "manifest_sha256": m["manifest_sha256"], "files": len(m["files"]),
                             "error": None}
            self.manifest_obj = m
        except (rm.ManifestError, OSError) as e:
            self.manifest = {"ok": False, "manifest_sha256": None, "files": 0, "error": str(e)[:300]}
            self.manifest_obj = None

    @property
    def ready(self):
        return self.models.ready and self.manifest["ok"]

    def not_ready_reason(self):
        return "; ".join(f"{k}: {v}" for k, v in (("models", self.models.error),
                                                   ("raw_data_manifest", self.manifest["error"])) if v)


class _TooLarge(Exception):
    pass


class Guard:
    def __init__(self, app, rt):
        self.app, self.rt = app, rt

    def _reject(self, scope, h):
        s = self.rt.settings
        if h.get("host", "") not in s.allowed_hosts:                       # DNS rebinding: exact Host only
            return error(scope, 400, "invalid_host", "Host header is not an allowed loopback host:port")
        if "origin" in h and h["origin"] not in s.cors_origins:             # exact Origin only, every method
            return error(scope, 403, "origin_forbidden", "Origin is not in the configured allowlist")
        if scope["method"] in BODY_METHODS:
            if h.get("content-type", "").split(";")[0].strip().lower() != "application/json":
                return error(scope, 415, "unsupported_media_type", "POST bodies must be application/json")
            n = h.get("content-length")
            if n is not None and not (n.isdigit() and len(n) < 19):
                return error(scope, 400, "invalid_request", "invalid Content-Length")
            if n is not None and int(n) > s.max_body_bytes:
                return error(scope, 413, "body_too_large", f"body exceeds {s.max_body_bytes} bytes")
        return None

    async def _read_body(self, receive):
        body, limit = bytearray(), self.rt.settings.max_body_bytes
        while True:
            msg = await receive()
            if msg["type"] != "http.request":
                return msg, bytes(body)
            body += msg.get("body", b"")
            if len(body) > limit:
                raise _TooLarge
            if not msg.get("more_body"):
                return None, bytes(body)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        rt, t0 = self.rt, time.perf_counter()
        rid = secrets.token_hex(8)
        scope.setdefault("state", {})["request_id"] = rid
        out = {"status": None, "exception": None}

        async def send_with_headers(msg):
            if msg["type"] == "http.response.start":
                out["status"] = msg["status"]
                hd = MutableHeaders(scope=msg)
                hd["x-request-id"], hd["x-instance-id"] = rid, rt.instance_id
                hd["cache-control"], hd["x-content-type-options"] = "no-store", "nosniff"
            await send(msg)

        try:
            h = Headers(scope=scope)
            resp = self._reject(scope, h)
            inner_receive = receive
            if resp is None and scope["method"] in BODY_METHODS:
                try:
                    early, body = await self._read_body(receive)
                except _TooLarge:
                    resp = error(scope, 413, "body_too_large", f"body exceeds {rt.settings.max_body_bytes} bytes")
                else:
                    sent = False

                    async def inner_receive():
                        nonlocal sent
                        if not sent:
                            sent = True
                            return early or {"type": "http.request", "body": body, "more_body": False}
                        return await receive()
            if resp is not None:
                await resp(scope, receive, send_with_headers)
            else:
                await self.app(scope, inner_receive, send_with_headers)
        except Exception as e:
            out["exception"] = type(e).__name__
            traceback.print_exc(file=sys.stderr)
            if out["status"] is None:
                await error(scope, 500, "internal_error", "internal error; see the server log under this "
                                                          "request_id")(scope, receive, send_with_headers)
        finally:
            if rt.audit is not None:
                route = scope.get("route")
                rec = {"request_id": rid, "method": scope["method"], "status": out["status"],
                       "path": getattr(route, "path", "<unmatched>"),
                       "latency_ms": round((time.perf_counter() - t0) * 1000, 1)}
                code = scope["state"].get("error_code")
                if code:
                    rec["code"] = code
                if out["exception"]:
                    rec["exception"] = out["exception"]
                rt.audit.event("request", **rec)


# --- routes --------------------------------------------------------------------------------------------------------

async def health(request):
    return JSONResponse({"status": "ok", "instance_id": request.app.state.instance_id})


async def status(request):
    rt = request.app.state.runtime
    rt.store.sweep()
    return JSONResponse({"instance_id": rt.instance_id, "started_utc": rt.started_utc, "ready": rt.ready,
                         "models": request.app.state.models.status(), "raw_data_manifest": rt.manifest,
                         **rt.store.counts()})


async def model(request):
    rt = request.app.state.runtime
    if not rt.ready:
        return error(request.scope, 503, "not_ready", rt.not_ready_reason())
    return JSONResponse(request.app.state.models.metadata())


def _require_ready(request):
    rt = request.app.state.runtime
    if not rt.ready:
        raise StoreError(503, "not_ready", rt.not_ready_reason())
    return rt


async def scenarios(request):
    rt = _require_ready(request)
    out = []
    for sc in rt.manifest_obj["scenarios"]:
        files = {}
        for rel in scenario_files(sc).values():
            e = rt.manifest_obj["files"][rel]
            files[os.path.basename(rel)] = {"sha256": e["sha256"], "bytes": e["bytes"], "lines": e.get("lines"),
                                            "present": os.path.isfile(os.path.join(rt.data_root, rel))}
        out.append({"scenario": sc, "files": files})
    return JSONResponse({"raw_data_manifest_sha256": rt.manifest["manifest_sha256"], "scenarios": out})


async def create_session(request):
    rt = _require_ready(request)
    recipe = session_request(parse_json(await request.body()), rt.manifest_obj["scenarios"])
    model = service.select_model(rt.models, recipe)
    m, root = rt.manifest_obj, rt.data_root
    s = rt.store.create_session(recipe, model, lambda sess, set_state: service.ingest(m, root, sess, set_state))
    return JSONResponse(session_view(s, rt.store), status_code=202)


async def list_sessions(request):
    st = request.app.state.runtime.store
    with st.lock:
        st.sweep()
        return JSONResponse({"sessions": [session_view(s, st, full=False) for s in st.sessions.values()],
                             "tombstones": [tombstone_view(t) for t in list(st.tombstones.values())[-50:]]})


async def get_session(request):
    st = request.app.state.runtime.store
    with st.lock:
        return JSONResponse(session_view(st.get(request.path_params["sid"]), st))


async def delete_session(request):
    return JSONResponse(request.app.state.runtime.store.delete(request.path_params["sid"]))


async def get_job(request):
    st = request.app.state.runtime.store
    with st.lock:
        return JSONResponse(job_view(st.get_job(request.path_params["jid"])))


async def create_prediction(request):
    """Endpoint 10: one prediction at tau with the session's own model, in the worker slot."""
    rt = _require_ready(request)
    tau, decl = prediction_request(parse_json(await request.body()))
    with rt.store.lock:
        s = rt.store.ready_session(request.path_params["sid"])
        frame = s.alerts
    predictor = rt.models.predictors[s.model["key"]]                 # fixed at session creation; no fallback
    rid = request.scope["state"]["request_id"]
    fut = rt.store.run_in_slot(lambda: service.predict(predictor, s, frame, tau, rid, rt.event, declaration=decl,
                                                       min_history_s=rt.settings.min_history_s))
    try:
        return JSONResponse(await asyncio.wrap_future(fut))
    except InputError as e:
        raise RequestError(422, "invalid_input", str(e)) from None
    except asyncio.CancelledError:
        if fut.cancelled():                                            # dropped from the slot by shutdown
            raise StoreError(503, "not_ready", "server is shutting down") from None
        raise


async def get_activity(request):
    """Endpoint 9 (Stage 4.6 rev 2 §6.1; implemented in Stage 4.8.0): alert counts per UTC-aligned bin and detector."""
    rt = _require_ready(request)
    bin_s = activity_request(request.query_params.multi_items())
    with rt.store.lock:
        s = rt.store.ready_session(request.path_params["sid"])   # 4xx / 409 / 410 as every session route; refreshes TTL
        frame = s.alerts                                          # immutable: computed outside the lock
    return JSONResponse(service.activity(frame, bin_s, rt.settings.max_activity_bins, s.session_id))


async def get_alerts(request):
    """Expo (Live Attack): the top alert types and host roles in a window before tau; never anything after tau."""
    rt = _require_ready(request)
    tau, window_s = alerts_request(request.query_params.multi_items())
    with rt.store.lock:
        s = rt.store.ready_session(request.path_params["sid"])
        frame = s.alerts
    return JSONResponse(service.alert_types(frame, tau, window_s, s.session_id))


async def create_timeline(request):
    """Endpoint 11: predictions at 1..max_taus_per_timeline cut times as a background job (202 + job)."""
    rt = _require_ready(request)
    taus, decl = timeline_request(parse_json(await request.body()), rt.settings.max_taus_per_timeline)
    rid = request.scope["state"]["request_id"]

    def work(job, s):
        frame = s.alerts
        if frame is None:                                              # deleted before the job started
            raise Cancelled
        return service.timeline(rt.models.predictors[s.model["key"]], s, frame, taus, rid, rt.event, job,
                                declaration=decl, min_history_s=rt.settings.min_history_s)

    j = rt.store.create_timeline(request.path_params["sid"], len(taus), work)
    with rt.store.lock:
        return JSONResponse(job_view(j), status_code=202)


async def reference(request):
    """Endpoint 13: ground truth for comparison only. Off by default; when off, labels.csv is never opened."""
    rt = request.app.state.runtime
    if not rt.settings.evaluation_overlay:
        raise StoreError(503, "overlay_disabled", "the reference overlay is disabled (evaluation_overlay: false)")
    sc = request.path_params["scenario"]
    if not SCENARIO.fullmatch(sc):
        raise RequestError(400, "invalid_request", "scenario must be a scenario name")
    if not rt.manifest["ok"]:
        raise StoreError(503, "not_ready", rt.not_ready_reason())
    if sc not in rt.manifest_obj["scenarios"]:
        raise RequestError(404, "unknown_scenario", f"unknown scenario {sc!r}")
    out = overlay.reference(rt.manifest_obj, rt.data_root, sc)
    rt.event("reference_read", request_id=request.scope["state"]["request_id"], scenario=sc,
             labels_sha256=out["labels_sha256"], steps=len(out["steps"]), checkpoints=len(out["checkpoints"]))
    return JSONResponse(out)


async def _domain_error(request, exc):
    return error(request.scope, exc.status, exc.code, str(exc), **getattr(exc, "details", {}))


async def _not_found(request, exc):
    return error(request.scope, 404, "not_found", "no such endpoint")


async def _not_allowed(request, exc):
    return error(request.scope, 405, "method_not_allowed", f"{request.method} is not allowed here")


def create_app(settings=None, models_dir=None, manifest_path=None, data_root=None, range_config=None):
    rt = Runtime(settings or load_settings(), models_dir, manifest_path, data_root)
    rt.range = range_api.RangeState.load(range_config)      # Phase 12: read-only live range feed; off unless enabled
    s = rt.settings

    @contextlib.asynccontextmanager
    async def lifespan(app):
        rt.audit = AuditLog(s.audit_path, s.audit_max_bytes, s.audit_backups, rt.instance_id)
        rt.started_utc = utc_now()
        rt.load_manifest()
        rt.models.load()
        rt.audit.event("startup", started_utc=rt.started_utc, model_id=s.model_id, models_ready=rt.models.ready,
                       models_loaded=len(rt.models.predictors), models_error=rt.models.error,
                       load_seconds=rt.models.load_seconds, manifest_ok=rt.manifest["ok"],
                       manifest_sha256=rt.manifest["manifest_sha256"], manifest_error=rt.manifest["error"])
        async def sweeper():
            while True:
                await asyncio.sleep(60)
                rt.store.sweep()

        task = asyncio.create_task(sweeper())
        try:
            yield
        finally:
            task.cancel()
            counts = await asyncio.to_thread(rt.store.shutdown)       # cancels jobs, waits for the worker slot
            rt.audit.event("shutdown", **counts)
            rt.audit.close()
            rt.audit = None

    app = Starlette(
        routes=[Route(f"{API}/health", health, methods=["GET"]), Route(f"{API}/status", status, methods=["GET"]),
                Route(f"{API}/model", model, methods=["GET"]), Route(f"{API}/scenarios", scenarios, methods=["GET"]),
                Route(f"{API}/sessions", create_session, methods=["POST"]),
                Route(f"{API}/sessions", list_sessions, methods=["GET"]),
                Route(f"{API}/sessions/{{sid}}", get_session, methods=["GET"]),
                Route(f"{API}/sessions/{{sid}}", delete_session, methods=["DELETE"]),
                Route(f"{API}/sessions/{{sid}}/activity", get_activity, methods=["GET"]),
                Route(f"{API}/sessions/{{sid}}/alerts", get_alerts, methods=["GET"]),
                Route(f"{API}/sessions/{{sid}}/predictions", create_prediction, methods=["POST"]),
                Route(f"{API}/sessions/{{sid}}/timelines", create_timeline, methods=["POST"]),
                Route(f"{API}/jobs/{{jid}}", get_job, methods=["GET"]),
                Route(f"{API}/reference/{{scenario}}", reference, methods=["GET"]), *range_api.routes(API)],
        middleware=[Middleware(Guard, rt=rt),
                    Middleware(CORSMiddleware, allow_origins=list(s.cors_origins), allow_credentials=False,
                               allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"], max_age=600)],
        exception_handlers={404: _not_found, 405: _not_allowed, StoreError: _domain_error, RequestError: _domain_error,
                            overlay.OverlayError: _domain_error},
        lifespan=lifespan)
    app.state.runtime, app.state.settings, app.state.instance_id, app.state.models = rt, s, rt.instance_id, rt.models
    app.state.sessions = rt.store
    return app
