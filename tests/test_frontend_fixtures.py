"""Stage 4.8 contract fixtures (design §22): recorded backend responses that the dashboard's fixture mode and the JS
unit tests read. This test re-records them from the live backend app (synthetic data tree + real models) and asserts
that the committed fixtures still have exactly the same KEY STRUCTURE, so an API change breaks a test instead of the
page. Volatile values (instance and session ids, timestamps) are normalised to stable placeholders.

Re-write the fixtures:  FRONTEND_FIXTURES_WRITE=1 python -m pytest -q tests/test_frontend_fixtures.py
"""
import json
import os
import re
import threading

import pytest

from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT
from src.predict import artifacts as art
from tests.test_backend_sessions import SC, client, make_root, post, session, settings, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
FIXTURES = os.path.join(ROOT, "app", "test", "fixtures")
ISO = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00")
INSTANCE = "Fx7Tq2Lm"


def record(tmp_path_factory):
    """(index, files): every response the Sessions screen reads, in the states it must show."""
    root = tmp_path_factory.mktemp("data")
    make_root(root, bad_line_in=SC[6])
    app = create_app(settings(tmp_path_factory.mktemp("audit"), max_sessions=64, max_queued_jobs=64),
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
            get = lambda path: (path, c.get(f"/api/v1{path}"))
            for path, r in [get("/status"), get("/scenarios"), get("/sessions")] + \
                    [get(f"/sessions/{s['session_id']}") for s in (ready, final, failed, queued)] + \
                    [get(f"/sessions/{gone['session_id']}"), get(f"/sessions/{app.state.instance_id}.{'A' * 22}")]:
                out[path] = (r.status_code, r.json())
        finally:
            gate.set()
        wait(c, queued["job_id"])
        inst = app.state.instance_id
    roles = {"ready": ready, "final": final, "failed": failed, "deleted": gone, "queued": queued}
    ids = [(v["session_id"], f"session-{k}") for k, v in roles.items()] + \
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


def name_of(path):
    return path.strip("/").replace("/", "_").replace(".", "_") + ".json"


def structure(o):
    if isinstance(o, dict):
        return {k: structure(v) for k, v in sorted(o.items())}
    if isinstance(o, list):
        return [structure(o[0])] if o else []
    return type(o).__name__ if o is not None else "null"


def test_fixtures_match_the_live_api(tmp_path_factory):
    rec = record(tmp_path_factory)
    index = {f"GET {p}": {"file": name_of(p), "status": s} for p, (s, _) in rec.items()}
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
    states = {s["state"] for s in listing["sessions"]}
    assert {"ready", "failed", "queued"} <= states
    assert any(s["model"]["in_sample"] for s in listing["sessions"])
    assert listing["tombstones"] and listing["tombstones"][0]["state"] == "closed"
    raw = json.dumps(listing)
    assert not re.search(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", raw)      # no IPs in fixtures
