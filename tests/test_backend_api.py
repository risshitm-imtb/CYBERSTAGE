"""Stage 4.6.2: backend skeleton -- startup verification, fail-closed readiness, request guards, audit log.

Endpoints 1-3 (/health, /status, /model). Guards: exact Host allowlist (DNS rebinding), exact Origin allowlist,
credential-free CORS, JSON-only POST, body limit, uniform error bodies without tracebacks.
"""
import dataclasses
import json
import os
import shutil
import warnings

import pytest

from src.backend import __main__ as backend_main
from src.backend.app import create_app
from src.backend.settings import load_settings
from src.data import raw_manifest as rm
from src.predict import artifacts as art
from src.predict.predictor import PRECONDITION

warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient` is deprecated")
from starlette.testclient import TestClient  # noqa: E402

BASE_URL = "http://127.0.0.1:8000"
ORIGIN = "http://127.0.0.1:5173"
pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")


def settings(tmp_path, **kw):
    return dataclasses.replace(load_settings(), audit_path=str(tmp_path / "audit.jsonl"), **kw)


def client(app, **kw):
    return TestClient(app, base_url=BASE_URL, raise_server_exceptions=False, **kw)


def read(path):
    with open(path) as fh:
        return fh.read()


def audit_lines(path):
    with open(path) as fh:
        return [json.loads(l) for l in fh]


@pytest.fixture(scope="module")
def live(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("backend")
    app = create_app(settings(tmp, cors_origins=(ORIGIN,)))
    with client(app) as c:
        yield c, app, tmp / "audit.jsonl"


def err(r, status, code):
    assert r.status_code == status, r.text
    body = r.json()
    assert set(body) == {"error"} and body["error"]["code"] == code
    assert body["error"]["request_id"] == r.headers["x-request-id"]
    assert "Traceback" not in r.text and len(body["error"]["message"]) <= 500
    return body["error"]


# --- endpoints 1-3 -----------------------------------------------------------------------------------------------

def test_health_and_standard_headers(live):
    c, app, _ = live
    r = c.get("/api/v1/health")
    assert r.status_code == 200 and r.json() == {"status": "ok", "instance_id": app.state.instance_id}
    assert r.headers["x-instance-id"] == app.state.instance_id and len(r.headers["x-request-id"]) == 16
    assert r.headers["cache-control"] == "no-store" and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["content-type"] == "application/json"


def test_status_reports_nine_verified_models_and_the_manifest(live):
    c, app, _ = live
    s = c.get("/api/v1/status").json()
    assert s["ready"] is True and s["instance_id"] == app.state.instance_id and s["started_utc"].endswith("+00:00")
    assert s["models"]["ready"] is True and s["models"]["error"] is None
    assert s["models"]["model_id"] == "rf_recency_v1" and len(s["models"]["loaded"]) == 9
    assert s["models"]["load_seconds"] < 3.0
    assert s["raw_data_manifest"] == {"ok": True, "manifest_sha256": rm.load_manifest()["manifest_sha256"],
                                      "files": 25, "error": None}


def test_model_metadata_comes_from_the_verified_predictor(live):
    c, app, _ = live
    m = c.get("/api/v1/model").json()
    man = json.loads(read(os.path.join(art.MODELS_DIR, "rf_recency_v1", "manifest.json")))
    assert m["model_id"] == "rf_recency_v1" and m["status"] == "verified"
    assert m["training_commit"] == man["code"]["git_commit"]
    assert m["targets"] == ["next_action", "next_stage"] and m["classes"] == man["config"]["classes"]
    assert m["models"] == sorted(man["models"]) and len(m["models"]) == 9
    assert m["precondition"] == PRECONDITION and "not a calibrated probability" in m["vote_share_note"]
    assert m["model_card"] == "models/rf_recency_v1/MODEL_CARD.md"
    rel = m["reliability"]                                          # Stage 4.7: read-only reliability tables
    assert rel["available"] is True and sorted(rel["tables"]) == sorted(man["models"])   # final + 8 folds


def test_unknown_route_and_wrong_method_use_the_error_format(live):
    c, _, _ = live
    err(c.get("/api/v1/nope"), 404, "not_found")
    err(c.delete("/api/v1/health"), 405, "method_not_allowed")


# --- fail closed -------------------------------------------------------------------------------------------------

def _check_not_ready(app, what):
    with client(app) as c:
        assert c.get("/api/v1/health").status_code == 200
        s = c.get("/api/v1/status").json()
        assert s["ready"] is False
        err(c.get("/api/v1/model"), 503, "not_ready")
        return s


def test_any_model_failure_fails_closed(tmp_path):
    md = tmp_path / "models" / "rf_recency_v1"
    md.mkdir(parents=True)
    shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", "manifest.json"), md)     # binaries missing
    s = _check_not_ready(create_app(settings(tmp_path), models_dir=str(tmp_path / "models")), "models")
    assert s["models"]["ready"] is False and s["models"]["loaded"] == [] and s["models"]["error"]
    assert s["raw_data_manifest"]["ok"] is True


def test_tampered_raw_data_manifest_fails_closed(tmp_path):
    p = tmp_path / "raw_data_manifest.json"
    p.write_text(read(os.path.join(art.ROOT, rm.MANIFEST_PATH)).replace('"lines": 4056', '"lines": 4057'))
    s = _check_not_ready(create_app(settings(tmp_path), manifest_path=str(p)), "manifest")
    assert s["raw_data_manifest"]["ok"] is False and "manifest_sha256" in s["raw_data_manifest"]["error"]
    assert s["models"]["ready"] is True


def test_unexpected_exception_gives_generic_500_without_traceback(live):
    c, app, path = live
    real = app.state.models.status
    app.state.models.status = lambda: 1 / 0
    try:
        e = err(c.get("/api/v1/status"), 500, "internal_error")
    finally:
        app.state.models.status = real
    assert "ZeroDivision" not in e["message"]
    rec = [a for a in audit_lines(path) if a.get("request_id") == e["request_id"]]
    assert rec and rec[-1]["status"] == 500 and rec[-1]["exception"] == "ZeroDivisionError"


# --- DNS rebinding: exact Host allowlist -------------------------------------------------------------------------

@pytest.mark.parametrize("host", ["evil.example", "evil.example:8000", "127.0.0.1", "127.0.0.1:9999",
                                  "localhost.evil.example:8000", "127.0.0.1:8000.evil.example", "LOCALHOST:8000x", ""])
def test_host_not_in_the_exact_allowlist_is_rejected(live, host):
    c, _, _ = live
    err(c.get("/api/v1/health", headers={"host": host}), 400, "invalid_host")


@pytest.mark.parametrize("host", ["127.0.0.1:8000", "localhost:8000", "[::1]:8000"])
def test_loopback_hosts_with_the_configured_port_are_accepted(live, host):
    c, _, _ = live
    assert c.get("/api/v1/health", headers={"host": host}).status_code == 200


# --- exact Origin allowlist + restrictive CORS -------------------------------------------------------------------

@pytest.mark.parametrize("origin", ["http://evil.example", "null", "http://127.0.0.1:5174", "https://127.0.0.1:5173",
                                    "http://localhost:5173", "http://127.0.0.1:5173.evil.example"])
@pytest.mark.parametrize("method", ["GET", "POST", "DELETE", "OPTIONS"])
def test_foreign_origin_is_forbidden_for_every_method(live, origin, method):
    c, _, _ = live
    h = {"origin": origin, "content-type": "application/json", "access-control-request-method": "GET"}
    err(c.request(method, "/api/v1/health", headers=h), 403, "origin_forbidden")


def test_allowed_origin_gets_exact_credential_free_cors(live):
    c, _, _ = live
    r = c.get("/api/v1/health", headers={"origin": ORIGIN})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == ORIGIN
    assert "access-control-allow-credentials" not in r.headers
    p = c.options("/api/v1/health", headers={"origin": ORIGIN, "access-control-request-method": "POST",
                                             "access-control-request-headers": "content-type"})
    assert p.status_code == 200 and p.headers["access-control-allow-origin"] == ORIGIN
    assert set(p.headers["access-control-allow-methods"].replace(" ", "").split(",")) == {"GET", "POST", "DELETE"}
    assert p.headers["access-control-max-age"] == "600"
    assert c.options("/api/v1/health", headers={"origin": ORIGIN, "access-control-request-method": "PUT"}
                     ).status_code == 400
    assert c.options("/api/v1/health", headers={"origin": ORIGIN, "access-control-request-method": "POST",
                                                "access-control-request-headers": "x-api-key"}).status_code == 400


def test_no_origin_header_is_allowed_for_same_machine_tools(live):
    c, _, _ = live
    r = c.get("/api/v1/health")
    assert r.status_code == 200 and "access-control-allow-origin" not in r.headers


# --- JSON-only POST and body limit -------------------------------------------------------------------------------

@pytest.mark.parametrize("ctype", [None, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data",
                                   "application/jsonx", "application/json-patch+json"])
def test_post_must_declare_json(live, ctype):
    c, _, _ = live
    h = {} if ctype is None else {"content-type": ctype}
    err(c.post("/api/v1/health", content=b"{}", headers=h), 415, "unsupported_media_type")


@pytest.mark.parametrize("ctype", ["application/json", "application/json; charset=utf-8", "Application/JSON"])
def test_json_post_passes_the_guard(live, ctype):
    c, _, _ = live
    err(c.post("/api/v1/health", content=b"{}", headers={"content-type": ctype}), 405, "method_not_allowed")


def test_body_over_the_limit_is_rejected_by_length_or_while_streaming(live):
    c, app, _ = live
    n = app.state.settings.max_body_bytes
    h = {"content-type": "application/json"}
    err(c.post("/api/v1/health", content=b"x" * (n + 1), headers=h), 413, "body_too_large")
    chunks = (b"x" * 4096 for _ in range(n // 4096 + 2))                           # chunked, no Content-Length
    err(c.post("/api/v1/health", content=chunks, headers=h), 413, "body_too_large")
    err(c.post("/api/v1/health", content=b"x" * n, headers=h), 405, "method_not_allowed")   # exactly at the limit


# --- audit log ---------------------------------------------------------------------------------------------------

def test_audit_records_startup_requests_and_shutdown_without_bodies(tmp_path):
    app = create_app(settings(tmp_path))
    with client(app) as c:
        c.get("/api/v1/status")
        c.post("/api/v1/health", content=b'{"secret": "10.1.2.3"}', headers={"content-type": "application/json"})
    lines = audit_lines(tmp_path / "audit.jsonl")
    ev = [l["event"] for l in lines]
    assert ev[0] == "startup" and ev[-1] == "shutdown" and ev.count("request") == 2
    start = lines[0]
    assert start["instance_id"] == app.state.instance_id and start["models_ready"] is True
    assert start["manifest_sha256"] == rm.load_manifest()["manifest_sha256"] and start["models_loaded"] == 9
    req = [l for l in lines if l["event"] == "request"]
    assert req[0]["path"] == "/api/v1/status" and req[0]["status"] == 200 and req[0]["method"] == "GET"
    assert req[1]["status"] == 405 and req[1]["code"] == "method_not_allowed"
    assert all({"ts_utc", "instance_id", "request_id", "latency_ms"} <= set(r) for r in req)
    raw = (tmp_path / "audit.jsonl").read_text()
    assert "10.1.2.3" not in raw and "secret" not in raw


def test_unmatched_paths_are_not_logged_verbatim(live):
    c, _, path = live
    c.get("/api/v1/" + "A" * 5000)
    assert audit_lines(path)[-1]["path"] == "<unmatched>"


# --- entry point refuses a non-loopback bind ---------------------------------------------------------------------

def test_main_runs_uvicorn_on_loopback_with_conservative_limits(monkeypatch):
    calls = []
    monkeypatch.setattr(backend_main.uvicorn, "run", lambda app, **kw: calls.append(kw))
    backend_main.main([])
    (kw,) = calls
    assert kw["host"] == "127.0.0.1" and kw["port"] == 8000 and kw["limit_concurrency"] == 32
    assert kw["timeout_keep_alive"] == 5 and kw["proxy_headers"] is False and kw["server_header"] is False


def test_main_refuses_a_non_loopback_config(tmp_path, monkeypatch):
    p = tmp_path / "b.yaml"
    p.write_text(read(os.path.join(art.ROOT, "configs", "backend.yaml")).replace("127.0.0.1", "0.0.0.0"))
    monkeypatch.setattr(backend_main.uvicorn, "run", lambda *a, **k: pytest.fail("must not start"))
    assert backend_main.main(["--config", str(p)]) == 2
