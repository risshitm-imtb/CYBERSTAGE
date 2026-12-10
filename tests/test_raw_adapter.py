"""Stage 4.5: raw AIT-ADS alert files -> Predictor input, through the frozen shared parser (alert_records.py).

Synthetic fixtures cover each detector, malformed and unknown records, roles, mirror pairing, duplicates, ordering,
causality and streaming. Real-data tests (skipped without data/raw) check parity with data/processed/alerts and
reproduce the Phase 3C checkpoint predictions through the raw path. RAW_ADAPTER_FULL=1 runs all 8 scenarios.
"""
import builtins
import copy
import json
import os
import tracemalloc
from contextlib import contextmanager
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest
import yaml

from src.data.labels import load_config
from src.predict import artifacts as art
from src.predict import raw_adapter as ra
from src.predict.predictor import InputError, Predictor, normalise_alerts
from src.preprocessing.alert_records import iter_alert_rows
from tests.test_alert_records import FAST, eve, fast, fixture_lines, wz

CFG = load_config()
ROLES = {"10.0.0.1": "intranet_server", "10.0.0.2": "ext_mail"}
MODEL = os.path.join(art.MODELS_DIR, "rf_recency_v1", "manifest.json")
HAVE_RAW = os.path.isfile(os.path.join(CFG["paths"]["raw_dir"], "russellmitchell_wazuh.json"))
FULL = os.environ.get("RAW_ADAPTER_FULL") == "1"
needs_model = pytest.mark.skipif(not os.path.isfile(MODEL), reason="run src.predict.train first")
needs_raw = pytest.mark.skipif(not HAVE_RAW, reason="data/raw/ait_ads not present")


def amr(name="apache_status", ts=(1643070000.25, 1643070001.5), ip="10.0.0.1", training=False):
    return {"AnalysisComponent": {"AnalysisComponentType": "NewMatchPathValueDetector",
                                  "AnalysisComponentName": name, "TrainingMode": training},
            "LogData": {"DetectionTimestamp": list(ts)}, "AMiner": {"ID": ip}}


def enc(r):
    return r if isinstance(r, bytes) else json.dumps(r).encode()


def write(tmp_path, w, a=()):
    wp, ap = tmp_path / "x_wazuh.json", tmp_path / "x_aminer.json"
    wp.write_bytes(b"".join(enc(r) + b"\n" for r in w))
    ap.write_bytes(b"".join(enc(r) + b"\n" for r in a))
    return ra.RawSource(wp, ap)


def read(tmp_path, w, a=(), **kw):
    return ra.read_raw_alerts(write(tmp_path, w, a), kw.pop("roles", ROLES), **kw)


def utc(s):
    return datetime.strptime(s, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()


# --- the adapter is the shared parser, cut and projected -----------------------------------------------------------

def test_fixture_equals_shared_parser_projection(tmp_path):
    w, a = fixture_lines()
    res = read(tmp_path, w, a)
    st = {}
    from collections import Counter
    st = Counter()
    rows = list(iter_alert_rows(lambda: open(tmp_path / "x_wazuh.json", "rb"),
                                lambda: open(tmp_path / "x_aminer.json", "rb"), ROLES, CFG["dedup"], st))
    ref = pd.DataFrame(rows)[list(ra.PREDICTOR_COLUMNS)].sort_values("t", kind="stable").reset_index(drop=True)
    pd.testing.assert_frame_equal(res.alerts, ref)
    assert res.report.stats == dict(st)
    assert list(res.alerts.columns) == list(ra.PREDICTOR_COLUMNS)          # no host_ip, file, line_no, desc
    pd.testing.assert_frame_equal(normalise_alerts(res.alerts), res.alerts)


def test_each_detector_maps_to_its_type_source_and_utc_time(tmp_path):
    ts = "2022-01-25T00:20:00.000001Z"
    res = read(tmp_path, [wz(5715, ts), eve(2001, "2022-01-25T00:20:02.236435+0000")], [amr()])
    got = res.alerts.to_dict("records")
    assert got == [
        {"t": utc(ts), "source": "wazuh", "alert_type": "W:5715", "host_role": "intranet_server"},
        {"t": 1643070001.5, "source": "aminer", "alert_type": "A:NewMatchPathValueDetector:apache_status",
         "host_role": "intranet_server"},                                    # 00:20:01.5 UTC
        {"t": utc("2022-01-25T00:20:02.236435Z"), "source": "suricata", "alert_type": "S:2001",
         "host_role": "intranet_server"}]
    assert utc(ts) == datetime(2022, 1, 25, 0, 20, 0, 1, tzinfo=timezone.utc).timestamp()


def test_eve_offset_z_is_accepted(tmp_path):
    e = eve(2001, "2022-01-25T00:20:02.236435+0000")
    e["data"]["timestamp"] = "2022-01-25T00:20:02.236435Z"
    assert read(tmp_path, [e]).alerts.alert_type.tolist() == ["S:2001"]


# --- malformed records: raise (default) or skip + report ---------------------------------------------------------

def _set(r, path, v):
    r = copy.deepcopy(r)
    d = r
    for k in path[:-1]:
        d = d[k]
    if v is KeyError:
        del d[path[-1]]
    else:
        d[path[-1]] = v
    return r


GOOD_W = wz(5715, "2022-01-25T00:20:00.000001Z")
GOOD_E = eve(2001, "2022-01-25T00:20:02.236435+0000")
GOOD_F = fast(2001, "01/25/2022-00:20:02.236435", "2022-01-25T00:20:02.236435Z")
BAD_WAZUH = [
    ("invalid json", b"{not json", "JSON"),
    ("not an object", b"[1, 2]", "object"),
    ("binary", b"\xff\xfe", "JSON"),
    ("missing rule", _set(GOOD_W, ["rule"], KeyError), "rule"),
    ("missing agent.ip", _set(GOOD_W, ["agent", "ip"], KeyError), "ip"),
    ("agent.ip not a string", _set(GOOD_W, ["agent", "ip"], ["10.0.0.1"]), "agent.ip"),
    ("naive @timestamp", _set(GOOD_W, ["@timestamp"], "2022-01-25T00:20:00.000001"), "@timestamp"),
    ("offset @timestamp", _set(GOOD_W, ["@timestamp"], "2022-01-25T00:20:00.000001+01:00"), "@timestamp"),
    ("bad @timestamp", _set(GOOD_W, ["@timestamp"], "yesterday"), "@timestamp"),
    ("missing @timestamp", _set(GOOD_W, ["@timestamp"], KeyError), "@timestamp"),
    ("pre-1990 @timestamp", _set(GOOD_W, ["@timestamp"], "1970-01-01T00:00:01.000000Z"), "1990"),
    ("rule id with whitespace", _set(GOOD_W, ["rule", "id"], "5715 "), "whitespace"),
    ("bad level", _set(GOOD_W, ["rule", "level"], "high"), "level"),
    ("eve without signature_id", _set(GOOD_E, ["data", "alert", "signature_id"], KeyError), "signature_id"),
    ("eve non-UTC offset", _set(GOOD_E, ["data", "timestamp"], "2022-01-25T00:20:02.236435+0100"), "UTC"),
    ("eve bad timestamp", _set(GOOD_E, ["data", "timestamp"], "nope"), "timestamp"),
    ("mirror without predecoder", _set(GOOD_F, ["predecoder"], KeyError), "predecoder"),
    ("aminer record in wazuh file", amr(), "@timestamp"),
    ("line too long", b'{"x": "' + b"a" * ra.MAX_LINE_BYTES + b'"}', "longer than"),
]
GOOD_A = amr()
BAD_AMINER = [
    ("invalid json", b"{", "JSON"),
    ("missing DetectionTimestamp", _set(GOOD_A, ["LogData", "DetectionTimestamp"], KeyError), "DetectionTimestamp"),
    ("empty DetectionTimestamp", _set(GOOD_A, ["LogData", "DetectionTimestamp"], []), "DetectionTimestamp"),
    ("DetectionTimestamp as string", _set(GOOD_A, ["LogData", "DetectionTimestamp"], ["1643070001.5"]), "number"),
    ("DetectionTimestamp as bool", _set(GOOD_A, ["LogData", "DetectionTimestamp"], [True]), "number"),
    ("DetectionTimestamp in ms", _set(GOOD_A, ["LogData", "DetectionTimestamp"], [1643070001500.0]), "milliseconds"),
    ("DetectionTimestamp NaN", b'{"AnalysisComponent": {"AnalysisComponentType": "T", "AnalysisComponentName": "n"},'
                               b' "LogData": {"DetectionTimestamp": [NaN]}, "AMiner": {"ID": "10.0.0.1"}}', "finite"),
    ("missing AMiner.ID", _set(GOOD_A, ["AMiner"], KeyError), "AMiner"),
    ("AMiner.ID not a string", _set(GOOD_A, ["AMiner", "ID"], 7), "AMiner.ID"),
    ("component name with whitespace", _set(GOOD_A, ["AnalysisComponent", "AnalysisComponentName"], "x "),
     "whitespace"),
    ("wazuh record in aminer file", GOOD_W, "LogData"),
]


@pytest.mark.parametrize("name,bad,why", BAD_WAZUH, ids=[c[0] for c in BAD_WAZUH])
def test_malformed_wazuh_line_raises_with_location_or_is_skipped(tmp_path, name, bad, why):
    with pytest.raises(InputError, match=r"x_wazuh\.json:2: ") as e:
        read(tmp_path, [GOOD_W, bad])
    assert why in str(e.value) and len(str(e.value)) < 600 and "10.0.0" not in str(e.value)
    res = read(tmp_path, [GOOD_W, bad], on_error="skip")
    assert res.alerts.alert_type.tolist() == ["W:5715"]
    assert res.report.rejected_total == 1
    (r,) = res.report.rejected
    assert (r.file, r.line_no) == ("x_wazuh.json", 2) and why in r.reason


@pytest.mark.parametrize("name,bad,why", BAD_AMINER, ids=[c[0] for c in BAD_AMINER])
def test_malformed_aminer_line_raises_with_location_or_is_skipped(tmp_path, name, bad, why):
    with pytest.raises(InputError, match=r"x_aminer\.json:1: ") as e:
        read(tmp_path, [GOOD_W], [bad])
    assert why in str(e.value) and "10.0.0" not in str(e.value)
    res = read(tmp_path, [GOOD_W], [bad, GOOD_A], on_error="skip")
    assert res.alerts.source.tolist() == ["wazuh", "aminer"] and res.report.rejected_total == 1


def test_skipping_a_bad_eve_leaves_its_mirror_unpaired_and_reported(tmp_path):
    bad_eve = _set(GOOD_E, ["data", "timestamp"], "2022-01-25T00:20:02.236435+0100")
    res = read(tmp_path, [bad_eve, GOOD_F], on_error="skip")
    assert res.alerts.alert_type.tolist() == ["W:20101"]
    assert res.report.stats["unpaired_fast"] == 1 and res.report.rejected_total == 1


def test_rejected_list_is_bounded_but_counted(tmp_path):
    res = read(tmp_path, [GOOD_W] + [b"{"] * (ra.MAX_REPORTED + 5), on_error="skip")
    assert res.report.rejected_total == ra.MAX_REPORTED + 5 and len(res.report.rejected) == ra.MAX_REPORTED


@pytest.mark.parametrize("kw", [{"on_error": "ignore"}, {"roles": {"10.0.0.1": 3}}, {"roles": ["10.0.0.1"]},
                                {"tau": "2022-01-25T00:00:00"}, {"tau": float("nan")}])
def test_bad_arguments_raise_input_error(tmp_path, kw):
    with pytest.raises(InputError):
        read(tmp_path, [GOOD_W], **kw)


# --- unknown alerts are passed through, never dropped as benign --------------------------------------------------

@needs_model
def test_unknown_rule_and_component_pass_through_and_are_reported_by_the_predictor(tmp_path):
    w = [wz(5715, "2022-01-25T00:20:00.000001Z"), wz(999999, "2022-01-25T00:20:01.000000Z")]
    res = read(tmp_path, w, [amr(name="never_seen_component", ts=(1643070002.0,))])
    assert res.alerts.alert_type.tolist() == ["W:5715", "W:999999", "A:NewMatchPathValueDetector:never_seen_component"]
    out = Predictor.load().predict(res.alerts, tau=1643070003.0)
    assert out.evidence["unknown_type_alerts"] >= 2
    assert "unknown_alert_types" in [w["code"] for w in out.warnings]


# --- host roles ----------------------------------------------------------------------------------------------------

def test_roles_from_official_config_with_ext_mail_group_and_unmapped(tmp_path):
    sc = tmp_path / "server_configs"
    sc.mkdir()
    (sc / "toy.yaml").write_text(yaml.safe_dump({
        "intranet-server": {"ipv4_addresses": ["10.0.0.1"]},
        "davey_mail": {"groups": ["ext_mail"], "ipv4_addresses": ["10.0.0.2"]}}))
    roles = ra.load_roles("toy", sc)
    assert roles == ROLES
    w = [wz(1, "2022-01-25T00:20:00.000000Z"), wz(2, "2022-01-25T00:20:01.000000Z", ip="10.0.0.2"),
         wz(3, "2022-01-25T00:20:02.000000Z", ip="10.9.9.9")]
    res = read(tmp_path, w, roles=roles)
    assert res.alerts.host_role.tolist() == ["intranet_server", "ext_mail", "unmapped"]
    assert res.report.stats["unmapped_host"] == 1


def test_role_config_errors_raise_input_error(tmp_path):
    (tmp_path / "bad.yaml").write_text(yaml.safe_dump({"a": {"ipv4_addresses": ["1.1.1.1"]},
                                                       "b": {"ipv4_addresses": ["1.1.1.1"]}}))
    with pytest.raises(InputError, match="two roles"):
        ra.load_roles("bad", tmp_path)
    with pytest.raises(InputError, match="missing"):
        ra.load_roles("missing", tmp_path)


# --- mirror pairing (1:1) and duplicates ---------------------------------------------------------------------------

def test_mirror_is_dropped_even_before_its_eve_twin(tmp_path):
    res = read(tmp_path, [GOOD_F, GOOD_E])
    assert res.alerts.alert_type.tolist() == ["S:2001"] and res.report.stats["dropped_fast_mirror"] == 1


def test_one_eve_two_mirrors_drops_one_keeps_one_and_unpaired_mirror_is_kept(tmp_path):
    other = fast(2002, "01/25/2022-00:21:00.000000", "2022-01-25T00:21:00.000000Z")
    res = read(tmp_path, [GOOD_E, GOOD_F, GOOD_F | {"id": "copy"}, other])
    assert res.alerts.alert_type.tolist() == ["S:2001", "W:20101", "W:20101"]
    assert res.report.stats["dropped_fast_mirror"] == 1 and res.report.stats["unpaired_fast"] == 2


def test_eve_without_mirror_and_content_duplicates_are_kept(tmp_path):
    res = read(tmp_path, [GOOD_E, GOOD_W, GOOD_W | {"id": "other"}], [GOOD_A, GOOD_A])
    assert len(res.alerts) == 5
    assert res.report.stats["eve_without_mirror"] == 1 and res.report.stats["content_dups"] == 2


# --- ordering, determinism, empty input ----------------------------------------------------------------------------

def test_out_of_order_lines_are_sorted_stably_and_counted(tmp_path):
    w = [wz(3, "2022-01-25T00:20:03.000000Z"), wz(1, "2022-01-25T00:20:01.000000Z"),
         wz(2, "2022-01-25T00:20:01.000000Z")]
    a = [amr(name="tie", ts=(utc("2022-01-25T00:20:01.000000Z"),))]
    res = read(tmp_path, w, a)
    assert res.alerts.alert_type.tolist() == ["W:1", "W:2", "A:NewMatchPathValueDetector:tie", "W:3"]
    assert res.report.out_of_order_lines == {"x_wazuh.json": 2, "x_aminer.json": 0}


def test_same_input_gives_identical_output_and_report(tmp_path):
    w, a = fixture_lines()
    r1, r2 = read(tmp_path, w, a, tau=1643070001.0), read(tmp_path, w, a, tau=1643070001.0)
    pd.testing.assert_frame_equal(r1.alerts, r2.alerts)
    assert r1.report.to_dict() == r2.report.to_dict()
    json.dumps(r1.report.to_dict())


@pytest.mark.parametrize("tau", [None, 1500000000.0])
def test_empty_input_gives_typed_empty_frame(tmp_path, tau):
    w, a = fixture_lines()
    res = read(tmp_path, [] if tau is None else w, [] if tau is None else a, tau=tau)
    assert len(res.alerts) == 0 and list(res.alerts.columns) == list(ra.PREDICTOR_COLUMNS)
    assert res.alerts.t.dtype == float
    if tau is not None:
        assert sum(res.report.excluded_at_or_after_tau.values()) == len(w) + len(a)


def test_missing_aminer_source_is_allowed(tmp_path):
    wp = tmp_path / "w.json"
    wp.write_bytes(enc(GOOD_W) + b"\n")
    res = ra.read_raw_alerts(ra.RawSource(wp), ROLES)
    assert res.alerts.alert_type.tolist() == ["W:5715"]


@needs_model
def test_empty_input_abstains_through_predict_raw(tmp_path):
    out, rep = ra.predict_raw(Predictor.load(), write(tmp_path, [], []), ROLES)
    assert out.status == "abstained" and rep.rejected_total == 0


# --- causality: nothing at or after tau can influence the output ---------------------------------------------------

TAU = utc("2022-01-25T00:22:00.000000Z")


def test_records_at_or_after_tau_change_nothing_but_the_excluded_count(tmp_path):
    w, a = fixture_lines()
    base = read(tmp_path, w, a, tau=TAU)
    late_w = [wz(7, "2022-01-25T00:22:00.000000Z"), eve(2002, "2022-01-25T00:23:00.000000+0000"),
              _set(GOOD_E, ["@timestamp"], "2022-01-25T00:30:00.000000Z") | {"data": {"timestamp": "x"}}]
    later = read(tmp_path, w[:3] + late_w + w[3:], a + [amr(ts=(TAU + 5,))], tau=TAU)
    pd.testing.assert_frame_equal(later.alerts, base.alerts)
    assert later.report.rejected_total == 0                       # future body errors are not inspected
    assert sum(later.report.excluded_at_or_after_tau.values()) == \
        sum(base.report.excluded_at_or_after_tau.values()) + 4


def test_eve_twin_after_tau_cannot_remove_a_mirror_before_tau(tmp_path):
    mirror = fast(2001, "01/25/2022-00:20:02.236435", "2022-01-25T00:20:02.236435Z")
    twin = _set(GOOD_E, ["@timestamp"], "2022-01-25T00:25:00.000000Z")      # crafted: twin reported after tau
    cut = read(tmp_path, [mirror, twin], tau=TAU)
    assert cut.alerts.alert_type.tolist() == ["W:20101"] and cut.report.stats["unpaired_fast"] == 1
    assert read(tmp_path, [mirror, twin]).alerts.alert_type.tolist() == ["S:2001"]   # whole-file pairing differs


def test_adapter_cut_equals_reading_everything_then_cutting(tmp_path):
    w, a = fixture_lines()
    full = read(tmp_path, w, a).alerts
    for tau in sorted(set(full.t)) + [full.t.max() + 1]:
        cut, ref = read(tmp_path, w, a, tau=tau).alerts, full[full.t < tau].reset_index(drop=True)
        if len(ref) == 0:                 # normalise_alerts' empty frame has object columns (pandas infers str else)
            assert len(cut) == 0
        else:
            pd.testing.assert_frame_equal(cut, ref)


def test_labels_and_processed_data_are_never_opened(tmp_path, monkeypatch):
    w, a = fixture_lines()
    src = write(tmp_path, w, a)
    seen, real_open = [], builtins.open
    monkeypatch.setattr(builtins, "open", lambda f, *x, **k: seen.append(str(f)) or real_open(f, *x, **k))
    ra.read_raw_alerts(src, ROLES, tau=TAU)
    assert seen and all(p.endswith(("x_wazuh.json", "x_aminer.json")) for p in seen)


# --- streaming -----------------------------------------------------------------------------------------------------

class Counting:
    """Opener over a generated line stream: never materialised, counts opens."""

    def __init__(self, make):
        self.make, self.opens = make, 0

    @contextmanager
    def __call__(self):
        self.opens += 1
        yield self.make()


def test_large_input_is_streamed_with_bounded_memory():
    n = 200_000
    t0 = utc("2022-01-25T00:00:00.000000Z")

    def lines():
        for i in range(n):
            ts = datetime.fromtimestamp(t0 + i * 0.01, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
            yield enc(wz(5715 + i % 7, ts, desc="Wazuh rule " + "x" * 300)) + b"\n"

    w, a = Counting(lines), Counting(lambda: iter(()))
    tracemalloc.start()
    res = ra.read_raw_alerts(ra.RawSource(w, a), ROLES, tau=t0 + 100.0)       # first 10,000 records
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert len(res.alerts) == 10_000 and res.report.excluded_at_or_after_tau["wazuh"] == n - 10_000
    assert (w.opens, a.opens) == (2, 1)
    assert peak < 40e6, peak                     # all 200k lines (~80 MB as JSON) would not fit


def test_source_that_changes_between_passes_is_rejected():
    calls = []

    def lines():
        calls.append(1)
        k = 2 if len(calls) == 1 else 3
        return iter([enc(wz(i, f"2022-01-25T00:20:0{i}.000000Z")) + b"\n" for i in range(k)])

    with pytest.raises(InputError, match="changed between"):
        ra.read_raw_alerts(ra.RawSource(Counting(lines), Counting(lambda: iter(()))), ROLES)


# --- real data: parity with the processed training alerts and the Phase 3C checkpoints -----------------------------

def _scenarios():
    return CFG["scenarios"] if FULL else ["russellmitchell"]


needs_processed = pytest.mark.skipif(
    not all(os.path.isfile(os.path.join(CFG["paths"]["alerts_dir"], f"{sc}.parquet")) for sc in _scenarios()),
    reason="run python -m src.preprocessing.extract_alerts first")


def _processed(sc):
    a = pd.read_parquet(os.path.join(CFG["paths"]["alerts_dir"], f"{sc}.parquet"), columns=list(ra.PREDICTOR_COLUMNS))
    return a.sort_values("t", kind="stable").reset_index(drop=True)


@needs_raw
@needs_processed
@pytest.mark.parametrize("sc", _scenarios())
def test_raw_scenario_equals_processed_training_alerts(sc):
    res = ra.read_raw_alerts(ra.RawSource.for_scenario(sc), ra.load_roles(sc))
    pd.testing.assert_frame_equal(res.alerts, _processed(sc))
    with open(os.path.join(CFG["paths"]["alerts_dir"], "extraction_stats.json")) as fh:
        assert res.report.stats == json.load(fh)[sc]
    assert res.report.rejected_total == 0 and res.report.out_of_order_lines == \
        {f"{sc}_wazuh.json": 0, f"{sc}_aminer.json": 0}


@needs_raw
@needs_processed
@pytest.mark.parametrize("sc", _scenarios())
def test_raw_prefix_at_random_taus_equals_processed_prefix(sc):
    full = _processed(sc)
    rng = np.random.default_rng(45)
    src, roles = ra.RawSource.for_scenario(sc), ra.load_roles(sc)
    for tau in rng.uniform(full.t.iloc[0], full.t.iloc[-1], 5 if FULL else 12):
        cut = ra.read_raw_alerts(src, roles, tau=tau).alerts
        pd.testing.assert_frame_equal(cut, full[full.t < tau].reset_index(drop=True))


@needs_raw
@needs_model
def test_checkpoint_predictions_through_the_raw_path_reproduce_phase3c():
    from src.predict.config import final_inputs
    from src.training import run_phase3 as p3
    eff, cfg, mcfg = final_inputs()
    from src.data.labels import load_labels
    cps, _ = p3.checkpoint_table(load_labels(cfg), cfg, mcfg["checkpoints"])
    cps.insert(0, "sample_id", p3.CP_OFFSET + np.arange(len(cps)))
    ref = pd.read_csv(os.path.join(art.ROOT, "results", "phase3c", "fixed_B_recency", "predictions.csv"))
    ref = ref[ref.eval_kind == "checkpoint"].set_index("sample_id")
    n = 0
    for sc in _scenarios():
        p, src, roles = Predictor.load(fold=sc), ra.RawSource.for_scenario(sc), ra.load_roles(sc)
        once = ra.read_raw_alerts(src, roles).alerts                  # replay (Q1): parse once, let predict cut
        for r in cps[cps.scenario == sc].itertuples():
            res, rep = ra.predict_raw(p, src, roles, tau=r.tau)       # strictly causal path: cut before pairing
            assert rep.rejected_total == 0
            assert p.predict(once, tau=r.tau).to_dict()["prediction"] == res.prediction
            for t in ("next_action", "next_stage"):
                assert res.prediction[t] == ref.loc[r.sample_id, "pred_" + t]
                assert abs(res.confidence[t]["top_vote_share"] - ref.loc[r.sample_id, "conf_" + t]) <= 1e-12
            n += 1
    assert n == (186 if FULL else int((cps.scenario == "russellmitchell").sum())) and n > 0
