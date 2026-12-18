"""Stage 4.6.4: predictions (endpoint 10) and timelines (endpoint 11).

The API's `result` must be exactly Predictor.predict(session frame, tau).to_dict() of the session's own model; a
timeline must equal the corresponding single predictions; invalid input, session states, cancellation, worker-slot
release and shutdown follow the Stage 4.6 design. Real-data tests reproduce the Phase 3C checkpoints through the API,
equal the causal per-tau adapter path, and replay offline from the audit record byte-identically.
"""
import builtins
import hashlib
import io
import json
import os
import threading
import time

import numpy as np
import pandas as pd
import pytest

from src.backend import service
from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT, load_labels
from src.data.raw_manifest import canonical_json
from src.predict import artifacts as art
from src.predict import raw_adapter as ra
from src.predict.predictor import Predictor
from tests.test_backend_sessions import (DECL, JSON, SC, client, err, make_root, post, session, settings,  # noqa: F401
                                         stored, wait)

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
FULL = os.environ.get("BACKEND_FULL") == "1"


def predict(c, sid, body):
    """A dict body is sent with the declared precondition (Phase 11 R-1); a bytes body is sent exactly as given."""
    return c.post(f"/api/v1/sessions/{sid}/predictions", content=json.dumps({**body, "precondition": DECL})
                  if isinstance(body, dict) else body, headers=JSON)


def timeline(c, sid, taus):
    return c.post(f"/api/v1/sessions/{sid}/timelines", content=json.dumps({"taus": taus, "precondition": DECL}),
                  headers=JSON)


def sha(result):
    return hashlib.sha256(canonical_json(result)).hexdigest()


def audit_records(path):
    with open(path) as fh:
        return [json.loads(l) for l in fh]


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    root = tmp_path_factory.mktemp("data")
    manifest = make_root(root, bad_line_in=SC[6])
    tmp = tmp_path_factory.mktemp("audit")
    app = create_app(settings(tmp, max_sessions=64, max_queued_jobs=64), manifest_path=manifest, data_root=str(root))
    with client(app) as c:
        yield c, app, root, tmp / "audit.jsonl"


@pytest.fixture
def ready(env):
    """A fresh ready held-out session for SC[0]: (client, app, session id, frame, predictor)."""
    c, app, _, _ = env
    s, j = session(c, SC[0])
    assert j["state"] == "done"
    sid = s["session_id"]
    return c, app, sid, stored(app, sid).alerts, app.state.models.predictors[f"fold:{SC[0]}"]


# --- single predictions ----------------------------------------------------------------------------------------

def test_result_is_exactly_the_predictor_output_of_the_sessions_held_out_model(ready):
    c, app, sid, frame, p = ready
    tau = float(frame.t.iloc[-1]) + 5
    r = predict(c, sid, {"tau": tau})
    assert r.status_code == 200, r.text
    env = r.json()
    assert set(env) == {"request_id", "session_id", "scenario", "model_selection", "inputs",
                        "precondition_declaration", "result", "backend_warnings"}
    assert env["precondition_declaration"] == DECL
    assert env["result"] == p.predict(frame, tau=tau).to_dict()
    assert env["request_id"] == r.headers["x-request-id"] and env["session_id"] == sid and env["scenario"] == SC[0]
    assert env["model_selection"] == {"key": f"fold:{SC[0]}", "selection": "held_out", "in_sample": False}
    assert env["result"]["model"]["model"] == f"fold:{SC[0]}" and env["result"]["model"]["held_out_scenario"] == SC[0]
    v = c.get(f"/api/v1/sessions/{sid}").json()
    assert env["inputs"] == {"replay": "read_once", "adapter_on_error": "raise", "adapter_rejected_total": 0,
                             "manifest_sha256": v["integrity"]["manifest_sha256"],
                             "files_sha256": {n: f["sha256"] for n, f in v["integrity"]["files"].items()}}
    assert env["backend_warnings"] == [] and env["result"]["status"] == "ok"


@pytest.mark.parametrize("body", [{}, {"tau": None}])
def test_missing_or_null_tau_uses_the_predictors_default(ready, body):
    c, _, sid, frame, p = ready
    env = predict(c, sid, body).json()
    assert env["result"] == p.predict(frame).to_dict()
    assert env["result"]["tau_epoch"] == float(np.nextafter(frame.t.iloc[-1], np.inf))


def test_iso_tau_with_offset_equals_the_epoch_tau(ready):
    c, _, sid, frame, _ = ready
    tau = float(frame.t.iloc[2]) + 0.5
    iso = pd.Timestamp(tau, unit="s", tz="UTC").isoformat()
    a, b = predict(c, sid, {"tau": tau}).json(), predict(c, sid, {"tau": iso}).json()
    assert a["result"] == b["result"]


def test_cut_time_is_causal_alerts_at_or_after_tau_change_only_the_ignored_count(ready):
    c, _, sid, frame, p = ready
    tau = float(frame.t.iloc[3])                                    # alerts 3.. are at or after tau
    full = predict(c, sid, {"tau": tau}).json()["result"]
    past = p.predict(frame[frame.t < tau], tau=tau).to_dict()
    n_future = int((frame.t >= tau).sum())
    assert n_future > 0 and full["evidence"]["ignored_future_alerts"] == n_future
    for k in ("status", "prediction", "distribution", "confidence", "consistency"):
        assert full[k] == past[k]


def test_tau_before_the_first_alert_abstains_with_200(ready):
    c, _, sid, frame, _ = ready
    env = predict(c, sid, {"tau": float(frame.t.iloc[0])}).json()
    assert env["result"]["status"] == "abstained" and env["result"]["prediction"] is None
    assert env["result"]["warnings"][0]["code"] == "no_evidence"
    assert [w["code"] for w in env["backend_warnings"]] == ["backend.tau_outside_ingested_range"]


def test_tau_far_after_the_last_alert_is_flagged_but_unchanged(ready):
    c, _, sid, frame, p = ready
    tau = float(frame.t.iloc[-1]) + p.cap_s + 1
    env = predict(c, sid, {"tau": tau}).json()
    assert env["result"] == p.predict(frame, tau=tau).to_dict()
    assert [w["code"] for w in env["backend_warnings"]] == ["backend.tau_outside_ingested_range"]


def test_final_model_only_when_requested_and_flagged_in_sample(env):
    c, app, _, _ = env
    s, _ = session(c, SC[0], model="final")
    frame = stored(app, s["session_id"]).alerts
    tau = float(frame.t.iloc[-1]) + 5
    e = predict(c, s["session_id"], {"tau": tau}).json()
    assert e["model_selection"] == {"key": "final", "selection": "final", "in_sample": True}
    assert e["result"]["model"]["model"] == "final"
    assert e["result"] == app.state.models.predictors["final"].predict(frame, tau=tau).to_dict()
    assert [w["code"] for w in e["backend_warnings"]] == ["backend.in_sample_model"]


def test_skip_mode_session_carries_the_skipped_records_warning(env):
    c, app, _, _ = env
    s, j = session(c, SC[6], on_error="skip")
    frame = stored(app, s["session_id"]).alerts
    e = predict(c, s["session_id"], {"tau": float(frame.t.iloc[-1]) + 1}).json()
    assert e["inputs"]["adapter_on_error"] == "skip" and e["inputs"]["adapter_rejected_total"] == 1
    assert [w["code"] for w in e["backend_warnings"]] == ["backend.adapter_records_skipped"]


@pytest.mark.parametrize("body,status,code", [
    ({"tau": "2022-01-21T00:20:00"}, 422, "invalid_input"),            # timezone-naive
    ({"tau": 1642724400000}, 422, "invalid_input"),                     # epoch milliseconds
    ({"tau": "yesterday"}, 422, "invalid_input"),
    (b'{"tau": 1e999, "precondition": {"attack_step_in_progress": true, "declared_by": "analyst"}}', 422,
     "invalid_input"),                          # parses to inf: the predictor rejects it
    ({"tau": True}, 400, "invalid_request"),
    ({"tau": [1]}, 400, "invalid_request"),
    ({"tau": {"t": 1}}, 400, "invalid_request"),
    ({"tau": "2" * 65}, 400, "invalid_request"),
    ({"tau": 1, "model": "final"}, 400, "invalid_request"),             # the model is fixed by the session
    (b'{"tau": NaN}', 400, "invalid_json"),
    (b"[1]", 400, "invalid_request"),
])
def test_invalid_prediction_requests(ready, body, status, code):
    c, _, sid, _, _ = ready
    e = err(predict(c, sid, body), status, code)
    if code == "invalid_input":
        assert "tau" in e["message"]


def test_prediction_on_sessions_that_are_not_ready(env):
    c, app, _, _ = env
    inst = app.state.instance_id
    err(predict(c, f"{inst}.{'A' * 22}", {"tau": 1}), 404, "session_not_found")
    err(predict(c, "bad", {"tau": 1}), 400, "invalid_request")
    other = ("Q" if inst[0] != "Q" else "R") + inst[1:]
    err(predict(c, f"{other}.{'A' * 22}", {"tau": 1}), 410, "session_lost_on_restart")
    failed, _ = session(c, SC[6])                                      # raise mode: malformed line
    e = err(predict(c, failed["session_id"], {"tau": 1}), 409, "session_failed")
    assert e["details"]["error"]["code"] == "adapter_input_error"
    gate = threading.Event()
    app.state.sessions.executor.submit(gate.wait)
    try:
        q = post(c, {"scenario": SC[0]}).json()
        e = err(predict(c, q["session_id"], {"tau": 1}), 409, "session_not_ready")
        assert e["details"]["state"] == "queued" and e["details"]["job_id"] == q["job_id"]
    finally:
        gate.set()
    wait(c, q["job_id"])


def test_prediction_on_deleted_and_expired_sessions(env):
    c, app, _, _ = env
    s, _ = session(c, SC[0])
    c.delete(f"/api/v1/sessions/{s['session_id']}")
    err(predict(c, s["session_id"], {"tau": 1}), 410, "session_closed")
    st = app.state.sessions
    s, _ = session(c, SC[0])
    now = [time.time() + st.s.idle_ttl_s + 5]
    st.clock = lambda: now[0]
    try:
        e = err(predict(c, s["session_id"], {"tau": 1}), 410, "session_expired")
        assert e["details"]["recipe"]["scenario"] == SC[0]
    finally:
        st.clock = time.time


def test_single_prediction_waits_for_the_worker_slot(ready):
    c, app, sid, frame, _ = ready
    st, gate, out = app.state.sessions, threading.Event(), {}
    st.executor.submit(gate.wait)
    t = threading.Thread(target=lambda: out.update(r=predict(c, sid, {"tau": float(frame.t.iloc[-1]) + 1})))
    t.start()
    time.sleep(0.3)
    assert "r" not in out                                            # queued behind the occupied slot
    gate.set()
    t.join(10)
    assert out["r"].status_code == 200 and st.busy is False


# --- timelines -------------------------------------------------------------------------------------------------

def test_timeline_matches_single_predictions_in_request_order(ready):
    c, app, sid, frame, p = ready
    t = frame.t.to_numpy()
    iso = pd.Timestamp(float(t[2]) + 0.25, unit="s", tz="UTC").isoformat()
    taus = [float(t[-1]) + 1, float(t[0]), iso, float(t[3]), float(t[3])]      # unordered, repeated, mixed types
    r = timeline(c, sid, taus)
    assert r.status_code == 202, r.text
    j0 = r.json()
    assert j0["kind"] == "timeline" and j0["session_id"] == sid and j0["progress"] == {"done": 0, "total": 5}
    j = wait(c, j0["job_id"])
    assert j["state"] == "done" and j["error"] is None and j["progress"] == {"done": 5, "total": 5}
    got = j["result"]["predictions"]
    assert len(got) == 5 and {e["request_id"] for e in got} == {r.headers["x-request-id"]}
    for tau, e in zip(taus, got):
        single = predict(c, sid, {"tau": tau}).json()
        assert e["result"] == single["result"] and sha(e["result"]) == sha(single["result"])
        assert e["backend_warnings"] == single["backend_warnings"] and e["inputs"] == single["inputs"]
        assert e["result"] == p.predict(frame, tau=tau).to_dict()
    assert got[3]["result"] == got[4]["result"]
    assert c.get(f"/api/v1/sessions/{sid}").json()["state"] == "ready"


def test_timeline_accepts_exactly_the_configured_maximum(ready):
    c, app, sid, frame, _ = ready
    n = app.state.settings.max_taus_per_timeline
    assert n == 500
    taus = list(np.linspace(float(frame.t.iloc[0]) + 0.1, float(frame.t.iloc[-1]) + 60, n))
    j = wait(c, timeline(c, sid, taus).json()["job_id"], timeout=300)
    assert j["state"] == "done" and len(j["result"]["predictions"]) == n
    assert [e["result"]["tau_epoch"] for e in j["result"]["predictions"]] == taus
    err(timeline(c, sid, taus + [taus[-1]]), 400, "invalid_request")


@pytest.mark.parametrize("body", [{"taus": []}, {"taus": [None]}, {"taus": 5}, {"taus": [True]}, {"taus": [[1]]},
                                  {"taus": [1], "tau": 1}, {}])
def test_invalid_timeline_requests(ready, body):
    c, _, sid, _, _ = ready
    err(c.post(f"/api/v1/sessions/{sid}/timelines", content=json.dumps(body), headers=JSON), 400, "invalid_request")


def test_invalid_tau_fails_the_timeline_fast_and_keeps_the_session_ready(ready):
    c, _, sid, frame, _ = ready
    j = wait(c, timeline(c, sid, [float(frame.t.iloc[-1]), "2022-01-21T00:20:00", 1.0]).json()["job_id"])
    assert j["state"] == "failed" and j["result"] is None
    assert j["error"]["code"] == "invalid_input" and j["error"]["index"] == 1 and j["error"]["retryable"] is False
    assert "taus[1]" in j["error"]["message"] and j["progress"] == {"done": 1, "total": 3}
    assert c.get(f"/api/v1/sessions/{sid}").json()["state"] == "ready"


def test_timeline_on_a_session_that_is_not_ready(env):
    c, app, _, _ = env
    failed, _ = session(c, SC[6])
    err(timeline(c, failed["session_id"], [1.0]), 409, "session_failed")
    err(timeline(c, f"{app.state.instance_id}.{'B' * 22}", [1.0]), 404, "session_not_found")


def _slow_predict(monkeypatch, step):
    real = service.predict

    def slow(*a, **k):
        step.wait(10)
        step.clear()
        return real(*a, **k)

    monkeypatch.setattr(service, "predict", slow)


def test_progress_is_reported_and_deleting_the_session_cancels_the_timeline(ready, monkeypatch):
    c, app, sid, frame, _ = ready
    step = threading.Event()
    _slow_predict(monkeypatch, step)
    jid = timeline(c, sid, [float(frame.t.iloc[-1])] * 4).json()["job_id"]
    step.set()
    for _ in range(200):
        j = c.get(f"/api/v1/jobs/{jid}").json()
        if j["progress"]["done"] == 1:
            break
        time.sleep(0.01)
    assert j["state"] == "running" and j["progress"] == {"done": 1, "total": 4}
    assert c.delete(f"/api/v1/sessions/{sid}").json()["state"] == "closed"
    step.set()
    j = wait(c, jid)
    assert j["state"] == "cancelled" and j["error"]["code"] == "session_closed" and j["error"]["retryable"] is True
    assert j["result"] is None and app.state.sessions.busy is False


def test_session_does_not_expire_while_its_timeline_runs(ready, monkeypatch):
    c, app, sid, frame, _ = ready
    st, step = app.state.sessions, threading.Event()
    _slow_predict(monkeypatch, step)
    jid = timeline(c, sid, [float(frame.t.iloc[-1])]).json()["job_id"]
    now = [time.time() + st.s.idle_ttl_s * 3]
    st.clock = lambda: now[0]
    try:
        st.sweep()
        assert stored(app, sid) is not None and stored(app, sid).active_jobs == 1
        step.set()
        assert wait(c, jid)["state"] == "done"
        st.sweep()
        assert stored(app, sid) is not None and stored(app, sid).active_jobs == 0   # TTL restarted at job end
        assert c.get(f"/api/v1/sessions/{sid}").status_code == 200
    finally:
        st.clock = time.time


def test_unexpected_error_fails_the_timeline_and_frees_the_slot(ready, monkeypatch):
    c, app, sid, frame, _ = ready
    monkeypatch.setattr(service, "predict", lambda *a, **k: 1 / 0)
    j = wait(c, timeline(c, sid, [float(frame.t.iloc[-1])]).json()["job_id"])
    assert j["state"] == "failed" and j["error"] == {"code": "internal_error",
                                                     "message": "internal error during the timeline", "retryable": True}
    monkeypatch.undo()
    assert app.state.sessions.busy is False and predict(c, sid, {"tau": 1.7e9}).status_code == 200


def test_timeline_queue_limit(tmp_path, env):
    root = env[2]
    app = create_app(settings(tmp_path, max_queued_jobs=2), manifest_path=str(root / rm.MANIFEST_PATH),
                     data_root=str(root))
    with client(app) as c:
        s, _ = session(c, SC[0])
        gate = threading.Event()
        app.state.sessions.executor.submit(gate.wait)
        try:
            assert timeline(c, s["session_id"], [1.7e9]).status_code == 202
            assert timeline(c, s["session_id"], [1.7e9]).status_code == 202
            err(timeline(c, s["session_id"], [1.7e9]), 429, "job_queue_full")
        finally:
            gate.set()


def test_shutdown_cancels_queued_and_running_timelines(tmp_path, env, monkeypatch):
    root = env[2]
    app = create_app(settings(tmp_path), manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    st, step = app.state.sessions, threading.Event()
    with client(app) as c:
        s, _ = session(c, SC[0])
        _slow_predict(monkeypatch, step)
        running = timeline(c, s["session_id"], [1.7e9] * 50).json()["job_id"]
        queued = timeline(c, s["session_id"], [1.7e9]).json()["job_id"]
        step.set()
        for _ in range(200):
            if c.get(f"/api/v1/jobs/{running}").json()["progress"]["done"] >= 1:
                break
            time.sleep(0.01)
        threading.Timer(0.3, step.set).start()                      # let the running job reach its next cut time
    for jid in (running, queued):
        j = st.jobs[jid]
        assert j.state == "cancelled" and j.error["code"] == "cancelled_by_shutdown" and j.result is None
    assert st.jobs[running].progress["done"] < 50 and st.busy is False
    last = audit_records(tmp_path / "audit.jsonl")[-1]
    assert last["event"] == "shutdown" and last["jobs"]["cancelled"] == 2


# --- audit, separation from ground truth -----------------------------------------------------------------------

def test_prediction_audit_record_is_complete_and_ip_free(ready, env):
    c, _, sid, frame, _ = ready
    path = env[3]
    e = predict(c, sid, {"tau": float(frame.t.iloc[-1]) + 1}).json()
    rec = [a for a in audit_records(path) if a["event"] == "prediction" and a["request_id"] == e["request_id"]][-1]
    assert rec["result_sha256"] == sha(e["result"]) and rec["session_id"] == sid
    assert rec["model_key"] == f"fold:{SC[0]}" and rec["tau_epoch"] == e["result"]["tau_epoch"]
    assert rec["files_sha256"] == e["inputs"]["files_sha256"] and rec["status"] == "ok"
    assert rec["predicted"] == e["result"]["prediction"]
    assert rec["warnings"] == [w["code"] for w in e["result"]["warnings"]]
    with open(path) as fh:
        assert "10.0.0." not in fh.read()


def test_ingestion_predictions_and_timelines_never_open_ground_truth(env, monkeypatch):
    c, _, _, _ = env
    real_open, real_io_open, touched = builtins.open, io.open, []

    def guard(f, *a, **k):
        if "labels.csv" in str(f):
            touched.append(str(f))
            raise AssertionError("ground truth opened on the prediction path")
        return real_open(f, *a, **k)

    monkeypatch.setattr(builtins, "open", guard)
    monkeypatch.setattr(io, "open", guard)
    s, j = session(c, SC[1])
    assert j["state"] == "done"
    assert predict(c, s["session_id"], {"tau": 1.7e9}).status_code == 200
    assert wait(c, timeline(c, s["session_id"], [1.6e9, 1.7e9]).json()["job_id"])["state"] == "done"
    assert touched == []


# --- real data: Phase 3C checkpoints, causal parity, reload and audit replay -----------------------------------

needs_raw = pytest.mark.skipif(not os.path.isfile(os.path.join(ROOT, rm.ZIP)), reason="data/raw not present")


def _checkpoints():
    from src.predict.config import final_inputs
    from src.training import run_phase3 as p3
    _, cfg, mcfg = final_inputs()
    cps, _ = p3.checkpoint_table(load_labels(cfg), cfg, mcfg["checkpoints"])     # test-side only: tau values
    cps.insert(0, "sample_id", p3.CP_OFFSET + np.arange(len(cps)))
    ref = pd.read_csv(os.path.join(ROOT, "results", "phase3c", "fixed_B_recency", "predictions.csv"))
    return cps, ref[ref.eval_kind == "checkpoint"].set_index("sample_id")


def _semantic_equal(a, b):
    for k in ("status", "prediction", "consistency", "evidence"):
        assert a[k] == b[k], k
    assert [w["code"] for w in a["warnings"]] == [w["code"] for w in b["warnings"]]
    for t in ("next_action", "next_stage"):
        for x, y in zip(a["distribution"][t], b["distribution"][t]):
            assert x["class"] == y["class"] and abs(x["vote_share"] - y["vote_share"]) <= 1e-12
        assert abs(a["confidence"][t]["top_vote_share"] - b["confidence"][t]["top_vote_share"]) <= 1e-12


@needs_raw
def test_checkpoints_through_the_api_reproduce_phase3c_and_the_causal_path(tmp_path):
    cps, ref = _checkpoints()
    app = create_app(settings(tmp_path, min_history_s=None))                # the production R-1 history gate
    n = 0
    with client(app) as c:
        for sc in (SC if FULL else ["russellmitchell"]):
            s, j = session(c, sc)
            assert j["state"] == "done", j
            rows = cps[cps.scenario == sc]
            tj = wait(c, timeline(c, s["session_id"], [float(t) for t in rows.tau]).json()["job_id"], timeout=600)
            assert tj["state"] == "done"
            src, roles = ra.RawSource.for_scenario(sc), ra.load_roles(sc)
            p = Predictor.load(fold=sc)
            for r, e in zip(rows.itertuples(), tj["result"]["predictions"]):
                res = e["result"]
                for t in ("next_action", "next_stage"):
                    assert res["prediction"][t] == ref.loc[r.sample_id, "pred_" + t]
                    assert abs(res["confidence"][t]["top_vote_share"] - ref.loc[r.sample_id, "conf_" + t]) <= 1e-12
                causal, _ = ra.predict_raw(p, src, roles, tau=float(r.tau))          # cut before mirror pairing
                for k in ("status", "prediction", "distribution", "confidence", "consistency"):
                    assert res[k] == causal.to_dict()[k]
                n += 1
            c.delete(f"/api/v1/sessions/{s['session_id']}")
    assert n == (186 if FULL else 24)


@needs_raw
def test_reload_and_offline_audit_replay_are_byte_identical(tmp_path):
    cps, _ = _checkpoints()
    taus = [float(t) for t in cps[cps.scenario == "russellmitchell"].tau[:6]]
    app = create_app(settings(tmp_path, min_history_s=None))
    with client(app) as c:
        s, j = session(c, "russellmitchell")
        first = wait(c, timeline(c, s["session_id"], taus).json()["job_id"])["result"]["predictions"]
        s2 = post(c, j["result"]["session"]["recipe"]).json()                     # reload from the recipe
        assert wait(c, s2["job_id"])["state"] == "done"
        again = wait(c, timeline(c, s2["session_id"], taus).json()["job_id"])["result"]["predictions"]
    assert [sha(e["result"]) for e in first] == [sha(e["result"]) for e in again]
    recs = [a for a in audit_records(tmp_path / "audit.jsonl")
            if a["event"] == "prediction" and a["session_id"] == s["session_id"]]
    assert len(recs) == len(taus)
    m = rm.load_manifest()
    for rel in ("data/raw/ait_ads/russellmitchell_wazuh.json", "data/raw/ait_ads/russellmitchell_aminer.json",
                "data/raw/server_configs/russellmitchell.yaml"):
        assert rm.verify_file(m, rel)["sha256"] == recs[0]["files_sha256"][os.path.basename(rel)]
    frame = ra.read_raw_alerts(ra.RawSource.for_scenario("russellmitchell"), ra.load_roles("russellmitchell")).alerts
    p = Predictor.load(fold=recs[0]["model_key"].split(":", 1)[1])
    for rec, e in zip(recs, first):
        offline = p.predict(frame, tau=rec["tau_epoch"]).to_dict()
        _semantic_equal(offline, e["result"])
        assert sha(offline) == rec["result_sha256"], "semantic match but byte mismatch"
