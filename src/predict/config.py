"""Phase 4 final-model configuration: resolves configs/final_model.yaml against the validated Phase 2/3/3C configs.

The final file only names references and keys; every effective value (seed, RF parameters, windows, recency horizon,
bin size, vocabulary rule, classes) is read from the file that already defined it. What the Phase 3C run recorded is
then checked against it: the candidate must be the one selection.csv selected, and rf_params, seed, bin_s and the
candidate's recency_cap_s must equal results/phase3c/run_info.json. The windows (windows_s), secs_since_last_cap_s,
min_train_scenarios and the class lists are not recorded in run_info.json and are not checked against the run; they
come from configs/pipeline.yaml and configs/models.yaml, whose SHA-256 hashes are recorded in config.sources.

Downstream code (training, manifest) must call final_inputs() and use the returned cfg / mcfg dicts, never re-read
the default config paths: that is what ties the manifest's source hashes to the files actually used.
"""
import hashlib
import json
import os
import re

import pandas as pd
import yaml

from src.data.labels import ROOT, load_config

FINAL_CONFIG = os.path.join(ROOT, "configs", "final_model.yaml")
PHASE3C_RESULTS = os.path.join(ROOT, "results", "phase3c")
REQUIRED = {"model_id", "references", "model", "candidate", "targets", "train_scenarios", "fold_models",
            "train_on_boundary_samples"}
REFERENCES = {"pipeline", "models", "phase3c"}
# Only the validated values are accepted; each key documents the decision rather than offering an option.
PINNED = {"model": "random_forest", "targets": ["next_action", "next_stage"],   # RandomForest always fits both
          "train_scenarios": "all", "fold_models": "loso", "train_on_boundary_samples": True}


class ConfigError(ValueError):
    pass


def _sha256(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def _yaml(path):
    with open(path) as fh:
        return yaml.safe_load(fh)


def _shown(p):
    """Path as stored in the manifest: relative inside the project, absolute outside it."""
    r = os.path.relpath(p, ROOT)
    return p if r.startswith("..") else r


def final_inputs(path=FINAL_CONFIG):
    """(effective config, pipeline cfg, models mcfg) parsed from the referenced files. Raises ConfigError."""
    if not os.path.isfile(path):
        raise ConfigError(f"final model config not found: {path}")
    f = _yaml(path)
    if not isinstance(f, dict) or set(f) != REQUIRED:
        keys = set(f) if isinstance(f, dict) else set()
        raise ConfigError(f"{path}: missing keys {sorted(REQUIRED - keys)}, unknown keys {sorted(keys - REQUIRED)}")
    if not isinstance(f["model_id"], str) or not re.fullmatch(r"[a-z0-9_]+_v[0-9]+", f["model_id"]):
        raise ConfigError(f"model_id must look like 'name_v1' (lowercase, versioned), got {f['model_id']!r}")
    refs = f["references"]
    if not isinstance(refs, dict) or set(refs) != REFERENCES:
        raise ConfigError(f"references must be exactly a mapping of {sorted(REFERENCES)}, got {refs!r}")
    paths = {k: os.path.join(ROOT, v) for k, v in refs.items()}
    for k, p in paths.items():
        if not os.path.isfile(p):
            raise ConfigError(f"reference '{k}' not found: {p}")
    if f["model"] != PINNED["model"]:
        raise ConfigError(f"only the Phase 3C-validated model 'random_forest' is supported, got {f['model']!r}")
    for k in ("targets", "train_scenarios", "fold_models"):
        if f[k] != PINNED[k]:
            raise ConfigError(f"{k} must be {PINNED[k]!r} (the validated Phase 3C setting), got {f[k]!r}")
    if f["train_on_boundary_samples"] is not True:
        raise ConfigError("train_on_boundary_samples must be true: Phase 3/3C trained on boundary bins and excluded "
                          "them only from evaluation; changing this would change the validated method")

    cfg, mcfg, ccfg = load_config(paths["pipeline"]), _yaml(paths["models"]), _yaml(paths["phase3c"])
    try:
        if f["model"] not in mcfg["models"]:
            raise ConfigError(f"model '{f['model']}' not defined in {paths['models']}")
        if f["candidate"] not in ccfg["candidates"]:
            raise ConfigError(f"candidate '{f['candidate']}' not in {paths['phase3c']} (have {sorted(ccfg['candidates'])})")
        if mcfg["bin_s"] != cfg["bins"]["primary_s"]:
            raise ConfigError(f"bin size mismatch: models.yaml bin_s={mcfg['bin_s']}, "
                              f"pipeline.yaml primary_s={cfg['bins']['primary_s']}")
        eff = {
            "model_id": f["model_id"],
            "model": f["model"],
            "candidate": f["candidate"],
            "seed": mcfg["seed"],
            "bin_s": mcfg["bin_s"],
            "rf_params": dict(mcfg["models"][f["model"]]),
            "features": {"windows_s": list(cfg["features"]["windows_s"]),
                         "secs_since_last_cap_s": cfg["features"]["secs_since_last_cap_s"],
                         "recency_cap_s": ccfg["candidates"][f["candidate"]]["recency_cap_s"]},
            "vocabulary": {"min_train_scenarios": cfg["folds"]["min_train_scenarios"]},
            "targets": list(f["targets"]),
            "classes": {t: list(mcfg["classes"][t]) for t in f["targets"]},
            "scenarios": list(cfg["scenarios"]),
            "train_scenarios": list(cfg["scenarios"]),
            "fold_models": f["fold_models"],
            "train_on_boundary_samples": True,
            "sources": {k: {"path": _shown(p), "sha256": _sha256(p)}       # provenance for the Stage 4.3 manifest
                        for k, p in {"final_model": path, **paths}.items()},
        }
    except (KeyError, TypeError) as e:
        raise ConfigError(f"malformed reference config: missing or invalid entry {e}") from e
    _check_against_phase3c_run(eff)
    return eff, cfg, mcfg


def load_final_config(path=FINAL_CONFIG):
    """Effective final-model configuration (JSON-serialisable dict)."""
    return final_inputs(path)[0]


def _check_against_phase3c_run(eff):
    """The final model must be the candidate nested LOSO selected, with the settings that run actually used."""
    sel_path, run_path = (os.path.join(PHASE3C_RESULTS, n) for n in ("selection.csv", "run_info.json"))
    if not (os.path.isfile(sel_path) and os.path.isfile(run_path)):
        raise ConfigError(f"Phase 3C results missing ({PHASE3C_RESULTS}); cannot verify the final configuration")
    selected = set(pd.read_csv(sel_path).selected)
    if selected != {eff["candidate"]}:
        raise ConfigError(f"candidate {eff['candidate']!r} is not the Phase 3C nested-selected candidate {sorted(selected)}")
    with open(run_path) as fh:
        run = json.load(fh)
    used = {"rf_params": run["rf_params"], "seed": run["seed"], "bin_s": run["bin_s"],
            "recency_cap_s": run["phase3c_config"]["candidates"][eff["candidate"]]["recency_cap_s"]}
    have = {"rf_params": eff["rf_params"], "seed": eff["seed"], "bin_s": eff["bin_s"],
            "recency_cap_s": eff["features"]["recency_cap_s"]}
    diff = {k: (have[k], used[k]) for k in used if have[k] != used[k]}
    if diff:
        raise ConfigError(f"effective config differs from the Phase 3C run (have, run): {diff}")
