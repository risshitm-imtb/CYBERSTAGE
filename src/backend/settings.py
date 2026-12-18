"""Backend settings from configs/backend.yaml: strict YAML, unknown or missing keys refused, loopback-only bind,
exact loopback browser origins (design §11)."""
import os
import re
from dataclasses import dataclass

import yaml

from src.data.labels import ROOT
from src.predict.artifacts import MODEL_ID, load_yaml_strict

SETTINGS_PATH = os.path.join(ROOT, "configs", "backend.yaml")
LOOPBACK = ("127.0.0.1", "::1", "localhost")
KEYS = {"host", "port", "cors_origins", "model_id", "max_body_bytes", "evaluation_overlay", "sessions", "audit"}
SESSION_KEYS = {"max_sessions", "max_queued_jobs", "idle_ttl_s", "job_result_ttl_s", "tombstone_ttl_s",
                "max_tombstones", "max_taus_per_timeline", "max_activity_bins"}
AUDIT_KEYS = {"path", "max_bytes", "backups"}
_ORIGIN = re.compile(r"https?://(127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})")


class SettingsError(ValueError):
    pass


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    cors_origins: tuple
    model_id: str
    max_body_bytes: int
    audit_path: str               # absolute
    audit_max_bytes: int
    audit_backups: int
    max_sessions: int = 4
    max_queued_jobs: int = 8
    idle_ttl_s: int = 3600
    job_result_ttl_s: int = 3600
    tombstone_ttl_s: int = 86400
    max_tombstones: int = 1000
    max_taus_per_timeline: int = 500
    max_activity_bins: int = 2000
    evaluation_overlay: bool = False
    # R-1 history gate: None = the model's recency horizon (7,200 s for rf_recency_v1). Not read from backend.yaml, so a
    # deployment cannot lower it; only test code relaxes it (dataclasses.replace) for the 2-minute synthetic scenarios.
    min_history_s: float | None = None

    @property
    def allowed_hosts(self):
        """Exact Host header values accepted (DNS-rebinding defence): loopback names with the configured port."""
        return frozenset(f"{h}:{self.port}" for h in ("127.0.0.1", "localhost", "[::1]"))


def _int(v, what, lo, hi):
    if type(v) is not int or not lo <= v <= hi:
        raise SettingsError(f"{what} must be an integer in [{lo}, {hi}], got {v!r}")
    return v


def _keys(d, keys, what):
    if not isinstance(d, dict):
        raise SettingsError(f"{what} must be a mapping")
    if set(d) - keys:
        raise SettingsError(f"{what}: unknown keys {sorted(set(d) - keys)}")
    if keys - set(d):
        raise SettingsError(f"{what}: missing keys {sorted(keys - set(d))}")


def load_settings(path=SETTINGS_PATH):
    try:
        with open(path, "rb") as fh:
            cfg = load_yaml_strict(fh.read(1 << 16))
    except (OSError, yaml.YAMLError, ValueError) as e:
        raise SettingsError(f"{path}: {str(e)[:200]}") from None
    _keys(cfg, KEYS, "backend settings")
    if cfg["host"] not in LOOPBACK:
        raise SettingsError(f"host must be a loopback address {LOOPBACK} (version 1 is localhost-only), "
                            f"got {cfg['host']!r}")
    port = _int(cfg["port"], "port", 1024, 65535)
    o = cfg["cors_origins"]
    if not isinstance(o, list) or len(set(map(str, o))) != len(o):
        raise SettingsError("cors_origins must be a list of distinct origins")
    for x in o:
        m = _ORIGIN.fullmatch(x) if isinstance(x, str) else None
        if not m or not 1 <= int(m.group(2)) <= 65535:
            raise SettingsError(f"cors_origins: {x!r} is not an exact loopback origin like http://127.0.0.1:5173")
    if not (isinstance(cfg["model_id"], str) and MODEL_ID.fullmatch(cfg["model_id"])):
        raise SettingsError(f"model_id: invalid {cfg['model_id']!r}")
    if type(cfg["evaluation_overlay"]) is not bool:
        raise SettingsError(f"evaluation_overlay must be true or false, got {cfg['evaluation_overlay']!r}")
    se = cfg["sessions"]
    _keys(se, SESSION_KEYS, "sessions")
    a = cfg["audit"]
    _keys(a, AUDIT_KEYS, "audit")
    p = a["path"]
    full = os.path.normpath(os.path.join(ROOT, p)) if isinstance(p, str) and p and not os.path.isabs(p) else None
    if full is None or os.path.commonpath([ROOT, full]) != ROOT or "\x00" in p:
        raise SettingsError(f"audit.path must be a relative path inside the repository, got {p!r}")
    return Settings(cfg["host"], port, tuple(o), cfg["model_id"],
                    _int(cfg["max_body_bytes"], "max_body_bytes", 1, 1 << 20), full,
                    _int(a["max_bytes"], "audit.max_bytes", 1 << 16, 1 << 30), _int(a["backups"], "audit.backups", 0, 100),
                    _int(se["max_sessions"], "sessions.max_sessions", 1, 64),
                    _int(se["max_queued_jobs"], "sessions.max_queued_jobs", 1, 256),
                    _int(se["idle_ttl_s"], "sessions.idle_ttl_s", 60, 7 * 86400),
                    _int(se["job_result_ttl_s"], "sessions.job_result_ttl_s", 60, 7 * 86400),
                    _int(se["tombstone_ttl_s"], "sessions.tombstone_ttl_s", 60, 30 * 86400),
                    _int(se["max_tombstones"], "sessions.max_tombstones", 1, 100_000),
                    _int(se["max_taus_per_timeline"], "sessions.max_taus_per_timeline", 1, 500),
                    _int(se["max_activity_bins"], "sessions.max_activity_bins", 1, 2000),
                    cfg["evaluation_overlay"])
