"""Stage 4.6 backend HTTP app (design §3, §6, §9, §11). Phase 4.6.2: /health, /status, /model.

Request path: Guard (request id, exact Host allowlist, exact Origin allowlist, JSON-only POST, body limit, security
headers, audit, generic 500) -> CORSMiddleware (credential-free, exact origins) -> routes.
"""
import contextlib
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
from src.backend.models import ModelSet
from src.backend.settings import load_settings
from src.data import raw_manifest as rm
from src.data.labels import load_config
from src.predict import artifacts as art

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

    def __init__(self, settings, models_dir, manifest_path):
        self.settings, self.manifest_path = settings, manifest_path
        self.instance_id = secrets.token_urlsafe(6)
        self.started_utc = None
        self.audit = None
        self.models = ModelSet(settings.model_id, load_config()["scenarios"], models_dir or art.MODELS_DIR)
        self.manifest = {"ok": False, "manifest_sha256": None, "files": 0, "error": "not loaded"}

    def load_manifest(self):
        try:
            m = rm.load_manifest(self.manifest_path)
            if m["scenarios"] != load_config()["scenarios"]:
                raise rm.ManifestError("manifest scenarios differ from configs/pipeline.yaml")
            self.manifest = {"ok": True, "manifest_sha256": m["manifest_sha256"], "files": len(m["files"]),
                             "error": None}
        except (rm.ManifestError, OSError) as e:
            self.manifest = {"ok": False, "manifest_sha256": None, "files": 0, "error": str(e)[:300]}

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
    return JSONResponse({"instance_id": rt.instance_id, "started_utc": rt.started_utc, "ready": rt.ready,
                         "models": request.app.state.models.status(), "raw_data_manifest": rt.manifest})


async def model(request):
    rt = request.app.state.runtime
    if not rt.ready:
        return error(request.scope, 503, "not_ready", rt.not_ready_reason())
    return JSONResponse(request.app.state.models.metadata())


async def _not_found(request, exc):
    return error(request.scope, 404, "not_found", "no such endpoint")


async def _not_allowed(request, exc):
    return error(request.scope, 405, "method_not_allowed", f"{request.method} is not allowed here")


def create_app(settings=None, models_dir=None, manifest_path=None):
    rt = Runtime(settings or load_settings(), models_dir, manifest_path)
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
        try:
            yield
        finally:
            rt.audit.event("shutdown")
            rt.audit.close()
            rt.audit = None

    app = Starlette(
        routes=[Route(f"{API}/health", health, methods=["GET"]), Route(f"{API}/status", status, methods=["GET"]),
                Route(f"{API}/model", model, methods=["GET"])],
        middleware=[Middleware(Guard, rt=rt),
                    Middleware(CORSMiddleware, allow_origins=list(s.cors_origins), allow_credentials=False,
                               allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"], max_age=600)],
        exception_handlers={404: _not_found, 405: _not_allowed},
        lifespan=lifespan)
    app.state.runtime, app.state.settings, app.state.instance_id, app.state.models = rt, s, rt.instance_id, rt.models
    return app
