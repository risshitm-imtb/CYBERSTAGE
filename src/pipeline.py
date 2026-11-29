"""Phase 2 pipeline: bins -> case-A segments -> causal prefix samples -> LOSO folds, for one or more bin sizes.

Prerequisite: python -m src.preprocessing.extract_alerts
Usage:        python -m src.pipeline [bin sizes, default: primary + sensitivity from configs/pipeline.yaml]
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import pandas as pd

from src.data.labels import UNKNOWN, load_config, load_labels, load_stage_mapping
from src.sequence.bins import write_bins
from src.sequence.samples import build_samples, causal_features
from src.training.folds import loso_folds


def scenario_samples(cfg, scenario, bin_s, labels, stage_of):
    write_bins(cfg, scenario, bin_s, labels)
    d = os.path.join(cfg["paths"]["bins_dir"], f"bins_{bin_s}s")
    bins = pd.read_parquet(os.path.join(d, f"{scenario}_bins.parquet"))
    tokens = pd.read_parquet(os.path.join(d, f"{scenario}_tokens.parquet"))
    lab = labels[labels.scenario == scenario]
    samples, segs, censored = build_samples(bins, lab, stage_of, bin_s, cfg)
    samples.insert(0, "scenario", scenario)
    feats = causal_features(bins, tokens, samples.bin_idx.to_numpy(), bin_s,
                            cfg["features"]["windows_s"], cfg["features"]["secs_since_last_cap_s"])
    # per-step-instance bin coverage (short steps can vanish at coarse bins)
    a = bins[bins.label_case != "U"].label_action.value_counts()
    cover = {r.attack: int(a.get(r.attack, 0)) for r in lab.itertuples()}
    summary = {
        "n_bins": len(bins), "n_case_a_bins": int((bins.label_case == "A").sum()),
        "n_case_b_bins": int((bins.label_case == "B").sum()), "n_unknown_bins": int((bins.label_action == UNKNOWN).sum()),
        "n_empty_bins": int(bins.is_empty.sum()), "n_boundary_bins": int(bins.is_boundary.sum()),
        "n_alerts": int(bins.n_alerts.sum()), "n_samples": len(samples), "n_censored_bins": censored,
        "segments": [list(s.attack) for s in segs], "labelled_bins_per_step": cover,
    }
    return samples, feats, summary


def run(cfg, bin_s):
    labels = load_labels(cfg)
    stage_of = load_stage_mapping()
    scs = cfg["scenarios"]
    with ProcessPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(scenario_samples, [cfg] * len(scs), scs, [bin_s] * len(scs), [labels] * len(scs),
                          [stage_of] * len(scs)))
    samples, feats, summary = [], [], {}
    offset = 0
    for sc, (s, f, summ) in zip(scs, res):
        s = s.reset_index(drop=True)
        s.insert(0, "sample_id", range(offset, offset + len(s)))
        ids = dict(zip(s.bin_idx, s.sample_id))
        f.insert(0, "sample_id", f.sample_bin.map(ids))
        samples.append(s)
        feats.append(f.drop(columns="sample_bin"))
        summary[sc] = summ
        offset += len(s)
    samples, feats = pd.concat(samples, ignore_index=True), pd.concat(feats, ignore_index=True)
    out = os.path.join(cfg["paths"]["sequences_dir"], f"bins_{bin_s}s")
    os.makedirs(out, exist_ok=True)
    samples.to_parquet(os.path.join(out, "samples.parquet"), index=False)
    feats.to_parquet(os.path.join(out, "features.parquet"), index=False)
    with open(os.path.join(out, "folds.json"), "w") as fh:
        json.dump(loso_folds(scs), fh, indent=1)
    summary["_totals"] = {
        "n_samples": len(samples), "n_features_distinct": int(feats.feature.nunique()),
        "next_action_counts": samples.next_action.value_counts().to_dict(),
        "next_stage_counts": samples.next_stage.value_counts().to_dict(),
        "current_action_counts": samples.current_action.value_counts().to_dict(),
        "sample_transitions": samples.groupby(["current_action", "next_action"]).size().rename("n").reset_index()
                                     .to_dict("records"),
        "n_boundary_samples": int(samples.is_boundary.sum()),
    }
    with open(os.path.join(out, "summary.json"), "w") as fh:
        json.dump(summary, fh, indent=1, default=int)
    print(f"bins_{bin_s}s: {len(samples)} samples, {feats.feature.nunique()} distinct features")
    return summary


def main(argv):
    cfg = load_config()
    sizes = [int(x) for x in argv] or [cfg["bins"]["primary_s"], *cfg["bins"]["sensitivity_s"]]
    for b in sizes:
        run(cfg, b)


if __name__ == "__main__":
    main(sys.argv[1:])
