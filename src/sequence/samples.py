"""Case-A segments, next-action / next-stage targets and causal prefix features.

Segments: case-A intervals in chronological order, split wherever an unlabelled stretch exceeds max_gap_s
(only wheeler's 9.9 h webshell -> reverse_shell gap in this data). Targets never cross a segment split
unless include_cross_gap_targets is set; such samples are censored (no supervised target).

Features for the sample at bin i use bins <= i only (causal look-back windows), are computed from alert
observations alone (no labels), and contain no IPs, absolute times or scenario names.
Raw counts are stored; log-scaling and vocabulary happen inside each LOSO fold (src/training/folds.py).
"""
import numpy as np
import pandas as pd

from src.data.labels import UNKNOWN
from src.sequence.bins import SOURCES


def build_segments(labels_sc, max_gap_s):
    """labels_sc: chronological case-A rows of one scenario -> list of DataFrames (one per segment)."""
    a = labels_sc[labels_sc.case == "A"].sort_values("start").reset_index(drop=True)
    cut = np.r_[0, np.flatnonzero((a.start.to_numpy()[1:] - a.end.to_numpy()[:-1]) > max_gap_s) + 1, len(a)]
    return [a.iloc[cut[k]:cut[k + 1]].reset_index(drop=True) for k in range(len(cut) - 1)]


def segment_targets(segments, end_token, include_cross_gap):
    """-> {(segment_no, action): (next_action, next_stage, crosses_gap)}; None marks a censored target."""
    out = {}
    for k, seg in enumerate(segments):
        last_seg = k == len(segments) - 1
        nxt_seg = segments[k + 1] if not last_seg else None
        for i, r in seg.iterrows():
            later = seg.iloc[i + 1:]
            if len(later):
                na, gap = later.attack.iloc[0], False
            elif last_seg:
                na, gap = end_token, False
            else:
                na, gap = (nxt_seg.attack.iloc[0], True) if include_cross_gap else (None, True)
            diff = later[later.stage != r.stage]
            if len(diff):
                ns = diff.stage.iloc[0]
            elif last_seg:
                ns = end_token
            elif include_cross_gap:
                rest = pd.concat(segments[k + 1:])
                rest = rest[rest.stage != r.stage]
                ns = rest.stage.iloc[0] if len(rest) else end_token
            else:
                ns = None
            out[(k, r.attack)] = (na, ns, gap)
    return out


def window_bins(bin_s, windows_s):
    return sorted({1} | {max(1, round(w / bin_s)) for w in windows_s})


def causal_features(bins, tokens, sample_bins, bin_s, windows_s, cap_s):
    """Long-format features (sample_bin, feature, value) using bins <= sample_bin only.

    bins/tokens: tables from src.sequence.bins (labels columns are ignored)."""
    ks = window_bins(bin_s, windows_s)
    lo = max(0, int(min(sample_bins)) - max(max(ks), int(np.ceil(cap_s / bin_s))))
    hi = int(max(sample_bins))
    rng = np.arange(lo, hi + 1)
    tk = tokens[(tokens.bin_idx >= lo) & (tokens.bin_idx <= hi)]
    names = sorted(tk.token.unique())
    col = {n: j for j, n in enumerate(names)}
    X = np.zeros((len(rng), len(names) + len(SOURCES) + 1), dtype=np.float64)
    if len(tk):
        X[tk.bin_idx.to_numpy() - lo, tk.token.map(col).to_numpy()] = tk["count"].to_numpy()
    b = bins.set_index("bin_idx").loc[rng]
    for j, s in enumerate(SOURCES):
        X[:, len(names) + j] = b["n_" + s].to_numpy()
    X[:, -1] = (~b.is_empty.to_numpy()).astype(float)
    names = names + [f"src:{s}" for s in SOURCES] + ["nonempty_bins"]
    cs = np.vstack([np.zeros((1, X.shape[1])), np.cumsum(X, axis=0)])   # cs[r] = sum of rows < r

    sample_bins = np.asarray(sample_bins, dtype=np.int64)
    r = sample_bins - lo
    out = []
    for k in ks:
        V = cs[r + 1] - cs[np.maximum(0, r + 1 - k)]          # sum over bins (i-k, i]
        si, fj = np.nonzero(V)
        fn = np.array([f"c:w{k * bin_s:g}|{n}" for n in names], dtype=object)
        out.append(pd.DataFrame({"sample_bin": sample_bins[si], "feature": fn[fj], "value": V[si, fj]}))
    last_nonempty = np.maximum.accumulate(np.where(~b.is_empty.to_numpy(), np.arange(len(rng)), -1))[r]
    since = np.where(last_nonempty < 0, cap_s, np.minimum(cap_s, (r - last_nonempty) * bin_s))
    extra = {"secs_since_last_alert": since, **{f"obs:{s}": b["obs_" + s].to_numpy()[r].astype(float) for s in SOURCES}}
    for name, v in extra.items():
        out.append(pd.DataFrame({"sample_bin": sample_bins, "feature": name, "value": v.astype(float)}))
    return pd.concat(out, ignore_index=True)


def build_samples(bins, labels_sc, stage_of, bin_s, cfg):
    """-> (samples DataFrame, segments list, censored count). One sample per case-A bin with a target."""
    segs = build_segments(labels_sc, cfg["segments"]["max_gap_s"])
    tg = segment_targets(segs, cfg["targets"]["end_token"], cfg["targets"]["include_cross_gap_targets"])
    rows, censored = [], 0
    a_bins = bins[bins.label_case == "A"]
    for k, seg in enumerate(segs):
        for r in seg.itertuples():
            sel = a_bins[a_bins.label_action == r.attack]
            sel = sel[(sel.t_start + bin_s > r.start) & (sel.t_start < r.end)]
            na, ns, gap = tg[(k, r.attack)]
            if na is None:                  # primary target censored -> no sample; a censored stage stays None
                censored += len(sel)
                continue
            dur = r.end - r.start
            for b in sel.itertuples():
                rows.append({
                    "bin_idx": b.bin_idx, "segment": k, "current_action": r.attack, "current_stage": stage_of[r.attack],
                    "next_action": na, "next_stage": ns, "crosses_gap": gap, "is_boundary": b.is_boundary,
                    "label_fraction": b.label_fraction,
                    # evaluation-only metadata (derived from labels, never a feature):
                    "eval_step_elapsed_frac": round(min(1.0, max(0.0, (b.t_start + bin_s - r.start) / dur)), 4),
                })
    s = pd.DataFrame(rows)
    assert s.empty or (s.current_action != UNKNOWN).all()
    return s, segs, censored
