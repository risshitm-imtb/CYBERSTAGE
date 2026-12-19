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
import time

import pytest

from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT
from src.predict import artifacts as art
from tests.test_backend_overlay import LABELS
from tests.test_backend_sessions import DECL, JSON, SC, client, make_root, post, session, settings, wait
from tests.test_range import event as range_event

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


# Phase 12: the Live Cyber-Range page in fixture mode. The events go through the real ingest listener and spool and are
# read back by the real API routes; every description starts with "FIXTURE ·" so a screenshot cannot pass for lab data.
RANGE_GETS = ("/range/status", "/range/events?after=0&limit=200")
RANGE_T0 = 1765198790.0          # 2026-12-08T12:59:50Z, just before the fixture clock (config.js FIXTURE_NOW_MS)


def range_feed(tmp_path_factory):
    import ipaddress
    from starlette.testclient import TestClient
    from src.range import auth
    from src.range.config import RangeConfig
    from src.range.ingest import EVENTS_PATH, IngestApp
    from src.range.spool import Spool
    d = tmp_path_factory.mktemp("range")
    cfg = RangeConfig(enabled=True, bind_host="127.0.0.1", allowed_sources=("127.0.0.2",), spool_dir=str(d / "spool"))
    key = b"\x07" * 32
    ingest = IngestApp(cfg, key, Spool(cfg.spool_dir, cfg.spool_max_bytes), [ipaddress.ip_network("127.0.0.2/32")],
                       bind="127.0.0.1:8765")
    # host names only: no fixture holds an IP address (test_fixtures_cover_every_session_state_the_screen_shows)
    att, web = {"ip": None, "port": 51514, "host": "lab-att"}, {"ip": None, "port": 80, "host": "lab-web"}
    nmap = dict(description="FIXTURE · ET SCAN Nmap Scripting Engine User-Agent Detected", sensor_id="lab-web/suricata",
                src=att, dst=web)
    events = [range_event(0, t=RANGE_T0, **nmap), range_event(1, t=RANGE_T0 + 2, **nmap),
              range_event(2, t=RANGE_T0 + 5, sensor="wazuh", event_type="W:5710", severity=5, severity_scale="wazuh_level",
                          sensor_id="lab-mgr/wazuh", src=att, dst=None,
                          description="FIXTURE · sshd: Attempt to login using a non-existent user"),
              range_event(3, t=RANGE_T0 + 6, sensor="zeek", kind="observation", event_type="Z:conn", severity=None,
                          severity_scale=None, sensor_id="lab-web/zeek", src=att, dst=dict(web, port=22),
                          description="FIXTURE · Zeek conn: tcp ssh S0"),
              range_event(4, t=RANGE_T0 + 8, sensor="suricata", kind="health", event_type="suricata:stats", severity=None,
                          severity_scale=None, src=None, dst=None, host=None, sensor_id="lab-web/suricata",
                          description="FIXTURE · Suricata statistics record (sensor alive)")]
    body = json.dumps({"schema": "cyberstage.range.batch.v1", "sender": "fixture-sender", "events": events}).encode()
    ts = str(int(time.time()))
    c = TestClient(ingest, client=("127.0.0.2", 50000))
    c.__enter__()                                                # lifespan: the heartbeat runs while recording
    r = c.post(EVENTS_PATH, content=body, headers={"content-type": "application/json", auth.HEADER_TS: ts,
                                                   auth.HEADER_SIG: auth.signature(key, ts, body)})
    assert r.status_code == 200 and r.json()["accepted"] == len(events), r.text
    path = d / "range.yaml"
    path.write_text(json.dumps({"enabled": True, "ingest": {"bind_host": "127.0.0.1", "allowed_sources": ["127.0.0.2"]},
                                "spool": {"dir": cfg.spool_dir}}))
    return str(path), c


def record(tmp_path_factory):
    """Every response the Sessions, Replay and Model screens read, in the states they must show. Keys are
    "GET <path>" or "POST <path> <body>" (fixture mode replays a POST only for the exact recorded body)."""
    root = tmp_path_factory.mktemp("data")
    make_root(root, bad_line_in=SC[6], labels=LABELS)              # the overlay test's synthetic reference steps
    range_config, ingest = range_feed(tmp_path_factory)
    app = create_app(settings(tmp_path_factory.mktemp("audit"), max_sessions=64, max_queued_jobs=64,
                              evaluation_overlay=True),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root), range_config=range_config)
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
            send(f"/sessions/{sid}/predictions", {"tau": math.floor(data["t_last"]) + 1, "precondition": DECL})
            if s is ready:
                send(f"/sessions/{sid}/predictions", {"tau": math.floor(data["t_first"]), "precondition": DECL})
                gate = threading.Event()
                app.state.sessions.executor.submit(gate.wait)
                try:
                    timeline = send(f"/sessions/{sid}/timelines", {"taus": tau_grid(data), "precondition": DECL})
                finally:
                    gate.set()
                wait(c, timeline["job_id"])
                k, r = get(f"/jobs/{timeline['job_id']}")
                out[k] = (r.status_code, r.json())
        for sc in (SC[0], SC[1]):
            k, r = get(f"/reference/{sc}")
            out[k] = (r.status_code, r.json())
        for p in RANGE_GETS:                                       # loopback stand-ins -> placeholders, not addresses
            k, r = get(p)
            text = json.dumps(r.json()).replace("127.0.0.1", "mac-lan-address").replace("127.0.0.2", "windows-laptop-address")
            out[k] = (r.status_code, json.loads(text))
        ingest.__exit__(None, None, None)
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
    "received_utc": "2026-12-08T13:00:26.000+00:00", "last_batch_utc": "2026-12-08T13:00:26.000+00:00",
    "heartbeat_utc": "2026-12-08T13:00:28.000+00:00", "received_epoch": 1765198826.0, "age_s": 4.0,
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
    raw_all = "".join(open(os.path.join(d, f)).read() for d, _, fs in sorted(os.walk(FIXTURES)) for f in sorted(fs))
    assert not re.search(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", raw_all)  # no IPs in any fixture
    states = {s["state"] for s in listing["sessions"]}
    assert {"ready", "failed", "queued"} <= states
    assert any(s["model"]["in_sample"] for s in listing["sessions"])
    assert listing["tombstones"] and listing["tombstones"][0]["state"] == "closed"
    raw = json.dumps(listing)
    assert not re.search(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", raw)      # no IPs in fixtures


# --- Stage 4.8.4: state fixtures (design §17, §23.5) -------------------------------------------------------------
# Fixture mode with "&state=<name>" overlays these responses on the main fixtures, so every §17 state can be rendered
# and screenshotted without a backend. Bodies are recorded from the live app wherever the state can be produced there;
# "paired" marks a recorded body served for a request that cannot itself produce it (documented in the 4.8.4 report),
# and client states (no response at all) are marked as such.
READY = f"/sessions/{INSTANCE}.{'session-ready':_<22}"
JOB = f"/jobs/{INSTANCE}.{'job-timeline':_<22}"
REPLAY = f"#/replay/{INSTANCE}.{'session-ready':_<22}"     # the route a Replay state opens
RESTARTED = "Rs7Tq2Lm"                                         # the "new" instance in restart states


class _Boom(dict):
    def values(self):
        raise RuntimeError("forced failure for the internal_error fixture")


def _norm(body, pairs):
    text = json.dumps(body, sort_keys=True)
    for real, fake in pairs:
        text = text.replace(real, fake)
    return _fix(json.loads(text))


def record_states(tmp_path_factory):
    root = tmp_path_factory.mktemp("states")
    make_root(root, labels=LABELS)
    bad = tmp_path_factory.mktemp("states_bad_labels")
    make_root(bad, labels=LABELS)
    (bad / rm.LABELS).write_bytes(LABELS + b"fox,dirb,1,2\n")      # labels.csv no longer matches the trusted manifest

    def app_for(data=root, models_dir=None, **kw):
        kw.setdefault("evaluation_overlay", True)
        return create_app(settings(tmp_path_factory.mktemp("audit"), **kw), models_dir=models_dir,
                          manifest_path=str(data / rm.MANIFEST_PATH), data_root=str(data))

    def ready(c):
        s, _ = session(c, SC[0])
        return s["session_id"], c.get(f"/api/v1/sessions/{s['session_id']}").json()["data"]

    def ids(app, sid=None, jid=None, extra=()):
        pairs = [(sid, f"{INSTANCE}.{'session-ready':_<22}")] if sid else []
        pairs += [(jid, f"{INSTANCE}.{'job-timeline':_<22}")] if jid else []
        return pairs + list(extra) + [(app.state.instance_id, INSTANCE)]

    def grid_key(data):
        return f"POST {READY}/timelines {body_key({'taus': tau_grid(data), 'precondition': DECL})}"

    rec, notes = {}, {}

    def put_state(name, route, note, entries):
        rec[name], notes[name] = entries, {"route": route, "note": note}

    # restart: session and timeline job of instance A, read from a new instance B on the same data
    a = app_for()
    with client(a) as c:
        sid, data = ready(c)
        jid = c.post(f"/api/v1/sessions/{sid}/timelines", content=body_key({"taus": tau_grid(data), "precondition": DECL}),
                     headers=JSON).json()["job_id"]
        wait(c, jid)
    b = app_for()
    with client(b) as c:
        pairs = ids(a, sid, jid, [(b.state.instance_id, RESTARTED)])
        put_state("session_lost_on_restart", REPLAY, "recorded: GET from a new server instance",
                  {f"GET {READY}": (410, _norm(c.get(f"/api/v1/sessions/{sid}").json(), pairs))})
        put_state("job_lost_on_restart", REPLAY, "recorded; click Run timeline",
                  {f"GET {JOB}": (410, _norm(c.get(f"/api/v1/jobs/{jid}").json(), pairs))})

    # expiry: the session store's clock moved 2 h on (past idle_ttl_s and job_result_ttl_s, inside tombstone_ttl_s)
    e = app_for()
    with client(e) as c:
        sid, data = ready(c)
        jid = c.post(f"/api/v1/sessions/{sid}/timelines", content=body_key({"taus": tau_grid(data), "precondition": DECL}),
                     headers=JSON).json()["job_id"]
        wait(c, jid)
        store = e.state.sessions
        real = store.clock
        store.clock = lambda: real() + 7200
        try:
            pairs = ids(e, sid, jid)
            put_state("job_expired", REPLAY, "recorded (clock +2 h); click Run timeline",
                      {f"GET {JOB}": (410, _norm(c.get(f"/api/v1/jobs/{jid}").json(), pairs))})
            put_state("session_expired", REPLAY, "recorded (clock +2 h)",
                      {f"GET {READY}": (410, _norm(c.get(f"/api/v1/sessions/{sid}").json(), pairs))})
        finally:
            store.clock = real

    # limits
    lim = app_for(max_sessions=1, max_queued_jobs=1)
    with client(lim) as c:
        sid, data = ready(c)
        start = {"scenario": SC[0], "model": "held_out", "on_error": "raise"}      # the Start form's default body
        r = post(c, start)
        put_state("session_limit", "#/sessions", "recorded (max_sessions 1); click Start on the first scenario",
                  {f"POST /sessions {body_key(start)}": (r.status_code, _norm(r.json(), ids(lim, sid)))})
        gate = threading.Event()
        lim.state.sessions.executor.submit(gate.wait)
        try:
            first = c.post(f"/api/v1/sessions/{sid}/timelines", content=body_key({"taus": tau_grid(data), "precondition": DECL}), headers=JSON)
            r = c.post(f"/api/v1/sessions/{sid}/timelines", content=body_key({"taus": tau_grid(data), "precondition": DECL}), headers=JSON)
        finally:
            gate.set()
        wait(c, first.json()["job_id"])
        put_state("job_queue_full", REPLAY, "recorded (max_queued_jobs 1); click Run timeline",
                  {grid_key(data): (r.status_code, _norm(r.json(), ids(lim, sid)))})
        r = c.post(f"/api/v1/sessions/{sid}/predictions", content=body_key({"tau": 0, "precondition": DECL}), headers=JSON)
        put_state("invalid_input", REPLAY,
                  "paired: the 422 recorded for tau 0, served for the default cut time (the page cannot send a bad tau)",
                  {f"POST {READY}/predictions {body_key({'tau': math.floor(data['t_last']) + 1, 'precondition': DECL})}":
                   (r.status_code, _norm(r.json(), ids(lim, sid)))})
        r = c.get("/api/v1/nope")
        put_state("programming_error", "#/model", "paired: the 404 of an unknown endpoint, served for GET /model",
                  {"GET /model": (r.status_code, _norm(r.json(), ids(lim)))})
        hdr = {"Origin": "http://localhost:5173"}
        put_state("origin_forbidden", "#/sessions", "recorded with Origin http://localhost:5173 (a real browser "
                  "sees no body: the 403 has no CORS headers, so the page reports unreachable plus the origin banner)",
                  {f"GET {p}": (403, _norm(c.get(f"/api/v1{p}", headers=hdr).json(), ids(lim)))
                   for p in ("/status", "/scenarios", "/sessions", "/model")})
        store = lim.state.sessions
        keep, store.sessions = store.sessions, _Boom(store.sessions)
        try:
            r = c.get("/api/v1/sessions")
        finally:
            store.sessions = keep
        put_state("internal_error", "#/sessions", "recorded: the session table raised during GET /sessions",
                  {"GET /sessions": (r.status_code, _norm(r.json(), ids(lim)))})

    # Phase 11 R-1: the production history gate (the model's 7,200 s recency horizon) refuses the 2-minute session
    gated = app_for(min_history_s=None)
    with client(gated) as c:
        sid, data = ready(c)
        body = body_key({"tau": math.floor(data["t_last"]) + 1, "precondition": DECL})
        r = c.post(f"/api/v1/sessions/{sid}/predictions", content=body, headers=JSON)
        assert r.json()["result"]["status"] == "refused"
        put_state("insufficient_history", REPLAY, "recorded with the production history gate (7,200 s): the 2-minute "
                  "synthetic session is refused (status refused, no model call); click Predict at τ",
                  {f"POST {READY}/predictions {body}": (r.status_code, _norm(r.json(), ids(gated, sid)))})

    off = app_for(evaluation_overlay=False)
    with client(off) as c:
        put_state("overlay_disabled", REPLAY, "recorded (evaluation_overlay false)",
                  {f"GET /reference/{SC[0]}": (503, _norm(c.get(f"/api/v1/reference/{SC[0]}").json(), ids(off)))})
    mis = app_for(data=bad)
    with client(mis) as c:
        put_state("overlay_integrity_mismatch", REPLAY, "recorded (labels.csv changed after the manifest)",
                  {f"GET /reference/{SC[0]}": (503, _norm(c.get(f"/api/v1/reference/{SC[0]}").json(), ids(mis)))})
    off = app_for()                                                # the committed configs/range_ingest.yaml: disabled
    with client(off) as c:
        put_state("range_disabled", "#/range", "recorded (enabled: false, the default)",
                  {f"GET {p}": (503, _norm(c.get(f"/api/v1{p}").json(), ids(off))) for p in RANGE_GETS})
    nomodels = tmp_path_factory.mktemp("no_models")
    nr = app_for(models_dir=str(nomodels))
    with client(nr) as c:
        got = {p: c.get(f"/api/v1{p}") for p in ("/status", "/scenarios", "/sessions", "/model")}
        put_state("not_ready", "#/model", "recorded (no model files)",
                  {f"GET {p}": (r.status_code, _norm(r.json(), ids(nr) + [(str(nomodels), "/tmp/no_models")]))
                   for p, r in got.items()})
    return rec, notes


CLIENT_STATES = {       # no response at all: what the browser reports (api.js client codes)
    "loading": ("#/sessions", "client: every request stays pending", {"*": {"client": "pending"}}),
    "unreachable": ("#/sessions", "client: every request fails to connect", {"*": {"client": "unreachable"}}),
    "stale": ("#/sessions", "client: the first load succeeds, then polls (the queued session's 1 s poll) cannot connect",
              {"GET /sessions": {"sequence": ["main", {"client": "unreachable"}]},
               "GET /status": {"sequence": ["main", {"client": "unreachable"}]},
               f"GET /sessions/{INSTANCE}.{'session-queued':_<22}": {"client": "unreachable"}}),
}


def state_file(state, key):
    return f"state_{state}__{name_of(key)}"


def test_state_fixtures_match_the_live_api(tmp_path_factory):
    rec, notes = record_states(tmp_path_factory)
    index = {name: {**notes[name], "entries": {k: {"file": state_file(name, k), "status": s}
                                               for k, (s, _) in entries.items()}}
             for name, entries in rec.items()}
    index.update({name: {"route": r, "note": n, "entries": e} for name, (r, n, e) in CLIENT_STATES.items()})
    index = dict(sorted(index.items()))
    sdir = os.path.join(FIXTURES, "states")
    if os.environ.get("FRONTEND_FIXTURES_WRITE") == "1":
        os.makedirs(sdir, exist_ok=True)
        for name, entries in rec.items():
            for k, (s, body) in entries.items():
                with open(os.path.join(sdir, state_file(name, k)), "w") as fh:
                    json.dump(body, fh, indent=2, sort_keys=True)
                    fh.write("\n")
        with open(os.path.join(FIXTURES, "states.json"), "w") as fh:
            json.dump(index, fh, indent=2, sort_keys=True)
            fh.write("\n")
    with open(os.path.join(FIXTURES, "states.json")) as fh:
        assert json.load(fh) == index
    for name, entries in rec.items():
        for k, (s, body) in entries.items():
            with open(os.path.join(sdir, state_file(name, k))) as fh:
                assert structure(json.load(fh)) == structure(body), (name, k)
            if s >= 400:
                assert body["error"]["code"] in (name, "not_found", "invalid_input", "internal_error", "not_ready",
                                                 "origin_forbidden"), (name, body)
    main = json.load(open(os.path.join(FIXTURES, "index.json")))
    for name, st in index.items():                             # every overlaid key is one the page really requests
        for k in st["entries"]:
            assert k == "*" or k in main or k.startswith("POST /sessions "), (name, k)
