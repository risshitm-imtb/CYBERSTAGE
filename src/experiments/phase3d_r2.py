"""Phase 3D regime R2 (matched perturbation): refit every LOSO fold on perturbed training scenarios.

Approved separately after R1 (reports/phase3d_robustness_design.md §3, D1) for the three pre-chosen conditions in
configs/phase3d.yaml `r2_subset_not_run` (dropout 0.50, Suricata-only, type corruption 0.25).
- Refits use the same code as rf_recency_v1 (run_phase3.build_context + RandomForest, models.yaml parameters and seed,
  recency_cap_s 7200). Models live in memory only; nothing under models/ is written.
- Gate: a clean refit must reproduce the frozen fold models' 186 checkpoint predictions exactly.
- Training world: every scenario perturbed with its k = 0 draw, default_rng([seed_0, scenario_index]) -- the same
  frame R1 used for k = 0. Type corruption draws from the fold's own training vocabulary, so each fold gets its own
  context. Labels and the bin sample set are unchanged; only alert-derived features move.
- Test: the 20 R1 test frames per condition (same generator keys), so every R2 row pairs with its R1 row.

Usage: python -m src.experiments.phase3d_r2 [--replace]      Outputs: results/phase3d/r2/
"""
import argparse
import copy
import json
import os
import sys
import time

import numpy as np
import pandas as pd

from src.data.labels import ROOT
from src.experiments import perturb
from src.experiments import phase3d as p3d
from src.predict.predictor import _vocabulary
from src.training import run_phase3 as p3
from src.training.folds import loso_folds

OUT = os.path.join(p3d.OUT_ROOT, "r2")
OUTPUT_FILES = ("predictions.parquet", "metrics.json", "summary.csv", "run_info.json")


def frames_for(ctx, pcfg, ci, cond, fold_vocab_of):
    """Perturbed k=0 frame of every scenario; fold_vocab_of = the fold whose vocabulary noise types come from."""
    seed = p3d.seed_of(pcfg, ci, 0) if cond["kind"] in perturb.STOCHASTIC else None
    out = {}
    for si, sc in enumerate(ctx["scenarios"]):
        rng = np.random.default_rng([seed, si]) if seed is not None else None
        out[sc] = perturb.apply(ctx["alerts"][sc], cond, rng, ctx["vocab"][fold_vocab_of], ctx["pool"][fold_vocab_of])
    return out


def train_context(cfg, mcfg, frames):
    flt = None if frames is None else (lambda sc, a: frames[sc])
    return p3.build_context(cfg, mcfg, alert_filter=flt, recency_cap_s=7200)


def refit(tctx, mcfg, train):
    return p3.make_model("random_forest", mcfg).fit(tctx, train)


def as_predictor(P, model):
    """The frozen fold's Predictor with its model swapped for a refit (same settings; vocabulary from the refit)."""
    Q = copy.copy(P)
    Q.model, Q.cols = model, set(model.ft.columns)
    Q.types, Q.roles = _vocabulary(model.ft.columns, list(P.window_cols.values()))
    return Q


def predict_rows(ctx, pcfg, ci, cond, k, models):
    """run_condition with the refit fold models (no warnings: they describe the frozen model's vocabulary)."""
    seed = p3d.seed_of(pcfg, ci, k) if k is not None else None
    parts = []
    for si, sc in enumerate(ctx["scenarios"]):
        rng = np.random.default_rng([seed, si]) if seed is not None else None
        frame = perturb.apply(ctx["alerts"][sc], cond, rng, ctx["vocab"][sc], ctx["pool"][sc])
        rows = ctx["cps"][ctx["cps"].scenario == sc]
        p = p3d.predict_batch(as_predictor(ctx["preds"][sc], models[sc]), frame, rows, with_warnings=False)
        parts.append(rows[["sample_id", "scenario", "current_action", "checkpoint", "tau", "next_action",
                           "next_stage"]].reset_index(drop=True).merge(p, on="sample_id", validate="1:1"))
    df = pd.concat(parts, ignore_index=True)
    df.insert(0, "condition", cond["name"])
    df.insert(1, "condition_index", ci)
    df.insert(2, "family", cond["family"])
    df.insert(3, "k", -1 if k is None else k)
    df.insert(4, "seed", -1 if seed is None else seed)
    df["warnings"] = ""
    return df


def paired_delta(a, b, W, ctx, pcfg, classes, tg="next_action"):
    """macro-F1(b) - macro-F1(a), mean over the checkpoint fractions and over seeds within each bootstrap replicate;
    a and b hold the same rows (sample_id x k)."""
    scen, cps, ab = ctx["scenarios"], pcfg["checkpoints"], pcfg["abstain_label"]
    ks = sorted(a.k.unique())
    assert ks == sorted(b.k.unique())
    Ca = np.stack([p3d.confusion(a[a.k == k], tg, classes[tg], scen, cps, ab) for k in ks])
    Cb = np.stack([p3d.confusion(b[b.k == k], tg, classes[tg], scen, cps, ab) for k in ks])
    mf = lambda C, w: np.mean([p3d.scores(np.einsum("rs,ksab->rkab", w, C[:, :, j]))["macro_f1"].mean(1)
                               for j in range(len(cps))], axis=0)
    one = np.ones((1, len(scen)))
    point = float(mf(Cb, one)[0] - mf(Ca, one)[0])
    return point, p3d.ci(mf(Cb, W) - mf(Ca, W))


def run(replace=False, log=print):
    t_start = time.time()
    out = p3d.check_out(OUT)
    if os.path.isdir(out) and any(os.path.exists(os.path.join(out, f)) for f in OUTPUT_FILES) and not replace:
        raise FileExistsError(f"{out} already holds R2 outputs; pass --replace")
    pcfg = p3d.load_pcfg()
    before = p3d.preserved_hashes()
    ctx = p3d.setup(pcfg)
    cfg, mcfg, classes = ctx["cfg"], ctx["mcfg"], ctx["mcfg"]["classes"]
    folds = loso_folds(ctx["scenarios"])
    timing = {}

    # gate: clean refit == frozen fold models on all 186 checkpoints
    t0 = time.time()
    clean = p3d.run_condition(ctx, pcfg, 0, pcfg["conditions"][0], None)
    tctx = train_context(cfg, mcfg, None)
    models = {f["test"]: refit(tctx, mcfg, f["train"]) for f in folds}
    again = predict_rows(ctx, pcfg, 0, pcfg["conditions"][0], None, models)
    for tg in p3.TARGETS:
        same = (again[f"pred_{tg}"].to_numpy() == clean[f"pred_{tg}"].to_numpy()).all()
        d = np.abs(again[f"conf_{tg}"].to_numpy() - clean[f"conf_{tg}"].to_numpy()).max()
        if not (same and d <= pcfg["gate"]["vote_share_tol"]):
            raise RuntimeError(f"R2 gate failed: clean refit differs from the frozen fold models on {tg} (max {d:.3g})")
    timing["gate_clean_refit"] = time.time() - t0
    log(f"R2 gate passed: clean refit reproduces the frozen fold models ({timing['gate_clean_refit']:.0f} s)")
    del tctx, models

    r1 = pd.read_parquet(os.path.join(p3d.OUT_ROOT, "predictions.parquet"))
    parts, compare = [], {}
    W = p3d.bootstrap_weights(len(ctx["scenarios"]), pcfg["bootstrap"]["reps"], pcfg["bootstrap"]["seed"])
    names = [c["name"] for c in pcfg["conditions"]]
    for name in pcfg["r2_subset_not_run"]:
        t0 = time.time()
        ci_, cond = names.index(name), pcfg["conditions"][names.index(name)]
        models = {}
        if cond["kind"] == "type_corrupt":                    # fold-specific noise vocabulary -> one context per fold
            for f in folds:
                models[f["test"]] = refit(train_context(cfg, mcfg, frames_for(ctx, pcfg, ci_, cond, f["test"])),
                                          mcfg, f["train"])
        else:
            tctx = train_context(cfg, mcfg, frames_for(ctx, pcfg, ci_, cond, ctx["scenarios"][0]))
            models = {f["test"]: refit(tctx, mcfg, f["train"]) for f in folds}
        ks = list(range(pcfg["seeds"]["n"])) if cond["kind"] in perturb.STOCHASTIC else [None]
        df = pd.concat([predict_rows(ctx, pcfg, ci_, cond, k, models) for k in ks], ignore_index=True)
        parts.append(df)
        r1c = r1[r1.condition == name]
        key = ["sample_id", "k"]
        assert (df.sort_values(key)[key].to_numpy() == r1c.sort_values(key)[key].to_numpy()).all()
        compare[name] = {}
        for tg in p3.TARGETS:
            d, c = paired_delta(r1c.sort_values(key), df.sort_values(key), W, ctx, pcfg, classes, tg)
            compare[name][tg] = {"r2_minus_r1": d, "r2_minus_r1_ci": c}
        timing[name] = time.time() - t0
        log(f"{name}: {len(models)} refits, {len(ks)} test seed(s), {timing[name]:.0f} s")
        del models

    preds = pd.concat(parts, ignore_index=True)
    metrics = {}
    for name, g in preds.groupby("condition", sort=False):
        m = p3d.condition_metrics(g, clean, W, ctx, pcfg, classes)
        r1m = json.load(open(os.path.join(p3d.OUT_ROOT, "metrics.json")))[name]
        for tg in p3.TARGETS:
            loss_r1 = -r1m["targets"][tg]["mean_cp"]["drop_macro_f1"]
            loss_r2 = -m["targets"][tg]["mean_cp"]["drop_macro_f1"]
            compare[name][tg].update({"r1_mean_cp": r1m["targets"][tg]["mean_cp"]["macro_f1"],
                                      "r2_mean_cp": m["targets"][tg]["mean_cp"]["macro_f1"],
                                      "share_of_r1_loss_recovered": (loss_r1 - loss_r2) / loss_r1 if loss_r1 else None})
        m["r2_vs_r1"] = compare[name]
        metrics[name] = m
    summary, _ = p3d.summary_rows(metrics, pcfg)
    summary = summary[[c for c in summary.columns if not c.startswith("warn_")]]
    for name in metrics:
        for tg, short in (("next_action", "action"), ("next_stage", "stage")):
            c = compare[name][tg]
            summary.loc[summary.condition == name, f"{short}_r1_mean_cp"] = c["r1_mean_cp"]
            summary.loc[summary.condition == name, f"{short}_r2_minus_r1"] = c["r2_minus_r1"]
            summary.loc[summary.condition == name, f"{short}_r2_minus_r1_lo"] = c["r2_minus_r1_ci"][0]
            summary.loc[summary.condition == name, f"{short}_r2_minus_r1_hi"] = c["r2_minus_r1_ci"][1]
            summary.loc[summary.condition == name, f"{short}_share_recovered"] = c["share_of_r1_loss_recovered"]

    os.makedirs(out, exist_ok=True)
    preds.to_parquet(os.path.join(out, "predictions.parquet"), index=False)
    with open(os.path.join(out, "metrics.json"), "w") as fh:
        json.dump(metrics, fh, indent=1)
    summary.to_csv(os.path.join(out, "summary.csv"), index=False)
    after = p3d.preserved_hashes()
    changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
    info = {"regime": "R2", "protocol": "reports/phase3d_robustness_design.md §3", "config_sha256": p3d._sha(p3d.CONFIG),
            **p3d.git_commit(), "argv": sys.argv, "conditions": list(metrics),
            "training_world": "k=0 draw of every scenario: default_rng([seed_0, scenario_index])",
            "test_frames": "R1 generator keys (results/phase3d/run_info.json)",
            "gate": {"clean_refit_equals_frozen_fold_models": True, "rows": len(clean)},
            "models_saved": False, "runtime_s": {**timing, "total": time.time() - t_start},
            "preservation": {"files": len(before), "changed": changed, "ok": not changed,
                             "sha256_before": before, "sha256_after": after}}
    with open(os.path.join(out, "run_info.json"), "w") as fh:
        json.dump(info, fh, indent=1)
    if changed:
        raise RuntimeError(f"preserved files changed during the run: {changed}")
    log(f"done in {time.time() - t_start:.0f} s -> {os.path.relpath(out, ROOT)}")
    return info


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--replace", action="store_true")
    run(ap.parse_args().replace)
