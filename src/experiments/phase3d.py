"""Phase 3D: robustness of the frozen rf_recency_v1 fold models to missing, delayed and noisy alerts (regime R1).

Protocol: reports/phase3d_robustness_design.md (approved D1-D7). Grid: configs/phase3d.yaml.
- Every held-out scenario is predicted by its own frozen LOSO fold model (never refitted, never written).
- F0 must reproduce the 186 Phase 3C checkpoint predictions exactly (batch path and Predictor.predict) or the run
  stops before any perturbed condition.
- Each perturbation is drawn once per (condition, seed, scenario) from default_rng([seed_k, scenario_index]) and
  shared by all of that scenario's checkpoints; the causal cut t < tau is applied per checkpoint.
- Abstentions (no alert before tau) get the sentinel __ABSTAIN__: a miss, never an averaged class (§5.1).

Usage: python -m src.experiments.phase3d [--conditions NAME ...] [--seeds N] [--out DIR] [--replace]
Outputs (only under results/phase3d/): predictions.parquet, metrics.json, summary.csv, paired_drops.csv, run_info.json
"""
import argparse
import glob
import hashlib
import json
import os
import platform
import subprocess
import sys
import time

import numpy as np
import pandas as pd
import yaml

from src.data.labels import ROOT, load_config, load_labels
from src.evaluation.checkpoints import checkpoint_table
from src.experiments import perturb
from src.features.window_features import features_at
from src.predict import artifacts as art
from src.predict.predictor import Predictor, implied_next_stage, normalise_alerts
from src.predict.reliability import band_of
from src.training.run_phase3 import CP_OFFSET, TARGETS, load_mcfg

CONFIG = os.path.join(ROOT, "configs", "phase3d.yaml")
OUT_ROOT = os.path.join(ROOT, "results", "phase3d")
OUTPUT_FILES = ("predictions.parquet", "metrics.json", "summary.csv", "paired_drops.csv", "run_info.json")
PRESERVED = ("models/rf_recency_v1", "data/raw/ait_ads/labels.csv", "data/processed/alerts", "results/phase3",
             "results/phase3b", "results/phase3c", "configs/*.yaml")
HARD = ("service_scans", "privilege_escalation")
BANDS = ("low", "mid", "high")
IGNORED_CODES = {"heldout_reliability_unavailable"}      # describes the artifact, not the input
ABSTAIN = "__ABSTAIN__"


# ---------------------------------------------------------------- preservation
def _sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def preserved_hashes(root=ROOT):
    """SHA-256 of every file in the §2.1 preservation set (paths relative to root)."""
    out = {}
    for spec in PRESERVED:
        p = os.path.join(root, spec)
        if "*" in spec:
            files = glob.glob(p)
        elif os.path.isdir(p):
            files = [os.path.join(d, f) for d, _, fs in os.walk(p) for f in fs]
        else:
            files = [p]
        for f in files:
            if os.path.isfile(f) and "__pycache__" not in f:
                out[os.path.relpath(f, root)] = _sha(f)
    return dict(sorted(out.items()))


def check_out(out):
    """Outputs may only go to results/phase3d/ or a directory inside it."""
    real, base = os.path.realpath(out), os.path.realpath(OUT_ROOT)
    if real != base and not real.startswith(base + os.sep):
        raise ValueError(f"refusing to write outside results/phase3d/: {out}")
    return real


# ---------------------------------------------------------------- setup
def load_pcfg(path=CONFIG):
    with open(path) as fh:
        p = yaml.safe_load(fh)
    names = [c["name"] for c in p["conditions"]]
    if len(set(names)) != len(names) or p["conditions"][0]["kind"] != "clean" or p["abstain_label"] != ABSTAIN:
        raise ValueError("phase3d.yaml: condition names must be unique, condition 0 F0 clean, abstain_label " + ABSTAIN)
    return p


def seed_of(pcfg, ci, k):
    s = pcfg["seeds"]
    return s["base"] + s["stride"] * ci + k


def setup(pcfg):
    cfg, mcfg = load_config(), load_mcfg()
    scenarios = list(cfg["scenarios"])
    labels = load_labels(cfg)
    cps, _ = checkpoint_table(labels, cfg, pcfg["checkpoints"])
    cps.insert(0, "sample_id", CP_OFFSET + np.arange(len(cps)))
    preds, alerts, vocab, raw = {}, {}, {}, {}
    for sc in scenarios:
        model, manifest = art.load_model(pcfg["model_id"], fold=sc)          # SHA-256 checked against the manifest
        rel_path = f"data/processed/alerts/{sc}.parquet"
        if manifest["data"].get(rel_path) != _sha(os.path.join(ROOT, rel_path)):
            raise RuntimeError(f"{rel_path} differs from the model manifest")
        preds[sc] = Predictor(model, manifest, f"fold:{sc}")
        raw[sc] = pd.read_parquet(os.path.join(ROOT, rel_path), columns=perturb.COLUMNS)
        alerts[sc] = normalise_alerts(raw[sc])
        vocab[sc] = sorted(preds[sc].types)
    pool = {}
    for sc in scenarios:
        tr = preds[sc].manifest["models"][f"fold:{sc}"]["train_scenarios"]
        assert sc not in tr
        both = pd.concat([alerts[s][["source", "host_role"]] for s in tr], ignore_index=True)
        pool[sc] = (both.source.to_numpy(object), both.host_role.to_numpy(object))
    return {"cfg": cfg, "mcfg": mcfg, "scenarios": scenarios, "cps": cps, "preds": preds, "alerts": alerts,
            "vocab": vocab, "pool": pool}


# ---------------------------------------------------------------- prediction
def predict_batch(P, frame, rows, with_warnings=True):
    """Checkpoint predictions of one fold model on one (perturbed, t-sorted) frame, as Predictor.predict would give."""
    taus = rows.tau.to_numpy(float)
    t = frame.t.to_numpy(float)
    n_before = np.searchsorted(t, taus, "left")                 # alerts with t < tau
    ok = n_before > 0
    out = pd.DataFrame({"sample_id": rows.sample_id.to_numpy(), "status": np.where(ok, "ok", "abstained"),
                        "n_alerts_before_tau": n_before})
    for tg in TARGETS:
        out[f"pred_{tg}"] = ABSTAIN
        out[f"conf_{tg}"] = np.nan
    if ok.any():
        f = features_at(frame, taus[ok], P.bin_s, P.windows_s, P.cap_s, P.recency_s)   # causal: uses t < tau only
        f["sample_id"] = f.row
        X = P.model.ft.transform(f.drop(columns="row"), list(range(int(ok.sum()))))
        for tg, rf in P.model.rf.items():
            p = rf.predict_proba(X)
            j = np.argmax(p, axis=1)                             # first maximum = Predictor's stable argsort
            out.loc[ok, f"pred_{tg}"] = rf.classes_[j].astype(str)
            out.loc[ok, f"conf_{tg}"] = p[np.arange(len(j)), j]
    if with_warnings:
        codes = []
        for i, tau in enumerate(taus):
            nb = int(n_before[i])
            if nb == 0:
                codes.append("no_evidence")
                continue
            ev = P._evidence(frame.iloc[:nb], len(frame) - nb, tau)
            c = [w["code"] for w in P._warnings(ev)]
            if implied_next_stage(out.pred_next_action.iat[i], P.stage_of, P.chain,
                                  P.stage_classes) != out.pred_next_stage.iat[i]:
                c.append("stage_action_disagreement")
            codes.append(";".join(c))
        out["warnings"] = codes
    return out


def run_condition(ctx, pcfg, ci, cond, k):
    """One (condition, seed k) over all scenarios -> prediction rows (k=None for deterministic conditions)."""
    seed = seed_of(pcfg, ci, k) if k is not None else None
    parts = []
    for si, sc in enumerate(ctx["scenarios"]):
        rng = np.random.default_rng([seed, si]) if seed is not None else None
        frame = perturb.apply(ctx["alerts"][sc], cond, rng, ctx["vocab"][sc], ctx["pool"][sc])
        rows = ctx["cps"][ctx["cps"].scenario == sc]
        p = predict_batch(ctx["preds"][sc], frame, rows)
        parts.append(rows[["sample_id", "scenario", "current_action", "checkpoint", "tau", "next_action",
                           "next_stage"]].reset_index(drop=True).merge(p, on="sample_id", validate="1:1"))
    df = pd.concat(parts, ignore_index=True)
    df.insert(0, "condition", cond["name"])
    df.insert(1, "condition_index", ci)
    df.insert(2, "family", cond["family"])
    df.insert(3, "k", -1 if k is None else k)
    df.insert(4, "seed", -1 if seed is None else seed)
    return df


def gate(ctx, pcfg, clean):
    """F0 must reproduce Phase 3C (fixed_B_recency) exactly, and the batch path must equal Predictor.predict."""
    tol = pcfg["gate"]["vote_share_tol"]
    ref = pd.read_csv(os.path.join(ROOT, pcfg["gate"]["reference"]))
    ref = ref[ref.eval_kind == "checkpoint"].set_index("sample_id").sort_index()
    c = clean.set_index("sample_id").sort_index()
    problems = []
    if list(ref.index) != list(c.index) or len(c) != 186:
        problems.append(f"sample ids differ ({len(c)} rebuilt vs {len(ref)} reference)")
    else:
        for col in ("scenario", "current_action", "next_action", "next_stage"):
            if not (ref[col].astype(str) == c[col].astype(str)).all():
                problems.append(f"{col} differs from the reference")
        if not np.allclose(ref.checkpoint.to_numpy(float), c.checkpoint.to_numpy(float), rtol=0, atol=0):
            problems.append("checkpoint fractions differ")
        for tg in TARGETS:
            if (c.status != "ok").any() or not (ref[f"pred_{tg}"].astype(str) == c[f"pred_{tg}"]).all():
                problems.append(f"pred_{tg} differs from Phase 3C")
            d = np.abs(ref[f"conf_{tg}"].to_numpy(float) - c[f"conf_{tg}"].to_numpy(float)).max()
            if not d <= tol:
                problems.append(f"conf_{tg} differs from Phase 3C by {d:.3g}")
    served = 0
    for r in clean.itertuples():
        res = ctx["preds"][r.scenario].predict(ctx["alerts"][r.scenario], tau=r.tau)
        codes = ";".join(w["code"] for w in res.warnings if w["code"] not in IGNORED_CODES)
        bad = res.status != "ok" or codes != r.warnings
        for tg in TARGETS:
            bad |= res.prediction[tg] != getattr(r, f"pred_{tg}")
            bad |= not abs(res.confidence[tg]["top_vote_share"] - getattr(r, f"conf_{tg}")) <= tol
        if bad:
            problems.append(f"batch path != Predictor.predict at sample {r.sample_id}")
            break
        served += 1
    if problems:
        raise RuntimeError("F0 gate failed: " + "; ".join(problems))
    return {"passed": True, "rows": len(c), "served_path_rows_checked": served, "vote_share_tol": tol,
            "reference": pcfg["gate"]["reference"]}


# ---------------------------------------------------------------- metrics
def confusion(df, tg, classes, scenarios, cps, abstain):
    """Counts [scenario, checkpoint, K true, K+1 predicted]; the last predicted column is the abstention."""
    K = len(classes)
    idx = {c: i for i, c in enumerate(classes)}
    idx[abstain] = K
    yt = df[tg].map(idx).to_numpy()
    yp = df[f"pred_{tg}"].map(idx)
    if yt.dtype == object or yp.isna().any():
        raise ValueError(f"{tg}: labels outside the fixed class list")
    s = df.scenario.map({s: i for i, s in enumerate(scenarios)}).to_numpy()
    c = df.checkpoint.map({c: i for i, c in enumerate(cps)}).to_numpy()
    out = np.zeros((len(scenarios), len(cps), K, K + 1))
    np.add.at(out, (s, c, yt, yp.to_numpy(int)), 1)
    return out


def scores(C, answered_only=False):
    """Pooled metrics from counts [..., K, K+1] over the fixed label set; classes absent from y_true are skipped
    (as metrics.compute does). Returns dict of arrays shaped like the leading dimensions."""
    if answered_only:
        C = C[..., :-1]
    K = C.shape[-2]
    tp = np.diagonal(C[..., :K], axis1=-2, axis2=-1)
    support = C.sum(-1)
    predicted = C[..., :K].sum(-2)
    present = support > 0
    denom = 2 * tp + (predicted - tp) + (support - tp)
    f1 = np.divide(2 * tp, denom, out=np.zeros_like(tp), where=denom > 0)
    recall = np.divide(tp, support, out=np.zeros_like(tp), where=present)
    npres = present.sum(-1)
    with np.errstate(invalid="ignore", divide="ignore"):
        return {"macro_f1": (f1 * present).sum(-1) / npres, "accuracy": tp.sum(-1) / support.sum(-1),
                "balanced_accuracy": (recall * present).sum(-1) / npres, "recall": recall, "present": present}


def bootstrap_weights(n_scen, reps, seed):
    """Scenario multiplicities per replicate, drawn like metrics.bootstrap_macro_f1 (rng.choice with replacement)."""
    rng = np.random.default_rng(seed)
    return np.stack([np.bincount(rng.choice(n_scen, size=n_scen, replace=True), minlength=n_scen)
                     for _ in range(reps)]).astype(float)


def ci(v):
    return [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))]


def condition_metrics(dfc, clean, W, ctx, pcfg, classes):
    """All §5 metrics of one condition (rows of every seed), paired with the clean predictions."""
    scen, cps, ab = ctx["scenarios"], pcfg["checkpoints"], pcfg["abstain_label"]
    seeds = sorted(dfc.k.unique())
    res = {"n_seeds": len(seeds), "targets": {}}
    for tg in TARGETS:
        C = np.stack([confusion(dfc[dfc.k == k], tg, classes[tg], scen, cps, ab) for k in seeds])  # [seed,S,cp,K,K+1]
        C0 = confusion(clean, tg, classes[tg], scen, cps, ab)[None]
        per_seed = {**{f"cp_{int(round(c * 100))}": C[:, :, j].sum(1) for j, c in enumerate(cps)},
                    "all": C.sum((1, 2))}
        clean_pooled = {**{f"cp_{int(round(c * 100))}": C0[:, :, j].sum(1) for j, c in enumerate(cps)},
                        "all": C0.sum((1, 2))}
        t = {}
        for key in per_seed:
            s, s0 = scores(per_seed[key]), scores(clean_pooled[key])
            sa = scores(per_seed[key], answered_only=True)
            mf = s["macro_f1"]
            t[key] = {"macro_f1": float(mf.mean()), "seed_min_median_max": [float(mf.min()), float(np.median(mf)),
                                                                              float(mf.max())],
                      "accuracy": float(s["accuracy"].mean()), "balanced_accuracy": float(s["balanced_accuracy"].mean()),
                      "drop_macro_f1": float(mf.mean() - s0["macro_f1"][0]),
                      "answered_macro_f1": float(np.nanmean(sa["macro_f1"])),
                      "recall": {c: float(s["recall"][:, i].mean()) for i, c in enumerate(classes[tg])
                                 if c in HARD and s["present"][0, i]}}
        # paired scenario bootstrap: same resampled scenarios for clean and perturbed; seeds averaged per replicate
        for j, key in enumerate([f"cp_{int(round(c * 100))}" for c in cps] + ["mean_cp"]):
            if key == "mean_cp":
                b = np.mean([scores(np.einsum("rs,ksab->rkab", W, C[:, :, jj]))["macro_f1"].mean(1)
                             for jj in range(len(cps))], axis=0)
                b0 = np.mean([scores(np.einsum("rs,sab->rab", W, C0[0, :, jj]))["macro_f1"]
                              for jj in range(len(cps))], axis=0)
                t["mean_cp"] = {"macro_f1": float(np.mean([t[f"cp_{int(round(c * 100))}"]["macro_f1"] for c in cps])),
                                "drop_macro_f1": float(np.mean([t[f"cp_{int(round(c * 100))}"]["drop_macro_f1"]
                                                                for c in cps]))}
                seed_means = np.mean([scores(C[:, :, jj].sum(1))["macro_f1"] for jj in range(len(cps))], axis=0)
                t["mean_cp"]["seed_min_median_max"] = [float(seed_means.min()), float(np.median(seed_means)),
                                                       float(seed_means.max())]
            else:
                b = scores(np.einsum("rs,ksab->rkab", W, C[:, :, j]))["macro_f1"].mean(1)
                b0 = scores(np.einsum("rs,sab->rab", W, C0[0, :, j]))["macro_f1"]
            t[key]["macro_f1_ci"] = ci(b)
            t[key]["drop_ci"] = ci(b - b0)
        # flips against the clean prediction of the same checkpoint
        m = dfc.merge(clean[["sample_id", f"pred_{tg}"]].rename(columns={f"pred_{tg}": "clean"}), on="sample_id")
        cc, pc, pa = m.clean == m[tg], m[f"pred_{tg}"] == m[tg], m[f"pred_{tg}"] == ab
        n = len(seeds)
        t["flips_per_seed"] = {"correct_to_wrong": float((cc & ~pc & ~pa).sum() / n),
                               "wrong_to_correct": float((~cc & pc).sum() / n),
                               "correct_to_abstained": float((cc & pa).sum() / n),
                               "wrong_to_abstained": float((~cc & pa).sum() / n),
                               "changed_prediction": float((m.clean != m[f"pred_{tg}"]).sum() / n)}
        # RQ5: vote share and Stage 4.7 bands, answered rows pooled over seeds
        a = dfc[dfc.status == "ok"]
        band = a[f"conf_{tg}"].map(band_of)
        corr = a[f"pred_{tg}"] == a[tg]
        t["vote_share"] = {"mean_top": float(a[f"conf_{tg}"].mean()) if len(a) else None,
                           "mean_top_correct": float(a[f"conf_{tg}"][corr].mean()) if corr.any() else None,
                           "mean_top_wrong": float(a[f"conf_{tg}"][~corr].mean()) if (~corr).any() else None}
        t["bands"] = {bd: {"share": float((band == bd).mean()) if len(a) else None, "n": int((band == bd).sum()),
                           "accuracy": float(corr[band == bd].mean()) if (band == bd).any() else None}
                      for bd in BANDS}
        res["targets"][tg] = t
    cov = dfc.status == "ok"
    res["coverage"] = {"all": float(cov.mean()),
                       **{f"cp_{int(round(c * 100))}": float(cov[dfc.checkpoint == c].mean()) for c in cps},
                       "per_scenario": {s: float(cov[dfc.scenario == s].mean()) for s in scen}}
    codes = dfc.loc[cov, "warnings"].str.split(";").explode()
    codes = codes[codes != ""]
    res["warning_rates"] = {c: float(n / cov.sum()) for c, n in codes.value_counts().sort_index().items()}
    return res


def summary_rows(metrics, pcfg):
    rows, drops = [], []
    conds = {c["name"]: (i, c) for i, c in enumerate(pcfg["conditions"])}
    for name, m in metrics.items():
        i, c = conds[name]
        level = {k: v for k, v in c.items() if k not in ("name", "family", "kind")}
        r = {"condition_index": i, "condition": name, "family": c["family"], "kind": c["kind"],
             "level": json.dumps(level, sort_keys=True), "stochastic": c["kind"] in perturb.STOCHASTIC,
             "n_seeds": m["n_seeds"], "coverage": m["coverage"]["all"]}
        for tg, short in (("next_action", "action"), ("next_stage", "stage")):
            t = m["targets"][tg]
            for key in ("cp_25", "cp_50", "cp_75", "mean_cp"):
                r[f"{short}_mf1_{key}"] = t[key]["macro_f1"]
                r[f"{short}_drop_{key}"] = t[key]["drop_macro_f1"]
                r[f"{short}_drop_{key}_lo"], r[f"{short}_drop_{key}_hi"] = t[key]["drop_ci"]
                drops.append({"condition_index": i, "condition": name, "target": tg, "checkpoint": key,
                              "macro_f1": t[key]["macro_f1"], "macro_f1_lo": t[key]["macro_f1_ci"][0],
                              "macro_f1_hi": t[key]["macro_f1_ci"][1], "drop": t[key]["drop_macro_f1"],
                              "drop_lo": t[key]["drop_ci"][0], "drop_hi": t[key]["drop_ci"][1],
                              "seed_min": t[key]["seed_min_median_max"][0],
                              "seed_median": t[key]["seed_min_median_max"][1],
                              "seed_max": t[key]["seed_min_median_max"][2],
                              **({f"flips_{k}": v for k, v in t["flips_per_seed"].items()} if key == "mean_cp" else {})})
            r[f"{short}_mf1_mean_cp_seed_min"], _, r[f"{short}_mf1_mean_cp_seed_max"] = t["mean_cp"]["seed_min_median_max"]
            r[f"{short}_accuracy_all"] = t["all"]["accuracy"]
            r[f"{short}_balanced_accuracy_all"] = t["all"]["balanced_accuracy"]
            r[f"{short}_answered_mf1_all"] = t["all"]["answered_macro_f1"]
            r[f"{short}_mean_vote_share"] = t["vote_share"]["mean_top"]
            for bd in BANDS:
                r[f"{short}_band_{bd}_share"] = t["bands"][bd]["share"]
                r[f"{short}_band_{bd}_acc"] = t["bands"][bd]["accuracy"]
        r["action_recall_service_scans_all"] = m["targets"]["next_action"]["all"]["recall"].get("service_scans")
        r["action_recall_privilege_escalation_all"] = m["targets"]["next_action"]["all"]["recall"].get(
            "privilege_escalation")
        for code in ("unknown_alert_types", "unmapped_hosts", "stage_action_disagreement",
                     "detector_not_observed:wazuh", "detector_not_observed:suricata", "detector_not_observed:aminer"):
            r[f"warn_{code}"] = m["warning_rates"].get(code, 0.0)
        rows.append(r)
    return pd.DataFrame(rows), pd.DataFrame(drops)


# ---------------------------------------------------------------- main
def git_commit():
    try:
        sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain"], cwd=ROOT, capture_output=True, text=True).stdout
        return {"commit": sha, "dirty": bool(dirty.strip())}
    except OSError:
        return {"commit": None, "dirty": None}


def run(conditions=None, n_seeds=None, out=OUT_ROOT, replace=False, log=print):
    t_start = time.time()
    out = check_out(out)
    if os.path.isdir(out) and any(os.path.exists(os.path.join(out, f)) for f in OUTPUT_FILES) and not replace:
        raise FileExistsError(f"{out} already holds Phase 3D outputs; pass --replace to overwrite them")
    pcfg = load_pcfg()
    before = preserved_hashes()
    n_seeds = pcfg["seeds"]["n"] if n_seeds is None else int(n_seeds)
    wanted = set(conditions) if conditions else None
    known = {c["name"] for c in pcfg["conditions"]}
    if wanted and wanted - known:
        raise ValueError(f"unknown conditions {sorted(wanted - known)}")
    ctx = setup(pcfg)
    classes = ctx["mcfg"]["classes"]

    t0 = time.time()
    clean = run_condition(ctx, pcfg, 0, pcfg["conditions"][0], None)
    gate_info = gate(ctx, pcfg, clean)
    log(f"F0 gate passed: {gate_info['rows']} checkpoints, served path checked ({time.time() - t0:.1f} s)")

    parts, timing, keys = [clean], {"F0_clean": time.time() - t0}, {}
    for ci_, cond in enumerate(pcfg["conditions"]):
        if ci_ == 0 or (wanted and cond["name"] not in wanted):
            continue
        t0 = time.time()
        ks = list(range(n_seeds)) if cond["kind"] in perturb.STOCHASTIC else [None]
        for k in ks:
            parts.append(run_condition(ctx, pcfg, ci_, cond, k))
        if ks != [None]:
            keys[cond["name"]] = [[seed_of(pcfg, ci_, k), si] for k in ks for si in range(len(ctx["scenarios"]))]
        timing[cond["name"]] = time.time() - t0
        log(f"{cond['name']}: {len(ks)} seed(s), {timing[cond['name']]:.1f} s")
    preds = pd.concat(parts, ignore_index=True)

    W = bootstrap_weights(len(ctx["scenarios"]), pcfg["bootstrap"]["reps"], pcfg["bootstrap"]["seed"])
    metrics = {name: condition_metrics(g, clean, W, ctx, pcfg, classes)
               for name, g in preds.groupby("condition", sort=False)}
    summary, drops = summary_rows(metrics, pcfg)

    os.makedirs(out, exist_ok=True)
    preds.to_parquet(os.path.join(out, "predictions.parquet"), index=False)
    with open(os.path.join(out, "metrics.json"), "w") as fh:
        json.dump(metrics, fh, indent=1)
    summary.to_csv(os.path.join(out, "summary.csv"), index=False)
    drops.to_csv(os.path.join(out, "paired_drops.csv"), index=False)
    after = preserved_hashes()
    changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
    info = {"protocol": "reports/phase3d_robustness_design.md", "config": "configs/phase3d.yaml",
            "config_sha256": _sha(CONFIG), "regime": pcfg["regime"], "model_id": pcfg["model_id"], **git_commit(),
            "python": platform.python_version(), "argv": sys.argv, "conditions_run": list(metrics),
            "n_seeds": n_seeds, "scenario_index": {s: i for i, s in enumerate(ctx["scenarios"])},
            "generator_keys": keys, "gate": gate_info, "runtime_s": {**timing, "total": time.time() - t_start},
            "preservation": {"files": len(before), "changed": changed, "ok": not changed,
                             "sha256_before": before, "sha256_after": after}}
    with open(os.path.join(out, "run_info.json"), "w") as fh:
        json.dump(info, fh, indent=1)
    if changed:
        raise RuntimeError(f"preserved files changed during the run: {changed}")
    log(f"done in {time.time() - t_start:.0f} s -> {os.path.relpath(out, ROOT)}")
    return info


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--conditions", nargs="*", help="subset of condition names (F0 always runs as the gate)")
    ap.add_argument("--seeds", type=int, help="seeds per stochastic condition (default: configs/phase3d.yaml)")
    ap.add_argument("--out", default=OUT_ROOT, help="output directory inside results/phase3d/")
    ap.add_argument("--replace", action="store_true", help="overwrite existing Phase 3D outputs in --out")
    a = ap.parse_args(argv)
    run(a.conditions, a.seeds, a.out, a.replace)


if __name__ == "__main__":
    main()
