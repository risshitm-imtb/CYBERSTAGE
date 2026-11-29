"""Phase 3 tests: exact-time features, checkpoints, causal HMM filtering, and fold isolation of every model."""
import glob
import os

import numpy as np
import pandas as pd
import pytest
import yaml

from src.data.labels import ROOT, load_config, load_labels, load_stage_mapping
from src.evaluation.checkpoints import checkpoint_table
from src.features.window_features import features_at
from src.models.baselines import Majority, Transition
from src.models.hmm import SupervisedHMM
from src.models.random_forest import RandomForest

CFG = load_config()
MCFG = yaml.safe_load(open(os.path.join(ROOT, "configs", "models.yaml")))
ACTS = CFG["case_a_actions"]
STAGE = load_stage_mapping()
B10 = os.path.join(CFG["paths"]["bins_dir"], "bins_10s")
real = pytest.mark.skipif(not glob.glob(os.path.join(B10, "*_bins.parquet")), reason="run Phase 2 first")


def toy_alerts(seed=0, n=300):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"t": np.sort(rng.uniform(0, 1000, n)), "source": rng.choice(["wazuh", "aminer"], n),
                         "alert_type": rng.choice(["W:1", "W:2", "A:x"], n), "host_role": "mail"})


def test_features_at_ignores_alerts_at_or_after_tau():
    a = toy_alerts()
    taus = np.array([200.0, 500.5, 731.0])
    f1 = features_at(a, taus, 10, [10, 60, 300], 3600)
    for i, tau in enumerate(taus):
        f2 = features_at(a[a.t < tau], [tau], 10, [10, 60, 300], 3600)
        got = f1[f1.row == i].drop(columns="row").sort_values("feature").reset_index(drop=True)
        pd.testing.assert_frame_equal(got, f2.drop(columns="row").sort_values("feature").reset_index(drop=True))


@real
def test_features_at_bin_end_match_phase2_count_features():
    s = pd.read_parquet(os.path.join(CFG["paths"]["sequences_dir"], "bins_10s", "samples.parquet"))
    f = pd.read_parquet(os.path.join(CFG["paths"]["sequences_dir"], "bins_10s", "features.parquet"))
    for sc in ("shaw", "wheeler"):
        bins = pd.read_parquet(os.path.join(B10, f"{sc}_bins.parquet"))
        a = pd.read_parquet(os.path.join(CFG["paths"]["alerts_dir"], f"{sc}.parquet"),
                            columns=["t", "source", "alert_type", "host_role"])
        ss = s[s.scenario == sc].head(40).merge(bins[["bin_idx", "t_start"]])
        new = features_at(a, (ss.t_start + 10).to_numpy(), 10, CFG["features"]["windows_s"], 3600)
        new["sample_id"] = ss.sample_id.to_numpy()[new.row]
        old = f[f.sample_id.isin(ss.sample_id)]
        key = ["sample_id", "feature"]
        cnt = lambda d: d[d.feature.str.startswith("c:")].set_index(key).value.sort_index()
        pd.testing.assert_series_equal(cnt(old), cnt(new), check_names=False, check_index_type=False)


def test_checkpoints_use_elapsed_annotated_time():
    labels = load_labels(CFG)
    cps, inel = checkpoint_table(labels, CFG, MCFG["checkpoints"])
    assert len(cps) == 62 * 3 and list(zip(inel.scenario, inel.current_action)) == [("wheeler", "webshell")]
    lab = labels.set_index(["scenario", "attack"])
    for r in cps.itertuples():
        st, en = lab.loc[(r.scenario, r.current_action), ["start", "end"]]
        assert r.tau == pytest.approx(st + r.checkpoint * (en - st))
    assert not set(cps.current_action) & set(CFG["case_b_actions"])


# ---------- synthetic multi-scenario context ----------
def toy_ctx(seed=0):
    rng = np.random.default_rng(seed)
    ctx = {"case_a_actions": ACTS, "classes": MCFG["classes"], "stage_of": STAGE, "min_train_scenarios": 2,
           "bin_s": 10, "alerts": {}, "bins": {}, "tokens": {}}
    samples, steps, feats = [], [], []
    sid = 0
    for sc in ("s1", "s2", "s3", "s4"):
        n = 200
        t0 = 10.5
        bins = pd.DataFrame({"bin_idx": np.arange(n), "t_start": t0 + 10 * np.arange(n)})
        act = np.array(["UNKNOWN"] * n, dtype=object)
        for k, a in enumerate(ACTS):
            act[50 + 10 * k: 60 + 10 * k] = a
        bins["label_action"], bins["label_case"] = act, np.where(act == "UNKNOWN", "U", "A")
        rows = []
        for i in range(n):
            k = ACTS.index(act[i]) if act[i] in ACTS else 99
            for tok in {f"W:{k}", "W:noise"} if rng.random() < 0.9 else {"W:noise"}:
                rows.append((bins.t_start[i] + rng.uniform(0, 9.9), tok))
        al = pd.DataFrame(rows, columns=["t", "alert_type"]).sort_values("t").reset_index(drop=True)
        al["source"], al["host_role"] = "wazuh", "mail"
        al["bin_idx"] = np.floor((al.t - t0) / 10).astype(int)
        ctx["tokens"][sc] = al.groupby(["bin_idx", "alert_type"]).size().rename("count").reset_index() \
            .rename(columns={"alert_type": "token"})
        ctx["alerts"][sc], ctx["bins"][sc] = al.drop(columns="bin_idx"), bins
        nxt = ACTS[1:] + ["END"]
        s = bins[bins.label_case == "A"].copy()
        s["scenario"], s["current_action"] = sc, s.label_action
        s["current_stage"] = s.current_action.map(STAGE)
        s["next_action"] = s.current_action.map(dict(zip(ACTS, nxt)))
        s["next_stage"] = s.next_action.map(lambda x: STAGE.get(x, "END"))
        s["is_boundary"], s["tau"] = False, s.t_start + 10
        s["sample_id"] = np.arange(sid, sid + len(s))
        sid += len(s)
        f = features_at(ctx["alerts"][sc], s.tau.to_numpy(), 10, [10, 60], 3600)
        f["sample_id"] = s.sample_id.to_numpy()[f.row]
        samples.append(s)
        feats.append(f.drop(columns="row"))
        steps.append(pd.DataFrame({"scenario": sc, "current_action": ACTS, "current_stage": [STAGE[a] for a in ACTS],
                                   "next_action": nxt, "next_stage": [STAGE.get(x, "END") for x in nxt]}))
    ctx["samples"], ctx["sample_feats"] = pd.concat(samples, ignore_index=True), pd.concat(feats, ignore_index=True)
    ctx["step_targets"] = pd.concat(steps, ignore_index=True)
    return ctx


MODELS = [lambda: Majority(), lambda: Transition(60, 1.0), lambda: RandomForest(0, n_estimators=50),
          lambda: SupervisedHMM(1.0, 1.0)]


@pytest.mark.parametrize("make", MODELS)
def test_models_ignore_test_scenario_labels(make):
    ctx = toy_ctx()
    train, test = ["s1", "s2", "s3"], "s4"
    rows = ctx["samples"][ctx["samples"].scenario == test]
    p1 = make().fit(ctx, train).predict(ctx, rows, ctx["sample_feats"])
    bad = {**ctx, "samples": ctx["samples"].copy(), "step_targets": ctx["step_targets"].copy(),
           "bins": dict(ctx["bins"])}
    m = bad["samples"].scenario == test
    for t in ("next_action", "next_stage", "current_action"):
        bad["samples"].loc[m, t] = np.random.default_rng(1).permutation(bad["samples"].loc[m, t].to_numpy())
    bad["step_targets"].loc[bad["step_targets"].scenario == test, "next_action"] = "END"
    b4 = bad["bins"][test].copy()
    b4["label_action"], b4["label_case"] = "UNKNOWN", "U"
    bad["bins"][test] = b4
    p2 = make().fit(bad, train).predict(bad, rows, ctx["sample_feats"])
    pd.testing.assert_frame_equal(p1, p2)


def test_models_learn_the_synthetic_signal():
    ctx = toy_ctx()
    rows = ctx["samples"][ctx["samples"].scenario == "s4"]
    for make in MODELS[2:]:
        p = make().fit(ctx, ["s1", "s2", "s3"]).predict(ctx, rows, ctx["sample_feats"])
        assert (p.pred_next_action.to_numpy() == rows.next_action.to_numpy()).mean() > 0.8


def test_hmm_posterior_ignores_future_alerts():
    ctx = toy_ctx()
    m = SupervisedHMM(1.0, 1.0).fit(ctx, ["s1", "s2", "s3"])
    tau = ctx["bins"]["s4"].t_start[105] + 4.2           # mid-bin checkpoint
    full = m.posterior_at(ctx, "s4", tau)
    cut = {**ctx, "alerts": dict(ctx["alerts"]), "tokens": dict(ctx["tokens"]), "bins": dict(ctx["bins"])}
    cut["alerts"]["s4"] = ctx["alerts"]["s4"][ctx["alerts"]["s4"].t < tau]
    cut["tokens"]["s4"] = ctx["tokens"]["s4"][ctx["tokens"]["s4"].bin_idx < 105]
    m2 = SupervisedHMM(1.0, 1.0).fit(ctx, ["s1", "s2", "s3"])
    np.testing.assert_allclose(full, m2.posterior_at(cut, "s4", tau))
