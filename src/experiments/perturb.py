"""Phase 3D perturbations (reports/phase3d_robustness_design.md §4): pure functions frame -> frame.

A frame is one scenario's whole alert table (t, source, alert_type, host_role). Each function returns a new frame
sorted stably by t and never mutates its input. Nothing here may see labels, steps, checkpoints or tau: this module
imports only numpy and pandas (enforced by tests/test_phase3d.py).
"""
import numpy as np
import pandas as pd

COLUMNS = ["t", "source", "alert_type", "host_role"]


def _out(df):
    return df[COLUMNS].sort_values("t", kind="stable").reset_index(drop=True)


def clean(a, rng=None):
    return _out(a.copy())


def dropout(a, rng, p):
    """F1: every alert is removed independently with probability p."""
    return _out(a[rng.random(len(a)) >= p])


def keep_sources(a, rng, sources):
    """F2: keep only the named detectors (detector loss = keep the other two)."""
    return _out(a[a.source.isin(list(sources))])


def delay(a, rng, d, sources=None):
    """F3: alert times + d seconds, for every detector (sources=None) or only the named ones."""
    b = a.copy()
    hit = np.ones(len(b), bool) if sources is None else b.source.isin(list(sources)).to_numpy()
    b.loc[hit, "t"] = b.t.to_numpy()[hit] + float(d)
    return _out(b)


def jitter(a, rng, sigma):
    """F4: t + N(0, sigma^2) per alert (may reorder alerts)."""
    b = a.copy()
    b["t"] = b.t.to_numpy(dtype=float) + rng.normal(0.0, float(sigma), len(b))
    return _out(b)


def type_corrupt(a, rng, q, vocab):
    """F5: with probability q an alert's type becomes a type drawn uniformly from `vocab` (the fold model's own
    training vocabulary, sorted). Time, detector and host role are kept."""
    b = a.copy()
    hit = rng.random(len(b)) < q
    vocab = np.asarray(vocab, dtype=object)
    b.loc[hit, "alert_type"] = vocab[rng.integers(len(vocab), size=int(hit.sum()))]
    return _out(b)


def spurious(a, rng, r, vocab, pool):
    """F6: add round(r * len(a)) alerts at uniform times over the frame's own span [min t, max t]. Types are
    uniform over `vocab`; (source, host_role) pairs are drawn uniformly from `pool`, the training scenarios' alerts."""
    n = int(round(r * len(a)))
    if n == 0 or len(a) == 0:
        return _out(a.copy())
    t0, t1 = float(a.t.min()), float(a.t.max())
    vocab = np.asarray(vocab, dtype=object)
    src, role = (np.asarray(x, dtype=object) for x in pool)
    j = rng.integers(len(src), size=n)
    extra = pd.DataFrame({"t": rng.uniform(t0, t1, n), "source": src[j],
                          "alert_type": vocab[rng.integers(len(vocab), size=n)], "host_role": role[j]})
    return _out(pd.concat([a[COLUMNS], extra], ignore_index=True))


STOCHASTIC = {"dropout", "jitter", "type_corrupt", "spurious"}


def apply(a, cond, rng, vocab=None, pool=None):
    """Apply one configs/phase3d.yaml condition. vocab/pool are needed only by type_corrupt/spurious."""
    k = cond["kind"]
    if k == "clean":
        return clean(a)
    if k == "dropout":
        return dropout(a, rng, cond["p"])
    if k == "keep_sources":
        return keep_sources(a, rng, cond["sources"])
    if k == "delay":
        return delay(a, rng, cond["d"], cond.get("sources"))
    if k == "jitter":
        return jitter(a, rng, cond["sigma"])
    if k == "type_corrupt":
        return type_corrupt(a, rng, cond["q"], vocab)
    if k == "spurious":
        return spurious(a, rng, cond["r"], vocab, pool)
    raise ValueError(f"unknown perturbation kind {k!r}")
