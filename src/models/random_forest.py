"""Random Forest next-action / next-stage classifier on fold-fitted causal window features."""
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier

from src.training.folds import FoldTransformer


class RandomForest:
    name = "random_forest"

    def __init__(self, seed, **params):
        self.seed, self.params = seed, params

    def fit(self, ctx, train):
        s = ctx["samples"][ctx["samples"].scenario.isin(train)]
        self.ft = FoldTransformer().fit(ctx["sample_feats"], s, train, ctx["min_train_scenarios"])
        X = self.ft.transform(ctx["sample_feats"], s.sample_id.tolist())
        self.rf = {}
        for t in ("next_action", "next_stage"):
            self.rf[t] = RandomForestClassifier(random_state=self.seed, **self.params).fit(X, s[t].to_numpy())
        return self

    def predict(self, ctx, rows, feats):
        X = self.ft.transform(feats, rows.sample_id.tolist())
        out = pd.DataFrame(index=rows.index)
        for t in ("next_action", "next_stage"):
            proba = self.rf[t].predict_proba(X)
            out["pred_" + t] = self.rf[t].classes_[np.argmax(proba, axis=1)]
            out["conf_" + t] = proba.max(axis=1)
        return out

    def importances(self, top=15):
        imp = pd.Series(self.rf["next_action"].feature_importances_, index=self.ft.columns)
        return imp.sort_values(ascending=False).head(top)


class PermutedLabelRF(RandomForest):
    """Negative control: identical RF, but training labels are shuffled within the training fold.
    Test performance should fall to chance level; anything clearly above it would indicate leakage."""
    name = "rf_label_permuted"

    def fit(self, ctx, train):
        rng = np.random.default_rng(self.seed)
        s = ctx["samples"]
        shuffled = s.copy()
        m = s.scenario.isin(train).to_numpy()
        for t in ("next_action", "next_stage"):
            shuffled.loc[m, t] = rng.permutation(s.loc[m, t].to_numpy())
        return super().fit({**ctx, "samples": shuffled}, train)
