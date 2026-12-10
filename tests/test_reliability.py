"""Stage 4.7: descriptive held-out reliability bands (reports/stage4_7_reliability_design.md §11).

Synthetic fixtures pin banding, the scenario-cluster bootstrap, empty/small bands, fold exclusion and every
fail-closed validation rule; real-artifact tests pin the committed reliability.json, the predictor integration
(present / missing / invalid), unchanged predictions on all 186 checkpoints, the backend and `verify`.
"""
import ast
import copy
import json
import os
import shutil

import numpy as np
import pandas as pd
import pytest

from src.data.labels import ROOT, load_config
from src.predict import artifacts as art
from src.predict import reliability as rl
from src.predict.predictor import Predictor

SC = [f"s{i}" for i in range(1, 9)]
SIZES = dict(zip(SC, [24] * 7 + [18]))                       # 186 rows, the real per-scenario structure
ACTIONS = ["dirb", "webshell", "cracking", "END"]
STAGES = ["INITIAL_ACCESS", "EXECUTION", "END"]
REAL_ARTIFACT = os.path.join(art.MODELS_DIR, "rf_recency_v1", rl.FILE_NAME)
HAVE_MODELS = os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib"))
needs_models = pytest.mark.skipif(not (HAVE_MODELS and os.path.isfile(REAL_ARTIFACT)), reason="models not present")
_CFG = load_config()
needs_alerts = pytest.mark.skipif(
    not all(os.path.isfile(os.path.join(_CFG["paths"]["alerts_dir"], f"{s}.parquet")) for s in _CFG["scenarios"]),
    reason="run python -m src.preprocessing.extract_alerts first")


# --- synthetic fixtures ------------------------------------------------------------------------------------------

def frame(seed=0, sizes=SIZES):
    rng = np.random.default_rng(seed)
    rows = []
    for s, n in sizes.items():
        for i in range(n):
            row = {"sample_id": len(rows), "scenario": s, "eval_kind": "checkpoint"}
            for t, cl in (("next_action", ACTIONS), ("next_stage", STAGES)):
                truth = cl[rng.integers(len(cl))]
                row[t], row[f"pred_{t}"] = truth, truth if rng.random() < 0.75 else cl[(cl.index(truth) + 1) % len(cl)]
                row[f"conf_{t}"] = round(float(rng.choice([0.4, 0.55, 0.62, 0.7, 0.79, 0.8, 0.9, 1.0])), 3)
            rows.append(row)
    return pd.DataFrame(rows)


def manifest(scenarios=SC):
    keys = ["final"] + [f"fold:{s}" for s in scenarios]
    return {"model_id": "rf_test_v1", "code": {"git_commit": "a" * 40},
            "models": {k: {"sha256": f"{i:064x}"} for i, k in enumerate(keys)}}


def document(df, scenarios=SC, m=None):
    m = m or manifest(scenarios)
    doc = {"reliability_version": 1, "model_id": m["model_id"], "training_commit": m["code"]["git_commit"],
           "model_files_sha256": {k: e["sha256"] for k, e in m["models"].items()},
           "source": {"path": rl.SOURCE, "sha256": "b" * 64, "eval_kind": "checkpoint", "rows_used": 186,
                      "checkpoint_fractions": rl.FRACTIONS,
                      "rows_per_scenario": {s: int((df.scenario == s).sum()) for s in scenarios},
                      "verified_against_fold_models": True, "verified_against_labels": True},
           "method": copy.deepcopy(rl.METHOD), "build_environment": rl.environment(),
           "tables": rl.tables(df, scenarios), "note": f"{rl.NOTE} {rl.FINAL_NOTE}"}
    doc["reliability_sha256"] = rl.self_hash(doc)
    return doc


@pytest.fixture(scope="module")
def synth():
    df = frame()
    return df, document(df)


def rehash(doc):
    doc["reliability_sha256"] = rl.self_hash(doc)
    return doc


# --- bands -------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("v,band", [(0.0, "low"), (0.5999999999999999, "mid"), (0.598, "low"), (0.6, "mid"),
                                    (0.798, "mid"), (0.7999999999999999, "high"), (0.8, "high"), (1.0, "high")])
def test_band_edges_after_rounding(v, band):
    assert rl.band_of(v) == band


def test_each_target_uses_its_own_vote_share():
    t = {"tables": {"final": {"kind": rl.KIND_FINAL, "excluded_scenario": None,
                              "targets": {tg: {b: {"n": 1, "correct": 1} for b in rl.BAND_NAMES}
                                          for tg in rl.TARGETS}}}, "reliability_sha256": "x"}
    out = rl.describe(t, "final", {"next_action": {"top_vote_share": 0.9}, "next_stage": {"top_vote_share": 0.5}})
    assert (out["next_action"]["band"], out["next_stage"]["band"]) == ("high", "low")


# --- data selection ----------------------------------------------------------------------------------------------

def test_only_checkpoint_rows_are_used(tmp_path):
    df = frame()
    bins = frame(seed=9).assign(eval_kind="bins", sample_id=lambda d: d.sample_id + 10_000)
    p = tmp_path / "p.csv"
    pd.concat([df, bins]).to_csv(p, index=False)
    got = rl._checkpoint_rows(str(p))
    assert len(got) == 186 and set(got.eval_kind) == {"checkpoint"}
    assert rl.tables(got, SC) == rl.tables(df, SC)


# --- bootstrap ---------------------------------------------------------------------------------------------------

def _independent_interval(df, scenarios, target, band):
    """Minimal re-implementation of design §4 for one (target, band)."""
    per = {s: df[df.scenario == s] for s in scenarios}
    rng = np.random.default_rng(20261129)
    vals = []
    for _ in range(2000):
        idx = rng.integers(0, len(scenarios), size=len(scenarios))
        n = c = 0
        for j in idx:
            g = per[scenarios[j]]
            m = g[f"conf_{target}"].map(lambda v: rl.band_of(v) == band)
            n += int(m.sum())
            c += int(((g[f"pred_{target}"] == g[target]) & m).sum())
        if n:
            vals.append(c / n)
    lo, hi = np.percentile(vals, [2.5, 97.5], method="linear")
    return len(vals), [round(float(lo), 6), round(float(hi), 6)]


def test_bootstrap_matches_an_independent_loop(synth):
    df, doc = synth
    for t, b in (("next_action", "high"), ("next_stage", "mid")):
        e = doc["tables"]["final"]["targets"][t][b]
        assert (e["valid_replicates"], e["ci95"]) == _independent_interval(df, SC, t, b)
    sc7 = SC[1:]
    e = doc["tables"]["fold:s1"]["targets"]["next_action"]["low"]
    assert (e["valid_replicates"], e["ci95"]) == _independent_interval(df[df.scenario != "s1"], sc7, "next_action", "low")


def test_a_table_does_not_depend_on_build_order(synth):
    df, doc = synth
    assert rl.table(df[df.scenario != "s4"], [s for s in SC if s != "s4"], "s4") == doc["tables"]["fold:s4"]
    assert rl.table(df, SC, None) == doc["tables"]["final"]


def test_resampling_whole_scenarios_widens_the_interval_for_clustered_outcomes():
    def fixed(clustered):
        rows = []
        for si, s in enumerate(SC):
            for i in range(SIZES[s]):
                ok = (si % 2 == 0) if clustered else (i % 2 == 0)        # same overall ~50 % accuracy
                rows.append({"scenario": s, "next_action": "dirb", "pred_next_action": "dirb" if ok else "END",
                             "conf_next_action": 0.9, "next_stage": "END", "pred_next_stage": "END",
                             "conf_next_stage": 0.9})
        return pd.DataFrame(rows)
    width = {k: (lambda e: e["ci95"][1] - e["ci95"][0])(rl.table(fixed(k), SC, None)["targets"]["next_action"]["high"])
             for k in (True, False)}
    assert width[True] > 5 * width[False]


def test_no_binomial_or_normal_interval_in_the_module():
    with open(os.path.join(ROOT, "src", "predict", "reliability.py")) as fh:
        tree = ast.parse(fh.read())
    names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)} | \
            {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)} | \
            {a.name for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom)) for a in n.names}
    assert not names & {"binom", "binomtest", "beta", "wilson", "proportion_confint", "norm", "ppf", "scipy",
                        "statsmodels"}


# --- empty bands, few replicates, small samples ------------------------------------------------------------------

def test_empty_band_and_too_few_replicates():
    df = frame()
    df["conf_next_stage"] = 0.9                                      # next_stage: low and mid empty everywhere
    df.loc[df.scenario == "s3", "conf_next_action"] = 0.5            # next_action low: only scenario s3 ...
    df.loc[df.scenario != "s3", "conf_next_action"] = df.loc[df.scenario != "s3", "conf_next_action"].clip(lower=0.6)
    t = rl.table(df, SC, None)["targets"]
    empty = t["next_stage"]["low"]
    assert empty == {"n": 0, "correct": 0, "accuracy": None, "ci95": None, "valid_replicates": 0,
                     "scenarios_with_data": 0, "small_sample": True, "ci_note": rl.CI_EMPTY}
    few = t["next_action"]["low"]                                    # in ~66 % of replicates only
    assert few["n"] == 24 and few["scenarios_with_data"] == 1 and few["valid_replicates"] < 1900
    assert few["ci95"] is None and few["ci_note"] == rl.CI_FEW and few["accuracy"] is not None and few["small_sample"]


@pytest.mark.parametrize("ns,flag", [([29, 0, 0, 0, 0, 0, 0, 0], True), ([10, 10, 10, 0, 0, 0, 0, 0], True),
                                     ([8, 8, 7, 7, 0, 0, 0, 0], False), ([30, 0, 0, 0, 0, 0, 0, 0], True),
                                     ([5, 5, 5, 5, 5, 5, 0, 0], False), ([4, 4, 4, 4, 4, 4, 4, 2], False),
                                     ([7, 7, 8, 8, 0, 0, 0, 0], False), ([4, 4, 4, 4, 4, 4, 4, 1], True)])
def test_small_sample_rule(ns, flag):
    ns = np.array(ns)
    e = rl._band(ns, ns, [1.0] * 2000)
    assert e["small_sample"] is (int(ns.sum()) < 30 or int((ns > 0).sum()) < 4) is flag


# --- fold exclusion and the final table --------------------------------------------------------------------------

def test_fold_table_never_contains_its_own_scenario(synth):
    df, doc = synth
    changed = df.copy()
    m = changed.scenario == "s5"
    changed.loc[m, "pred_next_action"] = "END"
    changed.loc[m, "conf_next_action"] = 0.3
    other = rl.tables(changed, SC)
    assert other["fold:s5"] == doc["tables"]["fold:s5"]
    assert all(other[k] != doc["tables"][k] for k in other if k != "fold:s5")
    for s in SC:
        t = doc["tables"][f"fold:{s}"]
        assert s not in t["scenarios"] and t["excluded_scenario"] == s and len(t["scenarios"]) == 7
        ind = rl.independent_counts(df, SC, s)
        for tgt in rl.TARGETS:
            assert sum(e["n"] for e in t["targets"][tgt].values()) == 186 - SIZES[s]
            for b in rl.BAND_NAMES:
                e = t["targets"][tgt][b]
                assert (e["n"], e["correct"], e["scenarios_with_data"]) == tuple(ind[tgt][b].values())


def test_final_table_is_procedure_level_and_never_called_held_out(synth):
    _, doc = synth
    f = doc["tables"]["final"]
    assert (f["kind"], f["held_out_for_this_model"], f["excluded_scenario"]) == (rl.KIND_FINAL, False, None)
    conf = {t: {"top_vote_share": 0.9} for t in rl.TARGETS}
    out = rl.describe(doc, "final", conf)
    strings = []

    def walk(o):
        if isinstance(o, dict):
            [walk(v) for v in o.values()]
        elif isinstance(o, list):
            [walk(v) for v in o]
        elif isinstance(o, str):
            strings.append(o.lower())
    walk(out)
    assert not [s for s in strings if "held-out reliability" in s or "heldout reliability" in s]
    assert "has no held-out data" in out["note"] and "not a calibrated probability" in out["note"].lower()
    fold = rl.describe(doc, "fold:s2", conf)
    assert fold["kind"] == rl.KIND_FOLD and fold["excluded_scenario"] == "s2" and fold["held_out_for_this_model"] is False
    assert rl.FINAL_NOTE not in fold["note"]


def test_describe_reports_an_empty_band_as_unavailable(synth):
    df, _ = synth
    d = df.copy()
    d["conf_next_stage"] = 0.9
    doc = document(d)
    out = rl.describe(doc, "fold:s1", {"next_action": {"top_vote_share": 0.9}, "next_stage": {"top_vote_share": 0.3}})
    assert out["available"] is True and out["next_action"]["available"] is True
    assert out["next_stage"] == {"available": False, "band": "low", "lower": 0.0, "upper": 0.6,
                                 "upper_inclusive": False, "n": 0, "reason": "no_heldout_checkpoints_in_band"}


def test_describe_returns_fresh_objects(synth):
    _, doc = synth
    conf = {t: {"top_vote_share": 0.9} for t in rl.TARGETS}
    a = rl.describe(doc, "final", conf)
    a["next_action"]["n"] = -1
    assert rl.describe(doc, "final", conf)["next_action"]["n"] != -1


# --- the artifact: self-hash, canonical JSON, validation ---------------------------------------------------------

def test_self_hash_excludes_its_own_key_and_survives_indentation(synth):
    _, doc = synth
    body = {k: v for k, v in doc.items() if k != "reliability_sha256"}
    from src.data.raw_manifest import canonical_json
    import hashlib
    assert doc["reliability_sha256"] == hashlib.sha256(canonical_json(body)).hexdigest()
    again = json.loads(rl.render(doc))
    assert rl.self_hash(again) == doc["reliability_sha256"] and rl.render(again) == rl.render(doc)


def test_valid_synthetic_document_passes(synth):
    _, doc = synth
    assert rl.validate(copy.deepcopy(doc), manifest(), "fold:s3", scenarios=SC)


def _mut(path, value):
    def f(d):
        o = d
        for k in path[:-1]:
            o = o[k]
        if value is KeyError:
            del o[path[-1]]
        else:
            o[path[-1]] = value
    return f


T, NA = "tables", "next_action"
BAD = [
    ("tampered number, hash kept", lambda d: d[T]["final"]["targets"][NA]["high"].update(correct=0), False, "self-hash"),
    ("wrong hash", lambda d: d.update(reliability_sha256="0" * 64), False, "self-hash"),
    ("other model id", _mut(["model_id"], "rf_other_v1"), True, "model_id"),
    ("other commit", _mut(["training_commit"], "b" * 40), True, "training_commit"),
    ("other model hash", lambda d: d["model_files_sha256"].update(final="f" * 64), True, "model_files_sha256"),
    ("other bands", lambda d: d["method"]["bands"][0].update(upper=0.5), True, "method"),
    ("other seed", _mut(["method", "seed"], 1), True, "method"),
    ("other replicates", _mut(["method", "replicates"], 1000), True, "method"),
    ("fold includes its scenario", lambda d: d[T]["fold:s1"]["scenarios"].insert(0, "s1"), True, "exclude"),
    ("fold claims held-out", _mut([T, "fold:s1", "held_out_for_this_model"], True), True, "held_out"),
    ("final kind", _mut([T, "final", "kind"], "heldout"), True, "kind"),
    ("missing table", lambda d: d[T].pop("fold:s8"), True, "tables must be exactly"),
    ("wrong band sum", lambda d: d[T]["final"]["targets"][NA]["low"].update(n=d[T]["final"]["targets"][NA]["low"]["n"] + 1),
     True, "accuracy|sum"),
    ("accuracy not rounded ratio", lambda d: d[T]["final"]["targets"][NA]["high"].update(accuracy=0.123), True,
     "accuracy"),
    ("bool as int", lambda d: d[T]["final"]["targets"][NA]["high"].update(valid_replicates=True), True,
     "valid_replicates"),
    ("small_sample inconsistent", lambda d: d[T]["final"]["targets"][NA]["high"].update(small_sample=True), True,
     "small_sample"),
    ("ci out of range", lambda d: d[T]["final"]["targets"][NA]["high"].update(ci95=[0.5, 1.5]), True, "ci95"),
    ("unknown key", lambda d: d.update(extra=1), True, "exactly the keys"),
    ("note without disclaimers", _mut(["note"], "fine"), True, "note"),
    ("source not verified", _mut(["source", "verified_against_labels"], False), True, "source"),
    ("rows_used", _mut(["source", "rows_used"], 185), True, "rows_used"),
    ("version", _mut(["reliability_version"], 2), True, "reliability_version"),
]


@pytest.mark.parametrize("name,mutate,rehashed,why", BAD, ids=[b[0] for b in BAD])
def test_every_invalid_artifact_is_rejected(synth, name, mutate, rehashed, why):
    _, doc = synth
    d = copy.deepcopy(doc)
    mutate(d)
    if rehashed:
        rehash(d)
    with pytest.raises(art.ArtifactError, match=why):
        rl.validate(d, manifest(), "final", scenarios=SC)


def test_unknown_model_name_is_rejected(synth):
    _, doc = synth
    with pytest.raises(art.ArtifactError, match="no table"):
        rl.validate(copy.deepcopy(doc), manifest(), "fold:nope", scenarios=SC)


@pytest.mark.parametrize("content,why", [(b'{"a": 1, "a": 2}', "duplicate"), (b'{"a": NaN}', "JSON"),
                                         (b"\xff\xfe", "JSON"), (b"[1, 2]", "object"),
                                         (b'{"a": "' + b"x" * (1 << 20) + b'"}', "larger than")])
def test_read_document_is_strict(tmp_path, content, why):
    p = tmp_path / "r.json"
    p.write_bytes(content)
    with pytest.raises(art.ArtifactError, match=why):
        rl.read_document(str(p))


def test_unreadable_artifact_is_invalid(tmp_path):
    (tmp_path / "dir.json").mkdir()
    with pytest.raises(art.ArtifactError, match="unreadable"):
        rl.read_document(str(tmp_path / "dir.json"))


def _read_bytes(p):
    with open(p, "rb") as fh:
        return fh.read()


def test_atomic_write_never_silently_replaces(tmp_path, synth):
    _, doc = synth
    p = str(tmp_path / "reliability.json")
    rl.write(doc, p)
    first = _read_bytes(p)
    assert oct(os.stat(p).st_mode & 0o777) == oct(0o644)
    rl.write(doc, p)                                                  # identical: no-op
    other = rehash(dict(copy.deepcopy(doc), note=doc["note"] + " x"))
    with pytest.raises(art.ArtifactError, match="--replace"):
        rl.write(other, p)
    assert _read_bytes(p) == first
    rl.write(other, p, replace=True)
    assert rl.read_document(p) == other
    assert not [f for f in os.listdir(tmp_path) if f.endswith(".tmp")]


# --- the committed artifact (real data) --------------------------------------------------------------------------

@pytest.fixture(scope="module")
def real():
    return rl.read_document(REAL_ARTIFACT)


@needs_models
def test_committed_artifact_is_valid_and_bound_to_the_model_set(real):
    m = art.load_manifest("rf_recency_v1")
    rl.validate(copy.deepcopy(real), m)
    assert real["model_files_sha256"] == {k: e["sha256"] for k, e in m["models"].items()}
    assert real["source"]["sha256"] == art.sha256_file(os.path.join(ROOT, rl.SOURCE))
    assert real["source"]["rows_per_scenario"] == {s: (18 if s == "wheeler" else 24) for s in load_config()["scenarios"]}


@needs_models
def test_committed_counts_equal_an_independent_recomputation(real):
    cp = rl._checkpoint_rows(os.path.join(ROOT, rl.SOURCE))
    sc = load_config()["scenarios"]
    for key, t in real["tables"].items():
        ind = rl.independent_counts(cp, sc, t["excluded_scenario"])
        for tgt in rl.TARGETS:
            for b in rl.BAND_NAMES:
                e = t["targets"][tgt][b]
                assert (e["n"], e["correct"], e["scenarios_with_data"]) == tuple(ind[tgt][b].values()), (key, tgt, b)
                assert e["accuracy"] == (round(e["correct"] / e["n"], 6) if e["n"] else None)
    e = real["tables"]["final"]["targets"]["next_action"]["high"]
    sub = cp[cp.scenario.isin(sc)]
    assert (e["valid_replicates"], e["ci95"]) == _independent_interval(sub, sc, "next_action", "high")


# --- predictor integration ---------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def loaded():
    if not HAVE_MODELS:
        pytest.skip("models not present")
    return {"final": Predictor.load(), "fold:russellmitchell": Predictor.load(fold="russellmitchell")}


def toy(t0=1_700_000_000.0):
    return pd.DataFrame({"t": t0 + np.arange(30) * 10.0, "source": ["wazuh", "suricata", "aminer"] * 10,
                         "alert_type": ["W:31101", "W:31104", "W:31101"] * 10, "host_role": "webserver"})


@needs_models
def test_loaded_predictors_use_their_own_table(loaded, real):
    for name, p in loaded.items():
        r = p.predict(toy()).to_dict()
        hr = r["confidence"]["heldout_reliability"]
        assert hr["available"] is True and hr["table"] == name and hr["reliability_sha256"] == real["reliability_sha256"]
        for t in rl.TARGETS:
            b = rl.band_of(r["confidence"][t]["top_vote_share"])
            want = real["tables"][name]["targets"][t][b]
            assert hr[t]["band"] == b and {k: hr[t][k] for k in want} == want
        assert "heldout_reliability_unavailable" not in [w["code"] for w in r["warnings"]]


@needs_models
def test_abstained_results_are_unchanged(loaded):
    r = loaded["final"].predict(toy(), tau=1_600_000_000.0).to_dict()
    assert r["status"] == "abstained" and r["confidence"] is None
    assert "heldout_reliability_unavailable" not in [w["code"] for w in r["warnings"]]


@needs_models
def test_direct_construction_without_and_with_the_document(loaded, real):
    f = loaded["final"]
    bare = Predictor(f.model, f.manifest, "final").predict(toy()).to_dict()
    assert bare["confidence"]["heldout_reliability"] == {"available": False, "reason": "no_reliability_artifact"}
    assert bare["warnings"][-1]["code"] == "heldout_reliability_unavailable" or \
        "heldout_reliability_unavailable" in [w["code"] for w in bare["warnings"]]
    with_doc = Predictor(f.model, f.manifest, "final", reliability=copy.deepcopy(real)).predict(toy()).to_dict()
    assert with_doc == f.predict(toy()).to_dict()
    bad = rehash(dict(copy.deepcopy(real), training_commit="0" * 40))
    with pytest.raises(art.ArtifactError, match="training_commit"):
        Predictor(f.model, f.manifest, "final", reliability=bad)


@pytest.fixture(scope="module")
def tmp_models(tmp_path_factory):
    """A one-model copy (final only) for load-time artifact cases."""
    if not HAVE_MODELS:
        pytest.skip("models not present")
    d = tmp_path_factory.mktemp("models") / "rf_recency_v1"
    d.mkdir()
    for f in ("manifest.json", "model.joblib"):
        shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", f), d / f)
    return d


@needs_models
def test_load_with_missing_present_invalid_and_unreadable_artifact(tmp_models, real):
    target = tmp_models / rl.FILE_NAME
    p = Predictor.load(models_dir=str(tmp_models.parent))                   # missing: loads, unavailable
    r = p.predict(toy()).to_dict()
    assert r["confidence"]["heldout_reliability"]["available"] is False
    assert "heldout_reliability_unavailable" in [w["code"] for w in r["warnings"]]
    shutil.copy(REAL_ARTIFACT, target)                                       # present and valid
    assert Predictor.load(models_dir=str(tmp_models.parent)).predict(toy()).to_dict()["confidence"][
        "heldout_reliability"]["available"] is True
    bad = json.loads(target.read_text())
    bad["tables"]["final"]["targets"]["next_action"]["high"]["correct"] -= 1
    target.write_text(json.dumps(bad))                                       # present but invalid: blocks loading
    with pytest.raises(art.ArtifactError, match="reliability"):
        Predictor.load(models_dir=str(tmp_models.parent))
    target.unlink()
    target.mkdir()                                                           # unreadable: blocks loading
    with pytest.raises(art.ArtifactError, match="unreadable"):
        Predictor.load(models_dir=str(tmp_models.parent))
    target.rmdir()


@needs_models
@needs_alerts
def test_artifact_changes_nothing_but_its_field_on_all_186_checkpoints(real):
    cfg = load_config()
    cp = rl._checkpoint_rows(os.path.join(ROOT, rl.SOURCE))
    from src.data.labels import load_labels
    from src.training import run_phase3 as p3
    cps, _ = p3.checkpoint_table(load_labels(cfg), cfg, rl.FRACTIONS)
    tau = dict(zip(p3.CP_OFFSET + np.arange(len(cps)), cps.tau))

    def strip(d):
        d = copy.deepcopy(d)
        d["confidence"].pop("heldout_reliability")
        d["warnings"] = [w for w in d["warnings"] if w["code"] != "heldout_reliability_unavailable"]
        return d

    n = 0
    for sc in cfg["scenarios"]:
        with_ = Predictor.load(fold=sc)
        without = Predictor(with_.model, with_.manifest, with_.name)
        alerts = pd.read_parquet(os.path.join(cfg["paths"]["alerts_dir"], f"{sc}.parquet"),
                                 columns=["t", "source", "alert_type", "host_role"]).sort_values("t", kind="stable")
        for r in cp[cp.scenario == sc].itertuples():
            a, b = with_.predict(alerts, tau=tau[r.sample_id]).to_dict(), without.predict(alerts, tau=tau[r.sample_id]).to_dict()
            assert json.dumps(strip(a), sort_keys=True) == json.dumps(strip(b), sort_keys=True)
            assert a["prediction"]["next_action"] == r.pred_next_action
            assert abs(a["confidence"]["next_action"]["top_vote_share"] - r.conf_next_action) <= 1e-12
            assert a["confidence"]["heldout_reliability"]["table"] == f"fold:{sc}"
            n += 1
    assert n == 186


# --- backend -----------------------------------------------------------------------------------------------------

@needs_models
def test_backend_model_endpoint_valid_missing_and_invalid_artifact(tmp_path, monkeypatch, real):
    import warnings
    warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient` is deprecated")
    from starlette.testclient import TestClient

    from src.backend.app import create_app
    from src.backend.settings import load_settings
    import dataclasses

    def run():
        app = create_app(dataclasses.replace(load_settings(), audit_path=str(tmp_path / "a.jsonl")))
        with TestClient(app, base_url="http://127.0.0.1:8000", raise_server_exceptions=False) as c:
            return c.get("/api/v1/status").json(), c.get("/api/v1/model")

    status, m = run()
    rel = m.json()["reliability"]
    assert status["ready"] and rel["available"] is True and rel["tables"] == real["tables"]
    assert {k: rel[k] for k in ("reliability_sha256", "method", "source", "build_environment", "model_files_sha256",
                                "note")} == {k: real[k] for k in ("reliability_sha256", "method", "source",
                                                                  "build_environment", "model_files_sha256", "note")}
    monkeypatch.setattr(rl, "FILE_NAME", "no_such_reliability.json")      # missing: still ready
    status, m = run()
    assert status["ready"] and m.json()["reliability"] == {"available": False, "reason": "no_reliability_artifact"}
    monkeypatch.undo()

    def broken(path):
        raise art.ArtifactError("reliability.json: invalid (test)")
    monkeypatch.setattr(rl, "read_document", broken)                        # invalid: fail closed
    status, m = run()
    assert status["ready"] is False and "reliability" in status["models"]["error"] and m.status_code == 503


# --- verify ------------------------------------------------------------------------------------------------------

@needs_models
@needs_alerts
def test_verify_passes_and_detects_a_changed_source(monkeypatch):
    report = rl.verify()
    assert report[-1] == "rebuild byte-identical: ok"
    real_sha = art.sha256_file
    monkeypatch.setattr(art, "sha256_file", lambda p: "0" * 64 if p.endswith(rl.SOURCE) else real_sha(p))
    with pytest.raises(art.ArtifactError, match="source.sha256"):
        rl.verify()


@needs_models
@needs_alerts
def test_verify_reports_environment_drift(monkeypatch):
    real_env = rl.environment()
    monkeypatch.setattr(rl, "environment", lambda: dict(real_env, numpy="9.9.9"))
    with pytest.raises(art.ArtifactError, match="environment differs"):
        rl.verify()
    assert rl.verify(allow_env_drift=True)[-1].startswith("WARNING: environment differs")
