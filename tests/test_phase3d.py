"""Phase 3D robustness (reports/phase3d_robustness_design.md §2.1, §4, §5, §6).

Synthetic frames pin every perturbation, the fast metrics and the bootstrap; real-artifact tests (skipped without the
git-ignored models) pin the F0 gate, determinism, abstention and the preservation guarantees of a pilot run.
"""
import ast
import json
import os
import shutil

import numpy as np
import pandas as pd
import pytest

from src.data.labels import ROOT
from src.evaluation.metrics import bootstrap_macro_f1, compute
from src.experiments import perturb
from src.experiments import phase3d as p3d
from src.features.window_features import features_at
from src.predict import artifacts as art

HAVE_MODELS = os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "folds", "fox.joblib")) and \
    os.path.isfile(os.path.join(ROOT, "data", "processed", "alerts", "fox.parquet"))
needs_models = pytest.mark.skipif(not HAVE_MODELS, reason="models or processed alerts not present")
SOURCES = ["wazuh", "suricata", "aminer"]


def frame(n=4000, seed=0):
    rng = np.random.default_rng(seed)
    t = 1.6e9 + np.sort(rng.integers(0, 4 * 7200, n)) * 0.25         # exactly representable times
    return pd.DataFrame({"t": t, "source": rng.choice(SOURCES, n), "alert_type": rng.choice(list("abcdef"), n),
                         "host_role": rng.choice(["web", "fw", "user"], n)})


# --- perturbations --------------------------------------------------------------------------------------------

def test_perturb_imports_nothing_label_related():
    tree = ast.parse(open(perturb.__file__).read())
    mods = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names} | \
           {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
    assert mods == {"numpy", "pandas"}


def test_dropout_rate_within_binomial_tolerance_and_input_untouched():
    a = frame(20000)
    before = a.copy()
    for p in (0.1, 0.5, 0.9):
        kept = len(perturb.dropout(a, np.random.default_rng(1), p))
        sd = np.sqrt(len(a) * p * (1 - p))
        assert abs(kept - len(a) * (1 - p)) < 5 * sd
    pd.testing.assert_frame_equal(a, before)
    assert len(perturb.dropout(a, np.random.default_rng(1), 1.0)) == 0


def test_keep_sources():
    a = frame()
    b = perturb.keep_sources(a, None, ["suricata"])
    assert set(b.source) == {"suricata"} and len(b) == (a.source == "suricata").sum()


def test_uniform_delay_equals_earlier_cut():
    a, d = frame(), 300
    taus = 1.6e9 + np.array([900.0, 2400.25, 5000.5, 7199.75])
    f1 = features_at(perturb.delay(a, None, d), taus, 10, [10, 60, 300, 900], 3600, 7200)
    f2 = features_at(a, taus - d, 10, [10, 60, 300, 900], 3600, 7200)
    key = ["row", "feature"]
    pd.testing.assert_frame_equal(f1.sort_values(key).reset_index(drop=True), f2.sort_values(key).reset_index(drop=True))


def test_single_detector_lag_shifts_only_that_detector():
    a = frame()
    b = perturb.delay(a, None, 300, ["aminer"])
    for s in SOURCES:
        x, y = np.sort(a.t[a.source == s].to_numpy()), np.sort(b.t[b.source == s].to_numpy())
        np.testing.assert_array_equal(y, x + (300 if s == "aminer" else 0))


def test_jitter_keeps_count_and_content():
    a = frame()
    b = perturb.jitter(a, np.random.default_rng(3), 60)
    assert len(b) == len(a) and b.t.is_monotonic_increasing
    cols = ["source", "alert_type", "host_role"]
    assert sorted(map(tuple, a[cols].to_numpy())) == sorted(map(tuple, b[cols].to_numpy()))


def test_type_corruption_keeps_time_detector_role():
    a = frame(20000)
    vocab = ["v1", "v2", "v3"]
    b = perturb.type_corrupt(a, np.random.default_rng(4), 0.25, vocab)
    pd.testing.assert_frame_equal(a[["t", "source", "host_role"]], b[["t", "source", "host_role"]])
    changed = (a.alert_type != b.alert_type)
    assert set(b.alert_type[changed]) <= set(vocab)
    assert abs(changed.mean() - 0.25) < 0.02


def test_spurious_insertion_count_span_and_originals_kept():
    a = frame(1000)
    pool = (np.array(["wazuh", "aminer"], object), np.array(["web", "fw"], object))
    b = perturb.spurious(a, np.random.default_rng(5), 0.5, ["v1", "v2"], pool)
    assert len(b) == 1500 and b.t.min() >= a.t.min() and b.t.max() <= a.t.max()
    extra = b[b.alert_type.isin(["v1", "v2"])]
    assert len(extra) == 500 and set(zip(extra.source, extra.host_role)) <= {("wazuh", "web"), ("aminer", "fw")}
    orig = b[~b.alert_type.isin(["v1", "v2"])].reset_index(drop=True)
    pd.testing.assert_frame_equal(orig, a.sort_values("t", kind="stable").reset_index(drop=True))


def test_determinism_by_seed():
    a = frame()
    pcfg = p3d.load_pcfg()
    for ci, cond in enumerate(pcfg["conditions"]):
        if cond["kind"] not in perturb.STOCHASTIC:
            continue
        s = p3d.seed_of(pcfg, ci, 7)
        args = (["v1", "v2"], (np.array(["wazuh"], object), np.array(["web"], object)))
        x = perturb.apply(a, cond, np.random.default_rng([s, 2]), *args)
        y = perturb.apply(a, cond, np.random.default_rng([s, 2]), *args)
        z = perturb.apply(a, cond, np.random.default_rng([s, 3]), *args)
        pd.testing.assert_frame_equal(x, y)
        assert not x.equals(z)


def test_config_grid_is_the_registered_one():
    pcfg = p3d.load_pcfg()
    conds = pcfg["conditions"]
    assert len(conds) == 25 and sum(c["kind"] in perturb.STOCHASTIC for c in conds) == 14
    assert conds[0]["kind"] == "clean" and pcfg["seeds"]["n"] == 20
    assert p3d.seed_of(pcfg, 3, 19) == 20261129 + 3000 + 19


# --- metrics --------------------------------------------------------------------------------------------------

def test_fast_scores_equal_metrics_compute_with_abstentions():
    classes = ["a", "b", "c", "d"]
    rng = np.random.default_rng(0)
    for _ in range(20):
        n = 60
        df = pd.DataFrame({"scenario": rng.choice(["s1", "s2"], n), "checkpoint": 0.5,
                           "y": rng.choice(classes[:3], n),
                           "pred_y": rng.choice(classes + [p3d.ABSTAIN], n)})
        C = p3d.confusion(df, "y", classes, ["s1", "s2"], [0.5], p3d.ABSTAIN).sum(0)[0]
        s, ref = p3d.scores(C), compute(df.y, df.pred_y, classes)
        assert np.isclose(s["macro_f1"], ref["macro_f1"]) and np.isclose(s["accuracy"], ref["accuracy"])
        assert np.isclose(s["balanced_accuracy"], ref["balanced_accuracy"])
        ans = df[df.pred_y != p3d.ABSTAIN]
        assert np.isclose(p3d.scores(C, answered_only=True)["macro_f1"], compute(ans.y, ans.pred_y, classes)["macro_f1"])


def test_all_abstained_scores_zero_and_sentinel_is_not_a_class():
    df = pd.DataFrame({"scenario": "s1", "checkpoint": 0.5, "y": ["a", "b", "b"], "pred_y": p3d.ABSTAIN})
    s = p3d.scores(p3d.confusion(df, "y", ["a", "b", "c"], ["s1"], [0.5], p3d.ABSTAIN)[0, 0])
    assert s["macro_f1"] == 0 and s["accuracy"] == 0 and s["present"].sum() == 2


def test_vectorised_bootstrap_equals_metrics_bootstrap():
    classes = ["a", "b", "c"]
    rng = np.random.default_rng(1)
    scen = [f"s{i}" for i in range(8)]
    df = pd.DataFrame({"scenario": rng.choice(scen, 200), "checkpoint": 0.5, "y": rng.choice(classes, 200),
                       "pred_y": rng.choice(classes, 200)})
    W = p3d.bootstrap_weights(len(scen), 300, 20261129)
    C = p3d.confusion(df, "y", classes, scen, [0.5], p3d.ABSTAIN)[:, 0]
    fast = p3d.ci(p3d.scores(np.einsum("rs,sab->rab", W, C))["macro_f1"])
    ref = bootstrap_macro_f1(df.rename(columns={"y": "y_true", "pred_y": "y_pred"}), classes, 300, 20261129)
    np.testing.assert_allclose(fast, ref)


def test_writer_refuses_paths_outside_results_phase3d():
    with pytest.raises(ValueError):
        p3d.check_out(os.path.join(ROOT, "results", "phase3c"))
    with pytest.raises(ValueError):
        p3d.check_out(os.path.join(ROOT, "results", "phase3d", "..", "phase3"))
    assert p3d.check_out(os.path.join(ROOT, "results", "phase3d", "x")).endswith(os.path.join("phase3d", "x"))


# --- real artifacts -------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def ctx():
    pcfg = p3d.load_pcfg()
    return pcfg, p3d.setup(pcfg)


@needs_models
def test_clean_gate_and_determinism_and_abstention(ctx):
    pcfg, c = ctx
    clean = p3d.run_condition(c, pcfg, 0, pcfg["conditions"][0], None)
    assert p3d.gate(c, pcfg, clean)["passed"]                         # exact Phase 3C reproduction, both paths
    ci = next(i for i, x in enumerate(pcfg["conditions"]) if x["name"] == "F5_typecorrupt_0.25")
    x = p3d.run_condition(c, pcfg, ci, pcfg["conditions"][ci], 4)
    y = p3d.run_condition(c, pcfg, ci, pcfg["conditions"][ci], 4)
    pd.testing.assert_frame_equal(x, y)
    rows = c["cps"][c["cps"].scenario == "russellmitchell"]
    gone = perturb.dropout(c["alerts"]["russellmitchell"], np.random.default_rng(0), 1.0)
    p = p3d.predict_batch(c["preds"]["russellmitchell"], gone, rows)
    assert (p.status == "abstained").all() and (p.pred_next_action == p3d.ABSTAIN).all()
    assert (p.warnings == "no_evidence").all()


def _snapshot():
    skip = {".git", "__pycache__", ".pytest_cache", "node_modules"}
    out = {}
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in skip]
        if os.path.realpath(d).startswith(os.path.realpath(p3d.OUT_ROOT)):
            continue
        for f in files:
            st = os.stat(os.path.join(d, f))
            out[os.path.relpath(os.path.join(d, f), ROOT)] = (st.st_size, st.st_mtime_ns)
    return out


@needs_models
def test_pilot_run_preserves_every_frozen_file_and_writes_only_results_phase3d():
    out = os.path.join(p3d.OUT_ROOT, "_pytest_pilot")
    shutil.rmtree(out, ignore_errors=True)
    hashes, snap = p3d.preserved_hashes(), _snapshot()
    try:
        info = p3d.run(["F2_suricata_only"], out=out, log=lambda *_: None)
        assert info["preservation"]["ok"] and info["gate"]["passed"]
        assert p3d.preserved_hashes() == hashes and _snapshot() == snap
        assert sorted(os.listdir(out)) == sorted(p3d.OUTPUT_FILES)
        with pytest.raises(FileExistsError):
            p3d.run(["F2_suricata_only"], out=out, log=lambda *_: None)
    finally:
        shutil.rmtree(out, ignore_errors=True)
    assert any(k.startswith("models/rf_recency_v1/folds/") for k in hashes)
    assert any(k.startswith("results/phase3c/") for k in hashes) and "data/raw/ait_ads/labels.csv" in hashes


@pytest.mark.skipif(not os.path.isfile(os.path.join(p3d.OUT_ROOT, "run_info.json")), reason="no full run yet")
def test_full_run_record():
    info = json.load(open(os.path.join(p3d.OUT_ROOT, "run_info.json")))
    assert info["gate"]["passed"] and info["preservation"]["ok"] and not info["preservation"]["changed"]
    assert len(info["conditions_run"]) == 25 and info["n_seeds"] == 20
    assert all(len(v) == 20 * 8 for v in info["generator_keys"].values()) and len(info["generator_keys"]) == 14


@pytest.mark.skipif(not os.path.isfile(os.path.join(p3d.OUT_ROOT, "r2", "run_info.json")), reason="no R2 run yet")
def test_r2_run_record():
    info = json.load(open(os.path.join(p3d.OUT_ROOT, "r2", "run_info.json")))
    assert info["gate"]["clean_refit_equals_frozen_fold_models"] and info["models_saved"] is False
    assert info["preservation"]["ok"] and not info["preservation"]["changed"]
    assert info["conditions"] == p3d.load_pcfg()["r2_subset_not_run"]
