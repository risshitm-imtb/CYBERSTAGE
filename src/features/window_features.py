"""Exact-time causal features: everything is computed from alerts with t < tau only.

Same feature names and definitions as the Phase 2 bin features, but evaluated at an arbitrary cut time tau,
so checkpoints inside a bin never see the rest of that bin. At tau = bin end, count features are identical
to the Phase 2 bin features (tests/test_phase3.py). `secs_since_last_alert` is exact (tau - last alert time)
instead of bin-granular.
"""
import numpy as np
import pandas as pd

from src.sequence.bins import SOURCES
from src.sequence.samples import window_bins


def _counts(times, taus, w):
    """Number of times in [tau - w, tau) for each tau (times sorted)."""
    return np.searchsorted(times, taus, "left") - np.searchsorted(times, taus - w, "left")


def features_at(alerts, taus, bin_s, windows_s, cap_s, recency_cap_s=None):
    """alerts: one scenario (t, source, alert_type, host_role). taus: cut times.

    recency_cap_s (Phase 3B diagnostic only, off by default): adds "c:rec|<alert type>" = max(0, cap - seconds
    since that type's last alert before tau), a causal summary of longer history.
    Returns long DataFrame (row, feature, value): row indexes into taus."""
    taus = np.asarray(taus, dtype=float)
    a = alerts.sort_values("t", kind="stable")
    ks = window_bins(bin_s, windows_s)
    types = {k: g.t.to_numpy() for k, g in a.groupby("alert_type")}
    groups = {**types,
              **{"R:" + k: g.t.to_numpy() for k, g in a.groupby("host_role")},
              **{"src:" + k: g.t.to_numpy() for k, g in a.groupby("source")}}
    out = []
    if recency_cap_s:
        for tok, times in types.items():
            last = np.searchsorted(times, taus, "left") - 1
            since = np.where(last >= 0, taus - times[np.maximum(last, 0)], np.inf)
            v = np.maximum(0.0, recency_cap_s - since)
            nz = np.flatnonzero(v)
            if len(nz):
                out.append(pd.DataFrame({"row": nz, "feature": f"c:rec|{tok}", "value": v[nz]}))
    for k in ks:
        w = k * bin_s
        for tok, times in groups.items():
            c = _counts(times, taus, w)
            nz = np.flatnonzero(c)
            if len(nz):
                out.append(pd.DataFrame({"row": nz, "feature": f"c:w{w:g}|{tok}", "value": c[nz].astype(float)}))
    all_t = a.t.to_numpy()
    kmax = max(ks)
    nonempty = np.stack([_counts(all_t, taus - j * bin_s, bin_s) > 0 for j in range(kmax)], axis=1)
    csum = np.cumsum(nonempty, axis=1)
    for k in ks:
        v = csum[:, k - 1].astype(float)
        nz = np.flatnonzero(v)
        out.append(pd.DataFrame({"row": nz, "feature": f"c:w{k * bin_s:g}|nonempty_bins", "value": v[nz]}))
    idx = np.searchsorted(all_t, taus, "left") - 1
    since = np.where(idx < 0, cap_s, np.minimum(cap_s, taus - all_t[np.maximum(idx, 0)]))
    rows = np.arange(len(taus))
    out.append(pd.DataFrame({"row": rows, "feature": "secs_since_last_alert", "value": since}))
    for s in SOURCES:
        ts = a.t[a.source == s]
        v = (taus > ts.min()).astype(float) if len(ts) else np.zeros(len(taus))
        out.append(pd.DataFrame({"row": rows, "feature": f"obs:{s}", "value": v}))
    return pd.concat(out, ignore_index=True)
