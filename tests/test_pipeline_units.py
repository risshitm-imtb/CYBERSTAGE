"""Unit tests on synthetic data for bins, segments, targets, roles and folds."""
import numpy as np
import pandas as pd

from src.data.labels import UNKNOWN
from src.preprocessing.host_roles import role_of
from src.sequence.bins import build_bins, label_bins
from src.sequence.samples import build_segments, causal_features, segment_targets, window_bins

STAGE = {"a": "S1", "b": "S1", "c": "S2", "d": "S3"}


def lab(rows):
    df = pd.DataFrame(rows, columns=["attack", "start", "end"])
    df["case"] = "A"
    df["stage"] = df.attack.map(STAGE)
    return df


def test_label_bins_majority_and_unknown():
    iv = lab([("a", 10, 14), ("b", 14, 30)])
    out = label_bins(4, 0.0, 10.0, iv, 0.5)
    assert out.label_action.tolist() == [UNKNOWN, "b", "b", UNKNOWN]   # bin 1: a=4s, b=6s -> b
    assert out.is_boundary.tolist() == [False, True, False, False]
    assert out.label_case.tolist() == ["U", "A", "A", "U"]


def test_short_interval_below_fraction_is_unknown():
    out = label_bins(2, 0.0, 10.0, lab([("a", 3, 5)]), 0.5)
    assert out.label_action.tolist() == [UNKNOWN, UNKNOWN]
    assert out.is_boundary.tolist() == [True, False]


def test_segments_split_on_long_gap_and_targets_censored():
    iv = lab([("a", 0, 10), ("b", 10, 20), ("c", 1000, 1010), ("d", 1010, 1020)])
    segs = build_segments(iv, max_gap_s=300)
    assert [list(s.attack) for s in segs] == [["a", "b"], ["c", "d"]]
    t = segment_targets(segs, "END", include_cross_gap=False)
    assert t[(0, "a")] == ("b", None, False)    # next different stage lies beyond the gap -> stage censored
    assert t[(0, "b")] == (None, None, True)   # censored: no artificial transition across the gap
    assert t[(1, "c")] == ("d", "S3", False)
    assert t[(1, "d")] == ("END", "END", False)
    t2 = segment_targets(segs, "END", include_cross_gap=True)
    assert t2[(0, "b")] == ("c", "S2", True)


def test_within_segment_next_stage():
    segs = build_segments(lab([("a", 0, 10), ("b", 10, 20), ("c", 20, 30)]), 300)
    t = segment_targets(segs, "END", False)
    assert t[(0, "a")] == ("b", "S2", False)    # next *different* stage
    assert t[(0, "c")] == ("END", "END", False)


def test_ext_mail_role_hides_person_name():
    assert role_of("davey_mail", {"groups": ["ext_mail", "internet"]}) == "ext_mail"
    assert role_of("inet-firewall", {"groups": ["firewall"]}) == "inet_firewall"


def test_window_bins_always_include_current_bin():
    assert window_bins(60, [10, 60, 300, 900]) == [1, 5, 15]
    assert window_bins(1, [10, 60]) == [1, 10, 60]


def _toy(n_alerts=200, seed=0):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"t": np.sort(rng.uniform(1000, 1500, n_alerts)),
                         "source": rng.choice(["wazuh", "suricata", "aminer"], n_alerts),
                         "alert_type": rng.choice(["W:1", "W:2", "S:9", "A:x"], n_alerts),
                         "host_role": rng.choice(["mail", "webserver"], n_alerts)})


def test_causal_features_count_windows():
    alerts = _toy()
    bins, tokens, _ = build_bins(alerts, lab([("a", 1100, 1200)]), "toy", 10, 1, 0.5)
    f = causal_features(bins, tokens, [30], 10, [10, 60], 3600)
    w60 = f[(f.sample_bin == 30) & (f.feature == "c:w60|src:wazuh")].value.item()
    assert w60 == bins.n_wazuh.iloc[25:31].sum()
