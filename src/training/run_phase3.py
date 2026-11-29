"""Phase 3: LOSO evaluation of majority, transition, Random Forest and HMM models.

Evaluation sets (all LOSO, identical folds for every model):
  bins_primary        every case-A test bin except flagged step-boundary bins (primary bin-level evaluation)
  bins_with_boundary  every case-A test bin (sensitivity: boundary bins included, majority-overlap label rule)
  cp_25 / cp_50 / cp_75  one prediction per eligible annotated step at 25/50/75 % of its elapsed duration

Training always uses every training-fold sample (boundary bins keep their documented majority label);
boundary exclusion applies to evaluation only, as decided for Phase 3.

Usage: python -m src.training.run_phase3 [model ...]     (default: majority transition random_forest hmm)
Outputs: results/phase3/{predictions/*.csv, metrics/*.json, summary.csv, run_config.json, ...}
"""
import json
import os
import platform
import sys
import time

import numpy as np
import pandas as pd
import yaml

from src.data.labels import ROOT, load_config, load_labels, load_stage_mapping
from src.evaluation.checkpoints import checkpoint_table
from src.evaluation.metrics import bootstrap_macro_f1, compute
from src.features.window_features import features_at
from src.models.baselines import Majority, Transition
from src.models.hmm import SupervisedHMM
from src.models.random_forest import PermutedLabelRF, RandomForest
from src.training.folds import loso_folds

OUT = os.path.join(ROOT, "results", "phase3")
CP_OFFSET = 10_000_000     # checkpoint row ids live in their own id range
TARGETS = ("next_action", "next_stage")


def load_mcfg():
    with open(os.path.join(ROOT, "configs", "models.yaml")) as fh:
        return yaml.safe_load(fh)


def build_context(cfg, mcfg, alert_filter=None, recency_cap_s=None):
    """alert_filter(scenario, alerts) -> alerts and recency_cap_s are Phase 3B hooks; both default to off."""
    b = mcfg["bin_s"]
    labels = load_labels(cfg)
    seq = os.path.join(cfg["paths"]["sequences_dir"], f"bins_{b}s")
    bdir = os.path.join(cfg["paths"]["bins_dir"], f"bins_{b}s")
    samples = pd.read_parquet(os.path.join(seq, "samples.parquet"))
    ctx = {"cfg": cfg, "bin_s": b, "labels": labels, "stage_of": load_stage_mapping(),
           "classes": mcfg["classes"], "case_a_actions": cfg["case_a_actions"],
           "min_train_scenarios": cfg["folds"]["min_train_scenarios"], "alerts": {}, "bins": {}, "tokens": {}}
    cps, inel = checkpoint_table(labels, cfg, mcfg["checkpoints"])
    cps.insert(0, "sample_id", CP_OFFSET + np.arange(len(cps)))
    sf, cf, s_parts = [], [], []
    for sc in cfg["scenarios"]:
        a = pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{sc}.parquet"),
                            columns=["t", "source", "alert_type", "host_role"]).sort_values("t", kind="stable")
        if alert_filter is not None:
            a = alert_filter(sc, a)
        ctx["alerts"][sc] = a.reset_index(drop=True)
        ctx["bins"][sc] = pd.read_parquet(os.path.join(bdir, f"{sc}_bins.parquet"))
        ctx["tokens"][sc] = pd.read_parquet(os.path.join(bdir, f"{sc}_tokens.parquet"))
        s = samples[samples.scenario == sc].merge(ctx["bins"][sc][["bin_idx", "t_start"]], on="bin_idx")
        s["tau"] = s.t_start + b                         # a bin sample is cut at its bin end
        s_parts.append(s)
        win, cap = cfg["features"]["windows_s"], cfg["features"]["secs_since_last_cap_s"]
        f = features_at(a, s.tau.to_numpy(), b, win, cap, recency_cap_s)
        f["sample_id"] = s.sample_id.to_numpy()[f.row]
        sf.append(f.drop(columns="row"))
        c = cps[cps.scenario == sc]
        f = features_at(a, c.tau.to_numpy(), b, win, cap, recency_cap_s)
        f["sample_id"] = c.sample_id.to_numpy()[f.row]
        cf.append(f.drop(columns="row"))
        # evidence available inside the step so far (documentation of hard checkpoints)
        cps.loc[c.index, "n_alerts_in_step_so_far"] = [
            int(((a.t >= r.step_start) & (a.t < r.tau)).sum()) for r in c.itertuples()]
    ctx["samples"] = pd.concat(s_parts, ignore_index=True)
    ctx["sample_feats"] = pd.concat(sf, ignore_index=True)
    ctx["cp_feats"] = pd.concat(cf, ignore_index=True)
    ctx["checkpoints"], ctx["ineligible"] = cps, inel
    ctx["step_targets"] = cps[cps.checkpoint == mcfg["checkpoints"][0]][
        ["scenario", "current_action", "current_stage", "next_action", "next_stage"]].reset_index(drop=True)
    return ctx


def make_model(name, mcfg):
    p = mcfg["models"][name]
    if name == "majority":
        return Majority()
    if name == "transition":
        return Transition(p["recogniser_window_s"], p["smoothing"])
    if name == "random_forest":
        return RandomForest(mcfg["seed"], **p)
    if name == "rf_label_permuted":
        return PermutedLabelRF(mcfg["seed"], **mcfg["models"]["random_forest"])
    if name == "hmm":
        return SupervisedHMM(p["emission_prior"], p["transition_smoothing"])
    raise ValueError(name)


def predict_scenario(m, ctx, te, kinds=("bins", "checkpoint")):
    """Predictions of a fitted model for every bin sample and/or checkpoint of scenario `te`."""
    out = []
    if "bins" in kinds:
        s = ctx["samples"][ctx["samples"].scenario == te]
        ps = m.predict(ctx, s, ctx["sample_feats"])
        out.append(pd.concat([s[["sample_id", "scenario", "current_action", "next_action", "next_stage", "is_boundary"]],
                              ps], axis=1).assign(eval_kind="bins"))
    if "checkpoint" in kinds:
        c = ctx["checkpoints"][ctx["checkpoints"].scenario == te]
        pc = m.predict(ctx, c, ctx["cp_feats"])
        out.append(pd.concat([c[["sample_id", "scenario", "current_action", "next_action", "next_stage", "checkpoint",
                                 "n_alerts_in_step_so_far"]], pc], axis=1).assign(eval_kind="checkpoint"))
    return pd.concat(out)


def run_model(name, ctx, mcfg, ctx_for_fold=None):
    """ctx_for_fold(fold) -> fold-specific context (Phase 3B ablations / sample-matched controls)."""
    preds, extras = [], {}
    for fold in loso_folds(ctx["cfg"]["scenarios"]):
        te = fold["test"]
        if ctx_for_fold is not None:
            ctx = ctx_for_fold(fold)
        m = make_model(name, mcfg).fit(ctx, fold["train"])
        preds.append(predict_scenario(m, ctx, te))
        if name in ("random_forest", "rf_label_permuted"):
            extras[te] = m.importances().to_dict()
        if name == "transition":
            extras[te] = {"recogniser": m.recog, "fallback": m.fallback,
                          "next_action_table": m.T["next_action"].to_dict(orient="index")}
    return pd.concat(preds, ignore_index=True), extras


def eval_sets(p):
    b = p[p.eval_kind == "bins"]
    c = p[p.eval_kind == "checkpoint"]
    out = {"bins_primary": b[~b.is_boundary.astype(bool)], "bins_with_boundary": b}
    for cp in sorted(c.checkpoint.unique()):
        out[f"cp_{int(round(cp * 100))}"] = c[c.checkpoint == cp]
    return out


def evaluate(name, preds, mcfg):
    res = {}
    for t in TARGETS:
        res[t] = {}
        for es, d in eval_sets(preds).items():
            df = pd.DataFrame({"scenario": d.scenario, "y_true": d[t], "y_pred": d["pred_" + t]})
            res[t][es] = {
                "pooled": compute(df.y_true, df.y_pred, mcfg["classes"][t]),
                "ci95_macro_f1": bootstrap_macro_f1(df, mcfg["classes"][t], mcfg["bootstrap"]["reps"], mcfg["seed"]),
                "per_fold": {sc: {k: v for k, v in compute(g.y_true, g.y_pred, mcfg["classes"][t]).items()
                                  if k in ("n", "macro_f1", "accuracy", "balanced_accuracy")}
                             for sc, g in df.groupby("scenario")},
            }
    return res


def main(models):
    t0 = time.time()
    cfg, mcfg = load_config(), load_mcfg()
    ctx = build_context(cfg, mcfg)
    for d in ("predictions", "metrics", "extras"):
        os.makedirs(os.path.join(OUT, d), exist_ok=True)
    ctx["checkpoints"].to_csv(os.path.join(OUT, "checkpoints.csv"), index=False)
    ctx["ineligible"].to_csv(os.path.join(OUT, "ineligible_steps.csv"), index=False)
    for name in models:
        preds, extras = run_model(name, ctx, mcfg)
        preds.insert(0, "model", name)
        preds.to_csv(os.path.join(OUT, "predictions", f"{name}.csv"), index=False)
        with open(os.path.join(OUT, "metrics", f"{name}.json"), "w") as fh:
            json.dump(evaluate(name, preds, mcfg), fh, indent=1)
        if extras:
            with open(os.path.join(OUT, "extras", f"{name}.json"), "w") as fh:
                json.dump(extras, fh, indent=1, default=str)
        print(f"{name} done ({time.time() - t0:.0f}s)")
    write_summary()
    import sklearn, scipy
    with open(os.path.join(OUT, "run_config.json"), "w") as fh:
        json.dump({"models_yaml": mcfg, "pipeline": {k: cfg[k] for k in ("bins", "segments", "features", "targets", "folds")},
                   "python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                   "scikit_learn": sklearn.__version__, "scipy": scipy.__version__,
                   "n_samples": len(ctx["samples"]), "n_checkpoints": len(ctx["checkpoints"]),
                   "run_seconds": round(time.time() - t0, 1)}, fh, indent=1)


def write_summary():
    rows = []
    for f in sorted(os.listdir(os.path.join(OUT, "metrics"))):
        name = f[:-5]
        m = json.load(open(os.path.join(OUT, "metrics", f)))
        for t, sets in m.items():
            for es, v in sets.items():
                p = v["pooled"]
                rows.append({"model": name, "target": t, "eval_set": es, "n": p["n"], "macro_f1": p["macro_f1"],
                             "macro_f1_ci_low": v["ci95_macro_f1"][0], "macro_f1_ci_high": v["ci95_macro_f1"][1],
                             "accuracy": p["accuracy"], "balanced_accuracy": p["balanced_accuracy"]})
    s = pd.DataFrame(rows)
    if "majority" in set(s.model):
        base = s[s.model == "majority"].set_index(["target", "eval_set"]).macro_f1
        s["delta_macro_f1_vs_majority"] = s.apply(lambda r: r.macro_f1 - base.get((r.target, r.eval_set), np.nan), axis=1)
    s.round(4).to_csv(os.path.join(OUT, "summary.csv"), index=False)


if __name__ == "__main__":
    main(sys.argv[1:] or ["majority", "transition", "random_forest", "hmm", "rf_label_permuted"])
