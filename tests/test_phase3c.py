"""Phase 3C tests: the inner model-selection loop never touches the outer test scenario."""
import numpy as np
import pandas as pd

from src.experiments.phase3c import checkpoint_score, inner_select
from src.models.random_forest import RandomForest
from tests.test_phase3 import MCFG, toy_ctx

SCFG = {"target": "next_action", "checkpoints": [0.25, 0.5, 0.75], "tie_break": "A"}
CLASSES = MCFG["classes"]["next_action"]


def with_checkpoints(ctx):
    cps = ctx["samples"].copy()
    cps["checkpoint"] = np.resize([0.25, 0.5, 0.75], len(cps))
    cps["n_alerts_in_step_so_far"] = 0
    cps["sample_id"] = cps.sample_id + 10_000_000
    cf = ctx["sample_feats"].copy()
    cf["sample_id"] = cf.sample_id + 10_000_000
    return {**ctx, "checkpoints": cps, "cp_feats": cf}


class Spy:
    seen = []

    def fit(self, ctx, train):
        Spy.seen.append(("fit", tuple(train)))
        return self

    def predict(self, ctx, rows, feats):
        Spy.seen.append(("predict", tuple(sorted(set(rows.scenario)))))
        return pd.DataFrame({"pred_next_action": "END", "pred_next_stage": "END"}, index=rows.index)


def test_inner_loop_never_uses_outer_test_scenario():
    ctx = with_checkpoints(toy_ctx())
    Spy.seen = []
    inner_select({"A": ctx, "B": ctx}, ["s1", "s2", "s3"], Spy, CLASSES, SCFG)
    assert Spy.seen and all("s4" not in names for _, names in Spy.seen)
    assert {names for kind, names in Spy.seen if kind == "fit"} == {("s2", "s3"), ("s1", "s3"), ("s1", "s2")}


def test_selection_unchanged_when_outer_test_labels_are_scrambled():
    ctx = with_checkpoints(toy_ctx())
    make = lambda: RandomForest(0, n_estimators=30)
    a = inner_select({"A": ctx, "B": ctx}, ["s1", "s2", "s3"], make, CLASSES, SCFG)[:2]
    bad = {**ctx, "samples": ctx["samples"].copy(), "checkpoints": ctx["checkpoints"].copy()}
    for k in ("samples", "checkpoints"):
        m = bad[k].scenario == "s4"
        bad[k].loc[m, "next_action"] = "END"
    b = inner_select({"A": bad, "B": bad}, ["s1", "s2", "s3"], make, CLASSES, SCFG)[:2]
    assert a == b


def test_tie_breaks_to_simpler_candidate_and_score_definition():
    ctx = with_checkpoints(toy_ctx())
    chosen, scores, _ = inner_select({"B": ctx, "A": ctx}, ["s1", "s2", "s3"], Spy, CLASSES, SCFG)
    assert scores["A"] == scores["B"] and chosen == "A"
    d = pd.DataFrame({"checkpoint": [0.25, 0.25, 0.5, 0.5], "next_action": ["END", "dirb", "END", "dirb"],
                      "pred_next_action": ["END", "dirb", "END", "END"]})
    # cp 0.25: perfect (1.0); cp 0.5: F1(END)=2/3, F1(dirb)=0 -> 1/3; mean = 2/3
    assert abs(checkpoint_score(d, CLASSES, [0.25, 0.5]) - 2 / 3) < 1e-9
