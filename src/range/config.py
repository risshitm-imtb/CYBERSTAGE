"""configs/range_ingest.yaml: strict loading and the start-up safety checks of the ingest listener."""
import dataclasses
import ipaddress
import os

import yaml

from src.data.labels import ROOT

CONFIG_PATH = os.path.join(ROOT, "configs", "range_ingest.yaml")
TOP = {"enabled", "ingest", "spool", "feed"}
INGEST = {"bind_host", "port", "allowed_sources", "key_file", "max_body_bytes", "max_events_per_batch",
          "max_events_per_minute", "max_requests_per_second", "max_clock_skew_s"}
SPOOL = {"dir", "max_bytes"}
FEED = {"stale_after_s", "max_page"}


class RangeConfigError(ValueError):
    pass


@dataclasses.dataclass(frozen=True)
class RangeConfig:
    enabled: bool = False
    bind_host: str | None = None
    port: int = 8765
    allowed_sources: tuple = ()
    key_file: str = os.path.join(ROOT, "range", "secrets", "ingest.key")
    max_body_bytes: int = 262144
    max_events_per_batch: int = 200
    max_events_per_minute: int = 1200
    max_requests_per_second: int = 10
    max_clock_skew_s: int = 300
    spool_dir: str = os.path.join(ROOT, "range", "spool")
    spool_max_bytes: int = 52428800
    stale_after_s: int = 60
    max_page: int = 500


def _keys(d, allowed, where):
    if not isinstance(d, dict):
        raise RangeConfigError(f"{where}: a mapping")
    extra = set(d) - allowed
    if extra:
        raise RangeConfigError(f"{where}: unknown key(s) {sorted(extra)}")


def _pos(v, where, hi):
    if isinstance(v, bool) or not isinstance(v, int) or not 0 < v <= hi:
        raise RangeConfigError(f"{where}: an integer from 1 to {hi}")
    return v


def _path(p):
    return p if os.path.isabs(p) else os.path.join(ROOT, p)


def load_range_config(path=CONFIG_PATH):
    """A missing file means disabled. Malformed files raise RangeConfigError."""
    if not os.path.exists(path):
        return RangeConfig()
    try:
        with open(path) as fh:
            raw = yaml.safe_load(fh) or {}
    except (OSError, yaml.YAMLError) as e:
        raise RangeConfigError(f"{path}: {e}") from None
    _keys(raw, TOP, "range_ingest")
    ing, sp, fd = raw.get("ingest") or {}, raw.get("spool") or {}, raw.get("feed") or {}
    _keys(ing, INGEST, "ingest"), _keys(sp, SPOOL, "spool"), _keys(fd, FEED, "feed")
    d = RangeConfig()
    enabled = raw.get("enabled", False)
    if not isinstance(enabled, bool):
        raise RangeConfigError("enabled: true or false")
    host = ing.get("bind_host")
    if host is not None and not isinstance(host, str):
        raise RangeConfigError("ingest.bind_host: an IP address string")
    srcs = ing.get("allowed_sources") or []
    if not isinstance(srcs, list) or not all(isinstance(s, str) for s in srcs):
        raise RangeConfigError("ingest.allowed_sources: a list of IP addresses or CIDR ranges")
    return RangeConfig(
        enabled=enabled, bind_host=host, port=_pos(ing.get("port", d.port), "ingest.port", 65535),
        allowed_sources=tuple(srcs), key_file=_path(ing.get("key_file", "range/secrets/ingest.key")),
        max_body_bytes=_pos(ing.get("max_body_bytes", d.max_body_bytes), "ingest.max_body_bytes", 4 * 1024 * 1024),
        max_events_per_batch=_pos(ing.get("max_events_per_batch", d.max_events_per_batch), "ingest.max_events_per_batch", 1000),
        max_events_per_minute=_pos(ing.get("max_events_per_minute", d.max_events_per_minute), "ingest.max_events_per_minute", 60000),
        max_requests_per_second=_pos(ing.get("max_requests_per_second", d.max_requests_per_second), "ingest.max_requests_per_second", 100),
        max_clock_skew_s=_pos(ing.get("max_clock_skew_s", d.max_clock_skew_s), "ingest.max_clock_skew_s", 3600),
        spool_dir=_path(sp.get("dir", "range/spool")),
        spool_max_bytes=_pos(sp.get("max_bytes", d.spool_max_bytes), "spool.max_bytes", 1024 ** 3),
        stale_after_s=_pos(fd.get("stale_after_s", d.stale_after_s), "feed.stale_after_s", 86400),
        max_page=_pos(fd.get("max_page", d.max_page), "feed.max_page", 2000))


def source_networks(cfg):
    """The allow-list as networks; refuses 'anyone' and anything that is not an address or a CIDR."""
    nets = []
    for s in cfg.allowed_sources:
        try:
            n = ipaddress.ip_network(s, strict=False)
        except ValueError:
            raise RangeConfigError(f"ingest.allowed_sources: {s!r} is not an IP address or CIDR range") from None
        if n.prefixlen < (24 if n.version == 4 else 64):
            raise RangeConfigError(f"ingest.allowed_sources: {s} is too wide (at most a /24, or /64 for IPv6)")
        nets.append(n)
    return nets


def check_listener(cfg):
    """Every condition the ingest listener needs before it may open a socket. Returns (host, networks)."""
    if not cfg.enabled:
        raise RangeConfigError("range telemetry is disabled (enabled: false in configs/range_ingest.yaml)")
    if not cfg.bind_host:
        raise RangeConfigError("ingest.bind_host is not set: give this Mac's own address on the link to the Windows laptop")
    try:
        host = ipaddress.ip_address(cfg.bind_host)
    except ValueError:
        raise RangeConfigError("ingest.bind_host must be an IP address, not a name") from None
    if host.is_unspecified or host.is_multicast:
        raise RangeConfigError("ingest.bind_host may not be 0.0.0.0, :: or multicast: bind one interface only")
    if not (host.is_private or host.is_loopback or host.is_link_local):
        raise RangeConfigError(f"ingest.bind_host {host} is a public address: the listener is for the lab link only")
    nets = source_networks(cfg)
    if not nets:
        raise RangeConfigError("ingest.allowed_sources is empty: list the Windows laptop's address")
    for n in nets:
        if not (n.is_private or n.is_loopback or n.is_link_local):
            raise RangeConfigError(f"ingest.allowed_sources: {n} is not a private, link-local or loopback range")
    return str(host), nets
