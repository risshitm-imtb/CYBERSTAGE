"""Phase 3B tests: periodic-stream detection, fold-local selection, ablation filter, recency features."""
import numpy as np
import pandas as pd
import pytest

from src.experiments import phase3b as e
from src.features.window_features import features_at

PCFG = e.load_bcfg()["ablation"]["periodic"]


def _detect(streams_by_sc, tmp_path, monkeypatch):
    d = tmp_path / "alerts"
    d.mkdir()
    for sc, df in streams_by_sc.items():
        df.to_parquet(d / f"{sc}.parquet")
    cfg = {"scenarios": list(streams_by_sc), "paths": {"alerts_dir": str(d)}}
    return e.periodic_streams(cfg, PCFG)


def _stream(times, typ, role, ip="10.0.0.1"):
    return pd.DataFrame({"t": np.asarray(times, float), "alert_type": typ, "alert_desc": typ, "host_ip": ip,
                         "host_role": role})


def test_hourly_job_flagged_random_and_diurnal_not(tmp_path, monkeypatch):
    rng = np.random.default_rng(0)
    hourly = _stream(np.arange(0, 3 * 86400, 3600) + rng.normal(0, 5, 72), "W:52507", "mail")
    random_ = _stream(np.sort(rng.uniform(0, 3 * 86400, 200)), "W:9701", "mail", "10.0.0.2")
    # working-hours traffic: many alerts 08:00-17:00 each day, irregular within the day
    day = np.concatenate([d * 86400 + np.sort(rng.uniform(8 * 3600, 17 * 3600, 60)) for d in range(3)])
    diurnal = _stream(day, "S:2230010", "vpn", "10.0.0.3")
    got = _detect({"x": pd.concat([hourly, random_, diurnal])}, tmp_path, monkeypatch)
    assert set(zip(got.alert_type, got.host_role)) == {("W:52507", "mail")}


def test_periodic_selection_uses_training_scenarios_only():
    streams = pd.DataFrame({"scenario": ["a", "b", "c"], "alert_type": ["T", "T", "U"], "host_role": "r"})
    assert e.periodic_for_fold(streams, ["a", "b"], 2) == frozenset({("T", "r")})
    assert e.periodic_for_fold(streams, ["a", "c"], 2) == frozenset()       # T periodic in only 1 training scenario


def test_drop_filter_removes_exactly_the_listed_alerts():
    a = pd.DataFrame({"t": [1.0, 2, 3, 4], "alert_type": ["W:52507", "A:x", "A:x", "W:1"],
                      "host_role": ["mail", "dns", "web", "mail"]})
    out = e.drop_filter(["W:52507"], frozenset({("A:x", "dns")}))("s", a)
    assert out.t.tolist() == [3.0, 4.0]


def test_recency_features_are_causal_and_capped():
    a = pd.DataFrame({"t": [100.0, 500.0, 9000.0], "source": "wazuh", "alert_type": ["W:1", "W:1", "W:1"],
                      "host_role": "mail"})
    f = features_at(a, [600.0, 9000.0], 10, [10], 3600, recency_cap_s=7200)
    rec = f[f.feature == "c:rec|W:1"].set_index("row").value
    assert rec[0] == pytest.approx(7200 - 100)        # last W:1 before 600 is at 500
    assert 1 not in rec.index                          # at 9000 (alert at 9000 not yet seen): 8500 s > cap -> 0
    off = features_at(a, [600.0], 10, [10], 3600)
    assert not off.feature.str.startswith("c:rec|").any()   # off by default: Phase 3 features unchanged
