"""Stage 4.8 contract fixtures (design §22): recorded backend responses that the dashboard's fixture mode and the JS
unit tests read. This test re-records them from the live backend app (synthetic data tree + real models) and asserts
that the committed fixtures still have exactly the same KEY STRUCTURE, so an API change breaks a test instead of the
page. Volatile values (instance and session ids, timestamps) are normalised to stable placeholders.

Re-write the fixtures:  FRONTEND_FIXTURES_WRITE=1 python -m pytest -q tests/test_frontend_fixtures.py
"""
import hashlib
import json
import math
import os
import re
import threading

import pytest

from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT
from src.predict import artifacts as art
from tests.test_backend_overlay import LABELS
from tests.test_backend_sessions import JSON, SC, client, make_root, post, session, settings, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
FIXTURES = os.path.join(ROOT, "app", "test", "fixtures")
ISO = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00")
INSTANCE = "Fx7Tq2Lm"


def tau_grid(data, n=200):
    """app/js/model/timeline.js tauGrid, step for step (JS Math.round == floor(x + 0.5) for these positive values)."""
    lo, hi = math.floor(data["t_first"]) + 1, math.floor(data["t_last"]) + 1
    if hi <= lo or n < 2:
        return [hi]
    out = []
    for i in range(n):
        t = math.floor(lo + (i * (hi - lo)) / (n - 1) + 0.5)
        if not out or t != out[-1]:
            out.append(t)
    return out


def body_key(body):
    return json.dumps(body, separators=(",", ":"))                # == JS JSON.stringify for these bodies


def record(tmp_path_factory):
    """Every response the Sessions, Replay and Model screens read, in the states they must show. Keys are
    "GET <path>" or "POST <path> <body>" (fixture mode replays a POST only for the exact recorded body)."""
    root = tmp_path_factory.mktemp("data")
    make_root(root, bad_line_in=SC[6], labels=LABELS)              # the overlay test's synthetic reference steps
    app = create_app(settings(tmp_path_factory.mktemp("audit"), max_sessions=64, max_queued_jobs=64,
                              evaluation_overlay=True),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    out = {}
    with client(app) as c:
        ready, _ = session(c, SC[0])                                   # held-out, ready
        final, _ = session(c, SC[1], model="final")                    # final model, in-sample
        failed, _ = session(c, SC[6])                                  # adapter_input_error
        gone, _ = session(c, SC[2])
        c.delete(f"/api/v1/sessions/{gone['session_id']}")             # -> tombstone
        gate = threading.Event()
        app.state.sessions.executor.submit(gate.wait)
        try:
            queued = post(c, {"scenario": SC[3]}).json()               # queued behind the busy worker
            get = lambda path: (f"GET {path}", c.get(f"/api/v1{path}"))
            for key, r in [get("/status"), get("/model"), get("/scenarios"), get("/sessions")] + \
                    [get(f"/sessions/{s['session_id']}") for s in (ready, final, failed, queued)] + \
                    [get(f"/sessions/{gone['session_id']}"), get(f"/sessions/{app.state.instance_id}.{'A' * 22}")]:
                out[key] = (r.status_code, r.json())
        finally:
            gate.set()
        wait(c, queued["job_id"])
        # Replay: activity at the bin size the page picks for these 2-minute spans, the prediction at the default
        # cut time (just after the last alert) and at Home (the first alert: abstains), the in-sample final model,
        # a timeline over the page's own grid (recorded queued: the worker is held), and the reference overlay.
        def send(path, body):
            r = c.post(f"/api/v1{path}", content=body_key(body), headers=JSON)
            out[f"POST {path} {body_key(body)}"] = (r.status_code, r.json())
            return r.json()
        for s in (ready, final):
            sid, data = s["session_id"], c.get(f"/api/v1/sessions/{s['session_id']}").json()["data"]
            k, r = get(f"/sessions/{sid}/activity?bin_s=60")
            out[k] = (r.status_code, r.json())
            send(f"/sessions/{sid}/predictions", {"tau": math.floor(data["t_last"]) + 1})
            if s is ready:
                send(f"/sessions/{sid}/predictions", {"tau": math.floor(data["t_first"])})
                gate = threading.Event()
                app.state.sessions.executor.submit(gate.wait)
                try:
                    timeline = send(f"/sessions/{sid}/timelines", {"taus": tau_grid(data)})
                finally:
                    gate.set()
                wait(c, timeline["job_id"])
                k, r = get(f"/jobs/{timeline['job_id']}")
                out[k] = (r.status_code, r.json())
        for sc in (SC[0], SC[1]):
            k, r = get(f"/reference/{sc}")
            out[k] = (r.status_code, r.json())
        inst = app.state.instance_id
    roles = {"ready": ready, "final": final, "failed": failed, "deleted": gone, "queued": queued, "timeline": timeline}
    ids = [(v["session_id"], f"session-{k}") for k, v in roles.items() if k != "timeline"] + \
          [(v["job_id"], f"job-{k}") for k, v in roles.items()] + [(f"{inst}.{'A' * 22}", "missing")]
    return normalise(out, inst, ids)


FIXED = {  # stable, plausible values per field (null stays null, so key structure and state are untouched)
    "started_utc": "2026-12-08T12:59:00.000+00:00", "created_utc": "2026-12-08T13:00:00.000+00:00",
    "ended_utc": "2026-12-08T13:00:03.000+00:00", "verified_utc": "2026-12-08T13:00:04.000+00:00",
    "last_used_utc": "2026-12-08T13:00:05.000+00:00", "expires_utc": "2026-12-08T14:00:05.000+00:00",
    "finished_utc": "2026-12-08T13:00:04.000+00:00", "request_id": "0f1c7e5a9b3d2c48",
    "seconds": 1.2, "load_seconds": 0.95,
    # the synthetic tree's zip embeds write times, so its manifest hash differs per recording
    "manifest_sha256": "5ee0" + "0" * 56 + "f1c7", "raw_data_manifest_sha256": "5ee0" + "0" * 56 + "f1c7",
}


def _fix(o):
    if isinstance(o, dict):
        return {k: (FIXED[k] if k in FIXED and v is not None
                    else ISO.sub(FIXED["ended_utc"], v) if k == "message" and isinstance(v, str) else _fix(v))
                for k, v in o.items()}
    if isinstance(o, list):
        return [_fix(v) for v in o]
    return o


def normalise(out, inst, ids):
    """Ids by role (stable across recordings), the instance id, then FIXED values for timing fields."""
    text = json.dumps(out, sort_keys=True)
    for real, label in ids:
        text = text.replace(real, f"{INSTANCE}.{label:_<22}")
    assert not re.search(re.escape(inst) + r"\.", text), "an id was not normalised"
    text = text.replace(inst, INSTANCE)
    out = json.loads(text)
    return {p: (st, _fix(body)) for p, (st, body) in out.items()}


def name_of(key):
    method, rest = key.split(" ", 1)
    path, _, body = rest.partition(" ")
    stem = path.strip("/").replace("/", "_").replace(".", "_").replace("?", "_").replace("=", "_")
    return (stem if method == "GET" else f"post_{stem}_{hashlib.sha256(body.encode()).hexdigest()[:8]}") + ".json"


def structure(o):
    if isinstance(o, dict):
        return {k: structure(v) for k, v in sorted(o.items())}
    if isinstance(o, list):
        return [structure(o[0])] if o else []
    return type(o).__name__ if o is not None else "null"


def test_fixtures_match_the_live_api(tmp_path_factory):
    rec = record(tmp_path_factory)
    index = {k: {"file": name_of(k), "status": s} for k, (s, _) in rec.items()}
    if os.environ.get("FRONTEND_FIXTURES_WRITE") == "1":
        os.makedirs(FIXTURES, exist_ok=True)
        for p, (s, body) in rec.items():
            with open(os.path.join(FIXTURES, name_of(p)), "w") as fh:
                json.dump(body, fh, indent=2, sort_keys=True)
                fh.write("\n")
        with open(os.path.join(FIXTURES, "index.json"), "w") as fh:
            json.dump(index, fh, indent=2, sort_keys=True)
            fh.write("\n")
    with open(os.path.join(FIXTURES, "index.json")) as fh:
        committed = json.load(fh)
    assert committed == index                                     # same requests, same status codes
    for p, (s, body) in rec.items():
        with open(os.path.join(FIXTURES, name_of(p))) as fh:
            assert structure(json.load(fh)) == structure(body), p


def test_fixtures_cover_every_session_state_the_screen_shows():
    with open(os.path.join(FIXTURES, "sessions.json")) as fh:
        listing = json.load(fh)
    raw_all = "".join(open(os.path.join(FIXTURES, f)).read() for f in sorted(os.listdir(FIXTURES)))
    assert not re.search(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", raw_all)  # no IPs in any fixture
    states = {s["state"] for s in listing["sessions"]}
    assert {"ready", "failed", "queued"} <= states
    assert any(s["model"]["in_sample"] for s in listing["sessions"])
    assert listing["tombstones"] and listing["tombstones"][0]["state"] == "closed"
    raw = json.dumps(listing)
    assert not re.search(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", raw)      # no IPs in fixtures
