"""Stage 4.3: final + LOSO fold model training, artifact safety, replay parity and determinism."""
import json
import os
import shutil
import subprocess

import joblib
import numpy as np
import pandas as pd
import pytest

from src.data.labels import ROOT, load_config
from src.predict import artifacts as art
from src.predict import train as tr
from src.predict.config import final_inputs, load_final_config
from src.training import run_phase3 as p3
from tests.test_phase3c import with_checkpoints
from tests.test_phase3 import toy_ctx

TOY = ["s1", "s2", "s3", "s4"]
TOY_CODE = {"git_commit": "toy", "source_sha256": {}}   # load_manifest requires these keys


def toy_eff():
    e = load_final_config()
    return {**e, "model_id": "toy_v1", "scenarios": TOY, "train_scenarios": TOY,
            "rf_params": {**e["rf_params"], "n_estimators": 20},
            "features": {**e["features"], "windows_s": [10, 60]}}          # toy_ctx builds features with [10, 60]


@pytest.fixture
def toy_set(tmp_path):
    ctx, eff = with_checkpoints(toy_ctx()), toy_eff()
    eff["classes"] = {t: sorted(map(str, ctx["samples"][t].unique())) for t in ("next_action", "next_stage")}  # toy labels
    set_dir = tmp_path / "toy_v1"
    entries = tr.train_model_set(ctx, eff, str(set_dir))
    art.write_json(str(set_dir / "manifest.json"), tr.build_manifest(eff, entries, "verified", TOY_CODE, {}, {}, {}, {}))
    return ctx, eff, tmp_path, entries


# --- training configuration and fold exclusion -------------------------------------------------------------------

def test_final_and_fold_models_cover_the_right_scenarios(toy_set):
    ctx, eff, root, entries = toy_set
    assert set(entries) == {"final"} | {f"fold:{s}" for s in TOY}
    assert entries["final"]["train_scenarios"] == TOY and entries["final"]["held_out"] is None
    for s in TOY:
        e = entries[f"fold:{s}"]
        assert e["held_out"] == s and s not in e["train_scenarios"] and sorted(e["train_scenarios"] + [s]) == TOY
        m, _ = art.load_model("toy_v1", fold=s, models_dir=str(root))
        assert s not in m.ft.train_scenarios
        assert e["n_train_samples"] == int(ctx["samples"].scenario.isin(e["train_scenarios"]).sum())


def test_fold_model_is_independent_of_its_held_out_scenario(tmp_path):
    """Scrambling the held-out scenario's labels and features leaves its fold model unchanged."""
    ctx, eff = with_checkpoints(toy_ctx()), toy_eff()
    bad = {**ctx, "samples": ctx["samples"].copy(), "sample_feats": ctx["sample_feats"].copy()}
    held = bad["samples"].scenario == "s4"
    bad["samples"].loc[held, ["next_action", "next_stage"]] = ["END", "END"]
    ids = set(bad["samples"].sample_id[held])
    bad["sample_feats"].loc[bad["sample_feats"].sample_id.isin(ids), "value"] *= 7
    a, _, _ = tr.fit_model(ctx, eff, ["s1", "s2", "s3"])
    b, _, _ = tr.fit_model(bad, eff, ["s1", "s2", "s3"])
    pa, pb = tr.predict_all(a, ctx), tr.predict_all(b, ctx)
    assert a.ft.columns == b.ft.columns
    assert all(np.array_equal(pa[k][t], pb[k][t]) for k in pa for t in pa[k])


# --- persistence, manifest and safe loading ----------------------------------------------------------------------

def test_round_trip_gives_identical_predictions(toy_set):
    ctx, eff, root, _ = toy_set
    m1, _, _ = tr.fit_model(ctx, eff, TOY)
    m2, man = art.load_model("toy_v1", models_dir=str(root))
    p1, p2 = tr.predict_all(m1, ctx), tr.predict_all(m2, ctx)
    assert all(np.array_equal(p1[k][t], p2[k][t]) for k in p1 for t in p1[k])      # also shows determinism
    assert man["models"]["final"]["feature_columns_sha256"] == art.columns_sha256(m2.ft.columns)


def edit_manifest(root, fn):
    p = os.path.join(root, "toy_v1", "manifest.json")
    m = json.load(open(p))
    fn(m)
    art.write_json(p, m)


@pytest.mark.parametrize("tamper, message", [
    (lambda r: open(os.path.join(r, "toy_v1", "model.joblib"), "ab").write(b"x"), "SHA-256 mismatch"),
    (lambda r: edit_manifest(r, lambda m: m["packages"].update(scikit_learn="0.0.1")), "differs from training version"),
    (lambda r: edit_manifest(r, lambda m: m.update(status="unverified")), "is not verified"),
    (lambda r: edit_manifest(r, lambda m: m.pop("data")), "incomplete"),
    (lambda r: edit_manifest(r, lambda m: m["models"]["final"].update(file="../../etc/passwd")), "points outside"),
    (lambda r: edit_manifest(r, lambda m: m["models"]["final"].update(feature_columns_sha256="0" * 64)), "feature schema"),
    (lambda r: edit_manifest(r, lambda m: m["models"]["final"]["classes"].update(next_action=["END"])), "disagrees"),
    (lambda r: edit_manifest(r, lambda m: m.update(model_id="other_v1")), "does not match directory"),
    (lambda r: edit_manifest(r, lambda m: m["models"]["final"].pop("sha256")), "missing"),
    (lambda r: edit_manifest(r, lambda m: m.update(models=[])), "malformed"),
    (lambda r: edit_manifest(r, lambda m: m["packages"].pop("scikit_learn")), "differs from training version"),
    (lambda r: edit_manifest(r, lambda m: m["packages"].update(numpy="1.26.4")), "different major version"),
])
def test_tampered_or_incompatible_artifacts_are_refused(toy_set, tamper, message):
    root = str(toy_set[2])
    tamper(root)
    with pytest.raises(art.ArtifactError, match=message):
        art.load_model("toy_v1", models_dir=root)


def test_fold_trained_on_its_own_scenario_is_refused(toy_set):
    root = str(toy_set[2])
    d = os.path.join(root, "toy_v1")
    shutil.copy(os.path.join(d, "model.joblib"), os.path.join(d, "folds", "s1.joblib"))   # final model saw s1
    edit_manifest(root, lambda m: m["models"]["fold:s1"].update(
        {k: m["models"]["final"][k] for k in ("sha256", "feature_columns_sha256", "n_features", "classes")}))
    with pytest.raises(art.ArtifactError, match="was trained on 's1'"):
        art.load_model("toy_v1", fold="s1", models_dir=root)


@pytest.mark.parametrize("model_id", ["../models", "rf_recency", "RF_v1", None])
def test_invalid_model_ids_are_refused(tmp_path, model_id):
    with pytest.raises(art.ArtifactError, match="invalid model id"):
        art.load_model(model_id, models_dir=str(tmp_path))


def test_unknown_fold_and_missing_manifest(toy_set, tmp_path):
    with pytest.raises(art.ArtifactError, match="not in manifest"):
        art.load_model("toy_v1", fold="atlantis", models_dir=str(toy_set[2]))
    with pytest.raises(art.ArtifactError, match="no manifest"):
        art.load_model("toy_v1", models_dir=str(tmp_path / "empty"))


def test_existing_files_and_versions_are_never_overwritten(toy_set, tmp_path):
    ctx, eff, root, _ = toy_set
    m, _, _ = tr.fit_model(ctx, eff, TOY)
    with pytest.raises(art.ArtifactError, match="refusing to overwrite"):
        art.save_model(m, str(root / "toy_v1"), "model.joblib")
    (tmp_path / "models" / "rf_recency_v1").mkdir(parents=True)
    with pytest.raises(SystemExit, match="refusing to overwrite a model version"):
        tr.main(models_dir=str(tmp_path / "models"), report=str(tmp_path / "r.md"))


def test_replay_detects_any_mismatch(toy_set):
    ctx, eff, root, _ = toy_set
    ref = pd.concat([p3.predict_scenario(art.load_model("toy_v1", fold=s, models_dir=str(root))[0], ctx, s)
                     for s in TOY], ignore_index=True)
    assert tr.replay(ctx, eff, str(root), ref)["passed"]
    for col, change in (("pred_next_action", lambda v: "END" if v != "END" else "dirb"),
                        ("conf_next_stage", lambda v: v + 1e-9)):
        bad = ref.copy()
        bad.loc[5, col] = change(bad.loc[5, col])
        with pytest.raises(tr.ReplayMismatch):
            tr.replay(ctx, eff, str(root), bad)


# --- the real model set (skipped until python -m src.predict.train has run) --------------------------------------

REAL = os.path.join(art.MODELS_DIR, "rf_recency_v1")
real = pytest.mark.skipif(not os.path.isfile(os.path.join(REAL, "manifest.json")), reason="run src.predict.train first")
_CFG = load_config()
SAMPLES = os.path.join(_CFG["paths"]["sequences_dir"], f"bins_{_CFG['bins']['primary_s']}s", "samples.parquet")
needs_samples = pytest.mark.skipif(not os.path.isfile(SAMPLES), reason="run python -m src.pipeline first")


@real
@needs_samples
def test_real_manifest_is_complete_and_consistent():
    man = art.load_manifest("rf_recency_v1")
    eff = load_final_config()
    assert man["status"] == "verified" and set(man) == art.MANIFEST_KEYS
    assert man["config"] == eff                                         # incl. config-file SHA-256 (unchanged since)
    assert set(man["models"]) == {"final"} | {f"fold:{s}" for s in eff["scenarios"]}
    assert man["models"]["final"]["train_scenarios"] == eff["scenarios"] and len(eff["scenarios"]) == 8
    assert man["models"]["final"]["n_train_samples"] == man["training"]["n_samples"] == 2841
    for s in eff["scenarios"]:
        e = man["models"][f"fold:{s}"]
        assert e["held_out"] == s and sorted(e["train_scenarios"] + [s]) == sorted(eff["scenarios"])
        assert e["n_train_samples"] == 2841 - man["training"]["samples_per_scenario"][s]
    for e in man["models"].values():
        for t, cl in e["classes"].items():
            assert set(cl) <= set(eff["classes"][t])
    for path, h in man["data"].items():
        assert art.sha256_file(os.path.join(ROOT, path)) == h, f"training input changed: {path}"
    assert len(man["code"]["git_commit"]) == 40
    assert man["packages"] == art.package_versions()
    rv = man["replay_verification"]
    assert rv["passed"] and rv["rows"] == 3027 and rv["checkpoints"] == 186
    assert man["training"]["determinism"]["passed"]
    assert "no independently measured test performance" in man["expected_performance"]["note"]


@real
@needs_samples
def test_real_fold_models_reproduce_phase3c_independently():
    """Re-runs replay from scratch: every saved fold model vs results/phase3c/fixed_B_recency/predictions.csv."""
    eff, cfg, mcfg = final_inputs()
    ctx = p3.build_context(cfg, mcfg, recency_cap_s=eff["features"]["recency_cap_s"])
    rep = tr.replay(ctx, eff, art.MODELS_DIR, pd.read_csv(tr.REFERENCE))
    assert rep["passed"] and rep["checkpoints"] == 186
    m, man = art.load_model("rf_recency_v1")
    assert len(m.ft.columns) == man["models"]["final"]["n_features"]


@real
def test_binaries_ignored_and_metadata_trackable():
    files = [os.path.relpath(os.path.join(dp, f), ROOT) for dp, _, fs in os.walk(REAL) for f in fs]
    res = subprocess.run(["git", "check-ignore", "--no-index", "-v", "-n", *files], cwd=ROOT, capture_output=True, text=True)
    # line = "<source>:<line>:<pattern>\t<path>"; "::" = no rule matched; a "!pattern" match re-includes the file
    status = {l.split("\t")[1]: not l.startswith("::") and not l.split("\t")[0].split(":", 2)[2].startswith("!")
              for l in res.stdout.splitlines()}
    for f in files:
        expect_ignored = not f.endswith(("manifest.json", "MODEL_CARD.md", "reliability.json"))   # 4.7: tracked
        assert status[f] == expect_ignored, f
    assert any(f.endswith(".joblib") for f in files) and len([f for f in files if f.endswith(".joblib")]) == 9


def test_porcelain_paths_keep_leading_dots_and_spaces():
    """Regression: stripping the porcelain text turned ' M .gitignore' into 'gitignore' in the first manifest."""
    assert tr.porcelain_paths(" M .gitignore\n?? a b\nM  src/x.py\n D gone.txt\n") == [".gitignore", "a b", "src/x.py",
                                                                                        "gone.txt"]
    assert tr.porcelain_paths("") == []


_WATCH = {"on": False, "hits": []}


def _audit(event, args):
    if _WATCH["on"] and event == "open" and args and isinstance(args[0], (str, bytes, os.PathLike)):
        p = os.fsdecode(args[0])
        if "phase3c" in p and "predictions" in p:
            _WATCH["hits"].append(p)


import sys as _sys
_sys.addaudithook(_audit)      # audit hooks cannot be removed; it only records while _WATCH["on"]


@pytest.mark.skipif(not os.path.isfile(tr.REFERENCE), reason="Phase 3C results missing")
@needs_samples
def test_training_never_reads_phase3c_predictions(tmp_path, monkeypatch):
    """Training with the Phase 3C held-out predictions available vs made unreachable gives identical models,
    and no predictions file is opened while the 9 models are fitted (they are read only afterwards, for replay)."""
    eff, cfg, mcfg = final_inputs()
    ctx = p3.build_context(cfg, mcfg, recency_cap_s=eff["features"]["recency_cap_s"])
    available, _, _ = tr.fit_model(ctx, eff, eff["train_scenarios"])

    real_read_csv = pd.read_csv

    def guarded(path, *a, **k):
        if "phase3c" in os.fspath(path) and "predictions" in os.fspath(path):
            raise AssertionError(f"training read held-out predictions: {path}")
        return real_read_csv(path, *a, **k)

    monkeypatch.setattr(pd, "read_csv", guarded)
    _WATCH.update(on=True, hits=[])
    try:
        entries = tr.train_model_set(ctx, eff, str(tmp_path / "set"))
    finally:
        _WATCH["on"] = False
    assert _WATCH["hits"] == []
    assert len(entries) == 9
    absent = joblib.load(tmp_path / "set" / "model.joblib")
    pa_, pb_ = tr.predict_all(available, ctx), tr.predict_all(absent, ctx)
    assert available.ft.columns == absent.ft.columns
    assert all(np.array_equal(pa_[k][t], pb_[k][t]) for k in pa_ for t in pa_[k])


def test_audit_watch_detects_a_predictions_read():
    """The watch above would see an actual read (guards against a silently broken hook)."""
    _WATCH.update(on=True, hits=[])
    try:
        open(tr.REFERENCE).close() if os.path.isfile(tr.REFERENCE) else pytest.skip("Phase 3C results missing")
    finally:
        _WATCH["on"] = False
    assert _WATCH["hits"] == [tr.REFERENCE]
