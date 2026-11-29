"""Chronological fixed-width bins over each scenario's full timeline, with time-window labels.

The grid depends only on the scenario's first alert time, the bin size and a seeded per-scenario phase;
it never sees labels (leakage test: tests/test_leakage.py). Each bin records alert/source counts, whether each
detector was observing, and the ground-truth action covering >= min_label_fraction of the bin. Bins without
such coverage are UNKNOWN (never benign).

Outputs per scenario in data/processed/bins/bins_<b>s/:
  <scenario>_bins.parquet    one row per bin
  <scenario>_tokens.parquet  sparse (bin_idx, token, count): alert types and host roles
"""
import math
import os
import zlib

import numpy as np
import pandas as pd

from src.data.labels import UNKNOWN

SOURCES = ("wazuh", "suricata", "aminer")


def grid_origin(first_t, bin_s, scenario, seed):
    """Left edge of bin 0. Independent of labels: phase ~ U[0,1) seeded by (seed, scenario, bin size)."""
    rng = np.random.default_rng([seed, zlib.crc32(scenario.encode()), int(round(bin_s * 1000))])
    return math.floor(first_t) - bin_s + rng.random() * bin_s


def label_bins(n_bins, origin, bin_s, intervals, min_fraction):
    """intervals: DataFrame with attack, case, start, end. Returns per-bin label columns."""
    best = np.zeros(n_bins)
    covered = np.zeros(n_bins)
    n_over = np.zeros(n_bins, dtype=np.int16)
    action = np.full(n_bins, UNKNOWN, dtype=object)
    case = np.full(n_bins, "U", dtype=object)
    for r in intervals.itertuples():
        i0 = max(0, math.floor((r.start - origin) / bin_s))
        i1 = min(n_bins - 1, math.floor((r.end - origin) / bin_s))
        if i1 < i0:
            continue
        idx = np.arange(i0, i1 + 1)
        left = origin + idx * bin_s
        ov = np.minimum(r.end, left + bin_s) - np.maximum(r.start, left)
        keep = ov > 0
        idx, ov = idx[keep], ov[keep]
        covered[idx] += ov
        n_over[idx] += 1
        upd = ov > best[idx]
        best[idx[upd]] = ov[upd]
        action[idx[upd]] = r.attack
        case[idx[upd]] = r.case
    frac = best / bin_s
    labelled = frac >= min_fraction
    return pd.DataFrame({
        "label_action": np.where(labelled, action, UNKNOWN),
        "label_case": np.where(labelled, case, "U"),
        "label_fraction": frac.round(4),
        "is_boundary": (n_over > 1) | ((covered > 0) & (covered < bin_s - 1e-9)),
    })


def build_bins(alerts, intervals, scenario, bin_s, seed, min_fraction):
    """alerts: DataFrame (t, source, alert_type, host_role). Returns (bins, tokens, origin)."""
    first_t, last_t = alerts.t.min(), alerts.t.max()
    origin = grid_origin(first_t, bin_s, scenario, seed)
    n_bins = math.floor((last_t - origin) / bin_s) + 1
    b = np.floor((alerts.t.to_numpy() - origin) / bin_s).astype(np.int64)

    bins = pd.DataFrame({"bin_idx": np.arange(n_bins, dtype=np.int64)})
    bins["t_start"] = origin + bins.bin_idx * bin_s     # metadata for alignment only; never a feature
    bins["n_alerts"] = np.bincount(b, minlength=n_bins)
    for s in SOURCES:
        m = (alerts.source == s).to_numpy()
        bins["n_" + s] = np.bincount(b[m], minlength=n_bins)
        ts = alerts.t[m]
        # missing-observation info, causal: a detector counts as observing once its first alert has arrived.
        # (Its last alert time is future knowledge and is deliberately not used.)
        bins["obs_" + s] = (bins.t_start + bin_s > ts.min()) if m.any() else False
    bins["is_empty"] = bins.n_alerts == 0
    tok = pd.concat([
        pd.DataFrame({"bin_idx": b, "token": alerts.alert_type.to_numpy()}),
        pd.DataFrame({"bin_idx": b, "token": "R:" + alerts.host_role.to_numpy()}),
    ])
    tokens = tok.groupby(["bin_idx", "token"], sort=True).size().rename("count").reset_index()
    tokens["count"] = tokens["count"].astype(np.int32)
    bins["n_types"] = np.bincount(
        tokens.bin_idx[~tokens.token.str.startswith("R:")], minlength=n_bins)
    bins = pd.concat([bins, label_bins(n_bins, origin, bin_s, intervals, min_fraction)], axis=1)
    return bins, tokens, origin


def write_bins(cfg, scenario, bin_s, labels):
    cols = ["t", "source", "alert_type", "host_role"]
    alerts = pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{scenario}.parquet"), columns=cols)
    bins, tokens, origin = build_bins(alerts, labels[labels.scenario == scenario], scenario, bin_s,
                                      cfg["bins"]["grid_phase_seed"], cfg["bins"]["min_label_fraction"])
    out = os.path.join(cfg["paths"]["bins_dir"], f"bins_{bin_s}s")
    os.makedirs(out, exist_ok=True)
    bins.to_parquet(os.path.join(out, f"{scenario}_bins.parquet"), index=False)
    tokens.to_parquet(os.path.join(out, f"{scenario}_tokens.parquet"), index=False)
    return {"origin": origin, "n_bins": len(bins), "n_alerts": int(bins.n_alerts.sum())}
