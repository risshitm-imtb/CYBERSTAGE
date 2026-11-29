"""Streaming extraction of Wazuh, Suricata and AMiner alerts into one compact table per scenario.

Raw JSONL is read line by line (never fully loaded) and written in chunks to
data/processed/alerts/<scenario>.parquet. Raw files are opened read-only.

Parsing, UTC timestamps, Suricata/Wazuh mirror pairing, content-duplicate flagging and host-role mapping live in
src/preprocessing/alert_records.py (shared with Phase 4 inference); this module only streams files and writes parquet.

Usage: python -m src.preprocessing.extract_alerts [out_dir]     (default out_dir: paths.alerts_dir)
"""
import json
import os
import sys
from collections import Counter

import pyarrow as pa
import pyarrow.parquet as pq

from src.data.labels import load_config
from src.preprocessing.alert_records import iter_alert_rows
from src.preprocessing.host_roles import load_ip_roles

CHUNK = 100_000
SCHEMA = pa.schema([
    ("t", pa.float64()), ("source", pa.string()), ("alert_type", pa.string()), ("alert_desc", pa.string()),
    ("level", pa.int16()), ("host_ip", pa.string()), ("host_role", pa.string()), ("file", pa.string()),
    ("line_no", pa.int64()), ("is_content_dup", pa.bool_()), ("is_unpaired_fast", pa.bool_()),
    ("aminer_training", pa.bool_()),
])


class _Writer:
    """Opens the parquet file only on the first chunk or on close, so a failure while reading (e.g. in pass 1)
    leaves an existing output file untouched, as before the Stage 4.2 refactor."""

    def __init__(self, path):
        self.path, self.w = path, None
        self.rows = []

    def add(self, row):
        self.rows.append(row)
        if len(self.rows) >= CHUNK:
            self.flush()

    def flush(self):
        if self.w is None:
            self.w = pq.ParquetWriter(self.path, SCHEMA)
        if self.rows:
            self.w.write_table(pa.Table.from_pylist(self.rows, schema=SCHEMA))
            self.rows = []

    def close(self):
        self.flush()
        self.w.close()


def extract_scenario(cfg, scenario, out_dir=None):
    raw = cfg["paths"]["raw_dir"]
    roles = load_ip_roles(cfg["paths"]["server_configs_dir"], scenario)
    wazuh_path = os.path.join(raw, f"{scenario}_wazuh.json")
    aminer_path = os.path.join(raw, f"{scenario}_aminer.json")
    out_dir = out_dir or cfg["paths"]["alerts_dir"]
    st = Counter()
    os.makedirs(out_dir, exist_ok=True)
    out = _Writer(os.path.join(out_dir, f"{scenario}.parquet"))
    for row in iter_alert_rows(lambda: open(wazuh_path, "rb"), lambda: open(aminer_path, "rb"), roles, cfg["dedup"], st):
        out.add(row)
    out.close()
    return dict(st)


def main(out_dir=None):
    cfg = load_config()
    out_dir = out_dir or cfg["paths"]["alerts_dir"]
    n = len(cfg["scenarios"])
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=4) as ex:
        stats = dict(zip(cfg["scenarios"], ex.map(extract_scenario, [cfg] * n, cfg["scenarios"], [out_dir] * n)))
    with open(os.path.join(out_dir, "extraction_stats.json"), "w") as fh:
        json.dump(stats, fh, indent=1)
    for s, v in stats.items():
        print(s, v)


if __name__ == "__main__":
    main(*sys.argv[1:2])
