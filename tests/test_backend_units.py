"""Stage 4.6.2 units: backend settings (loopback-only bind, exact origin allowlist, strict config)."""
import pytest
import yaml

from src.backend import settings as st

BASE = {"host": "127.0.0.1", "port": 8000, "cors_origins": [], "model_id": "rf_recency_v1",
        "max_body_bytes": 65536, "audit": {"path": "logs/backend_audit.jsonl", "max_bytes": 52428800, "backups": 5}}


def load(tmp_path, cfg=None, text=None):
    p = tmp_path / "backend.yaml"
    p.write_text(text if text is not None else yaml.safe_dump(cfg))
    return st.load_settings(str(p))


def with_(**kw):
    c = {k: (dict(v) if isinstance(v, dict) else v) for k, v in BASE.items()}
    for k, v in kw.items():
        if k.startswith("audit_"):
            c["audit"][k[6:]] = v
        else:
            c[k] = v
    return c


def test_committed_config_is_loopback_only_with_no_origins():
    s = st.load_settings()
    assert (s.host, s.port, s.cors_origins, s.model_id) == ("127.0.0.1", 8000, (), "rf_recency_v1")
    assert s.allowed_hosts == frozenset({"127.0.0.1:8000", "localhost:8000", "[::1]:8000"})
    assert s.audit_path.endswith("logs/backend_audit.jsonl")


@pytest.mark.parametrize("host", ["::1", "localhost"])
def test_other_loopback_hosts_are_accepted(tmp_path, host):
    assert load(tmp_path, with_(host=host)).host == host


def test_allowed_origins_are_kept_exactly(tmp_path):
    o = ["http://127.0.0.1:5173", "http://localhost:5173", "https://[::1]:8443"]
    assert load(tmp_path, with_(cors_origins=o)).cors_origins == tuple(o)


BAD = [
    ("host 0.0.0.0", with_(host="0.0.0.0"), "host"),
    ("host LAN", with_(host="192.168.1.5"), "host"),
    ("host name", with_(host="example.com"), "host"),
    ("port privileged", with_(port=80), "port"),
    ("port too big", with_(port=70000), "port"),
    ("port string", with_(port="8000"), "port"),
    ("port bool", with_(port=True), "port"),
    ("origin wildcard", with_(cors_origins=["*"]), "cors_origins"),
    ("origin null", with_(cors_origins=["null"]), "cors_origins"),
    ("origin remote", with_(cors_origins=["http://evil.example:5173"]), "cors_origins"),
    ("origin rebinding-style", with_(cors_origins=["http://127.0.0.1.evil.example:5173"]), "cors_origins"),
    ("origin without port", with_(cors_origins=["http://127.0.0.1"]), "cors_origins"),
    ("origin with path", with_(cors_origins=["http://127.0.0.1:5173/"]), "cors_origins"),
    ("origin scheme", with_(cors_origins=["ftp://127.0.0.1:21"]), "cors_origins"),
    ("origin duplicate", with_(cors_origins=["http://localhost:1", "http://localhost:1"]), "cors_origins"),
    ("origins not a list", with_(cors_origins="http://localhost:1"), "cors_origins"),
    ("model id", with_(model_id="../x"), "model_id"),
    ("body limit zero", with_(max_body_bytes=0), "max_body_bytes"),
    ("body limit huge", with_(max_body_bytes=1 << 30), "max_body_bytes"),
    ("audit absolute", with_(audit_path="/tmp/audit.jsonl"), "audit.path"),
    ("audit escapes", with_(audit_path="../audit.jsonl"), "audit.path"),
    ("audit backups", with_(audit_backups=-1), "audit.backups"),
    ("unknown key", dict(BASE, allow_remote=True), "unknown"),
    ("missing key", {k: v for k, v in BASE.items() if k != "port"}, "missing"),
    ("unknown audit key", with_(audit_extra=1), "audit"),
]


@pytest.mark.parametrize("name,cfg,why", BAD, ids=[b[0] for b in BAD])
def test_invalid_settings_are_refused(tmp_path, name, cfg, why):
    with pytest.raises(st.SettingsError, match=why):
        load(tmp_path, cfg)


@pytest.mark.parametrize("text", ["host: 127.0.0.1\nhost: 0.0.0.0\n", "[1, 2]\n", "host: [\n"])
def test_malformed_yaml_is_refused(tmp_path, text):
    with pytest.raises(st.SettingsError):
        load(tmp_path, text=text)
