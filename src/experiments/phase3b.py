"""Phase 3B robustness and sensitivity experiments for the Random Forest (Phase 3 results are not modified).

  ablation   A original | B no ClamAV alerts | C no periodic background streams (incl. ClamAV)
             | D history probe (A + per-type recency features; diagnostic only)
  binsize    native RF at one bin size, plus sample-matched controls (run per size in its own process)
  errors     error analysis of the Phase 3 RF predictions (read-only)

Usage: python -m src.experiments.phase3b {ablation | binsize-all | binsize --bin B | errors}
Outputs: results/phase3b/
"""
import json
import os
import resource
import subprocess
import sys
import time

import numpy as np
import pandas as pd
import yaml
from sklearn.metrics import f1_score

from src.data.labels import ROOT, load_config
from src.training.folds import loso_folds
from src.training import run_phase3 as p3

OUT = os.path.join(ROOT, "results", "phase3b")
PHASE3 = os.path.join(ROOT, "results", "phase3")


def load_bcfg():
    with open(os.path.join(ROOT, "configs", "phase3b.yaml")) as fh:
        return yaml.safe_load(fh)


def peak_rss_mb():
    r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return r / 1e6 if sys.platform == "darwin" else r / 1e3     # bytes on macOS, KiB on Linux


# ---------------------------------------------------------------- periodic background streams
def periodic_streams(cfg, pcfg):
    """Label-free: for every scenario, (alert type, host role) streams with a fixed-interval schedule on some host."""
    rows = []
    for sc in cfg["scenarios"]:
        a = pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{sc}.parquet"),
                            columns=["t", "alert_type", "alert_desc", "host_ip", "host_role"])
        for (typ, ip), g in a.groupby(["alert_type", "host_ip"]):
            t = np.sort(g.t.to_numpy())
            ep = t[np.r_[True, np.diff(t) >= pcfg["burst_merge_s"]]]
            if len(ep) < pcfg["min_episodes"]:
                continue
            d = np.diff(ep)
            med = float(np.median(d))
            rel = float(np.median(np.abs(d - med)) / med) if med > 0 else np.inf
            if med >= pcfg["min_median_gap_s"] and rel <= pcfg["max_rel_mad"]:
                rows.append({"scenario": sc, "alert_type": typ, "host_role": g.host_role.iloc[0],
                             "desc": g.alert_desc.iloc[0], "episodes": len(ep), "median_gap_s": med, "rel_mad": rel})
    return pd.DataFrame(rows).drop_duplicates(["scenario", "alert_type", "host_role"])


def periodic_for_fold(streams, train, min_sc):
    s = streams[streams.scenario.isin(train)]
    n = s.groupby(["alert_type", "host_role"]).scenario.nunique()
    return frozenset(n[n >= min_sc].index)


def drop_filter(rule_ids=(), type_roles=frozenset()):
    def f(sc, a):
        m = a.alert_type.isin(list(rule_ids))
        if type_roles:
            m |= pd.Series(list(zip(a.alert_type, a.host_role)), index=a.index).isin(type_roles)
        return a[~m]
    return f


# ---------------------------------------------------------------- evaluation helpers
def save_run(path, preds, mcfg, extra=None):
    os.makedirs(path, exist_ok=True)
    preds.to_csv(os.path.join(path, "predictions.csv"), index=False)
    m = p3.evaluate("rf", preds, mcfg)
    with open(os.path.join(path, "metrics.json"), "w") as fh:
        json.dump(m, fh, indent=1)
    if extra:
        with open(os.path.join(path, "run_info.json"), "w") as fh:
            json.dump(extra, fh, indent=1, default=str)
    return m


def paired_delta(base, other, cp, classes, reps, seed):
    """macro-F1(other) - macro-F1(base) on the same checkpoint rows; 95 % CI by resampling scenarios."""
    key = ["scenario", "current_action", "checkpoint"]
    a = base[(base.eval_kind == "checkpoint") & (base.checkpoint == cp)].set_index(key)
    b = other[(other.eval_kind == "checkpoint") & (other.checkpoint == cp)].set_index(key).loc[a.index]
    df = pd.DataFrame({"scenario": a.index.get_level_values(0), "y": a.next_action.to_numpy(),
                       "pa": a.pred_next_action.to_numpy(), "pb": b.pred_next_action.to_numpy()})

    def mf(d, col):
        pres = [c for c in classes if c in set(d.y)]
        return f1_score(d.y, d[col], labels=pres, average="macro", zero_division=0)
    point = mf(df, "pb") - mf(df, "pa")
    rng = np.random.default_rng(seed)
    by = {s: g for s, g in df.groupby("scenario")}
    vals = []
    for _ in range(reps):
        d = pd.concat([by[s] for s in rng.choice(list(by), len(by))])
        vals.append(mf(d, "pb") - mf(d, "pa"))
    return float(point), [float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))]


# ---------------------------------------------------------------- Experiment 1: ablation
def ablation():
    cfg, mcfg, bcfg = load_config(), p3.load_mcfg(), load_bcfg()
    out = os.path.join(OUT, "ablation")
    os.makedirs(out, exist_ok=True)
    streams = periodic_streams(cfg, bcfg["ablation"]["periodic"])
    streams.to_csv(os.path.join(out, "periodic_streams.csv"), index=False)
    clam = bcfg["ablation"]["clamav_rule_ids"]
    folds = loso_folds(cfg["scenarios"])
    per_fold = {f["test"]: periodic_for_fold(streams, f["train"], bcfg["ablation"]["periodic"]["min_train_scenarios"])
                for f in folds}
    with open(os.path.join(out, "removed_per_fold.json"), "w") as fh:
        json.dump({k: sorted(map(list, v)) for k, v in per_fold.items()}, fh, indent=1)
    t0 = time.time()
    ctxA = p3.build_context(cfg, mcfg)
    runs = {"A_original": (ctxA, None)}
    runs["B_no_clamav"] = (p3.build_context(cfg, mcfg, alert_filter=drop_filter(clam)), None)
    cache = {}

    def ctx_c(fold):
        key = per_fold[fold["test"]]
        if key not in cache:
            cache[key] = p3.build_context(cfg, mcfg, alert_filter=drop_filter(clam, key))
        return cache[key]
    runs["C_no_periodic_background"] = (ctxA, ctx_c)
    runs["D_history_probe"] = (p3.build_context(cfg, mcfg, recency_cap_s=bcfg["history_probe"]["recency_cap_s"]), None)
    removed = {}
    for sc in cfg["scenarios"]:
        n_all = len(ctxA["alerts"][sc])
        removed[sc] = {"alerts": n_all, "B_removed": n_all - len(runs["B_no_clamav"][0]["alerts"][sc])}
    for name, (ctx, cf) in runs.items():
        preds, imp = p3.run_model("random_forest", ctx, mcfg, ctx_for_fold=cf)
        save_run(os.path.join(out, name), preds, mcfg, {"importances": imp})
        print(name, f"{time.time() - t0:.0f}s")
    for f in folds:   # alerts removed by C, measured on the test scenario of each fold
        c = cache[per_fold[f["test"]]]
        removed[f["test"]]["C_removed_in_test"] = removed[f["test"]]["alerts"] - len(c["alerts"][f["test"]])
    with open(os.path.join(out, "removed_alert_counts.json"), "w") as fh:
        json.dump(removed, fh, indent=1)
    base = pd.read_csv(os.path.join(out, "A_original", "predictions.csv"))
    rows = []
    for name in runs:
        p = pd.read_csv(os.path.join(out, name, "predictions.csv"))
        for cp in mcfg["checkpoints"]:
            d, ci = paired_delta(base, p, cp, mcfg["classes"]["next_action"], mcfg["bootstrap"]["reps"], mcfg["seed"])
            rows.append({"variant": name, "checkpoint": cp, "delta_macro_f1_vs_A": round(d, 4),
                         "ci_low": round(ci[0], 4), "ci_high": round(ci[1], 4)})
    pd.DataFrame(rows).to_csv(os.path.join(out, "paired_deltas.csv"), index=False)
    # reproducibility: variant A must equal the Phase 3 RF predictions exactly
    old = pd.read_csv(os.path.join(PHASE3, "predictions", "random_forest.csv"))
    same = (old.pred_next_action.to_numpy() == base.pred_next_action.to_numpy()).all()
    print("A reproduces Phase 3 RF predictions:", bool(same))


# ---------------------------------------------------------------- Experiment 2: bin size
def binsize(b):
    cfg, mcfg, bcfg = load_config(), p3.load_mcfg(), load_bcfg()
    mcfg = {**mcfg, "bin_s": b}
    out = os.path.join(OUT, "binsize", f"b{b}")
    t0 = time.time()
    ctx = p3.build_context(cfg, mcfg)
    t_feat = time.time() - t0
    from src.training.folds import FoldTransformer
    s, f = ctx["samples"], ctx["sample_feats"]
    sparsity = {}
    for fold in loso_folds(cfg["scenarios"]):
        tr = s[s.scenario.isin(fold["train"])]
        ft = FoldTransformer().fit(f, tr, fold["train"], ctx["min_train_scenarios"])
        X = ft.transform(f, tr.sample_id.tolist())
        sparsity[fold["test"]] = {"rows": X.shape[0], "cols": X.shape[1], "nnz": int(X.nnz),
                                  "density": X.nnz / (X.shape[0] * X.shape[1]), "nnz_per_row": X.nnz / X.shape[0]}
    t1 = time.time()
    preds, _ = p3.run_model("random_forest", ctx, mcfg)
    t_model = time.time() - t1
    cover = s.groupby("scenario").apply(lambda g: g.current_action.nunique(), include_groups=False).to_dict()
    info = {"bin_s": b, "n_samples": len(s), "n_feature_rows": len(f), "n_distinct_features": int(f.feature.nunique()),
            "training_step_instances_with_samples": int(sum(cover.values())), "checkpoint_steps": int(
                ctx["checkpoints"].drop_duplicates(["scenario", "current_action"]).shape[0]),
            "sparsity_per_fold": sparsity, "seconds_context_and_features": round(t_feat, 1),
            "seconds_fit_predict_8_folds": round(t_model, 1), "peak_rss_mb": round(peak_rss_mb(), 1)}
    save_run(os.path.join(out, "native"), preds, mcfg, info)
    print(f"b={b}: native done", info["seconds_fit_predict_8_folds"], "s")
    # sample-matched controls: subsample training samples to the size of the match_to-second fold
    m_to = bcfg["binsize"]["match_to"]
    if b != m_to:
        ref = pd.read_parquet(os.path.join(cfg["paths"]["sequences_dir"], f"bins_{m_to}s", "samples.parquet"))
        rng_seed = bcfg["binsize"]["subsample_seed"]
        for mode in ("count_matched", "count_and_coverage_matched"):
            def ctx_for_fold(fold, mode=mode):
                rng = np.random.default_rng(rng_seed)
                n_ref = int(ref.scenario.isin(fold["train"]).sum())
                tr = s[s.scenario.isin(fold["train"])]
                if mode == "count_and_coverage_matched":
                    cov = set(zip(ref.scenario, ref.current_action))
                    tr = tr[[k in cov for k in zip(tr.scenario, tr.current_action)]]
                keep = tr.sample_id.to_numpy()[rng.choice(len(tr), size=min(n_ref, len(tr)), replace=False)]
                sub = s[(s.scenario == fold["test"]) | s.sample_id.isin(keep)]
                return {**ctx, "samples": sub}
            preds, _ = p3.run_model("random_forest", ctx, mcfg, ctx_for_fold=ctx_for_fold)
            save_run(os.path.join(out, mode), preds, mcfg, {"matched_to_s": m_to, "mode": mode})
            print(f"b={b}: {mode} done")


def binsize_all():
    bcfg = load_bcfg()
    for b in bcfg["binsize"]["sizes"]:
        subprocess.run([sys.executable, "-m", "src.experiments.phase3b", "binsize", "--bin", str(b)], check=True,
                       cwd=ROOT)


# ---------------------------------------------------------------- Experiment 3: error analysis
def errors():
    cfg, mcfg = load_config(), p3.load_mcfg()
    out = os.path.join(OUT, "errors")
    os.makedirs(out, exist_ok=True)
    P = pd.read_csv(os.path.join(PHASE3, "predictions", "random_forest.csv"))
    c = P[P.eval_kind == "checkpoint"].copy()
    c["correct"] = c.next_action == c.pred_next_action
    labels = p3.load_labels(cfg)
    lab = labels.set_index(["scenario", "attack"])
    # step-indicative alert types per fold: rate inside the action's windows >= 10x the rate outside all
    # annotated intervals, measured on the TRAINING scenarios only, present in >= 2 of them.
    alerts = {sc: pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{sc}.parquet"), columns=["t", "alert_type"])
              for sc in cfg["scenarios"]}
    stats = []
    for sc, a in alerts.items():
        L = labels[labels.scenario == sc]
        inside_any = np.zeros(len(a), bool)
        for r in L.itertuples():
            m = (a.t >= r.start) & (a.t < r.end)
            inside_any |= m.to_numpy()
            if r.case == "A":
                cnt = a[m].alert_type.value_counts()
                for typ, n in cnt.items():
                    stats.append({"scenario": sc, "action": r.attack, "alert_type": typ, "n_in": n,
                                  "dur_in": r.end - r.start})
        out_dur = (a.t.max() - a.t.min()) - (L.end - L.start).sum()
        oc = a[~inside_any].alert_type.value_counts()
        for s_ in stats:
            if s_["scenario"] == sc:
                s_["rate_out"] = oc.get(s_["alert_type"], 0) / out_dur
    st = pd.DataFrame(stats)
    st["rate_in"] = st.n_in / st.dur_in
    st["ratio"] = st.rate_in / st.rate_out.replace(0, np.nan)
    st["indicative"] = st.ratio.isna() | (st.ratio >= 10)        # never seen outside, or >= 10x
    ev = []
    for fold in loso_folds(cfg["scenarios"]):
        tr = st[st.scenario.isin(fold["train"]) & st.indicative]
        ind = tr.groupby(["action", "alert_type"]).scenario.nunique()
        ind = ind[ind >= 2].reset_index()
        a = alerts[fold["test"]]
        for r in c[c.scenario == fold["test"]].itertuples():
            st0 = lab.loc[(r.scenario, r.current_action), "start"]
            tau = st0 + r.checkpoint * (lab.loc[(r.scenario, r.current_action), "end"] - st0)
            types = set(a[(a.t >= st0) & (a.t < tau)].alert_type)
            own = set(ind[ind.action == r.current_action].alert_type)
            ev.append({"idx": r.Index, "n_indicative_types_in_step": len(types & own),
                       "indicative_types": sorted(types & own)[:5]})
    ev = pd.DataFrame(ev).set_index("idx")
    c = c.join(ev)
    c["evidence"] = np.select([c.n_alerts_in_step_so_far == 0, c.n_indicative_types_in_step == 0],
                              ["no in-step alerts", "only background-type alerts"], "step-indicative alerts present")
    c.to_csv(os.path.join(out, "checkpoint_errors.csv"), index=False)
    tabs = {
        "by_action": c.groupby(["current_action", "checkpoint"]).correct.mean().unstack().round(3),
        "by_scenario": c.groupby(["scenario", "checkpoint"]).correct.mean().unstack().round(3),
        "by_evidence": c.groupby(["evidence", "checkpoint"]).correct.agg(["mean", "count"]).unstack().round(3),
        "rs_pe": c[c.current_action.isin(["reverse_shell", "cracking", "privilege_escalation"])]
        .groupby(["current_action", "pred_next_action"]).size().unstack(fill_value=0),
        "network_scans": c[c.current_action == "network_scans"]
        .groupby(["checkpoint", "pred_next_action"]).size().unstack(fill_value=0),
    }
    for k, v in tabs.items():
        v.to_csv(os.path.join(out, f"{k}.csv"))
        print(f"\n== {k}\n{v}")
    st.to_csv(os.path.join(out, "step_type_rate_ratios.csv"), index=False)


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "ablation":
        ablation()
    elif cmd == "binsize":
        binsize(int(sys.argv[sys.argv.index("--bin") + 1]))
    elif cmd == "binsize-all":
        binsize_all()
    elif cmd == "errors":
        errors()
    else:
        raise SystemExit(__doc__)
