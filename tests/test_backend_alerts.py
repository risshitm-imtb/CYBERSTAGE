"""Expo: GET /sessions/{sid}/alerts -- strict query parsing and a causal top-types summary (nothing at or after tau)."""
import pandas as pd
import pytest

from src.backend import service
from src.backend.schemas import RequestError, alerts_request


def test_query_is_exactly_tau_and_window():
    assert alerts_request([("tau", "1642508231.75"), ("window_s", "900")]) == (1642508231.75, 900)
    assert alerts_request([("window_s", "10"), ("tau", "5")]) == (5.0, 10)
    for bad in ([], [("tau", "1")], [("tau", "1"), ("window_s", "9")], [("tau", "1"), ("window_s", "86401")],
                [("tau", "-1"), ("window_s", "60")], [("tau", "nan"), ("window_s", "60")], [("tau", "1e9"), ("window_s", "60")],
                [("tau", "1"), ("window_s", "60"), ("x", "1")], [("tau", "1"), ("tau", "2"), ("window_s", "60")]):
        with pytest.raises(RequestError):
            alerts_request(bad)


def test_counts_only_alerts_in_the_window_before_tau():
    f = pd.DataFrame({"t": [1.0, 50.0, 60.0, 95.0, 99.9, 100.0, 150.0],
                      "source": ["wazuh", "wazuh", "suricata", "wazuh", "wazuh", "wazuh", "aminer"],
                      "alert_type": ["W:1", "W:1", "S:9", "W:2", "W:1", "W:1", "A:x"],
                      "host_role": ["web", "web", "web", "mail", "web", "web", "web"]})
    out = service.alert_types(f, 100.0, 60, "sid")
    assert out["total"] == 4                                                  # 50, 60, 95, 99.9: not 1 (old) nor 100, 150
    assert out["types"] == [{"alert_type": "W:1", "source": "wazuh", "count": 2}, {"alert_type": "S:9", "source": "suricata", "count": 1},
                            {"alert_type": "W:2", "source": "wazuh", "count": 1}]
    assert out["host_roles"] == [{"host_role": "web", "count": 3}, {"host_role": "mail", "count": 1}]
    assert service.alert_types(f, 0.5, 10, "sid")["types"] == []
