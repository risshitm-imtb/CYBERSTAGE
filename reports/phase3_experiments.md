# Phase 3 — Baseline and First ML Experiments

Date: 2026-11-29. Data: AIT-ADS case A (main intrusion), 10 s bins from Phase 2. Validation: leave-one-scenario-out
(LOSO), 8 folds, identical for every model. No LSTM/GRU, no UI.

## 1. Summary

- **Random Forest is the only model with substantial skill.** For the primary target (next attack action), its
  macro-F1 at the 25 / 50 / 75 % checkpoints is **0.388 / 0.525 / 0.633**. The majority-class baseline scores
  0.025 at every checkpoint.
- The 95 % bootstrap CIs (resampling scenarios) are [0.33, 0.42], [0.44, 0.59] and [0.52, 0.73].
- RF performance **rises as more of the step is observed**, which is the behaviour the project title predicts.
- The **transition-probability baseline** (0.096–0.133) and the **HMM** (0.167–0.247) beat the majority baseline
  but remain weak.
- A **label-permutation control** (the same RF trained on shuffled labels) falls to chance: balanced accuracy
  0.10–0.13, where chance for 8 classes is 0.125. This supports the claim that the RF result is not caused by
  leakage.
- **Limits:** there are only 62 evaluable steps from 8 scenarios, so every estimate carries wide uncertainty.
  Two classes remain hard for all models: `service_scans` (i.e. recognising `network_scans`) and
  `privilege_escalation` (i.e. recognising `reverse_shell`).

## 2. Reproduce

```
P=/opt/miniconda3/envs/cyberstage/bin/python
$P -m src.preprocessing.extract_alerts && $P -m src.pipeline 10       # Phase 2 inputs
$P -m src.training.run_phase3                                          # all 5 models, ~3.5 min
$P -m pytest -q tests                                                  # 51 tests
```

- **Configuration:** `configs/models.yaml`. Every model setting is fixed in advance; nothing is tuned on test
  folds.
- **Seed:** `20261129`, used for the RF, the bootstrap and the permutation.
- **Recorded run (`results/phase3/run_config.json`):** Python 3.12.16, numpy 2.5.5, pandas 3.1.1,
  scikit-learn 1.9.1, scipy 1.18.1; 2,841 samples, 186 checkpoints, 210 s.

| Output | Contents |
|---|---|
| `results/phase3/predictions/<model>.csv` | every prediction, per fold, for bins and checkpoints, with true labels |
| `results/phase3/metrics/<model>.json` | pooled metrics + 95 % CI + per-fold metrics, per target × evaluation set |
| `results/phase3/summary.csv` | one row per model × target × evaluation set, incl. Δ macro-F1 vs majority |
| `results/phase3/extras/*.json` | per-fold RF feature importances; transition tables and recogniser maps |
| `results/phase3/checkpoints.csv`, `ineligible_steps.csv` | checkpoint times and in-step evidence counts; steps that cannot be evaluated |

## 3. Evaluation design decisions (with alternatives)

| # | Decision | Alternatives considered | Why this one / trade-off |
|---|---|---|---|
| D1 | Boundary bins excluded from the **primary bin-level evaluation**. Sensitivity run includes them. **Training uses all bins** with the documented majority-overlap label. | Exclude them from training too | Matches the agreed wording, which restricts exclusion to evaluation. The HMM needs an unbroken bin sequence, so it cannot drop bins in training anyway. |
| D2 | Checkpoint features are computed at the **exact cut time τ** (`src/features/window_features.py`), not from the bin containing τ | Use the bin containing τ | That bin also holds alerts *after* τ, which would be future leakage. At bin ends the exact-time counts equal the Phase 2 features (tested). |
| D3 | Checkpoint τ = start + p·(end − start) for p ∈ {0.25, 0.5, 0.75}. One prediction per eligible step. History = every alert before τ (look-back windows up to 900 s; the HMM filters from the start of the scenario). | Alert-count percentiles | As agreed: elapsed annotated time only. |
| D4 | Metrics are pooled over all LOSO test predictions. The CI comes from 2,000 bootstrap resamples of the 8 test scenarios. Per-fold metrics are also saved. | Mean of per-fold scores | Per fold there are only 7–8 checkpoints per scenario, so pooled metrics are more stable. The scenario bootstrap respects the dependence between steps of the same scenario. |
| D5 | Per-fold macro-F1 averages only the classes present in that fold. Pooled macro-F1 covers all 8 classes, which are all present. | Fixed class list per fold | Avoids zero-F1 artefacts for classes a fold cannot contain. |
| D6 | No hyper-parameter tuning. Settings were chosen a priori and recorded. | Nested LOSO tuning | With 8 scenarios, nested tuning leaves 6 for the inner training. Deferred; it can be added before any comparison with LSTM/GRU. |

The routed architecture skill proposed independent reviewer subagents. They were not run, because no subagent
was requested; the design review is recorded inline in this table instead.

## 4. Class distribution (compare every model with this)

| next_action | Checkpoint support (each of 25/50/75 %) | Bin-level support (primary) |
|---|---:|---:|
| service_scans | 8 | 591 |
| wpscan | 8 | 299 |
| dirb | 8 | 21 |
| webshell | 8 | 286 |
| cracking | 7 | 27 |
| reverse_shell | 7 | 1,511 |
| privilege_escalation | 8 | 26 |
| END | 8 | 18 |
| **Total** | **62** | **2,779** |

- **Checkpoint evaluation is nearly class-balanced:** one checkpoint per step. Bin-level evaluation is not:
  54.4 % of bins are `reverse_shell` targets, because the cracking windows are long.
- This is why the majority baseline has 54.4 % accuracy on bins but 11.3 % on checkpoints. It is also why
  accuracy alone would be misleading.
- **Ineligible steps:** wheeler `webshell`, at all checkpoints. Its next action lies beyond the 9.9 h unlabelled
  gap, so it is censored (Phase 2 decision).
- **Valid but evidence-free checkpoints:** these have zero alerts inside the step before τ, so the prediction can
  rely only on earlier history.
  - 25 %: 10 steps
  - 50 %: 7 steps
  - 75 %: 2 steps (fox and shaw `webshell`)
  - The full list is in `results/phase3/checkpoints.csv` (`n_alerts_in_step_so_far`).

## 5. Milestone 1 — simple baselines

### 5.1 Majority-class baseline

- **Architecture:** none. It always predicts the most frequent `next_action` in the training fold, which is
  `reverse_shell` in all 8 folds, and the most frequent `next_stage`, which is `EXECUTION`. Ties would be broken
  by the fixed class order.
- **Training:** a frequency count over the training-fold samples.
- **Assumption:** no information beyond class frequency.
- **Limitation:** by design, it is the floor any useful model must clear.

### 5.2 Transition-probability baseline

- **Architecture (two stages):**
  1. Recognise the current action. Take the dominant alert type in the last 60 s before τ. Map it to the action
     it most often co-occurred with in the training fold. If there is no usable alert, use the most frequent
     action in the training fold.
  2. Predict the next action. Look up the argmax of a step-level transition table P(next | current), estimated
     from the training scenarios' annotated step sequences with Laplace smoothing (α = 1). Ties are broken by
     training frequency, then by class order.
- **Training:** both the transition counts and the type→action map are computed on training scenarios only.
  Alert types seen in fewer than 2 training scenarios are ignored.
- **Assumptions:**
  - a single recent alert type identifies the current step;
  - the attack follows a first-order Markov chain over steps.
- **Limitations, visible in the results:**
  - In the training data most alert types occur mainly during the long, background-heavy cracking windows. So
    background types (Dovecot logins, ClamAV updates, TLS errors) map to `cracking`.
  - Hence `network_scans`, `reverse_shell` and `privilege_escalation` are recognised as cracking, and their next
    action is predicted as `reverse_shell`.
  - Even when the step is recognised correctly, the table cannot resolve the 4:4 order variation
    (dirb→wpscan vs dirb→webshell).

| Model | Checkpoint | n | Macro-F1 [95 % CI] | Δ vs majority | Balanced acc. | Accuracy |
|---|---|---:|---|---:|---:|---:|
| majority | 25 % | 62 | 0.025 [0.020, 0.028] | — | 0.125 | 0.113 |
| majority | 50 % | 62 | 0.025 [0.020, 0.028] | — | 0.125 | 0.113 |
| majority | 75 % | 62 | 0.025 [0.020, 0.028] | — | 0.125 | 0.113 |
| transition | 25 % | 62 | 0.133 [0.096, 0.161] | +0.108 | 0.219 | 0.210 |
| transition | 50 % | 62 | 0.096 [0.066, 0.120] | +0.071 | 0.188 | 0.177 |
| transition | 75 % | 62 | 0.096 [0.067, 0.117] | +0.071 | 0.188 | 0.177 |

Per-class precision / recall / F1 (next action) for the baselines:

| Model | CP | service_scans | wpscan | dirb | webshell | cracking | reverse_shell | priv_esc | END |
|---|---|---|---|---|---|---|---|---|---|
| majority | all | 0/0/0 | 0/0/0 | 0/0/0 | 0/0/0 | 0/0/0 | .11/1.00/.20 | 0/0/0 | 0/0/0 |
| transition | 25 % | 0/0/0 | 0/0/0 | .29/.25/.27 | .36/.50/.42 | 0/0/0 | .23/1.00/.38 | 0/0/0 | 0/0/0 |
| transition | 50 % | 0/0/0 | 0/0/0 | 0/0/0 | .31/.50/.38 | 0/0/0 | .24/1.00/.39 | 0/0/0 | 0/0/0 |
| transition | 75 % | 0/0/0 | 0/0/0 | 0/0/0 | .31/.50/.38 | 0/0/0 | .24/1.00/.39 | 0/0/0 | 0/0/0 |

## 6. Random Forest

- **Architecture:** scikit-learn `RandomForestClassifier`: 500 trees, `max_features = sqrt`,
  `min_samples_leaf = 1`, `class_weight = balanced`, `random_state = 20261129`. There are two independent
  forests, one for `next_action` (primary) and one for `next_stage` (secondary).
- **Inputs (causal, exact-time):** alert counts in [τ − W, τ) for W ∈ {10, 60, 300, 900} s:
  - per alert type, per host role, per detector;
  - the number of non-empty 10 s sub-windows;
  - `secs_since_last_alert`;
  - `obs:<detector>` flags.
  - There are no IPs, absolute times or labels.
- **Training procedure, per fold:**
  1. Fit the vocabulary on the 7 training scenarios. Alert types seen in fewer than 2 of them go into an UNK
     bucket.
  2. Apply `log1p` to the counts.
  3. Compute class weights from the training labels.
  4. Fit on all training bins (2,257–2,706 samples).
  5. Predict the test scenario's bins and checkpoints.
- **Why it can work here:** the steps leave combinations of alert types that differ by detector, host and time
  scale:
  - dirb: Wazuh 31101/31151 web errors;
  - wpscan: AMiner "new request method";
  - webshell: AMiner high-entropy requests;
  - privilege escalation: Wazuh sudo/UID rules.
  - A forest of shallow interactions can combine these without assuming independence.
- **Assumptions:**
  - Each prediction depends on the recent window only. There is no explicit sequence state, so the order of
    earlier steps is visible only through what remains in the 900 s window.
  - Training bins are treated as independent. They are not, so the out-of-bag estimate is not used.
- **Limitations:**
  - It is weakest where the current step has little distinctive signal. `network_scans` is predicted as
    cracking-like, which gives `service_scans` recall 0.12 at 75 %. `reverse_shell` vs `privilege_escalation`
    gives priv_esc recall 0.38 at 75 % and 0 at 50 %.
  - It cannot resolve the order variation from the alerts of the current step alone.
  - Training is dominated by long steps; class weighting corrects the classes, not the step-instances.
- **Top features** (mean importance over folds): `c:w10|W:31101` (web 400 errors), `secs_since_last_alert`,
  `c:w900|src:aminer`, `c:w300|src:wazuh`, `c:w60|R:intranet_server`, `c:w10|src:aminer`, `c:w900|W:52507`
  (ClamAV update), …
  - ClamAV is a periodic background job, so its use suggests some background-pattern learning. It is a candidate
    for scrutiny.

| Checkpoint | n | Macro-F1 [95 % CI] | Δ vs majority | Balanced acc. | Accuracy |
|---|---:|---|---:|---:|---:|
| 25 % | 62 | **0.388** [0.333, 0.423] | +0.362 | 0.435 | 0.419 |
| 50 % | 62 | **0.525** [0.438, 0.594] | +0.499 | 0.556 | 0.548 |
| 75 % | 62 | **0.633** [0.515, 0.728] | +0.607 | 0.636 | 0.629 |

| CP | service_scans | wpscan | dirb | webshell | cracking | reverse_shell | priv_esc | END |
|---|---|---|---|---|---|---|---|---|
| 25 % | 0/0/0 | 0/0/0 | .56/.62/.59 | .40/.25/.31 | 1.00/.86/.92 | .27/1.00/.42 | 0/0/0 | 1.00/.75/.86 |
| 50 % | .25/.12/.17 | .40/.25/.31 | .75/.75/.75 | .67/.75/.71 | 1.00/.86/.92 | .23/.71/.34 | 0/0/0 | 1.00/1.00/1.00 |
| 75 % | .33/.12/.18 | .43/.38/.40 | .75/.75/.75 | .86/.75/.80 | 1.00/1.00/1.00 | .26/.71/.38 | 1.00/.38/.55 | 1.00/1.00/1.00 |

Confusion matrix at 50 % (rows = true next action, columns = predicted):

| true \ pred | serv | wpsc | dirb | websh | crack | rev | priv | END |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| service_scans | 1 | 0 | 0 | 0 | 0 | 7 | 0 | 0 |
| wpscan | 0 | 2 | 2 | 2 | 0 | 2 | 0 | 0 |
| dirb | 1 | 1 | 6 | 0 | 0 | 0 | 0 | 0 |
| webshell | 0 | 2 | 0 | 6 | 0 | 0 | 0 | 0 |
| cracking | 0 | 0 | 0 | 1 | 6 | 0 | 0 | 0 |
| reverse_shell | 2 | 0 | 0 | 0 | 0 | 5 | 0 | 0 |
| privilege_escalation | 0 | 0 | 0 | 0 | 0 | 8 | 0 | 0 |
| END | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 8 |

Per-fold macro-F1 at 75 %: fox 0.40, harrison 0.42, russellmitchell 0.67, santos 0.67, shaw 0.50,
wardbeck 0.46, wheeler 0.67, wilson 0.83. The variance across scenarios is large.

## 7. Hidden Markov Model

- **Architecture:** a supervised discrete-time HMM over the **whole** scenario timeline in 10 s bins.
  - **Hidden states:** the 8 case-A actions plus `NOT_CASE_A`. `NOT_CASE_A` covers any bin not annotated as a
    case-A step (UNKNOWN or case B). It is a modelling state, not a claim that the time is benign.
  - **Emissions:** presence or absence of each alert type in the fold vocabulary (79 types + UNK), as
    independent Bernoulli variables per state.
  - **Transitions:** a bin-to-bin matrix. Self-transitions encode step durations.
- **Training (closed form, no EM):** counts on training scenarios only, with additive smoothing (1.0) for
  initial, transition and emission probabilities.
- **Inference — forward filtering only:** P(state | alerts before τ). For a checkpoint inside a bin, all complete
  earlier bins are filtered, then the partial bin [bin start, τ).
  - `hmmlearn` is not used. Its `predict_proba` is forward-backward (smoothed), so it conditions on future
    observations.
- **Prediction:**
  1. Condition the filtered posterior on being inside a case-A step (renormalise over the 8 action states). This
     is the same conditioning every model has, because all are evaluated only at annotated steps.
  2. Combine with the training step-level transition table:
     P(next = n) = Σ_s P(s | alerts) · P_step(n | s).
- **Assumptions:**
  - First-order Markov dynamics, with geometric step durations.
  - Alert types are conditionally independent given the state (naive Bayes).
  - Partial-bin evidence is scored with full-bin emission probabilities.
- **Limitations, visible in the results:**
  - The naive-Bayes product over about 80 binary features is overconfident.
  - Background-type emissions differ between scenarios, so the filter often places mass on `network_scans` or
    `cracking`, the two long, background-dominated states. Mean P(`NOT_CASE_A`) at checkpoints is 0.32.
  - **In-sample** (trained on all 8 scenarios, tested on santos and wilson, diagnostic only) its current-action
    accuracy is 0.875. The poor LOSO score therefore reflects generalisation across scenarios, not an implementation fault.
  - The synthetic tests confirm that it learns a clean signal (> 80 %) and is strictly causal.

| Checkpoint | n | Macro-F1 [95 % CI] | Δ vs majority | Balanced acc. | Accuracy |
|---|---:|---|---:|---:|---:|
| 25 % | 62 | 0.247 [0.193, 0.276] | +0.221 | 0.279 | 0.274 |
| 50 % | 62 | 0.167 [0.093, 0.211] | +0.142 | 0.199 | 0.194 |
| 75 % | 62 | 0.194 [0.105, 0.275] | +0.169 | 0.210 | 0.210 |

| CP | service_scans | wpscan | dirb | webshell | cracking | reverse_shell | priv_esc | END |
|---|---|---|---|---|---|---|---|---|
| 25 % | .20/.62/.30 | .40/.25/.31 | .17/.12/.14 | .20/.12/.15 | 1.00/.14/.25 | .29/.71/.42 | 0/0/0 | 1.00/.25/.40 |
| 50 % | .21/.50/.30 | 0/0/0 | .14/.12/.13 | .11/.12/.12 | 1.00/.14/.25 | .22/.57/.32 | 0/0/0 | 1.00/.12/.22 |
| 75 % | .22/.62/.32 | 0/0/0 | .14/.12/.13 | 0/0/0 | 1.00/.14/.25 | .13/.29/.18 | 0/0/0 | 1.00/.50/.67 |

Unlike the RF, the HMM does **not** improve with more in-step observation. This is consistent with its posterior
being dominated by accumulated history and overconfident emissions.

## 8. Negative control: label permutation

The same RF and features, with training labels shuffled within each training fold (seed 20261129):

- macro-F1 0.053 / 0.044 / 0.082 at 25 / 50 / 75 %;
- balanced accuracy 0.103 / 0.105 / 0.132 (chance = 0.125).

The real RF exceeds this by 0.33–0.55 macro-F1, so its skill comes from the relationship between alerts and
labels.

## 9. Bin-level evaluation and boundary sensitivity (Decision 1)

| Model | Macro-F1, primary (boundary excluded, n = 2,779) | With boundary (n = 2,841) | Δ |
|---|---:|---:|---:|
| majority | 0.088 | 0.087 | −0.001 |
| transition | 0.106 | 0.111 | +0.004 |
| random_forest | **0.512** [0.462, 0.559] | 0.484 [0.439, 0.531] | **−0.028** |
| hmm | 0.280 | 0.283 | +0.004 |

- Including the 62 boundary bins **lowers RF macro-F1 by 0.028** (stage: −0.033). They are genuinely ambiguous
  bins whose label depends on the overlap rule.
- For the other models the change is ≤ 0.005.
- The confidence intervals overlap, so the effect is small relative to the uncertainty across scenarios.
- Bin-level accuracy (RF 0.550) is barely above majority accuracy (0.544), while macro-F1 is far higher
  (0.512 vs 0.088). This illustrates why accuracy alone must not be reported.

## 10. Secondary target: next semantic stage

These results are **reported separately and are not comparable to the action results**: there are only 5 classes,
and every RECON action has the same next stage (INITIAL_ACCESS).

| Model | 25 % | 50 % | 75 % | Bins (primary) |
|---|---|---|---|---|
| majority | 0.041 | 0.041 | 0.041 | 0.141 |
| transition | 0.207 | 0.219 | 0.219 | 0.284 |
| random_forest | **0.605** [0.539, 0.648] | **0.619** [0.538, 0.672] | **0.795** [0.702, 0.876] | 0.736 |
| hmm | 0.368 | 0.312 | 0.377 | 0.455 |
| rf_label_permuted | 0.069 | 0.117 | 0.104 | 0.192 |

(Macro-F1. CIs for every row are in `summary.csv`.)

## 11. Tests (51 pass)

New in Phase 3 (`tests/test_phase3.py`):
- exact-time features ignore alerts at or after τ;
- they equal the Phase 2 count features at bin ends (real data);
- checkpoints equal start + p·duration, give 62 × 3 rows, and the only ineligible step is wheeler webshell;
- **each of the four models' predictions is unchanged when the test scenario's labels, bin labels and step
  targets are altered** (fold isolation);
- RF and HMM learn a clean synthetic signal;
- the HMM posterior at a mid-bin τ is unchanged when all later alerts are removed.

The 32 Phase 2 leakage tests still pass.

## 12. Threats to validity and open issues

1. **Small sample.** There are 62 evaluable steps from 8 scenarios. CIs are ±0.05–0.11, and per-fold macro-F1
   ranges from 0.40 to 0.83.
2. **Time-window labels.** Bins inside cracking (and other background-heavy windows) carry the action label even
   when their alerts are benign. This inflates bin-level counts for those classes and blurs recognition.
3. **Near-duplicate scenarios.** The basic-scan scenarios share an identical dirb footprint, which favours
   dirb-related classes in LOSO.
4. **Periodic background features** (e.g. ClamAV updates) rank high in RF importance. It is not shown whether
   they encode attack-related or merely scenario-rhythm information. A feature-ablation run would test this.
5. **No hyper-parameter tuning.** The results reflect a priori settings. Tuning, if added, must be nested inside
   the training folds.
6. **The HMM's naive emission model** is the most likely cause of its weak generalisation. Principled
   alternatives exist (tempered emissions, a reduced vocabulary, explicit duration modelling), but none were
   tried, to avoid choosing a model after seeing test results.
7. **Only the 10 s configuration has been modelled.** The 1/30/60 s sensitivity experiment (Phase 2 §3.2) is
   designed but not yet run.

## 13. Decisions for your review

- Whether the RF result is strong enough to justify a sequence model (LSTM/GRU). The evidence that would argue
  *for* one: the RF fails exactly where order and history matter (`network_scans` vs cracking-like windows;
  reverse_shell → priv_esc).
- Whether to run the bin-size sensitivity experiment and a feature-ablation check (point 4 above) before any new
  model.
