"""Stage 4.6.3: sessions, integrity-verified ingestion, jobs and the session lifecycle.

A synthetic data root (valid Wazuh/Suricata/AMiner records for the 8 configured scenario names) gets its own trusted
manifest built by src.data.raw_manifest, so every integrity failure can be produced without touching data/raw.
Real-data tests (skipped without data/raw) ingest russellmitchell from the committed manifest.
"""
import dataclasses
import json
import os
import threading
import time
import warnings
import zipfile

import pandas as pd
import pytest
import yaml

from src.backend import integrity, service
from src.backend.app import create_app
from src.backend.settings import load_settings
from src.data import raw_manifest as rm
from src.data.labels import ROOT, load_config
from src.predict import artifacts as art
from src.predict import raw_adapter as ra
from tests.test_alert_records import eve, fast, wz
from tests.test_raw_manifest import anchor_for, blob_sha1, put, sha

warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient` is deprecated")
from starlette.testclient import TestClient  # noqa: E402

SC = load_config()["scenarios"]
BASE_URL = "http://127.0.0.1:8000"
JSON = {"content-type": "application/json"}
# Phase 11 R-1: every prediction and timeline request declares the model's precondition (src/backend/schemas.py)
DECL = {"attack_step_in_progress": True, "declared_by": "analyst"}
pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")


# --- synthetic data root with its own trusted manifest ---------------------------------------------------------

def amr(name, t):
    return {"AnalysisComponent": {"AnalysisComponentType": "NewMatchPathValueDetector",
                                  "AnalysisComponentName": name}, "LogData": {"DetectionTimestamp": [t]},
            "AMiner": {"ID": "10.0.0.1"}}


def lines(recs):
    return b"".join((r if isinstance(r, bytes) else json.dumps(r).encode()) + b"\n" for r in recs)


def scenario_records(i):
    d = f"2022-01-2{i % 8 + 1}"
    w = [wz(5715, f"{d}T00:20:00.000001Z"), eve(2001, f"{d}T00:20:02.236435+0000"),
         fast(2001, f"01/2{i % 8 + 1}/2022-00:20:02.236435", f"{d}T00:20:02.236435Z"),
         wz(31101, f"{d}T00:21:00.000000Z", ip="10.0.0.2"), wz(5402, f"{d}T00:22:00.500000Z", ip="10.9.9.9")]
    t0 = pd.Timestamp(f"{d}T00:20:30Z").timestamp()
    return w, [amr("apache_status", t0), amr("apache_status", t0 + 60)]


def make_root(root, bad_line_in=None, labels=b"scenario,attack,start,end\n"):
    members = {}
    for i, sc in enumerate(SC):
        w, a = scenario_records(i)
        if sc == bad_line_in:
            w.insert(2, b"{this is not json")
        members[f"{sc}_wazuh.json"], members[f"{sc}_aminer.json"] = lines(w), lines(a)
    for n, d in members.items():
        put(root, f"{rm.RAW_DIR}/{n}", d)
    with zipfile.ZipFile(root / rm.ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in members.items():
            z.writestr(n, d)
    put(root, rm.LABELS, labels)
    rows = ["file,git_blob_sha1,commit,url"]
    for sc in SC:
        y = yaml.safe_dump({"intranet-server": {"ipv4_addresses": ["10.0.0.1"]},
                            "davey_mail": {"groups": ["ext_mail"], "ipv4_addresses": ["10.0.0.2"]}}).encode()
        put(root, f"{rm.CONFIG_DIR}/{sc}.yaml", y)
        rows.append(f"{sc}.yaml,{blob_sha1(y)},abc123,https://example.invalid/{sc}.yaml")
    put(root, rm.SERVER_CONFIGS_MANIFEST, ("\n".join(rows) + "\n").encode())
    put(root, rm.AUDIT_SUMMARY, json.dumps([{"path": n, "bytes": len(d), "scalars": {"lines": d.count(b"\n")}}
                                            for n, d in members.items()]).encode())
    put(root, rm.MODEL_MANIFEST, json.dumps({"data": {rm.LABELS: sha(labels)}}).encode())
    m = rm.build_manifest(root=str(root), scenarios=SC, anchor=anchor_for(root))
    return rm.write_manifest(m, str(root / rm.MANIFEST_PATH))


def settings(tmp, **kw):
    # The synthetic scenarios span two minutes, below the R-1 history gate (the model's 7,200 s recency horizon), so
    # API-mechanics tests relax it; tests/test_backend_precondition.py and the raw-data tests use the production default.
    kw.setdefault("min_history_s", 0)
    return dataclasses.replace(load_settings(), audit_path=str(tmp / "audit.jsonl"), **kw)


def client(app):
    return TestClient(app, base_url=BASE_URL, raise_server_exceptions=False)


def post(c, body, **kw):
    return c.post("/api/v1/sessions", content=json.dumps(body) if not isinstance(body, bytes) else body,
                  headers=JSON, **kw)


def wait(c, jid, timeout=60):
    t = time.time()
    while time.time() - t < timeout:
        j = c.get(f"/api/v1/jobs/{jid}").json()
        if j["state"] not in ("queued", "running"):
            return j
        time.sleep(0.02)
    raise AssertionError(f"job {jid} did not finish")


def err(r, status, code):
    assert r.status_code == status, r.text
    e = r.json()["error"]
    assert e["code"] == code and "Traceback" not in r.text
    return e


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    root = tmp_path_factory.mktemp("data")
    manifest = make_root(root, bad_line_in=SC[6])
    tmp = tmp_path_factory.mktemp("audit")
    app = create_app(settings(tmp, max_sessions=64, max_queued_jobs=64), manifest_path=manifest, data_root=str(root))
    with client(app) as c:
        yield c, app, root, tmp / "audit.jsonl"


def session(c, sc, **kw):
    r = post(c, {"scenario": sc, **kw})
    assert r.status_code == 202, r.text
    s = r.json()
    assert s["state"] in ("queued", "loading", "verifying", "ready")
    return s, wait(c, s["job_id"])


def stored(app, sid):
    return app.state.sessions.sessions.get(sid)


# --- happy path ------------------------------------------------------------------------------------------------

def test_session_becomes_ready_with_the_adapter_frame_and_verified_hashes(env):
    c, app, root, _ = env
    sc = SC[0]
    s, j = session(c, sc)
    assert j["state"] == "done" and j["kind"] == "ingestion" and j["error"] is None
    v = c.get(f"/api/v1/sessions/{s['session_id']}").json()
    assert v["state"] == "ready" and v["error"] is None and v == {**j["result"]["session"],
                                                                 "last_used_utc": v["last_used_utc"],
                                                                 "expires_utc": v["expires_utc"]}
    paths = integrity.scenario_files(sc)
    ref = ra.read_raw_alerts(ra.RawSource(root / paths["wazuh"], root / paths["aminer"]),
                             ra.load_roles(sc, str(root / rm.CONFIG_DIR)))
    pd.testing.assert_frame_equal(stored(app, s["session_id"]).alerts, ref.alerts)
    assert v["ingestion"]["report"]["stats"] == ref.report.stats and v["data"]["alerts"] == len(ref.alerts) == 6
    assert v["data"]["alerts_by_source"] == {"wazuh": 3, "suricata": 1, "aminer": 2}
    m = rm.load_manifest(str(root / rm.MANIFEST_PATH))
    f = v["integrity"]["files"]
    assert v["integrity"]["manifest_sha256"] == m["manifest_sha256"]
    for name, rel in zip((f"{sc}_wazuh.json", f"{sc}_aminer.json", f"{sc}.yaml"), paths.values()):
        assert f[name]["sha256"] == m["files"][rel]["sha256"] and f[name]["verified_before_read"] is True
    assert f[f"{sc}_wazuh.json"]["verified_during_read"] and f[f"{sc}_aminer.json"]["verified_during_read"]
    assert v["model"]["key"] == f"fold:{sc}" and v["model"]["in_sample"] is False
    assert v["recipe"]["expect"]["files_sha256"] == {n: f[n]["sha256"] for n in f}
    assert "10.0.0" not in json.dumps(v)


def test_final_model_selection_is_flagged_in_sample(env):
    c, _, _, _ = env
    s, j = session(c, SC[0], model="final")
    v = j["result"]["session"]
    assert v["model"]["key"] == "final" and v["model"]["in_sample"] is True and v["recipe"]["model"] == "final"


def test_scenarios_lists_the_manifest_entries_without_hashing(env):
    c, _, root, _ = env
    r = c.get("/api/v1/scenarios").json()
    assert [s["scenario"] for s in r["scenarios"]] == SC
    files = r["scenarios"][0]["files"]
    assert set(files) == {f"{SC[0]}_wazuh.json", f"{SC[0]}_aminer.json", f"{SC[0]}.yaml"}
    assert all(f["present"] and len(f["sha256"]) == 64 for f in files.values())


def test_skip_mode_ingests_around_a_malformed_line_and_raise_mode_fails(env):
    c, app, _, _ = env
    s, j = session(c, SC[6])
    assert j["state"] == "failed" and j["error"]["code"] == "adapter_input_error" and j["error"]["retryable"] is False
    assert "wazuh:3" in j["error"]["message"] and stored(app, s["session_id"]).alerts is None
    s, j = session(c, SC[6], on_error="skip")
    assert j["state"] == "done" and j["result"]["session"]["ingestion"]["report"]["rejected_total"] == 1


# --- integrity failures leave no frame -------------------------------------------------------------------------

def _flip(p):
    b = bytearray(p.read_bytes())
    b[10] ^= 1
    p.write_bytes(bytes(b))


CASES = [  # (scenario index, file key, mutation, expected code)
    (1, "wazuh", _flip, "integrity_mismatch"),
    (2, "aminer", lambda p: p.write_bytes(p.read_bytes() + b'{"x": 1}\n'), "integrity_mismatch"),
    (3, "aminer", os.remove, "raw_file_missing"),
    (4, "server_config", lambda p: p.write_bytes(p.read_bytes().replace(b"10.0.0.1", b"10.0.0.9")),
     "server_config_mismatch"),
    (5, "wazuh", "symlink", "integrity_mismatch"),
]


@pytest.mark.parametrize("i,key,mutate,code", CASES, ids=[c[3] + f"-{c[1]}" for c in CASES])
def test_integrity_failure_fails_the_session_and_keeps_no_frame(env, tmp_path, i, key, mutate, code):
    c, app, root, _ = env
    p = root / integrity.scenario_files(SC[i])[key]
    original = p.read_bytes()
    try:
        if mutate == "symlink":
            out = tmp_path / "outside.json"
            out.write_bytes(original)
            os.remove(p)
            os.symlink(out, p)
        else:
            mutate(p)
        s, j = session(c, SC[i])
        assert j["state"] == "failed" and j["error"]["code"] == code and j["error"]["retryable"] is False
        v = c.get(f"/api/v1/sessions/{s['session_id']}").json()
        assert v["state"] == "failed" and v["error"]["code"] == code
        assert v["data"] is None and v["integrity"] is None and v["ingestion"] is None
        assert stored(app, s["session_id"]).alerts is None
    finally:
        if os.path.lexists(p):
            os.remove(p)
        p.write_bytes(original)


def test_bytes_changing_between_check_and_read_are_detected(env, monkeypatch):
    c, app, _, _ = env
    real, n = integrity._open, {"opens": 0}

    def swapped(path):
        n["opens"] += 1
        fh = real(path)
        if path.endswith(f"{SC[7]}_wazuh.json") and n["opens"] >= 2:     # pass 2 sees different bytes
            data = bytearray(fh.read())
            fh.close()
            data[12] ^= 1
            import io
            return io.BytesIO(bytes(data))
        return fh

    monkeypatch.setattr(integrity, "_open", swapped)
    s, j = session(c, SC[7])
    assert j["state"] == "failed" and j["error"]["code"] == "read_changed_during_ingestion"
    assert stored(app, s["session_id"]).alerts is None


# --- reload ----------------------------------------------------------------------------------------------------

def test_reload_from_recipe_reproduces_hashes_and_frame(env):
    c, app, _, _ = env
    s, j = session(c, SC[0])
    recipe = j["result"]["session"]["recipe"]
    r = post(c, recipe)
    assert r.status_code == 202
    j2 = wait(c, r.json()["job_id"])
    assert j2["state"] == "done"
    v2 = j2["result"]["session"]
    assert v2["recipe"] == recipe and v2["integrity"]["files"] == j["result"]["session"]["integrity"]["files"]
    pd.testing.assert_frame_equal(stored(app, v2["session_id"]).alerts, stored(app, s["session_id"]).alerts)


@pytest.mark.parametrize("field,value", [("training_commit", "0" * 40), ("raw_data_manifest_sha256", "0" * 64),
                                         ("model_id", "rf_other_v2")])
def test_reload_with_a_different_expectation_fails_with_reload_mismatch(env, field, value):
    c, app, _, _ = env
    _, j = session(c, SC[0])
    recipe = j["result"]["session"]["recipe"]
    recipe["expect"][field] = value
    r = post(c, recipe)
    j2 = wait(c, r.json()["job_id"])
    assert j2["state"] == "failed" and j2["error"]["code"] == "reload_mismatch" and j2["error"]["differs"] == [field]
    assert stored(app, r.json()["session_id"]).alerts is None


def test_reload_with_a_different_file_hash_fails(env):
    c, _, _, _ = env
    _, j = session(c, SC[0])
    recipe = j["result"]["session"]["recipe"]
    recipe["expect"]["files_sha256"][f"{SC[0]}_aminer.json"] = "f" * 64
    j2 = wait(c, post(c, recipe).json()["job_id"])
    assert j2["error"]["code"] == "reload_mismatch" and j2["error"]["differs"] == ["files_sha256"]


# --- request validation ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("body,status,code", [
    ({"scenario": SC[0], "extra": 1}, 400, "invalid_request"),
    ({"scenario": 7}, 400, "invalid_request"),
    ({"scenario": "../etc"}, 400, "invalid_request"),
    ({}, 400, "invalid_request"),
    ({"scenario": "nowhere"}, 404, "unknown_scenario"),
    ({"scenario": SC[0], "model": "best"}, 400, "invalid_request"),
    ({"scenario": SC[0], "on_error": "ignore"}, 400, "invalid_request"),
    ({"scenario": SC[0], "expect": {"model_id": "x"}}, 400, "invalid_request"),
    ({"scenario": SC[0], "expect": []}, 400, "invalid_request"),
    ([SC[0]], 400, "invalid_request"),
    (b'{"scenario": "fox", "scenario": "wilson"}', 400, "invalid_request"),
    (b'{"scenario": NaN}', 400, "invalid_json"),
    (b'{"scenario": 1' + b"0" * 40 + b"}", 400, "invalid_json"),
    (b"[" * 17 + b"]" * 17, 400, "invalid_request"),
    (b"\xff", 400, "invalid_json"),
])
def test_invalid_session_requests_are_rejected(env, body, status, code):
    c, _, _, _ = env
    err(post(c, body), status, code)


def test_expect_must_name_exactly_the_scenarios_three_files(env):
    c, _, _, _ = env
    _, j = session(c, SC[0])
    recipe = j["result"]["session"]["recipe"]
    recipe["expect"]["files_sha256"]["../../etc/passwd"] = "0" * 64
    err(post(c, recipe), 400, "invalid_request")


# --- lifecycle: ids, expiry, tombstones, deletion --------------------------------------------------------------

def test_unknown_malformed_and_other_instance_ids(env):
    c, app, _, _ = env
    inst = app.state.instance_id
    err(c.get(f"/api/v1/sessions/{inst}.{'A' * 22}"), 404, "session_not_found")
    err(c.get("/api/v1/sessions/not-an-id"), 400, "invalid_request")
    other = "Zz" + inst[2:] if not inst.startswith("Zz") else "Yy" + inst[2:]
    e = err(c.get(f"/api/v1/sessions/{other}.{'A' * 22}"), 410, "session_lost_on_restart")
    assert e["details"]["current_instance_id"] == inst and "POST /api/v1/sessions" in e["details"]["reload"]
    err(c.get(f"/api/v1/jobs/{other}.{'A' * 22}"), 410, "job_lost_on_restart")
    err(c.get(f"/api/v1/jobs/{inst}.{'A' * 22}"), 404, "job_not_found")


def test_idle_expiry_tombstone_and_its_end(env):
    c, app, _, _ = env
    st = app.state.sessions
    s, j = session(c, SC[0])
    sid, now = s["session_id"], [time.time()]
    st.clock = lambda: now[0]
    try:
        now[0] += st.s.idle_ttl_s - 5
        assert c.get(f"/api/v1/sessions/{sid}").status_code == 200          # a request refreshes the TTL
        now[0] += st.s.idle_ttl_s - 5
        assert c.get(f"/api/v1/sessions/{sid}").status_code == 200
        now[0] += st.s.idle_ttl_s + 1
        e = err(c.get(f"/api/v1/sessions/{sid}"), 410, "session_expired")
        assert e["details"]["state"] == "expired" and e["details"]["recipe"] == j["result"]["session"]["recipe"]
        assert "ended_epoch" not in e["details"] and stored(app, sid) is None
        assert sid in [t["session_id"] for t in c.get("/api/v1/sessions").json()["tombstones"]]
        now[0] += st.s.job_result_ttl_s + 1
        err(c.get(f"/api/v1/jobs/{s['job_id']}"), 410, "job_expired")
        now[0] += st.s.tombstone_ttl_s + 1
        err(c.get(f"/api/v1/sessions/{sid}"), 404, "session_not_found")
    finally:
        st.clock = time.time


def test_delete_ready_session_leaves_a_closed_tombstone(env):
    c, app, _, _ = env
    s, _ = session(c, SC[0])
    sid = s["session_id"]
    assert c.delete(f"/api/v1/sessions/{sid}").json() == {"session_id": sid, "state": "closed"}
    e = err(c.get(f"/api/v1/sessions/{sid}"), 410, "session_closed")
    assert e["details"]["state"] == "closed"
    err(c.delete(f"/api/v1/sessions/{sid}"), 410, "session_closed")


def test_delete_while_queued_cancels_the_job(env):
    c, app, _, _ = env
    gate = threading.Event()
    app.state.sessions.executor.submit(gate.wait)                       # occupy the worker slot
    try:
        s = post(c, {"scenario": SC[0]}).json()
        assert s["state"] == "queued"
        assert c.delete(f"/api/v1/sessions/{s['session_id']}").json()["state"] == "cancelled"
    finally:
        gate.set()
    j = wait(c, s["job_id"])
    assert j["state"] == "cancelled" and j["error"]["code"] == "session_closed" and j["error"]["retryable"] is True


def test_delete_while_loading_stops_the_read(env, monkeypatch):
    c, app, _, _ = env
    started, real = threading.Event(), service._read

    def slow(source, roles, on_error):
        started.set()
        sess = next(s for s in app.state.sessions.sessions.values() if s.state == "loading")
        assert sess.cancel.wait(10)
        return real(source, roles, on_error)                           # first line sees the cancel flag

    monkeypatch.setattr(service, "_read", slow)
    s = post(c, {"scenario": SC[0]}).json()
    assert started.wait(10)
    assert c.get(f"/api/v1/sessions/{s['session_id']}").json()["state"] == "loading"
    assert c.delete(f"/api/v1/sessions/{s['session_id']}").json()["state"] == "cancelled"
    j = wait(c, s["job_id"])
    assert j["state"] == "cancelled" and j["error"]["code"] == "session_closed"


def test_unexpected_error_in_a_job_is_retryable_and_frees_the_worker(env, monkeypatch):
    c, app, _, _ = env
    monkeypatch.setattr(service, "_read", lambda *a: 1 / 0)
    s, j = session(c, SC[0])
    assert j["state"] == "failed" and j["error"] == {"code": "internal_error",
                                                     "message": "internal error during ingestion", "retryable": True}
    monkeypatch.undo()
    _, j2 = session(c, SC[0])
    assert j2["state"] == "done" and app.state.sessions.busy is False


# --- limits, restart, shutdown, audit (own app instances) ------------------------------------------------------

@pytest.fixture(scope="module")
def data_root(env):
    return env[2]


def test_session_limit_and_job_queue_limit(tmp_path, data_root):
    app = create_app(settings(tmp_path, max_sessions=1), manifest_path=str(data_root / rm.MANIFEST_PATH),
                     data_root=str(data_root))
    with client(app) as c:
        assert post(c, {"scenario": SC[0]}).status_code == 202
        err(post(c, {"scenario": SC[0]}), 429, "session_limit")
    app = create_app(settings(tmp_path, max_queued_jobs=1), manifest_path=str(data_root / rm.MANIFEST_PATH),
                     data_root=str(data_root))
    with client(app) as c:
        gate = threading.Event()
        app.state.sessions.executor.submit(gate.wait)
        try:
            assert post(c, {"scenario": SC[0]}).status_code == 202
            err(post(c, {"scenario": SC[0]}), 429, "job_queue_full")
        finally:
            gate.set()


def test_restart_answers_410_and_the_recipe_reloads_identically(tmp_path, data_root):
    kw = {"manifest_path": str(data_root / rm.MANIFEST_PATH), "data_root": str(data_root)}
    a1 = create_app(settings(tmp_path), **kw)
    with client(a1) as c:
        s, j = session(c, SC[0])
        recipe, files = j["result"]["session"]["recipe"], j["result"]["session"]["integrity"]["files"]
        frame = stored(a1, s["session_id"]).alerts
    a2 = create_app(settings(tmp_path), **kw)
    assert a2.state.instance_id != a1.state.instance_id
    with client(a2) as c:
        e = err(c.get(f"/api/v1/sessions/{s['session_id']}"), 410, "session_lost_on_restart")
        assert e["details"]["instance_id"] == a1.state.instance_id
        err(c.get(f"/api/v1/jobs/{s['job_id']}"), 410, "job_lost_on_restart")
        j2 = wait(c, post(c, recipe).json()["job_id"])
        assert j2["state"] == "done" and j2["result"]["session"]["integrity"]["files"] == files
        pd.testing.assert_frame_equal(stored(a2, j2["session_id"]).alerts, frame)


def test_shutdown_cancels_queued_jobs_and_is_audited(tmp_path, data_root):
    app = create_app(settings(tmp_path), manifest_path=str(data_root / rm.MANIFEST_PATH), data_root=str(data_root))
    st = app.state.sessions
    with client(app) as c:
        gate = threading.Event()
        st.executor.submit(gate.wait)
        s = post(c, {"scenario": SC[0]}).json()
        threading.Timer(0.3, gate.set).start()
    j = st.jobs[s["job_id"]]
    assert j.state == "cancelled" and j.error["code"] == "cancelled_by_shutdown" and j.error["retryable"] is True
    assert st.tombstones[s["session_id"]]["state"] == "cancelled"
    with open(tmp_path / "audit.jsonl") as fh:
        lines = [json.loads(l) for l in fh]
    assert lines[-1]["event"] == "shutdown" and lines[-1]["sessions"] == {} and lines[-1]["jobs"] == {"cancelled": 1}


def test_audit_records_session_and_job_transitions_without_ips(env):
    c, _, _, path = env
    s, _ = session(c, SC[0])
    with open(path) as fh:
        recs = [json.loads(l) for l in fh]
    mine = [r for r in recs if r.get("session_id") == s["session_id"]]
    states = [r["state"] for r in mine if r["event"] == "session_state"]
    assert states == ["queued", "loading", "verifying", "ready"]
    ready = [r for r in mine if r["event"] == "session_state" and r["state"] == "ready"][0]
    assert ready["integrity"]["manifest_sha256"] and ready["model_key"] == f"fold:{SC[0]}"
    assert [r["state"] for r in mine if r["event"] == "job_state"] == ["queued", "running", "done"]
    with open(path) as fh:
        assert "10.0.0." not in fh.read()


def test_status_reports_session_and_job_counts(env):
    c, _, _, _ = env
    s = c.get("/api/v1/status").json()
    assert {"sessions", "jobs", "tombstones", "worker_busy"} <= set(s) and s["sessions"].get("ready", 0) >= 1


# --- real data -------------------------------------------------------------------------------------------------

needs_raw = pytest.mark.skipif(not os.path.isfile(os.path.join(ROOT, rm.ZIP)), reason="data/raw not present")


@needs_raw
def test_real_russellmitchell_session_equals_the_adapter_and_the_manifest(tmp_path):
    app = create_app(settings(tmp_path))
    with client(app) as c:
        s, j = session(c, "russellmitchell")
        assert j["state"] == "done", j
        v = j["result"]["session"]
        ref = ra.read_raw_alerts(ra.RawSource.for_scenario("russellmitchell"), ra.load_roles("russellmitchell"))
        pd.testing.assert_frame_equal(stored(app, s["session_id"]).alerts, ref.alerts)
        m = rm.load_manifest()
        for name, rel in zip(("russellmitchell_wazuh.json", "russellmitchell_aminer.json", "russellmitchell.yaml"),
                             integrity.scenario_files("russellmitchell").values()):
            assert v["integrity"]["files"][name]["sha256"] == m["files"][rel]["sha256"]
        assert v["integrity"]["manifest_sha256"] == m["manifest_sha256"]
        assert v["data"]["alerts"] == 36358 and v["ingestion"]["report"]["rejected_total"] == 0
        j2 = wait(c, post(c, v["recipe"]).json()["job_id"])
        assert j2["state"] == "done" and j2["result"]["session"]["integrity"]["files"] == v["integrity"]["files"]
