"""Phase 4 prediction engine: partial alert sequence + cut time tau -> next-action / next-stage prediction (JSON).

    p = Predictor.load()                       # final model (trained on all 8 scenarios)
    p = Predictor.load(fold="fox")             # LOSO model that never saw 'fox': use for honest replay of 'fox'
    result = p.predict(alerts, tau=None)       # alerts: list of dicts or DataFrame with t, source, alert_type, host_role
    result.to_dict() / result.to_json()

Features are computed by the training-time function features_at() and the model's own fitted FoldTransformer, so
inference uses exactly the Phase 3C candidate-B pipeline. Only alerts with t < tau are used (as in training); all of
them are kept, because the obs:<detector> features depend on each detector's first alert, however old.

In-sample caveat: the final model was trained on all eight AIT-ADS scenarios, so its predictions on any of them are
in-sample and say nothing about generalisation. Honest replay of an AIT-ADS scenario must use
Predictor.load(fold="<scenario>"), the model that never saw it.

Input contract: the predictor expects normalised records that follow the training pipeline
(src/preprocessing/alert_records.py): alert_type strings ("W:<rule id>", "S:<signature id>", "A:<detector>:<message>"),
host roles from the testbed role map, Wazuh alert time = @timestamp, AMiner time = last DetectionTimestamp. Only Wazuh
fast.log mirror copies that are paired one-to-one with a Suricata alert are removed; Unpaired Wazuh IDS events are retained,
and content duplicates are kept. A missing host role (None, NaN, pandas NA or '') maps to "unmapped"; any other
non-string host_role is rejected. The predictor validates types and ranges but does NOT deduplicate or re-derive these
fields: a client that sends both a Suricata alert and its paired Wazuh copy inflates the counts. Stage 4.5 provides the
official adapter from raw Wazuh/AMiner JSONL.

Evidence definitions: unknown_type_alerts counts alerts before tau that put at least one feature into an UNK column --
they fall inside a count window (age <= w) for which their type has no own c:w<w> column, or they are the latest alert
of a type that has no own c:rec column (the recency value is set by a type's latest alert only, within the recency
horizon). Older alerts of such types that feed no feature are not counted. If several alerts of a type share the latest
timestamp, all tied alerts are counted. unmapped_role_alerts counts alerts in the
longest count window whose host role lacks an own column in every window.

Provenance: both feature caps are read from configs/pipeline.yaml and configs/phase3c.yaml after their SHA-256 is
checked against the training-time hashes in the manifest. Any edit to either file, including comments or whitespace,
therefore makes the model set unloadable until the training-time file is restored or the model set is retrained.

Construction: Predictor.load() and Predictor(model, manifest, name) apply the same checks -- a manifest of plain JSON
values and the required schema, model internals down to every tree, model identity, status "verified", package
compatibility and inference-source hashes -- so a directly constructed Predictor is no less checked than a loaded one.
The Predictor keeps its own copy of the validated manifest; it does not copy the model object, which the caller must
not modify afterwards.

Known limitation: secs_since_last_alert is capped at the feature cap (3600 s), and the warning fires at the cap. The
training range of this gap is not recorded in the manifest, so gaps between the training maximum and the cap are not
flagged; for rf_recency_v1 the observed training maximum was 2054 s (measured in the Stage 4.4 review).

Precondition: an attack step is already in progress. This is not an attack detector. Vote shares are the forest's
mean tree class probabilities, not calibrated probabilities. The engine has no UI code; any client consumes JSON.

Held-out reliability (Stage 4.7): if models/<model_id>/reliability.json exists, it is validated (src/predict/
reliability.py; an invalid or unreadable file blocks loading) and confidence.heldout_reliability describes, per target,
how often predictions in the same vote-share band were correct on the 186 Phase 3C checkpoints of OTHER scenarios
(fold models) or of all scenarios (final model: procedure-level, not held-out for it). It never changes a prediction
or a vote share. Without the file the field is {"available": false} and the warning heldout_reliability_unavailable
is added to ok results.
"""
import copy
import json
import math
import os
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

from src.data.labels import ROOT, load_stage_mapping
from src.features.window_features import features_at
from src.predict import artifacts as art
from src.predict import reliability as rel
from src.sequence.bins import SOURCES

PRECONDITION = ("Assumes an attack step is already in progress (the model was only trained and evaluated inside "
                "annotated attack steps); this is not an attack detector.")
VOTE_SHARE_NOTE = ("vote_share = mean of the {n} trees' class probabilities. It is not a calibrated probability of "
                   "what the attacker will do: class weighting shifts it and it was examined on one testbed only.")
# Code whose behaviour defines features, transform, labels/stages and alert records: must equal the training-time code.
# alert_records.py defines the input contract (alert_type strings, mirror removal); the Stage 4.5 adapter calls it.
INFERENCE_SOURCES = ("src/features/window_features.py", "src/sequence/samples.py", "src/sequence/bins.py",
                     "src/training/folds.py", "src/models/random_forest.py", "src/data/labels.py",
                     "src/preprocessing/alert_records.py")
STAGE_MAPPING = "configs/stage_mapping.yaml"          # hashed in manifest["data"] (drives chain + consistency check)
REQUIRED_COLUMNS = ("t", "source", "alert_type", "host_role")
UNMAPPED_ROLE = "unmapped"
RESERVED_TYPES = ("UNK", "nonempty_bins")             # feature tokens of FoldTransformer / features_at
RESERVED_PREFIXES = ("R:", "src:")                    # host-role and source feature namespaces
T_MIN, T_MAX = 631152000.0, 4102444800.0              # 1990-01-01 and 2100-01-01 UTC, epoch seconds


class InputError(ValueError):
    pass


_show = art.short_repr                          # bounded repr for error messages (huge ints, long strings)


def _in_range(x, what, v):
    if not math.isfinite(x):
        raise InputError(f"{what}: not finite: {_show(v)}")
    if not T_MIN <= x < T_MAX:
        hint = "; this looks like epoch milliseconds -- give seconds" if T_MIN * 1e3 <= x < T_MAX * 1e3 else ""
        raise InputError(f"{what}: {_show(v)} is outside 1990-01-01..2100-01-01 UTC{hint}")
    return x


def parse_time(v, what="t"):
    """UTC epoch seconds (int/float), ISO-8601 string WITH an explicit offset, or tz-aware datetime -> epoch seconds."""
    if v is pd.NaT or (isinstance(v, (np.datetime64, np.timedelta64)) and np.isnat(v)):
        raise InputError(f"{what}: missing time (NaT)")
    if isinstance(v, (np.timedelta64, timedelta)):     # np.timedelta64 subclasses np.integer: test before numbers
        raise InputError(f"{what}: timedelta {_show(v)} is a duration, not a timestamp")
    if isinstance(v, (complex, np.complexfloating)):
        raise InputError(f"{what}: complex time {_show(v)} rejected; give real epoch seconds")
    if isinstance(v, (bool, np.bool_)) or v is None:
        raise InputError(f"{what}: expected epoch seconds or ISO-8601 with offset, got {_show(v)}")
    try:
        if isinstance(v, (int, float, np.integer, np.floating)):
            x = float(v)
        elif isinstance(v, str):
            try:
                d = datetime.fromisoformat(v)
            except ValueError:
                raise InputError(f"{what}: not an ISO-8601 time: {_show(v)}") from None
            if d.tzinfo is None:
                raise InputError(f"{what}: timezone-naive time {_show(v)} rejected; give an explicit offset such as 'Z' or '+00:00'")
            x = d.timestamp()
        elif isinstance(v, datetime):                   # includes tz-aware pd.Timestamp
            if v.tzinfo is None:
                raise InputError(f"{what}: timezone-naive datetime {_show(v)} rejected; attach a timezone")
            x = v.timestamp()
        else:
            raise InputError(f"{what}: unsupported type {type(v).__name__}")
    except (OverflowError, OSError):
        raise InputError(f"{what}: {_show(v)} is outside 1990-01-01..2100-01-01 UTC") from None
    return _in_range(x, what, v)


def _frame(alerts):
    if isinstance(alerts, pd.DataFrame):
        return alerts
    if alerts is None or isinstance(alerts, (str, bytes, Mapping)) or not hasattr(alerts, "__iter__"):
        raise InputError(f"alerts must be a DataFrame or an iterable of mappings, got {type(alerts).__name__}")
    recs = list(alerts)
    for i, r in enumerate(recs):
        if not isinstance(r, Mapping):
            raise InputError(f"alerts[{i}] is {type(r).__name__}, expected a mapping with keys {list(REQUIRED_COLUMNS)}")
        missing = [c for c in REQUIRED_COLUMNS if c not in r]
        if missing:
            raise InputError(f"alerts[{i}] missing keys {missing}; required {list(REQUIRED_COLUMNS)}")
    return pd.DataFrame(recs)


def normalise_alerts(alerts):
    """Validated DataFrame (t float, source, alert_type, host_role), stably sorted by t; duplicates are kept."""
    df = _frame(alerts)
    dup = sorted({c for c in df.columns[df.columns.duplicated()] if c in REQUIRED_COLUMNS})
    if dup:
        raise InputError(f"alerts has duplicate required columns {dup}")
    if len(df) or isinstance(alerts, pd.DataFrame):          # an empty record list has no schema to check
        missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
        if missing:
            raise InputError(f"alerts missing columns {missing}; required {list(REQUIRED_COLUMNS)}")
    if len(df) == 0:
        return pd.DataFrame({c: pd.Series(dtype=float if c == "t" else object) for c in REQUIRED_COLUMNS})
    col = df["t"]
    if (pd.api.types.is_numeric_dtype(col) and not pd.api.types.is_bool_dtype(col)
            and not pd.api.types.is_complex_dtype(col)):                         # fast path: real epoch seconds
        tv = col.to_numpy(dtype=float)
        bad = np.flatnonzero(~(np.isfinite(tv) & (tv >= T_MIN) & (tv < T_MAX)))
        if len(bad):
            _in_range(tv[bad[0]], f"alerts[{int(bad[0])}].t", float(tv[bad[0]]))
        out = pd.DataFrame({"t": tv})
    else:
        out = pd.DataFrame({"t": [parse_time(v, f"alerts[{i}].t") for i, v in enumerate(col)]})
    src = df["source"].tolist()
    bad = sorted({_show(s) for s in src if not (isinstance(s, str) and s in SOURCES)})
    if bad:
        raise InputError(f"unknown alert source(s) {bad}; expected one of {list(SOURCES)}")
    types = df["alert_type"].tolist()
    for i, a in enumerate(types):
        if not isinstance(a, str) or not a.strip():
            raise InputError(f"alerts[{i}].alert_type must be a non-empty string, got {_show(a)}")
        if a != a.strip():
            raise InputError(f"alerts[{i}].alert_type {_show(a)} has leading or trailing whitespace")
        if a in RESERVED_TYPES or a.startswith(RESERVED_PREFIXES):
            raise InputError(f"alerts[{i}].alert_type {_show(a)} is reserved for internal feature names "
                             f"({', '.join(RESERVED_TYPES)}, {'*, '.join(RESERVED_PREFIXES)}*)")
    roles = []
    for i, r in enumerate(df["host_role"].tolist()):
        if isinstance(r, str):
            roles.append(r or UNMAPPED_ROLE)
        elif r is None or r is pd.NA or (isinstance(r, float) and math.isnan(r)):   # documented missing role
            roles.append(UNMAPPED_ROLE)
        else:
            raise InputError(f"alerts[{i}].host_role must be a string or missing (None, NaN, NA, ''), got {_show(r)}")
    out["source"], out["alert_type"], out["host_role"] = src, types, roles
    return out.sort_values("t", kind="stable").reset_index(drop=True)


def _vocabulary(columns, prefixes):
    """Alert types and host roles with their own count column in EVERY window (prefixes: "c:w<W>" from
    artifacts.count_windows; otherwise some of their counts go to UNK -- types -- or are dropped -- roles)."""
    cols = set(columns)
    toks = {c.split("|", 1)[1] for c in cols if c.startswith("c:w") and "|" in c}
    every = lambda tok: all(f"{p}|{tok}" in cols for p in prefixes)
    roles = {t[2:] for t in toks if t.startswith("R:") and every(t)}
    types = {t for t in toks if not t.startswith(RESERVED_PREFIXES) and t not in RESERVED_TYPES and every(t)}
    return types, roles


def implied_next_stage(action, stage_of, chain, stage_classes):
    """Stage a next action implies for the 'next different stage' target: its own stage if that is a target class,
    else (reconnaissance steps) the stage of the next chain action that is. Validated on all training targets."""
    if action == "END":
        return "END"
    for a in chain[chain.index(action):]:
        if stage_of[a] in stage_classes:
            return stage_of[a]
    return "END"


def _sha(rel):
    try:
        return art.sha256_file(os.path.join(ROOT, rel))
    except OSError as e:
        raise art.ArtifactError(f"cannot read checked file {rel}: {e}") from e


def check_inference_sources(manifest):
    """Feature/transform/label code and the stage mapping must be what the model set was trained (and replay-
    verified) with. A missing hash counts as a mismatch."""
    code, data = manifest.get("code"), manifest.get("data")
    rec = code.get("source_sha256") if isinstance(code, dict) else None
    if not isinstance(rec, dict) or not isinstance(data, dict):
        raise art.ArtifactError("manifest lacks code.source_sha256 or data hashes; cannot verify the inference code")
    changed = [p for p in INFERENCE_SOURCES if rec.get(p) != _sha(p)]
    if changed:
        raise art.ArtifactError(f"inference code differs from training code {changed}; retrain and re-verify the model set")
    if data.get(STAGE_MAPPING) != _sha(STAGE_MAPPING):
        raise art.ArtifactError(f"{STAGE_MAPPING} differs from the training-time file (or is not recorded in the manifest)")


@dataclass
class PredictionResult:
    model: dict
    tau_utc: str | None
    tau_epoch: float | None
    precondition: str
    status: str                    # "ok" | "abstained"
    prediction: dict | None
    distribution: dict | None
    confidence: dict | None
    evidence: dict
    warnings: list = field(default_factory=list)
    consistency: dict | None = None

    def to_dict(self):
        return asdict(self)

    def to_json(self, **kw):
        return json.dumps(self.to_dict(), **kw)


class Predictor:
    def __init__(self, model, manifest, name, reliability=None):
        art.validate(model, manifest, name)                  # the same checks as load_model(): fail closed here too
        art.check_verified(manifest)                         # ... and the deployment checks load() relies on
        art.check_packages(manifest)
        check_inference_sources(manifest)
        manifest = copy.deepcopy(manifest)                   # predictor-owned: later edits by the caller have no effect
        self.model, self.manifest, self.name = model, manifest, name
        c = manifest["config"]
        self.bin_s, self.windows_s = c["bin_s"], c["features"]["windows_s"]
        self.window_cols = art.count_windows(self.bin_s, self.windows_s)   # {width_s: "c:w<W>"}, as features_at
        self.windows = list(self.window_cols)
        self.cap_s, self.recency_s = c["features"]["secs_since_last_cap_s"], c["features"]["recency_cap_s"]
        self.min_train_scenarios = c["vocabulary"]["min_train_scenarios"]
        self.cols = set(model.ft.columns)
        self.types, self.roles = _vocabulary(model.ft.columns, list(self.window_cols.values()))
        self.stage_of = load_stage_mapping()
        self.chain = list(dict.fromkeys(a for a in self.stage_of))      # case-A chain order of stage_mapping.yaml
        self.stage_classes = set(c["classes"]["next_stage"])
        n_trees = sorted({len(rf.estimators_) for rf in model.rf.values()})
        self.vote_share_note = VOTE_SHARE_NOTE.format(n="/".join(map(str, n_trees)))
        if reliability is not None:                          # Stage 4.7 artifact: validated here, so a direct
            rel.validate(reliability, manifest, name)        # construction is checked exactly like a load
            reliability = copy.deepcopy(reliability)
        self.reliability = reliability

    @classmethod
    def load(cls, model_id="rf_recency_v1", fold=None, models_dir=art.MODELS_DIR):
        model, manifest = art.load_model(model_id, fold=fold, models_dir=models_dir)
        path = os.path.join(art.model_dir_for(model_id, models_dir), rel.FILE_NAME)
        doc = rel.read_document(path) if os.path.lexists(path) else None     # missing: unavailable; bad: error
        return cls(model, manifest, "final" if fold is None else f"fold:{fold}", reliability=doc)

    def features(self, alerts, tau):
        """1 x n_features sparse row, exactly as at training time (alerts: normalised, may include t >= tau)."""
        f = features_at(alerts, [tau], self.bin_s, self.windows_s, self.cap_s, self.recency_s)
        f["sample_id"] = 0
        return self.model.ft.transform(f.drop(columns="row"), [0])

    def predict(self, alerts, tau=None):
        a = normalise_alerts(alerts)
        if tau is None:
            tau = float(np.nextafter(a.t.iloc[-1], np.inf)) if len(a) else None   # just after the last alert
            if tau is not None and tau >= T_MAX:
                raise InputError("default tau (just after the last alert) would reach the exclusive 2100-01-01 UTC "
                                 "limit, so no valid cut time exists after this alert")
        else:
            tau = parse_time(tau, "tau")
        past = a[a.t < tau] if tau is not None else a.iloc[:0]
        evidence = self._evidence(past, len(a) - len(past), tau)
        warnings = self._warnings(evidence)
        e = self.manifest["models"][self.name]
        info = {"model_id": self.manifest["model_id"], "model": self.name, "held_out_scenario": e["held_out"],
                "trained_on_scenarios": list(e["train_scenarios"]), "training_commit": self.manifest["code"]["git_commit"]}
        tau_utc = datetime.fromtimestamp(tau, timezone.utc).isoformat() if tau is not None else None
        if len(past) == 0:
            warnings.insert(0, {"code": "no_evidence", "message": "No usable alerts before tau: no prediction made."})
            return PredictionResult(info, tau_utc, tau, PRECONDITION, "abstained", None, None, None, evidence, warnings)

        X = self.features(past, tau)
        dist, conf, pred = {}, {}, {}
        for t, rf in self.model.rf.items():
            p = rf.predict_proba(X)[0]
            order = np.argsort(-p, kind="stable")
            dist[t] = [{"class": str(rf.classes_[i]), "vote_share": float(p[i])} for i in order]
            pred[t] = dist[t][0]["class"]
            conf[t] = {"top_vote_share": dist[t][0]["vote_share"],
                       "margin_to_second": dist[t][0]["vote_share"] - (dist[t][1]["vote_share"] if len(order) > 1 else 0.0)}
        conf["note"] = self.vote_share_note
        if self.reliability is None:
            conf["heldout_reliability"] = {"available": False, "reason": "no_reliability_artifact"}
            warnings.append({"code": "heldout_reliability_unavailable",
                             "message": "No reliability.json for this model set: no held-out reliability band is "
                                        "reported. The prediction itself is unaffected."})
        else:
            conf["heldout_reliability"] = rel.describe(self.reliability, self.name, conf)
        implied = implied_next_stage(pred["next_action"], self.stage_of, self.chain, self.stage_classes)
        consistency = {"implied_next_stage_of_predicted_action": implied, "agrees": implied == pred["next_stage"]}
        if not consistency["agrees"]:
            warnings.append({"code": "stage_action_disagreement",
                             "message": f"Predicted next action {pred['next_action']} implies next stage {implied}, "
                                        f"but the stage model predicts {pred['next_stage']}; both are reported."})
        return PredictionResult(info, tau_utc, tau, PRECONDITION, "ok", pred, dist, conf, evidence, warnings, consistency)

    def _evidence(self, past, n_future, tau):
        t = past.t.to_numpy()
        role_s = max(self.windows)                    # host-role features only look back over the count windows
        recent = past[past.t >= tau - self.recency_s] if tau is not None else past
        role_recent = past[past.t >= tau - role_s] if tau is not None else past
        unknown = self._unk_alerts(recent, tau) if tau is not None else 0
        return {
            "alerts_before_tau": int(len(past)),
            "alerts_in_last_s": {str(w): int((t >= tau - w).sum()) if tau is not None else 0 for w in self.windows},
            "history_span_s": float(tau - t[0]) if len(t) else None,
            "secs_since_last_alert": float(tau - t[-1]) if len(t) else None,
            "recency_horizon_s": self.recency_s,
            "alerts_in_recency_horizon": int(len(recent)),
            "unknown_type_alerts": unknown,
            "unknown_type_fraction": unknown / len(recent) if len(recent) else None,
            "host_role_horizon_s": role_s,
            "unmapped_role_alerts": int((~role_recent.host_role.isin(self.roles)).sum()),
            "detectors_observed": [s for s in SOURCES if (past.source == s).any()],
            "ignored_future_alerts": int(n_future),
        }

    def _unk_alerts(self, recent, tau):
        """Alerts that put at least one feature into UNK at tau (see module docstring, 'Evidence definitions')."""
        age = tau - recent.t.to_numpy()
        hit = np.zeros(len(recent), dtype=bool)
        for tok, idx in recent.groupby("alert_type").indices.items():
            if tok in self.types and f"c:rec|{tok}" in self.cols:
                continue
            a, h = age[idx], np.zeros(len(idx), dtype=bool)
            for w, pre in self.window_cols.items():
                if f"{pre}|{tok}" not in self.cols:
                    h |= a <= w                                   # counted in [tau - w, tau)
            if f"c:rec|{tok}" not in self.cols:
                h |= (a == a.min()) & (a < self.recency_s)        # the latest alert sets the recency value
            hit[idx] = h
        return int(hit.sum())

    def _warnings(self, ev):
        w = []
        if ev["ignored_future_alerts"]:
            w.append({"code": "future_alerts_ignored",
                      "message": f"{ev['ignored_future_alerts']} alerts at or after tau were ignored."})
        if ev["alerts_before_tau"] and ev["history_span_s"] < self.recency_s:
            w.append({"code": "history_shorter_than_recency_horizon",
                      "message": f"Input covers {ev['history_span_s']:.0f} s before tau, less than the {self.recency_s} s "
                                 "recency horizon; missing history looks like 'no earlier attack activity' to the model."})
        if ev["alerts_before_tau"] and ev["secs_since_last_alert"] >= self.cap_s:
            w.append({"code": "secs_since_last_alert_capped",
                      "message": f"The last alert is {ev['secs_since_last_alert']:.0f} s before tau, at or beyond the "
                                 f"{self.cap_s} s feature cap of secs_since_last_alert, so all longer gaps look the "
                                 "same to the model."})
        if ev["unknown_type_alerts"]:
            w.append({"code": "unknown_alert_types",
                      "message": f"{ev['unknown_type_alerts']} alerts in the last {self.recency_s} s "
                                 f"({ev['unknown_type_fraction']:.0%}) put at least one feature (a window count or their "
                                 "type's recency value) into UNK, because their type is outside the model's vocabulary "
                                 f"for that feature (never seen in training, or seen in fewer than "
                                 f"{self.min_train_scenarios} training scenarios)."})
        if ev["unmapped_role_alerts"]:
            w.append({"code": "unmapped_hosts",
                      "message": f"{ev['unmapped_role_alerts']} alerts in the last {ev['host_role_horizon_s']} s come "
                                 "from hosts whose role has no own column in every count window (unknown or unmapped "
                                 "role); their host-role counts are dropped wherever the column is missing."})
        if ev["alerts_before_tau"]:
            for s in SOURCES:
                if s not in ev["detectors_observed"]:
                    w.append({"code": f"detector_not_observed:{s}",
                              "message": f"No {s} alerts before tau. Every training sample had seen all three detectors, so "
                                         "this input lies outside the training data."})
        return w
