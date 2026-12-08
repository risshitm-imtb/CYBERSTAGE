"""Stage 4.7: descriptive held-out reliability bands (reports/stage4_7_reliability_design.md).

For each target, a prediction's top vote share falls into a fixed band (low < 0.6 <= mid < 0.8 <= high). The
artifact models/<model_id>/reliability.json records how often predictions in that band were correct on the 186
pre-registered Phase 3C checkpoints -- never the autocorrelated 10 s bins -- with a scenario-cluster bootstrap
interval (2000 replicates, seed 20261129, percentile 2.5/97.5; no binomial intervals).

Tables: "fold:X" uses the 7 scenarios other than X (each predicted by its own fold model): the procedure's held-out
performance on other scenarios, not fold model X's own. "final" uses all 8: procedure-level, NOT held-out for the
final model, which has no held-out data. Bands are empirical historical accuracy, not calibrated probabilities and
not the probability that an individual prediction is correct.

Prediction time uses only validate(), read_document() and describe(); build/verify are offline tools that read
labels, processed alerts and results (their imports live inside build()).

Usage: python -m src.predict.reliability build [--replace] | verify [--allow-env-drift]
"""
import copy
import hashlib
import json
import os
import platform
import re
import sys
import tempfile

import numpy as np

from src.data.labels import ROOT, load_config
from src.data.raw_manifest import canonical_json
from src.predict import artifacts as art

FILE_NAME = "reliability.json"
SOURCE = "results/phase3c/fixed_B_recency/predictions.csv"
TARGETS = ("next_action", "next_stage")
BANDS = (("low", 0.0, 0.6, False), ("mid", 0.6, 0.8, False), ("high", 0.8, 1.0, True))
BAND_NAMES = tuple(b[0] for b in BANDS)
SEED, REPLICATES, MIN_VALID, DECIMALS = 20261129, 2000, 1900, 6
SMALL_N, SMALL_SCENARIOS = 30, 4
FRACTIONS = [0.25, 0.5, 0.75]
CHECKPOINTS = 186
MAX_BYTES = 1 << 20
KIND_FINAL, KIND_FOLD = "procedure_all_scenarios", "procedure_heldout_other_scenarios"
CI_EMPTY, CI_FEW = "no checkpoints in band", "too few non-empty bootstrap replicates"
METHOD = {
    "bands": [{"name": n, "lower": lo, "upper": hi, "upper_inclusive": inc} for n, lo, hi, inc in BANDS],
    "band_value": "round(top_vote_share, 6)",
    "bands_chosen_after_inspection": True,
    "targets": list(TARGETS),
    "statistic": "pooled accuracy: correct / n",
    "interval": "scenario-cluster bootstrap, percentile 2.5/97.5, numpy.percentile method=linear",
    "resampling": "per table: numpy.random.default_rng(seed) (PCG64); per replicate one draw rng.integers(0, k, "
                  "size=k) over the table's scenarios in pipeline order, shared by all targets and bands; "
                  "integer aggregation",
    "replicates": REPLICATES, "seed": SEED, "min_valid_replicates": MIN_VALID,
    "small_sample_n": SMALL_N, "small_sample_min_scenarios": SMALL_SCENARIOS, "rounding_decimals": DECIMALS,
}
NOTE = ("Descriptive only: how often predictions in this vote-share band were correct on held-out AIT-ADS scenarios "
        "(186 pre-registered Phase 3C checkpoints). Not a calibrated probability and not the probability that this "
        "prediction is correct.")
NOTE_PHRASES = ("not a calibrated probability", "not the probability that this prediction is correct")
FINAL_NOTE = ("The final model has no held-out data. These bands describe how models trained by the same procedure "
              "behaved on scenarios they had not seen; they are not the final model's reliability.")
BASIS_FOLD = ("186 pre-registered Phase 3C checkpoints; the 7 scenarios other than {x}, each predicted by a model that "
              "had not seen it")
BASIS_FINAL = ("186 pre-registered Phase 3C checkpoints of all 8 scenarios, each predicted by a model that had not "
               "seen it; procedure-level description, not the final model's own reliability (it has none)")
TOP_KEYS = {"reliability_version", "model_id", "training_commit", "model_files_sha256", "source", "method",
            "build_environment", "tables", "note", "reliability_sha256"}
SOURCE_KEYS = {"path", "sha256", "eval_kind", "rows_used", "checkpoint_fractions", "rows_per_scenario",
               "verified_against_fold_models", "verified_against_labels"}
TABLE_KEYS = {"kind", "held_out_for_this_model", "excluded_scenario", "scenarios", "targets"}
BAND_KEYS = {"n", "correct", "accuracy", "ci95", "valid_replicates", "scenarios_with_data", "small_sample", "ci_note"}
HEX64 = re.compile(r"[0-9a-f]{64}")


def band_of(v):
    """Band name of a top vote share; rounding first removes float noise at the edges (0.5999999999999999 -> mid)."""
    v = round(float(v), DECIMALS)
    return "low" if v < 0.6 else "mid" if v < 0.8 else "high"


def _r(x):
    return round(float(x), DECIMALS)


def self_hash(doc):
    return hashlib.sha256(canonical_json({k: v for k, v in doc.items() if k != "reliability_sha256"})).hexdigest()


# --- statistics ------------------------------------------------------------------------------------------------------

def counts(df, scenarios):
    """Integer arrays n, c of shape (scenario, target, band). df: checkpoint rows with scenario, <t>, pred_<t>,
    conf_<t> for both targets."""
    n = np.zeros((len(scenarios), len(TARGETS), len(BANDS)), dtype=np.int64)
    c = np.zeros_like(n)
    for si, s in enumerate(scenarios):
        g = df[df.scenario == s]
        for ti, t in enumerate(TARGETS):
            band = g[f"conf_{t}"].map(band_of).to_numpy()
            ok = (g[f"pred_{t}"] == g[t]).to_numpy()
            for bi, name in enumerate(BAND_NAMES):
                m = band == name
                n[si, ti, bi], c[si, ti, bi] = int(m.sum()), int((ok & m).sum())
    return n, c


def _band(ns, cs, values):
    n, c, valid = int(ns.sum()), int(cs.sum()), len(values)
    swd = int((ns > 0).sum())
    ci, note = None, None
    if n == 0:
        note = CI_EMPTY
    elif valid < MIN_VALID:
        note = CI_FEW
    else:
        lo, hi = np.percentile(np.asarray(values, dtype=np.float64), [2.5, 97.5], method="linear")
        ci = [_r(lo), _r(hi)]
    return {"n": n, "correct": c, "accuracy": _r(c / n) if n else None, "ci95": ci, "valid_replicates": valid,
            "scenarios_with_data": swd, "small_sample": n < SMALL_N or swd < SMALL_SCENARIOS, "ci_note": note}


def table(df, scenarios, excluded):
    """One table over `scenarios` (pipeline order). Fresh generator per table; one draw per replicate shared by all
    targets and bands; integer aggregation; percentile interval over the non-empty replicates."""
    n, c = counts(df[df.scenario.isin(scenarios)], scenarios)
    k = len(scenarios)
    rng = np.random.default_rng(SEED)
    values = [[[] for _ in BANDS] for _ in TARGETS]
    for _ in range(REPLICATES):
        idx = rng.integers(0, k, size=k)
        nr, cr = n[idx].sum(axis=0), c[idx].sum(axis=0)
        for ti in range(len(TARGETS)):
            for bi in range(len(BANDS)):
                if nr[ti, bi] > 0:
                    values[ti][bi].append(int(cr[ti, bi]) / int(nr[ti, bi]))
    return {"kind": KIND_FINAL if excluded is None else KIND_FOLD, "held_out_for_this_model": False,
            "excluded_scenario": excluded, "scenarios": list(scenarios),
            "targets": {t: {b: _band(n[:, ti, bi], c[:, ti, bi], values[ti][bi]) for bi, b in enumerate(BAND_NAMES)}
                        for ti, t in enumerate(TARGETS)}}


def tables(df, scenarios):
    """final (all scenarios) then fold:<X> (all but X), in pipeline order."""
    out = {"final": table(df, list(scenarios), None)}
    for x in scenarios:
        out[f"fold:{x}"] = table(df[df.scenario != x], [s for s in scenarios if s != x], x)
    return out


def independent_counts(df, scenarios, excluded=None):
    """A second, minimal implementation (pandas groupby, no shared code) of n / correct / scenarios_with_data per
    target and band, used by verify() and the tests."""
    d = df[df.scenario.isin([s for s in scenarios if s != excluded])]
    out = {}
    for t in TARGETS:
        v = d[f"conf_{t}"].astype(float).round(6)
        band = np.where(v < 0.6, "low", np.where(v < 0.8, "mid", "high"))
        g = d.assign(band=band, ok=(d[f"pred_{t}"] == d[t])).groupby("band")
        out[t] = {b: {"n": int(len(g.get_group(b))) if b in g.groups else 0,
                      "correct": int(g.get_group(b).ok.sum()) if b in g.groups else 0,
                      "scenarios_with_data": int(g.get_group(b).scenario.nunique()) if b in g.groups else 0}
                  for b in BAND_NAMES}
    return out


# --- validation (shared by build, verify and Predictor.__init__) -----------------------------------------------------

def _fail(msg):
    raise art.ArtifactError(f"reliability.json: {msg}")


def _keys(obj, keys, where):
    if not isinstance(obj, dict) or set(obj) != keys:
        got = sorted(obj) if isinstance(obj, dict) else type(obj).__name__
        _fail(f"{where} must have exactly the keys {sorted(keys)}, got {got}")


def _int(v, where, lo=0, hi=None):
    if type(v) is not int or v < lo or (hi is not None and v > hi):
        _fail(f"{where} must be an integer in [{lo}, {hi}], got {art.short_repr(v)}")
    return v


def _num(v):
    return type(v) in (int, float) and np.isfinite(v)


def read_document(path):
    """Strictly parsed artifact: <= 1 MiB, UTF-8, duplicate keys and NaN/Infinity rejected. Any problem (including
    an unreadable file or a directory) is an ArtifactError: a present but bad artifact blocks loading."""
    try:
        with open(path, "rb") as fh:
            data = fh.read(MAX_BYTES + 1)
    except OSError as e:
        _fail(f"unreadable ({e.strerror})")
    if len(data) > MAX_BYTES:
        _fail(f"larger than {MAX_BYTES} bytes")

    def no_constant(c):
        raise ValueError(f"non-standard constant {c}")

    try:
        doc = json.loads(data.decode("utf-8"), object_pairs_hook=art._unique_keys, parse_constant=no_constant)
    except (ValueError, RecursionError) as e:
        _fail(f"invalid JSON ({str(e)[:120]})")
    if not isinstance(doc, dict):
        _fail("must be a JSON object")
    return doc


def validate(doc, manifest, name=None, scenarios=None):
    """Every §10 check; raises ArtifactError. name: the predictor's model key, which must have a table."""
    scenarios = list(load_config()["scenarios"] if scenarios is None else scenarios)
    _keys(doc, TOP_KEYS, "document")
    if doc["reliability_version"] != 1 or type(doc["reliability_version"]) is not int:
        _fail("reliability_version must be 1")
    if not (isinstance(doc["reliability_sha256"], str) and doc["reliability_sha256"] == self_hash(doc)):
        _fail("reliability_sha256 does not match the canonical self-hash (edited or corrupted)")
    if doc["model_id"] != manifest["model_id"] or doc["training_commit"] != manifest["code"]["git_commit"]:
        _fail("model_id / training_commit do not match the model manifest")
    want = {k: e["sha256"] for k, e in manifest["models"].items()}
    if doc["model_files_sha256"] != want:
        _fail("model_files_sha256 do not match the model manifest's model files")
    if doc["method"] != METHOD:
        _fail("method differs from the fixed Stage 4.7 method (bands, seed, replicates, thresholds, rounding)")
    env = doc["build_environment"]
    _keys(env, {"python", "numpy", "pandas"}, "build_environment")
    if not all(isinstance(v, str) and v for v in env.values()):
        _fail("build_environment values must be version strings")
    if not isinstance(doc["note"], str) or not all(p in doc["note"].lower() for p in NOTE_PHRASES):
        _fail(f"note must state {list(NOTE_PHRASES)}")
    src = doc["source"]
    _keys(src, SOURCE_KEYS, "source")
    if (src["path"], src["eval_kind"], src["checkpoint_fractions"]) != (SOURCE, "checkpoint", FRACTIONS) or \
            not (isinstance(src["sha256"], str) and HEX64.fullmatch(src["sha256"])) or \
            src["verified_against_fold_models"] is not True or src["verified_against_labels"] is not True:
        _fail("source must be the verified Phase 3C checkpoint file")
    _int(src["rows_used"], "source.rows_used", CHECKPOINTS, CHECKPOINTS)
    rps = src["rows_per_scenario"]
    if not isinstance(rps, dict) or sorted(rps) != sorted(scenarios) or \
            sum(_int(v, f"rows_per_scenario.{k}", 1) for k, v in rps.items()) != CHECKPOINTS:
        _fail("source.rows_per_scenario must cover exactly the configured scenarios and sum to 186")
    tabs = doc["tables"]
    expected = ["final"] + [f"fold:{s}" for s in scenarios]
    if not isinstance(tabs, dict) or sorted(tabs) != sorted(expected):
        _fail(f"tables must be exactly {expected}")
    if name is not None and name not in tabs:
        _fail(f"no table for model {art.short_repr(name)}")
    for key in expected:
        t = tabs[key]
        _keys(t, TABLE_KEYS, f"tables.{key}")
        x = None if key == "final" else key.split(":", 1)[1]
        want_sc = [s for s in scenarios if s != x]
        if t["kind"] != (KIND_FINAL if x is None else KIND_FOLD) or t["held_out_for_this_model"] is not False or \
                t["excluded_scenario"] != x or t["scenarios"] != want_sc:
            _fail(f"tables.{key}: kind / held_out_for_this_model / excluded_scenario / scenarios invalid "
                  f"(a fold table must exclude its own scenario)")
        total = sum(rps[s] for s in want_sc)
        _keys(t["targets"], set(TARGETS), f"tables.{key}.targets")
        for tgt in TARGETS:
            bands = t["targets"][tgt]
            _keys(bands, set(BAND_NAMES), f"tables.{key}.targets.{tgt}")
            n_sum = 0
            for b in BAND_NAMES:
                e, where = bands[b], f"tables.{key}.{tgt}.{b}"
                _keys(e, BAND_KEYS, where)
                n = _int(e["n"], f"{where}.n", 0, CHECKPOINTS)
                c = _int(e["correct"], f"{where}.correct", 0, n)
                valid = _int(e["valid_replicates"], f"{where}.valid_replicates", 0, REPLICATES)
                swd = _int(e["scenarios_with_data"], f"{where}.scenarios_with_data", 0, len(want_sc))
                n_sum += n
                acc, ci = e["accuracy"], e["ci95"]
                if (n == 0) != (acc is None) or (n and not (_num(acc) and acc == _r(c / n))):
                    _fail(f"{where}.accuracy must be round(correct / n, 6), or null iff n == 0")
                if ci is not None and not (isinstance(ci, list) and len(ci) == 2 and all(_num(v) for v in ci)
                                           and 0 <= ci[0] <= ci[1] <= 1):
                    _fail(f"{where}.ci95 must be null or an ordered pair within [0, 1]")
                want_note = CI_EMPTY if n == 0 else CI_FEW if valid < MIN_VALID else None
                if e["ci_note"] != want_note or (ci is None) != (want_note is not None):
                    _fail(f"{where}: ci95 / ci_note inconsistent with n and valid_replicates")
                if (n == 0) != (swd == 0) or e["small_sample"] is not (n < SMALL_N or swd < SMALL_SCENARIOS):
                    _fail(f"{where}: small_sample / scenarios_with_data inconsistent")
            if n_sum != total:
                _fail(f"tables.{key}.{tgt}: band counts sum to {n_sum}, expected {total}")
    return doc


# --- prediction-time lookup ------------------------------------------------------------------------------------------

def describe(doc, name, confidence):
    """The confidence.heldout_reliability object of an ok prediction (doc already validated for this model)."""
    t = doc["tables"][name]
    x = t["excluded_scenario"]
    out = {"available": True, "table": name, "kind": t["kind"], "held_out_for_this_model": False,
           "excluded_scenario": x, "basis": BASIS_FINAL if x is None else BASIS_FOLD.format(x=x),
           "reliability_sha256": doc["reliability_sha256"]}
    spec = {n: {"band": n, "lower": lo, "upper": hi, "upper_inclusive": inc} for n, lo, hi, inc in BANDS}
    for tgt in TARGETS:
        b = band_of(confidence[tgt]["top_vote_share"])
        e = t["targets"][tgt][b]
        out[tgt] = ({"available": False, **spec[b], "n": 0, "reason": "no_heldout_checkpoints_in_band"} if e["n"] == 0
                    else {"available": True, **spec[b], **copy.deepcopy(e)})
    out["note"] = NOTE if x is not None else f"{NOTE} {FINAL_NOTE}"
    return out


def summary(doc):
    """Read-only view for GET /api/v1/model."""
    if doc is None:
        return {"available": False, "reason": "no_reliability_artifact"}
    return {"available": True, **{k: copy.deepcopy(doc[k]) for k in ("reliability_sha256", "method", "source",
                                                                       "build_environment", "model_files_sha256",
                                                                       "tables", "note")}}


# --- offline build and verification ----------------------------------------------------------------------------------

def environment():
    import pandas as pd
    return {"python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__}


def _checkpoint_rows(path):
    import pandas as pd
    df = pd.read_csv(path)
    cp = df[df.eval_kind == "checkpoint"].reset_index(drop=True)
    return cp


def build(model_id="rf_recency_v1", models_dir=art.MODELS_DIR, root=ROOT):
    """Steps 1-6 of design §8: returns the validated document (nothing is written here)."""
    import pandas as pd

    from src.data import raw_manifest as rm
    from src.data.labels import load_labels
    from src.predict.config import final_inputs
    from src.predict.predictor import Predictor
    from src.training import run_phase3 as p3

    _, cfg, mcfg = final_inputs()
    scenarios = list(cfg["scenarios"])
    preds = {}                       # not Predictor.load: an existing (possibly corrupt) artifact must not block a rebuild
    for name, fold in [("final", None)] + [(f"fold:{s}", s) for s in scenarios]:
        model, man = art.load_model(model_id, fold=fold, models_dir=models_dir)
        preds[name] = Predictor(model, man, name)
    manifest = preds["final"].manifest

    # step 2: inputs pinned
    for rel, sha in manifest["data"].items():
        if rel == rm.LABELS or rel.startswith("data/processed/alerts/"):
            if art.sha256_file(os.path.join(root, rel)) != sha:
                _fail(f"build input {rel} differs from the model manifest")
    rm.verify_file(rm.load_manifest(), rm.LABELS, root=root)
    if mcfg["checkpoints"] != FRACTIONS:
        _fail(f"checkpoint fractions {mcfg['checkpoints']} differ from {FRACTIONS}")
    src_path = os.path.join(root, SOURCE)
    src_sha = art.sha256_file(src_path)
    cp = _checkpoint_rows(src_path)
    rows = {s: int((cp.scenario == s).sum()) for s in scenarios}
    if len(cp) != CHECKPOINTS or cp.sample_id.duplicated().any() or set(cp.scenario) - set(scenarios):
        _fail(f"expected {CHECKPOINTS} unique checkpoint rows of the configured scenarios, got {len(cp)}")
    classes = manifest["config"]["classes"]
    for t in TARGETS:
        v = cp[f"conf_{t}"]
        if not v.between(0, 1).all() or not cp[t].isin(classes[t]).all() or not cp[f"pred_{t}"].isin(classes[t]).all():
            _fail(f"{t}: vote shares outside [0, 1] or classes outside the model's class list")

    # step 4: truth against labels.csv
    cps, _ = p3.checkpoint_table(load_labels(cfg), cfg, FRACTIONS)
    cps.insert(0, "sample_id", p3.CP_OFFSET + np.arange(len(cps)))
    ref = cps.set_index("sample_id")
    got = cp.set_index("sample_id")
    if sorted(ref.index) != sorted(got.index):
        _fail("checkpoint sample ids differ from the label-derived checkpoint table")
    for col in ("scenario", "current_action", "checkpoint", "next_action", "next_stage"):
        if not (got[col] == ref.loc[got.index, col]).all():
            _fail(f"checkpoint column {col} differs from the label-derived checkpoint table")

    # step 3: predictions against the served fold models
    alerts = {}
    for s in scenarios:
        alerts[s] = pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{s}.parquet"),
                                    columns=["t", "source", "alert_type", "host_role"]
                                    ).sort_values("t", kind="stable").reset_index(drop=True)
    for r in cp.itertuples():
        res = preds[f"fold:{r.scenario}"].predict(alerts[r.scenario], tau=float(ref.loc[r.sample_id, "tau"]))
        for t in TARGETS:
            if res.prediction[t] != getattr(r, f"pred_{t}") or \
                    abs(res.confidence[t]["top_vote_share"] - getattr(r, f"conf_{t}")) > 1e-12:
                _fail(f"checkpoint {r.sample_id} ({t}) differs from the served fold model")

    # step 5-6
    doc = {"reliability_version": 1, "model_id": manifest["model_id"],
           "training_commit": manifest["code"]["git_commit"],
           "model_files_sha256": {k: e["sha256"] for k, e in manifest["models"].items()},
           "source": {"path": SOURCE, "sha256": src_sha, "eval_kind": "checkpoint", "rows_used": CHECKPOINTS,
                      "checkpoint_fractions": FRACTIONS, "rows_per_scenario": rows,
                      "verified_against_fold_models": True, "verified_against_labels": True},
           "method": copy.deepcopy(METHOD), "build_environment": environment(),
           "tables": tables(cp, scenarios), "note": f"{NOTE} {FINAL_NOTE}"}
    doc["reliability_sha256"] = self_hash(doc)
    return validate(doc, manifest, scenarios=scenarios)


def render(doc):
    return (json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def write(doc, path, replace=False):
    """Atomic write; an existing different file is replaced only with replace=True."""
    text = render(doc)
    if os.path.exists(path):
        with open(path, "rb") as fh:
            if fh.read() == text:
                return path
        if not replace:
            _fail(f"{path} exists with different content; pass --replace to replace it")
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".reliability.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o644)                                 # mkstemp creates 0600; model files are world-readable
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return path


def verify(model_id="rf_recency_v1", models_dir=art.MODELS_DIR, root=ROOT, allow_env_drift=False):
    """Design §8: returns a list of report lines; raises ArtifactError on any failure."""
    path = os.path.join(art.model_dir_for(model_id, models_dir), FILE_NAME)
    doc = read_document(path)
    manifest = art.load_manifest(model_id, models_dir)
    scenarios = list(load_config()["scenarios"])
    validate(doc, manifest, scenarios=scenarios)
    if art.sha256_file(os.path.join(root, SOURCE)) != doc["source"]["sha256"]:
        _fail(f"{SOURCE} differs from source.sha256")
    cp = _checkpoint_rows(os.path.join(root, SOURCE))
    for key, t in doc["tables"].items():
        ind = independent_counts(cp, scenarios, t["excluded_scenario"])
        for tgt in TARGETS:
            for b in BAND_NAMES:
                e, i = t["targets"][tgt][b], ind[tgt][b]
                if (e["n"], e["correct"], e["scenarios_with_data"]) != (i["n"], i["correct"], i["scenarios_with_data"]):
                    _fail(f"{key}.{tgt}.{b}: counts differ from the independent recomputation")
    rebuilt = build(model_id, models_dir, root)            # re-runs steps 2-4 against labels and fold models
    report = ["self-hash, binding, method, tables, source hash and independent counts: ok",
              "inputs, truth and fold-model predictions re-verified: ok"]
    if doc["build_environment"] == environment():
        with open(path, "rb") as fh:
            if fh.read() != render(rebuilt):
                _fail("rebuild in the recorded environment is not byte-identical to the committed file")
        report.append("rebuild byte-identical: ok")
    else:
        msg = (f"environment differs from build_environment ({doc['build_environment']} vs {environment()}): "
               "interval byte-identity not verifiable")
        if not allow_env_drift:
            _fail(msg)
        for key, t in rebuilt["tables"].items():
            for tgt in TARGETS:
                for b in BAND_NAMES:
                    a, e = t["targets"][tgt][b], doc["tables"][key]["targets"][tgt][b]
                    if (a["n"], a["correct"], a["accuracy"]) != (e["n"], e["correct"], e["accuracy"]):
                        _fail(f"{key}.{tgt}.{b}: counts or point estimate differ after rebuild")
        report.append(f"WARNING: {msg}; counts and point estimates re-verified exactly")
    return report


def main(argv):
    path = os.path.join(art.MODELS_DIR, "rf_recency_v1", FILE_NAME)
    if argv[:1] == ["build"] and set(argv[1:]) <= {"--replace"}:
        doc = build()
        write(doc, path, replace="--replace" in argv)
        print(f"wrote {os.path.relpath(path, ROOT)}: reliability_sha256 {doc['reliability_sha256']}")
    elif argv[:1] == ["verify"] and set(argv[1:]) <= {"--allow-env-drift"}:
        for line in verify(allow_env_drift="--allow-env-drift" in argv):
            print(line)
    else:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
