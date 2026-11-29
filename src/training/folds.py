"""Leave-one-scenario-out folds and a fold-local feature transformer.

All preprocessing state (feature vocabulary, UNK buckets) is fitted on the training scenarios of a fold only.
Count features ("c:w<W>|<token>") are log1p-scaled; alert-type tokens unseen in training are summed into
"c:w<W>|UNK" before scaling.
"""
import numpy as np
from scipy import sparse


def loso_folds(scenarios):
    return [{"test": s, "train": [x for x in scenarios if x != s]} for s in scenarios]


def _unk_name(feature):
    if not feature.startswith("c:"):
        return None
    win, token = feature.split("|", 1)
    if token.startswith(("src:", "R:")) or token == "nonempty_bins":
        return None   # fixed, scenario-independent token sets
    return f"{win}|UNK"


class FoldTransformer:
    def fit(self, features, samples, train_scenarios, min_train_scenarios=2):
        """features: long (sample_id, feature, value); samples: has sample_id, scenario.

        An alert-type feature gets its own column only if it occurs in >= min_train_scenarios training
        scenarios; rarer ones fall into UNK, so a token unique to one scenario cannot act as its fingerprint."""
        self.train_scenarios = set(train_scenarios)
        tr = features.merge(samples.loc[samples.scenario.isin(train_scenarios), ["sample_id", "scenario"]])
        n_sc = tr.groupby("feature").scenario.nunique()
        seen = [f for f, n in n_sc.items() if n >= min_train_scenarios or _unk_name(f) is None]
        unk = {u for f in n_sc.index if (u := _unk_name(f))}
        self.columns = sorted(set(seen) | unk)
        self.index = {c: j for j, c in enumerate(self.columns)}
        return self

    def transform(self, features, sample_ids):
        f = features[features.sample_id.isin(sample_ids)].copy()
        known = f.feature.isin(self.index)
        f.loc[~known, "feature"] = f.loc[~known, "feature"].map(_unk_name)
        f = f.dropna(subset=["feature"])
        f = f[f.feature.isin(self.index)].groupby(["sample_id", "feature"], as_index=False).value.sum()
        row = {sid: i for i, sid in enumerate(sample_ids)}
        vals = np.where(f.feature.str.startswith("c:"), np.log1p(f.value), f.value)
        X = sparse.csr_matrix((vals, (f.sample_id.map(row), f.feature.map(self.index))),
                              shape=(len(sample_ids), len(self.columns)))
        return X
