"""Shared alert-record parsing: Wazuh, Suricata (via Wazuh) and AMiner JSONL lines -> normalised alert rows.

Used by batch extraction (extract_alerts.py) and, from Phase 4, by inference on raw partial input, so both apply
exactly the same parsing, UTC timestamp conventions, Suricata/Wazuh mirror pairing, content-duplicate flagging and
host-role mapping. Moved unchanged from extract_alerts.py (Stage 4.2); behaviour is pinned by tests/test_alert_records.py.

Deduplication: Wazuh re-reports each Suricata eve alert through its own rules on /var/log/suricata/fast.log.
Pass 1 collects the keys (agent ip, timestamp in microseconds, signature id) of Suricata eve alerts; pass 2
drops a fast.log alert only when it consumes one matching key (1:1). Unpaired fast.log alerts are kept and flagged.
"""
import hashlib
import json
import re
from collections import Counter
from datetime import datetime, timezone

from src.preprocessing.host_roles import UNMAPPED

FAST_SID = re.compile(r"\[\*\*\] \[\d+:(\d+):\d+\]")


def _iso_us(ts):
    """'2022-01-25T00:20:02.236435Z' / '+0000' -> integer microseconds since epoch."""
    d = datetime.strptime(ts[:26], "%Y-%m-%dT%H:%M:%S.%f").replace(tzinfo=timezone.utc)
    return round(d.timestamp() * 1e6)


def _fast_us(ts):
    """fast.log predecoder '01/25/2022-00:20:02.236435' -> integer microseconds since epoch (UTC)."""
    d = datetime.strptime(ts, "%m/%d/%Y-%H:%M:%S.%f").replace(tzinfo=timezone.utc)
    return round(d.timestamp() * 1e6)


def _is_suricata(j):
    return j["rule"]["description"].startswith("Suricata: ")


def _eve_key(j):
    return (j["agent"]["ip"], _iso_us(j["data"]["timestamp"]), str(j["data"]["alert"]["signature_id"]))


def _mirror_key(j):
    m = FAST_SID.search(j.get("full_log", ""))
    return (j["agent"]["ip"], _fast_us(j["predecoder"]["timestamp"]), m.group(1) if m else None)


def _content_hash(j, drop):
    k = {key: v for key, v in j.items() if key not in drop}
    if "rule" in k:
        k["rule"] = {key: v for key, v in k["rule"].items() if key != "firedtimes"}
    return hashlib.blake2b(json.dumps(k, sort_keys=True).encode(), digest_size=8).digest()


def wazuh_row(j, n, unpaired=False):
    """One Wazuh-file record (Wazuh-native or Suricata) -> row without host_role / is_content_dup."""
    rule = j["rule"]
    if _is_suricata(j):
        src, atype = "suricata", "S:" + str(j["data"]["alert"]["signature_id"])
    else:
        src, atype = "wazuh", "W:" + str(rule["id"])
    t = datetime.strptime(j["@timestamp"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()
    return {"t": t, "source": src, "alert_type": atype, "alert_desc": rule["description"],
            "level": int(rule.get("level", -1)), "host_ip": j["agent"]["ip"], "file": "wazuh",
            "line_no": n, "is_unpaired_fast": unpaired, "aminer_training": None}


def aminer_row(j, n):
    """One AMiner record -> row; alert time is LogData.DetectionTimestamp[-1] (reports/dataset_audit.md)."""
    ac, ld = j["AnalysisComponent"], j["LogData"]
    return {"t": float(ld["DetectionTimestamp"][-1]), "source": "aminer",
            "alert_type": f"A:{ac['AnalysisComponentType']}:{ac['AnalysisComponentName']}",
            "alert_desc": ac["AnalysisComponentName"], "level": -1, "host_ip": j["AMiner"]["ID"],
            "file": "aminer", "line_no": n, "is_unpaired_fast": False,
            "aminer_training": bool(ac.get("TrainingMode"))}


def iter_alert_rows(open_wazuh, open_aminer, roles, dedup, st=None):
    """Yield normalised alert rows in file order (Wazuh file, then AMiner file).

    open_wazuh / open_aminer: zero-argument callables returning a context-managed iterable of raw JSONL byte lines
    (the Wazuh source is opened twice: pass 1 collects eve keys). roles: {ip: role}; dedup: pipeline.yaml 'dedup'
    section. st: optional Counter that receives the extraction statistics.
    """
    st = Counter() if st is None else st
    mirror_loc = dedup["mirror_location"]
    drop_dups = dedup["drop_content_duplicates"]

    # Pass 1: keys of Suricata eve alerts.
    eve_keys = Counter()
    with open_wazuh() as fh:
        for raw_line in fh:
            j = json.loads(raw_line)
            if _is_suricata(j):
                eve_keys[_eve_key(j)] += 1
    st["suricata_eve"] = sum(eve_keys.values())

    seen = set()

    def finish(row, h):
        dup = h in seen
        seen.add(h)
        st["content_dups"] += dup
        if dup and drop_dups:
            return None
        row["is_content_dup"] = dup
        role = roles.get(row["host_ip"], UNMAPPED)
        st["unmapped_host"] += role == UNMAPPED
        row["host_role"] = role
        st["kept_" + row["source"]] += 1
        return row

    # Pass 2: Wazuh file (Wazuh-native + Suricata), dropping paired fast.log mirrors.
    with open_wazuh() as fh:
        for n, raw_line in enumerate(fh, 1):
            j = json.loads(raw_line)
            st["read_wazuh_file"] += 1
            unpaired = False
            if not _is_suricata(j):
                j["rule"]["id"]                    # original raised KeyError here even for mirrors it then dropped
            if not _is_suricata(j) and j.get("location") == mirror_loc:
                k = _mirror_key(j)
                if eve_keys[k] > 0:
                    eve_keys[k] -= 1
                    st["dropped_fast_mirror"] += 1
                    continue
                unpaired = True
                st["unpaired_fast"] += 1
            row = finish(wazuh_row(j, n, unpaired), _content_hash(j, {"id"}))
            if row is not None:
                yield row
    st["eve_without_mirror"] = sum(eve_keys.values())

    # AMiner file.
    with open_aminer() as fh:
        for n, raw_line in enumerate(fh, 1):
            j = json.loads(raw_line)
            st["read_aminer_file"] += 1
            row = finish(aminer_row(j, n), hashlib.blake2b(raw_line.rstrip(b"\r\n"), digest_size=8).digest())
            if row is not None:
                yield row
