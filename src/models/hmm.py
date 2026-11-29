"""Supervised HMM over the full bin timeline with causal (forward-only) filtering.

Hidden states: the 8 case-A actions + NOT_CASE_A (any bin not labelled as a case-A action: UNKNOWN or case B;
it is a modelling state for "outside an annotated case-A step", not a claim that the time is benign).
Observation per bin: presence/absence of each alert type in the fold vocabulary (+ UNK), modelled as
independent Bernoulli variables per state (naive-Bayes emissions).

Fitting is closed-form counting on training scenarios (no EM): initial, transition and emission probabilities
with additive smoothing. Inference is the forward algorithm only, so the posterior at time tau depends only on
alerts before tau. hmmlearn is not used because its predict_proba is forward-backward (smoothed), which conditions
on future observations.

Next-action distribution: P(next = n) = sum_s P(state = s | alerts < tau, s is a case-A action) * P_step(n | s),
where P_step is the step-level transition table estimated on the training scenarios.
"""
import math

import numpy as np
import pandas as pd
from scipy.special import logsumexp

NOT_A = "NOT_CASE_A"


class SupervisedHMM:
    name = "hmm"

    def __init__(self, emission_prior, transition_smoothing):
        self.a, self.tau_s = emission_prior, transition_smoothing

    # ---------- observations ----------
    def _presence(self, tokens, n_bins):
        t = tokens[~tokens.token.str.startswith("R:")]
        P = np.zeros((n_bins, len(self.vocab) + 1), dtype=np.float64)
        known = t.token.isin(self.index)
        P[t.bin_idx[known].to_numpy(), t.token[known].map(self.index).to_numpy()] = 1.0
        P[t.bin_idx[~known].to_numpy(), len(self.vocab)] = 1.0          # UNK
        return P

    def _log_emission(self, P):
        return P @ self.logp.T + (1.0 - P) @ self.log1mp.T

    # ---------- fitting ----------
    def fit(self, ctx, train):
        self.states = list(ctx["case_a_actions"]) + [NOT_A]
        S = len(self.states)
        sidx = {s: i for i, s in enumerate(self.states)}
        tok_sc = pd.concat([ctx["tokens"][sc][["token"]].drop_duplicates().assign(scenario=sc) for sc in train])
        tok_sc = tok_sc[~tok_sc.token.str.startswith("R:")]
        n_sc = tok_sc.groupby("token").scenario.nunique()
        self.vocab = sorted(n_sc[n_sc >= ctx["min_train_scenarios"]].index)
        self.index = {v: j for j, v in enumerate(self.vocab)}
        V = len(self.vocab) + 1
        n_sv, n_s = np.zeros((S, V)), np.zeros(S)
        trans, init = np.full((S, S), self.tau_s), np.full(S, self.tau_s)
        for sc in train:
            b = ctx["bins"][sc]
            st = np.where(b.label_case == "A", b.label_action, NOT_A)
            z = np.array([sidx[x] for x in st])
            P = self._presence(ctx["tokens"][sc], len(b))
            np.add.at(n_sv, z, P)
            n_s += np.bincount(z, minlength=S)
            np.add.at(trans, (z[:-1], z[1:]), 1)
            init[z[0]] += 1
        p = (n_sv + self.a) / (n_s[:, None] + 2 * self.a)
        self.logp, self.log1mp = np.log(p), np.log1p(-p)
        self.logA = np.log(trans / trans.sum(1, keepdims=True))
        self.logpi = np.log(init / init.sum())
        # step-level next-action / next-stage tables from training step transitions
        st = ctx["step_targets"][ctx["step_targets"].scenario.isin(train)]
        self.step = {}
        for target, cur in (("next_action", "current_action"), ("next_stage", "current_stage")):
            c = pd.crosstab(st[cur], st[target]).reindex(columns=ctx["classes"][target], fill_value=0) + 1.0
            self.step[target] = c.div(c.sum(axis=1), axis=0)
        self.stage_of, self.classes, self.bin_s = ctx["stage_of"], ctx["classes"], ctx["bin_s"]
        self._cache = {}
        return self

    # ---------- inference ----------
    def _filter(self, ctx, sc):
        """log alpha_t (normalised) after observing complete bins 0..t."""
        if sc not in self._cache:
            b = ctx["bins"][sc]
            L = self._log_emission(self._presence(ctx["tokens"][sc], len(b)))
            la = np.empty_like(L)
            cur = self.logpi + L[0]
            la[0] = cur - logsumexp(cur)
            for t in range(1, len(L)):
                cur = logsumexp(la[t - 1][:, None] + self.logA, axis=0) + L[t]
                la[t] = cur - logsumexp(cur)
            self._cache[sc] = (la, b.t_start.iloc[0])
        return self._cache[sc]

    def posterior_at(self, ctx, sc, tau):
        """P(state | alerts with t < tau): complete bins before tau, plus the partial bin [bin start, tau)."""
        la, origin = self._filter(ctx, sc)
        j = math.floor((tau - origin) / self.bin_s + 1e-9)
        left = origin + j * self.bin_s
        prior = la[j - 1] if j >= 1 else self.logpi
        if tau - left < 1e-6:
            return np.exp(prior)
        prior = logsumexp(prior[:, None] + self.logA, axis=0)
        a = ctx["alerts"][sc]
        part = a[(a.t >= left) & (a.t < tau)]
        P = np.zeros((1, len(self.vocab) + 1))
        for tok in part.alert_type.unique():
            P[0, self.index.get(tok, len(self.vocab))] = 1.0
        post = prior + self._log_emission(P)[0]
        return np.exp(post - logsumexp(post))

    def predict(self, ctx, rows, feats):
        out = []
        acts = self.states[:-1]
        for r in rows.itertuples():
            post = self.posterior_at(ctx, r.scenario, r.tau)
            pa = post[:-1] / post[:-1].sum()                     # condition on being inside a case-A step
            na = sum(pa[i] * self.step["next_action"].reindex([s]).fillna(1 / 8).iloc[0] for i, s in enumerate(acts))
            stg = {}
            for i, s in enumerate(acts):
                row = self.step["next_stage"].reindex([self.stage_of[s]]).fillna(1 / 5).iloc[0]
                for k, v in row.items():
                    stg[k] = stg.get(k, 0) + pa[i] * v
            out.append({"pred_current_action": acts[int(np.argmax(pa))], "p_not_case_a": float(post[-1]),
                        "pred_next_action": na.idxmax(), "conf_next_action": float(na.max()),
                        "pred_next_stage": max(stg, key=stg.get), "conf_next_stage": float(max(stg.values()))})
        return pd.DataFrame(out, index=rows.index)
