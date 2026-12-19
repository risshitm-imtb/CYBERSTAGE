"""Strict request parsing and validation (design §6.2). Unknown keys, NaN/Infinity, duplicate keys, deep nesting and
oversized integers are rejected; every accepted value is from an allow-list or a fixed format."""
import json
import re

from src.predict.artifacts import GIT_COMMIT

MAX_DEPTH = 16
MAX_INT_DIGITS = 30
SCENARIO = re.compile(r"[A-Za-z0-9_-]{1,64}")
HEX64 = re.compile(r"[0-9a-f]{64}")
SESSION_KEYS = {"scenario", "model", "on_error", "expect"}
EXPECT_KEYS = {"model_id", "training_commit", "raw_data_manifest_sha256", "files_sha256"}
MODELS = ("held_out", "final")
ON_ERROR = ("raise", "skip")


class RequestError(Exception):
    def __init__(self, status, code, message, **details):
        super().__init__(message)
        self.status, self.code, self.details = status, code, details


def _bad(msg):
    return RequestError(400, "invalid_request", msg)


def _depth(o, d=1):
    if d > MAX_DEPTH:
        raise _bad(f"JSON nested deeper than {MAX_DEPTH}")
    for v in (o.values() if isinstance(o, dict) else o if isinstance(o, list) else ()):
        _depth(v, d + 1)


def parse_json(body):
    def pairs(kv):
        d = {}
        for k, v in kv:
            if k in d:
                raise _bad(f"duplicate key {k[:40]!r}")
            d[k] = v
        return d

    def no_constant(c):
        raise ValueError(f"{c} is not allowed")

    def bounded_int(s):
        if len(s.lstrip("-")) > MAX_INT_DIGITS:
            raise ValueError("integer too long")
        return int(s)

    try:
        obj = json.loads(body, object_pairs_hook=pairs, parse_constant=no_constant, parse_int=bounded_int)
    except RequestError:
        raise
    except (ValueError, RecursionError) as e:
        raise RequestError(400, "invalid_json", f"invalid JSON: {str(e)[:120]}") from None
    _depth(obj)
    if not isinstance(obj, dict):
        raise _bad("the request body must be a JSON object")
    return obj


def _keys(o, allowed, what):
    extra = sorted(set(o) - allowed)
    if extra:
        raise _bad(f"{what}: unknown keys {[k[:40] for k in extra][:10]}")


def _choice(o, key, options):
    v = o.get(key, options[0])
    if not (isinstance(v, str) and v in options):
        raise _bad(f"{key} must be one of {list(options)}")
    return v


def files_of(sc):
    """Names used in recipes / integrity records for a scenario's three input files."""
    return (f"{sc}_wazuh.json", f"{sc}_aminer.json", f"{sc}.yaml")


def session_request(obj, scenarios):
    """POST /sessions body -> recipe {scenario, model, on_error[, expect]}."""
    _keys(obj, SESSION_KEYS, "session request")
    sc = obj.get("scenario")
    if not (isinstance(sc, str) and SCENARIO.fullmatch(sc)):
        raise _bad("scenario must be a scenario name")
    if sc not in scenarios:
        raise RequestError(404, "unknown_scenario", f"unknown scenario {sc!r}; see GET /api/v1/scenarios")
    recipe = {"scenario": sc, "model": _choice(obj, "model", MODELS), "on_error": _choice(obj, "on_error", ON_ERROR)}
    if "expect" in obj:
        e = obj["expect"]
        if not isinstance(e, dict):
            raise _bad("expect must be an object")
        _keys(e, EXPECT_KEYS, "expect")
        if set(e) != EXPECT_KEYS:
            raise _bad(f"expect needs exactly {sorted(EXPECT_KEYS)}")
        if not (isinstance(e["model_id"], str) and 0 < len(e["model_id"]) <= 64):
            raise _bad("expect.model_id must be a model id")
        if not (isinstance(e["training_commit"], str) and GIT_COMMIT.fullmatch(e["training_commit"])):
            raise _bad("expect.training_commit must be a commit id")
        if not (isinstance(e["raw_data_manifest_sha256"], str) and HEX64.fullmatch(e["raw_data_manifest_sha256"])):
            raise _bad("expect.raw_data_manifest_sha256 must be 64 lowercase hex digits")
        f = e["files_sha256"]
        if not (isinstance(f, dict) and set(f) == set(files_of(sc))
                and all(isinstance(v, str) and HEX64.fullmatch(v) for v in f.values())):
            raise _bad(f"expect.files_sha256 must map exactly {list(files_of(sc))} to SHA-256 hex digests")
        recipe["expect"] = {k: (dict(v) if isinstance(v, dict) else v) for k, v in e.items()}
    return recipe


MAX_TAU_CHARS = 64


def _tau(v, what, allow_null):
    """A cut time is passed to Predictor.predict unchanged (its parse_time is the only domain validator); here only
    the JSON type and size are checked."""
    if v is None and allow_null:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float, str)):
        raise _bad(f"{what} must be epoch seconds or an ISO-8601 string with offset"
                   + (" or null" if allow_null else ""))
    if isinstance(v, str) and len(v) > MAX_TAU_CHARS:
        raise _bad(f"{what} is longer than {MAX_TAU_CHARS} characters")
    return v


BIN_S = re.compile(r"[0-9]{1,5}")


def activity_request(query_items):
    """Query of GET /sessions/{sid}/activity: exactly one integer bin_s in 60..86400 (required, no default)."""
    keys = [k for k, _ in query_items]
    if keys != ["bin_s"]:
        raise _bad("query must be exactly ?bin_s=<integer seconds 60..86400>")
    v = query_items[0][1]
    if not BIN_S.fullmatch(v) or not 60 <= int(v) <= 86400:
        raise _bad("bin_s must be an integer from 60 to 86400")
    return int(v)


TAU_Q = re.compile(r"[0-9]{1,12}(\.[0-9]{1,6})?")


def alerts_request(query_items):
    """Query of GET /sessions/{sid}/alerts (expo): exactly tau=<epoch seconds> and window_s=<integer 10..86400>."""
    q = dict(query_items)
    if sorted(k for k, _ in query_items) != ["tau", "window_s"]:
        raise _bad("query must be exactly ?tau=<epoch seconds>&window_s=<integer seconds 10..86400>")
    if not TAU_Q.fullmatch(q["tau"]):
        raise _bad("tau must be epoch seconds, e.g. 1642508231.75")
    if not BIN_S.fullmatch(q["window_s"]) or not 10 <= int(q["window_s"]) <= 86400:
        raise _bad("window_s must be an integer from 10 to 86400")
    return float(q["tau"]), int(q["window_s"])


# Phase 11 M0 (R-1): the model is valid only while an attack step is in progress, and nothing in the alert stream can
# establish that without labels (which are never read here). Every prediction request must therefore DECLARE the
# precondition and who declares it; the declaration is recorded with the prediction. The service enforces that it was
# declared and is true as declared; it cannot verify the declaration itself.
DECLARERS = ("analyst", "orchestrator")
PRECONDITION_KEYS = {"attack_step_in_progress", "declared_by"}


def _precondition(obj):
    if "precondition" not in obj:
        raise RequestError(422, "precondition_not_declared",
                           "the model is valid only while an attack step is in progress; declare it with "
                           "precondition {attack_step_in_progress: true, declared_by: 'analyst'|'orchestrator'}")
    d = obj["precondition"]
    if not isinstance(d, dict):
        raise _bad("precondition must be an object")
    _keys(d, PRECONDITION_KEYS, "precondition")
    if type(d.get("attack_step_in_progress")) is not bool:
        raise _bad("precondition.attack_step_in_progress must be true or false")
    if d.get("declared_by") not in DECLARERS:
        raise _bad(f"precondition.declared_by must be one of {list(DECLARERS)}")
    if not d["attack_step_in_progress"]:
        raise RequestError(422, "precondition_not_met",
                           "no attack step is declared in progress: the model is not an attack detector and makes no "
                           "prediction outside attack steps")
    return {"attack_step_in_progress": True, "declared_by": d["declared_by"]}


def prediction_request(obj):
    """POST /sessions/{sid}/predictions body -> (tau, precondition declaration); tau None = the predictor's default,
    just after the last alert."""
    _keys(obj, {"tau", "precondition"}, "prediction request")
    tau = _tau(obj.get("tau"), "tau", allow_null=True)
    return tau, _precondition(obj)


def timeline_request(obj, max_taus):
    """POST /sessions/{sid}/timelines body -> (list of 1..max_taus cut times in request order, declaration)."""
    _keys(obj, {"taus", "precondition"}, "timeline request")
    taus = obj.get("taus")
    if not isinstance(taus, list) or not 1 <= len(taus) <= max_taus:
        raise _bad(f"taus must be a list of 1 to {max_taus} cut times")
    return [_tau(v, f"taus[{i}]", allow_null=False) for i, v in enumerate(taus)], _precondition(obj)
