"""Raw sensor record -> cyberstage.range.event.v1 (standard library only; runs on the Windows side too).

Each function takes one parsed JSON record plus where it came from and returns one event dict, or None when the record
is not something this adapter forwards. Values are copied from the record, never invented: a missing field stays null.
event_id is "<sensor>:<first 40 hex of sha256(raw line)>", so sending the same line twice is a duplicate, not a new
event. Host names come only from the --host IP=name map the operator passes; nothing is guessed.

  suricata_eve  eve.json: event_type alert -> detection (S:<signature id>, severity = alert.severity, the Suricata
                priority, 1 = highest); stats -> health; other event types -> observation only when asked for.
  wazuh_alert   alerts.json: every alert -> detection (W:<rule id>, severity = rule.level, 0-15). Suricata alerts that
                Wazuh relays keep sensor "wazuh": they are what Wazuh reported.
  zeek_json     Zeek JSON logs (conn, http, dns, ...): -> observation (Z:<log>). Zeek is metadata, never a detection.
"""
import hashlib
import ipaddress
import os
from datetime import datetime, timezone


def _sha(raw_line):
    return hashlib.sha256(raw_line.rstrip(b"\r\n")).hexdigest()


def _time(s):
    """Sensor ISO time ('2026-12-18T10:13:20.123456+0000' or with 'Z' / '+00:00') -> epoch seconds, or None."""
    if not isinstance(s, str):
        return None
    t = s.strip().replace("Z", "+00:00")
    if len(t) > 5 and t[-5] in "+-" and t[-3] != ":":
        t = t[:-2] + ":" + t[-2:]
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def _ip(v):
    try:
        return str(ipaddress.ip_address(v)) if isinstance(v, str) else None
    except ValueError:
        return None


def _port(v):
    return v if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 65535 else None


def _endpoint(ip, port, hosts):
    ip = _ip(ip)
    if ip is None and _port(port) is None:
        return None
    return {"ip": ip, "port": _port(port), "host": hosts.get(ip) if ip else None}


def _text(v, limit=500, fallback="(no description in the record)"):
    s = "".join(ch if ch >= " " and ch != "\x7f" else " " for ch in str(v)).strip() if v is not None else ""
    return (s or fallback)[:limit]


def _base(sensor, raw_line, src_file, line_no, sensor_id, run_id):
    sha = _sha(raw_line)
    return {"event_id": f"{sensor}:{sha[:40]}", "sensor": sensor, "sensor_id": sensor_id, "run_id": run_id,
            "raw_ref": {"file": os.path.basename(src_file)[:200], "line": line_no, "sha256": sha}}


def suricata_eve(rec, raw_line, src_file, line_no, hosts=None, sensor_id=None, run_id=None, observations=False):
    hosts = hosts or {}
    et = rec.get("event_type")
    t = _time(rec.get("timestamp"))
    if t is None or not isinstance(et, str):
        return None
    ev = _base("suricata", raw_line, src_file, line_no, sensor_id, run_id)
    ev.update({"t": t, "t_native": _text(rec.get("timestamp"), 64), "src": _endpoint(rec.get("src_ip"), rec.get("src_port"), hosts),
               "dst": _endpoint(rec.get("dest_ip"), rec.get("dest_port"), hosts), "severity": None, "severity_scale": None})
    ev["host"] = (ev["dst"] or {}).get("host")
    if et == "alert":
        a = rec.get("alert") or {}
        sid, sev = a.get("signature_id"), a.get("severity")
        ev.update({"kind": "detection", "event_type": f"S:{sid}" if sid is not None else "S:unknown",
                   "description": _text(a.get("signature")), **({"severity": sev, "severity_scale": "suricata_priority"}
                                                                 if isinstance(sev, int) and 0 <= sev <= 15 else {})})
        return ev
    if et == "stats":
        ev.update({"kind": "health", "event_type": "suricata:stats", "description": "Suricata statistics record (sensor alive)",
                   "src": None, "dst": None, "host": None})
        return ev
    if not observations:
        return None
    ev.update({"kind": "observation", "event_type": f"suricata:{et}"[:128],
               "description": _text(f"Suricata {et} record" + (f" ({rec.get('proto')})" if rec.get("proto") else ""))})
    return ev


def wazuh_alert(rec, raw_line, src_file, line_no, hosts=None, sensor_id=None, run_id=None, observations=False):
    hosts = hosts or {}
    rule = rec.get("rule") or {}
    t = _time(rec.get("timestamp") or rec.get("@timestamp"))
    if t is None or not isinstance(rule, dict):
        return None
    level, data, agent = rule.get("level"), rec.get("data") or {}, rec.get("agent") or {}
    ev = _base("wazuh", raw_line, src_file, line_no, sensor_id, run_id)
    agent_ip = _ip(agent.get("ip"))
    host = agent.get("name") if isinstance(agent.get("name"), str) else None
    host = hosts.get(agent_ip) or (host if host and all(c.isalnum() or c in "._:/@+-" for c in host) else None)
    ev.update({"t": t, "t_native": _text(rec.get("timestamp") or rec.get("@timestamp"), 64), "kind": "detection",
               "event_type": f"W:{rule.get('id')}" if rule.get("id") is not None else "W:unknown",
               "description": _text(rule.get("description")),
               "src": _endpoint(data.get("srcip") if isinstance(data, dict) else None,
                                _int_or_none(data.get("srcport")) if isinstance(data, dict) else None, hosts),
               "dst": None, "host": host[:64] if host else None,
               **({"severity": level, "severity_scale": "wazuh_level"} if isinstance(level, int) and 0 <= level <= 15
                  else {"severity": None, "severity_scale": None})})
    return ev


def _int_or_none(v):
    if isinstance(v, int):
        return v
    return int(v) if isinstance(v, str) and v.isdigit() else None


def zeek_json(rec, raw_line, src_file, line_no, hosts=None, sensor_id=None, run_id=None, observations=True, log="conn"):
    hosts = hosts or {}
    ts = rec.get("ts")
    t = float(ts) if isinstance(ts, (int, float)) and not isinstance(ts, bool) else _time(ts)
    if t is None:
        return None
    ev = _base("zeek", raw_line, src_file, line_no, sensor_id, run_id)
    dst = _endpoint(rec.get("id.resp_h"), rec.get("id.resp_p"), hosts)
    parts = [p for p in (rec.get("proto"), rec.get("service"), rec.get("conn_state"), rec.get("method"), rec.get("host"),
                         rec.get("uri"), rec.get("query")) if isinstance(p, str) and p]
    ev.update({"t": t, "t_native": _text(ts, 64), "kind": "observation", "event_type": f"Z:{log}"[:128],
               "description": _text(f"Zeek {log}: " + " ".join(parts) if parts else f"Zeek {log} record"),
               "src": _endpoint(rec.get("id.orig_h"), rec.get("id.orig_p"), hosts), "dst": dst,
               "host": (dst or {}).get("host"), "severity": None, "severity_scale": None})
    return ev


ADAPTERS = {"suricata": suricata_eve, "wazuh": wazuh_alert, "zeek": zeek_json}
