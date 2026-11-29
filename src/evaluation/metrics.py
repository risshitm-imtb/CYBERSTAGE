"""Metrics: macro-F1 (primary), accuracy, balanced accuracy, per-class P/R/F1, confusion matrix,
and a scenario-level bootstrap CI for macro-F1."""
import warnings

import numpy as np
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, confusion_matrix, f1_score,
                             precision_recall_fscore_support)


warnings.filterwarnings("ignore", message="y_pred contains classes not in y_true")


def compute(y_true, y_pred, classes):
    """Pooled metrics over the fixed class list. A class absent from y_true has recall/F1 0 only if predicted."""
    y_true, y_pred = list(y_true), list(y_pred)
    present = [c for c in classes if c in set(y_true)]
    p, r, f, n = precision_recall_fscore_support(y_true, y_pred, labels=classes, zero_division=0)
    return {
        "n": len(y_true),
        "macro_f1": float(f1_score(y_true, y_pred, labels=present, average="macro", zero_division=0)),
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "balanced_accuracy": float(balanced_accuracy_score(y_true, y_pred)) if present else float("nan"),
        "per_class": {c: {"precision": float(p[i]), "recall": float(r[i]), "f1": float(f[i]), "support": int(n[i])}
                      for i, c in enumerate(classes)},
        "confusion_matrix": {"labels": classes, "matrix": confusion_matrix(y_true, y_pred, labels=classes).tolist()},
    }


def bootstrap_macro_f1(df, classes, reps, seed):
    """df: columns scenario, y_true, y_pred. Resample scenarios with replacement; 95 % percentile CI."""
    rng = np.random.default_rng(seed)
    by = {s: g for s, g in df.groupby("scenario")}
    scs = list(by)
    vals = []
    for _ in range(reps):
        pick = rng.choice(scs, size=len(scs), replace=True)
        yt = np.concatenate([by[s].y_true.to_numpy() for s in pick])
        yp = np.concatenate([by[s].y_pred.to_numpy() for s in pick])
        present = [c for c in classes if c in set(yt)]
        vals.append(f1_score(yt, yp, labels=present, average="macro", zero_division=0))
    return [float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))]
