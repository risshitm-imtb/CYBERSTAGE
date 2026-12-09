# Phase 3D — Robustness to Missing, Delayed and Noisy Observations (results)

Date: 2026-12-09. Protocol: `reports/phase3d_robustness_design.md` (approved D1–D7, commit `016d090`).
- **Regime R1 (full grid):** the eight frozen `rf_recency_v1` fold models meet perturbed test alerts.
- **Regime R2 (separately approved, §4b):** for the three pre-chosen conditions only, the folds are refit in memory on
  perturbed training data.

No frozen model was refitted or overwritten. In both runs the 111 preserved files were hashed before and after, and
all were identical.

This closes synopsis Objective 3b ("performance under controlled missing or noisy observations"). The claim wording
follows D7: the model predicts from *partial, time-ordered IDS alert observations (network- and host-based)*.

## 0. Answer

1. **Gate passed.** The clean condition F0 reproduces all 186 Phase 3C checkpoint predictions exactly, for both
   targets, with predicted classes identical and vote shares within 1e-12. The batch path equals
   `Predictor.predict` on every row, warnings included. F0 macro-F1 and its 95 % CIs equal the Phase 3C values
   digit for digit.
2. **Missing alerts (RQ1).**
   - **Random loss degrades gracefully.** Next-action macro-F1, averaged over the 25/50/75 % checkpoints, falls
     from **0.716** (clean) to:

     | Alerts dropped | Macro-F1 |
     |---|---|
     | 10 % | 0.696 |
     | 25 % | 0.665 |
     | 50 % | 0.588 |
     | 75 % | 0.484 |
     | 90 % | 0.374 |

     The fall is monotone. It is significant from p = 0.10, a −0.020 drop with CI [−0.036, −0.002].
   - **Losing a whole detector is far worse than random loss**, and it depends on which detector.
     - Losing **Suricata** costs nothing (+0.002, CI [−0.017, +0.023]).
     - Losing **AMiner** costs −0.28.
     - Losing **Wazuh** costs −0.38.
3. **Network-only (RQ2).**
   - **With Suricata alone, next-action skill is gone:** macro-F1 **0.029**, a drop of −0.688 with CI
     [−0.742, −0.617]. Next-stage macro-F1 is 0.136.
   - On this dataset, the step-indicative evidence is mainly host- and log-based. The deployed model uses
     essentially nothing from the network IDS alerts.
   - **A model retrained on Suricata alerts alone (R2) reaches 0.304**, CI of the gain over R1 [+0.167, +0.359]. That
     is still −0.41 below all detectors. Network alerts carry some next-step information, but far less.
   - The title's "partial network behaviour" must therefore be read as *IDS alert observations from network and
     host sensors*, not network-only (D7).
4. **Delay (RQ3).**
   - **A uniform reporting lag is very costly:**

     | Lag | Change in macro-F1 |
     |---|---|
     | 60 s | −0.48 |
     | 300 s | −0.55 |
     | 900 s | −0.58 |

   - The reason is the task's geometry, not damaged evidence (§4).
     - Half of all checkpoints lie ≤ 22 s into their step.
     - A 60 s lag puts 72 % of the cuts before the step began, so the model answers "one step behind".
     - Where the lagged cut is still inside the step, the loss is small: 0.644 vs 0.667 on the same rows.
   - **A single slow detector matters exactly as much as that detector's evidence does:**

     | Detector lagged 300 s | Change in macro-F1 |
     |---|---|
     | Suricata | −0.005 |
     | Wazuh | −0.25 |
     | AMiner | −0.33 |

5. **Noise (RQ4).** The model is **fragile to wrong and extra alerts.**
   - **Type corruption:** only 10 % of alert types replaced costs −0.56 (macro-F1 0.162).
   - **Spurious alerts:** 10 % extra uniform alerts cost −0.36.
   - **Timing jitter:** σ = 10 s already costs −0.11, CI [−0.178, −0.059]. Expectation E3 ("negligible") does
     **not** hold. The reason is the one-bin step starts behind finding 4.
   - These two noise families draw types uniformly from the training vocabulary. That makes them a stress test, not
     a realistic false-positive model (limitation 5).
6. **Self-awareness (RQ5).** The Stage 4.7 bands are **not** trustworthy under shift, and the failure has two
   distinct shapes.
   - **Thinning or noisy input** (dropout, Wazuh or AMiner loss, corruption, spurious alerts, jitter).
     - Vote share falls: from 0.72 to 0.46–0.66.
     - Predictions move into the low band: 49–79 % at heavy levels, against 27 % clean.
     - Low-band accuracy collapses, from 0.67 clean to 0.09–0.40. The band ordering stays informative.
   - **Detector loss and lag** (Suricata-only, uniform delay).
     - Vote share **rises**: 0.80 for Suricata-only and 0.76–0.84 under delay.
     - High-band accuracy falls from 0.85 to 0.22–0.42. The model is **confidently wrong**.
   - The served warnings catch only one of these: `detector_not_observed:<source>` fires on 100 % of F2 rows. No
     warning fires for delay, jitter, type corruption or spurious alerts.
7. **Brittle model or missing information? (R2, §4b).** Retraining on equally perturbed data recovers part of each
   R1 loss, but never all of it. Next-action macro-F1 (clean 0.716):

   | Condition | R1 (frozen) | R2 (refit) | R2 − R1 [95 % CI] | Share of R1 loss recovered |
   |---|---|---|---|---|
   | Dropout 0.5 | 0.588 | 0.639 | +0.051 [−0.039, +0.145] | 40 % |
   | Suricata-only | 0.029 | 0.304 | +0.275 [+0.167, +0.359] | 40 % |
   | Type corruption 0.25 | 0.140 | 0.480 | +0.340 [+0.304, +0.376] | 59 % |

   - **Type corruption and Suricata-only:** the R1 collapse is largely brittleness of a clean-trained model.
   - **Dropout 0.5:** the gain is not significant. Most of the loss is lost information.
   - **In every condition R2 stays significantly below clean.** Some information is really gone.

## 1. What was run

- **Grid:** `configs/phase3d.yaml`, 25 conditions, fixed before the run.
  - 11 deterministic conditions.
  - 14 stochastic conditions × 20 seeds, with `seed_k = 20261129 + 1000·condition_index + k`.
  - Generator `default_rng([seed_k, scenario_index])`. All 2,240 keys are in `run_info.json`.
- **Perturbations:** `src/experiments/perturb.py`.
  - Each is drawn once per (condition, seed, scenario) over the whole alert frame.
  - The predictor's own causal cut `t < τ` is then applied at each checkpoint.
  - The module imports only numpy and pandas, which a test enforces. It never sees labels, steps or τ.
- **Evaluation points:** the 186 Phase 3C checkpoints (62 steps × 25/50/75 %), unchanged.
- **Metrics:** §5 of the protocol.
  - Fixed original label sets.
  - Abstentions get `__ABSTAIN__` and count as misses, never as a class.
  - Coverage is reported separately.
  - Paired scenario-cluster bootstrap: 2,000 replicates, seed 20261129. Clean and perturbed use the same resampled
    scenarios, and seeds are averaged within each replicate.
- **Implementation details fixed in this run:**
  - **F6 detector and role:** a (detector, host role) pair is drawn uniformly from the training scenarios' alerts,
    which keeps their joint distribution.
  - **F6 span:** inserted times are uniform over the scenario's whole alert span. The number of fake alerts before a
    checkpoint therefore depends on the scenario's total length. This is a mild, label-free dependence, stated here
    for completeness.
- **Runtime:** 618 s for the full grid. The F0 gate alone took 34 s.

**Coverage is 1.000 in every condition.** Even at 90 % dropout, every checkpoint keeps at least one earlier alert,
because the scenarios hold 36k–570k alerts. Abstention therefore never affects any number below, and answered-only
macro-F1 is identical to the primary metric on the same rows (`summary.csv`, `*_answered_mf1_all`).

## 2. Main results (next action; stage in the last two columns)

**Macro-F1 averaged over the three checkpoints.**
- **Drop:** paired with F0 on the same rows. The 95 % CI comes from the scenario-cluster bootstrap.
- **Seed range:** min–max over the 20 seeds.

| # | Condition | Action macro-F1 (25 / 50 / 75 %) | Mean | Drop [95 % CI] | Seed range | Stage mean | Stage drop [95 % CI] |
|---|---|---|---|---|---|---|---|
| 0 | F0 clean | 0.623 / 0.757 / 0.769 | 0.716 | — | — | 0.829 | — |
| 1 | F1 dropout 0.10 | 0.618 / 0.732 / 0.739 | 0.696 | −0.020 [−0.036, −0.002] | 0.665–0.718 | 0.825 | −0.004 [−0.040, +0.020] |
| 2 | F1 dropout 0.25 | 0.610 / 0.693 / 0.692 | 0.665 | −0.051 [−0.111, +0.006] | 0.616–0.710 | 0.810 | −0.019 [−0.074, +0.020] |
| 3 | F1 dropout 0.50 | 0.548 / 0.614 / 0.603 | 0.588 | −0.128 [−0.224, −0.039] | 0.533–0.646 | 0.727 | −0.102 [−0.179, −0.039] |
| 4 | F1 dropout 0.75 | 0.442 / 0.495 / 0.516 | 0.484 | −0.232 [−0.363, −0.124] | 0.444–0.527 | 0.569 | −0.259 [−0.372, −0.170] |
| 5 | F1 dropout 0.90 | 0.321 / 0.392 / 0.410 | 0.374 | −0.342 [−0.477, −0.224] | 0.306–0.420 | 0.397 | −0.431 [−0.577, −0.304] |
| 6 | F2 −wazuh | 0.342 / 0.336 / 0.329 | 0.336 | −0.381 [−0.465, −0.291] | — | 0.515 | −0.313 [−0.444, −0.180] |
| 7 | F2 −suricata | 0.658 / 0.754 / 0.744 | 0.719 | +0.002 [−0.017, +0.023] | — | 0.833 | +0.005 [−0.022, +0.038] |
| 8 | F2 −aminer | 0.378 / 0.432 / 0.491 | 0.434 | −0.282 [−0.435, −0.162] | — | 0.444 | −0.385 [−0.515, −0.276] |
| 9 | F2 Suricata-only | 0.029 / 0.029 / 0.029 | 0.029 | −0.688 [−0.742, −0.617] | — | 0.136 | −0.692 [−0.773, −0.598] |
| 10 | F3 delay 60 s | 0.249 / 0.223 / 0.245 | 0.239 | −0.477 [−0.536, −0.424] | — | 0.402 | −0.426 [−0.478, −0.386] |
| 11 | F3 delay 300 s | 0.168 / 0.192 / 0.149 | 0.170 | −0.546 [−0.613, −0.470] | — | 0.291 | −0.537 [−0.605, −0.453] |
| 12 | F3 delay 900 s | 0.078 / 0.139 / 0.194 | 0.137 | −0.579 [−0.664, −0.489] | — | 0.232 | −0.596 [−0.673, −0.503] |
| 13 | F3 lag wazuh 300 s | 0.475 / 0.453 / 0.478 | 0.469 | −0.248 [−0.338, −0.177] | — | 0.563 | −0.265 [−0.327, −0.204] |
| 14 | F3 lag suricata 300 s | 0.624 / 0.754 / 0.757 | 0.711 | −0.005 [−0.017, +0.010] | — | 0.817 | −0.012 [−0.038, +0.000] |
| 15 | F3 lag aminer 300 s | 0.357 / 0.389 / 0.422 | 0.389 | −0.327 [−0.449, −0.239] | — | 0.397 | −0.431 [−0.520, −0.379] |
| 16 | F4 jitter σ 10 s | 0.542 / 0.614 / 0.655 | 0.604 | −0.112 [−0.178, −0.059] | 0.574–0.631 | 0.705 | −0.123 [−0.224, −0.049] |
| 17 | F4 jitter σ 60 s | 0.367 / 0.357 / 0.338 | 0.354 | −0.362 [−0.413, −0.310] | 0.320–0.382 | 0.492 | −0.336 [−0.388, −0.266] |
| 18 | F4 jitter σ 300 s | 0.273 / 0.249 / 0.250 | 0.257 | −0.459 [−0.501, −0.413] | 0.231–0.278 | 0.401 | −0.428 [−0.474, −0.367] |
| 19 | F5 type corruption 0.10 | 0.165 / 0.159 / 0.162 | 0.162 | −0.555 [−0.630, −0.467] | 0.144–0.195 | 0.210 | −0.619 [−0.720, −0.501] |
| 20 | F5 type corruption 0.25 | 0.128 / 0.149 / 0.143 | 0.140 | −0.576 [−0.651, −0.487] | 0.125–0.160 | 0.186 | −0.643 [−0.737, −0.526] |
| 21 | F5 type corruption 0.50 | 0.107 / 0.132 / 0.129 | 0.122 | −0.594 [−0.670, −0.507] | 0.110–0.134 | 0.160 | −0.668 [−0.762, −0.556] |
| 22 | F6 spurious 0.10 | 0.288 / 0.376 / 0.393 | 0.352 | −0.364 [−0.483, −0.270] | 0.314–0.388 | 0.427 | −0.402 [−0.530, −0.269] |
| 23 | F6 spurious 0.50 | 0.147 / 0.214 / 0.211 | 0.191 | −0.526 [−0.630, −0.429] | 0.130–0.246 | 0.241 | −0.588 [−0.704, −0.458] |
| 24 | F6 spurious 1.00 | 0.087 / 0.100 / 0.096 | 0.094 | −0.622 [−0.704, −0.537] | 0.038–0.154 | 0.129 | −0.700 [−0.805, −0.581] |

**Where to find the rest:**
- Per-checkpoint drops with their CIs, and seed min/median/max, are in `results/phase3d/paired_drops.csv`.
- Accuracy, balanced accuracy, answered-only macro-F1 and hard-class recall are in `summary.csv`.

**Seeds versus scenarios.** For every stochastic condition, the spread over the 20 seeds is narrower than the
scenario-bootstrap CI. Scenario variation dominates, as the protocol assumed.

### 2.1 Flips against the clean prediction (next action)

**What a flip is.** Each checkpoint's perturbed prediction is compared with its own clean (F0) prediction, out of 186
checkpoints. Stochastic conditions are averaged over seeds.

| Condition | Correct → wrong | Wrong → correct | Prediction changed |
|---|---|---|---|
| F1 dropout 0.10 / 0.50 / 0.90 | 3.9 / 27.9 / 64.1 | 0.7 / 4.0 / 4.9 | 6.0 / 36.4 / 81.8 |
| F2 −suricata / −aminer / −wazuh | 1 / 55 / 69 | 3 / 3 / 9 | 7 / 70 / 102 |
| F2 Suricata-only | 113 | 0 | 154 |
| F3 delay 60 / 300 / 900 s | 77 / 83 / 93 | 1 / 0 / 1 | 92 / 104 / 121 |
| F4 jitter 10 / 60 / 300 s | 20.1 / 64.2 / 84.5 | 4.6 / 6.4 / 7.9 | 29.1 / 82.0 / 107.8 |
| F5 corruption 0.10 / 0.50 | 88.5 / 100.9 | 0.8 / 0.9 | 119.6 / 140.9 |
| F6 spurious 0.10 / 1.00 | 63.2 / 107.0 | 0.2 / 0.7 | 89.8 / 154.2 |

- **Correct → abstained** is 0 everywhere, because coverage is 1.000.
- **Perturbation almost never repairs a clean error.** Wrong → correct stays at 0–9.

**Hard classes (recall, pooled).**
- `service_scans` keeps recall 1.000 under dropout, detector loss and delay. Under delay this is partly because a
  lagged model predicts `service_scans`, the first chain step, far more often (§4).
- `privilege_escalation` recall is already low clean, at 0.375. It falls to 0 under Suricata-only, 900 s delay,
  jitter of 300 s, and every type-corruption and spurious-alert level.

## 3. RQ5: does confidence track accuracy?

**Next action.** All answered rows, pooled over seeds. A band cell shows the share of predictions in the band, then
the accuracy within it. The Stage 4.7 bands are low < 0.6, mid 0.6–0.8 and high ≥ 0.8.

| Condition | Mean top vote share | Low: share / acc | Mid: share / acc | High: share / acc |
|---|---|---|---|---|
| F0 clean | 0.718 | 0.27 / 0.67 | 0.36 / 0.67 | 0.37 / 0.85 |
| F1 dropout 0.50 | 0.659 | 0.38 / 0.50 | 0.33 / 0.59 | 0.29 / 0.78 |
| F1 dropout 0.90 | 0.572 | 0.65 / 0.30 | 0.16 / 0.56 | 0.19 / 0.71 |
| F2 −wazuh | 0.462 | 0.82 / 0.35 | 0.06 / 0.45 | 0.12 / 0.83 |
| F2 −aminer | 0.470 | 0.82 / 0.40 | 0.04 / 0.63 | 0.14 / 0.73 |
| **F2 Suricata-only** | **0.796** | 0.06 / 0.00 | 0.47 / 0.05 | **0.47 / 0.23** |
| **F3 delay 60 s** | **0.755** | 0.21 / 0.15 | 0.33 / 0.31 | **0.46 / 0.42** |
| **F3 delay 900 s** | **0.837** | 0.04 / 0.38 | 0.32 / 0.27 | **0.63 / 0.22** |
| F3 lag aminer 300 s | 0.593 | 0.54 / 0.29 | 0.21 / 0.49 | 0.25 / 0.70 |
| F4 jitter 60 s | 0.630 | 0.44 / 0.26 | 0.37 / 0.39 | 0.20 / 0.86 |
| F5 corruption 0.25 | 0.536 | 0.69 / 0.13 | 0.28 / 0.43 | 0.03 / 1.00 |
| F6 spurious 0.50 | 0.513 | 0.79 / 0.15 | 0.17 / 0.48 | 0.04 / 1.00 |

**Reading the table:**
- **Thinning or noisy input lowers vote share.** It moves predictions into the low band, so the bands warn in the
  right direction.
- **Every band becomes less accurate than its clean counterpart.** A "low" prediction under 25 % type corruption is
  right 13 % of the time, against 67 % clean. The clean band accuracies of the Stage 4.7 reliability card are
  therefore optimistic out of distribution. This confirms the protocol's E4 for these families.
- **The rare high-band predictions that survive heavy noise are accurate.** For corruption and spurious alerts they
  score 1.00, but on only 20–277 of 3,720 predictions.
- **Detector loss and lag raise vote share** (bold rows). A lagged model sees a coherent picture of the *previous*
  step and is sure about the wrong answer. Suricata-only input looks like the quiet start of an attack, where the
  model is also sure. In both cases high-band accuracy falls to 0.22–0.42. The band is then **misleading**, not
  merely optimistic.
- **Next stage behaves the same way.** Under Suricata-only, 81 % of stage predictions are high band, with accuracy
  0.52 against 0.93 clean. Under 900 s delay the figures are 94 % and 0.56 (`metrics.json`).

**Warning rates.** Share of answered rows on which each warning fires (`metrics.json → warning_rates`).
- `detector_not_observed:<source>` fires on 100 % of rows in each F2 condition. It is the only warning that flags a
  perturbation.
- `unknown_alert_types` stays at 0.34–0.61, the same as clean (0.54). Corrupted and spurious types come from the
  model's own vocabulary, so they are invisible to it.
- No warning exists for lag, jitter or injected alerts.
- `stage_action_disagreement` rises from 0.027 clean to at most 0.18 (−aminer). It is a weak signal.

## 4. Why delay and jitter cost so much (post-hoc diagnostic, not pre-registered)

**The identity holds on real data.** The protocol (§4 design note) stated that a uniform delay d equals cutting the
clean frame at τ − d. On the real data, predictions under F3 delay 60 s equal clean predictions at τ − 60 on
186 / 186 checkpoints. The clean model at earlier cuts scores:

| Cut | Next-action macro-F1 |
|---|---|
| τ − 10 s | 0.548 |
| τ − 30 s | 0.328 |
| τ − 60 s | 0.240 |

**The checkpoints sit close to step starts.** Elapsed time into the step at a checkpoint has quartiles of 12 s,
22 s and 172 s. The share of cuts that a shift of d moves before the step started:

| d | 10 s | 60 s | 300 s | 900 s |
|---|---|---|---|---|
| Cuts now before the step start | 17 % | 72 % | 79 % | 91 % |

**Before its step starts, the model answers one step behind.** A cut before the step start sees only the previous
step. The model then predicts the current step's action as the "next" one, e.g. true `dirb` predicted as
`service_scans`.

**Where the lagged cut is still inside the step, the loss is small:**

| Delay | Rows still inside the step | Macro-F1 delayed | Macro-F1 clean, same rows |
|---|---|---|---|
| 60 s | 53 | 0.644 | 0.667 |
| 300 s | 40 | 0.585 | 0.604 |
| 900 s | 17 | 1.000 | 0.667 |

The 900 s row rests on 17 rows only.

**Interpretation:**
- The model reads the **first seconds of the current step**. Any lag, or any jitter that moves those first alerts
  across τ, removes exactly that evidence. That is why jitter of σ = 10 s, about one bin, already costs −0.11.
- For a defender, a pipeline lag of d seconds means forecasts are as good as **"what the next step after the one
  you saw d seconds ago is"**. On AIT-ADS, steps are often shorter than a minute, so the forecast is often stale.
- This concerns the evaluation geometry and the step lengths, not a defect in the features. It should be stated
  wherever checkpoint results are quoted.

## 4b. R2: matched perturbation (separately approved)

**Design.** Fixed before the run, in `src/experiments/phase3d_r2.py`:
- **Same training code as the frozen models.** Each fold is refit with `run_phase3.build_context` and `RandomForest`,
  using the `configs/models.yaml` parameters and seed and `recency_cap_s` 7200. Only the alert frames are perturbed;
  labels and the bin sample set are unchanged.
- **Refit gate.** A clean refit must reproduce the frozen fold models' 186 checkpoint predictions exactly. **It
  passed.**
- **Training data.** Every scenario's k = 0 perturbed frame, which is the same frame R1 used for k = 0. For type
  corruption, each fold draws noise types from its own training vocabulary, as in R1.
- **Test data.** The 20 R1 test frames per condition, with identical generator keys. Every R2 row therefore pairs
  with its R1 row.
- **Paired R2 − R1 bootstrap.** Same scenarios per replicate, seeds averaged within each replicate.
- **No models saved.** The fold models live in memory only. The 111 preserved files were unchanged, and the run took
  78 s.

**Results.** Macro-F1 averaged over the three checkpoints. "Drop vs clean" is R2 against F0, with its 95 % CI.

| Condition | Target | R1 | R2 | R2 − R1 [95 % CI] | R2 drop vs clean [95 % CI] | Recovered |
|---|---|---|---|---|---|---|
| Dropout 0.5 | action | 0.588 | 0.639 | +0.051 [−0.039, +0.145] | −0.077 [−0.113, −0.048] | 40 % |
| Dropout 0.5 | stage | 0.727 | 0.787 | +0.061 [−0.002, +0.125] | −0.041 [−0.094, −0.003] | 60 % |
| Suricata-only | action | 0.029 | 0.304 | +0.275 [+0.167, +0.359] | −0.413 [−0.537, −0.311] | 40 % |
| Suricata-only | stage | 0.136 | 0.404 | +0.268 [+0.126, +0.380] | −0.425 [−0.577, −0.310] | 39 % |
| Type corruption 0.25 | action | 0.140 | 0.480 | +0.340 [+0.304, +0.376] | −0.236 [−0.304, −0.173] | 59 % |
| Type corruption 0.25 | stage | 0.186 | 0.656 | +0.470 [+0.417, +0.500] | −0.172 [−0.311, −0.027] | 73 % |

**Interpretation:**
- **Suricata-only.** A clean-trained model reads a Suricata-only input as nothing it knows. Retrained on Suricata
  alerts, it reaches 0.304 for next action and 0.404 for next stage. That is far from clean, but well above R1's 0.029.
  The network IDS carries a weak but real next-step signal on AIT-ADS. `privilege_escalation` recall remains 0.
- **Type corruption.** Most of R1's collapse came from the clean model trusting rare, step-indicative types that the
  noise injects. Trained on noisy data, the model learns to discount them.
- **Dropout.** Retraining does not significantly help. Half the alerts carry less information, and the model was
  already fairly robust to random loss.
- **Confidence under R2.** For Suricata-only, mean vote share falls from 0.80 (R1) to 0.60, and 66 % of predictions
  are now low band. The R2 model is less confidently wrong, but its high-band accuracy is still 0.16 (n = 37). Full
  band tables are in `results/phase3d/r2/metrics.json`.

## 5. Expectations stated before the run

| # | Expectation | Held? |
|---|---|---|
| E1 | Macro-F1 falls monotonically with dropout p | **Yes.** 0.716 → 0.696 → 0.665 → 0.588 → 0.484 → 0.374. |
| E2 | Suricata-only is clearly worse than all detectors | **Yes, strongly.** 0.029 vs 0.716. Removing Suricata changes nothing (+0.002). |
| E3 | Jitter σ = 10 s is negligible | **No.** −0.112, CI [−0.178, −0.059]. Explained in §4. |
| E4 | Vote share falls, but per-band accuracy drops below the clean bands | **Partly.** It holds for dropout, jitter, corruption, spurious alerts and the Wazuh/AMiner losses. Under Suricata-only and uniform delay, vote share **rises** while accuracy collapses. |

## 6. Limitations

1. **Eight scenarios from one testbed.** Every interval is wide. The −0.020 drop at 10 % dropout is just
   significant, and smaller effects are inside the noise.
2. **The perturbations are synthetic.**
   - Dropout is independent per alert, while real loss is bursty. F2 and the single-detector lags cover only the
     bursty extreme.
   - Uniform-vocabulary type corruption and spurious alerts are stress tests. Real false positives concentrate in a
     few benign types, so F5 and F6 are pessimistic bounds, not estimates.
3. **"Network-only" means Suricata alerts,** not packets or flows. A flow-feature model might do better. That is
   outside the dataset's alert-level scope.
4. **R1 measures one clean-trained model under shift.** R2 answers whether the information is absent, but only for
   three conditions.
   - Each R2 fold was trained on a single perturbed draw of its training scenarios (k = 0), so training-draw
     variance is not in its intervals.
   - R2 refits the same RF settings with no retuning. A model designed for degraded inputs might recover more.
5. **The checkpoint precondition still holds.** Every τ lies inside an annotated attack step. §4 shows that results
   depend on how close τ is to the step start, and nothing here covers benign periods.
6. **Diagnostic §4 is post hoc.** It explains a pre-registered result and does not replace it. No condition, level
   or metric was changed after the run.

## 7. Reproduce

```bash
/opt/miniconda3/envs/cyberstage/bin/python -m src.experiments.phase3d            # full grid, ~10 min
/opt/miniconda3/envs/cyberstage/bin/python -m src.experiments.phase3d --replace  # overwrite results/phase3d/
/opt/miniconda3/envs/cyberstage/bin/python -m src.experiments.phase3d_r2          # R2, ~80 s; needs results/phase3d/
/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests/test_phase3d.py
```

**Options:**
- `--conditions NAME ...` runs a subset. F0 always runs first, as the gate.
- `--seeds N` reduces the number of seeds for a pilot.
- `--out results/phase3d/<sub>` writes elsewhere inside `results/phase3d/`. Any path outside it is refused.

**Prerequisites:** the git-ignored `models/rf_recency_v1/` and `data/processed/alerts/`, with SHA-256 hashes
matching the model manifest.

**Outputs in `results/phase3d/`:**

| File | Contents |
|---|---|
| `predictions.parquet` | 54,126 rows: one per condition × seed × checkpoint, with warnings. |
| `metrics.json` | All §5 metrics per condition. |
| `summary.csv` | One row per condition. |
| `paired_drops.csv` | Per checkpoint and target: drop, CI, seed spread and flips. |
| `run_info.json` | Commit, config hash, gate result, generator keys, runtime, and preservation hashes before and after. |

The R1 run recorded commit `016d090` with a dirty tree, because the Phase 3D files themselves were not yet committed.

**R2 outputs in `results/phase3d/r2/`:** `predictions.parquet` (git-ignored, like every results parquet),
`metrics.json`, `summary.csv` and `run_info.json`. The R2 files carry the same metrics as R1, plus `r2_vs_r1` and
`*_r2_minus_r1*` / `*_share_recovered` columns; warning rates are not computed for R2. `run_info.json` records the
refit gate, `models_saved: false` and the preservation hashes.

## 8. Next steps (need approval)

- **Product consequence, not done here.** The dashboard's reliability card quotes clean held-out band accuracies. In
  light of §3 it could state that these do not hold under detector loss or lag. Lag already has a natural warning
  input: the age of the newest alert per detector.
- Then Stage 4.8.3 / 4.8.4, as decided in D6.
