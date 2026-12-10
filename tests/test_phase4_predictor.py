"""Stage 4.4: Predictor = the training-time pipeline (parity), causal, and explicit about every edge case."""
import copy
import json
import os

import numpy as np
import pandas as pd
import pytest

from src.data.labels import load_config
from src.predict import artifacts as art
from src.predict import predictor as pr
from src.predict.config import final_inputs
from src.predict.predictor import InputError, Predictor, implied_next_stage, normalise_alerts, parse_time
from src.training import run_phase3 as p3

REF = os.path.join(art.MODELS_DIR, "rf_recency_v1", "manifest.json")
pytestmark = pytest.mark.skipif(not os.path.isfile(REF), reason="run src.predict.train first")
_CFG = load_config()
SAMPLES = os.path.join(_CFG["paths"]["sequences_dir"], f"bins_{_CFG['bins']['primary_s']}s", "samples.parquet")


@pytest.fixture(scope="module")
def ctx():
    if not os.path.isfile(SAMPLES):
        pytest.skip("run python -m src.pipeline first")
    eff, cfg, mcfg = final_inputs()
    return p3.build_context(cfg, mcfg, recency_cap_s=eff["features"]["recency_cap_s"])


@pytest.fixture(scope="module")
def final():
    return Predictor.load()


@pytest.fixture(scope="module")
def folds(ctx):
    return {sc: Predictor.load(fold=sc) for sc in ctx["cfg"]["scenarios"]}


def alerts_of(ctx, sc):
    return ctx["alerts"][sc]


def toy(n=50, t0=1_700_000_000.0, span=8000.0, seed=0, types=("W:31101", "W:31104"), roles=("webserver",),
        sources=("wazuh", "suricata", "aminer")):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"t": np.sort(t0 + rng.uniform(0, span, n)), "source": rng.choice(sources, n),
                         "alert_type": rng.choice(types, n), "host_role": rng.choice(roles, n)})


# --- parity with the validated training pipeline -----------------------------------------------------------------

def test_all_186_checkpoints_reproduce_phase3c_through_the_api(ctx, folds):
    """Raw scenario alerts + checkpoint tau -> fold model -> same labels / vote shares as Phase 3C fixed-B."""
    ref = pd.read_csv(os.path.join(art.ROOT, "results", "phase3c", "fixed_B_recency", "predictions.csv"))
    ref = ref[ref.eval_kind == "checkpoint"].set_index("sample_id")
    n = 0
    for r in ctx["checkpoints"].itertuples():
        p = folds[r.scenario]
        res = p.predict(alerts_of(ctx, r.scenario), tau=r.tau)
        X_train = p.model.ft.transform(ctx["cp_feats"], [r.sample_id])
        assert (p.features(normalise_alerts(alerts_of(ctx, r.scenario)), r.tau) != X_train).nnz == 0
        for t in ("next_action", "next_stage"):
            assert res.prediction[t] == ref.loc[r.sample_id, "pred_" + t]
            assert abs(res.confidence[t]["top_vote_share"] - ref.loc[r.sample_id, "conf_" + t]) <= 1e-12
        n += 1
    assert n == 186


def test_final_model_matches_training_path_on_bin_samples(ctx, final):
    s = ctx["samples"].groupby("scenario").head(4)
    via_train = final.model.predict(ctx, s, ctx["sample_feats"])
    for i, r in enumerate(s.itertuples()):
        res = final.predict(alerts_of(ctx, r.scenario), tau=r.tau)
        X = final.features(normalise_alerts(alerts_of(ctx, r.scenario)), r.tau)
        assert (X != final.model.ft.transform(ctx["sample_feats"], [r.sample_id])).nnz == 0
        assert res.prediction["next_action"] == via_train.pred_next_action.iloc[i]
        assert abs(res.confidence["next_action"]["top_vote_share"] - via_train.conf_next_action.iloc[i]) <= 1e-12


def test_stage_consistency_rule_holds_for_every_training_target(ctx, final):
    s = ctx["samples"]
    implied = s.next_action.map(lambda a: implied_next_stage(a, final.stage_of, final.chain, final.stage_classes))
    assert (implied == s.next_stage).all()


# --- causality ---------------------------------------------------------------------------------------------------

def test_alerts_at_or_after_tau_change_nothing_but_the_ignored_count(ctx, final):
    a = alerts_of(ctx, "santos")
    tau = float(ctx["checkpoints"].query("scenario == 'santos'").tau.iloc[3])
    base = final.predict(a[a.t < tau], tau=tau).to_dict()
    later = pd.concat([a, a[a.t >= tau].assign(alert_type="W:31101")], ignore_index=True)     # extra future alerts
    full = final.predict(later.sample(frac=1, random_state=1), tau=tau).to_dict()
    n_future = int((later.t >= tau).sum())
    assert n_future > 0 and full["evidence"]["ignored_future_alerts"] == n_future
    for k in ("prediction", "distribution", "confidence", "consistency"):
        assert full[k] == base[k]
    full["evidence"]["ignored_future_alerts"] = 0
    assert full["evidence"] == base["evidence"]
    assert [w for w in full["warnings"] if w["code"] != "future_alerts_ignored"] == base["warnings"]


def test_alert_exactly_at_tau_is_excluded(final):
    a = toy()
    tau = float(a.t.iloc[30])
    r = final.predict(a, tau=tau)
    assert r.evidence["alerts_before_tau"] == 30 and r.evidence["ignored_future_alerts"] == 20


# --- abstention and edge cases -----------------------------------------------------------------------------------

def test_no_alerts_before_tau_abstains_with_evidence(final):
    for alerts, tau in (([], None), ([], 1_700_000_000), (toy(), 1_600_000_000)):
        r = final.predict(alerts, tau=tau)
        assert r.status == "abstained" and r.prediction is None and r.distribution is None and r.confidence is None
        assert r.warnings[0]["code"] == "no_evidence"
        assert r.evidence["alerts_before_tau"] == 0
    assert final.predict(toy(), tau=1_600_000_000).evidence["ignored_future_alerts"] == 50


def test_any_usable_alert_gives_a_prediction(final):
    r = final.predict(toy(n=1), tau=None)
    assert r.status == "ok" and r.prediction["next_action"] in final.manifest["config"]["classes"]["next_action"]


def test_default_tau_is_just_after_the_last_alert(final):
    a = toy()
    r = final.predict(a)
    assert r.tau_epoch > a.t.max() and r.tau_epoch == np.nextafter(a.t.max(), np.inf)
    assert r.evidence["alerts_before_tau"] == len(a) and r.evidence["ignored_future_alerts"] == 0


def codes(r):
    return {w["code"] for w in r.warnings}


def test_unknown_alert_types_go_to_unk_and_are_reported(final):
    a = toy(types=("W:31101", "W:999999"))
    r = final.predict(a)
    u_age = r.tau_epoch - a.t[a.alert_type == "W:999999"]          # no columns at all: inside a count window, or
    n_unknown = int(((u_age <= max(final.windows)) | (u_age == u_age.min())).sum())   # the latest (recency) alert
    assert "unknown_alert_types" in codes(r) and r.evidence["unknown_type_alerts"] == n_unknown > 0
    X = final.features(normalise_alerts(a), r.tau_epoch)
    unk = [j for j, c in enumerate(final.model.ft.columns) if c.endswith("|UNK")]
    assert X[0, unk].sum() > 0 and r.status == "ok"


def test_unmapped_hosts_are_reported(final):
    r = final.predict(toy(roles=("webserver", None, "laptop_of_bob")))
    assert "unmapped_hosts" in codes(r) and r.evidence["unmapped_role_alerts"] > 0 and r.status == "ok"


def test_missing_detector_is_reported(final):
    r = final.predict(toy(sources=("wazuh", "aminer")))
    assert "detector_not_observed:suricata" in codes(r) and r.evidence["detectors_observed"] == ["wazuh", "aminer"]


def test_short_history_is_reported(final):
    assert "history_shorter_than_recency_horizon" in codes(final.predict(toy(span=600)))
    assert "history_shorter_than_recency_horizon" not in codes(final.predict(toy(span=8000)))


def test_order_is_irrelevant_and_duplicates_are_kept(final):
    a = toy()
    r1 = final.predict(a).to_dict()
    r2 = final.predict(a.sample(frac=1, random_state=3)).to_dict()
    assert r1 == r2
    r3 = final.predict(pd.concat([a, a.iloc[-5:]], ignore_index=True))
    assert r3.evidence["alerts_before_tau"] == len(a) + 5          # duplicates count, as in training


def test_records_and_dataframe_inputs_agree(final):
    a = toy()
    assert final.predict(a.to_dict("records")).to_dict() == final.predict(a).to_dict()


def test_iso_timestamps_with_offset_equal_epoch_seconds(final):
    assert parse_time("2022-01-25T00:20:02.5Z") == parse_time("2022-01-25T01:20:02.5+01:00") == 1643070002.5
    a = toy(n=10).assign(t=lambda d: d.t.round(6))                  # ISO-8601 carries microseconds
    iso = a.assign(t=[pd.Timestamp(x, unit="s", tz="UTC").isoformat() for x in a.t])
    assert final.predict(iso).to_dict() == final.predict(a).to_dict()


@pytest.mark.parametrize("value, message", [
    ("2022-01-25T00:20:02", "timezone-naive"), ("yesterday", "not an ISO-8601"), (True, "expected epoch"),
    (None, "expected epoch"), (float("nan"), "not finite"), (float("inf"), "not finite"), ([1], "unsupported type")])
def test_bad_times_are_rejected(value, message):
    with pytest.raises(InputError, match=message):
        parse_time(value)


@pytest.mark.parametrize("change, message", [
    (lambda a: a.drop(columns="host_role"), "missing columns"),
    (lambda a: a.assign(source="zeek"), "unknown alert source"),
    (lambda a: a.assign(alert_type=""), "non-empty string"),
    (lambda a: a.assign(t=a.t.astype(object).where(a.index != 3, "2022-01-25T00:00:00")), "timezone-naive"),
    (lambda a: a.assign(t=np.where(a.index == 2, np.nan, a.t)), "not finite"),
])
def test_bad_alert_tables_are_rejected(final, change, message):
    with pytest.raises(InputError, match=message):
        final.predict(change(toy()))


def test_bad_tau_is_rejected(final):
    with pytest.raises(InputError, match="tau"):
        final.predict(toy(), tau="2022-01-25T00:00:00")


# --- output contract ---------------------------------------------------------------------------------------------

def test_result_is_plain_json_with_honest_wording(final):
    r = final.predict(toy())
    d = json.loads(r.to_json())
    assert set(d) == {"model", "tau_utc", "tau_epoch", "precondition", "status", "prediction", "distribution",
                      "confidence", "evidence", "warnings", "consistency"}
    assert "not an attack detector" in d["precondition"]
    assert "not a calibrated probability" in d["confidence"]["note"]
    hr = d["confidence"]["heldout_reliability"]                       # Stage 4.7: descriptive band, never a probability
    assert hr["available"] is True and hr["table"] == "final" and hr["kind"] == "procedure_all_scenarios"
    assert hr["held_out_for_this_model"] is False and "not a calibrated probability" in hr["note"].lower()
    for t, rf in final.model.rf.items():
        shares = [x["vote_share"] for x in d["distribution"][t]]
        assert sorted(x["class"] for x in d["distribution"][t]) == sorted(map(str, rf.classes_))   # labelled by classes_
        assert shares == sorted(shares, reverse=True) and abs(sum(shares) - 1) < 1e-9
        assert d["prediction"][t] == d["distribution"][t][0]["class"]
        assert d["confidence"][t]["margin_to_second"] == pytest.approx(shares[0] - shares[1])
    assert d["model"]["model"] == "final" and d["model"]["held_out_scenario"] is None
    assert d["model"]["training_commit"] == final.manifest["code"]["git_commit"]


def test_fold_predictor_identifies_its_held_out_scenario(folds):
    d = folds["wheeler"].predict(toy()).to_dict()["model"]
    assert d["model"] == "fold:wheeler" and d["held_out_scenario"] == "wheeler"
    assert "wheeler" not in d["trained_on_scenarios"]


def test_changed_inference_code_is_refused(final):
    m = copy.deepcopy(final.manifest)
    pr.check_inference_sources(m)                                   # current code == training code
    m["code"]["source_sha256"]["src/training/folds.py"] = "0" * 64
    with pytest.raises(art.ArtifactError, match="inference code differs"):
        pr.check_inference_sources(m)


def test_prediction_engine_has_no_ui_dependencies():
    src = open(pr.__file__).read()
    assert not any(k in src for k in ("streamlit", "flask", "fastapi", "tkinter", "matplotlib", "plotly"))


# --- Stage 4.4 review fixes --------------------------------------------------------------------------------------

@pytest.mark.parametrize("value, message", [
    (1e300, "outside"), (-1e12, "outside"), (1e20, "outside"), (1.7e12, "milliseconds"), (5e8, "outside"),
    ("0001-01-01T00:00:00+01:00", "outside"), ("2150-01-01T00:00:00Z", "outside")])
def test_out_of_range_and_millisecond_times_are_rejected(value, message):
    with pytest.raises(InputError, match=message):
        parse_time(value)


def test_time_range_bounds_are_accepted():
    assert parse_time(631152000) == 631152000.0                     # 1990-01-01T00:00:00Z
    assert parse_time("2099-12-31T23:59:59Z") == 4102444799.0


def test_out_of_range_times_fail_as_input_errors_in_predict(final):
    with pytest.raises(InputError, match="outside"):
        final.predict(toy(), tau=1e300)
    for bad, message in ((1e20, "outside"), (1.7e12, "milliseconds")):
        a = toy().assign(t=lambda d: np.where(d.index == 4, bad, d.t))
        with pytest.raises(InputError, match=message):
            final.predict(a)
    with pytest.raises(InputError, match="milliseconds"):
        final.predict(toy().assign(t=lambda d: d.t * 1000))


def test_types_with_only_recency_columns_count_as_unknown(final):
    """W:2501 has its own c:rec column but no count columns: exactly the alerts inside a count window (age <= 900 s)
    put a feature into UNK; older ones only feed their own recency column and are not counted."""
    assert any(c == "c:rec|W:2501" for c in final.model.ft.columns)
    assert not any(c.startswith("c:w") and c.endswith("|W:2501") for c in final.model.ft.columns)
    a = toy(types=("W:31101", "W:2501"))
    r = final.predict(a)
    age, is_t = r.tau_epoch - a.t, a.alert_type == "W:2501"
    assert int((is_t & (age > max(final.windows)) & (age < final.recency_s)).sum()) > 0      # older ones exist
    assert r.evidence["unknown_type_alerts"] == int((is_t & (age <= max(final.windows))).sum()) > 0


def test_mutating_a_result_does_not_leak_into_the_model_or_later_results(final):
    before = copy.deepcopy(final.manifest)
    r = final.predict(toy())
    r.model["trained_on_scenarios"].append("EVIL")
    assert final.manifest == before
    assert "EVIL" not in final.predict(toy()).model["trained_on_scenarios"]


def test_unknown_type_warning_explains_the_vocabulary_rule(final):
    msg = next(w["message"] for w in final.predict(toy(types=("W:31101", "W:999999"))).warnings
               if w["code"] == "unknown_alert_types")
    assert "vocabulary" in msg and "fewer than 2 training scenarios" in msg and "unseen in training" not in msg


@pytest.mark.parametrize("name", ["nonempty_bins", "UNK", "R:webserver", "src:wazuh", "R:", "src:"])
def test_reserved_alert_type_names_are_rejected(final, name):
    with pytest.raises(InputError, match="reserved"):
        final.predict(toy().assign(alert_type=lambda d: np.where(d.index == 7, name, d.alert_type)))


@pytest.mark.parametrize("path", ["src/data/labels.py", "src/preprocessing/alert_records.py"])
def test_changed_label_and_record_code_is_refused(final, path):
    m = copy.deepcopy(final.manifest)
    m["code"]["source_sha256"][path] = "0" * 64
    with pytest.raises(art.ArtifactError, match="inference code differs"):
        pr.check_inference_sources(m)


def test_changed_or_unrecorded_stage_mapping_is_refused(final):
    m = copy.deepcopy(final.manifest)
    m["data"]["configs/stage_mapping.yaml"] = "0" * 64
    with pytest.raises(art.ArtifactError, match="stage_mapping"):
        pr.check_inference_sources(m)
    del m["data"]["configs/stage_mapping.yaml"]
    with pytest.raises(art.ArtifactError, match="stage_mapping"):
        pr.check_inference_sources(m)


@pytest.mark.parametrize("drop", ["code", "data"])
def test_manifest_without_hash_sections_fails_safely(final, drop):
    m = copy.deepcopy(final.manifest)
    del m[drop]
    with pytest.raises(art.ArtifactError):
        pr.check_inference_sources(m)


def test_docstring_states_input_contract_and_in_sample_caveat():
    doc = pr.__doc__
    assert "mirror" in doc and "Stage 4.5" in doc and "in-sample" in doc and 'fold="' in doc


def test_timezone_aware_datetimes_are_accepted_naive_rejected():
    from datetime import datetime, timedelta, timezone
    assert parse_time(datetime(2022, 1, 25, 1, 20, 2, 500000, tzinfo=timezone(timedelta(hours=1)))) == 1643070002.5
    with pytest.raises(InputError, match="timezone-naive"):
        parse_time(datetime(2022, 1, 25))


@pytest.mark.parametrize("alerts, message", [
    (None, "alerts"), (5, "alerts"),
    ([{"t": 1.7e9, "source": "wazuh", "alert_type": "W:1", "host_role": None},
      {"t": 1.7e9, "source": "wazuh", "alert_type": "W:1"}], r"alerts\[1\] missing"),
    ([{"t": 1.7e9, "source": "wazuh", "alert_type": "W:1", "host_role": None},
      {"source": "wazuh", "alert_type": "W:1", "host_role": None}], r"alerts\[1\] missing"),
    (["not a record"], "mapping"),
    ([{"t": 1.7e9, "source": "wazuh", "alert_type": "   ", "host_role": None}], "non-empty")])
def test_bad_containers_records_and_blank_types_are_input_errors(final, alerts, message):
    with pytest.raises(InputError, match=message):
        final.predict(alerts)


def test_vote_share_note_reports_the_loaded_tree_count(final):
    m = copy.copy(final.model)
    m.rf = {}
    for t, rf in final.model.rf.items():
        small = copy.copy(rf)
        small.estimators_, small.n_estimators = rf.estimators_[:7], 7
        m.rf[t] = small
    note = Predictor(m, final.manifest, "final").predict(toy()).confidence["note"]
    assert "7 trees" in note and "500" not in note


def test_gap_at_the_secs_since_cap_is_warned(final):
    a = toy()
    assert "secs_since_last_alert_capped" in codes(final.predict(a, tau=a.t.max() + final.cap_s))
    assert "secs_since_last_alert_capped" not in codes(final.predict(a, tau=a.t.max() + 100))


def test_unmapped_host_evidence_uses_the_longest_count_window(final):
    a = toy(n=20, span=100)
    tau = float(a.t.max()) + 1
    old = pd.DataFrame([{"t": tau - 2000, "source": "wazuh", "alert_type": "W:31101", "host_role": None}])
    new = old.assign(t=tau - 500)
    assert final.predict(pd.concat([a, old]), tau=tau).evidence["unmapped_role_alerts"] == 0
    assert final.predict(pd.concat([a, new]), tau=tau).evidence["unmapped_role_alerts"] == 1


# --- Stage 4.4 final corrective pass -----------------------------------------------------------------------------

@pytest.mark.parametrize("value", [10**400, 10**5000, -10**5000], ids=["1e400", "1e5000", "-1e5000"])
def test_huge_integer_times_give_bounded_input_errors(final, value):
    with pytest.raises(InputError, match="outside") as e:
        parse_time(value)
    assert len(str(e.value)) < 200 and "digits" in str(e.value)
    rec = [{"t": value, "source": "wazuh", "alert_type": "W:31101", "host_role": "webserver"}]
    with pytest.raises(InputError, match=r"alerts\[0\]\.t"):
        final.predict(rec)


def test_long_strings_in_errors_are_bounded():
    with pytest.raises(InputError) as e:
        parse_time("x" * 100_000)
    assert len(str(e.value)) < 200


def test_unknown_warning_describes_pooled_features_precisely(final):
    msg = next(w["message"] for w in final.predict(toy(types=("W:31101", "W:999999"))).warnings
               if w["code"] == "unknown_alert_types")
    assert "at least one feature" in msg and "window counts are pooled" not in msg


def test_cap_warning_separates_the_feature_cap_from_the_training_range(final):
    a = toy()
    msg = next(w["message"] for w in final.predict(a, tau=a.t.max() + final.cap_s).warnings
               if w["code"] == "secs_since_last_alert_capped")
    assert "feature cap" in msg and "training" not in msg            # the manifest records no training gap range
    assert "not recorded in the manifest" in pr.__doc__ and "2054" in pr.__doc__


def test_docstring_states_the_paired_mirror_rule():
    doc = " ".join(pr.__doc__.split())
    assert "paired one-to-one" in doc and "Unpaired" in doc and "normalised records" in doc


def test_missing_checked_source_file_is_an_artifact_error(final, monkeypatch, tmp_path):
    monkeypatch.setattr(pr, "ROOT", str(tmp_path))
    with pytest.raises(art.ArtifactError, match="cannot read checked file") as e:
        pr.check_inference_sources(final.manifest)
    assert isinstance(e.value.__cause__, OSError)


@pytest.mark.parametrize("path", ["code.git_commit", "code.source_sha256", "config.bin_s", "config.features.windows_s",
                                  "config.features.secs_since_last_cap_s", "config.features.recency_cap_s",
                                  "config.vocabulary.min_train_scenarios", "config.classes.next_stage"])
def test_incomplete_manifest_fails_at_load(final, tmp_path, path):
    m = copy.deepcopy(final.manifest)
    node, (*head, last) = m, path.split(".")
    for k in head:
        node = node[k]
    del node[last]
    d = tmp_path / "rf_recency_v1"
    d.mkdir()
    art.write_json(str(d / "manifest.json"), m)
    with pytest.raises(art.ArtifactError, match=path.replace(".", r"\.")):
        Predictor.load(models_dir=str(tmp_path))


def test_default_tau_cannot_reach_the_2100_limit(final):
    a = toy(n=3).assign(t=[pr.T_MAX - 10, pr.T_MAX - 5, float(np.nextafter(pr.T_MAX, 0))])
    with pytest.raises(InputError, match="default tau"):
        final.predict(a)
    assert final.predict(a.iloc[:2]).status == "ok"


@pytest.mark.parametrize("frame", [pd.DataFrame(), pd.DataFrame(columns=["t", "source", "alert_type"])])
def test_empty_dataframe_with_bad_schema_is_rejected(final, frame):
    with pytest.raises(InputError, match="missing columns"):
        final.predict(frame)


def test_empty_dataframe_with_good_schema_abstains(final):
    assert final.predict(toy().iloc[:0], tau=1.7e9).status == "abstained"


@pytest.mark.parametrize("name", [" W:31101", "W:31101 ", "W:31101\n"])
def test_alert_types_with_surrounding_whitespace_are_rejected(final, name):
    with pytest.raises(InputError, match="whitespace"):
        final.predict(toy().assign(alert_type=lambda d: np.where(d.index == 3, name, d.alert_type)))


def test_role_vocabulary_requires_every_window_like_types():
    cols = ["c:w10|R:a", "c:w60|R:a", "c:w10|R:b", "c:w10|W:1", "c:w60|W:1", "c:w10|W:2", "c:rec|W:3"]
    types, roles = pr._vocabulary(cols, ["c:w10", "c:w60"])
    assert types == {"W:1"} and roles == {"a"}


def test_results_are_strict_json_when_abstained_normal_and_capped(final):
    a = toy()
    states = {"abstained": final.predict([], tau=1.7e9), "ok": final.predict(a),
              "capped": final.predict(a, tau=a.t.max() + final.cap_s)}
    assert states["abstained"].status == "abstained" and states["ok"].status == "ok"
    assert "secs_since_last_alert_capped" in codes(states["capped"])
    for r in states.values():
        assert json.loads(json.dumps(r.to_dict(), allow_nan=False)) == r.to_dict()


# --- Stage 4.4 manifest and input-validation hardening ----------------------------------------------------------

def _set(m, path, value):
    *head, last = path.split(".")
    node = m
    for k in head:
        node = node[k]
    if value is _DELETE:
        del node[last]
    else:
        node[last] = value


_DELETE = object()


@pytest.fixture
def load_with(final, tmp_path):
    """Write a modified copy of the real manifest next to a copy of the real final model, then load it."""
    import shutil

    def run(path=None, value=None, raw=None):
        d = tmp_path / "rf_recency_v1"
        d.mkdir(exist_ok=True)
        shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib"), d / "model.joblib")
        if isinstance(raw, bytes):
            (d / "manifest.json").write_bytes(raw)
        elif raw is not None:
            (d / "manifest.json").write_text(raw)
        else:
            m = copy.deepcopy(final.manifest)
            _set(m, path, value)
            art.write_json(str(d / "manifest.json"), m)
        return Predictor.load(models_dir=str(tmp_path))
    return run


def test_unmodified_manifest_copy_loads(load_with):
    assert load_with("model_id", "rf_recency_v1").predict(toy()).status == "ok"


@pytest.mark.parametrize("path, value, message", [
    ("config.features.windows_s", [60, 300], "windows"),                 # reproduced silent case
    ("config.features.windows_s", [10, 60, 300, 1200], "windows"),
    ("config.bin_s", 5, "windows"),
    ("config.features.windows_s", [], "windows_s"),
    ("config.features.windows_s", "900", "windows_s"),
    ("config.features.windows_s", [10, 60, 300, True], "windows_s"),
    ("config.features.windows_s", [10, 60, 300, 900, 900], "windows_s"),
    ("config.features.windows_s", [10, 60, -300, 900], "windows_s"),
    ("config.bin_s", "10", "bin_s"), ("config.bin_s", True, "bin_s"), ("config.bin_s", 0, "bin_s"),
    ("config.bin_s", float("nan"), "bin_s"),
    ("config.features.recency_cap_s", None, "recency_cap_s"), ("config.features.recency_cap_s", False, "recency_cap_s"),
    ("config.features.secs_since_last_cap_s", -1, "secs_since_last_cap_s"),
    ("config.features.secs_since_last_cap_s", "3600", "secs_since_last_cap_s"),
    ("config.vocabulary.min_train_scenarios", 2.5, "min_train_scenarios"),
    ("config.vocabulary.min_train_scenarios", True, "min_train_scenarios"),
    ("config.features", [], "features"),
    ("config.classes.next_action", _DELETE, r"config\.classes\.next_action"),
    ("config.classes.next_action", 5, "next_action"), ("config.classes.next_action", [], "next_action"),
    ("config.classes.next_action", ["END"] * 8, "next_action"),
    ("config.classes.next_action", ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                                    "privilege_escalation"], "next_action"),             # END missing
    ("config.classes.next_action", ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                                    "privilege_escalation", "END", "exfiltration"], "next_action"),   # unsupported
    ("config.classes.next_action", ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                                    "privilege_escalation", 7], "next_action"),
    ("config.classes.next_stage", ["INITIAL_ACCESS", "EXECUTION", "PRIV_ESC", "END", "LATERAL"], "next_stage"),
    ("models.final.classes.next_action", ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                                          "privilege_escalation", "END"], "disagrees"),   # order differs from classes_
    ("data", [], "data"), ("code.git_commit", 5, "git_commit"), ("code.git_commit", "", "git_commit"),
    ("code.source_sha256", [], "source_sha256"),
    ("models.final.train_scenarios", 5, "train_scenarios"), ("models.final.train_scenarios", [1, 2], "train_scenarios"),
    ("models.final.file", 5, "file"), ("models.final.held_out", 3, "held_out"),
])
def test_malformed_prediction_critical_manifest_fails_at_load(load_with, path, value, message):
    with pytest.raises(art.ArtifactError, match=message):
        load_with(path, value)


def test_invalid_manifest_json_is_an_artifact_error(load_with):
    with pytest.raises(art.ArtifactError, match="JSON"):
        load_with(raw="{not json")


def test_direct_construction_with_mismatched_windows_is_refused(final):
    m = copy.deepcopy(final.manifest)
    m["config"]["features"]["windows_s"] = [60, 300]
    with pytest.raises(art.ArtifactError, match="windows"):
        Predictor(final.model, m, "final")


def test_windows_come_from_the_feature_pipeline_helper(final):
    """windows_s=[60, 300, 900] yields the same columns as training (window_bins always adds the 1-bin window), so
    it must load and give exactly the evidence of the real config."""
    from src.sequence.samples import window_bins
    m = copy.deepcopy(final.manifest)
    m["config"]["features"]["windows_s"] = [60, 300, 900]
    p = Predictor(final.model, m, "final")
    assert p.windows == [k * p.bin_s for k in window_bins(p.bin_s, [60, 300, 900])] == [10, 60, 300, 900]
    a = toy(types=("W:31101", "W:2501", "W:999999"), roles=("webserver", None))
    assert p.predict(a).to_dict()["evidence"] == final.predict(a).to_dict()["evidence"]


@pytest.mark.parametrize("bad", [np.array(["wazuh", "aminer"]), {"name": "wazuh"}, 5, b"wazuh"],
                         ids=["array", "mapping", "int", "bytes"])
def test_non_string_sources_are_input_errors(final, bad):
    rec = [{"t": 1.7e9, "source": bad, "alert_type": "W:31101", "host_role": "webserver"}]
    with pytest.raises(InputError, match="source"):
        final.predict(rec)


@pytest.mark.parametrize("col", ["source", "t", "alert_type", "host_role"])
def test_duplicate_required_columns_are_input_errors(final, col):
    a = toy()
    with pytest.raises(InputError, match="duplicate"):
        final.predict(pd.concat([a, a[[col]]], axis=1))


def test_complex_times_are_rejected(final):
    with pytest.raises(InputError, match="complex"):
        final.predict(toy().assign(t=lambda d: d.t + 1j))
    for v in (1.7e9 + 0j, np.complex128(1.7e9)):
        with pytest.raises(InputError, match="complex"):
            parse_time(v)


def test_nat_is_reported_as_missing_time(final):
    with pytest.raises(InputError, match="missing time"):
        parse_time(pd.NaT)
    a = toy().assign(t=lambda d: pd.to_datetime(d.t, unit="s", utc=True))
    a.loc[2, "t"] = pd.NaT
    with pytest.raises(InputError, match=r"alerts\[2\]\.t: missing time"):
        final.predict(a)


def test_tied_latest_alerts_of_a_type_are_all_counted(final):
    a = toy(n=30, span=100)                               # known types only, all within the last ~100 s
    tau = float(a.t.max()) + 1
    tied = pd.DataFrame([{"t": tau - 2000, "source": "wazuh", "alert_type": "W:999999", "host_role": "webserver"}] * 2)
    r = final.predict(pd.concat([a, tied]), tau=tau)      # outside every count window; both set the recency value
    assert r.evidence["unknown_type_alerts"] == 2
    assert "share the latest" in " ".join(pr.__doc__.split())


# --- Stage 4.4 final fail-closed configuration hardening ---------------------------------------------------------

@pytest.mark.parametrize("path, value", [("config.features.recency_cap_s", 3600), ("config.features.recency_cap_s", 7201),
                                         ("config.features.secs_since_last_cap_s", 1800),
                                         ("config.features.secs_since_last_cap_s", 7200)])
def test_changed_caps_fail_at_load(load_with, path, value):
    with pytest.raises(art.ArtifactError, match=path.rsplit(".", 1)[1] + ".*pinned"):
        load_with(path, value)


@pytest.mark.parametrize("key", ["recency_cap_s", "secs_since_last_cap_s"])
def test_direct_construction_cannot_bypass_the_cap_check(final, key):
    m = copy.deepcopy(final.manifest)
    m["config"]["features"][key] = 3600 if key == "recency_cap_s" else 1800
    with pytest.raises(art.ArtifactError, match=key):
        Predictor(final.model, m, "final")


@pytest.mark.parametrize("path, value, message", [
    ("config.bin_s", 10**400, "bin_s"), ("config.bin_s", 1e-320, "bin_s"), ("config.bin_s", 10.0, "bin_s"),
    ("config.features.secs_since_last_cap_s", 10**400, "secs_since_last_cap_s"),
    ("config.features.recency_cap_s", -10**400, "recency_cap_s"),
    ("config.vocabulary.min_train_scenarios", 10**400, "min_train_scenarios"),
    ("config.features.windows_s", [10, 60, 300, 10**400], "windows_s"),
    ("config.features.windows_s", [10, 60, 300, 900.0], "windows_s"),           # non-integer type
    ("config.features.windows_s", [10, 60, 300, 905], "multiple"),               # would round onto the 900 s window
    ("config.features.windows_s", [10, 60, 300, 900, 200_000], "10000 bins"),   # bounded before any probe
], ids=["bin_1e400", "bin_1e-320", "bin_float", "secs_1e400", "rec_neg_1e400", "min_1e400", "win_1e400", "win_float",
        "win_905", "win_200000"])
def test_extreme_and_unsupported_numbers_are_artifact_errors(load_with, path, value, message):
    with pytest.raises(art.ArtifactError, match=message):
        load_with(path, value)


def test_excessive_windows_are_rejected_without_probing(final, monkeypatch):
    m = copy.deepcopy(final.manifest)
    m["config"]["features"]["windows_s"] = [10, 60, 300, 900, 10**12]
    monkeypatch.setattr(art, "features_at", lambda *a, **k: pytest.fail("probe must not run"))
    with pytest.raises(art.ArtifactError, match="10000 bins"):
        art.check_config_types(m)


def test_json_integer_over_the_conversion_limit_is_an_artifact_error(final, load_with):
    raw = json.dumps(final.manifest).replace('"bin_s": 10', '"bin_s": 1' + "0" * 5000, 1)
    with pytest.raises(art.ArtifactError, match="JSON") as e:
        load_with(raw=raw)
    assert isinstance(e.value.__cause__, ValueError) and len(str(e.value)) < 500


def test_non_utf8_manifest_is_an_artifact_error(load_with):
    with pytest.raises(art.ArtifactError, match="UTF-8") as e:
        load_with(raw=b"\xff\xfe{}")
    assert isinstance(e.value.__cause__, UnicodeDecodeError)


@pytest.mark.parametrize("role", [5, ["webserver"], {"r": 1}, b"webserver", 3.5], ids=["int", "list", "dict", "bytes", "float"])
def test_non_string_host_roles_are_input_errors(final, role):
    rec = [{"t": 1.7e9, "source": "wazuh", "alert_type": "W:31101", "host_role": role}]
    with pytest.raises(InputError, match="host_role"):
        final.predict(rec)


@pytest.mark.parametrize("role", [None, float("nan"), pd.NA, ""], ids=["None", "nan", "NA", "empty"])
def test_documented_missing_roles_map_to_unmapped(final, role):
    rec = [{"t": 1.7e9, "source": "wazuh", "alert_type": "W:31101", "host_role": role}]
    assert final.predict(rec).evidence["unmapped_role_alerts"] == 1


def test_numpy_nat_is_missing_time(final):
    with pytest.raises(InputError, match="missing time"):
        parse_time(np.datetime64("NaT", "ns"))
    with pytest.raises(InputError, match="tau: missing time"):
        final.predict(toy(), tau=np.datetime64("NaT", "ns"))


def test_missing_target_forest_is_refused(final):
    m = copy.copy(final.model)
    m.rf = {"next_action": final.model.rf["next_action"]}
    with pytest.raises(art.ArtifactError, match="next_stage"):
        Predictor(m, final.manifest, "final")


@pytest.mark.parametrize("path, value, message", [
    ("config.targets", ["next_action"], "targets"), ("config.targets", ["next_stage", "next_action"], "targets"),
    ("config.targets", _DELETE, r"config\.targets"),
    ("models.final.classes", {"next_action": ["END", "cracking", "dirb", "privilege_escalation", "reverse_shell",
                                              "service_scans", "webshell", "wpscan"]}, "classes"),
])
def test_targets_model_entries_and_classes_must_agree(load_with, path, value, message):
    with pytest.raises(art.ArtifactError, match=message):
        load_with(path, value)


def test_class_contract_violation_names_the_fold_requirement(load_with):
    classes = ["INITIAL_ACCESS", "CREDENTIAL_ACCESS", "EXECUTION", "PRIV_ESC", "END", "LATERAL"]
    with pytest.raises(art.ArtifactError, match="every model, including each fold model, must"):
        load_with("config.classes.next_stage", classes)


# --- Stage 4.4 final correctness and API-integrity pass ----------------------------------------------------------

BOUND = 1000          # every diagnostic must stay short, whatever the size of the offending value


@pytest.mark.parametrize("path, value, message", [
    ("config.sources.pipeline.sha256", "0" * 64, "pipeline"),                       # altered training-time hash
    ("config.sources.phase3c.sha256", "0" * 64, "phase3c"),
    ("config.sources.pipeline", _DELETE, r"config\.sources\.pipeline"),             # missing
    ("config.sources.pipeline.sha256", "not-a-hash", r"config\.sources\.pipeline"), # malformed
    ("config.sources.pipeline.path", "configs/models.yaml", "differs from the training-time"),   # wrong file
    ("config.sources.pipeline.path", "../../etc/passwd", "outside"),
    ("config.sources.pipeline.path", "configs/no_such_file.yaml", "cannot read"),
    ("config.sources", _DELETE, r"config\.sources"),
    ("config.candidate", "A_original", "recency_cap_s"),                            # other verified candidate
    ("config.features.recency_cap_s", 7200.0, "integer"), ("config.features.secs_since_last_cap_s", 3600.0, "integer"),
])
def test_caps_come_from_hash_verified_training_configs(load_with, path, value, message):
    with pytest.raises(art.ArtifactError, match=message):
        load_with(path, value)


def test_cap_provenance_does_not_read_the_current_final_config(load_with, monkeypatch):
    import src.predict.config as pc
    monkeypatch.setattr(pc, "load_final_config", lambda *a, **k: pytest.fail("must not consult mutable current config"))
    monkeypatch.setattr(pc, "final_inputs", lambda *a, **k: pytest.fail("must not consult mutable current config"))
    assert load_with("model_id", "rf_recency_v1").predict(toy()).status == "ok"


def test_unparsable_verified_source_is_an_artifact_error(final, load_with):
    card = "models/rf_recency_v1/MODEL_CARD.md"                       # right hash, wrong kind of file
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s"):
        load_with("config.sources.pipeline", {"path": card, "sha256": art.sha256_file(os.path.join(art.ROOT, card))})


def _mutated(final, path, value):
    m = copy.deepcopy(final.manifest)
    _set(m, path, value)
    return m


@pytest.mark.parametrize("path, value", [
    ("config.features.recency_cap_s", _DELETE), ("config.features", []), ("config", "x"), ("models", []),
    ("models.final", _DELETE), ("code", _DELETE), ("config.sources", _DELETE), ("config.vocabulary", _DELETE),
    ("models.final.classes", _DELETE), ("data", None), ("packages", _DELETE),
])
def test_direct_construction_rejects_malformed_manifests(final, path, value):
    with pytest.raises(art.ArtifactError):
        Predictor(final.model, _mutated(final, path, value), "final")


@pytest.mark.parametrize("manifest", [[], None, "manifest", 5])
def test_direct_construction_rejects_non_mapping_manifests(final, manifest):
    with pytest.raises(art.ArtifactError):
        Predictor(final.model, manifest, "final")


@pytest.mark.parametrize("path, value, message", [
    ("models.final.feature_columns_sha256", "0" * 64, "feature schema"),
    ("models.final.classes.next_action", ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell",
                                          "privilege_escalation", "END"], "disagrees"),
    ("config.features.recency_cap_s", 3600, "recency_cap_s"),
    ("config.sources.pipeline.sha256", "0" * 64, "pipeline"),
    ("config.features.windows_s", [60, 300], "windows"),
])
def test_direct_construction_and_load_apply_the_same_validation(final, load_with, path, value, message):
    with pytest.raises(art.ArtifactError, match=message):
        Predictor(final.model, _mutated(final, path, value), "final")
    with pytest.raises(art.ArtifactError, match=message):
        load_with(path, value)


@pytest.mark.parametrize("name", ["fold:nope", "", 5, None, "x" * 1_000_000], ids=["unknown", "empty", "int", "None", "huge"])
def test_unknown_model_identity_is_refused(final, name):
    with pytest.raises(art.ArtifactError, match="model name") as e:
        Predictor(final.model, final.manifest, name)
    assert len(str(e.value)) < BOUND


def test_model_under_another_identity_is_refused(final):
    fox = Predictor.load(fold="fox").model                            # trained on wilson, so it cannot be fold:wilson
    with pytest.raises(art.ArtifactError):
        Predictor(fox, final.manifest, "fold:wilson")
    with pytest.raises(art.ArtifactError):
        Predictor(fox, final.manifest, "final")


@pytest.mark.parametrize("model", [object(), None, "model", {"rf": {}}], ids=["object", "None", "str", "dict"])
def test_wrong_model_type_is_refused(final, model):
    with pytest.raises(art.ArtifactError, match="RandomForest"):
        Predictor(model, final.manifest, "final")


def test_fold_model_missing_a_class_is_refused(final):
    fold = Predictor.load(fold="fox")
    m = copy.copy(fold.model)
    m.rf = dict(fold.model.rf)
    narrowed = copy.copy(m.rf["next_stage"])
    narrowed.classes_ = narrowed.classes_[:-1]
    # internally consistent, like a forest whose training data lacked the last class: k-1 classes in every part
    from sklearn.tree import DecisionTreeClassifier
    k, n = len(narrowed.classes_), narrowed.n_features_in_
    narrowed.n_classes_, narrowed.n_estimators = k, 1
    narrowed.estimators_ = [DecisionTreeClassifier(random_state=0).fit(np.eye(k, n), np.arange(k))]
    m.rf["next_stage"] = narrowed
    with pytest.raises(art.ArtifactError, match="every model, including each fold model"):
        Predictor(m, fold.manifest, "fold:fox")


@pytest.mark.parametrize("value, message", [
    (np.timedelta64(1600000000, "ns"), "timedelta"), (np.timedelta64(1700000000, "s"), "timedelta"),
    (np.timedelta64("NaT", "ns"), "missing time"), (np.timedelta64("NaT", "s"), "missing time"),
    (pd.Timedelta(seconds=5), "timedelta"), (__import__("datetime").timedelta(seconds=5), "timedelta")],
    ids=["td_ns", "td_s", "td_nat_ns", "td_nat_s", "pd_timedelta", "py_timedelta"])
def test_timedeltas_are_never_timestamps(final, value, message):
    with pytest.raises(InputError, match=message):
        parse_time(value)
    with pytest.raises(InputError, match="tau: " + message):
        final.predict(toy(), tau=value)
    rec = [{"t": value, "source": "wazuh", "alert_type": "W:31101", "host_role": "webserver"}]
    with pytest.raises(InputError, match=r"alerts\[0\]\.t"):
        final.predict(rec)


HUGE = "x" * 5_000_000


@pytest.mark.parametrize("path, value", [
    ("model_id", HUGE), ("status", HUGE), ("packages.scikit_learn", HUGE), ("models.final.file", HUGE),
    ("models.final.file", "../" + HUGE), ("config.features.windows_s", list(range(10, 100_000, 10))),
    ("config.classes.next_action", [HUGE]), ("code.git_commit", 10**4000),     # json.dumps itself refuses > 4300 digits
], ids=["model_id", "status", "package", "file", "file_escape", "many_windows", "class_name", "huge_int"])
def test_manifest_diagnostics_are_bounded(load_with, path, value):
    with pytest.raises(art.ArtifactError) as e:
        load_with(path, value)
    assert len(str(e.value)) < BOUND


def test_model_id_fold_and_entry_name_diagnostics_are_bounded(final, tmp_path):
    import shutil
    for call in (lambda: art.model_dir_for(HUGE), lambda: Predictor.load(fold=HUGE)):
        with pytest.raises(art.ArtifactError) as e:
            call()
        assert len(str(e.value)) < BOUND
    m = copy.deepcopy(final.manifest)
    m["models"]["y" * 1_000_000] = m["models"]["final"]                # huge entry name, listed in the error
    d = tmp_path / "rf_recency_v1"
    d.mkdir()
    shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib"), d / "model.joblib")
    art.write_json(str(d / "manifest.json"), m)
    with pytest.raises(art.ArtifactError) as e:
        Predictor.load(fold="nope", models_dir=str(tmp_path))
    assert len(str(e.value)) < BOUND


def test_many_entry_names_in_diagnostics_are_bounded(final, tmp_path):
    import shutil
    m = copy.deepcopy(final.manifest)
    for i in range(50_000):
        m["models"][f"fold:s{i}"] = m["models"]["final"]
    d = tmp_path / "rf_recency_v1"
    d.mkdir()
    shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib"), d / "model.joblib")
    art.write_json(str(d / "manifest.json"), m)
    with pytest.raises(art.ArtifactError) as e:
        Predictor.load(fold="nope", models_dir=str(tmp_path))
    assert len(str(e.value)) < BOUND


def test_deeply_nested_manifest_fails_quickly(load_with):
    import time
    t0 = time.perf_counter()
    with pytest.raises(art.ArtifactError, match="JSON") as e:
        load_with(raw="[" * 200_000 + "]" * 200_000)
    assert isinstance(e.value.__cause__, RecursionError) and time.perf_counter() - t0 < 5


def test_window_count_is_bounded_before_probing(final, monkeypatch):
    m = copy.deepcopy(final.manifest)
    m["config"]["features"]["windows_s"] = [10 * i for i in range(1, art.MAX_WINDOWS + 2)]
    monkeypatch.setattr(art, "features_at", lambda *a, **k: pytest.fail("probe must not run"))
    with pytest.raises(art.ArtifactError, match=f"at most {art.MAX_WINDOWS} windows"):
        art.check_config_types(m)


# --- Stage 4.4 final defect closure ------------------------------------------------------------------------------

@pytest.mark.parametrize("path, value", [
    ("config.sources.pipeline.path", "configs/pipe\0line.yaml"), ("config.sources.phase3c.path", "\0"),
    ("models.final.file", "model\0.joblib")], ids=["pipeline", "phase3c", "model_file"])
def test_nul_byte_in_a_recorded_path_is_an_artifact_error(final, load_with, path, value):
    with pytest.raises(art.ArtifactError, match="NUL"):
        load_with(path, value)
    with pytest.raises(art.ArtifactError, match="NUL"):
        Predictor(final.model, _mutated(final, path, value), "final")


def _copy_set(final, tmp_path, model=None):
    """tmp_path/rf_recency_v1 with the real manifest and model (or `model`, with its hash recorded in the manifest)."""
    import shutil
    d = tmp_path / "rf_recency_v1"
    d.mkdir()
    m = copy.deepcopy(final.manifest)
    if model is None:
        shutil.copy(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib"), d / "model.joblib")
    else:
        __import__("joblib").dump(model, d / "model.joblib")
        m["models"]["final"]["sha256"] = art.sha256_file(str(d / "model.joblib"))
    art.write_json(str(d / "manifest.json"), m)
    return d


@pytest.mark.skipif(os.geteuid() == 0, reason="root can read unreadable files")
@pytest.mark.parametrize("victim", ["manifest.json", "model.joblib"])
def test_unreadable_manifest_or_model_file_is_an_artifact_error(final, tmp_path, victim):
    f = _copy_set(final, tmp_path) / victim
    f.chmod(0)
    try:
        with pytest.raises(art.ArtifactError) as e:
            Predictor.load(models_dir=str(tmp_path))
        assert isinstance(e.value.__cause__, PermissionError)
    finally:
        f.chmod(0o600)


@pytest.mark.parametrize("name, value", [
    ("final", ["harrison", "russellmitchell", "santos", "shaw", "wardbeck", "wheeler", "wilson"]),
    ("final", ["fox", "fox", "harrison", "russellmitchell", "santos", "shaw", "wardbeck", "wheeler", "wilson"]),
    ("final", ["fox", "harrison", "russellmitchell", "santos", "shaw", "wardbeck", "wheeler", "wilson", "atlantis"]),
    ("fold:fox", ["harrison", "russellmitchell", "santos", "shaw", "wardbeck", "wheeler"])],
    ids=["missing", "duplicate", "extra", "fold_missing"])
def test_model_training_scenarios_must_equal_the_manifest_entry(final, load_with, name, value):
    model = final.model if name == "final" else Predictor.load(fold="fox").model
    with pytest.raises(art.ArtifactError, match="lists train_scenarios"):
        Predictor(model, _mutated(final, f"models.{name}.train_scenarios", value), name)
    if name == "final":
        with pytest.raises(art.ArtifactError, match="lists train_scenarios"):
            load_with(f"models.{name}.train_scenarios", value)


def _broken(final, how):
    """A shallow copy of the final model (own ft, rf dict and forests) with one internal damaged by `how`."""
    m = copy.copy(final.model)
    m.ft = copy.copy(final.model.ft)
    m.rf = {t: copy.copy(rf) for t, rf in final.model.rf.items()}
    for rf in m.rf.values():
        rf.estimators_ = list(rf.estimators_)                      # own list: damaging it leaves the shared model intact
    how(m)
    return m


def _swap_index(m):
    cols = m.ft.columns
    m.ft.index = {**m.ft.index, cols[0]: 1, cols[1]: 0}         # same columns and hash, features land in wrong cells


def _tree_copy(t, i=0):
    """Deep copy of tree i of forest t (so its arrays can be damaged without touching the shared model)."""
    return lambda m: m.rf[t].__setattr__("estimators_", [copy.deepcopy(m.rf[t].estimators_[i])] + m.rf[t].estimators_[1:])


def _damage_tree(t, how):
    def run(m):
        _tree_copy(t)(m)
        how(m.rf[t].estimators_[0])
    return run


def _tiny_tree(m):
    from sklearn.tree import DecisionTreeClassifier
    tree = DecisionTreeClassifier(random_state=0).fit(np.eye(8)[:, :3], np.arange(8))   # 3 features, 8 classes
    m.rf["next_action"].estimators_ = [tree] + m.rf["next_action"].estimators_[1:]


def _tiny_tree_relabelled(m):
    _tiny_tree(m)
    m.rf["next_action"].estimators_[0].n_features_in_ = 315          # attribute claims 315, structure has 3


BROKEN = {                                      # name -> (damage, the exact validation condition that must fire)
    "rf_None": (lambda m: setattr(m, "rf", None), "model has forests"),
    "rf_list": (lambda m: setattr(m, "rf", list(m.rf.values())), "model has forests"),
    "rf_int_keys": (lambda m: setattr(m, "rf", {0: m.rf["next_action"], 1: m.rf["next_stage"]}), "model has forests"),
    "rf_missing_target": (lambda m: m.rf.pop("next_stage"), "model has forests"),
    "forest_object": (lambda m: m.rf.__setitem__("next_action", object()), "not a RandomForestClassifier"),
    "forest_no_classes": (lambda m: delattr(m.rf["next_action"], "classes_"), "classes_ must be"),
    "classes_list": (lambda m: setattr(m.rf["next_action"], "classes_", list(m.rf["next_action"].classes_)),
                     "classes_ must be"),
    "classes_2d": (lambda m: setattr(m.rf["next_action"], "classes_", m.rf["next_action"].classes_.reshape(1, -1)),
                   "classes_ must be"),
    "classes_int": (lambda m: setattr(m.rf["next_stage"], "classes_", np.arange(len(m.rf["next_stage"].classes_))),
                    "classes_ must be"),
    "classes_unsorted": (lambda m: setattr(m.rf["next_action"], "classes_", m.rf["next_action"].classes_[::-1].copy()),
                         "classes_ must be"),
    "n_features_str": (lambda m: setattr(m.rf["next_action"], "n_features_in_", "315"), "n_features_in_ must be"),
    "no_estimators": (lambda m: setattr(m.rf["next_action"], "estimators_", []), "estimators_ must be"),
    "n_estimators": (lambda m: setattr(m.rf["next_action"], "n_estimators", 3), "n_estimators must equal"),
    "n_classes_missing": (lambda m: delattr(m.rf["next_action"], "n_classes_"), "n_classes_ must equal"),
    "n_classes_3": (lambda m: setattr(m.rf["next_action"], "n_classes_", 3), "n_classes_ must equal"),
    "n_classes_str": (lambda m: setattr(m.rf["next_action"], "n_classes_", "x"), "n_classes_ must equal"),
    "n_outputs_missing": (lambda m: delattr(m.rf["next_action"], "n_outputs_"), "n_outputs_ must be 1"),
    "n_outputs_2": (lambda m: setattr(m.rf["next_action"], "n_outputs_", 2), "n_outputs_ must be 1"),
    "n_jobs_str": (lambda m: setattr(m.rf["next_action"], "n_jobs", "x"), "n_jobs must be"),
    "tree_None": (lambda m: setattr(m.rf["next_action"], "estimators_", [None] + m.rf["next_action"].estimators_[1:]),
                  r"estimators_\[0\] is NoneType"),
    "tree_str": (lambda m: setattr(m.rf["next_stage"], "estimators_", m.rf["next_stage"].estimators_[:-1] + ["x"]),
                 r"estimators_\[499\] is str"),
    "tree_unfitted": (lambda m: setattr(m.rf["next_action"], "estimators_",
                                        [__import__("sklearn.tree", fromlist=["x"]).DecisionTreeClassifier()]
                                        + m.rf["next_action"].estimators_[1:]), r"estimators_\[0\] is not fitted"),
    "tree_other_forest": (lambda m: setattr(m.rf["next_action"], "estimators_", [m.rf["next_stage"].estimators_[0]]
                                            + m.rf["next_action"].estimators_[1:]), r"estimators_\[0\] n_classes_"),
    "tree_tiny": (_tiny_tree, r"estimators_\[0\] n_features_in_"),
    "tree_structure_features": (_tiny_tree_relabelled, r"estimators_\[0\]\.tree_ does not match"),
    "tree_feature_index": (_damage_tree("next_action", lambda e: e.tree_.feature.__setitem__(0, 99_999)),
                           r"estimators_\[0\]\.tree_ is corrupt"),
    "tree_child_index": (_damage_tree("next_action", lambda e: e.tree_.children_left.__setitem__(0, 10**6)),
                         r"estimators_\[0\]\.tree_ is corrupt"),
    "tree_value_shape": (_damage_tree("next_stage", lambda e: setattr(e, "n_classes_", 8)), r"estimators_\[0\] n_classes_"),
    "tree_tree_None": (_damage_tree("next_action", lambda e: setattr(e, "tree_", None)), r"estimators_\[0\] is not fitted"),
    "ft_None": (lambda m: setattr(m, "ft", None), "transformer is"),
    "ft_no_columns": (lambda m: delattr(m.ft, "columns"), "feature columns must be"),
    "columns_tuple": (lambda m: setattr(m.ft, "columns", tuple(m.ft.columns)), "feature columns must be"),
    "columns_int": (lambda m: setattr(m.ft, "columns", list(range(len(m.ft.columns)))), "feature columns must be"),
    "columns_duplicate": (lambda m: setattr(m.ft, "columns", [m.ft.columns[0]] + m.ft.columns[:-1]),
                          "feature columns must be"),
    "index_swapped": (_swap_index, "feature index does not map"),
    "index_None": (lambda m: setattr(m.ft, "index", None), "feature index does not map"),
    "train_None": (lambda m: setattr(m.ft, "train_scenarios", None), "train_scenarios must be a set"),
    "train_ints": (lambda m: setattr(m.ft, "train_scenarios", {1, 2}), "train_scenarios must be a set"),
    "shadow_transform": (lambda m: setattr(m.ft, "transform", None), "overrides the method"),
    "shadow_predict_proba": (lambda m: setattr(m.rf["next_action"], "predict_proba", lambda X: None),
                             "overrides the method"),
    "shadow_tree_predict_proba": (_damage_tree("next_stage", lambda e: setattr(e, "predict_proba", None)),
                                  "overrides the method"),
    # D-1: loops in the node graph (predict() never returned on these)
    "tree_self_loop": (_damage_tree("next_action", lambda e: _loop(e, self_loop=True)), r"estimators_\[0\]\.tree_ is corrupt"),
    "tree_back_edge": (_damage_tree("next_action", lambda e: _loop(e, self_loop=False)), r"estimators_\[0\]\.tree_ is corrupt"),
    # D-2: array-valued feature count on a tree
    "tree_n_features_array": (_damage_tree("next_action", lambda e: setattr(e, "n_features_in_", np.array([315, 315]))),
                              r"estimators_\[0\] n_features_in_"),
    "tree_n_features_float": (_damage_tree("next_action", lambda e: setattr(e, "n_features_in_", 315.0)),
                              r"estimators_\[0\] n_features_in_"),
    # D-3: forest attributes predict_proba reads
    "n_jobs_zero": (lambda m: setattr(m.rf["next_action"], "n_jobs", 0), "n_jobs must be"),
    "n_jobs_missing": (lambda m: delattr(m.rf["next_action"], "n_jobs"), "n_jobs must be"),
    "verbose_missing": (lambda m: delattr(m.rf["next_action"], "verbose"), "verbose must be"),
    "verbose_None": (lambda m: setattr(m.rf["next_action"], "verbose", None), "verbose must be"),
    "verbose_str": (lambda m: setattr(m.rf["next_stage"], "verbose", "x"), "verbose must be"),
    "verbose_array": (lambda m: setattr(m.rf["next_action"], "verbose", np.array([0, 1])), "verbose must be"),
    "estimator_missing": (lambda m: delattr(m.rf["next_action"], "estimator"), "estimator must be"),
    "estimator_object": (lambda m: setattr(m.rf["next_action"], "estimator", object()), "estimator must be"),
    "estimator_None": (lambda m: setattr(m.rf["next_stage"], "estimator", None), "estimator must be"),
    "criterion_missing": (lambda m: delattr(m.rf["next_action"], "criterion"), "criterion must be"),
    "criterion_bogus": (lambda m: setattr(m.rf["next_action"], "criterion", "bogus"), "criterion must be"),
    "criterion_None": (lambda m: setattr(m.rf["next_stage"], "criterion", None), "criterion must be"),
    "criterion_array": (lambda m: setattr(m.rf["next_stage"], "criterion", np.array(["gini", "gini"])),
                        "criterion must be"),
    # D-4: leaf values (vote shares are built from them)
    "values_nan": (_damage_tree("next_action", lambda e: e.tree_.value.__setitem__((slice(None),), np.nan)),
                   r"estimators_\[0\]\.tree_ values"),
    "values_inf": (_damage_tree("next_action", lambda e: e.tree_.value.__setitem__((0, 0, 0), np.inf)),
                   r"estimators_\[0\]\.tree_ values"),
    "values_negative": (_damage_tree("next_stage", lambda e: e.tree_.value.__setitem__((-1, 0, 0), -0.5)),
                        r"estimators_\[0\]\.tree_ values"),
    "values_huge": (_damage_tree("next_action", lambda e: e.tree_.value.__setitem__((-1, 0, 0), 1e300)),
                    r"estimators_\[0\]\.tree_ values"),
}


def _loop(e, self_loop):
    """Point the left child of a split node (index i > 1) at itself or at an earlier split node."""
    left = e.tree_.children_left
    splits = np.flatnonzero(left != -1)
    i = int(splits[splits > 1][0])
    left[i] = i if self_loop else int(splits[(splits > 0) & (splits < i)][0])


@pytest.mark.parametrize("how", list(BROKEN), ids=list(BROKEN))
def test_malformed_model_internals_are_refused_by_direct_construction(final, how):
    damage, message = BROKEN[how]
    with pytest.raises(art.ArtifactError, match=message) as e:
        Predictor(_broken(final, damage), final.manifest, "final")
    assert len(str(e.value)) < BOUND


@pytest.mark.parametrize("how", ["rf_None", "classes_list", "columns_int", "index_swapped", "tree_None",
                                 "tree_other_forest", "n_classes_3", "tree_feature_index", "shadow_transform",
                                 "tree_self_loop", "tree_back_edge", "tree_n_features_array", "n_jobs_zero",
                                 "verbose_missing", "estimator_object", "criterion_bogus", "values_nan", "values_huge"])
def test_malformed_model_internals_are_refused_by_load(final, tmp_path, how):
    damage, message = BROKEN[how]
    _copy_set(final, tmp_path, _broken(final, damage))
    with pytest.raises(art.ArtifactError, match=message):
        Predictor.load(models_dir=str(tmp_path))


def test_intact_shallow_copy_is_accepted(final):
    assert Predictor(_broken(final, lambda m: None), final.manifest, "final").predict(toy()).status == "ok"


def _code_hash(final, rel, value):
    m = copy.deepcopy(final.manifest)
    m["code"]["source_sha256"][rel] = value
    return m


@pytest.mark.parametrize("make, message", [
    (lambda f: _mutated(f, "status", "staging"), "not verified"),
    (lambda f: _mutated(f, "packages.scikit_learn", "0.0.1"), "scikit_learn"),
    (lambda f: _mutated(f, "packages.numpy", "0.1"), "numpy"),
    (lambda f: _code_hash(f, "src/training/folds.py", "0" * 64), "inference code differs"),
    (lambda f: _code_hash(f, "src/preprocessing/alert_records.py", "0" * 64), "inference code differs"),
    (lambda f: {**copy.deepcopy(f.manifest), "data": {}}, "stage_mapping"),
], ids=["status", "sklearn", "numpy", "folds_code", "records_code", "stage_mapping"])
def test_direct_construction_applies_status_package_and_source_checks(final, make, message):
    with pytest.raises(art.ArtifactError, match=message):
        Predictor(final.model, make(final), "final")


def test_load_and_direct_construction_share_the_deployment_checks(final, load_with):
    for path, value, message in (("status", "staging", "not verified"), ("packages.scikit_learn", "0.0.1", "scikit_learn")):
        with pytest.raises(art.ArtifactError, match=message):
            load_with(path, value)
        with pytest.raises(art.ArtifactError, match=message):
            Predictor(final.model, _mutated(final, path, value), "final")


def test_config_source_files_have_a_documented_size_limit(final, load_with, monkeypatch):
    assert art.MAX_CONFIG_BYTES >= 64 * 1024                           # real configs are ~2 KB
    monkeypatch.setattr(art, "MAX_CONFIG_BYTES", 1000)                 # pipeline.yaml (1922 B) is now "oversized"
    with pytest.raises(art.ArtifactError, match="larger than"):
        Predictor(final.model, final.manifest, "final")
    with pytest.raises(art.ArtifactError, match="larger than"):
        load_with("model_id", "rf_recency_v1")


def test_oversized_config_file_is_hashed_in_bounded_reads(final, tmp_path, monkeypatch):
    big = tmp_path / "big.yaml"
    big.write_bytes(b"#" * (art.MAX_CONFIG_BYTES + 10))
    m = _mutated(final, "config.sources.pipeline", {"path": "big.yaml", "sha256": art.sha256_file(str(big))})
    monkeypatch.setattr(art, "ROOT", str(tmp_path))
    reads = []
    real_open = open

    class Spy:
        def __init__(self, fh):
            self.fh = fh

        def __enter__(self):
            return self

        def __exit__(self, *a):
            self.fh.close()

        def __getattr__(self, k):
            return getattr(self.fh, k)

        def read(self, n=-1):
            reads.append(n)
            return self.fh.read(n)

    monkeypatch.setattr(art, "open", lambda p, *a, **k: Spy(real_open(p, *a, **k)), raising=False)
    with pytest.raises(art.ArtifactError, match="larger than"):
        Predictor(final.model, m, "final")
    assert reads and all(0 < n <= 1 << 20 for n in reads) and len(reads) <= art.MAX_CONFIG_BYTES // (1 << 16) + 2


def test_deeply_nested_verified_yaml_is_an_artifact_error(final, tmp_path, monkeypatch, load_with):
    deep = tmp_path / "deep.yaml"
    deep.write_text("[" * 50_000 + "]" * 50_000)
    m = _mutated(final, "config.sources.pipeline", {"path": "deep.yaml", "sha256": art.sha256_file(str(deep))})
    monkeypatch.setattr(art, "ROOT", str(tmp_path))
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s") as e:
        Predictor(final.model, m, "final")
    assert isinstance(e.value.__cause__, RecursionError)
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s"):
        load_with("config.sources.pipeline", m["config"]["sources"]["pipeline"])


@pytest.mark.parametrize("old, new", [
    ('"status": "verified"', '"status": "staging", "status": "verified"'),
    ('"held_out": null', '"held_out": "fox", "held_out": null'),
    ('"bin_s": 10', '"bin_s": 10, "bin_s": 10'),
], ids=["top_level", "model_entry", "same_value"])
def test_duplicate_json_keys_are_refused(final, load_with, old, new):
    text = json.dumps(final.manifest, indent=1)
    assert old in text
    with pytest.raises(art.ArtifactError, match="duplicate key"):
        load_with(raw=text.replace(old, new, 1))


def test_duplicate_key_diagnostic_is_bounded(final, load_with):
    key = "x" * 1_000_000                      # two 1 MB keys: far beyond the bound, within MAX_MANIFEST_BYTES
    text = json.dumps(final.manifest, indent=1).replace('"status": "verified"',
                                                        f'"{key}": 1, "{key}": 2, "status": "verified"', 1)
    with pytest.raises(art.ArtifactError, match="duplicate key") as e:
        load_with(raw=text)
    assert len(str(e.value)) < BOUND


def test_provenance_documentation_states_that_any_config_edit_invalidates_the_model():
    for doc in (art.check_cap_provenance.__doc__, pr.__doc__):
        assert "including comments" in doc and "pipeline.yaml" in doc and "phase3c.yaml" in doc


def test_config_docstring_states_what_run_info_actually_pins():
    from src.predict import config
    doc = config.__doc__
    assert "rf_params" in doc and "recency_cap_s" in doc
    assert "not recorded" in doc and "secs_since_last_cap_s" in doc and "windows_s" in doc


# --- Stage 4.4 final model-integrity and input-contract corrections ----------------------------------------------

def test_every_shipped_model_passes_the_complete_internals_check(final, folds):
    for p in [final, *folds.values()]:
        art.check_model_internals(p.model)


@pytest.mark.parametrize("path, value", [
    ("config.sources.pipeline.path", "configs/\ud800.yaml"), ("config.sources.phase3c.path", "a\udcffb"),
    ("models.final.file", "model\ud800.joblib")], ids=["pipeline", "phase3c_escape_surrogate", "model_file"])
def test_lone_surrogates_in_recorded_paths_are_refused(final, load_with, path, value):
    with pytest.raises(art.ArtifactError, match="not valid UTF-8") as e:
        load_with(path, value)
    assert len(str(e.value)) < BOUND
    with pytest.raises(art.ArtifactError, match="not valid UTF-8"):
        Predictor(final.model, _mutated(final, path, value), "final")


@pytest.mark.parametrize("value", [["rf_recency_v1"], 5, None, "", "RF_v1", "rf_recency", "a" * 62 + "_v1",
                                   "rf_recency_v1\n", "x" * 1_000_000],
                         ids=["list", "int", "None", "empty", "upper", "unversioned", "too_long", "newline", "huge"])
def test_model_id_must_be_a_supported_identity(final, load_with, value):
    with pytest.raises(art.ArtifactError, match="model_id") as e:
        Predictor(final.model, _mutated(final, "model_id", value), "final")
    assert len(str(e.value)) < BOUND
    with pytest.raises(art.ArtifactError):
        load_with("model_id", value)


@pytest.mark.parametrize("value", [np.array(["rf_recency_v1"]), object(), np.str_("rf_recency_v1"), {"id": 1}],
                         ids=["ndarray", "object", "numpy_str", "dict"])
def test_non_json_model_ids_are_refused(final, value):
    with pytest.raises(art.ArtifactError):
        Predictor(final.model, _mutated(final, "model_id", value), "final")


@pytest.mark.parametrize("value", ["x" * 65, "1bb9 de0", "abc\n", "<script>", "é"],
                         ids=["too_long", "space", "newline", "markup", "non_ascii"])
def test_git_commit_is_validated_before_it_reaches_results(final, load_with, value):
    with pytest.raises(art.ArtifactError, match="git_commit"):
        Predictor(final.model, _mutated(final, "code.git_commit", value), "final")
    with pytest.raises(art.ArtifactError, match="git_commit"):
        load_with("code.git_commit", value)


def test_result_model_identity_is_plain_json(final, folds):
    for p in [final, folds["fox"]]:
        d = p.predict(toy()).to_dict()["model"]
        assert json.loads(json.dumps(d, allow_nan=False)) == d
        assert all(type(d[k]) is str for k in ("model_id", "model", "training_commit"))


def _verified_yaml(tmp_path, monkeypatch, final, text):
    f = tmp_path / "cfg.yaml"
    f.write_text(text)
    monkeypatch.setattr(art, "ROOT", str(tmp_path))
    return _mutated(final, "config.sources.pipeline", {"path": "cfg.yaml", "sha256": art.sha256_file(str(f))})


@pytest.mark.parametrize("text", ["x: 2001-13-45\n", "x: !!float 'abc'\n", "x: " + "9" * 5000 + "\n"],
                         ids=["bad_timestamp", "bad_float", "huge_int"])
def test_malformed_yaml_values_are_an_artifact_error(final, tmp_path, monkeypatch, load_with, text):
    m = _verified_yaml(tmp_path, monkeypatch, final, text)
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s") as e:
        Predictor(final.model, m, "final")
    assert isinstance(e.value.__cause__, ValueError)
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s"):
        load_with("config.sources.pipeline", m["config"]["sources"]["pipeline"])


@pytest.mark.parametrize("extra", ["\nfeatures:\n  secs_since_last_cap_s: 3600\n", "\nzz:\n  a: 1\n  a: 1\n"],
                         ids=["top_level_same_value", "nested"])
def test_duplicate_yaml_keys_are_refused(final, tmp_path, monkeypatch, load_with, extra):
    text = open(os.path.join(art.ROOT, "configs", "pipeline.yaml")).read() + extra
    m = _verified_yaml(tmp_path, monkeypatch, final, text)
    with pytest.raises(art.ArtifactError, match="duplicate key"):
        Predictor(final.model, m, "final")
    with pytest.raises(art.ArtifactError, match="duplicate key"):
        load_with("config.sources.pipeline", m["config"]["sources"]["pipeline"])


@pytest.mark.parametrize("name", ["pipeline", "phase3c", "models", "final_model"])
def test_strict_yaml_reads_the_real_configs_exactly_as_before(name):
    import yaml
    data = open(os.path.join(art.ROOT, json.load(open(REF))["config"]["sources"][name]["path"]), "rb").read()
    assert art.load_yaml_strict(data) == yaml.safe_load(data)


class _Opaque:
    pass


def _cyclic(final):
    m = copy.deepcopy(final.manifest)
    m["expected_performance"]["self"] = m["expected_performance"]
    return m


def _deep(final, n=10_000):
    m = copy.deepcopy(final.manifest)
    node = m["replay_verification"]
    for _ in range(n):
        node["x"] = {}
        node = node["x"]
    return m


@pytest.mark.parametrize("make", [
    lambda f: _mutated(f, "status", np.array(["verified"])), lambda f: _mutated(f, "config.bin_s", np.int64(10)),
    lambda f: _mutated(f, "config.bin_s", np.float64(10.0)), lambda f: _mutated(f, "data", {"x": _Opaque()}),
    lambda f: _mutated(f, "config.classes.next_stage", tuple(f.manifest["config"]["classes"]["next_stage"])),
    lambda f: _mutated(f, "models", {**f.manifest["models"], 5: f.manifest["models"]["final"]}),
    lambda f: _mutated(f, "packages.scikit_learn", np.str_("1.9.1")), lambda f: _mutated(f, "expected_performance", {1, 2}),
    _cyclic, _deep,
], ids=["ndarray", "np_int", "np_float", "object", "tuple", "int_key", "np_str", "set", "cycle", "deep"])
def test_direct_manifest_must_hold_only_json_values(final, make):
    with pytest.raises(art.ArtifactError, match="JSON") as e:
        Predictor(final.model, make(final), "final")
    assert len(str(e.value)) < BOUND


def test_predictor_owns_a_copy_of_the_manifest(final):
    m = copy.deepcopy(final.manifest)
    p = Predictor(final.model, m, "final")
    before = p.predict(toy()).to_dict()
    m["model_id"] = ["x"]
    m["models"]["final"]["train_scenarios"] = 5
    m["code"]["git_commit"] = "tampered"
    m["config"]["features"]["windows_s"] = [10]
    m["config"]["classes"]["next_stage"].append("BOGUS")
    assert p.predict(toy()).to_dict() == before
    assert p.manifest is not m and p.manifest == final.manifest


def test_manifest_size_limit_is_documented_and_checked_before_parsing(final, load_with, monkeypatch):
    assert os.path.getsize(REF) < art.MAX_MANIFEST_BYTES and art.MAX_MANIFEST_BYTES >= 1 << 20
    text = json.dumps(final.manifest, indent=1)
    monkeypatch.setattr(art.json, "load", lambda *a, **k: pytest.fail("oversized manifest must not be parsed"))
    monkeypatch.setattr(art.json, "loads", lambda *a, **k: pytest.fail("oversized manifest must not be parsed"))
    with pytest.raises(art.ArtifactError, match="larger than") as e:
        load_with(raw=text + " " * art.MAX_MANIFEST_BYTES)
    assert len(str(e.value)) < BOUND


@pytest.mark.parametrize("path, value", [
    ("status", HUGE), ("packages.scikit_learn", HUGE), ("config.classes.next_action", [HUGE]),
    ("code.git_commit", 10**5000), ("config.features.windows_s", list(range(10, 100_000, 10)))],
    ids=["status", "package", "class_name", "huge_int", "many_windows"])
def test_direct_construction_diagnostics_are_bounded(final, path, value):
    with pytest.raises(art.ArtifactError) as e:                       # the load path now stops at the size limit
        Predictor(final.model, _mutated(final, path, value), "final")
    assert len(str(e.value)) < BOUND


def test_many_entry_names_on_the_direct_path_are_bounded(final):
    m = copy.deepcopy(final.manifest)
    for i in range(50_000):
        m["models"][f"fold:s{i}"] = m["models"]["final"]
    with pytest.raises(art.ArtifactError) as e:
        Predictor(final.model, m, "fold:nope")
    assert len(str(e.value)) < BOUND


def test_yaml_arithmetic_overflow_is_an_artifact_error(final, tmp_path, monkeypatch, load_with):
    text = "features:\n  secs_since_last_cap_s: 1" + ":00" * 200 + ".0\n"     # base-60 float overflows (D-5)
    m = _verified_yaml(tmp_path, monkeypatch, final, text)
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s") as e:
        Predictor(final.model, m, "final")
    assert isinstance(e.value.__cause__, ArithmeticError)
    with pytest.raises(art.ArtifactError, match="secs_since_last_cap_s") as e:
        load_with("config.sources.pipeline", m["config"]["sources"]["pipeline"])
    assert isinstance(e.value.__cause__, ArithmeticError)
