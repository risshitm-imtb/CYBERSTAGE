"""Stage 4.2: the shared alert-record parser reproduces the original extraction exactly.

1. Synthetic edge cases: the refactored extractor and the original implementation (as committed in 4311e63) give
   byte-identical parquet and identical statistics.
2. Parser behaviour pinned directly (UTC times, alert types, 1:1 mirror pairing, duplicates, roles).
3. Real data: re-extracting one scenario into a temporary directory equals data/processed/alerts.
"""
import copy
import json
import os
import subprocess
import types
from collections import Counter
from datetime import datetime, timezone

import pyarrow.parquet as pq
import pytest
import yaml

from src.data.labels import ROOT, load_config
from src.preprocessing import extract_alerts
from src.preprocessing.alert_records import aminer_row, iter_alert_rows, wazuh_row

BASELINE_COMMIT = "4311e63956c06ab4e7d8323ff0f87f69fc3c2ba3"
FAST = "/var/log/suricata/fast.log"
CFG = load_config()


def wz(rid, ts, ip="10.0.0.1", desc="Wazuh rule", **extra):
    return {"id": f"{rid}-{ts}", "@timestamp": ts, "agent": {"ip": ip},
            "rule": {"id": str(rid), "description": desc, "level": 3, "firedtimes": 1}, **extra}


def eve(sid, ts_iso, ip="10.0.0.1"):
    return wz(86601, ts_iso.replace("+0000", "Z")[:26] + "Z", ip, desc="Suricata: Alert - x",
              data={"timestamp": ts_iso, "alert": {"signature_id": sid}})


def fast(sid, ts_fast, at, ip="10.0.0.1", rid=20101):
    return wz(rid, at, ip, location=FAST, predecoder={"timestamp": ts_fast},
              full_log=f"{ts_fast}  [**] [1:{sid}:3] ET SCAN x [**]")


def no_level(r):
    del r["rule"]["level"]
    return r


def fixture_lines():
    w = [
        wz(5715, "2022-01-25T00:20:00.000001Z"),                                  # wazuh-native, mapped host
        eve(2001, "2022-01-25T00:20:02.236435+0000"),                             # eve with one mirror
        fast(2001, "01/25/2022-00:20:02.236435", "2022-01-25T00:20:03.000000Z"),  # paired -> dropped
        fast(2001, "01/25/2022-00:20:02.236435", "2022-01-25T00:20:03.000000Z") | {"id": "copy"},  # copy of the
        # dropped mirror: key used -> kept unpaired, and NOT a content dup (mirror drop happens before hashing)
        fast(2001, "01/25/2022-00:20:02.236435", "2022-01-25T00:20:03.500000Z"),  # second mirror, key used -> kept
        fast(2002, "01/25/2022-00:21:00.000000", "2022-01-25T00:21:01.000000Z"),  # no eve -> unpaired, kept
        fast(2004, "01/25/2022-00:21:30.000000", "2022-01-25T00:21:31.000000Z") | {"full_log": "no sid here"},
        eve(2003, "2022-01-25T00:22:00.123456Z", ip="10.0.0.2"),                  # eve without mirror, ext_mail host
        wz(5715, "2022-01-25T00:20:00.000001Z") | {"id": "other"},                # content duplicate (id ignored)
        wz(5402, "2022-01-25T00:23:00.500000Z", ip="10.9.9.9"),                   # unmapped host
        no_level(wz(5716, "2022-01-25T00:24:00.000000Z")),                        # rule without level -> -1
    ]
    a = [{"AnalysisComponent": {"AnalysisComponentType": "NewMatchPathValueDetector",
                                "AnalysisComponentName": "apache_status", "TrainingMode": tm},
          "LogData": {"DetectionTimestamp": [1643070000.25, 1643070001.5]}, "AMiner": {"ID": "10.0.0.1"}}
         for tm in (False, True)]
    a.append(copy.deepcopy(a[0]))                                                  # identical line -> content dup
    return [json.dumps(r).encode() for r in w], [json.dumps(r).encode() for r in a]


def write_fixture(tmp_path):
    raw, sc = tmp_path / "raw", tmp_path / "server_configs"
    raw.mkdir(), sc.mkdir()
    w, a = fixture_lines()
    (raw / "toy_wazuh.json").write_bytes(b"\n".join(w) + b"\n")
    (raw / "toy_aminer.json").write_bytes(b"\n".join(a) + b"\r\n")
    (sc / "toy.yaml").write_text(yaml.safe_dump({
        "intranet-server": {"ipv4_addresses": ["10.0.0.1"]},
        "davey_mail": {"groups": ["ext_mail"], "ipv4_addresses": ["10.0.0.2"]}}))
    return {"paths": {"raw_dir": str(raw), "server_configs_dir": str(sc)}, "dedup": dict(CFG["dedup"])}


def original_module():
    try:
        src = subprocess.run(["git", "show", f"{BASELINE_COMMIT}:src/preprocessing/extract_alerts.py"], cwd=ROOT,
                             capture_output=True, check=True, text=True).stdout
    except (OSError, subprocess.CalledProcessError):
        pytest.skip("baseline commit not available")
    mod = types.ModuleType("extract_alerts_original")
    exec(compile(src, "extract_alerts_original", "exec"), mod.__dict__)
    return mod


@pytest.mark.parametrize("drop_dups", [False, True])
def test_refactor_matches_original_implementation_on_edge_cases(tmp_path, drop_dups):
    cfg = write_fixture(tmp_path)
    cfg["dedup"]["drop_content_duplicates"] = drop_dups
    old_dir, new_dir = tmp_path / "old", tmp_path / "new"
    old_stats = original_module().extract_scenario({**cfg, "paths": {**cfg["paths"], "alerts_dir": str(old_dir)}}, "toy")
    new_stats = extract_alerts.extract_scenario(cfg, "toy", out_dir=str(new_dir))
    assert new_stats == old_stats and list(new_stats) == list(old_stats)
    assert (new_dir / "toy.parquet").read_bytes() == (old_dir / "toy.parquet").read_bytes()


def test_parser_behaviour_is_pinned(tmp_path):
    cfg = write_fixture(tmp_path)
    raw = cfg["paths"]["raw_dir"]
    st = Counter()
    rows = list(iter_alert_rows(lambda: open(os.path.join(raw, "toy_wazuh.json"), "rb"),
                                lambda: open(os.path.join(raw, "toy_aminer.json"), "rb"),
                                {"10.0.0.1": "intranet_server", "10.0.0.2": "ext_mail"}, cfg["dedup"], st))
    a_type = "A:NewMatchPathValueDetector:apache_status"
    assert [r["alert_type"] for r in rows] == ["W:5715", "S:2001"] + ["W:20101"] * 4 + ["S:2003", "W:5715", "W:5402",
                                                                                       "W:5716"] + [a_type] * 3
    assert [r["line_no"] for r in rows[:10]] == [1, 2, 4, 5, 6, 7, 8, 9, 10, 11]   # line 3 (paired mirror) dropped
    assert [r["is_unpaired_fast"] for r in rows[:10]] == [False, False] + [True] * 4 + [False] * 4
    assert [r["is_content_dup"] for r in rows] == [False] * 7 + [True] + [False] * 4 + [True]
    assert [r["host_role"] for r in rows[:10]] == ["intranet_server"] * 6 + ["ext_mail", "intranet_server", "unmapped",
                                                                            "intranet_server"]
    assert [r["level"] for r in rows[:10]] == [3] * 9 + [-1]
    assert [r["aminer_training"] for r in rows] == [None] * 10 + [False, True, False]
    utc = datetime(2022, 1, 25, 0, 20, 0, 1, tzinfo=timezone.utc).timestamp()
    assert rows[0]["t"] == utc and rows[10]["t"] == 1643070001.5                # Wazuh @timestamp UTC; AMiner last
    assert dict(st) == {"suricata_eve": 2, "read_wazuh_file": 11, "content_dups": 2, "unmapped_host": 1,
                        "kept_wazuh": 8, "kept_suricata": 2, "dropped_fast_mirror": 1, "unpaired_fast": 4,
                        "eve_without_mirror": 1, "read_aminer_file": 3, "kept_aminer": 3}


def run_both(tmp_path, cfg):
    """(original outcome, refactored outcome): each is ('ok', stats) or ('error', exception type)."""
    out = []
    for name, fn in (("old", lambda d: original_module().extract_scenario(
                         {**cfg, "paths": {**cfg["paths"], "alerts_dir": d}}, "toy")),
                     ("new", lambda d: extract_alerts.extract_scenario(cfg, "toy", out_dir=d))):
        d = tmp_path / name
        d.mkdir()
        (d / "toy.parquet").write_bytes(b"previous good output")
        try:
            out.append(("ok", fn(str(d))))
        except Exception as e:                                                   # noqa: BLE001 - compared below
            out.append(("error", type(e)))
        out[-1] += ((d / "toy.parquet").read_bytes() == b"previous good output",)
    return out


def test_bad_line_in_pass_one_keeps_existing_output_like_original(tmp_path):
    cfg = write_fixture(tmp_path)
    w = os.path.join(cfg["paths"]["raw_dir"], "toy_wazuh.json")
    open(w, "ab").write(b"{truncated\n")
    old, new = run_both(tmp_path, cfg)
    assert old == new == ("error", json.JSONDecodeError, True)


def test_paired_mirror_without_rule_id_raises_like_original(tmp_path):
    cfg = write_fixture(tmp_path)
    w = os.path.join(cfg["paths"]["raw_dir"], "toy_wazuh.json")
    lines = open(w, "rb").read().splitlines()
    j = json.loads(lines[2])
    del j["rule"]["id"]
    lines[2] = json.dumps(j).encode()
    open(w, "wb").write(b"\n".join(lines) + b"\n")
    old, new = run_both(tmp_path, cfg)
    assert old[:2] == new[:2] == ("error", KeyError)


def test_row_builders_need_no_file_state():
    w, a = fixture_lines()
    r = wazuh_row(json.loads(w[1]), 2)
    assert (r["source"], r["alert_type"], r["is_unpaired_fast"], r["level"]) == ("suricata", "S:2001", False, 3)
    r = aminer_row(json.loads(a[1]), 2)
    assert (r["source"], r["host_ip"], r["aminer_training"], r["level"]) == ("aminer", "10.0.0.1", True, -1)


SMALLEST = "russellmitchell"


@pytest.mark.skipif(not os.path.isfile(os.path.join(CFG["paths"]["raw_dir"], f"{SMALLEST}_wazuh.json"))
                    or not os.path.isfile(os.path.join(CFG["paths"]["alerts_dir"], f"{SMALLEST}.parquet")),
                    reason="raw data or Phase 2 alerts missing")
def test_real_scenario_reextraction_is_byte_identical(tmp_path):
    st = extract_alerts.extract_scenario(CFG, SMALLEST, out_dir=str(tmp_path))
    ref = os.path.join(CFG["paths"]["alerts_dir"], f"{SMALLEST}.parquet")
    with open(ref, "rb") as fh:
        assert (tmp_path / f"{SMALLEST}.parquet").read_bytes() == fh.read()
    assert pq.read_table(str(tmp_path / f"{SMALLEST}.parquet")).equals(pq.read_table(ref))
    with open(os.path.join(CFG["paths"]["alerts_dir"], "extraction_stats.json")) as fh:
        stats = json.load(fh)[SMALLEST]
    assert st == stats and list(st) == list(stats)
