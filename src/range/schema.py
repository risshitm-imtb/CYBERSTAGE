"""Normalised live cyber-range event: cyberstage.range.event.v1, and the batch that carries it (standard library only).

One event = one observation by one sensor. The validator is strict: unknown keys, wrong types, control characters and
out-of-range values are refused with a reason; nothing is coerced or invented (a missing severity stays null).

    {
      "event_id":       "suricata:lab-web:1734500000.123456:2024217",  # sender-chosen, stable (re-sending is a no-op)
      "t":              1734500000.123,          # event time, epoch seconds UTC, from the sensor's own time field
      "t_native":       "2026-12-18T10:13:20.123456+0000",   # optional: the sensor's time string, verbatim
      "sensor":         "suricata",              # suricata | wazuh | zeek | auditd
      "sensor_id":      "lab-web/suricata",      # optional: which sensor instance
      "kind":           "detection",             # detection (a sensor rule fired) | observation (metadata, a log record)
                                                 # | health (sensor heartbeat). Zeek is never a detection.
      "event_type":     "S:2024217",             # native type: S:<signature id>, W:<rule id>, Z:<log>, auditd:<type>
      "severity":       2,                       # optional: the sensor's own number, never imputed
      "severity_scale": "suricata_priority",     # required with severity: suricata_priority (1 = highest) | wazuh_level
      "src":            {"ip": "10.66.0.10", "port": 51514, "host": "lab-att"},   # optional, any field may be null
      "dst":            {"ip": "10.66.0.20", "port": 80, "host": "lab-web"},
      "host":           "lab-web",               # optional: the host the event concerns
      "description":    "ET SCAN Nmap Scripting Engine User-Agent Detected",
      "raw_ref":        {"file": "eve.json", "line": 1842, "sha256": "<64 hex of the raw line>"},   # optional
      "run_id":         "expo-run-1"             # optional: exercise label
    }

Batch (the body of POST /api/v1/range/events): {"schema": "cyberstage.range.batch.v1", "sender": "...", "events": [...]}.
"""
import ipaddress
import math
import re

EVENT_SCHEMA = "cyberstage.range.event.v1"
BATCH_SCHEMA = "cyberstage.range.batch.v1"
SENSORS = ("suricata", "wazuh", "zeek", "auditd")
KINDS = ("detection", "observation", "health")
SCALES = ("suricata_priority", "wazuh_level")
REQUIRED = {"event_id", "t", "sensor", "kind", "event_type", "description"}
OPTIONAL = {"t_native", "sensor_id", "severity", "severity_scale", "src", "dst", "host", "raw_ref", "run_id"}
ID = re.compile(r"[A-Za-z0-9._:/@+-]{1,128}")
NAME = re.compile(r"[A-Za-z0-9._:/@+-]{1,64}")
HEX64 = re.compile(r"[0-9a-f]{64}")
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
T_MIN = 946684800.0            # 2000-01-01: anything earlier is a parsing error, not an event


class EventError(ValueError):
    pass


def _text(v, field, limit, pattern=None, optional=False):
    if v is None and optional:
        return None
    if not isinstance(v, str) or not v or len(v) > limit or CONTROL.search(v):
        raise EventError(f"{field}: a non-empty string of at most {limit} characters without control characters")
    if pattern and not pattern.fullmatch(v):
        raise EventError(f"{field}: only letters, digits and . _ : / @ + - are allowed")
    return v


def _int(v, field, lo, hi, optional=True):
    if v is None and optional:
        return None
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise EventError(f"{field}: an integer from {lo} to {hi}")
    return v


def _endpoint(v, field):
    if v is None:
        return None
    if not isinstance(v, dict) or set(v) - {"ip", "port", "host"}:
        raise EventError(f"{field}: an object with only ip, port and host")
    ip = v.get("ip")
    if ip is not None:
        if not isinstance(ip, str) or len(ip) > 45:
            raise EventError(f"{field}.ip: an IP address")
        try:
            ip = str(ipaddress.ip_address(ip))
        except ValueError:
            raise EventError(f"{field}.ip: not an IP address") from None
    return {"ip": ip, "port": _int(v.get("port"), f"{field}.port", 0, 65535),
            "host": _text(v.get("host"), f"{field}.host", 64, NAME, optional=True)}


def validate_event(obj, now=None, max_future_s=300.0):
    """The normalised copy of one event, or EventError with the first problem found."""
    if not isinstance(obj, dict):
        raise EventError("an event is a JSON object")
    missing, unknown = REQUIRED - set(obj), set(obj) - REQUIRED - OPTIONAL
    if missing:
        raise EventError(f"missing required field(s): {', '.join(sorted(missing))}")
    if unknown:
        raise EventError(f"unknown field(s): {', '.join(sorted(unknown)[:5])}")
    t = obj["t"]
    if isinstance(t, bool) or not isinstance(t, (int, float)) or not math.isfinite(t) or t < T_MIN:
        raise EventError("t: event time in epoch seconds (UTC)")
    if now is not None and t > now + max_future_s:
        raise EventError(f"t: more than {int(max_future_s)} s in the future (check the lab clocks)")
    sensor, kind = obj["sensor"], obj["kind"]
    if sensor not in SENSORS:
        raise EventError(f"sensor: one of {', '.join(SENSORS)}")
    if kind not in KINDS:
        raise EventError(f"kind: one of {', '.join(KINDS)}")
    if sensor == "zeek" and kind == "detection":
        raise EventError("kind: Zeek records are network metadata, not detections")
    sev, scale = obj.get("severity"), obj.get("severity_scale")
    _int(sev, "severity", 0, 15)
    if scale is not None and scale not in SCALES:
        raise EventError(f"severity_scale: one of {', '.join(SCALES)}")
    if (sev is None) != (scale is None):
        raise EventError("severity and severity_scale go together (both or neither)")
    raw = obj.get("raw_ref")
    if raw is not None:
        if not isinstance(raw, dict) or set(raw) - {"file", "line", "sha256"} or "file" not in raw:
            raise EventError("raw_ref: an object with file and optionally line and sha256")
        sha = raw.get("sha256")
        if sha is not None and (not isinstance(sha, str) or not HEX64.fullmatch(sha)):
            raise EventError("raw_ref.sha256: 64 lowercase hex characters")
        raw = {"file": _text(raw["file"], "raw_ref.file", 200), "line": _int(raw.get("line"), "raw_ref.line", 0, 10**12),
               "sha256": sha}
    return {
        "event_id": _text(obj["event_id"], "event_id", 128, ID),
        "t": float(t),
        "t_native": _text(obj.get("t_native"), "t_native", 64, optional=True),
        "sensor": sensor,
        "sensor_id": _text(obj.get("sensor_id"), "sensor_id", 64, NAME, optional=True),
        "kind": kind,
        "event_type": _text(obj["event_type"], "event_type", 128),
        "severity": sev,
        "severity_scale": scale,
        "src": _endpoint(obj.get("src"), "src"),
        "dst": _endpoint(obj.get("dst"), "dst"),
        "host": _text(obj.get("host"), "host", 64, NAME, optional=True),
        "description": _text(obj["description"], "description", 500),
        "raw_ref": raw,
        "run_id": _text(obj.get("run_id"), "run_id", 64, NAME, optional=True),
    }


def validate_batch(obj, max_events):
    """(sender, [raw event objects]) of a well-formed batch; the events themselves are validated one by one."""
    if not isinstance(obj, dict) or set(obj) - {"schema", "sender", "events"}:
        raise EventError("the body is an object with only schema, sender and events")
    if obj.get("schema") != BATCH_SCHEMA:
        raise EventError(f"schema must be {BATCH_SCHEMA!r}")
    events = obj.get("events")
    if not isinstance(events, list) or not events:
        raise EventError("events: a non-empty list")
    if len(events) > max_events:
        raise EventError(f"events: at most {max_events} per batch")
    return _text(obj.get("sender"), "sender", 64, NAME, optional=True), events
