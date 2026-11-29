"""Partial-observation checkpoints: one evaluation point per eligible annotated case-A step.

tau = start + p * (end - start), p in configs/models.yaml (elapsed annotated time, not alert counts).
A step is eligible if it has a primary next-action target (i.e. it is not censored by a long gap).
"""
import pandas as pd

from src.sequence.samples import build_segments, segment_targets


def checkpoint_table(labels, cfg, fractions):
    rows, ineligible = [], []
    for sc, lab in labels.groupby("scenario"):
        segs = build_segments(lab, cfg["segments"]["max_gap_s"])
        tg = segment_targets(segs, cfg["targets"]["end_token"], cfg["targets"]["include_cross_gap_targets"])
        for k, seg in enumerate(segs):
            for r in seg.itertuples():
                na, ns, _ = tg[(k, r.attack)]
                if na is None:
                    ineligible.append({"scenario": sc, "current_action": r.attack,
                                       "reason": "censored: next action lies beyond an unlabelled gap > max_gap_s"})
                    continue
                for p in fractions:
                    rows.append({"scenario": sc, "segment": k, "current_action": r.attack, "current_stage": r.stage,
                                 "checkpoint": p, "tau": r.start + p * (r.end - r.start), "step_start": r.start,
                                 "next_action": na, "next_stage": ns})
    return pd.DataFrame(rows), pd.DataFrame(ineligible)
