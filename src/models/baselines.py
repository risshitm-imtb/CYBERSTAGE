"""Majority-class and transition-probability baselines. Both are fitted on training scenarios only."""
import pandas as pd

TYPE_PREFIXES = ("W:", "S:", "A:")   # alert-type tokens (not roles, sources or bin counts)


def _mode(values, order):
    """Most frequent value; ties broken by position in `order` (deterministic)."""
    vc = pd.Series(values).value_counts()
    return min(vc.index, key=lambda c: (-vc[c], order.index(c) if c in order else len(order)))


class Majority:
    name = "majority"

    def fit(self, ctx, train):
        s = ctx["samples"][ctx["samples"].scenario.isin(train)]
        self.pred = {t: _mode(s[t], ctx["classes"][t]) for t in ("next_action", "next_stage")}
        return self

    def predict(self, ctx, rows, feats):
        return pd.DataFrame({"pred_next_action": self.pred["next_action"], "pred_next_stage": self.pred["next_stage"]},
                            index=rows.index)


def dominant_type(feats, row_ids, window_s, allowed):
    """Alert type with the highest count in the last `window_s` seconds before each row's cut time.
    Ties -> lexicographically smallest type. Rows with no allowed alert -> None."""
    pre = f"c:w{window_s:g}|"
    f = feats[feats.feature.str.startswith(pre)].copy()
    f["tok"] = f.feature.str[len(pre):]
    f = f[f.tok.str.startswith(TYPE_PREFIXES) & f.tok.isin(allowed) & f.sample_id.isin(row_ids)]
    f = f.sort_values(["sample_id", "value", "tok"], ascending=[True, False, True]).drop_duplicates("sample_id")
    d = dict(zip(f.sample_id, f.tok))
    return [d.get(i) for i in row_ids]


class Transition:
    """current action := most frequent action seen with the dominant recent alert type (training fold);
    next action := argmax of the step-level transition table estimated on the training scenarios."""
    name = "transition"

    def __init__(self, recogniser_window_s, smoothing):
        self.w, self.alpha = recogniser_window_s, smoothing

    def fit(self, ctx, train):
        cl = ctx["classes"]
        st = ctx["step_targets"][ctx["step_targets"].scenario.isin(train)]
        self.T = {}
        for target, cur in (("next_action", "current_action"), ("next_stage", "current_stage")):
            counts = pd.crosstab(st[cur], st[target]).reindex(columns=cl[target], fill_value=0)
            self.T[target] = counts + self.alpha
        self.next_freq = {t: st[t].value_counts() for t in ("next_action", "next_stage")}
        s = ctx["samples"][ctx["samples"].scenario.isin(train)]
        f = ctx["sample_feats"].merge(s[["sample_id", "scenario"]])
        types = f.feature.str.split("|").str[-1]
        n_sc = f.assign(tok=types)[types.str.startswith(TYPE_PREFIXES)].groupby("tok").scenario.nunique()
        self.allowed = set(n_sc[n_sc >= ctx["min_train_scenarios"]].index)
        dom = dominant_type(ctx["sample_feats"], s.sample_id.tolist(), self.w, self.allowed)
        acts = ctx["case_a_actions"]
        pairs = pd.DataFrame({"dom": dom, "cur": s.current_action.to_numpy()}).dropna()
        self.recog = {d: _mode(g.cur, acts) for d, g in pairs.groupby("dom")}
        self.fallback = _mode(s.current_action, acts)
        self.stage_of = ctx["stage_of"]
        self.classes = cl
        return self

    def _argmax(self, target, cur):
        if cur not in self.T[target].index:
            row = pd.Series(self.alpha, index=self.classes[target])
        else:
            row = self.T[target].loc[cur]
        freq = self.next_freq[target]
        return max(row.index, key=lambda c: (row[c], freq.get(c, 0), -self.classes[target].index(c)))

    def predict(self, ctx, rows, feats):
        dom = dominant_type(feats, rows.sample_id.tolist(), self.w, self.allowed)
        cur = [self.recog.get(d, self.fallback) if d else self.fallback for d in dom]
        return pd.DataFrame({
            "pred_current_action": cur, "dominant_type": dom,
            "pred_next_action": [self._argmax("next_action", c) for c in cur],
            "pred_next_stage": [self._argmax("next_stage", self.stage_of[c]) for c in cur],
        }, index=rows.index)

