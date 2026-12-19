"""Phase 12: live cyber-range telemetry (src/range). Disabled by default; the ingest listener's every refusal; the
read-only feed; the normalisers; the separation from the model; and a real loopback round trip through the sender."""
import ast
import dataclasses
import json
import os
import socket
import stat
import sys
import threading
import time

import pytest
from starlette.testclient import TestClient

from src.backend.app import create_app
from src.backend.settings import load_settings
from src.data.labels import ROOT
from src.range import auth, normalise, sender
from src.range.config import RangeConfig, RangeConfigError, check_listener, load_range_config
from src.range.ingest import EVENTS_PATH, HEALTH_PATH, IngestApp, build
from src.range.schema import BATCH_SCHEMA, EventError, validate_event
from src.range.spool import Spool, connection_state

WIN = "192.168.137.1"            # stands in for the Windows laptop in these tests only
NOW = 1_797_600_000.0


def event(i=0, **kw):
    e = {"event_id": f"test:{i}", "t": NOW - 10 + i, "sensor": "suricata", "kind": "detection",
         "event_type": "S:2024217", "severity": 2, "severity_scale": "suricata_priority",
         "src": {"ip": "10.66.0.10", "port": 51514, "host": "lab-att"},
         "dst": {"ip": "10.66.0.20", "port": 80, "host": "lab-web"}, "host": "lab-web",
         "description": "TEST EVENT: ET SCAN Nmap Scripting Engine User-Agent Detected"}
    e.update(kw)
    return e


def cfg_for(tmp_path, **kw):
    base = dict(enabled=True, bind_host="127.0.0.1", port=8765, allowed_sources=(WIN, "127.0.0.1"),
                key_file=str(tmp_path / "ingest.key"), spool_dir=str(tmp_path / "spool"))
    base.update(kw)
    return RangeConfig(**base)


@pytest.fixture
def world(tmp_path):
    cfg = cfg_for(tmp_path)
    auth.generate_key(cfg.key_file)
    key = auth.load_key(cfg.key_file)
    clock = {"t": NOW}
    app, _ = build(cfg)
    app.clock = lambda: clock["t"]
    return {"cfg": cfg, "key": key, "app": app, "clock": clock, "tmp": tmp_path}


def ingest_client(w, peer=WIN):
    return TestClient(w["app"], client=(peer, 50000), raise_server_exceptions=False)


def signed(w, body, ts=None, key=None):
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    ts = str(int(w["clock"]["t"] if ts is None else ts))
    return data, {"content-type": "application/json", auth.HEADER_TS: ts,
                  auth.HEADER_SIG: auth.signature(key or w["key"], ts, data)}


def send(c, w, events, **kw):
    data, h = signed(w, {"schema": BATCH_SCHEMA, "sender": "win-test", "events": events}, **kw)
    return c.post(EVENTS_PATH, content=data, headers=h)


def spool_lines(w):
    p = os.path.join(w["cfg"].spool_dir, "events.jsonl")
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else []


# ---- disabled by default ---------------------------------------------------------------------------------------

def test_the_committed_configuration_is_disabled_and_the_listener_refuses_to_start():
    cfg = load_range_config()
    assert cfg.enabled is False and cfg.bind_host is None and cfg.allowed_sources == ()
    with pytest.raises(RangeConfigError, match="disabled"):
        build(cfg)
    assert sender.main is not None and load_range_config(str(ROOT) + "/no/such/file.yaml") == RangeConfig()


def test_the_api_feed_is_503_range_disabled_by_default_and_other_routes_are_untouched(tmp_path):
    app = create_app(dataclasses.replace(load_settings(), audit_path=str(tmp_path / "a.jsonl")))
    c = TestClient(app, base_url="http://127.0.0.1:8000", raise_server_exceptions=False)
    for p in ("/api/v1/range/status", "/api/v1/range/events"):
        r = c.get(p)
        assert r.status_code == 503 and r.json()["error"]["code"] == "range_disabled"
    assert c.post("/api/v1/range/events", content=b"{}", headers={"content-type": "application/json"}).status_code == 405
    assert c.get("/api/v1/health").json()["status"] == "ok"


def test_an_invalid_range_file_never_stops_the_api_it_only_disables_the_feed(tmp_path):
    bad = tmp_path / "range.yaml"
    bad.write_text("enabled: true\nsurprise: 1\n")
    app = create_app(dataclasses.replace(load_settings(), audit_path=str(tmp_path / "a.jsonl")), range_config=str(bad))
    r = TestClient(app, base_url="http://127.0.0.1:8000").get("/api/v1/range/status")
    assert r.status_code == 503 and "invalid" in r.json()["error"]["message"]


@pytest.mark.parametrize("kw, why", [
    ({"bind_host": None}, "bind_host is not set"), ({"bind_host": "0.0.0.0"}, "0.0.0.0"), ({"bind_host": "::"}, "0.0.0.0"),
    ({"bind_host": "8.8.8.8"}, "public address"), ({"bind_host": "my-mac.local"}, "not a name"),
    ({"allowed_sources": ()}, "empty"), ({"allowed_sources": ("0.0.0.0/0",)}, "too wide"),
    ({"allowed_sources": ("192.168.0.0/16",)}, "too wide"), ({"allowed_sources": ("1.2.3.4",)}, "not a private"),
    ({"allowed_sources": ("windows-laptop",)}, "not an IP"), ({"enabled": False}, "disabled")])
def test_the_listener_refuses_unsafe_configurations(tmp_path, kw, why):
    with pytest.raises(RangeConfigError, match=why):
        check_listener(cfg_for(tmp_path, **kw))


def test_the_key_is_never_overwritten_and_must_be_private(tmp_path):
    p = str(tmp_path / "k" / "ingest.key")
    auth.generate_key(p)
    assert stat.S_IMODE(os.stat(p).st_mode) == 0o600 and len(auth.load_key(p)) == 32
    first = open(p).read()
    with pytest.raises(FileExistsError):
        auth.generate_key(p)
    assert open(p).read() == first
    os.chmod(p, 0o644)
    with pytest.raises(auth.KeyFileError, match="readable by other users"):
        auth.load_key(p)
    open(p, "w").write("not-a-key")
    with pytest.raises(auth.KeyFileError, match="64 lowercase hex"):
        auth.load_key(p, check_permissions=False)


def test_build_refuses_without_a_key_file(tmp_path):
    with pytest.raises(auth.KeyFileError):
        build(cfg_for(tmp_path))


# ---- the ingest listener: every refusal -------------------------------------------------------------------------

def test_a_valid_signed_batch_is_stored_with_its_sequence_peer_and_sender(world):
    with ingest_client(world) as c:
        r = send(c, world, [event(0), event(1)])
    assert r.status_code == 200
    assert r.json() == {"label": "LIVE CYBER-RANGE TELEMETRY", "accepted": 2, "duplicates": 0, "rejected": [],
                        "first_seq": 1, "last_seq": 2}
    lines = spool_lines(world)
    assert [l["seq"] for l in lines] == [1, 2] and {l["peer"] for l in lines} == {WIN}
    assert lines[0]["sender"] == "win-test" and lines[0]["event"] == validate_event(event(0))


def test_an_address_outside_the_allow_list_is_refused_before_anything_is_read(world):
    with ingest_client(world, peer="192.168.137.99") as c:
        r = send(c, world, [event()])
        assert c.get(HEALTH_PATH).status_code == 403
    assert r.status_code == 403 and r.json()["error"]["code"] == "source_forbidden" and spool_lines(world) == []


@pytest.mark.parametrize("change, status, code", [
    (lambda w, d, h: (d, {k: v for k, v in h.items() if k != auth.HEADER_SIG}), 401, "signature_missing"),
    (lambda w, d, h: (d, {**h, auth.HEADER_SIG: "sha256=" + "0" * 64}), 401, "signature_invalid"),
    (lambda w, d, h: (d + b" ", h), 401, "signature_invalid"),                                 # body altered after signing
    (lambda w, d, h: signed(w, json.loads(d), key=b"\x01" * 32), 401, "signature_invalid"),    # wrong key
    (lambda w, d, h: signed(w, json.loads(d), ts=NOW - 301), 401, "signature_expired"),        # replayed later
    (lambda w, d, h: signed(w, json.loads(d), ts=NOW + 301), 401, "signature_expired"),
    (lambda w, d, h: (d, {**h, "content-type": "text/plain"}), 415, "unsupported_media_type"),
])
def test_unauthenticated_or_malformed_requests_are_refused_and_store_nothing(world, change, status, code):
    data, h = signed(world, {"schema": BATCH_SCHEMA, "events": [event()]})
    data, h = change(world, data, h)
    with ingest_client(world) as c:
        r = c.post(EVENTS_PATH, content=data, headers=h)
    assert (r.status_code, r.json()["error"]["code"]) == (status, code) and spool_lines(world) == []


@pytest.mark.parametrize("body", [b"{not json", b"[]", json.dumps({"events": [event()]}).encode(),
                                  json.dumps({"schema": BATCH_SCHEMA, "events": []}).encode(),
                                  json.dumps({"schema": BATCH_SCHEMA, "events": [event()], "cmd": "rm -rf /"}).encode(),
                                  json.dumps({"schema": BATCH_SCHEMA, "events": [event(i) for i in range(201)]}).encode()])
def test_a_malformed_batch_is_400_and_stores_nothing(world, body):
    data, h = signed(world, body)
    with ingest_client(world) as c:
        r = c.post(EVENTS_PATH, content=data, headers=h)
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_batch" and spool_lines(world) == []


def test_only_the_two_routes_exist(world):
    with ingest_client(world) as c:
        assert c.get("/").status_code == 404 and c.get("/api/v1/status").status_code == 404
        assert c.get(EVENTS_PATH).status_code == 405 and c.put(EVENTS_PATH, content=b"{}").status_code == 405
        assert c.get(HEALTH_PATH).json()["status"] == "ok"


def test_an_oversized_body_is_413_before_it_is_parsed(world):
    big = json.dumps({"schema": BATCH_SCHEMA, "events": [event(description="x" * 400) for _ in range(800)]}).encode()
    data, h = signed(world, big)
    with ingest_client(world) as c:
        r = c.post(EVENTS_PATH, content=data, headers=h)
    assert len(data) > world["cfg"].max_body_bytes and r.status_code == 413 and spool_lines(world) == []


@pytest.mark.parametrize("bad, reason", [
    ({"t": "yesterday"}, "t:"), ({"t": NOW + 3600}, "future"), ({"sensor": "nmap"}, "sensor"), ({"kind": "prediction"}, "kind"),
    ({"sensor": "zeek", "kind": "detection"}, "metadata"), ({"severity": 2, "severity_scale": None}, "together"),
    ({"src": {"ip": "not-an-ip"}}, "not an IP"), ({"description": "line\nbreak"}, "control"), ({"command": "id"}, "unknown"),
    ({"event_id": "has space"}, "only letters"), ({"severity": 99}, "severity")])
def test_each_invalid_event_is_rejected_with_a_reason_and_the_valid_ones_are_kept(world, bad, reason):
    with ingest_client(world) as c:
        r = send(c, world, [event(0), event(1, **bad)])
    j = r.json()
    assert r.status_code == 200 and j["accepted"] == 1 and len(j["rejected"]) == 1
    assert j["rejected"][0]["index"] == 1 and reason in j["rejected"][0]["reason"]
    assert [l["event"]["event_id"] for l in spool_lines(world)] == ["test:0"]


def test_resending_is_idempotent(world):
    with ingest_client(world) as c:
        send(c, world, [event(0), event(1)])
        r = send(c, world, [event(1), event(2), event(2)])
    assert r.json()["accepted"] == 1 and r.json()["duplicates"] == 2
    assert [l["seq"] for l in spool_lines(world)] == [1, 2, 3]
    assert Spool(world["cfg"].spool_dir, 10**7).seq == 3          # a restarted listener continues the sequence


def test_request_and_event_rates_are_limited_with_retry_after(tmp_path, world):
    w = dict(world, cfg=dataclasses.replace(world["cfg"], max_requests_per_second=3, max_events_per_minute=5))
    w["app"] = IngestApp(w["cfg"], w["key"], Spool(w["cfg"].spool_dir, 10**7), world["app"].networks,
                         clock=lambda: w["clock"]["t"])
    with ingest_client(w) as c:
        assert send(c, w, [event(0), event(1), event(2)]).status_code == 200
        r = send(c, w, [event(3), event(4), event(5)])                       # 6 > 5 events per minute
        assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited" and int(r.headers["retry-after"]) >= 1
        assert send(c, w, [event(6)]).status_code == 200
        r = send(c, w, [event(7)])                                           # the 4th request within one second
        assert r.status_code == 429 and r.headers["retry-after"] == "1"
        w["clock"]["t"] += 61
        assert send(c, w, [event(8)]).status_code == 200                     # the window moved on
    assert len(spool_lines(w)) == 5


def test_a_full_spool_refuses_the_whole_batch(world):
    w = dict(world)
    w["app"] = IngestApp(world["cfg"], world["key"], Spool(world["cfg"].spool_dir, 600), world["app"].networks,
                         clock=lambda: world["clock"]["t"])
    with ingest_client(w) as c:
        assert send(c, w, [event(0)]).status_code == 200
        r = send(c, w, [event(1), event(2)])
    assert r.status_code == 507 and r.json()["error"]["code"] == "spool_full" and len(spool_lines(w)) == 1


def test_the_status_file_counts_without_storing_refused_bodies(world):
    with ingest_client(world) as c:
        send(c, world, [event(0), event(1, sensor="nmap")])
        data, h = signed(world, {"schema": BATCH_SCHEMA, "events": [event(5)]}, key=b"\x02" * 32)
        c.post(EVENTS_PATH, content=data, headers=h)
        world["app"].write_status()
    s = json.load(open(os.path.join(world["cfg"].spool_dir, "ingest_status.json")))
    assert (s["accepted_total"], s["rejected_events_total"], s["refused_requests_total"]) == (1, 1, 1)
    assert s["last_refusal"]["code"] == "signature_invalid" and s["last_sender"] == "win-test"
    assert "test:5" not in json.dumps(s)


# ---- the read-only feed on the CyberStage API --------------------------------------------------------------------

def api_for(w):
    cfg_path = w["tmp"] / "range.yaml"
    cfg_path.write_text(json.dumps({"enabled": True, "ingest": {"bind_host": "127.0.0.1", "allowed_sources": [WIN]},
                                    "spool": {"dir": w["cfg"].spool_dir}, "feed": {"stale_after_s": 60, "max_page": 50}}))
    app = create_app(dataclasses.replace(load_settings(), audit_path=str(w["tmp"] / "a.jsonl")), range_config=str(cfg_path))
    return TestClient(app, base_url="http://127.0.0.1:8000", raise_server_exceptions=False)


def test_the_feed_pages_events_after_a_cursor_and_labels_everything(world):
    with ingest_client(world) as c:
        send(c, world, [event(i) for i in range(5)] + [event(9, sensor="zeek", kind="observation", event_type="Z:conn",
                                                               severity=None, severity_scale=None)])
    api = api_for(world)
    r = api.get("/api/v1/range/events?after=2&limit=3").json()
    assert [e["seq"] for e in r["events"]] == [3, 4, 5] and r["next_after"] == 5 and r["total"] == 6
    assert r["label"] == "LIVE CYBER-RANGE TELEMETRY" and r["origin"] == "range" and r["ml"]["used"] is False
    s = r["summary"]
    assert s["kind"] == "cyberstage_summary" and "not a sensor detection and not an ML prediction" in s["note"]
    assert (s["events"], s["detections"], s["observations"]) == (6, 5, 1) and s["by_sensor"]["zeek"]["detections"] == 0
    assert api.get("/api/v1/range/events?after=6").json()["events"] == []
    for q in ("after=-1", "after=x", "limit=0", "limit=51"):
        bad = api.get(f"/api/v1/range/events?{q}")
        assert bad.status_code == 400 and bad.json()["error"]["code"] == "invalid_request", q


def test_connection_state_comes_from_the_listener_heartbeat():
    assert connection_state(None, NOW, 60) == "not_running"
    assert connection_state({"heartbeat_epoch": NOW - 31}, NOW, 60) == "not_running"
    assert connection_state({"heartbeat_epoch": NOW, "last_batch_epoch": None}, NOW, 60) == "waiting"
    assert connection_state({"heartbeat_epoch": NOW, "last_batch_epoch": NOW - 60}, NOW, 60) == "live"
    assert connection_state({"heartbeat_epoch": NOW, "last_batch_epoch": NOW - 61}, NOW, 60) == "stale"


def test_the_status_route_reports_the_listener_state(world):
    api = api_for(world)
    assert api.get("/api/v1/range/status").json()["connection"]["state"] == "not_running"
    world["clock"]["t"] = time.time()
    with ingest_client(world) as c:                     # the lifespan writes the first heartbeat
        assert api.get("/api/v1/range/status").json()["connection"]["state"] == "waiting"
        send(c, world, [event(0, t=time.time() - 5)])
        j = api.get("/api/v1/range/status").json()
    assert j["connection"]["state"] == "live" and j["counts"]["accepted_total"] == 1 and j["events_total"] == 1
    assert j["ml"]["used"] is False and j["connection"]["last_peer"] == WIN
    assert api.get("/api/v1/range/status").json()["connection"]["state"] == "not_running"   # shutdown is published


# ---- normalisers --------------------------------------------------------------------------------------------------

EVE_ALERT = (b'{"timestamp":"2026-12-18T10:13:20.123456+0000","flow_id":1,"event_type":"alert","src_ip":"10.66.0.10",'
             b'"src_port":51514,"dest_ip":"10.66.0.20","dest_port":80,"proto":"TCP","alert":{"signature_id":2024217,'
             b'"signature":"ET SCAN Nmap Scripting Engine User-Agent Detected","severity":2}}\n')


def test_suricata_alerts_are_detections_with_native_priority_and_a_raw_reference():
    hosts = {"10.66.0.20": "lab-web"}
    e = validate_event(normalise.suricata_eve(json.loads(EVE_ALERT), EVE_ALERT, "/var/log/suricata/eve.json", 7, hosts=hosts))
    assert (e["kind"], e["event_type"], e["severity"], e["severity_scale"]) == ("detection", "S:2024217", 2, "suricata_priority")
    assert e["dst"] == {"ip": "10.66.0.20", "port": 80, "host": "lab-web"} and e["src"]["host"] is None    # never guessed
    assert e["t"] == pytest.approx(1797588800.123456) and e["raw_ref"]["file"] == "eve.json" and e["raw_ref"]["line"] == 7
    assert e["event_id"] == normalise.suricata_eve(json.loads(EVE_ALERT), EVE_ALERT, "x", 1)["event_id"]   # stable
    flow = b'{"timestamp":"2026-12-18T10:13:21+0000","event_type":"flow","proto":"TCP"}'
    assert normalise.suricata_eve(json.loads(flow), flow, "eve.json", 8) is None
    assert normalise.suricata_eve(json.loads(flow), flow, "eve.json", 8, observations=True)["kind"] == "observation"
    stats = b'{"timestamp":"2026-12-18T10:13:22Z","event_type":"stats","stats":{}}'
    assert validate_event(normalise.suricata_eve(json.loads(stats), stats, "eve.json", 9))["kind"] == "health"


def test_wazuh_alerts_are_detections_and_zeek_is_never_a_detection():
    w = (b'{"timestamp":"2026-12-18T10:14:00.000+0000","rule":{"id":"5710","level":5,"description":"sshd: Attempt to '
         b'login using a non-existent user"},"agent":{"id":"001","name":"lab-web","ip":"10.66.0.20"},"data":{"srcip":"10.66.0.10","srcport":"40112"}}')
    e = validate_event(normalise.wazuh_alert(json.loads(w), w, "alerts.json", 3))
    assert (e["kind"], e["event_type"], e["severity"], e["severity_scale"], e["host"]) == ("detection", "W:5710", 5, "wazuh_level", "lab-web")
    assert e["src"] == {"ip": "10.66.0.10", "port": 40112, "host": None}
    z = b'{"ts":1797588900.5,"uid":"C1","id.orig_h":"10.66.0.10","id.orig_p":40000,"id.resp_h":"10.66.0.20","id.resp_p":22,"proto":"tcp","service":"ssh"}'
    e = validate_event(normalise.zeek_json(json.loads(z), z, "conn.log", 1))
    assert (e["kind"], e["event_type"], e["severity"]) == ("observation", "Z:conn", None)


# ---- separation from the model ------------------------------------------------------------------------------------

FORBIDDEN = ("src.predict", "src.features", "src.sequence", "src.preprocessing", "src.training", "src.models",
             "src.backend.models", "src.backend.service", "joblib", "sklearn")
STDLIB_ONLY = ("schema.py", "auth.py", "normalise.py", "sender.py")


def _imports(path):
    tree = ast.parse(open(path).read())
    out = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    return out | {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module}


def test_range_code_never_imports_the_model_or_the_research_pipeline():
    d = os.path.join(ROOT, "src", "range")
    for f in sorted(os.listdir(d)):
        if f.endswith(".py"):
            bad = {m for m in _imports(os.path.join(d, f)) if m.startswith(FORBIDDEN)}
            assert not bad, f"{f} imports {bad}"


def test_the_windows_side_modules_use_only_the_standard_library():
    for f in STDLIB_ONLY:
        mods = {m.split(".")[0] for m in _imports(os.path.join(ROOT, "src", "range", f))
                if not m.startswith("src.range")}
        assert mods <= set(sys.stdlib_module_names), f"{f}: {mods - set(sys.stdlib_module_names)}"


# ---- a real loopback round trip: sender -> ingest listener over TCP -> spool -> API feed ---------------------------

def test_sender_round_trip_over_a_real_loopback_socket(tmp_path):
    import uvicorn
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    cfg = cfg_for(tmp_path, port=port, allowed_sources=("127.0.0.1",))
    auth.generate_key(cfg.key_file)
    app, host = build(cfg)
    server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="error", lifespan="on"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    try:
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.05)
        url = f"http://127.0.0.1:{port}"
        assert sender.main(["--url", url, "--check"]) == 0
        eve = tmp_path / "eve.json"
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000000+0000", time.gmtime())
        eve.write_bytes(EVE_ALERT.replace(b"2026-12-18T10:13:20.123456+0000", now_iso.encode()) + b'{"event_type":"flow"}\n')
        args = ["--url", url, "--key-file", cfg.key_file, "--format", "suricata", "--file", str(eve),
                "--host", "10.66.0.20=lab-web", "--sensor-id", "lab-web/suricata", "--sender", "test-sender"]
        assert sender.main(args) == 0
        assert sender.main(args) == 0                                  # re-sending: duplicates only
        wrong = tmp_path / "wrong.key"
        auth.generate_key(str(wrong))
        assert sender.main(args[:2] + ["--key-file", str(wrong)] + args[4:]) == 1     # 401: stops, does not retry
    finally:
        server.should_exit = True
        t.join(5)
    lines = [json.loads(l) for l in open(os.path.join(cfg.spool_dir, "events.jsonl"))]
    assert len(lines) == 1 and lines[0]["event"]["event_type"] == "S:2024217" and lines[0]["peer"] == "127.0.0.1"
    assert lines[0]["event"]["dst"]["host"] == "lab-web" and lines[0]["sender"] == "test-sender"
