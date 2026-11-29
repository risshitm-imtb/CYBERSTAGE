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
import hashlib
import json
import os
import re

import joblib

from src.data.labels import ROOT
from src.models.random_forest import RandomForest

MODELS_DIR = os.path.join(ROOT, "models")
MODEL_ID = re.compile(r"[a-z0-9_]+_v[0-9]+")
MANIFEST_KEYS = {"manifest_version", "model_id", "created_utc", "status", "code", "config", "data", "training",
                 "packages", "models", "replay_verification", "expected_performance"}
MODEL_KEYS = {"file", "sha256", "size_bytes", "kind", "held_out", "train_scenarios", "n_train_samples",
              "n_features", "feature_columns_sha256", "classes", "fit_seconds"}


class ArtifactError(RuntimeError):
    pass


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


def model_dir_for(model_id, models_dir=MODELS_DIR):
    if not isinstance(model_id, str) or not MODEL_ID.fullmatch(model_id):
        raise ArtifactError(f"invalid model id {model_id!r}")
    return os.path.join(models_dir, model_id)


def load_manifest(model_id, models_dir=MODELS_DIR, require_verified=True):
    d = model_dir_for(model_id, models_dir)
    path = os.path.join(d, "manifest.json")
    if not os.path.isfile(path):
        raise ArtifactError(f"no manifest for model {model_id!r} in {models_dir}")
    with open(path) as fh:
        m = json.load(fh)
    missing = MANIFEST_KEYS - set(m) if isinstance(m, dict) else MANIFEST_KEYS
    if missing:
        raise ArtifactError(f"manifest {path} incomplete: missing {sorted(missing)}")
    if m["model_id"] != model_id:
        raise ArtifactError(f"manifest model_id {m['model_id']!r} does not match directory {model_id!r}")
    if require_verified and m["status"] != "verified":
        raise ArtifactError(f"model set {model_id!r} is not verified (status {m['status']!r})")
    if not isinstance(m["models"], dict) or not isinstance(m["packages"], dict):
        raise ArtifactError(f"manifest {path} malformed: 'models' and 'packages' must be mappings")
    for name, e in m["models"].items():
        if not isinstance(e, dict) or MODEL_KEYS - set(e):
            raise ArtifactError(f"manifest entry {name!r} missing {sorted(MODEL_KEYS - set(e) if isinstance(e, dict) else MODEL_KEYS)}")
    return m


def check_packages(manifest):
    """Pickled trees are only guaranteed loadable by the same scikit-learn; their arrays need a compatible numpy."""
    now, was = package_versions(), manifest["packages"]
    if was.get("scikit_learn") != now["scikit_learn"]:
        raise ArtifactError(f"scikit_learn {now['scikit_learn']} differs from training version {was.get('scikit_learn')}; "
                            "retrain the model set in this environment instead of loading it")
    if str(was.get("numpy", "")).split(".")[0] != now["numpy"].split(".")[0]:
        raise ArtifactError(f"numpy {now['numpy']} has a different major version than training ({was.get('numpy')})")


def load_model(model_id, fold=None, models_dir=MODELS_DIR, require_verified=True):
    """(RandomForest, manifest). fold=None -> final model; fold=<scenario> -> the LOSO model that never saw it.
    require_verified=False is only for the trainer, which loads its staged models before replay verification."""
    m = load_manifest(model_id, models_dir, require_verified)
    check_packages(m)
    name = "final" if fold is None else f"fold:{fold}"
    if name not in m["models"]:
        raise ArtifactError(f"model {name!r} not in manifest of {model_id!r} (have {sorted(m['models'])})")
    e = m["models"][name]
    d = os.path.realpath(model_dir_for(model_id, models_dir))
    path = os.path.realpath(os.path.join(d, e["file"]))
    if os.path.commonpath([d, path]) != d:
        raise ArtifactError(f"manifest file {e['file']!r} points outside {d}")
    if not os.path.isfile(path):
        raise ArtifactError(f"model file missing: {path}")
    if sha256_file(path) != e["sha256"]:
        raise ArtifactError(f"SHA-256 mismatch for {path}: file is not the one recorded in the manifest")
    model = joblib.load(path)                      # safe only because the hash matched the project's own manifest
    if type(model) is not RandomForest:
        raise ArtifactError(f"{path} holds {type(model).__name__}, expected RandomForest")
    if columns_sha256(model.ft.columns) != e["feature_columns_sha256"] or len(model.ft.columns) != e["n_features"]:
        raise ArtifactError(f"feature schema of {path} differs from the manifest")
    for t, rf in model.rf.items():
        if [str(c) for c in rf.classes_] != e["classes"].get(t) or rf.n_features_in_ != e["n_features"]:
            raise ArtifactError(f"{t} forest in {path} disagrees with the manifest (classes or feature count)")
    if fold is not None and fold in model.ft.train_scenarios:
        raise ArtifactError(f"fold model for {fold!r} was trained on {fold!r}")
    return model, m
