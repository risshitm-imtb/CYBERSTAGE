import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src", "data"))
import audit_ait_ads as a  # noqa: E402


def test_extractors_match_official_examples():
    # Example strings taken from comments in ait-aecid/alert-data-set analyze.py / log formats.
    assert a._syslog("Jan 21 01:03:08 host prog: x").timestamp() == 1642726988
    assert a._audit("type=USER_ACCT msg=audit(1642204801.159:657): pid=1").timestamp() == 1642204801
    assert a._access('1.2.3.4 - - [18/Jan/2022:12:18:30 +0000] "GET / HTTP/1.1" 404').timestamp() == 1642508310
    assert a._fast("01/21/2022-00:17:54.308214  [**] x").timestamp() == 1642724274.308214


def test_wazuh_time_branches():
    assert a.wazuh_time({"data": {"timestamp": "2022-01-21T00:17:54.308261+0000"}})[1] == "data.timestamp"
    assert a.wazuh_time({"predecoder": {"timestamp": "Jan 21 01:03:08"}}) == (1642726988.0, "predecoder.syslog")


def test_intervals_are_half_open():
    iv = [("dirb", 10.0, 20.0), ("wpscan", 20.0, 30.0)]
    assert a.phases_at(iv, 10.0) == ["dirb"]
    assert a.phases_at(iv, 20.0) == ["wpscan"]   # boundary belongs to the later step, as in attacktimes.get_phase
    assert a.phases_at(iv, 30.0) == []
