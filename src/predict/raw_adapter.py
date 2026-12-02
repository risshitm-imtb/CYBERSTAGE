"""Stage 4.5: raw AIT-ADS alert files -> Predictor input (reports/stage4_5_raw_adapter_design.md).

Not a second parser: every alert row comes from src/preprocessing/alert_records.iter_alert_rows (the hash-checked
training-time parser) with the dedup settings of configs/pipeline.yaml. This module only
  1. cuts each raw file at tau BEFORE mirror pairing (lines with alert time >= tau never reach the parser, so
     nothing after tau can change the output; on AIT-ADS this equals whole-file pairing, see the design report),
  2. validates each line before the parser sees it (strict: raise with file:line; or skip and report),
  3. projects rows to the predictor columns (t, source, alert_type, host_role), stably sorted by t.
Host IPs are used only for the role lookup inside the parser and never leave this module. labels.csv is never read.

Wazuh files are read twice (pass 1: Suricata eve keys); the second read must see the same bytes. Lines are streamed,
each at most MAX_LINE_BYTES.
"""
import hashlib
import json
import math
import os
import re
from collections import Counter
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Callable, Mapping

import pandas as pd
import yaml

from src.data.labels import load_config
from src.predict.predictor import (RESERVED_PREFIXES, RESERVED_TYPES, InputError, _in_range, normalise_alerts,
                                   parse_time)
from src.preprocessing.alert_records import _fast_us, _is_suricata, _iso_us, aminer_row, iter_alert_rows, wazuh_row
from src.preprocessing.host_roles import load_ip_roles

PREDICTOR_COLUMNS = ("t", "source", "alert_type", "host_role")
MAX_LINE_BYTES = 1 << 20          # longest AIT-ADS line is 3,974 bytes
MAX_REPORTED = 100                # rejected records listed in the report (all are counted)
UTC_SUFFIXES = ("+0000", "+00:00", "Z")   # _iso_us reads only the first 26 characters, so the offset must be UTC
WAZUH_TIME = "%Y-%m-%dT%H:%M:%S.%fZ"      # as in alert_records.wazuh_row (whose t is asserted equal below)
CFG = load_config()
DEDUP = CFG["dedup"]              # pipeline.yaml is hash-pinned in the model manifest
_SCENARIO = re.compile(r"[A-Za-z0-9_-]{1,64}")
_ERRORS = (KeyError, TypeError, ValueError, IndexError, AttributeError, OverflowError, RecursionError)


class _Bad(Exception):
    pass


@dataclass(frozen=True)
class RejectedRecord:
    file: str
    line_no: int
    reason: str


@dataclass
class AdapterReport:
    tau: float | None
    stats: dict = field(default_factory=dict)                       # iter_alert_rows statistics (prefix only)
    excluded_at_or_after_tau: dict = field(default_factory=dict)    # per file
    out_of_order_lines: dict = field(default_factory=dict)          # per file: valid lines earlier than a previous one
    rejected_total: int = 0
    rejected: list = field(default_factory=list)                    # first MAX_REPORTED RejectedRecord

    def to_dict(self):
        return asdict(self)


@dataclass
class AdapterResult:
    alerts: pd.DataFrame          # exactly PREDICTOR_COLUMNS, stably sorted by t
    report: AdapterReport


@contextmanager
def _open_lines(path):
    with open(path, "rb") as fh:
        yield _bounded(fh)


def _bounded(fh):
    """Byte lines; a line over MAX_LINE_BYTES is yielded truncated to MAX_LINE_BYTES + 1 (then rejected)."""
    while line := fh.readline(MAX_LINE_BYTES + 1):
        if len(line) > MAX_LINE_BYTES and not line.endswith(b"\n"):
            while (rest := fh.readline(MAX_LINE_BYTES)) and not rest.endswith(b"\n"):
                pass
        yield line


@contextmanager
def _no_lines():
    yield iter(())


@dataclass(frozen=True)
class RawSource:
    """One scenario's raw files: paths, or zero-argument callables returning a context-managed iterable of byte
    lines. aminer=None means no AMiner input."""
    wazuh: object
    aminer: object = None

    @classmethod
    def for_scenario(cls, scenario, cfg=None):
        raw = (cfg or CFG)["paths"]["raw_dir"]
        _check_scenario(scenario)
        return cls(os.path.join(raw, f"{scenario}_wazuh.json"), os.path.join(raw, f"{scenario}_aminer.json"))

    def _resolve(self, which):
        s = getattr(self, which)
        if s is None:
            return which, _no_lines
        if callable(s):
            return which, s
        if not isinstance(s, (str, os.PathLike)):
            raise InputError(f"RawSource.{which} must be a path or a callable, got {type(s).__name__}")
        return os.path.basename(os.fspath(s)), lambda: _open_lines(s)


def _check_scenario(scenario):
    if not isinstance(scenario, str) or not _SCENARIO.fullmatch(scenario):
        raise InputError(f"scenario must match {_SCENARIO.pattern}, got {scenario!r}")


def load_roles(scenario, server_configs_dir=None):
    """{ip: role} from the official server_configs/<scenario>.yaml (host_roles.load_ip_roles)."""
    _check_scenario(scenario)
    d = server_configs_dir or CFG["paths"]["server_configs_dir"]
    try:
        return load_ip_roles(d, scenario)
    except OSError as e:
        raise InputError(f"server config for {scenario!r} missing or unreadable: {e.strerror}") from None
    except (ValueError, yaml.YAMLError, AttributeError, TypeError) as e:
        raise InputError(f"server config for {scenario!r} invalid: {e}") from None


# --- per-line checks: every field the shared parser touches, named in the reason --------------------------------

def _get(j, path):
    d = j
    for k in path.split("."):
        if not isinstance(d, dict) or k not in d:
            raise _Bad(f"{path}: missing")
        d = d[k]
    return d


def _str(j, path):
    v = _get(j, path)
    if not isinstance(v, str):
        raise _Bad(f"{path} must be a string, got {type(v).__name__}")
    return v


def _call(label, fn, v):
    try:
        return fn(v)
    except _ERRORS:
        raise _Bad(f"{label}: invalid value {_short(v)}") from None


def _short(v):
    s = repr(v)
    return s if len(s) <= 80 else s[:77] + "..."


def _time(label, x):
    try:
        return _in_range(x, label, x)
    except InputError as e:
        raise _Bad(str(e)) from None


def _check_type(a):
    if a != a.strip():
        raise _Bad(f"alert_type {_short(a)} has leading or trailing whitespace")
    if a in RESERVED_TYPES or a.startswith(RESERVED_PREFIXES):
        raise _Bad(f"alert_type {_short(a)} is reserved for internal feature names")


def _wazuh_time(j):
    ts = _get(j, "@timestamp")
    d = _call("@timestamp (expected UTC 'YYYY-mm-ddTHH:MM:SS.ffffffZ')",
              lambda s: datetime.strptime(s, WAZUH_TIME), ts)
    return _time("@timestamp", d.replace(tzinfo=timezone.utc).timestamp())


def _wazuh_check(j, n, t):
    if not isinstance(_get(j, "rule"), dict):
        raise _Bad("rule must be an object")
    _str(j, "rule.description")
    _str(j, "agent.ip")
    _call("rule.level", int, j["rule"].get("level", -1))
    if _is_suricata(j):
        _get(j, "data.alert.signature_id")
        ts = _str(j, "data.timestamp")
        _call("data.timestamp", _iso_us, ts)
        if ts[26:] not in UTC_SUFFIXES:
            raise _Bad(f"data.timestamp {_short(ts)} offset is not UTC (+0000, +00:00 or Z)")
    else:
        _get(j, "rule.id")
        if j.get("location") == DEDUP["mirror_location"]:
            _call("predecoder.timestamp", _fast_us, _get(j, "predecoder.timestamp"))
            if not isinstance(j.get("full_log", ""), str):
                raise _Bad("full_log must be a string")
    row = wazuh_row(j, n)
    if row["t"] != t:
        raise _Bad("alert time differs from alert_records.wazuh_row")
    _check_type(row["alert_type"])


def _aminer_time(j):
    dts = _get(j, "LogData.DetectionTimestamp")
    if not isinstance(dts, list) or not dts:
        raise _Bad("LogData.DetectionTimestamp must be a non-empty list")
    x = dts[-1]
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        raise _Bad(f"LogData.DetectionTimestamp[-1] must be a number of epoch seconds, got {type(x).__name__}")
    return _time("LogData.DetectionTimestamp[-1]", float(x))


def _aminer_check(j, n, t):
    _str(j, "AnalysisComponent.AnalysisComponentType")
    _str(j, "AnalysisComponent.AnalysisComponentName")
    _str(j, "AMiner.ID")
    row = aminer_row(j, n)
    if row["t"] != t:
        raise _Bad("alert time differs from alert_records.aminer_row")
    _check_type(row["alert_type"])


class _Cut:
    """Opener wrapper for iter_alert_rows: yields only valid lines with t < tau. The first open validates and records
    which lines pass; a second open (Wazuh pass 2) replays that decision and checks the bytes did not change."""

    def __init__(self, label, opener, time_of, check, tau, on_error, report):
        self.label, self.opener, self.time_of, self.check = label, opener, time_of, check
        self.tau, self.on_error, self.report = tau, on_error, report
        self.keep, self.digest = None, None
        report.excluded_at_or_after_tau[label] = 0
        report.out_of_order_lines[label] = 0

    @contextmanager
    def __call__(self):
        with self.opener() as fh:
            yield self._first(fh) if self.keep is None else self._again(fh)

    def _reject(self, n, reason):
        r = self.report
        if self.on_error == "raise":
            raise InputError(f"{self.label}:{n}: {reason}")
        r.rejected_total += 1
        if len(r.rejected) < MAX_REPORTED:
            r.rejected.append(RejectedRecord(self.label, n, reason))

    def _classify(self, line, n):
        if len(line) > MAX_LINE_BYTES:
            raise _Bad(f"line longer than {MAX_LINE_BYTES} bytes")
        try:
            j = json.loads(line)
        except (ValueError, RecursionError):
            raise _Bad("invalid JSON") from None
        if not isinstance(j, dict):
            raise _Bad("record is not a JSON object")
        t = self.time_of(j)
        if self.tau is not None and not t < self.tau:
            return t, False                     # future: counted, body never inspected
        try:
            self.check(j, n, t)
        except _ERRORS as e:                    # anything the explicit checks missed
            raise _Bad(f"unparseable record ({type(e).__name__})") from None
        return t, True

    def _first(self, fh):
        keep, h, last, rep = bytearray(), hashlib.blake2b(), -math.inf, self.report
        for n, line in enumerate(fh, 1):
            h.update(line)
            try:
                t, ok = self._classify(line, n)
            except _Bad as e:
                keep.append(0)
                self._reject(n, str(e))
                continue
            rep.out_of_order_lines[self.label] += t < last
            last = max(last, t)
            keep.append(ok)
            if ok:
                yield line
            else:
                rep.excluded_at_or_after_tau[self.label] += 1
        self.keep, self.digest = keep, h.digest()

    def _again(self, fh):
        h, n = hashlib.blake2b(), 0
        for n, line in enumerate(fh, 1):
            if n > len(self.keep):
                break
            h.update(line)
            if self.keep[n - 1]:
                yield line
        if n != len(self.keep) or h.digest() != self.digest:
            raise InputError(f"{self.label}: source changed between passes (it must be a stable, re-readable file)")


def read_raw_alerts(source, roles, tau=None, *, on_error="raise"):
    """Raw Wazuh (+ Suricata) and AMiner lines -> AdapterResult(alerts for Predictor.predict, report).

    roles: {ip: role} (load_roles); unknown IPs become 'unmapped'. tau: only alerts with t < tau are read (None: all).
    on_error: 'raise' (InputError naming file:line) or 'skip' (left out and listed in the report).
    """
    if on_error not in ("raise", "skip"):
        raise InputError(f"on_error must be 'raise' or 'skip', got {on_error!r}")
    if not isinstance(roles, Mapping) or not all(isinstance(k, str) and isinstance(v, str) for k, v in roles.items()):
        raise InputError("roles must be a mapping of IP strings to role strings (see load_roles)")
    if not isinstance(source, RawSource):
        raise InputError(f"source must be a RawSource, got {type(source).__name__}")
    tau = None if tau is None else parse_time(tau, "tau")
    report = AdapterReport(tau)
    wz = _Cut(*source._resolve("wazuh"), _wazuh_time, _wazuh_check, tau, on_error, report)
    am = _Cut(*source._resolve("aminer"), _aminer_time, _aminer_check, tau, on_error, report)
    st, cols = Counter(), {c: [] for c in PREDICTOR_COLUMNS}
    for row in iter_alert_rows(wz, am, dict(roles), DEDUP, st):
        for c in PREDICTOR_COLUMNS:
            cols[c].append(row[c])
    report.stats = dict(st)
    df = pd.DataFrame({"t": pd.Series(cols["t"], dtype=float),
                       **{c: pd.Series(cols[c], dtype=object) for c in PREDICTOR_COLUMNS[1:]}})
    return AdapterResult(normalise_alerts(df), report)        # stable sort by t + the predictor's own contract check


def predict_raw(predictor, source, roles, tau=None, *, on_error="raise"):
    """read_raw_alerts(source, roles, tau) -> predictor.predict(alerts, tau): the same tau on both sides."""
    res = read_raw_alerts(source, roles, tau, on_error=on_error)
    return predictor.predict(res.alerts, tau=tau), res.report
