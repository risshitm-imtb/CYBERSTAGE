# Phase 3D — Robustness to Missing, Delayed and Noisy Observations (design)

**Status: protocol approved (decisions D1–D7, with the D2 and D3 safeguards of §5.1 and §5.2).** It was approved on
2026-12-09, against base `88b8aea`. Nothing is implemented or run. Implementation needs a separate approval.

**Why this phase exists.** Synopsis Objective 3 has two parts:
- **3a: performance under varying observation lengths.** Done. Phase 3/3C evaluated at the 25 / 50 / 75 % checkpoints
  of every step.
- **3b: performance under *controlled missing or noisy observations*.** Not done. Phase 3B only *observed* that errors
  cluster where evidence is missing (`reports/phase3b_robustness.md` §4); nothing yet removes or corrupts evidence on
  purpose.

Phase 3D closes 3b. It belongs to the research track (Phases 1–3C), not to the product track (Stage 4).

---

## 1. Research questions

**RQ1 (missing).** How fast does next-action and next-stage performance fall as alerts go missing, both at random
and when a whole detector fails?

**RQ2 (network-only).** How much skill is left with the **network IDS (Suricata) alone**, without the host-based
Wazuh and log-based AMiner alerts? This answers the title's "partial *network* behaviour" directly, instead of
implying it.

**RQ3 (delayed).** How much does a reporting lag cost, for all detectors together and for a single slow detector?

**RQ4 (noisy).** How much do wrong alert types and spurious extra alerts cost?

**RQ5 (self-awareness).** When inputs degrade, does the model's vote share fall with its accuracy? Do the Stage 4.7
reliability bands stay honest, or does the model become confidently wrong?

## 2. What is held fixed

- **The model.** The eight frozen fold models of `rf_recency_v1` (`models/rf_recency_v1/folds/<scenario>.joblib`).
  These are Phase 3C candidate B, selected in 8 of 8 outer folds. They reproduce all 186 Phase 3C checkpoint
  predictions exactly, as checked when `reliability.json` was built. Every test scenario is predicted by the model
  that never saw it.
- **The evaluation points.** The 186 pre-registered Phase 3C checkpoints: 62 steps × 25 / 50 / 75 % of elapsed step
  time, with the same targets, `labels.csv` and `checkpoint_table()`.
- **The inputs.** `data/processed/alerts/<scenario>.parquet` (columns `t, source, alert_type, host_role`), as
  pinned by SHA-256 in the model manifest.
- **The rules.** No labels, steps or checkpoint information go into any perturbation; only the evaluation uses τ.
  No raw IPs or absolute timestamps become features, and features stay causal (`t < τ`).
- **Unchanged code and data:** models, `src/predict`, `src/preprocessing`, `data/`, the backend and the dashboard.

### 2.1 Preservation guarantees (binding)

Phase 3D adds new files only. It reads frozen artifacts and never writes to them.

| Frozen item | Path | How it is protected |
|---|---|---|
| Fold models and final model | `models/rf_recency_v1/` (`folds/*.joblib`, `model.joblib`, `manifest.json`, `reliability.json`, `MODEL_CARD.md`) | Loaded read-only through `art.load_model`, which checks every file against the manifest's SHA-256. **Never refitted or overwritten.** The optional R2 fits would be new, in-memory fold models, never saved over these files, and need separate approval. |
| Checkpoints | `checkpoint_table()` on `labels.csv` with fractions [0.25, 0.50, 0.75]: 186 rows | Rebuilt from the same code and labels. The F0 gate requires the same 186 sample ids, scenarios, current actions and targets as the checkpoint rows of `results/phase3c/fixed_B_recency/predictions.csv`. That is the file `reliability.json` was verified against; it is identical to `nested_selected`, because B was selected in all 8 folds. |
| Labels | `data/raw/labels.csv` (and `data/raw/` as a whole) | Read-only, verified against `configs/raw_data_manifest.json`. Used only to build targets and checkpoints, **never by a perturbation**. |
| Alert inputs | `data/processed/alerts/<scenario>.parquet` | Read-only, checked against the model manifest's SHA-256 before the run. |
| Phase 3 / 3B / 3C results | `results/phase3/`, `results/phase3b/`, `results/phase3c/` | Read-only. The Phase 3C predictions are used only as the reference for the F0 gate; nothing in these folders is rewritten or regenerated. |
| Code and configs | `src/predict`, `src/preprocessing`, `src/features`, `src/evaluation`, `src/training`, `src/experiments/phase3b.py` / `phase3c.py`, all existing `configs/*.yaml` | Unchanged. Phase 3D adds `src/experiments/perturb.py`, `src/experiments/phase3d.py`, `configs/phase3d.yaml` and `tests/test_phase3d.py`. |

**How the guarantees are enforced:**
1. **Hashes before and after.** `run_info.json` records the SHA-256 of every file in the table, taken before and
   after the run. The run fails if any hash changes.
2. **One output directory.** Outputs are written only under `results/phase3d/`. The writer refuses any other path,
   and an existing `results/phase3d/` is never overwritten without an explicit `--replace`.
3. **The F0 gate.** The clean condition must reproduce Phase 3C exactly: predicted class identical and vote share
   within 1e-12 on all 186 checkpoints, for both targets, with both the batch path and `Predictor.predict`. Otherwise
   the run stops before any perturbed condition.
4. **A test of the outputs.** `tests/test_phase3d.py` hashes every file under `models/rf_recency_v1/`,
   `data/raw/labels.csv`, `data/processed/alerts/`, `results/phase3/`, `results/phase3b/`, `results/phase3c/` and the
   existing `configs/*.yaml` before and after a pilot run, and asserts they are byte-identical.
   - Hashes are used, not `git status`: the model binaries and raw data are git-ignored, so git cannot see changes
     to them.
   - The test also asserts that the run wrote nothing outside `results/phase3d/`.

## 3. Two regimes (decision D1)

| Regime | What is perturbed | Question it answers | Needs training? |
|---|---|---|---|
| **R1: test-time shift (primary)** | Only the held-out scenario's alerts | "A model trained on clean data meets degraded sensors: what happens?" This is the deployment question. | **No.** The frozen fold models are used. |
| R2: matched perturbation (optional) | Both the training scenarios and the test scenario, refitting every fold | "Is the information still in the data, or is the clean-trained model just brittle?" | **Yes.** 8 RF fits per condition. This needs a separate approval under CLAUDE.md before it runs. |

**Approved (D1): R1 for the whole grid.** If R1 shows large losses, run R2 for at most three pre-chosen conditions:
dropout 0.5, Suricata-only and type corruption 0.25. Two outcomes are possible:
- R2 recovers most of the loss: the model is brittle, but the information is still there.
- R2 does not recover it: the observations themselves are insufficient.

## 4. Perturbation grid (pre-registered; fixed in `configs/phase3d.yaml` before any run)

Each perturbation maps a scenario's whole alert frame to a new frame. A perturbation is drawn **once per (scenario,
condition, seed)** and shared by all of that scenario's checkpoints, like a real sensor fault that lasts the whole
attack. The predictor then applies its own causal cut at each τ.

| Family | Conditions | Definition | Stochastic |
|---|---|---|---|
| **F0 Clean** | 1 | The frame unchanged. **Gate:** it must reproduce the 186 Phase 3C predictions and vote shares exactly, or the run stops. | no |
| **F1 Random dropout** | p ∈ {0.10, 0.25, 0.50, 0.75, 0.90} | Each alert is removed independently with probability p. | yes |
| **F2 Detector loss** | −wazuh, −suricata, −aminer, **Suricata-only** | Remove every alert of the named detector(s). Suricata-only keeps the network IDS alone (RQ2). | no |
| **F3 Delay** | uniform d ∈ {60, 300, 900} s; single-detector lag of 300 s for each of wazuh, suricata, aminer | Alert times are shifted by +d. Each alert stays on its own detector. | no |
| **F4 Timing jitter** | σ ∈ {10, 60, 300} s | Each alert's time gets Gaussian noise N(0, σ²), which reorders alerts. | yes |
| **F5 Type corruption** | q ∈ {0.10, 0.25, 0.50} | Each alert's type is replaced, with probability q, by a type drawn uniformly from the **fold model's own vocabulary** (training scenarios only). Time, detector and host role are kept. | yes |
| **F6 Spurious alerts** | r ∈ {0.10, 0.50, 1.00} | Add r × (scenario alert count) alerts at uniform random times over the scenario's span. Types are drawn uniformly from the fold vocabulary; detector and host role come from the training scenarios. | yes |

There are **25 conditions**, 14 of them stochastic. Each stochastic condition is run with **20 seeds**, derived as
`seed = 20261129 + 1000 × condition_index + k`.

**Design notes:**
- **A uniform delay is the same as an earlier cut time.** Shifting every alert by +d gives exactly the features at
  τ − d, since counts, recency and time-since-last all move together. F3-uniform is therefore reported as
  "the defender's view lags by d" and is not counted as new evidence on its own. A unit test checks this identity.
  The **single-detector lag** is not equivalent to an earlier cut, and it is the informative delay condition.
- **Why noise types come from the training vocabulary.** Drawing them from the *test* scenario's own alerts would
  place later-step types before τ, which leaks the future. The fold vocabulary contains only training-scenario types.
- **Detector loss puts inputs outside the training data.** Every training sample had seen all three detectors, so
  the predictor emits `detector_not_observed:<source>`. Its rate is reported as part of RQ5.

## 5. Metrics and statistics

**Primary:** next-action macro-F1 at each checkpoint (25 / 50 / 75 %), pooled over scenarios, per condition, and
its **paired drop from F0**.

### 5.1 Label set and abstentions (D2 safeguard, approved)

- **The label set is fixed.** Every macro-F1 uses the **original class lists** of `configs/models.yaml`:
  - next action (8): `service_scans, wpscan, dirb, webshell, cracking, reverse_shell, privilege_escalation, END`;
  - next stage (5): `INITIAL_ACCESS, CREDENTIAL_ACCESS, EXECUTION, PRIV_ESC, END`.

  As in Phase 3C (`src/evaluation/metrics.compute`), each class in those lists that occurs among the true targets of
  the evaluated rows is averaged. The set of true targets is identical in every condition, because perturbations
  never touch targets. **No class is added, merged or dropped in any condition.**
- **Abstentions count as incorrect.**
  - An abstained checkpoint (no alerts before τ) gets the sentinel prediction `__ABSTAIN__`.
  - That is a miss for its true class: it lowers that class's recall and is never a true positive.
  - The sentinel is **not** a class in the macro average, so abstentions cannot add or remove an averaged class.
  - Accuracy and balanced accuracy treat it the same way: a wrong answer, averaged only over the true classes.
- **Coverage is reported separately.** Coverage is the share of the 186 checkpoints with a prediction, per
  condition, per checkpoint fraction and per scenario.
- **Answered-only macro-F1 is secondary.** It is computed on answered checkpoints over the same fixed label set,
  and it is always shown next to its coverage, never alone.

**Secondary metrics:**
- next-stage macro-F1;
- balanced accuracy;
- accuracy;
- per-class recall for the hard pairs (`service_scans`, `privilege_escalation`).

**RQ5 metrics:**
- mean top vote share;
- the share of predictions in each Stage 4.7 band;
- **accuracy per band** under each perturbation, compared with the clean band accuracies;
- the rate at which each warning code fires.

### 5.2 Reproducible randomness and paired comparisons (D3 safeguard, approved)

**Seeds:**
- Each stochastic condition uses **20 seeds**: `seed_k = 20261129 + 1000 × condition_index + k`, k = 0…19.
  `condition_index` is the condition's fixed position in `configs/phase3d.yaml`.
- Each perturbation draws from its own generator,
  `numpy.random.default_rng([seed_k, scenario_index])`.
- So a scenario's perturbation depends only on (condition, k, scenario). It does not depend on run order,
  parallelism or which other conditions were run.

**Reproducibility:**
- The seed list and every derived generator key are written to `run_info.json`.
- A test re-runs one condition and seed and asserts byte-identical perturbed frames and predictions.

**Paired comparisons:**
- Every perturbed prediction is paired with the **clean (F0) prediction of the same checkpoint**: the same sample
  id, fold model and τ.
- Drops in macro-F1 are computed on the same rows. In each bootstrap replicate, the same resampled scenarios are used
  for clean and perturbed. For stochastic conditions, the drop is averaged over the 20 seeds within a replicate.
- Per-checkpoint flip counts are also reported, with the clean prediction as the reference:
  - correct → wrong;
  - wrong → correct;
  - correct → abstained.

**Uncertainty:**
- **95 % scenario-cluster bootstrap**, 2,000 replicates, seed 20261129, as in Phase 3C.
- **Stochastic conditions:** each bootstrap replicate resamples scenarios, then averages the metric over the 20 seeds.
  The interval therefore reflects scenario variation, which dominates, and not seed noise.
- **Drops from clean** are paired: the same resampled scenarios are used for both conditions.
- **Seed spread** (min / median / max over seeds) is reported separately.

**Expectations, stated before the run.** These are not claims, and the report says which held.
- E1: macro-F1 falls monotonically with dropout p.
- E2: Suricata-only is clearly worse than all detectors. Phase 3B's error analysis suggests step-indicative alerts
  are mostly host and log based.
- E3: jitter of σ = 10 s (one bin) is negligible.
- E4: vote share falls under degradation, but the per-band accuracy drops below the clean bands. In other words,
  the bands become optimistic out of distribution.

## 6. Implementation plan (after approval)

| File | Content |
|---|---|
| `configs/phase3d.yaml` | The grid, levels, seeds, checkpoint fractions, bootstrap settings and the R2 subset. Committed before any run. |
| `src/experiments/perturb.py` | Pure functions `(frame, rng, params) -> frame`, one per family. They never import labels or checkpoint code, which an AST test enforces. |
| `src/experiments/phase3d.py` | Loads fold models and alert frames. Runs F0 and stops unless it reproduces Phase 3C exactly. Then for each (condition, seed, scenario) it perturbs the frame and computes features for that scenario's checkpoints in one batch, using the same `features_at` and transformer as `Predictor`. Writes the predictions and metrics. |
| `tests/test_phase3d.py` | Covers: the exact clean reproduction; dropout rate within a binomial tolerance; uniform delay ≡ earlier τ (feature identity); jitter keeps the alert count; type corruption keeps time, detector and role; insertion counts; determinism by seed; no label imports; an abstention under 100 % dropout. |
| `results/phase3d/` | `predictions.parquet` (one row per condition × seed × checkpoint), `metrics.json`, `summary.csv`, `paired_drops.csv`, `run_info.json` (commit, hashes, runtime). |
| `reports/phase3d_robustness.md` | The answers to RQ1–RQ5, degradation curves (macro-F1 against p, d, σ, q, r), a detector table, RQ5 band tables, limitations, and how to reproduce. |

**Batch path versus `Predictor.predict`.** For speed the run computes all checkpoints of a scenario in one batch.
The F0 gate also compares the batch path with `Predictor.predict` row by row (classes and vote shares within 1e-12),
so the fast path is proven equal to the served path.

**Cost estimate.** 8 scenarios × (11 fixed conditions + 14 stochastic × 20 seeds) ≈ 2,300 batch evaluations, about
1 h on this machine. A pilot of one condition fixes the real figure before the full run. R2, if approved, adds
3 conditions × 8 folds of RF fitting, roughly 20–40 minutes.

## 7. Limitations (to be stated in the report)

1. **Eight scenarios from one testbed.** Every interval is wide, and losses of a few points are inside the noise.
2. **The perturbations are synthetic.** They model sensor faults in a controlled way and are not recorded failures.
   Dropout is independent per alert, while real loss is often bursty. F2 and the single-detector lag cover only the
   bursty extreme.
3. **The inputs are alerts, not raw flows.** "Network-only" means the network IDS's alerts (Suricata), not packet or
   flow features.
4. **R1 measures one model under shift.** A loss under R1 does not show that the information is gone; that is R2's
   question.
5. **Uniform-vocabulary noise is a stress test.** Real false positives are concentrated in a few benign types.
6. **The checkpoint precondition still holds.** Every τ lies inside an annotated attack step, so nothing here says
   how the model behaves on benign periods.

## 8. Decisions (approved 2026-12-09)

| # | Decision | Approved decision |
|---|---|---|
| D1 | Regime | **Approved:** R1 for the full grid. R2 (retraining) only for the 3 named conditions, and only if R1 shows large losses; that run needs separate approval. |
| D2 | Abstentions in the primary metric | **Approved with safeguard §5.1:** the original label set is fixed, abstentions count as incorrect, and coverage is reported separately. |
| D3 | Grid, levels and randomness | **Approved:** the 25 conditions of §4. Random perturbations are reproducible with 20 seeds and compared pairwise with clean performance (safeguard §5.2). |
| D4 | Seeds per stochastic condition | **Approved:** 20 reproducible seeds, with paired comparisons against clean (safeguard §5.2). |
| D5 | Also run baselines (original RF A, HMM, transition) under perturbation? | **Approved: not in v1.** It needs refitting, and the question is about the selected model. Add it later only if the report needs a model comparison under noise. |
| D6 | Timing | **Approved:** run Phase 3D **before** Stage 4.8.3 / 4.8.4. It closes the synopsis gap, and the dashboard is a demonstration. |
| D7 | Write-up wording | **Approved:** in the report, say "partial, time-ordered IDS alert observations (network- and host-based)". The RQ2 Suricata-only result supports the network-only claim, whichever way it turns out. |
