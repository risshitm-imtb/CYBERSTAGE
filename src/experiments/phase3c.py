"""Phase 3C: nested leave-one-scenario-out selection between the original RF (A) and RF + recency features (B).

Outer loop: hold out one scenario T. Inner loop on the 7 remaining scenarios: for each inner scenario i, fit each
candidate on the other 6 and predict i's checkpoints; score = mean over checkpoints of pooled macro-F1. The
better candidate is refitted on all 7 and evaluated once on T. T is never seen during selection or fitting.

Feature values are computed per scenario from that scenario's own alerts before each cut time (causal); all
fitted state (vocabulary, UNK buckets, class weights, trees) is fitted only on the relevant training scenarios.

Usage: python -m src.experiments.phase3c          Outputs: results/phase3c/
"""
import json
import os
import time

import numpy as np
import pandas as pd
import yaml
from sklearn.metrics import f1_score

from src.data.labels import ROOT, load_config
from src.experiments.phase3b import paired_delta
from src.models.random_forest import RandomForest
from src.training import run_phase3 as p3
from src.training.folds import loso_folds

OUT = os.path.join(ROOT, "results", "phase3c")


def load_ccfg():
    with open(os.path.join(ROOT, "configs", "phase3c.yaml")) as fh:
        return yaml.safe_load(fh)


def checkpoint_score(preds, classes, cps, target="next_action"):
    """Mean over checkpoints of macro-F1 (classes present in y_true), pooled over all rows given."""
    vals = []
    for cp in cps:
        d = preds[np.isclose(preds.checkpoint, cp)]
        present = [c for c in classes if c in set(d[target])]
        vals.append(f1_score(d[target], d["pred_" + target], labels=present, average="macro", zero_division=0))
    return float(np.mean(vals))


def inner_select(contexts, train, make_model, classes, scfg):
    """contexts: {candidate: ctx}. Uses ONLY scenarios in `train`. Returns (chosen, {candidate: score}, inner preds)."""
    scores, inner = {}, {}
    for name, ctx in contexts.items():
        preds = []
        for i in train:
            inner_train = [s for s in train if s != i]
            m = make_model().fit(ctx, inner_train)
            preds.append(p3.predict_scenario(m, ctx, i, kinds=("checkpoint",)))
        inner[name] = pd.concat(preds, ignore_index=True)
        scores[name] = checkpoint_score(inner[name], classes, scfg["checkpoints"], scfg["target"])
    best = max(scores.values())
    tied = [n for n, v in scores.items() if v == best]
    chosen = scfg["tie_break"] if scfg["tie_break"] in tied else sorted(tied)[0]
    return chosen, scores, inner


def main():
    t0 = time.time()
    cfg, mcfg, ccfg = load_config(), p3.load_mcfg(), load_ccfg()
    rf = mcfg["models"]["random_forest"]
    make_model = lambda: RandomForest(mcfg["seed"], **rf)
    contexts = {n: p3.build_context(cfg, mcfg, recency_cap_s=c["recency_cap_s"]) for n, c in ccfg["candidates"].items()}
    classes = mcfg["classes"][ccfg["selection"]["target"]]
    os.makedirs(OUT, exist_ok=True)
    sel, nested, fixed, inner_all = [], [], {n: [] for n in contexts}, []
    for fold in loso_folds(cfg["scenarios"]):
        te, train = fold["test"], fold["train"]
        assert te not in train
        chosen, scores, inner = inner_select(contexts, train, make_model, classes, ccfg["selection"])
        for n, d in inner.items():
            inner_all.append(d.assign(outer_test=te, candidate=n))
        for n, ctx in contexts.items():           # both candidates on the outer test, for comparison only
            m = make_model().fit(ctx, train)
            p = p3.predict_scenario(m, ctx, te).assign(candidate=n)
            fixed[n].append(p)
            if n == chosen:
                nested.append(p.assign(selected=n))
        sel.append({"outer_test": te, "selected": chosen,
                    **{f"inner_score_{n}": round(v, 4) for n, v in scores.items()},
                    "inner_margin_B_minus_A": round(scores["B_recency"] - scores["A_original"], 4)})
        print(f"outer {te}: selected {chosen} {scores} ({time.time() - t0:.0f}s)")
    pd.DataFrame(sel).to_csv(os.path.join(OUT, "selection.csv"), index=False)
    pd.concat(inner_all, ignore_index=True).to_csv(os.path.join(OUT, "inner_predictions.csv"), index=False)
    results = {"nested_selected": pd.concat(nested, ignore_index=True),
               **{f"fixed_{n}": pd.concat(v, ignore_index=True) for n, v in fixed.items()}}
    summary = []
    for name, preds in results.items():
        d = os.path.join(OUT, name)
        os.makedirs(d, exist_ok=True)
        preds.to_csv(os.path.join(d, "predictions.csv"), index=False)
        m = p3.evaluate(name, preds, mcfg)
        with open(os.path.join(d, "metrics.json"), "w") as fh:
            json.dump(m, fh, indent=1)
        for t in ("next_action", "next_stage"):
            for es, v in m[t].items():
                summary.append({"result": name, "target": t, "eval_set": es, "n": v["pooled"]["n"],
                                "macro_f1": v["pooled"]["macro_f1"], "ci_low": v["ci95_macro_f1"][0],
                                "ci_high": v["ci95_macro_f1"][1], "balanced_accuracy": v["pooled"]["balanced_accuracy"],
                                "accuracy": v["pooled"]["accuracy"]})
    pd.DataFrame(summary).round(4).to_csv(os.path.join(OUT, "summary.csv"), index=False)
    base = results["fixed_A_original"]
    rows = []
    for name in ("nested_selected", "fixed_B_recency"):
        for cp in mcfg["checkpoints"]:
            dlt, ci = paired_delta(base, results[name], cp, classes, mcfg["bootstrap"]["reps"], mcfg["seed"])
            rows.append({"result": name, "checkpoint": cp, "delta_macro_f1_vs_A": round(dlt, 4),
                         "ci_low": round(ci[0], 4), "ci_high": round(ci[1], 4)})
    pd.DataFrame(rows).to_csv(os.path.join(OUT, "paired_deltas.csv"), index=False)
    # reproducibility checks against earlier phases (they must match exactly; nothing earlier is rewritten)
    checks = {}
    ref = {"fixed_A_original": os.path.join(ROOT, "results", "phase3", "predictions", "random_forest.csv"),
           "fixed_B_recency": os.path.join(ROOT, "results", "phase3b", "ablation", "D_history_probe", "predictions.csv")}
    for name, path in ref.items():
        old = pd.read_csv(path)
        checks[name] = bool(len(old) == len(results[name]) and
                            (old.pred_next_action.to_numpy() == results[name].pred_next_action.to_numpy()).all())
    with open(os.path.join(OUT, "run_info.json"), "w") as fh:
        json.dump({"phase3c_config": ccfg, "rf_params": rf, "seed": mcfg["seed"], "bin_s": mcfg["bin_s"],
                   "reproduces_earlier_predictions": checks, "run_seconds": round(time.time() - t0, 1)}, fh, indent=1)
    print("reproducibility:", checks, f"total {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
