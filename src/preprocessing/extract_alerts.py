"""Streaming extraction of Wazuh, Suricata and AMiner alerts into one compact table per scenario.

Raw JSONL is read line by line (never fully loaded) and written in chunks to
data/processed/alerts/<scenario>.parquet. Raw files are opened read-only.

Deduplication: Wazuh re-reports each Suricata eve alert through its own rules on /var/log/suricata/fast.log.
Pass 1 collects the keys (agent ip, timestamp in microseconds, signature id) of Suricata eve alerts; pass 2
drops a fast.log alert only when it consumes one matching key (1:1). Unpaired fast.log alerts are kept and flagged.

Usage: python -m src.preprocessing.extract_alerts
"""
import hashlib
import json
import os
import re
from collections import Counter
from datetime import datetime, timezone

import pyarrow as pa
import pyarrow.parquet as pq

from src.data.labels import load_config
from src.preprocessing.host_roles import UNMAPPED, load_ip_roles

FAST_SID = re.compile(r"\[\*\*\] \[\d+:(\d+):\d+\]")
CHUNK = 100_000
SCHEMA = pa.schema([
    ("t", pa.float64()), ("source", pa.string()), ("alert_type", pa.string()), ("alert_desc", pa.string()),
    ("level", pa.int16()), ("host_ip", pa.string()), ("host_role", pa.string()), ("file", pa.string()),
    ("line_no", pa.int64()), ("is_content_dup", pa.bool_()), ("is_unpaired_fast", pa.bool_()),
    ("aminer_training", pa.bool_()),
])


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


def _mirror_key(j):
    m = FAST_SID.search(j.get("full_log", ""))
    return (j["agent"]["ip"], _fast_us(j["predecoder"]["timestamp"]), m.group(1) if m else None)


def _content_hash(j, drop):
    k = {key: v for key, v in j.items() if key not in drop}
    if "rule" in k:
        k["rule"] = {key: v for key, v in k["rule"].items() if key != "firedtimes"}
    return hashlib.blake2b(json.dumps(k, sort_keys=True).encode(), digest_size=8).digest()


class _Writer:
    def __init__(self, path):
        self.w = pq.ParquetWriter(path, SCHEMA)
        self.rows = []

    def add(self, row):
        self.rows.append(row)
        if len(self.rows) >= CHUNK:
            self.flush()

    def flush(self):
        if self.rows:
            self.w.write_table(pa.Table.from_pylist(self.rows, schema=SCHEMA))
            self.rows = []

    def close(self):
        self.flush()
        self.w.close()


def extract_scenario(cfg, scenario):
    raw = cfg["paths"]["raw_dir"]
    mirror_loc = cfg["dedup"]["mirror_location"]
    roles = load_ip_roles(cfg["paths"]["server_configs_dir"], scenario)
    wazuh_path = os.path.join(raw, f"{scenario}_wazuh.json")
    aminer_path = os.path.join(raw, f"{scenario}_aminer.json")
    st = Counter()

    # Pass 1: keys of Suricata eve alerts.
    eve_keys = Counter()
    with open(wazuh_path, "rb") as fh:
        for raw_line in fh:
            j = json.loads(raw_line)
            if _is_suricata(j):
                eve_keys[(j["agent"]["ip"], _iso_us(j["data"]["timestamp"]), str(j["data"]["alert"]["signature_id"]))] += 1
    st["suricata_eve"] = sum(eve_keys.values())

    os.makedirs(cfg["paths"]["alerts_dir"], exist_ok=True)
    out = _Writer(os.path.join(cfg["paths"]["alerts_dir"], f"{scenario}.parquet"))
    seen = set()
    drop_dups = cfg["dedup"]["drop_content_duplicates"]

    def emit(row, h):
        dup = h in seen
        seen.add(h)
        st["content_dups"] += dup
        if dup and drop_dups:
            return
        row["is_content_dup"] = dup
        role = roles.get(row["host_ip"], UNMAPPED)
        st["unmapped_host"] += role == UNMAPPED
        row["host_role"] = role
        out.add(row)
        st["kept_" + row["source"]] += 1

    # Pass 2: Wazuh file (Wazuh-native + Suricata), dropping paired fast.log mirrors.
    with open(wazuh_path, "rb") as fh:
        for n, raw_line in enumerate(fh, 1):
            j = json.loads(raw_line)
            st["read_wazuh_file"] += 1
            rule = j["rule"]
            unpaired = False
            if _is_suricata(j):
                src, atype = "suricata", "S:" + str(j["data"]["alert"]["signature_id"])
            else:
                src, atype = "wazuh", "W:" + str(rule["id"])
                if j.get("location") == mirror_loc:
                    k = _mirror_key(j)
                    if eve_keys[k] > 0:
                        eve_keys[k] -= 1
                        st["dropped_fast_mirror"] += 1
                        continue
                    unpaired = True
                    st["unpaired_fast"] += 1
            t = datetime.strptime(j["@timestamp"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()
            emit({"t": t, "source": src, "alert_type": atype, "alert_desc": rule["description"],
                  "level": int(rule.get("level", -1)), "host_ip": j["agent"]["ip"], "file": "wazuh",
                  "line_no": n, "is_unpaired_fast": unpaired, "aminer_training": None},
                 _content_hash(j, {"id"}))
    st["eve_without_mirror"] = sum(eve_keys.values())

    # AMiner file.
    with open(aminer_path, "rb") as fh:
        for n, raw_line in enumerate(fh, 1):
            j = json.loads(raw_line)
            st["read_aminer_file"] += 1
            ac, ld = j["AnalysisComponent"], j["LogData"]
            emit({"t": float(ld["DetectionTimestamp"][-1]), "source": "aminer",
                  "alert_type": f"A:{ac['AnalysisComponentType']}:{ac['AnalysisComponentName']}",
                  "alert_desc": ac["AnalysisComponentName"], "level": -1, "host_ip": j["AMiner"]["ID"],
                  "file": "aminer", "line_no": n, "is_unpaired_fast": False,
                  "aminer_training": bool(ac.get("TrainingMode"))},
                 hashlib.blake2b(raw_line.rstrip(b"\r\n"), digest_size=8).digest())
    out.close()
    return dict(st)


def main():
    cfg = load_config()
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=4) as ex:
        stats = dict(zip(cfg["scenarios"], ex.map(extract_scenario, [cfg] * len(cfg["scenarios"]), cfg["scenarios"])))
    with open(os.path.join(cfg["paths"]["alerts_dir"], "extraction_stats.json"), "w") as fh:
        json.dump(stats, fh, indent=1)
    for s, v in stats.items():
        print(s, v)


if __name__ == "__main__":
    main()
