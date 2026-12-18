"""Phase 11 M0 (R-1): the prediction service enforces the model's documented preconditions before any model call.

The model (MODEL_CARD.md) is valid only while an attack step is in progress and is not an attack detector. Labels are
never read at prediction time, so the request must DECLARE the precondition (who declares it is recorded); without it,
or with attack_step_in_progress false, the request is refused with 422 and the model is never called. With less
alert history before tau than the model's recency horizon (7,200 s) the result is status "refused", again without a
model call. Invalid declarations are 400. Causal cut-off, determinism and the predictor output are unchanged when the
preconditions hold.
"""
import contextlib
import json
import os

import numpy as np
import pytest

from src.backend import service
from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT
from src.predict import artifacts as art
from src.predict.predictor import Predictor
from tests.test_backend_sessions import DECL, JSON, SC, client, err, make_root, session, settings, stored, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
needs_raw = pytest.mark.skipif(not os.path.isfile(os.path.join(ROOT, rm.ZIP)), reason="data/raw not present")


def post(c, sid, what, body):
    return c.post(f"/api/v1/sessions/{sid}/{what}", content=json.dumps(body), headers=JSON)


def audit(path):
    with open(path) as fh:
        return [json.loads(l) for l in fh]


@pytest.fixture(scope="module")
def world(tmp_path_factory):
    """Two apps on the same synthetic data: "gate" with the PRODUCTION history gate (min_history_s=None) and "open"
    with it relaxed (0). Values: (client, app, audit path)."""
    root = tmp_path_factory.mktemp("data")
    manifest = str(make_root(root))
    with contextlib.ExitStack() as stack:
        out = {}
        for name, mh in (("gate", None), ("open", 0)):
            tmp = tmp_path_factory.mktemp(name)
            app = create_app(settings(tmp, max_sessions=64, max_queued_jobs=64, min_history_s=mh),
                             manifest_path=manifest, data_root=str(root))
            out[name] = (stack.enter_context(client(app)), app, tmp / "audit.jsonl")
        yield out


@pytest.fixture
def calls(monkeypatch):
    """Counts real model calls (Predictor.predict) made while a test runs."""
    n = [0]
    real = Predictor.predict

    def counted(self, *a, **k):
        n[0] += 1
        return real(self, *a, **k)
    monkeypatch.setattr(Predictor, "predict", counted)
    return n


def ready(w):
    """A fresh ready session for SC[0]: (client, app, audit path, session id, frame)."""
    c, app, log = w
    s, j = session(c, SC[0])
    assert j["state"] == "done"
    return c, app, log, s["session_id"], stored(app, s["session_id"]).alerts


# --- the declaration ---------------------------------------------------------------------------------------------

def test_a_request_without_the_declaration_is_refused_and_the_model_is_never_called(world, calls):
    c, app, log, sid, frame = ready(world["open"])
    tau = float(frame.t.iloc[-1]) + 5
    before = len([a for a in audit(log) if a["event"] == "prediction"])
    for what, body in (("predictions", {"tau": tau}), ("predictions", {}), ("timelines", {"taus": [tau]})):
        e = err(post(c, sid, what, body), 422, "precondition_not_declared")
        assert "attack step is in progress" in e["message"]
    assert calls[0] == 0
    assert len([a for a in audit(log) if a["event"] == "prediction"]) == before          # nothing predicted


def test_a_declaration_that_no_attack_step_is_in_progress_is_refused(world, calls):
    c, app, _, sid, frame = ready(world["open"])
    no = {**DECL, "attack_step_in_progress": False}
    for what, body in (("predictions", {"tau": float(frame.t.iloc[-1]) + 5, "precondition": no}),
                       ("timelines", {"taus": [float(frame.t.iloc[-1]) + 5], "precondition": no})):
        e = err(post(c, sid, what, body), 422, "precondition_not_met")
        assert "not an attack detector" in e["message"]
    assert calls[0] == 0


@pytest.mark.parametrize("decl", [None, True, "yes", [], {}, {"attack_step_in_progress": True},
                                  {"declared_by": "analyst"}, {**DECL, "declared_by": "model"},
                                  {**DECL, "attack_step_in_progress": 1}, {**DECL, "note": "x"}])
def test_an_invalid_declaration_is_a_400_and_the_model_is_never_called(world, calls, decl):
    c, app, _, sid, frame = ready(world["open"])
    err(post(c, sid, "predictions", {"tau": float(frame.t.iloc[-1]) + 5, "precondition": decl}), 400, "invalid_request")
    err(post(c, sid, "timelines", {"taus": [float(frame.t.iloc[-1]) + 5], "precondition": decl}), 400,
        "invalid_request")
    assert calls[0] == 0


def test_a_declared_prediction_is_unchanged_and_records_who_declared_it(world):
    c, app, log, sid, frame = ready(world["open"])
    p = app.state.models.predictors[f"fold:{SC[0]}"]
    tau = float(frame.t.iloc[-1]) + 5
    for who in ("analyst", "orchestrator"):
        d = {"attack_step_in_progress": True, "declared_by": who}
        a = post(c, sid, "predictions", {"tau": tau, "precondition": d}).json()
        b = post(c, sid, "predictions", {"precondition": d, "tau": tau}).json()                 # key order irrelevant
        assert a["precondition_declaration"] == d and a["result"] == b["result"]               # deterministic
        assert a["result"] == p.predict(frame, tau=tau).to_dict()                              # the model, unchanged
        rec = [x for x in audit(log) if x["event"] == "prediction" and x["request_id"] == a["request_id"]]
        assert rec and rec[0]["precondition_declaration"] == d


# --- the history gate (production default: the model's recency horizon) -------------------------------------------

def test_too_little_history_is_refused_without_a_model_call_at_the_production_default(world, calls):
    c, app, log, sid, frame = ready(world["gate"])
    p = app.state.models.predictors[f"fold:{SC[0]}"]
    assert app.state.runtime.settings.min_history_s is None and p.recency_s == 7200
    t = np.sort(frame.t.to_numpy(float))
    assert t[-1] - t[0] < 7200                                    # the synthetic scenario spans about two minutes
    tau = float(t[-1]) + 5
    env = post(c, sid, "predictions", {"tau": tau, "precondition": DECL}).json()
    r = env["result"]
    assert r["status"] == "refused" and r["prediction"] is None and r["distribution"] is None
    assert r["confidence"] is None and r["consistency"] is None
    assert r["warnings"][0]["code"] == "backend.insufficient_history" and "No prediction was made" in r["warnings"][0]["message"]
    assert r["evidence"] == {"alerts_before_tau": len(t), "history_span_s": tau - t[0], "required_history_s": 7200,
                             "ignored_future_alerts": 0}
    assert r["tau_epoch"] == tau and r["precondition"] == p.predict(frame, tau=tau).precondition
    assert set(r) == set(p.predict(frame, tau=tau).to_dict())     # the predictor's result shape
    calls[0] -= 2                                                 # the two reference calls just above
    assert calls[0] == 0
    rec = [x for x in audit(log) if x["event"] == "prediction" and x["request_id"] == env["request_id"]]
    assert rec[0]["status"] == "refused" and rec[0]["predicted"] == {} and rec[0]["precondition_declaration"] == DECL


def test_a_timeline_refuses_per_tau_and_still_completes(world, calls):
    c, app, _, sid, frame = ready(world["gate"])
    taus = [float(frame.t.iloc[0]), float(frame.t.iloc[3]), float(frame.t.iloc[-1]) + 5]
    j = wait(c, post(c, sid, "timelines", {"taus": taus, "precondition": DECL}).json()["job_id"])
    assert j["state"] == "done"
    st = [e["result"]["status"] for e in j["result"]["predictions"]]
    assert st == ["abstained", "refused", "refused"]               # nothing before the first alert: no_evidence, as before
    assert calls[0] == 1                                           # only the no-evidence abstention reaches the predictor


def test_the_gate_boundary_is_exact_and_causal(world):
    c, app, _, sid, frame = ready(world["open"])
    p = app.state.models.predictors[f"fold:{SC[0]}"]
    t = np.sort(frame.t.to_numpy(float))
    tau = float(t[3])                                              # alerts 3.. are at or after tau (future)
    span = tau - t[0]
    times = service.alert_times(frame)
    assert service.refusal(p, times, tau, span) is None                         # exactly the horizon: allowed
    r = service.refusal(p, times, tau, np.nextafter(span, np.inf))              # just over: refused
    assert r["status"] == "refused" and r["evidence"]["ignored_future_alerts"] == len(t) - 3
    past = service.alert_times(frame[frame.t < tau])                            # future alerts never change the decision
    assert service.refusal(p, past, tau, np.nextafter(span, np.inf))["evidence"]["history_span_s"] == span
    assert service.refusal(p, times, None, 0) is None
    with pytest.raises(Exception, match="tau"):
        service.refusal(p, times, "yesterday", 0)                               # invalid input: the predictor's error


# --- the reproduction from the Phase 11 audit (§2.1) ---------------------------------------------------------------

@needs_raw
def test_r1_reproduction_on_russellmitchell(tmp_path, calls):
    """The audit's request at 1/4 of the recording (51 h before the first attack step) got service_scans at 0.862.
    The same request is now refused; declared, it passes the history gate (the gate is about history, not labels)."""
    app = create_app(settings(tmp_path, min_history_s=None))
    with client(app) as c:
        s, j = session(c, "russellmitchell")
        assert j["state"] == "done"
        sid = s["session_id"]
        err(post(c, sid, "predictions", {"tau": 1642809289}), 422, "precondition_not_declared")
        err(post(c, sid, "predictions", {"tau": 1642809289, "precondition": {**DECL, "attack_step_in_progress": False}}),
            422, "precondition_not_met")
        assert calls[0] == 0
        first = float(stored(app, sid).alerts.t.min())
        r = post(c, sid, "predictions", {"tau": first + 3600, "precondition": DECL}).json()["result"]
        assert r["status"] == "refused" and r["evidence"]["history_span_s"] == 3600 and calls[0] == 0
        c.delete(f"/api/v1/sessions/{sid}")
