"""Leakage tests: future information, label boundaries, scenario identity / raw IPs / absolute time,
preprocessing fitted outside training folds, unknown-as-benign, cross-gap transitions, case B, dedup.

Synthetic tests always run; real-data tests run when the Phase 2 outputs exist (python -m src.pipeline).
"""
import glob
import inspect
import json
import math
import os
import re

import numpy as np
import pandas as pd
import pytest
import yaml

from src.data.labels import UNKNOWN, load_config, load_labels
from src.sequence.bins import build_bins, grid_origin
from src.sequence.samples import causal_features
from src.training.folds import FoldTransformer, loso_folds
from tests.test_pipeline_units import _toy, lab

CFG = load_config()
SEQ = CFG["paths"]["sequences_dir"]
BIN_DIRS = sorted(glob.glob(os.path.join(SEQ, "bins_*s")))
real = pytest.mark.skipif(not BIN_DIRS, reason="run python -m src.pipeline first")
IPV4 = re.compile(r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")


def bin_size(d):
    return int(re.search(r"bins_(\d+)s", d).group(1))


def load(d):
    return pd.read_parquet(os.path.join(d, "samples.parquet")), pd.read_parquet(os.path.join(d, "features.parquet"))


def bins_of(b, sc):
    d = os.path.join(CFG["paths"]["bins_dir"], f"bins_{b}s")
    return pd.read_parquet(os.path.join(d, f"{sc}_bins.parquet")), pd.read_parquet(os.path.join(d, f"{sc}_tokens.parquet"))


# ---------- future information ----------
def test_synthetic_future_alerts_do_not_change_prefix_features():
    alerts = _toy(seed=1)
    iv = lab([("a", 1100, 1300)])
    bins, tokens, _ = build_bins(alerts, iv, "toy", 10, 1, 0.5)
    before = causal_features(bins, tokens, [20, 25], 10, [10, 60, 300], 3600)
    future = alerts[alerts.t < bins.t_start.iloc[26]]
    extra = pd.DataFrame({"t": np.linspace(bins.t_start.iloc[26] + 0.01, 1499, 500), "source": "aminer",
                          "alert_type": "A:new", "host_role": "mail"})
    bins2, tokens2, _ = build_bins(pd.concat([future, extra]), iv, "toy", 10, 1, 0.5)
    after = causal_features(bins2, tokens2, [20, 25], 10, [10, 60, 300], 3600)
    key = ["sample_bin", "feature"]
    pd.testing.assert_frame_equal(before.sort_values(key).reset_index(drop=True),
                                  after.sort_values(key).reset_index(drop=True))


@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_real_features_unchanged_when_future_bins_removed(d):
    b = bin_size(d)
    samples, feats = load(d)
    rng = np.random.default_rng(0)
    for sid in rng.choice(samples.sample_id, size=min(15, len(samples)), replace=False):
        s = samples[samples.sample_id == sid].iloc[0]
        bins, tokens = bins_of(b, s.scenario)
        cut = s.bin_idx
        f = causal_features(bins[bins.bin_idx <= cut], tokens[tokens.bin_idx <= cut], [cut], b,
                            CFG["features"]["windows_s"], CFG["features"]["secs_since_last_cap_s"])
        stored = feats[feats.sample_id == sid].set_index("feature").value.sort_index()
        recomputed = f.set_index("feature").value.sort_index()
        pd.testing.assert_series_equal(stored, recomputed, check_names=False, check_index_type=False)


# ---------- labels / label boundaries ----------
def test_grid_and_features_take_no_labels():
    assert "label" not in " ".join(inspect.signature(grid_origin).parameters)
    alerts = _toy(seed=2)
    b1, t1, o1 = build_bins(alerts, lab([("a", 1100, 1200)]), "toy", 10, 7, 0.5)
    b2, t2, o2 = build_bins(alerts, lab([("a", 1013, 1477)]), "toy", 10, 7, 0.5)
    assert o1 == o2
    f1 = causal_features(b1, t1, [30, 40], 10, [10, 60], 3600)
    f2 = causal_features(b2, t2, [30, 40], 10, [10, 60], 3600)
    pd.testing.assert_frame_equal(f1, f2)


@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_no_label_boundary_on_a_bin_edge(d):
    b = bin_size(d)
    labels = load_labels(CFG)
    for sc in CFG["scenarios"]:
        bins, _ = bins_of(b, sc)
        origin = bins.t_start.iloc[0]
        for x in pd.concat([labels[labels.scenario == sc].start, labels[labels.scenario == sc].end]):
            off = (x - origin) / b
            assert abs(off - round(off)) * b > 1e-3, (sc, x)


@real
def test_real_features_ignore_label_columns():
    b = bin_size(BIN_DIRS[0])
    samples, _ = load(BIN_DIRS[0])
    s = samples[samples.scenario == "wheeler"]
    bins, tokens = bins_of(b, "wheeler")
    scrambled = bins.copy()
    scrambled["label_action"] = np.random.default_rng(0).permutation(scrambled.label_action.to_numpy())
    scrambled["label_case"] = "A"
    args = (s.bin_idx.to_numpy(), b, CFG["features"]["windows_s"], CFG["features"]["secs_since_last_cap_s"])
    pd.testing.assert_frame_equal(causal_features(bins, tokens, *args), causal_features(scrambled, tokens, *args))


# ---------- scenario identity, raw IPs, absolute time ----------
def _identifying_strings():
    out = set(CFG["scenarios"])
    for f in glob.glob(os.path.join(CFG["paths"]["server_configs_dir"], "*.yaml")):
        for key, e in yaml.safe_load(open(f)).items():
            if "ext_mail" in (e.get("groups") or []):
                out.add(key)                       # person-named hosts
            for k in ("username", "openvpn_user"):
                if e.get(k):
                    out.add(str(e[k]))
    return out


@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_features_have_no_ip_scenario_or_absolute_time(d):
    _, feats = load(d)
    names = pd.Series(feats.feature.unique())
    assert not names.str.contains(IPV4).any()
    bad = _identifying_strings()
    tokens = set(names.str.split("|").str[-1]) | set(names.str.split(":").str[-1])
    assert not (tokens & bad), tokens & bad
    assert not names.str.contains(r"time|epoch|t_start|bin_idx|scenario|host_ip|label|eval_", case=False).any()
    assert feats.value.abs().max() < 1e7       # an epoch timestamp would be ~1.6e9


@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_role_tokens_exist_in_every_scenario_config(d):
    """A role present in only some scenarios' networks would identify them; every used role must exist in all."""
    from src.preprocessing.host_roles import role_of
    per_sc = []
    for f in glob.glob(os.path.join(CFG["paths"]["server_configs_dir"], "*.yaml")):
        per_sc.append({role_of(k, e) for k, e in yaml.safe_load(open(f)).items()})
    shared = set.intersection(*per_sc)
    _, feats = load(d)
    used = set(feats.feature[feats.feature.str.contains("|R:", regex=False)].str.split("|R:", regex=False).str[-1])
    assert used and used <= shared, used - shared


# ---------- preprocessing fitted inside folds ----------
def test_loso_folds_disjoint_and_complete():
    folds = loso_folds(CFG["scenarios"])
    assert sorted(f["test"] for f in folds) == sorted(CFG["scenarios"])
    for f in folds:
        assert f["test"] not in f["train"] and len(f["train"]) == 7


def test_vocabulary_fitted_on_training_scenarios_only():
    samples = pd.DataFrame({"sample_id": [0, 1, 2], "scenario": ["tr", "tr", "te"]})
    feats = pd.DataFrame({"sample_id": [0, 1, 2, 2], "feature": ["c:w10|W:1", "c:w10|W:2", "c:w10|W:1", "c:w10|W:999"],
                          "value": [1.0, 2.0, 3.0, 4.0]})
    ft = FoldTransformer().fit(feats, samples, ["tr"], min_train_scenarios=1)
    assert "c:w10|W:999" not in ft.columns and "c:w10|UNK" in ft.columns
    Xte = ft.transform(feats, [2]).toarray()[0]
    assert Xte[ft.index["c:w10|UNK"]] == pytest.approx(np.log1p(4.0))
    # train matrix is identical whether or not the test scenario's rows are present
    a = ft.transform(feats, [0, 1]).toarray()
    b = FoldTransformer().fit(feats[feats.sample_id < 2], samples, ["tr"], min_train_scenarios=1).transform(feats[feats.sample_id < 2], [0, 1]).toarray()
    np.testing.assert_array_equal(a, b)


@real
def test_real_fold_columns_come_from_training_scenarios():
    samples, feats = load(BIN_DIRS[0])
    f = feats.merge(samples[["sample_id", "scenario"]])
    for fold in loso_folds(CFG["scenarios"]):
        ft = FoldTransformer().fit(feats, samples, fold["train"])
        train_feats = set(f.loc[f.scenario.isin(fold["train"]), "feature"])  # columns must be a subset
        assert all(c in train_feats or c.endswith("|UNK") for c in ft.columns)


# ---------- unknown, gaps, case B ----------
@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_unknown_not_benign_and_samples_only_from_case_a_bins(d):
    b = bin_size(d)
    samples, _ = load(d)
    for sc in CFG["scenarios"]:
        bins, _ = bins_of(b, sc)
        assert "BENIGN" not in set(bins.label_action)
        assert set(bins.label_case) <= {"A", "B", "U"}
        assert (bins.label_action[bins.label_case == "U"] == UNKNOWN).all()
        s = samples[samples.scenario == sc].merge(bins[["bin_idx", "label_case", "label_action"]], on="bin_idx")
        assert (s.label_case == "A").all() and (s.label_action == s.current_action).all()
    assert not set(samples.current_action) & set(CFG["case_b_actions"])
    assert not set(samples.next_action) & set(CFG["case_b_actions"])


@real
@pytest.mark.parametrize("d", BIN_DIRS)
def test_no_transition_across_long_gaps(d):
    samples, _ = load(d)
    labels = load_labels(CFG).set_index(["scenario", "attack"])
    gap = CFG["segments"]["max_gap_s"]
    for r in samples.drop_duplicates(["scenario", "current_action", "next_action"]).itertuples():
        if r.next_action == CFG["targets"]["end_token"]:
            continue
        assert labels.loc[(r.scenario, r.next_action), "start"] - labels.loc[(r.scenario, r.current_action), "end"] <= gap
    assert not ((samples.scenario == "wheeler") & (samples.current_action == "webshell")).any()
    assert not samples.crosses_gap.any()


# ---------- deduplication ----------
@real
def test_suricata_mirrors_removed_one_to_one():
    stats = json.load(open(os.path.join(CFG["paths"]["alerts_dir"], "extraction_stats.json")))
    for sc, s in stats.items():
        assert s["dropped_fast_mirror"] == s["suricata_eve"] == s["kept_suricata"]
        assert s["eve_without_mirror"] == 0 and s["unmapped_host"] == 0
        a = pd.read_parquet(os.path.join(CFG["paths"]["alerts_dir"], f"{sc}.parquet"),
                            columns=["alert_type", "is_unpaired_fast"])
        mirror_rules = a.alert_type.isin(["W:20100", "W:20101", "W:20151", "W:20152", "W:20162"])
        assert a.is_unpaired_fast[mirror_rules].all()
        assert mirror_rules.sum() == s.get("unpaired_fast", 0)


def test_single_scenario_tokens_go_to_unk():
    samples = pd.DataFrame({"sample_id": [0, 1, 2], "scenario": ["a", "b", "c"]})
    feats = pd.DataFrame({"sample_id": [0, 1, 0, 2], "feature": ["c:w10|W:1", "c:w10|W:1", "c:w10|W:7", "c:w10|W:1"],
                          "value": 1.0})
    ft = FoldTransformer().fit(feats, samples, ["a", "b"])
    assert "c:w10|W:1" in ft.columns and "c:w10|W:7" not in ft.columns   # W:7 only in scenario a
    x = ft.transform(feats, [0]).toarray()[0]
    assert x[ft.index["c:w10|UNK"]] == pytest.approx(np.log1p(1.0))
