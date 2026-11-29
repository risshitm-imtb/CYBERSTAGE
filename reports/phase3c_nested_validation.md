# Phase 3C — Nested Validation: Original RF vs RF + Recency Features

Date: 2026-11-29. 10 s bins, Phase 3 checkpoints, Phase 3 boundary policy, fixed RF hyper-parameters
(500 trees, `max_features = sqrt`, `class_weight = balanced`, seed 20261129). No GRU/LSTM, no UI.
Phase 3 and 3B result files were not modified (0 files changed).

## 0. Answer

- **Selection:** nested leave-one-scenario-out (LOSO) selected **B (RF + recency features) in 8 of 8 outer
  folds**. The inner-loop margins were +0.13 to +0.21 macro-F1.
- **Unbiased estimate:** because selection never saw the outer test scenario, the outer results are an unbiased
  estimate of "choose between A and B, then predict". Next-action macro-F1 at 25 / 50 / 75 % is:
  - nested: **0.623 [0.540, 0.700] / 0.757 [0.677, 0.812] / 0.769 [0.684, 0.831]**;
  - original RF: 0.388 / 0.525 / 0.633.
- **Consistency across scenarios:**

| Checkpoint | B beats A in | Sign test |
|---|---|---|
| 25 % | 8 of 8 scenarios | p = 0.008 |
| 50 % | 7 of 8 (1 tie) | p = 0.016 |
| 75 % | 5 of 8 (2 losses: wheeler −0.11, wilson −0.17) | p = 0.45, **not consistent** |

- **Conclusion:** the recency features are a reliable improvement *early and mid-step*. By 75 % of a step the
  original RF has caught up in some scenarios.
- **GRU:** not scientifically justified as the next experiment (§9).

## 1. Methodology

### 1.1 Candidates (fixed before the run, `configs/phase3c.yaml`)

| | Features | Everything else |
|---|---|---|
| **A_original** | the Phase 3 causal window features (alert counts per type / role / source over 10, 60, 300, 900 s; non-empty sub-windows; `secs_since_last_alert`; detector-observing flags) | Phase 3 RF |
| **B_recency** | A + per alert type `c:rec|<type> = max(0, 7200 − seconds since that type was last seen before τ)`, the Phase 3B history probe unchanged | Phase 3 RF |

Recency values use only alerts with timestamp < τ, the cut time, so they are causal. This is tested in
`tests/test_phase3b.py` and in the Phase 3 tests for every exact-time feature.

### 1.2 Nested loop

```
for each outer scenario T (8 times):
    D = the other 7 scenarios                        # T is now locked away
    for each candidate c in {A, B}:
        for each inner scenario i in D (7 times):
            fit c on D \ {i}  (6 scenarios)           # vocabulary, UNK buckets, class weights, trees
            predict the checkpoints of i
        inner_score(c) = mean over {25, 50, 75 %} of macro-F1 pooled over the 7 inner held-out scenarios
    chosen = argmax inner_score  (tie -> A, the simpler model)
    fit chosen on all of D; predict T once           # outer result
```

- **What the outer test scenario T never influences:** feature vocabulary, UNK grouping, class weights, tree
  fitting, the selection itself, any threshold.
- **No tuning:** no hyper-parameter or threshold is tuned anywhere.
- **Feature values are precomputed per scenario** from that scenario's own past alerts. These are observations,
  not fitted state, so precomputing them for all scenarios does not leak information between scenarios.
- **The selection metric** is the primary metric (next-action macro-F1 at the checkpoints). The boundary policy
  is unchanged: training uses all bins, and the primary bin-level evaluation excludes the 62 boundary bins.
- **Cost:** 2 candidates × 8 outer folds × (7 inner + 1 outer) fits = 128 fits of 2 forests each, 225 s.

### 1.3 Leakage and reproducibility checks

`tests/test_phase3c.py`, 3 tests:
- A spy model records every scenario it is fitted on or asked to predict. The outer test scenario never
  appears, and the inner fits use exactly the six leave-one-out subsets.
- Scrambling every label of the outer test scenario leaves the inner scores and the selection unchanged.
- The tie-break and the inner-score definition are checked on a hand-computed example.

Reproducibility:
- Refitting A and B on all 7 scenarios reproduces, prediction for prediction, the Phase 3 RF
  (`results/phase3/predictions/random_forest.csv`) and the Phase 3B history probe
  (`results/phase3b/ablation/D_history_probe/predictions.csv`).
- A second complete run produced byte-identical `selection.csv`, `summary.csv`, `paired_deltas.csv` and outer
  predictions.
  - The inner confidence values differed by at most 1.1 × 10⁻¹⁶, because multithreaded tree-vote summation
    order varies between runs.
  - All labels, selections and metrics were identical.
- Full suite: **58 tests pass**.

## 2. Candidate selection across outer folds

| Outer test | Inner score A | Inner score B | Margin (B − A) | Selected |
|---|---:|---:|---:|---|
| fox | 0.600 | 0.788 | +0.188 | B |
| harrison | 0.535 | 0.682 | +0.147 | B |
| russellmitchell | 0.484 | 0.636 | +0.152 | B |
| santos | 0.514 | 0.685 | +0.170 | B |
| shaw | 0.550 | 0.676 | +0.127 | B |
| wardbeck | 0.544 | 0.699 | +0.155 | B |
| wheeler | 0.487 | 0.691 | +0.205 | B |
| wilson | 0.475 | 0.689 | +0.214 | B |

The selection is **unanimous (8/8)**, and the smallest margin (0.127) is far from a tie. As a consequence, the
nested model's outer predictions are identical to "always B".

## 3. Outer-fold results of the selected model

Next-action macro-F1 per outer scenario; balanced accuracy in brackets.

| Outer test | 25 % | 50 % | 75 % | A at 25 / 50 / 75 % (for comparison) |
|---|---|---|---|---|
| fox | 0.54 (0.62) | 0.54 (0.62) | 0.54 (0.62) | 0.30 / 0.27 / 0.40 |
| harrison | 0.83 (0.88) | 0.83 (0.88) | 0.83 (0.88) | 0.42 / 0.42 / 0.42 |
| russellmitchell | 0.46 (0.50) | 0.67 (0.75) | 0.83 (0.88) | 0.19 / 0.52 / 0.67 |
| santos | 0.54 (0.62) | 0.67 (0.75) | 0.67 (0.75) | 0.44 / 0.56 / 0.67 |
| shaw | 0.50 (0.62) | 0.83 (0.88) | 0.83 (0.88) | 0.38 / 0.50 / 0.50 |
| wardbeck | 0.69 (0.75) | 0.83 (0.88) | 0.83 (0.88) | 0.40 / 0.46 / 0.46 |
| wheeler | 0.56 (0.67) | 0.56 (0.67) | 0.56 (0.67) | 0.33 / 0.44 / 0.67 |
| wilson | 0.40 (0.50) | 0.67 (0.75) | 0.67 (0.75) | 0.27 / 0.67 / 0.83 |

Per-scenario difference B − A:

| CP | fox | harrison | russellm. | santos | shaw | wardbeck | wheeler | wilson | Wins / ties / losses |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 25 % | +0.24 | +0.41 | +0.27 | +0.10 | +0.12 | +0.29 | +0.22 | +0.12 | 8 / 0 / 0 |
| 50 % | +0.27 | +0.41 | +0.15 | +0.10 | +0.33 | +0.37 | +0.11 | 0.00 | 7 / 1 / 0 |
| 75 % | +0.15 | +0.41 | +0.17 | 0.00 | +0.33 | +0.37 | −0.11 | −0.17 | 5 / 1 / 2 |

Each scenario contributes only 7–8 checkpoints. A single changed prediction moves its macro-F1 by about 0.1–0.2,
so the per-scenario values are coarse.

## 4. Pooled macro-F1 with 95 % CIs (outer predictions, scenario bootstrap, 2,000 resamples)

### 4.1 Next action (primary target)

| Evaluation | Nested (selected = B) | A original (= Phase 3 RF) | Paired Δ [95 % CI] |
|---|---|---|---|
| 25 % checkpoint (n = 62) | **0.623** [0.540, 0.700] | 0.388 [0.333, 0.423] | **+0.235** [0.169, 0.306] |
| 50 % checkpoint (n = 62) | **0.757** [0.677, 0.812] | 0.525 [0.438, 0.594] | **+0.232** [0.130, 0.316] |
| 75 % checkpoint (n = 62) | **0.769** [0.684, 0.831] | 0.633 [0.515, 0.728] | +0.136 [0.004, 0.266] |
| Bins, primary (n = 2,779) | 0.658 [0.583, 0.728] | 0.512 [0.462, 0.559] | — |
| Bins incl. boundary (n = 2,841) | 0.649 [0.575, 0.720] | 0.484 [0.439, 0.531] | — |

Majority-class baseline (Phase 3), for reference: 0.025 at every checkpoint; 0.088 on bins.

### 4.2 Balanced accuracy and accuracy (next action)

| Evaluation | Nested balanced acc. | Nested accuracy | A balanced acc. | A accuracy |
|---|---:|---:|---:|---:|
| 25 % | 0.654 | 0.645 | 0.435 | 0.419 |
| 50 % | 0.781 | 0.774 | 0.556 | 0.548 |
| 75 % | 0.797 | 0.790 | 0.636 | 0.629 |
| Bins, primary | 0.709 | 0.822 | 0.520 | 0.550 |

### 4.3 Per-class precision / recall / F1, nested model (next action)

| Class (support 7–8) | 25 % | 50 % | 75 % |
|---|---|---|---|
| service_scans | .67 / 1.00 / .80 | .80 / 1.00 / .89 | .80 / 1.00 / .89 |
| wpscan | .00 / .00 / .00 | .40 / .25 / .31 | .50 / .25 / .33 |
| dirb | .50 / .62 / .56 | .75 / .75 / .75 | .78 / .88 / .82 |
| webshell | .57 / .50 / .53 | .78 / .88 / .82 | .78 / .88 / .82 |
| cracking | 1.00 / .86 / .92 | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 |
| reverse_shell | .58 / 1.00 / .74 | .58 / 1.00 / .74 | .58 / 1.00 / .74 |
| privilege_escalation | .75 / .38 / .50 | 1.00 / .38 / .55 | 1.00 / .38 / .55 |
| END | 1.00 / .88 / .93 | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 |

Confusion matrix at 50 % (rows = true next action, columns = predicted):

| true \ pred | serv | wpsc | dirb | websh | crack | rev | priv | END |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| service_scans | 8 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| wpscan | 1 | 2 | 2 | 2 | 0 | 1 | 0 | 0 |
| dirb | 0 | 2 | 6 | 0 | 0 | 0 | 0 | 0 |
| webshell | 0 | 1 | 0 | 7 | 0 | 0 | 0 | 0 |
| cracking | 0 | 0 | 0 | 0 | 7 | 0 | 0 | 0 |
| reverse_shell | 0 | 0 | 0 | 0 | 0 | 7 | 0 | 0 |
| privilege_escalation | 1 | 0 | 0 | 0 | 0 | 4 | 3 | 0 |
| END | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 8 |

### 4.4 Secondary target: next semantic stage (macro-F1)

These results are not comparable to the action results, because there are only 5 classes.

| | 25 % | 50 % | 75 % |
|---|---|---|---|
| Nested (B) | 0.800 [0.669, 0.906] | 0.824 [0.727, 0.922] | 0.862 [0.778, 0.949] |
| A original | 0.605 [0.539, 0.648] | 0.619 [0.538, 0.672] | 0.795 [0.702, 0.876] |

## 5. Comparison with the original Phase 3 results

- **Candidate A reproduces Phase 3 exactly.** Its outer predictions are identical to the Phase 3 RF, so every A
  number above equals the corresponding Phase 3 number (`reports/phase3_experiments.md` §6).
- **The difference from Phase 3B is the status of the evidence, not the numbers.**
  - In Phase 3B, the recency variant was a *post-hoc diagnostic*, evaluated on the same folds that suggested it.
  - Here it was chosen by a procedure that never looked at the outer test scenario, and it was chosen every
    time. Its outer score is therefore a legitimate estimate of what we would get by running the
    selection-then-prediction procedure on a new scenario.
- **The numerical result equals the Phase 3B probe** because B was always selected. That coincidence is itself
  the finding: the selection is stable.

## 6. Nested cross-validation: viva explanation

**The problem it solves.**
- If you try several models and report the best one's test score, that score is optimistically biased: you
  picked the model *because* it did well on that test data.
- Phase 3B found the recency features by looking at test-fold results, so its +0.24 could partly have been luck.

**The idea: two loops.**
- The **outer loop** estimates performance. One whole scenario is locked away as the exam paper.
- The **inner loop** chooses the model. It uses only the remaining seven scenarios, and splits them again into
  "train on six, check on one", rotating through all seven.
- The candidate with the better inner score wins. It is refitted on all seven and then sits the locked-away exam
  exactly once.
- Repeating this for all eight scenarios gives eight exam scores, and no exam was used in any choice.

**Analogy.** A student preparing with past papers (inner loop) who then sits a real exam they have never seen
(outer loop). Choosing the study method by grading yourself on the real exam would be cheating. Nested CV
forbids that.

**Why scenario-level splits.**
- Bins and steps inside one scenario share the same network, hosts, users and attack execution.
- Splitting within a scenario would let the model memorise that scenario.
- Holding out whole scenarios measures generalisation to a *new* attack environment, which is the claim we want
  to make.

**What it does not do.** It does not create more data. With 8 scenarios, each outer estimate rests on one
scenario's 7–8 steps, so the overall uncertainty stays wide.

**How to read our result.** Selection picked B every time, by a clear margin. The outer exam scores, which are
untouched by the choice, improve over A at the early and middle checkpoints in almost every scenario.

## 7. Limitations (eight independent scenarios)

1. **Small sample.** There are 8 outer test scenarios with 62 checkpoint steps in total. Bootstrap CIs are
   ±0.07–0.13 wide, and each per-scenario score is based on 7–8 predictions.
2. **Inner folds have 6 training scenarios**, so inner scores are noisy. The unanimous selection with large
   margins makes this less of a concern here.
3. **Only two candidates were compared, and nothing was tuned.** This is deliberate, but it means the result
   says nothing about other recency caps or RF settings.
4. **The scenarios are not fully independent:** they share the testbed design, attack tooling and the dirb
   wordlist (identical dirb footprints in the four basic-scan scenarios).
5. **The conditioning caveat from Phase 3B remains.**
   - Much of B's gain, especially network_scans (recall 0.12 → 1.00), comes from "no attack-type alerts in the
     previous 2 h".
   - That signal is only meaningful *given that an attack step is in progress*, which every evaluation here
     assumes.
   - It would not transfer unchanged to unconditioned monitoring of the full timeline.
6. **Time-window labels and missing in-step evidence** limit every model:
   - reverse_shell → privilege_escalation recall stays at 0.38;
   - wpscan as the next action stays at 0.00–0.25.

## 8. Do recency features give a consistent improvement?

| Checkpoint | Verdict | Evidence |
|---|---|---|
| **25 %** | **Yes** | wins in 8/8 scenarios; paired Δ +0.235 [0.169, 0.306] |
| **50 %** | **Yes** | wins in 7/8, 1 tie; paired Δ +0.232 [0.130, 0.316] |
| **75 %** | **No** | pooled Δ +0.136 [0.004, 0.266], but losses in wheeler and wilson and a tie in santos |

Overall: recency features are a **robust improvement for early and mid-step prediction**, which is the main use
case for "next stage of an *ongoing* attack". Their advantage shrinks once most of a step has been observed.

## 9. Is a GRU experiment scientifically justified?

**Not as the next experiment.**

The evidence against:
1. **The history signal is already captured.** A single, interpretable recency feature per alert type delivers
   the gain that motivated a sequence model, and nested validation confirms it.
2. **The remaining errors are information limits.**
   - reverse_shell steps leave almost no own alerts (4/8 privilege_escalation targets are predicted as
     reverse_shell).
   - The service_scans → {wpscan, dirb} order is a per-scenario plan that no earlier alert reveals.
   - A GRU sees the same alerts.
3. **There are only 8 attack sequences** (55 step transitions). A GRU's parameter count would vastly exceed the
   number of independent training sequences, and its LOSO estimate would be at least as uncertain as the RF's.
   A null or negative result would be hard to interpret.

**What would justify it:** an error pattern that depends on the *order or timing of several earlier steps* and
that recency features cannot express. None was found in Phases 3B or 3C.

**If a GRU is wanted for completeness:** run it as one pre-registered, explicitly exploratory candidate:
- the same inputs;
- fixed, heavily regularised hyper-parameters;
- added to this same nested procedure as candidate C;
- reported whatever the outcome.

## 10. Reproduce

```
P=/opt/miniconda3/envs/cyberstage/bin/python
$P -m src.experiments.phase3c          # ~4 min; writes results/phase3c/
$P -m pytest -q tests                  # 58 tests pass
```

| Output | Contents |
|---|---|
| `results/phase3c/selection.csv` | inner scores and selected candidate per outer fold |
| `results/phase3c/inner_predictions.csv` | every inner held-out prediction (outer fold × candidate × inner scenario) |
| `results/phase3c/nested_selected/`, `fixed_A_original/`, `fixed_B_recency/` | outer `predictions.csv` and `metrics.json` (pooled, CIs, per scenario, per class, confusion matrices) |
| `results/phase3c/summary.csv`, `paired_deltas.csv` | comparison tables |
| `results/phase3c/run_info.json` | configuration, seed and reproducibility check results |
