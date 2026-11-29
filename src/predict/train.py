"""Stage 4.3: train and persist the final model set (Phase 3C candidate B, unchanged).

  final model     : RandomForest on ALL scenarios (no held-out estimate exists for it)
  8 fold models   : RandomForest on all scenarios but one, for honest replay of the held-out scenario

Every setting comes from final_inputs() (configs/final_model.yaml -> validated Phase 2/3/3C configs) and the
training context is the Phase 3/3C build_context(), so features, vocabulary, classes and samples are identical.

Phase 3C held-out predictions are read only AFTER all models are trained and saved, for replay verification
(each fold model must reproduce the Phase 3C fixed-B outer predictions of its held-out scenario) and to quote the
nested-validation estimate in the model card. They never enter any fit.

Models are written to models/.staging/<model_id>/ and moved to models/<model_id>/ only when replay matches.
An existing model version is never overwritten.

Usage: python -m src.predict.train
"""
import glob
import os
import resource
import subprocess
import sys
import time
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from src.data.labels import ROOT
from src.models.random_forest import RandomForest
from src.predict import artifacts as art
from src.predict.config import PHASE3C_RESULTS, final_inputs
from src.training import run_phase3 as p3
from src.training.folds import loso_folds

REFERENCE = os.path.join(PHASE3C_RESULTS, "fixed_B_recency", "predictions.csv")
CONF_TOL = 1e-12
MANIFEST_VERSION = 1


class ReplayMismatch(RuntimeError):
    pass


def peak_rss_bytes():
    r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(r if sys.platform == "darwin" else r * 1024)     # macOS reports bytes, Linux kilobytes


def fit_model(ctx, eff, train):
    t0 = time.time()
    m = RandomForest(eff["seed"], **eff["rf_params"]).fit(ctx, train)
    n = int(ctx["samples"].scenario.isin(train).sum())
    return m, time.time() - t0, n


def train_model_set(ctx, eff, set_dir):
    """Fit and save the final model and (if configured) one LOSO model per scenario. Returns manifest entries."""
    entries = {}
    jobs = [("final", "model.joblib", None, eff["train_scenarios"])]
    if eff["fold_models"] == "loso":
        jobs += [(f"fold:{f['test']}", f"folds/{f['test']}.joblib", f["test"], f["train"])
                 for f in loso_folds(eff["scenarios"])]
    for name, rel, held_out, train in jobs:
        assert held_out not in train
        m, secs, n = fit_model(ctx, eff, train)
        path = art.save_model(m, set_dir, rel)
        entries[name] = art.model_entry(m, rel, path, "final" if held_out is None else "fold", held_out, train, n, secs)
        print(f"  {name:22s} n={n:5d} features={entries[name]['n_features']:4d} "
              f"{entries[name]['size_bytes'] / 1e6:6.1f} MB {secs:5.1f}s", flush=True)
    return entries


def predict_all(m, ctx):
    rows = {"bins": (ctx["samples"], ctx["sample_feats"]), "checkpoint": (ctx["checkpoints"], ctx["cp_feats"])}
    out = {}
    for kind, (r, f) in rows.items():
        X = m.ft.transform(f, r.sample_id.tolist())
        out[kind] = {t: rf.predict_proba(X) for t, rf in m.rf.items()}
    return out


def determinism_check(ctx, eff, saved_final):
    """Refit the final model and compare with the saved one on every sample and checkpoint."""
    again, _, _ = fit_model(ctx, eff, eff["train_scenarios"])
    a, b = predict_all(saved_final, ctx), predict_all(again, ctx)
    diff = max(float(np.abs(a[k][t] - b[k][t]).max()) for k in a for t in a[k])
    same = all((a[k][t].argmax(1) == b[k][t].argmax(1)).all() for k in a for t in a[k])
    return {"refit_max_abs_vote_share_diff": diff, "refit_labels_identical": bool(same),
            "feature_columns_identical": saved_final.ft.columns == again.ft.columns,
            "passed": bool(same and diff <= CONF_TOL and saved_final.ft.columns == again.ft.columns)}


def replay(ctx, eff, models_root, reference):
    """Each saved fold model (loaded through the safe loader) must reproduce Phase 3C fixed-B outer predictions."""
    key = ["eval_kind", "sample_id"]
    per, bad = {}, []
    for sc in eff["scenarios"]:
        m, _ = art.load_model(eff["model_id"], fold=sc, models_dir=models_root, require_verified=False)
        got = p3.predict_scenario(m, ctx, sc).set_index(key).sort_index()
        ref = reference[reference.scenario == sc].set_index(key).sort_index()
        r = {"rows": len(ref), "checkpoints": int((ref.index.get_level_values(0) == "checkpoint").sum()),
             "same_rows": bool(got.index.equals(ref.index))}
        if r["same_rows"]:
            r["same_truth"] = bool(all((got[c].astype(str) == ref[c].astype(str)).all()
                                       for c in ("next_action", "next_stage")))
            for t in eff["targets"]:
                r[f"label_mismatches_{t}"] = int((got["pred_" + t].astype(str) != ref["pred_" + t].astype(str)).sum())
                r[f"max_abs_vote_share_diff_{t}"] = float(np.abs(got["conf_" + t] - ref["conf_" + t]).max())
            ok = r["same_truth"] and all(r[f"label_mismatches_{t}"] == 0 and r[f"max_abs_vote_share_diff_{t}"] <= CONF_TOL
                                         for t in eff["targets"])
        else:
            ok = False
        r["passed"] = bool(ok)
        per[sc] = r
        if not ok:
            bad.append(sc)
    rep = {"reference": os.path.relpath(REFERENCE, ROOT), "tolerance": CONF_TOL, "per_scenario": per,
           "rows": sum(v["rows"] for v in per.values()), "checkpoints": sum(v["checkpoints"] for v in per.values()),
           "passed": not bad}
    if bad:
        raise ReplayMismatch(f"replay mismatch for {bad}: {[per[s] for s in bad]}") from None
    return rep


def porcelain_paths(status):
    """Paths from `git status --porcelain` output. Lines are "XY path"; X may be a space, so never strip the text."""
    return [l[3:] for l in status.splitlines() if l.strip()]


def git_state():
    run = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    status = run("status", "--porcelain", "--untracked-files=all")
    return {"git_commit": run("rev-parse", "HEAD").strip(), "working_tree_dirty": bool(status.strip()),
            "uncommitted_paths": porcelain_paths(status),
            "source_sha256": {os.path.relpath(p, ROOT): art.sha256_file(p)
                              for p in sorted(glob.glob(os.path.join(ROOT, "src", "**", "*.py"), recursive=True))}}


def data_fingerprint(cfg, bin_s):
    """Every input file build_context() reads."""
    files = [os.path.join(cfg["paths"]["raw_dir"], "labels.csv"), os.path.join(ROOT, "configs", "stage_mapping.yaml"),
             os.path.join(cfg["paths"]["sequences_dir"], f"bins_{bin_s}s", "samples.parquet")]
    for sc in cfg["scenarios"]:
        files += [os.path.join(cfg["paths"]["alerts_dir"], f"{sc}.parquet"),
                  os.path.join(cfg["paths"]["bins_dir"], f"bins_{bin_s}s", f"{sc}_bins.parquet"),
                  os.path.join(cfg["paths"]["bins_dir"], f"bins_{bin_s}s", f"{sc}_tokens.parquet")]
    return {os.path.relpath(f, ROOT): art.sha256_file(f) for f in files}


def expected_performance():
    s = pd.read_csv(os.path.join(PHASE3C_RESULTS, "summary.csv"))
    s = s[(s.result == "nested_selected") & s.eval_set.str.startswith("cp_")]
    return {"note": "Nested leave-one-scenario-out estimate of the TRAINING PROCEDURE (Phase 3C, 8 scenarios). "
                    "The final model itself has no held-out data and no independently measured test performance.",
            "source": "results/phase3c/summary.csv (result = nested_selected)",
            "macro_f1": {f"{r.target}/{r.eval_set}": {"macro_f1": r.macro_f1, "ci95": [r.ci_low, r.ci_high], "n": int(r.n)}
                         for r in s.itertuples()}}


def build_manifest(eff, entries, status, code, data, training, replay_rep, expected):
    return {"manifest_version": MANIFEST_VERSION, "model_id": eff["model_id"],
            "created_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"), "status": status,
            "code": code, "config": eff, "data": data, "training": training, "packages": art.package_versions(),
            "models": entries, "replay_verification": replay_rep, "expected_performance": expected}


def model_card(man, importances):
    e, perf = man["models"]["final"], man["expected_performance"]["macro_f1"]
    cp = lambda t, p: perf[f"{t}/cp_{p}"]
    rows = "\n".join(f"| {p} % | {cp('next_action', p)['macro_f1']:.3f} [{cp('next_action', p)['ci95'][0]:.2f}, "
                     f"{cp('next_action', p)['ci95'][1]:.2f}] | {cp('next_stage', p)['macro_f1']:.3f} |"
                     for p in (25, 50, 75))
    imp = "\n".join(f"| `{k}` | {v:.4f} |" for k, v in importances.items())
    c = man["config"]
    return f"""# Model card: {man['model_id']}

## What it does
Given the IDS alerts observed **before a cut time τ** during an ongoing multi-step intrusion, it predicts the
**next attack action** (primary; {len(c['classes']['next_action'])} classes incl. END) and the **next stage** (secondary).

**Precondition: an attack step is already in progress.** Every evaluation conditioned on τ lying inside an annotated
case-A attack step. The model is **not an attack detector** and its output is meaningless on benign periods.

## Model
Phase 3C candidate B, selected by nested leave-one-scenario-out validation in 8/8 outer folds; nothing re-tuned.
Random Forest ({c['rf_params']['n_estimators']} trees, max_features={c['rf_params']['max_features']},
min_samples_leaf={c['rf_params']['min_samples_leaf']}, class_weight={c['rf_params']['class_weight']}, seed {c['seed']}),
one forest per target, on causal window features ({c['features']['windows_s']} s windows, {c['bin_s']} s bins,
time since last alert capped at {c['features']['secs_since_last_cap_s']} s) plus per-alert-type recency
(horizon {c['features']['recency_cap_s']} s). Alert-type columns need ≥ {c['vocabulary']['min_train_scenarios']}
training scenarios, else they fall into UNK buckets. No raw IPs, absolute timestamps or future alerts are inputs.

## Training data
AIT Alert Data Set (AIT-ADS), case-A intrusion steps of all {len(c['train_scenarios'])} scenarios
({', '.join(c['train_scenarios'])}); {e['n_train_samples']} 10-second samples (step-boundary bins included, as in Phase 3/3C);
{e['n_features']} features. Data and config files are fingerprinted (SHA-256) in `manifest.json`.

Fold models `folds/<scenario>.joblib` exclude that scenario entirely and reproduce the Phase 3C held-out predictions
exactly ({man['replay_verification']['rows']} rows incl. {man['replay_verification']['checkpoints']} checkpoints). Use them for any
demonstration on a dataset scenario; the final model has seen every dataset scenario.

## Expected performance (of the procedure, not of this model)
The final model has **no independently measured test performance**. The nested LOSO estimate for models trained
this way on 7 scenarios and tested on the 8th (macro-F1 at 25/50/75 % of the step's elapsed time; brackets: 95 %
scenario-bootstrap CI, shown for the primary next-action target):

| checkpoint | next action [95 % CI] | next stage |
|---|---|---|
{rows}

## Output confidence
Predictions come with the forest's **vote share** (mean of the trees' class probabilities). It is not a calibrated
probability: class weighting shifts it, and it was only examined on 186 held-out checkpoints from one testbed.

## Limitations
- 8 simulated scenarios from one testbed; alert types are specific to its Wazuh/Suricata/AMiner configuration, so other
  environments will mostly produce UNK features.
- Recency features look back {c['features']['recency_cap_s']} s; shorter input history cannot be told apart from
  "no earlier attack activity" and biases predictions towards early steps.
- Errors concentrate where evidence is missing (e.g. reverse_shell vs cracking, network_scans) — reports/phase3b_robustness.md.
- `joblib` files are pickles, which can run code when loaded: load only through `src.predict.artifacts.load_model`.
  Its SHA-256 check catches a wrong or corrupted file, not deliberate tampering with both binary and manifest;
  trust rests on the git-tracked manifest, so load only model sets produced by this project.

## Most important features (final model, next action, impurity importance)
| feature | importance |
|---|---|
{imp}
"""


def write_report(man, path, timing):
    t = man["training"]
    lines = [
        "# Phase 4 · Stage 4.3 — final model training", "",
        f"Model set `{man['model_id']}`, created {man['created_utc']}, status **{man['status']}**.",
        f"Code: commit `{man['code']['git_commit']}`" + (f" + {len(man['code']['uncommitted_paths'])} uncommitted paths "
                                                         "(listed, with source hashes, in the manifest)."
                                                         if man['code']['working_tree_dirty'] else " (clean working tree)."), "",
        "## Models", "", "| model | held out | training samples | features | size (MB) | fit (s) |", "|---|---|---|---|---|---|"]
    for n, e in man["models"].items():
        lines.append(f"| {n} | {e['held_out'] or '—'} | {e['n_train_samples']} | {e['n_features']} | "
                     f"{e['size_bytes'] / 1e6:.1f} | {e['fit_seconds']} |")
    total_mb = sum(e["size_bytes"] for e in man["models"].values()) / 1e6
    rv = man["replay_verification"]
    lines += ["", f"Total size on disk: {total_mb:.1f} MB.", "",
              "## Time and memory", "", f"- Context build: {timing['context_s']:.1f} s",
              f"- Training (9 models): {timing['train_s']:.1f} s", f"- Determinism refit: {timing['determinism_s']:.1f} s",
              f"- Replay verification: {timing['replay_s']:.1f} s", f"- Total: {timing['total_s']:.1f} s",
              f"- Peak resident memory of the process: {t['peak_rss_bytes'] / 1e9:.2f} GB", "",
              "## Replay verification (fold models vs Phase 3C fixed-B outer predictions)", "",
              f"Reference `{rv['reference']}`; tolerance {rv['tolerance']} on vote shares.", "",
              "| scenario | rows | checkpoints | label mismatches (action/stage) | max vote-share diff (action/stage) | passed |",
              "|---|---|---|---|---|---|"]
    for sc, r in rv["per_scenario"].items():
        lines.append(f"| {sc} | {r['rows']} | {r['checkpoints']} | {r['label_mismatches_next_action']}/"
                     f"{r['label_mismatches_next_stage']} | {r['max_abs_vote_share_diff_next_action']:.1e}/"
                     f"{r['max_abs_vote_share_diff_next_stage']:.1e} | {r['passed']} |")
    d = t["determinism"]
    lines += ["", f"Total: {rv['rows']} rows, {rv['checkpoints']} checkpoints, passed = {rv['passed']}.", "",
              "## Determinism", "", f"Refitting the final model: labels identical = {d['refit_labels_identical']}, "
              f"max vote-share difference = {d['refit_max_abs_vote_share_diff']:.1e}, "
              f"feature columns identical = {d['feature_columns_identical']}.", "",
              "## Expected performance", "", man["expected_performance"]["note"], ""]
    with open(path, "w") as fh:
        fh.write("\n".join(lines))


def main(models_dir=art.MODELS_DIR, report=os.path.join(ROOT, "reports", "phase4_training.md")):
    t_all = time.time()
    eff, cfg, mcfg = final_inputs()
    final_dir = art.model_dir_for(eff["model_id"], models_dir)
    staging_root = os.path.join(models_dir, ".staging")
    set_dir = os.path.join(staging_root, eff["model_id"])
    for d in (final_dir, set_dir):
        if os.path.exists(d):
            raise SystemExit(f"{d} already exists: refusing to overwrite a model version (remove it explicitly first)")
    code = git_state()
    data = data_fingerprint(cfg, eff["bin_s"])
    timing = {}
    t = time.time()
    ctx = p3.build_context(cfg, mcfg, recency_cap_s=eff["features"]["recency_cap_s"])
    timing["context_s"] = time.time() - t
    print(f"context: {len(ctx['samples'])} samples, {len(ctx['checkpoints'])} checkpoints ({timing['context_s']:.0f}s)")

    t = time.time()
    entries = train_model_set(ctx, eff, set_dir)
    timing["train_s"] = time.time() - t
    s = ctx["samples"]
    training = {"n_samples": len(s), "samples_per_scenario": s.groupby("scenario").size().to_dict(),
                "boundary_samples": int(s.is_boundary.astype(bool).sum()), "n_checkpoints": len(ctx["checkpoints"])}
    art.write_json(os.path.join(set_dir, "manifest.json"),
                   build_manifest(eff, entries, "unverified", code, data, training, {}, {}))
    final, _ = art.load_model(eff["model_id"], models_dir=staging_root, require_verified=False)
    t = time.time()
    training["determinism"] = det = determinism_check(ctx, eff, final)
    timing["determinism_s"] = time.time() - t
    if not det["passed"]:
        raise SystemExit(f"determinism check failed: {det}; staging left at {set_dir}")

    # Only now are Phase 3C held-out predictions read: replay verification and the quoted nested estimate.
    t = time.time()
    try:
        rep = replay(ctx, eff, staging_root, pd.read_csv(REFERENCE))
    except ReplayMismatch as e:
        raise SystemExit(f"STOP: {e}\nstaging left at {set_dir} for investigation")
    timing["replay_s"] = time.time() - t
    timing["total_s"] = time.time() - t_all
    training.update({"timing_seconds": {k: round(v, 1) for k, v in timing.items()}, "peak_rss_bytes": peak_rss_bytes()})
    man = build_manifest(eff, entries, "verified", code, data, training, rep, expected_performance())
    art.write_json(os.path.join(set_dir, "manifest.json"), man)
    with open(os.path.join(set_dir, "MODEL_CARD.md"), "w") as fh:
        fh.write(model_card(man, final.importances().round(4).to_dict()))
    os.rename(set_dir, final_dir)
    if not os.listdir(staging_root):
        os.rmdir(staging_root)
    write_report(man, report, timing)
    print(f"verified: {rep['rows']} rows / {rep['checkpoints']} checkpoints reproduced; "
          f"saved to {final_dir} ({timing['total_s']:.0f}s, peak RSS {training['peak_rss_bytes'] / 1e9:.2f} GB)")
    return man


if __name__ == "__main__":
    main()
