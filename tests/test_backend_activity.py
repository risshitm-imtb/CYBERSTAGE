"""Stage 4.8.0: GET /api/v1/sessions/{sid}/activity -- the Stage 4.6 rev 2 endpoint 9 that was never implemented.

Contract (reports/stage4_8_frontend_design.md §3.3): bin_s required, integer 60..86400; t0 = floor(t_first/bin_s)*bin_s;
half-open bins [t0 + i*bin_s, t0 + (i+1)*bin_s); the last bin contains t_last; zero bins listed; at most
max_activity_bins (2000) bins, else 400 invalid_request with the exact minimum bin_s. Counts come from the session's
de-duplicated alert frame (t and source only).
"""
import json
import math
import os
import re
import threading
import time

import numpy as np
import pandas as pd
import pytest

from src.backend import service
from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT
from src.predict import artifacts as art
from src.sequence.bins import SOURCES
from tests.test_backend_sessions import DECL, SC, client, err, make_root, post, session, settings, stored, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
IPV4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")


def frame(ts, sources):
    return pd.DataFrame({"t": np.asarray(ts, dtype=float), "source": list(sources),
                         "alert_type": "W:1", "host_role": "webserver"}).sort_values("t", kind="stable")


def reference_counts(f, bin_s):
    """Independent recomputation with numpy.histogram on explicit UTC-aligned edges."""
    t_first, t_last = f.t.iloc[0], f.t.iloc[-1]
    t0 = math.floor(t_first / bin_s) * bin_s
    n = int((t_last - t0) // bin_s) + 1
    edges = t0 + bin_s * np.arange(n + 1)
    return t0, n, {s: np.histogram(f.t[f.source == s], bins=edges)[0].tolist() for s in SOURCES}


# --- the computation -----------------------------------------------------------------------------------------------

@pytest.mark.parametrize("bin_s", [60, 61, 300, 3599, 86400])
def test_bins_equal_an_independent_histogram(bin_s):
    rng = np.random.default_rng(7)
    t = 1_642_990_000.123 + np.sort(rng.uniform(0, 3 * 86400, 5000))
    f = frame(t, rng.choice(SOURCES, 5000))
    out = service.activity(f, bin_s, 10_000, "sid")            # cap raised here: this test checks the counting only
    t0, n, ref = reference_counts(f, bin_s)
    assert (out["t0"], out["n_bins"], out["bin_s"], out["sources"]) == (t0, n, bin_s, list(SOURCES))
    assert [b["t_start"] for b in out["bins"]] == [t0 + i * bin_s for i in range(n)]
    for s in SOURCES:
        assert [b[s] for b in out["bins"]] == ref[s]
    assert sum(b[s] for b in out["bins"] for s in SOURCES) == len(f)


def test_alignment_half_open_edges_and_last_bin():
    t0 = 1_642_990_200.0                                       # a multiple of 600
    assert t0 % 600 == 0
    f = frame([t0 + 1, t0 + 600, t0 + 1199.999999, t0 + 1800, t0 + 1800], ["wazuh", "suricata", "aminer", "wazuh",
                                                                           "aminer"])
    out = service.activity(f, 600, 2000, "sid")
    assert out["t0"] == t0 and out["n_bins"] == 4
    assert [(b["wazuh"], b["suricata"], b["aminer"]) for b in out["bins"]] == [(1, 0, 0), (0, 1, 1), (0, 0, 0),
                                                                                (1, 0, 1)]
    # an alert exactly on an edge lands in the later bin; the empty third bin is listed with zeros; t_last is in the last
    assert all(isinstance(b[s], int) for b in out["bins"] for s in SOURCES)


def test_t0_is_utc_aligned_below_t_first():
    f = frame([1_642_990_123.5, 1_642_990_999.0], ["wazuh", "aminer"])
    for b in (60, 300, 7200):
        out = service.activity(f, b, 2000, "sid")
        assert out["t0"] % b == 0 and out["t0"] <= 1_642_990_123.5 < out["t0"] + b


def test_empty_frame():
    out = service.activity(frame([], []), 300, 2000, "sid")
    assert out == {"session_id": "sid", "bin_s": 300, "t0": None, "n_bins": 0, "sources": list(SOURCES), "bins": []}


def _brute_min(t_first, t_last, cap):
    for b in range(60, 86401):
        if service.n_bins(t_first, t_last, b) <= cap:
            return b
    return None


@pytest.mark.parametrize("t_first,span,cap", [(1_642_990_000.0, 344_520.0, 2000), (1_642_990_050.0, 1000.0, 10),
                                              (1_642_993_260.0, 3 * 86400 + 17.0, 1000), (1_600_000_013.0, 600.0, 1)])
def test_min_bin_s_is_exact(t_first, span, cap):
    m = service.min_bin_s(t_first, t_first + span, cap)
    assert m == _brute_min(t_first, t_first + span, cap)
    assert service.n_bins(t_first, t_first + span, m) <= cap
    if m > 60:
        assert service.n_bins(t_first, t_first + span, m - 1) > cap


def test_alignment_can_make_the_start_value_fail():
    t_first, span, cap = 1_642_990_050.0, 1000.0, 10           # ceil(span / cap) = 100, but t0 = t_first - 50
    start = max(60, math.ceil(span / cap))
    assert service.n_bins(t_first, t_first + span, start) == cap + 1
    assert service.min_bin_s(t_first, t_first + span, cap) > start


def test_too_many_bins_reports_the_exact_minimum():
    f = frame([1_642_990_050.0, 1_642_991_050.0], ["wazuh", "aminer"])
    with pytest.raises(service.RequestError) as e:
        service.activity(f, 60, 10, "sid")
    assert e.value.status == 400 and e.value.code == "invalid_request"
    assert e.value.details == {"n_bins": service.n_bins(1_642_990_050.0, 1_642_991_050.0, 60),
                               "min_bin_s": _brute_min(1_642_990_050.0, 1_642_991_050.0, 10), "max_bins": 10}
    assert "use bin_s >=" in str(e.value)


def test_no_bin_size_fits_gives_null_minimum():
    assert service.min_bin_s(0.0, 2000 * 86400.0 * 2, 2000) is None


# --- the endpoint --------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def env(tmp_path_factory):
    root = tmp_path_factory.mktemp("data")
    make_root(root, bad_line_in=SC[6])
    app = create_app(settings(tmp_path_factory.mktemp("audit"), max_sessions=64, max_queued_jobs=64),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    with client(app) as c:
        yield c, app, root


def act(c, sid, query):
    return c.get(f"/api/v1/sessions/{sid}/activity{query}")


def test_endpoint_returns_the_contract_and_sums_to_the_session(env):
    c, app, _ = env
    s, _ = session(c, SC[0])
    r = act(c, s["session_id"], "?bin_s=60")
    assert r.status_code == 200, r.text
    out = r.json()
    assert set(out) == {"session_id", "bin_s", "t0", "n_bins", "sources", "bins"}
    v = c.get(f"/api/v1/sessions/{s['session_id']}").json()
    assert out["session_id"] == s["session_id"] and out["sources"] == list(SOURCES) and len(out["bins"]) == out["n_bins"]
    assert sum(b[x] for b in out["bins"] for x in SOURCES) == v["data"]["alerts"]
    assert {x: sum(b[x] for b in out["bins"]) for x in SOURCES} == v["data"]["alerts_by_source"]
    f = stored(app, s["session_id"]).alerts
    t0, n, ref = reference_counts(f, 60)
    assert (out["t0"], out["n_bins"]) == (t0, n) and all([b[x] for b in out["bins"]] == ref[x] for x in SOURCES)
    assert not IPV4.search(r.text)


@pytest.mark.parametrize("query", ["", "?bin_s=59", "?bin_s=86401", "?bin_s=60&bin_s=60", "?bin_s=60.0",
                                   "?bin_s=abc", "?bin_s=-60", "?bin_s=1e3", "?bin_s=", "?bin_s=60&x=1", "?x=60",
                                   "?bin_s=000060000"])
def test_invalid_queries_are_rejected(env, query):
    c, _, _ = env
    s, _ = session(c, SC[0])
    err(act(c, s["session_id"], query), 400, "invalid_request")


@pytest.mark.parametrize("b", [60, 86400])
def test_bin_size_limits_are_inclusive(env, b):
    c, _, _ = env
    s, _ = session(c, SC[0])
    assert act(c, s["session_id"], f"?bin_s={b}").status_code == 200


def test_too_many_bins_through_the_api(tmp_path, env):
    root = env[2]
    app = create_app(settings(tmp_path, max_activity_bins=2), manifest_path=str(root / rm.MANIFEST_PATH),
                     data_root=str(root))
    with client(app) as c:
        s, _ = session(c, SC[0])
        f = stored(app, s["session_id"]).alerts
        e = err(act(c, s["session_id"], "?bin_s=60"), 400, "invalid_request")
        t_first, t_last = f.t.iloc[0], f.t.iloc[-1]
        assert e["details"] == {"n_bins": service.n_bins(t_first, t_last, 60),
                                "min_bin_s": _brute_min(t_first, t_last, 2), "max_bins": 2}
        assert act(c, s["session_id"], f"?bin_s={e['details']['min_bin_s']}").status_code == 200


def test_session_states_and_ids(env):
    c, app, _ = env
    inst = app.state.instance_id
    err(act(c, f"{inst}.{'A' * 22}", "?bin_s=60"), 404, "session_not_found")
    err(act(c, "nope", "?bin_s=60"), 400, "invalid_request")
    failed, _ = session(c, SC[6])
    err(act(c, failed["session_id"], "?bin_s=60"), 409, "session_failed")
    s, _ = session(c, SC[0])
    c.delete(f"/api/v1/sessions/{s['session_id']}")
    err(act(c, s["session_id"], "?bin_s=60"), 410, "session_closed")
    gate = threading.Event()
    app.state.sessions.executor.submit(gate.wait)
    try:
        q = post(c, {"scenario": SC[1]}).json()
        err(act(c, q["session_id"], "?bin_s=60"), 409, "session_not_ready")
    finally:
        gate.set()
    wait(c, q["job_id"])


def test_activity_refreshes_the_session_ttl(env):
    c, app, _ = env
    st = app.state.sessions
    s, _ = session(c, SC[0])
    now = [time.time()]
    st.clock = lambda: now[0]
    try:
        now[0] += st.s.idle_ttl_s - 10
        assert act(c, s["session_id"], "?bin_s=60").status_code == 200       # refreshes last_used
        now[0] += st.s.idle_ttl_s - 10
        assert act(c, s["session_id"], "?bin_s=60").status_code == 200
    finally:
        st.clock = time.time


def test_activity_does_not_change_predictions(env):
    c, app, _ = env
    s, _ = session(c, SC[0])
    sid, body = s["session_id"], json.dumps({"tau": 1.7e9, "precondition": DECL})
    before = c.post(f"/api/v1/sessions/{sid}/predictions", content=body, headers={"content-type": "application/json"})
    act(c, sid, "?bin_s=60")
    after = c.post(f"/api/v1/sessions/{sid}/predictions", content=body, headers={"content-type": "application/json"})
    assert before.json()["result"] == after.json()["result"]


# --- real data -------------------------------------------------------------------------------------------------

@pytest.mark.skipif(not os.path.isfile(os.path.join(ROOT, rm.ZIP)), reason="data/raw not present")
def test_real_russellmitchell_at_300_s(tmp_path):
    app = create_app(settings(tmp_path))
    with client(app) as c:
        s, j = session(c, "russellmitchell")
        assert j["state"] == "done"
        out = act(c, s["session_id"], "?bin_s=300").json()
        data = c.get(f"/api/v1/sessions/{s['session_id']}").json()["data"]
        f = stored(app, s["session_id"]).alerts
        t0, n, ref = reference_counts(f, 300)
        assert (out["t0"], out["n_bins"]) == (t0, n) and n <= 2000
        assert {x: sum(b[x] for b in out["bins"]) for x in SOURCES} == data["alerts_by_source"]
        assert all([b[x] for b in out["bins"]] == ref[x] for x in SOURCES)
        e = err(act(c, s["session_id"], "?bin_s=60"), 400, "invalid_request")
        assert e["details"]["min_bin_s"] == _brute_min(data["t_first"], data["t_last"], 2000)
