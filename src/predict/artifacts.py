"""Model-set persistence for Phase 4: save, manifest, and safe loading with compatibility checks.

A model set lives in models/<model_id>/ :
  model.joblib            final model (all scenarios)          -- git-ignored binary
  folds/<scenario>.joblib LOSO fold model without <scenario>   -- git-ignored binaries
  manifest.json           provenance, schema, hashes            -- tracked
  MODEL_CARD.md           intended use and limitations          -- tracked

Security: joblib uses pickle, which can execute code when loaded. load_model() only opens a binary that is listed
in its set's manifest, stays inside that set's directory (valid model id, no path escape) and has exactly the
SHA-256 recorded there. The hash catches a wrong, swapped or corrupted file; it is NOT protection against someone who
can rewrite both the binary and its manifest -- trust rests on the git-tracked manifest, so only load model sets this
project produced. After loading, the object type, feature schema and class lists are checked against the manifest;
scikit-learn must equal the training version and numpy must share its major version.
"""
import builtins
import hashlib
import json
import math
import os
import re
import reprlib

import joblib
import numpy as np
import pandas as pd
import yaml
from sklearn.ensemble import RandomForestClassifier
from sklearn.tree import DecisionTreeClassifier
from sklearn.tree._tree import Tree          # the fitted tree structure; scikit-learn is pinned to the training version

from src.data.labels import ROOT
from src.features.window_features import features_at
from src.models.random_forest import RandomForest
from src.sequence.bins import SOURCES
from src.sequence.samples import window_bins
from src.training.folds import FoldTransformer

MODELS_DIR = os.path.join(ROOT, "models")
MODEL_ID = re.compile(r"[a-z0-9_]+_v[0-9]+")
MAX_MODEL_ID = 64             # longest model id (the directory name of a model set)
GIT_COMMIT = re.compile(r"[0-9A-Za-z._-]{1,64}")   # a commit id (40 hex in practice); copied into every result
MAX_MANIFEST_BYTES = 4 << 20  # largest manifest.json read (4 MiB; the real one is ~20 KB); checked before parsing
MAX_JSON_DEPTH = 32           # deepest nesting a manifest may have (the real one: 5); bounds cycles in direct manifests
MANIFEST_KEYS = {"manifest_version", "model_id", "created_utc", "status", "code", "config", "data", "training",
                 "packages", "models", "replay_verification", "expected_performance"}
# Nested manifest fields the loader and Predictor rely on; checked at load so a bad manifest fails before prediction.
REQUIRED_PATHS = ("code.git_commit", "code.source_sha256", "config.targets", "config.candidate", "config.sources",
                  "config.bin_s", "config.features.windows_s",
                  "config.features.secs_since_last_cap_s", "config.features.recency_cap_s",
                  "config.vocabulary.min_train_scenarios", "config.classes.next_action", "config.classes.next_stage")
PREDICTION_TARGETS = ["next_action", "next_stage"]     # the prediction contract: both forests, this order
NUM_MAX = 1e9                 # largest plausible second/count setting (~31 years); larger values are malformed
MAX_WINDOW_BINS = 10_000      # longest count window (27.8 h at 10 s bins); bounds the count_windows probe
MAX_WINDOWS = 32              # most count windows a config may list (training uses 4); checked before any probe
MAX_CONFIG_BYTES = 1 << 20    # largest training-time config file read for provenance (1 MiB; the real ones are ~2 KB)
# Where each feature cap was defined at training time: config.sources entry -> value in that (hash-verified) file.
CAP_SOURCES = {"secs_since_last_cap_s": ("pipeline", lambda y, c: y["features"]["secs_since_last_cap_s"]),
               "recency_cap_s": ("phase3c", lambda y, c: y["candidates"][c["candidate"]]["recency_cap_s"])}
MODEL_KEYS = {"file", "sha256", "size_bytes", "kind", "held_out", "train_scenarios", "n_train_samples",
              "n_features", "feature_columns_sha256", "classes", "fit_seconds"}


class ArtifactError(RuntimeError):
    pass


class _Short(reprlib.Repr):
    def repr_int(self, x, level):              # builtins.repr of an int over 4300 digits raises ValueError
        if x.bit_length() > 256:
            return f"<{'negative ' if x < 0 else ''}integer with ~{int(x.bit_length() * 0.30103)} digits>"
        return builtins.repr(x)


_short = _Short()
_short.maxstring = _short.maxother = 120
short_repr = _short.repr                        # bounded repr for error messages (also bounds long strings/lists)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def columns_sha256(columns):
    return hashlib.sha256("\n".join(columns).encode()).hexdigest()


def package_versions():
    import platform

    import numpy, pandas, pyarrow, scipy, sklearn
    return {"python": platform.python_version(), "numpy": numpy.__version__, "pandas": pandas.__version__,
            "scipy": scipy.__version__, "scikit_learn": sklearn.__version__, "joblib": joblib.__version__,
            "pyarrow": pyarrow.__version__}


def model_entry(model, rel_file, path, kind, held_out, train, n_train, fit_seconds):
    """Manifest entry describing one saved RandomForest."""
    return {"file": rel_file, "sha256": sha256_file(path), "size_bytes": os.path.getsize(path), "kind": kind,
            "held_out": held_out, "train_scenarios": list(train), "n_train_samples": int(n_train),
            "n_features": len(model.ft.columns), "feature_columns_sha256": columns_sha256(model.ft.columns),
            "classes": {t: [str(c) for c in rf.classes_] for t, rf in model.rf.items()},
            "fit_seconds": round(fit_seconds, 2)}


def save_model(model, model_dir, rel_file):
    path = os.path.join(model_dir, rel_file)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        raise ArtifactError(f"refusing to overwrite {path}")
    joblib.dump(model, path)
    return path


def write_json(path, obj):
    with open(path, "w") as fh:
        json.dump(obj, fh, indent=1, sort_keys=False)
        fh.write("\n")


def _model_id_ok(v):
    return isinstance(v, str) and len(v) <= MAX_MODEL_ID and MODEL_ID.fullmatch(v) is not None


def model_dir_for(model_id, models_dir=MODELS_DIR):
    if not _model_id_ok(model_id):
        raise ArtifactError(f"invalid model id {short_repr(model_id)}")
    return os.path.join(models_dir, model_id)


def load_manifest(model_id, models_dir=MODELS_DIR, require_verified=True):
    d = model_dir_for(model_id, models_dir)
    path = os.path.join(d, "manifest.json")
    if not os.path.isfile(path):
        raise ArtifactError(f"no manifest for model {short_repr(model_id)} in {short_repr(models_dir)}")
    try:
        with open(path, "rb") as fh:
            raw = fh.read(MAX_MANIFEST_BYTES + 1)       # never more than the limit, whatever the file size
    except OSError as e:                         # PermissionError, EIO, ...
        raise ArtifactError(f"cannot read manifest {short_repr(path)}: {type(e).__name__}") from e
    if len(raw) > MAX_MANIFEST_BYTES:
        raise ArtifactError(f"manifest {short_repr(path)} is larger than MAX_MANIFEST_BYTES={MAX_MANIFEST_BYTES}")
    try:
        m = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
    except (ValueError, RecursionError) as e:   # JSONDecodeError, UnicodeDecodeError, int-string limit, duplicate key,
        raise ArtifactError(f"manifest {path} is not valid UTF-8 JSON: {type(e).__name__}: {short_repr(str(e))}") from e
    check_manifest(m, path)
    if m["model_id"] != model_id:
        raise ArtifactError(f"manifest model_id {short_repr(m['model_id'])} does not match directory {model_id!r}")
    if require_verified:
        check_verified(m)
    return m


def _unique_keys(pairs):
    """json object_pairs_hook: a repeated key is an error, never resolved silently to its last value."""
    seen = set()
    for k, _ in pairs:
        if k in seen:
            raise ValueError(f"duplicate key {short_repr(k)}")
        seen.add(k)
    return dict(pairs)


def check_verified(m):
    """Only a replay-verified model set may serve predictions (load_model() and Predictor() both require it)."""
    if m["status"] != "verified":
        raise ArtifactError(f"model set {short_repr(m['model_id'])} is not verified (status {short_repr(m['status'])})")


def _bad(path, field, why):
    raise ArtifactError(f"manifest {path} malformed: {field} {why}")


def check_manifest(m, path="manifest"):
    """Structure, required nested fields and types of a manifest. Shared by load_model() and Predictor(), so a manifest
    that load_model() would refuse cannot be used by constructing a Predictor directly."""
    check_json_values(m, path)
    if not isinstance(m, dict):
        _bad(path, "top level", f"must be a mapping, got {type(m).__name__}")
    missing = MANIFEST_KEYS - set(m)
    if missing:
        raise ArtifactError(f"manifest {path} incomplete: missing {sorted(missing)}")
    for k in ("models", "packages", "data"):
        if not isinstance(m[k], dict):
            _bad(path, k, "must be a mapping")
    for p in REQUIRED_PATHS:
        node = m
        for k in p.split("."):
            if not isinstance(node, dict) or k not in node:
                _bad(path, p, "is missing")
            node = node[k]
    for name, e in m["models"].items():
        if not isinstance(e, dict) or MODEL_KEYS - set(e):
            have = set(e) if isinstance(e, dict) else set()
            _bad(path, f"models.{short_repr(name)}", f"missing {sorted(MODEL_KEYS - have)}")
    check_config_types(m, path)


def check_json_values(m, path="manifest"):
    """A manifest holds only what json.loads produces: dict (str keys), list, str, int, float, bool, None -- exact types,
    so numpy scalars/arrays, tuples, sets and custom objects are refused, and nesting (also cycles) is bounded."""
    stack = [(m, "top level", 0)]
    while stack:
        v, top, depth = stack.pop()
        if depth > MAX_JSON_DEPTH:
            _bad(path, short_repr(top), f"nests deeper than {MAX_JSON_DEPTH} levels; not a JSON manifest")
        t = type(v)
        if t is dict:
            for k, x in v.items():
                if type(k) is not str:
                    _bad(path, short_repr(top), f"has key {short_repr(k)}; JSON object keys are strings")
                stack.append((x, k if depth == 0 else top, depth + 1))
        elif t is list:
            stack.extend((x, top, depth + 1) for x in v)
        elif t not in (str, int, float, bool, type(None)):
            _bad(path, short_repr(top), f"contains a {t.__name__}, which is not a JSON value")


def _path_problem(p):
    """Why a manifest-recorded relative path cannot be used, or None. Checked before any filesystem call."""
    if "\0" in p:
        return "contains a NUL byte"
    try:
        p.encode("utf-8")
    except UnicodeEncodeError:                   # lone surrogates ("\ud800" is valid JSON)
        return "is not valid UTF-8 text"
    return None


def _inside(base, rel, field, where):
    """realpath of rel joined to base; ArtifactError unless it stays inside base."""
    if _path_problem(rel):
        raise ArtifactError(f"{field} {short_repr(rel)} {_path_problem(rel)}")
    try:
        root = os.path.realpath(base)
        path = os.path.realpath(os.path.join(root, rel))
    except ValueError as x:                      # includes UnicodeError; defence in depth after _path_problem
        raise ArtifactError(f"{field} {short_repr(rel)} is not a usable path: {type(x).__name__}") from x
    if os.path.commonpath([root, path]) != root:
        raise ArtifactError(f"{field} {short_repr(rel)} points outside {where}")
    return path


def _positive_number(v, integer=False):
    """int (or float unless integer) in (0, NUM_MAX], finite; huge ints are rejected before any float arithmetic."""
    if isinstance(v, bool) or not isinstance(v, int if integer else (int, float)):
        return False
    try:
        x = float(v)
    except OverflowError:
        return False
    return math.isfinite(x) and 0 < x <= NUM_MAX


def _str_list(v):
    return isinstance(v, list) and len(v) > 0 and all(isinstance(x, str) and x for x in v) and len(set(v)) == len(v)


def check_config_types(m, path="manifest"):
    """Prediction-critical fields must have the right type and content; nothing is defaulted (fail closed). Expects
    the structure check_manifest() has verified."""
    c, f = m["config"], m["config"]["features"]
    if not _model_id_ok(m["model_id"]):
        _bad(path, "model_id", f"must be a model identity like 'name_v1' of at most {MAX_MODEL_ID} characters, "
                               f"got {short_repr(m['model_id'])}")
    if c["targets"] != PREDICTION_TARGETS:
        _bad(path, "config.targets", f"must be {PREDICTION_TARGETS}, got {short_repr(c['targets'])}")
    if not (isinstance(c["candidate"], str) and c["candidate"]):
        _bad(path, "config.candidate", "must be a non-empty string")
    if not isinstance(c["sources"], dict):
        _bad(path, "config.sources", "must be a mapping")
    if not _positive_number(c["bin_s"], integer=True):
        _bad(path, "config.bin_s", f"must be a positive integer number of seconds, got {short_repr(c['bin_s'])}")
    for field, v in (("config.features.secs_since_last_cap_s", f["secs_since_last_cap_s"]),
                     ("config.features.recency_cap_s", f["recency_cap_s"])):
        if not _positive_number(v, integer=True):           # both caps are integers in the training configs
            _bad(path, field, f"must be a positive integer number of seconds, got {short_repr(v)}")
    if not _positive_number(c["vocabulary"]["min_train_scenarios"], integer=True):
        _bad(path, "config.vocabulary.min_train_scenarios", "must be a positive integer")
    w = f["windows_s"]
    if isinstance(w, list) and len(w) > MAX_WINDOWS:
        _bad(path, "config.features.windows_s", f"lists {len(w)} windows; at most {MAX_WINDOWS} windows are supported")
    if not (isinstance(w, list) and w and all(isinstance(x, int) and not isinstance(x, bool) and x > 0 for x in w)
            and len(set(w)) == len(w)):
        _bad(path, "config.features.windows_s", f"must be a non-empty list of distinct positive integers, got {short_repr(w)}")
    for i, x in enumerate(w):                   # exact integer arithmetic: no rounding, no overflow
        if x % c["bin_s"]:
            _bad(path, f"config.features.windows_s[{i}]", f"must be a multiple of bin_s={c['bin_s']}")
        if x // c["bin_s"] > MAX_WINDOW_BINS:
            _bad(path, f"config.features.windows_s[{i}]", f"spans more than {MAX_WINDOW_BINS} bins")
    for t in PREDICTION_TARGETS:
        if not _str_list(c["classes"][t]):
            _bad(path, f"config.classes.{t}", "must be a non-empty list of distinct non-empty strings")
    if not (isinstance(m["code"]["git_commit"], str) and GIT_COMMIT.fullmatch(m["code"]["git_commit"])):
        _bad(path, "code.git_commit", f"must be a commit id of 1-64 characters [0-9A-Za-z._-], "
                                      f"got {short_repr(m['code']['git_commit'])}")
    if not isinstance(m["code"]["source_sha256"], dict):
        _bad(path, "code.source_sha256", "must be a mapping")
    for name, e in m["models"].items():
        n = short_repr(name)
        if not (isinstance(e["file"], str) and e["file"]):
            _bad(path, f"models.{n}.file", "must be a non-empty string")
        if _path_problem(e["file"]):
            _bad(path, f"models.{n}.file", f"{short_repr(e['file'])} {_path_problem(e['file'])}")
        if not (isinstance(e["train_scenarios"], list) and all(isinstance(x, str) for x in e["train_scenarios"])):
            _bad(path, f"models.{n}.train_scenarios", "must be a list of strings")
        if e["held_out"] is not None and not isinstance(e["held_out"], str):
            _bad(path, f"models.{n}.held_out", "must be null or a string")
        if not isinstance(e["classes"], dict) or sorted(e["classes"]) != sorted(PREDICTION_TARGETS):
            _bad(path, f"models.{n}.classes", f"must map exactly the targets {PREDICTION_TARGETS}")


def count_windows(bin_s, windows_s):
    """{width_s: column prefix} of every count window, taken from features_at itself: one probe alert sits in each
    of the last k_max bins, so window k's nonempty_bins value is k (window_bins is the shared training helper).
    Callers validate windows first (integer multiples of bin_s, at most MAX_WINDOW_BINS bins, MAX_WINDOWS windows);
    that rule is deliberately stricter than training's window_bins, which would round other windows to whole bins."""
    ks = window_bins(bin_s, windows_s)
    tau, n = 0.0, max(ks)
    probe = pd.DataFrame({"t": [tau - (j + 0.5) * bin_s for j in range(n)], "source": SOURCES[0],
                          "alert_type": "probe", "host_role": "probe"})
    f = features_at(probe, [tau], bin_s, windows_s, 1.0)
    f = f[f.feature.str.endswith("|nonempty_bins")]
    out = {int(round(v)) * bin_s: name.rsplit("|", 1)[0] for name, v in zip(f.feature, f.value)}   # v == k
    if sorted(out) != sorted(k * bin_s for k in ks):
        raise ArtifactError(f"could not derive count windows for bin_s={bin_s}, windows_s={short_repr(windows_s)}")
    return {w: out[w] for w in sorted(out)}


def _verified_source(c, name):
    """Bytes of the config file config.sources[name] recorded at training time, after checking its SHA-256."""
    e = c["sources"].get(name)
    if not (isinstance(e, dict) and isinstance(e.get("path"), str) and isinstance(e.get("sha256"), str)
            and re.fullmatch(r"[0-9a-f]{64}", e["sha256"])):
        raise ArtifactError(f"config.sources.{name} must record the training-time path and sha256 of that config file")
    path = _inside(ROOT, e["path"], f"config.sources.{name}.path", "the project")
    h, blocks, size = hashlib.sha256(), [], 0
    try:
        with open(path, "rb") as fh:                         # streamed in 64 KiB blocks, never past the size limit
            for block in iter(lambda: fh.read(1 << 16), b""):
                size += len(block)
                if size > MAX_CONFIG_BYTES:
                    raise ArtifactError(f"config.sources.{name} file {short_repr(e['path'])} is larger than "
                                        f"MAX_CONFIG_BYTES={MAX_CONFIG_BYTES}; it cannot be a training-time config file")
                h.update(block)
                blocks.append(block)
    except OSError as x:
        raise ArtifactError(f"cannot read config.sources.{name} file {short_repr(e['path'])}: {type(x).__name__}") from x
    if h.hexdigest() != e["sha256"]:
        raise ArtifactError(f"{short_repr(e['path'])} differs from the training-time file recorded in config.sources.{name}")
    return b"".join(blocks), e["path"]


class _StrictLoader(yaml.SafeLoader):
    """yaml.SafeLoader that refuses a repeated mapping key instead of silently keeping the last value."""

    def construct_mapping(self, node, deep=False):
        seen = set()
        for k, _ in node.value:
            if k.tag == "tag:yaml.org,2002:merge":
                continue
            key = self.construct_object(k, deep=deep)
            if key in seen:
                raise yaml.constructor.ConstructorError(None, None, f"duplicate key {short_repr(key)}", k.start_mark)
            seen.add(key)
        return super().construct_mapping(node, deep)


def load_yaml_strict(data):
    return yaml.load(data, Loader=_StrictLoader)


def check_cap_provenance(m):
    """Both feature caps must equal the values in the exact config files this model set was trained with: each file's
    current SHA-256 must equal the hash recorded in manifest config.sources at training time, and the cap is then read
    from that verified file -- secs_since_last_cap_s from pipeline.yaml (Phase 3C's run_info.json does not record it),
    recency_cap_s from phase3c.yaml for config.candidate. A missing, malformed or mismatched hash is an error; there is
    no fallback to current configuration. The model object stores neither cap, so this is their only guard.

    Consequence: any byte change to configs/pipeline.yaml or configs/phase3c.yaml, including comments or whitespace,
    changes its hash and makes this model set unloadable (fail closed). Restore the training-time file (git) or retrain;
    never edit the manifest hash to match."""
    c = m["config"]
    for key, (name, get) in CAP_SOURCES.items():
        data, rel = _verified_source(c, name)
        try:
            v = get(load_yaml_strict(data), c)
        # ValueError: bad timestamp/float, int-string limit; ArithmeticError: base-60 float overflow;
        # RecursionError: deeply nested YAML
        except (yaml.YAMLError, KeyError, TypeError, ValueError, ArithmeticError, RecursionError) as x:
            raise ArtifactError(f"cannot read {key} from the hash-verified {short_repr(rel)}: {type(x).__name__}: "
                                f"{short_repr(str(x))}") from x
        have = c["features"][key]
        if isinstance(v, bool) or not isinstance(v, int) or have != v:
            raise ArtifactError(f"config.features.{key}={short_repr(have)} differs from {short_repr(v)} pinned by the "
                                f"hash-verified training-time {short_repr(rel)}")


def check_model_config(model, m):
    """The manifest config must describe the model: both target forests, the same count windows as its feature
    columns, the same class sets as its forests (config lists may be in chain order), and caps from the verified
    training configs. Every model, including each fold model, must contain every class of the prediction contract;
    a fold whose training data lacked a class is refused rather than silently narrowed. Since the trainer loads every
    staged model through load_model() before promoting the set, a violating model set is never accepted."""
    c = m["config"]                             # check_model_internals() has verified both target forests
    want = set(count_windows(c["bin_s"], c["features"]["windows_s"]).values())
    have = {col.split("|", 1)[0] for col in model.ft.columns if col.startswith("c:w")}
    if want != have:
        raise ArtifactError(f"manifest windows {short_repr(sorted(want))} (bin_s={c['bin_s']}, windows_s="
                            f"{short_repr(c['features']['windows_s'])}) do not match the model's feature columns "
                            f"{short_repr(sorted(have))}")
    for t, rf in model.rf.items():
        if set(c["classes"][t]) != {str(x) for x in rf.classes_}:
            raise ArtifactError(f"config.classes.{t} {short_repr(c['classes'][t])} does not match the {t} forest's "
                                f"classes {short_repr([str(x) for x in rf.classes_])}: every model, including each fold "
                                "model, must contain exactly the classes of the prediction contract")
    check_cap_provenance(m)


def check_model(model, m, name):
    """The model object must be the one manifest entry `name` describes. Shared by load_model() and Predictor()."""
    if not isinstance(name, str) or name not in m["models"]:
        raise ArtifactError(f"unknown model name {short_repr(name)}; the manifest has {short_repr(sorted(m['models']))}")
    e = m["models"][name]
    if name != ("final" if e["held_out"] is None else f"fold:{e['held_out']}"):
        raise ArtifactError(f"model name {short_repr(name)} does not match its held_out {short_repr(e['held_out'])}")
    if type(model) is not RandomForest:
        raise ArtifactError(f"expected a RandomForest model, got {type(model).__name__}")
    check_model_internals(model)
    cols, train = model.ft.columns, model.ft.train_scenarios
    if columns_sha256(cols) != e["feature_columns_sha256"] or len(cols) != e["n_features"]:
        raise ArtifactError(f"feature schema of model {short_repr(name)} differs from the manifest")
    check_model_config(model, m)
    for t, rf in model.rf.items():
        if [str(c) for c in rf.classes_] != e["classes"].get(t) or rf.n_features_in_ != e["n_features"]:
            raise ArtifactError(f"{t} forest of model {short_repr(name)} disagrees with the manifest (classes or feature count)")
    if e["held_out"] is not None and e["held_out"] in train:
        raise ArtifactError(f"fold model {short_repr(name)} was trained on {short_repr(e['held_out'])}, its held-out scenario")
    listed = e["train_scenarios"]
    if len(set(listed)) != len(listed) or set(listed) != train:
        raise ArtifactError(f"model {short_repr(name)} was trained on {short_repr(sorted(train))}, but its manifest entry "
                            f"lists train_scenarios {short_repr(listed)}")


def check_model_internals(model):
    """The fitted parts of a RandomForest object that prediction uses, checked before any of them is read, so a damaged
    or hand-built object fails with ArtifactError instead of a stray AttributeError/TypeError -- or silently."""
    ft, rf = getattr(model, "ft", None), getattr(model, "rf", None)
    if type(ft) is not FoldTransformer:
        raise ArtifactError(f"RandomForest object is incomplete: transformer is {type(ft).__name__}, not a fitted FoldTransformer")
    cols, index, train = (getattr(ft, k, None) for k in ("columns", "index", "train_scenarios"))
    if not (isinstance(cols, list) and all(isinstance(c, str) for c in cols) and len(set(cols)) == len(cols)):
        raise ArtifactError("model feature columns must be a list of distinct strings")
    if not isinstance(index, dict) or index != {c: j for j, c in enumerate(cols)}:  # transform() places features by it
        raise ArtifactError("model feature index does not map every feature column to its own position")
    if not (isinstance(train, set) and all(isinstance(s, str) for s in train)):
        raise ArtifactError("model transformer train_scenarios must be a set of scenario names")
    if not isinstance(rf, dict) or set(rf) != set(PREDICTION_TARGETS):
        raise ArtifactError(f"model has forests {short_repr(list(rf) if isinstance(rf, dict) else rf)}; "
                            f"the prediction contract needs {PREDICTION_TARGETS}")
    _own_methods(model, "model")
    _own_methods(ft, "transformer")
    for t in PREDICTION_TARGETS:
        _check_forest(t, rf[t])


def _int(v):
    return isinstance(v, (int, np.integer)) and not isinstance(v, bool)


def _own_methods(obj, what):
    """An instance attribute must not shadow a method of the class (e.g. ft.transform = None)."""
    for k in getattr(obj, "__dict__", {}):
        if callable(getattr(type(obj), k, None)):
            raise ArtifactError(f"{what} attribute {short_repr(k)} overrides the method of {type(obj).__name__}")


def _check_forest(t, f):
    """What RandomForestClassifier.predict_proba reads: classes, counts, n_jobs and every tree."""
    if type(f) is not RandomForestClassifier:
        raise ArtifactError(f"{t} forest is {type(f).__name__}, not a RandomForestClassifier")
    _own_methods(f, f"{t} forest")
    g = lambda k: getattr(f, k, None)
    cl = g("classes_")
    if not (isinstance(cl, np.ndarray) and cl.ndim == 1 and cl.size and all(isinstance(x, str) for x in cl)
            and all(a < b for a, b in zip(cl[:-1], cl[1:]))):     # predict_proba columns follow sorted classes_
        raise ArtifactError(f"{t} forest classes_ must be a non-empty, strictly sorted 1-d array of class names")
    n, k, est = g("n_features_in_"), len(cl), g("estimators_")
    if not (_int(n) and n > 0):
        raise ArtifactError(f"{t} forest n_features_in_ must be a positive integer")
    if not (_int(g("n_classes_")) and g("n_classes_") == k):
        raise ArtifactError(f"{t} forest n_classes_ must equal len(classes_) = {k}")
    if not (_int(g("n_outputs_")) and g("n_outputs_") == 1):
        raise ArtifactError(f"{t} forest n_outputs_ must be 1 (one target per forest)")
    if not hasattr(f, "n_jobs") or not (f.n_jobs is None or (_int(f.n_jobs) and f.n_jobs != 0)):
        raise ArtifactError(f"{t} forest n_jobs must be None or a non-zero integer")
    if not (_int(g("verbose")) and g("verbose") >= 0):
        raise ArtifactError(f"{t} forest verbose must be a non-negative integer")
    if type(g("estimator")) is not DecisionTreeClassifier:
        raise ArtifactError(f"{t} forest estimator must be a DecisionTreeClassifier")
    if not (isinstance(g("criterion"), str) and g("criterion") in ("gini", "entropy", "log_loss")):
        raise ArtifactError(f"{t} forest criterion must be 'gini', 'entropy' or 'log_loss'")
    if not (isinstance(est, list) and est):
        raise ArtifactError(f"{t} forest estimators_ must be a non-empty list of trees")
    if not (_int(g("n_estimators")) and g("n_estimators") == len(est)):
        raise ArtifactError(f"{t} forest n_estimators must equal len(estimators_) = {len(est)}")
    for i, e in enumerate(est):
        _check_tree(f"{t} forest estimators_[{i}]", e, n, k)


def _check_tree(w, e, n, k):
    """A fitted single-output tree whose structure agrees with its forest (n features, k classes), with every node
    and feature index in range -- the compiled tree code does not check them at prediction time."""
    if type(e) is not DecisionTreeClassifier:
        raise ArtifactError(f"{w} is {type(e).__name__}, not a DecisionTreeClassifier")
    _own_methods(e, w)
    tr = getattr(e, "tree_", None)
    if type(tr) is not Tree:
        raise ArtifactError(f"{w} is not fitted (no tree_)")
    if not (_int(getattr(e, "n_features_in_", None)) and e.n_features_in_ == n):
        raise ArtifactError(f"{w} n_features_in_ disagrees with its forest ({n})")
    nc, no = getattr(e, "n_classes_", None), getattr(e, "n_outputs_", None)
    if not (_int(nc) and nc == k and _int(no) and no == 1):
        raise ArtifactError(f"{w} n_classes_ or n_outputs_ disagrees with its forest ({k} classes, 1 output)")
    if tr.n_features != n or tr.n_outputs != 1 or list(tr.n_classes) != [k] or tr.value.shape[1:] != (1, k):
        raise ArtifactError(f"{w}.tree_ does not match its tree (n_features, n_outputs or n_classes)")
    c, left, right, feat = tr.node_count, tr.children_left, tr.children_right, tr.feature
    split = left != -1
    parent = np.flatnonzero(split)
    if not (c > 0 and len(left) == len(right) == len(feat) == tr.value.shape[0] == c
            and (right[~split] == -1).all()
            # children come after their parent (depth-first build), so the node graph has no loop
            and ((left[split] > parent) & (left[split] < c) & (right[split] > parent) & (right[split] < c)).all()
            and ((feat[split] >= 0) & (feat[split] < n)).all()):
        raise ArtifactError(f"{w}.tree_ is corrupt (node or feature index out of range, or a loop)")
    v = tr.value
    if not (np.isfinite(v).all() and (v >= 0).all() and (v <= 1).all()):   # class fractions; summed into vote shares
        raise ArtifactError(f"{w}.tree_ values must be finite class fractions in [0, 1]")


def validate(model, m, name):
    """Everything load_model() checks after unpickling; Predictor() runs the same function."""
    check_manifest(m)
    check_model(model, m, name)


def check_packages(manifest):
    """Pickled trees are only guaranteed loadable by the same scikit-learn; their arrays need a compatible numpy."""
    now, was = package_versions(), manifest["packages"]
    if was.get("scikit_learn") != now["scikit_learn"]:
        raise ArtifactError(f"scikit_learn {now['scikit_learn']} differs from training version "
                            f"{short_repr(was.get('scikit_learn'))}; retrain the model set in this environment instead")
    if not isinstance(was.get("numpy"), str) or was["numpy"].split(".")[0] != now["numpy"].split(".")[0]:
        raise ArtifactError(f"numpy {now['numpy']} has a different major version than training "
                            f"({short_repr(was.get('numpy'))})")


def load_model(model_id, fold=None, models_dir=MODELS_DIR, require_verified=True):
    """(RandomForest, manifest). fold=None -> final model; fold=<scenario> -> the LOSO model that never saw it.
    require_verified=False is only for the trainer, which loads its staged models before replay verification."""
    m = load_manifest(model_id, models_dir, require_verified)
    check_packages(m)
    name = "final" if fold is None else f"fold:{fold}"
    if name not in m["models"]:
        raise ArtifactError(f"model {short_repr(name)} not in manifest of {model_id!r} (have {short_repr(sorted(m['models']))})")
    e = m["models"][name]
    d = model_dir_for(model_id, models_dir)
    path = _inside(d, e["file"], "manifest file", short_repr(os.path.realpath(d)))
    if not os.path.isfile(path):
        raise ArtifactError(f"model file missing: {short_repr(path)}")
    try:
        digest = sha256_file(path)
    except OSError as x:
        raise ArtifactError(f"cannot read model file {short_repr(path)}: {type(x).__name__}") from x
    if digest != e["sha256"]:
        raise ArtifactError(f"SHA-256 mismatch for {short_repr(path)}: file is not the one recorded in the manifest")
    model = joblib.load(path)                      # safe only because the hash matched the project's own manifest
    check_model(model, m, name)
    return model, m
