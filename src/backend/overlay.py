"""Reference-only ground-truth overlay (design §8, endpoint 13).

The ONLY backend module allowed to read labels.csv. It imports nothing from the prediction side (service, sessions,
models, integrity, src.predict) and nothing there imports it; tests enforce both directions. It keeps no state: each
call verifies labels.csv against the trusted manifest, reads it through the training-time helpers (load_labels,
checkpoint_table, as Phase 3C), verifies it again, and returns a plain dict marked reference_only. Nothing it returns
is ever passed to ingestion or prediction.
"""
import copy
import os

import yaml

from src.data import raw_manifest as rm
from src.data.labels import ROOT, load_config, load_labels
from src.evaluation.checkpoints import checkpoint_table

MODELS_CONFIG = os.path.join(ROOT, "configs", "models.yaml")     # checkpoint fractions used by Phase 3C
NOTE = "Ground truth from labels.csv for comparison only. It is never an input to ingestion or prediction."


class OverlayError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code = status, code


def _verify(manifest, root):
    try:
        return rm.verify_file(manifest, rm.LABELS, root=root)["sha256"]
    except (rm.ManifestError, OSError) as e:
        raise OverlayError(503, "overlay_integrity_mismatch", f"labels.csv failed verification: {str(e)[:200]}")


def reference(manifest, root, scenario):
    """Steps and checkpoint cut times of one configured scenario (caller has checked the scenario name)."""
    sha = _verify(manifest, root)                                     # before the read
    cfg = copy.deepcopy(load_config())
    cfg["paths"]["raw_dir"] = os.path.join(root, rm.RAW_DIR)
    labels = load_labels(cfg)
    with open(MODELS_CONFIG) as fh:
        fractions = yaml.safe_load(fh)["checkpoints"]
    cps, _ = checkpoint_table(labels, cfg, fractions)
    if _verify(manifest, root) != sha:                                # unchanged while it was parsed
        raise OverlayError(503, "overlay_integrity_mismatch", "labels.csv changed while it was read")
    lab = labels[labels.scenario == scenario]
    steps = [{"attack": r.attack, "stage": r.stage, "case": r.case, "start": float(r.start), "end": float(r.end)}
             for r in lab.itertuples()]
    rows = cps[cps.scenario == scenario] if len(cps) else cps
    checkpoints = [{"current_action": r.current_action, "current_stage": r.current_stage,
                    "checkpoint": float(r.checkpoint), "tau": float(r.tau), "step_start": float(r.step_start),
                    "next_action": r.next_action, "next_stage": r.next_stage} for r in rows.itertuples()]
    return {"reference_only": True, "scenario": scenario, "note": NOTE, "labels_sha256": sha,
            "steps": steps, "checkpoints": checkpoints}
