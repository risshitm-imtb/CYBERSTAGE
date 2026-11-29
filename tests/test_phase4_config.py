"""Stage 4.1: the effective final-model configuration is exactly Phase 3C candidate B, and bad configs fail clearly."""
import json
import os

import numpy as np
import pandas as pd
import pytest
import yaml

from src.data.labels import ROOT, load_config
from src.models import random_forest as rfmod
from src.predict.config import FINAL_CONFIG, ConfigError, final_inputs, load_final_config
from tests.test_phase3 import toy_ctx

EFF = load_final_config()
CFG = load_config()
MCFG = yaml.safe_load(open(os.path.join(ROOT, "configs", "models.yaml")))
CCFG = yaml.safe_load(open(os.path.join(ROOT, "configs", "phase3c.yaml")))
RUN_3C = json.load(open(os.path.join(ROOT, "results", "phase3c", "run_info.json")))


def test_identity_and_candidate():
    assert EFF["model_id"] == "rf_recency_v1"
    assert EFF["model"] == "random_forest" and EFF["candidate"] == "B_recency"
    sel = pd.read_csv(os.path.join(ROOT, "results", "phase3c", "selection.csv"))
    assert len(sel) == 8 and set(sel.selected) == {EFF["candidate"]}     # nested selection chose B in every fold


def test_rf_hyperparameters_and_seed_match_phase3c_run():
    assert EFF["rf_params"] == MCFG["models"]["random_forest"] == RUN_3C["rf_params"]
    assert EFF["rf_params"] == {"n_estimators": 500, "max_features": "sqrt", "min_samples_leaf": 1,
                                "class_weight": "balanced", "n_jobs": -1}
    assert EFF["seed"] == MCFG["seed"] == RUN_3C["seed"] == 20261129


def test_bin_size_windows_and_recency_horizon():
    assert EFF["bin_s"] == RUN_3C["bin_s"] == CFG["bins"]["primary_s"] == 10
    assert EFF["features"]["windows_s"] == CFG["features"]["windows_s"] == [10, 60, 300, 900]
    assert EFF["features"]["secs_since_last_cap_s"] == CFG["features"]["secs_since_last_cap_s"] == 3600
    rc = EFF["features"]["recency_cap_s"]
    assert rc == CCFG["candidates"]["B_recency"]["recency_cap_s"] == RUN_3C["phase3c_config"]["candidates"]["B_recency"]["recency_cap_s"]
    assert rc == 7200


def test_vocabulary_policy_classes_and_scenarios():
    assert EFF["vocabulary"] == {"min_train_scenarios": CFG["folds"]["min_train_scenarios"]} == {"min_train_scenarios": 2}
    assert EFF["targets"] == ["next_action", "next_stage"]
    assert EFF["classes"] == MCFG["classes"] == {   # pinned: run_info.json does not record the class lists
        "next_action": ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                        "privilege_escalation", "END"],
        "next_stage": ["INITIAL_ACCESS", "CREDENTIAL_ACCESS", "EXECUTION", "PRIV_ESC", "END"]}
    assert EFF["train_scenarios"] == EFF["scenarios"] == CFG["scenarios"] and len(EFF["scenarios"]) == 8
    assert EFF["fold_models"] == "loso"


def test_boundary_policy_matches_rf_training(monkeypatch):
    """RF.fit (the Phase 3/3C trainer) uses every training sample, boundary bins included."""
    assert EFF["train_on_boundary_samples"] is True
    ctx = toy_ctx()
    ctx["samples"]["is_boundary"] = np.arange(len(ctx["samples"])) % 3 == 0
    seen = []
    orig = rfmod.RandomForestClassifier.fit
    monkeypatch.setattr(rfmod.RandomForestClassifier, "fit", lambda self, X, y: seen.append(len(y)) or orig(self, X, y))
    train = ["s1", "s2", "s3"]
    rfmod.RandomForest(0, n_estimators=5).fit(ctx, train)
    s = ctx["samples"][ctx["samples"].scenario.isin(train)]
    assert s.is_boundary.any() and seen == [len(s), len(s)]


def test_sources_are_hashed():
    assert set(EFF["sources"]) == {"final_model", "pipeline", "models", "phase3c"}
    assert all(len(v["sha256"]) == 64 for v in EFF["sources"].values())


def write(tmp_path, base=None, **changes):
    f = yaml.safe_load(open(FINAL_CONFIG)) if base is None else base
    f.update(changes)
    p = tmp_path / "final.yaml"
    p.write_text(yaml.safe_dump(f))
    return str(p)


REFS = yaml.safe_load(open(FINAL_CONFIG))["references"]


@pytest.mark.parametrize("changes, message", [
    ({"candidate": "C_missing"}, "candidate 'C_missing' not in"),
    ({"model": "hmm"}, "only the Phase 3C-validated model"),
    ({"model_id": "Final Model"}, "model_id must look like"),
    ({"train_scenarios": ["fox", "atlantis"]}, "train_scenarios must be"),
    ({"train_scenarios": ["fox", "harrison"]}, "train_scenarios must be"),
    ({"targets": ["next_host"]}, "targets must be"),
    ({"targets": ["next_action"]}, "targets must be"),     # RandomForest always fits both targets
    ({"fold_models": "kfold"}, "fold_models must be"),
    ({"fold_models": "none"}, "fold_models must be"),
    ({"candidate": "A_original"}, "not the Phase 3C nested-selected candidate"),
    ({"references": ["pipeline", "models", "phase3c"]}, "references must be exactly"),
    ({"train_on_boundary_samples": False}, "train_on_boundary_samples must be true"),
    ({"references": {**REFS, "models": "configs/nope.yaml"}}, "reference 'models' not found"),
    ({"references": {"pipeline": REFS["pipeline"]}}, "references must be exactly"),
    ({"extra_knob": 1}, "unknown keys ['extra_knob']"),
])
def test_invalid_configs_fail_clearly(tmp_path, changes, message):
    with pytest.raises(ConfigError) as e:
        load_final_config(write(tmp_path, **changes))
    assert message in str(e.value)


def test_missing_key_and_missing_file(tmp_path):
    f = yaml.safe_load(open(FINAL_CONFIG))
    del f["candidate"]
    with pytest.raises(ConfigError, match="missing keys \\['candidate'\\]"):
        load_final_config(write(tmp_path, base=f))
    with pytest.raises(ConfigError, match="not found"):
        load_final_config(str(tmp_path / "absent.yaml"))


def test_bin_size_mismatch_between_references_fails(tmp_path):
    m = dict(MCFG, bin_s=60)
    (tmp_path / "models.yaml").write_text(yaml.safe_dump(m))
    with pytest.raises(ConfigError, match="bin size mismatch"):
        load_final_config(write(tmp_path, references={**REFS, "models": str(tmp_path / "models.yaml")}))


def test_edited_hyperparameter_disagrees_with_phase3c_run(tmp_path):
    m = yaml.safe_load(open(os.path.join(ROOT, "configs", "models.yaml")))
    m["models"]["random_forest"]["n_estimators"] = 300
    (tmp_path / "models.yaml").write_text(yaml.safe_dump(m))
    with pytest.raises(ConfigError, match="differs from the Phase 3C run"):
        load_final_config(write(tmp_path, references={**REFS, "models": str(tmp_path / "models.yaml")}))


def test_malformed_reference_raises_config_error(tmp_path):
    m = yaml.safe_load(open(os.path.join(ROOT, "configs", "models.yaml")))
    del m["classes"]
    (tmp_path / "models.yaml").write_text(yaml.safe_dump(m))
    with pytest.raises(ConfigError, match="malformed reference"):
        load_final_config(write(tmp_path, references={**REFS, "models": str(tmp_path / "models.yaml")}))


def test_final_inputs_come_from_the_referenced_files(tmp_path):
    """Downstream training must use the dicts parsed from `references`, not the default config paths."""
    (tmp_path / "models.yaml").write_text(open(os.path.join(ROOT, "configs", "models.yaml")).read())
    eff, cfg, mcfg = final_inputs(write(tmp_path, references={**REFS, "models": str(tmp_path / "models.yaml")}))
    assert eff["sources"]["models"]["path"] == str(tmp_path / "models.yaml")   # outside ROOT: stored absolute
    assert mcfg == MCFG and cfg == CFG and eff == {**EFF, "sources": eff["sources"]}
