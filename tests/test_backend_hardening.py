"""Stage 4.6.6 hardening: across every endpoint and every error path, no response or audit line contains an IPv4
address or a traceback, every response carries the security headers, and the audit log rotates as configured.

The synthetic raw data deliberately contains host IPs (10.0.0.1, 10.0.0.2, 10.9.9.9) in Wazuh agent.ip and
AMiner.ID; they must never leave the backend.
"""
import json
import os
import re
import threading

import pytest

from src.backend import service
from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.predict import artifacts as art
from tests.test_backend_overlay import LABELS, T0
from tests.test_backend_sessions import DECL, JSON, SC, client, make_root, session, settings, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
IPV4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
TRACE = re.compile(r"Traceback|File \"|line \d+, in ")
HEADERS = {"x-request-id", "x-instance-id", "cache-control", "x-content-type-options"}


def ips(text):
    """IPv4 addresses other than loopback (127.0.0.1 appears legitimately in the configured CORS origin)."""
    return [m for m in IPV4.findall(text) if not m.startswith("127.")]


@pytest.fixture(scope="module")
def world(tmp_path_factory):
    root = tmp_path_factory.mktemp("data")
    make_root(root, bad_line_in=SC[6], labels=LABELS)
    tmp = tmp_path_factory.mktemp("audit")
    app = create_app(settings(tmp, max_sessions=64, max_queued_jobs=64, evaluation_overlay=True,
                              cors_origins=("http://127.0.0.1:5173",)),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    return app, root, tmp / "audit.jsonl"


def exercise(c, app, monkeypatch):
    """Hit every endpoint through its success and error paths; return all responses."""
    seen = []

    def r(method, path, body=None, headers=None):
        h = dict(JSON if body is not None else {}, **(headers or {}))
        resp = c.request(method, path, content=body if isinstance(body, (bytes, type(None))) else json.dumps(body),
                         headers=h)
        seen.append(resp)
        return resp

    api = "/api/v1"
    for p in ("health", "status", "model", "scenarios", "sessions", "nope"):
        r("GET", f"{api}/{p}")
    s = r("POST", f"{api}/sessions", {"scenario": SC[0]}).json()
    seen.append(c.get(f"{api}/jobs/{s['job_id']}"))
    wait(c, s["job_id"])
    sid = s["session_id"]
    bad = r("POST", f"{api}/sessions", {"scenario": SC[6]}).json()                 # adapter_input_error
    wait(c, bad["job_id"])
    r("GET", f"{api}/jobs/{bad['job_id']}")
    r("GET", f"{api}/sessions/{bad['session_id']}")
    r("POST", f"{api}/sessions/{bad['session_id']}/predictions", {"tau": 1, "precondition": DECL})        # 409 session_failed
    skip = r("POST", f"{api}/sessions", {"scenario": SC[6], "on_error": "skip"}).json()
    wait(c, skip["job_id"])
    r("GET", f"{api}/sessions/{skip['session_id']}")
    r("POST", f"{api}/sessions/{skip['session_id']}/predictions", {"tau": T0 + 300, "precondition": DECL})
    for body in ({"tau": T0 + 60, "precondition": DECL}, {"precondition": DECL}, {"tau": T0 + 60},   # 422 not declared
                 {"tau": T0 + 60, "precondition": {**DECL, "attack_step_in_progress": False}},       # 422 not met
                 {"tau": "2022-01-21T00:20:00", "precondition": DECL}, {"tau": True}, b"{", b'{"tau": NaN}'):
        r("POST", f"{api}/sessions/{sid}/predictions", body)
    t = r("POST", f"{api}/sessions/{sid}/timelines", {"taus": [T0 + 10, T0 + 100], "precondition": DECL}).json()
    wait(c, t["job_id"])
    r("GET", f"{api}/jobs/{t['job_id']}")
    t = r("POST", f"{api}/sessions/{sid}/timelines", {"taus": [T0, "naive 2022-01-21"], "precondition": DECL}).json()
    wait(c, t["job_id"])
    r("GET", f"{api}/jobs/{t['job_id']}")
    r("POST", f"{api}/sessions/{sid}/timelines", {"taus": []})
    r("GET", f"{api}/sessions/{sid}/activity?bin_s=60")                           # Stage 4.8.0
    r("GET", f"{api}/sessions/{sid}/activity?bin_s=59")                           # 400
    for sc in (SC[0], "nowhere", "a.b"):
        r("GET", f"{api}/reference/{sc}")
    r("POST", f"{api}/sessions", {"scenario": "nowhere"})
    r("POST", f"{api}/sessions", {"scenario": SC[0], "x": 1})
    r("POST", f"{api}/sessions", b"x" * 70000)                                    # 413
    r("POST", f"{api}/sessions", b"{}", headers={"content-type": "text/plain"})     # 415
    r("GET", f"{api}/health", headers={"origin": "http://evil.example"})             # 403
    r("GET", f"{api}/health", headers={"host": "evil.example:8000"})                 # 400
    r("OPTIONS", f"{api}/sessions", headers={"origin": "http://127.0.0.1:5173", "access-control-request-method": "POST",
                                             "access-control-request-headers": "content-type"})
    r("DELETE", f"{api}/health")                                                    # 405
    r("GET", f"{api}/sessions/not-an-id")
    r("GET", f"{api}/jobs/{app.state.instance_id}.{'A' * 22}")
    gate = threading.Event()
    app.state.sessions.executor.submit(gate.wait)
    q = r("POST", f"{api}/sessions", {"scenario": SC[1]}).json()
    r("POST", f"{api}/sessions/{q['session_id']}/predictions", {"tau": 1, "precondition": DECL})          # 409 session_not_ready
    r("DELETE", f"{api}/sessions/{q['session_id']}")                                # cancel while queued
    gate.set()
    wait(c, q["job_id"])
    r("GET", f"{api}/jobs/{q['job_id']}")
    r("GET", f"{api}/sessions/{q['session_id']}")                                   # 410 session_closed
    monkeypatch.setattr(service, "predict", lambda *a, **k: 1 / 0)
    r("POST", f"{api}/sessions/{sid}/predictions", {"tau": T0 + 60, "precondition": DECL})  # 500 internal_error
    t = r("POST", f"{api}/sessions/{sid}/timelines", {"taus": [T0 + 60], "precondition": DECL}).json()
    wait(c, t["job_id"])
    r("GET", f"{api}/jobs/{t['job_id']}")                                           # job internal_error
    monkeypatch.undo()
    r("DELETE", f"{api}/sessions/{sid}")
    r("GET", f"{api}/sessions/{sid}")
    r("GET", f"{api}/sessions")
    return seen


def test_no_ip_or_traceback_in_any_response_or_audit_line_and_headers_everywhere(world, monkeypatch, capfd):
    app, _, audit = world
    with client(app) as c:
        seen = exercise(c, app, monkeypatch)
    statuses = {x.status_code for x in seen}
    assert {200, 202, 400, 403, 404, 405, 409, 410, 413, 415, 422, 500, 503} - statuses == {503}   # 503: tested elsewhere
    for x in seen:
        text = x.text + json.dumps(dict(x.headers))
        assert not ips(text), (x.request.url, ips(text))
        assert not TRACE.search(x.text), x.request.url
        assert HEADERS <= set(x.headers), (x.request.url, x.status_code)
        assert x.headers["cache-control"] == "no-store" and x.headers["x-content-type-options"] == "nosniff"
    with open(audit) as fh:
        lines = fh.read().splitlines()
    assert len(lines) > 50
    for l in lines:
        json.loads(l)
        assert not IPV4.search(l) and not TRACE.search(l), l           # no address at all in the audit log
    assert "ZeroDivisionError" in capfd.readouterr().err                           # traceback: server log only


def test_audit_log_rotates_at_the_configured_size(tmp_path, world):
    _, root, _ = world
    app = create_app(settings(tmp_path, audit_max_bytes=1 << 16, audit_backups=2),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    with client(app) as c:
        for _ in range(900):
            c.get("/api/v1/health")
    files = sorted(p.name for p in tmp_path.iterdir() if p.name.startswith("audit.jsonl"))
    assert files == ["audit.jsonl", "audit.jsonl.1", "audit.jsonl.2"]
    for f in files:
        assert os.path.getsize(tmp_path / f) <= (1 << 16) + 1024
        with open(tmp_path / f) as fh:
            for l in fh:
                json.loads(l)
