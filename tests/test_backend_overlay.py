"""Stage 4.6.5: reference-only ground-truth overlay (endpoint 13), strictly separated from prediction.

Separation is proven three ways: statically (AST: only overlay.py touches labels.csv / load_labels /
checkpoint_table; overlay imports nothing from the prediction side and nothing there imports it), at runtime (a guard
on open() shows labels.csv is never opened by ingestion, predictions or timelines, and not at all while the overlay is
off), and by outcome (predictions are byte-identical with the overlay on or off, before or after overlay calls).
"""
import ast
import builtins
import hashlib
import io
import json
import os

import numpy as np
import pandas as pd
import pytest

from src.backend.app import create_app
from src.data import raw_manifest as rm
from src.data.labels import ROOT, load_config, load_labels
from src.data.raw_manifest import canonical_json
from src.evaluation.checkpoints import checkpoint_table
from src.predict import artifacts as art
from tests.test_backend_sessions import DECL, JSON, SC, client, err, make_root, session, settings, wait

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(art.MODELS_DIR, "rf_recency_v1", "model.joblib")),
                                reason="model binaries not present")
T0 = 1642724400.0                                               # 2022-01-21T00:20:00Z: SC[0]'s synthetic alerts
LABELS = ("scenario,attack,start,end\n"
          f"{SC[0]},network_scans,{T0 - 60},{T0 + 30}\n"
          f"{SC[0]},service_scans,{T0 + 30},{T0 + 90}\n"
          f"{SC[0]},dirb,{T0 + 90},{T0 + 150}\n"
          f"{SC[0]},cracking,{T0 + 150},{T0 + 200}\n"
          f"{SC[1]},wpscan,{T0 + 86400},{T0 + 86460}\n").encode()


def build(tmp_path_factory, overlay_on):
    root = tmp_path_factory.mktemp("data")
    make_root(root, labels=LABELS)
    tmp = tmp_path_factory.mktemp("audit")
    app = create_app(settings(tmp, max_sessions=64, max_queued_jobs=64, evaluation_overlay=overlay_on),
                     manifest_path=str(root / rm.MANIFEST_PATH), data_root=str(root))
    return app, root, tmp / "audit.jsonl"


@pytest.fixture(scope="module")
def on(tmp_path_factory):
    app, root, audit = build(tmp_path_factory, True)
    with client(app) as c:
        yield c, app, root, audit


@pytest.fixture(scope="module")
def off(tmp_path_factory):
    app, root, audit = build(tmp_path_factory, False)
    with client(app) as c:
        yield c, app, root, audit


@pytest.fixture
def label_guard(monkeypatch):
    """Records every attempt to open labels.csv (and lets it through, so the overlay itself still works)."""
    real, seen = builtins.open, []

    def guarded(f, *a, **k):
        if "labels.csv" in str(f):
            seen.append(str(f))
        return real(f, *a, **k)

    monkeypatch.setattr(builtins, "open", guarded)
    monkeypatch.setattr(io, "open", guarded)
    return seen


def ref(c, sc):
    return c.get(f"/api/v1/reference/{sc}")


def predictions(c, sid, taus):
    j = wait(c, c.post(f"/api/v1/sessions/{sid}/timelines", content=json.dumps({"taus": taus, "precondition": DECL}),
                       headers=JSON).json()["job_id"])
    assert j["state"] == "done"
    return [e["result"] for e in j["result"]["predictions"]]


def sha(o):
    return hashlib.sha256(canonical_json(o)).hexdigest()


# --- off by default --------------------------------------------------------------------------------------------

def test_committed_setting_keeps_the_overlay_off():
    from src.backend.settings import load_settings
    assert load_settings().evaluation_overlay is False


def test_disabled_overlay_answers_503_and_never_opens_labels(off, label_guard):
    c, _, _, _ = off
    err(ref(c, SC[0]), 503, "overlay_disabled")
    err(ref(c, "no-such-scenario"), 503, "overlay_disabled")                 # disabled wins: no lookup at all
    s, j = session(c, SC[0])
    assert j["state"] == "done"
    predictions(c, s["session_id"], [T0 + 60, T0 + 200])
    assert label_guard == []


# --- the reference itself ----------------------------------------------------------------------------------------

def test_reference_returns_steps_and_phase3c_checkpoints_marked_reference_only(on, label_guard):
    c, _, root, _ = on
    r = ref(c, SC[0])
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["reference_only"] is True and out["scenario"] == SC[0] and "never an input" in out["note"]
    m = rm.load_manifest(str(root / rm.MANIFEST_PATH))
    assert out["labels_sha256"] == m["files"][rm.LABELS]["sha256"] == hashlib.sha256(LABELS).hexdigest()
    cfg = load_config()
    cfg["paths"]["raw_dir"] = str(root / rm.RAW_DIR)
    lab = load_labels(cfg)
    assert out["steps"] == [{"attack": a, "stage": s, "case": k, "start": float(b), "end": float(e)}
                            for a, s, k, b, e in lab[lab.scenario == SC[0]][["attack", "stage", "case", "start",
                                                                             "end"]].itertuples(index=False)]
    cps, _ = checkpoint_table(lab, cfg, [0.25, 0.5, 0.75])
    exp = cps[cps.scenario == SC[0]]
    assert [x["tau"] for x in out["checkpoints"]] == list(exp.tau) and len(out["checkpoints"]) == len(exp) == 12
    assert [x["next_action"] for x in out["checkpoints"]] == list(exp.next_action)
    assert [x["next_action"] for x in out["checkpoints"]][::3] == ["service_scans", "dirb", "cracking", "END"]
    assert label_guard                                              # the overlay (and only it) read the file


def test_scenario_without_labels_returns_empty_lists(on):
    c, _, _, _ = on
    out = ref(c, SC[2]).json()
    assert out["steps"] == [] and out["checkpoints"] == []


@pytest.mark.parametrize("sc,status,code", [("nowhere", 404, "unknown_scenario"), ("a.b", 400, "invalid_request"),
                                            ("x" * 65, 400, "invalid_request")])
def test_reference_scenario_validation(on, sc, status, code):
    c, _, _, _ = on
    err(ref(c, sc), status, code)


def test_tampered_labels_fail_the_overlay_but_not_predictions(on):
    c, app, root, _ = on
    s, _ = session(c, SC[0])
    before = predictions(c, s["session_id"], [T0 + 60])
    p = root / rm.LABELS
    original = p.read_bytes()
    try:
        p.write_bytes(original.replace(b"dirb", b"wpsc"))
        e = err(ref(c, SC[0]), 503, "overlay_integrity_mismatch")
        assert "labels.csv" in e["message"]
        assert predictions(c, s["session_id"], [T0 + 60]) == before
        os.remove(p)
        err(ref(c, SC[0]), 503, "overlay_integrity_mismatch")
    finally:
        p.write_bytes(original)
    assert ref(c, SC[0]).status_code == 200


# --- predictions never depend on the overlay -------------------------------------------------------------------

def test_predictions_are_byte_identical_with_the_overlay_on_or_off(on, off):
    taus = [T0 + 1, T0 + 45, T0 + 100, T0 + 300]
    res = {}
    for name, (c, *_ ) in (("off", off), ("on", on)):
        s, _ = session(c, SC[0])
        res[name] = predictions(c, s["session_id"], taus)
    c = on[0]
    s, _ = session(c, SC[0])
    ref(c, SC[0])
    after = predictions(c, s["session_id"], taus)
    ref(c, SC[1])
    single = [c.post(f"/api/v1/sessions/{s['session_id']}/predictions", content=json.dumps({"tau": t, "precondition": DECL}),
                     headers=JSON).json()["result"] for t in taus]
    assert [sha(r) for r in res["off"]] == [sha(r) for r in res["on"]] == [sha(r) for r in after] == \
        [sha(r) for r in single]


def test_overlay_keeps_no_state_and_creates_nothing(on):
    c, app, _, _ = on
    st = app.state.sessions
    before = (st.counts(), dict(st.sessions), dict(st.jobs))
    for _ in range(3):
        ref(c, SC[0])
    assert (st.counts(), dict(st.sessions), dict(st.jobs)) == before
    import src.backend.overlay as ov
    assert not [k for k, v in vars(ov).items() if isinstance(v, (dict, list, pd.DataFrame)) and not k.startswith("_")]


def test_ingestion_and_prediction_never_open_labels_even_with_the_overlay_on(on, label_guard):
    c, _, _, _ = on
    s, j = session(c, SC[1])
    assert j["state"] == "done"
    predictions(c, s["session_id"], [T0 + 86400 + 30])
    c.post(f"/api/v1/sessions/{s['session_id']}/predictions", content=json.dumps({"precondition": DECL}), headers=JSON)
    assert label_guard == []
    ref(c, SC[1])
    assert label_guard                                             # opened only by the overlay request


def test_reference_reads_are_audited_separately_from_predictions(on):
    c, _, _, audit = on
    rid = ref(c, SC[0]).headers["x-request-id"]
    with open(audit) as fh:
        recs = [json.loads(l) for l in fh]
    rr = [r for r in recs if r["event"] == "reference_read" and r["request_id"] == rid]
    assert len(rr) == 1 and rr[0]["scenario"] == SC[0] and rr[0]["checkpoints"] == 12
    assert set(rr[0]) == {"ts_utc", "event", "instance_id", "request_id", "scenario", "labels_sha256", "steps",
                          "checkpoints"}
    for r in recs:
        if r["event"] == "prediction":
            assert not {"steps", "checkpoints", "labels_sha256", "next_action", "attack"} & set(r)


# --- static separation (AST) -----------------------------------------------------------------------------------

def _parse(rel):
    with open(os.path.join(ROOT, rel)) as fh:
        return ast.parse(fh.read())


def _modules(*dirs):
    for d in dirs:
        for f in sorted(os.listdir(os.path.join(ROOT, d))):
            if f.endswith(".py"):
                yield f"{d}/{f}", _parse(f"{d}/{f}")


def _imports(tree):
    out = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            out |= {a.name for a in n.names}
        elif isinstance(n, ast.ImportFrom):
            out |= {n.module or ""} | {f"{n.module}.{a.name}" for a in n.names}
    return out


def _docstrings(tree):
    return {id(n.body[0].value) for n in ast.walk(tree)
            if isinstance(n, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and n.body
            and isinstance(n.body[0], ast.Expr) and isinstance(n.body[0].value, ast.Constant)}


GROUND_TRUTH_NAMES = {"load_labels", "checkpoint_table", "overlay", "OverlayError"}


def test_only_overlay_references_ground_truth_inside_the_backend():
    offenders = []
    for path, tree in _modules("src/backend"):
        if path.endswith(("overlay.py", "app.py")):
            continue                                               # app.py only routes to overlay (checked below)
        docs = _docstrings(tree)
        for n in ast.walk(tree):
            if isinstance(n, ast.Name) and n.id in GROUND_TRUTH_NAMES or \
                    isinstance(n, ast.Attribute) and n.attr in GROUND_TRUTH_NAMES or \
                    isinstance(n, ast.Constant) and isinstance(n.value, str) and "labels.csv" in n.value \
                    and id(n) not in docs:
                offenders.append((path, getattr(n, "lineno", None)))
        if {i for i in _imports(tree) if i.endswith((".load_labels", ".checkpoint_table"))
                or i.startswith("src.evaluation")}:
            offenders.append((path, "imports ground-truth helpers"))
    assert offenders == []


def test_app_uses_overlay_only_in_the_reference_route():
    tree = _parse("src/backend/app.py")
    funcs = [f for f in ast.walk(tree) if isinstance(f, (ast.FunctionDef, ast.AsyncFunctionDef))]
    users = {f.name for f in funcs for n in ast.walk(f)
             if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "overlay"}
    assert users == {"reference", "create_app"}                     # create_app: registers OverlayError's handler


def test_overlay_imports_nothing_from_the_prediction_side():
    tree = _parse("src/backend/overlay.py")
    imp = _imports(tree)
    assert not [i for i in imp if i.startswith(("src.predict", "src.preprocessing", "src.sequence.bins",
                                                "src.features", "src.models", "src.training"))]
    assert not [i for i in imp if i.startswith("src.backend")]
    assert imp <= {"copy", "os", "yaml", "src.data", "src.data.raw_manifest", "src.data.labels",
                   "src.data.labels.ROOT", "src.data.labels.load_config", "src.data.labels.load_labels",
                   "src.evaluation.checkpoints", "src.evaluation.checkpoints.checkpoint_table"}


def test_no_prediction_or_preprocessing_module_imports_the_overlay():
    for path, tree in _modules("src/backend", "src/predict", "src/preprocessing"):
        if path.endswith(("app.py", "overlay.py")):
            continue
        assert not [i for i in _imports(tree) if "overlay" in i], path


# --- real data -------------------------------------------------------------------------------------------------

needs_raw = pytest.mark.skipif(not os.path.isfile(os.path.join(ROOT, rm.ZIP)), reason="data/raw not present")


@needs_raw
def test_real_overlay_checkpoints_drive_the_api_to_the_phase3c_predictions(tmp_path):
    app = create_app(settings(tmp_path, evaluation_overlay=True, min_history_s=None))    # production R-1 gate
    ref_csv = pd.read_csv(os.path.join(ROOT, "results", "phase3c", "fixed_B_recency", "predictions.csv"))
    ref_csv = ref_csv[(ref_csv.eval_kind == "checkpoint") & (ref_csv.scenario == "russellmitchell")]
    with client(app) as c:
        out = ref(c, "russellmitchell").json()
        assert out["labels_sha256"] == "633e09b42772eabbbe5b48598220860eead60b7352efb01973fc45a5034290c0"
        assert len(out["checkpoints"]) == 24 == len(ref_csv)
        assert {s["case"] for s in out["steps"]} <= {"A", "B"}
        s, j = session(c, "russellmitchell")
        got = predictions(c, s["session_id"], [x["tau"] for x in out["checkpoints"]])
    for x, r, row in zip(out["checkpoints"], got, ref_csv.itertuples()):
        assert r["prediction"]["next_action"] == row.pred_next_action
        assert r["prediction"]["next_stage"] == row.pred_next_stage
        assert abs(r["confidence"]["next_action"]["top_vote_share"] - row.conf_next_action) <= 1e-12
        assert np.isclose(x["tau"], r["tau_epoch"], rtol=0, atol=0)
