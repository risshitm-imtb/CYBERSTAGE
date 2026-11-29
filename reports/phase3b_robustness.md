# Phase 3B — Robustness, Sensitivity and Error Analysis (Random Forest)

Date: 2026-11-29. Phase 3 results were only read, never changed. The Phase 3B variant A and the 10 s native
run reproduce the Phase 3 RF predictions **exactly** (checked on all 2,841 + 186 predictions). No LSTM/GRU,
no UI, no tuning on test folds.

## 0. Answer (recommendation first)

1. **ClamAV / periodic background features are not driving the RF.**
   - Removing them changes checkpoint macro-F1 by −0.03 to +0.05.
   - Every paired 95 % CI includes 0.
2. **Temporal resolution matters, but not monotonically.**
   - 60 s bins are clearly worse, even after matching sample count and step coverage.
   - 1 s and 10 s are statistically indistinguishable, and 1 s costs 2.3× the memory.
   - **10 s remains the primary configuration.**
3. **Errors concentrate where evidence is missing.**
   - Checkpoints with step-indicative alerts: accuracy 0.54–0.71.
   - Checkpoints with only background-type alerts: accuracy 0.15–0.25.
4. **Longer causal history helps.** A diagnostic RF with per-type "time since last seen" features (≤ 2 h)
   gains **+0.24, +0.23, +0.14** macro-F1 at the 25/50/75 % checkpoints. The paired CIs exclude 0.
5. **Recommendation: do not start GRU/LSTM next.**
   - The history signal a sequence model would exploit is already captured by a cheap, explainable feature.
   - The remaining errors come from missing evidence or from scenario-specific step orders that no amount of
     history reveals.
   - With 8 attack sequences (55 transitions), a recurrent model has very little to learn from.
   - Next step: evaluate the history-feature RF as a *pre-registered* candidate with nested LOSO selection.
     A GRU could later be a small, explicitly exploratory comparison (§8).

## 1. Methodology

Common to all experiments:
- the same 8 LOSO folds;
- the same RF hyper-parameters (500 trees, sqrt features, balanced class weights) and seed 20261129;
- the same 62 eligible steps × checkpoints at 25/50/75 % of elapsed annotated time;
- the same metrics and scenario bootstrap (2,000 resamples);
- all preprocessing fitted inside training folds.

Configuration: `configs/phase3b.yaml`, written before any Phase 3B run. Code: `src/experiments/phase3b.py`.

```
P=/opt/miniconda3/envs/cyberstage/bin/python
$P -m src.experiments.phase3b ablation      # ~3 min
$P -m src.experiments.phase3b binsize-all   # one process per bin size (for honest peak-memory numbers)
$P -m src.experiments.phase3b errors
$P -m pytest -q tests                       # 55 tests pass
```

Outputs are in `results/phase3b/{ablation,binsize,errors}/`: per-variant `predictions.csv`, `metrics.json`
(pooled, CI, per-scenario) and `run_info.json`.

Code changes to the Phase 3 modules are hooks that are **off by default**:
- `build_context(alert_filter=, recency_cap_s=)`
- `run_model(ctx_for_fold=)`
- `features_at(recency_cap_s=)`

The exact reproduction of the Phase 3 predictions confirms they do not change Phase 3 behaviour.

### 1.1 How background features were identified (no labels, no performance)

- **ClamAV:** the only Wazuh rule whose description mentions ClamAV/freshclam/clamd is `W:52507`
  ("ClamAV database update"). It produces 760–1,291 alerts per scenario.
- **Periodic background streams:**
  - For every (alert type, host) stream: merge alerts < 60 s apart into episodes.
  - Flag the stream if it has ≥ 24 episodes, a median gap ≥ 240 s and relative MAD of gaps ≤ 0.05
    (a fixed-interval schedule).
  - Daily (24 h) rhythm is **excluded** on purpose. It reflects simulated working hours (Dovecot logins, TLS
    traffic), not background jobs.
  - The flagged set was stable for MAD thresholds from 0.02 to 0.10.
- **Fold-local selection:** a (type, host role) pair is removed in a fold only if it is periodic in ≥ 2 of that
  fold's **training** scenarios (`removed_per_fold.json`):

| Stream | Role | Period | Periodic in | Removed in folds |
|---|---|---|---|---|
| `W:52507` ClamAV database update | mail, ext_mail | ~3,600 s | 8/8 | all 8 |
| AMiner *Unusual occurrence frequencies of DNS query IPs* | inet_dns | ~3,626 s | 3/8 | all 8 |
| AMiner *CPU value deviates from average in monitoring logs* | monitoring | 4,500 s | 2/8 | 6 (not harrison, shaw) |

- **Ablated alerts are removed before feature computation.** This means they also disappear from the source,
  role, non-empty-bin and `secs_since_last_alert` features, not just from their own count columns.
  - Removed per test scenario: B 760–1,291 alerts, C 796–1,327 (`removed_alert_counts.json`).
- **Nothing else was removed.**

## 2. Experiment 1 — ClamAV and background-feature ablation

### 2.1 Pooled results (next action)

| Variant | CP | Macro-F1 [95 % CI] | Balanced acc. | Accuracy |
|---|---|---|---:|---:|
| A original | 25 % | 0.388 [0.332, 0.423] | 0.435 | 0.419 |
| | 50 % | 0.525 [0.438, 0.594] | 0.556 | 0.548 |
| | 75 % | 0.633 [0.515, 0.728] | 0.636 | 0.629 |
| B no ClamAV | 25 % | 0.412 [0.355, 0.450] | 0.467 | 0.452 |
| | 50 % | 0.525 [0.438, 0.594] | 0.556 | 0.548 |
| | 75 % | 0.678 [0.584, 0.759] | 0.683 | 0.677 |
| C no periodic background | 25 % | 0.409 [0.344, 0.450] | 0.451 | 0.435 |
| | 50 % | 0.496 [0.429, 0.543] | 0.525 | 0.516 |
| | 75 % | 0.653 [0.576, 0.711] | 0.667 | 0.661 |

### 2.2 Paired contribution of the removed features

Δ = variant − A on the same checkpoints; CI by resampling scenarios (`paired_deltas.csv`).

| Variant | 25 % | 50 % | 75 % |
|---|---|---|---|
| B − A | +0.025 [0.000, 0.052] | 0.000 [0.000, 0.000] | +0.045 [0.000, 0.096] |
| C − A | +0.022 [0.000, 0.045] | −0.029 [−0.075, 0.003] | +0.020 [−0.050, 0.094] |

### 2.3 Per-class recall (next action; columns: service_scans, wpscan, dirb, webshell, cracking, reverse_shell, privilege_escalation, END)

| Variant | 25 % | 50 % | 75 % |
|---|---|---|---|
| A | .00 .00 .62 .25 .86 1.00 .00 .75 | .12 .25 .75 .75 .86 .71 .00 1.00 | .12 .38 .75 .75 1.00 .71 .38 1.00 |
| B | .00 .00 .62 .38 .86 1.00 .00 .88 | .12 .25 .75 .75 .86 .71 .00 1.00 | .12 .38 .75 .75 1.00 .71 **.75** 1.00 |
| C | .00 .12 .62 .25 .86 1.00 .00 .75 | .00 .25 .75 .75 .86 .71 .00 .88 | .00 .38 .75 .75 1.00 .71 **.75** 1.00 |

### 2.4 Per-scenario macro-F1 at 75 %

| Variant | fox | harrison | russellm. | santos | shaw | wardbeck | wheeler | wilson |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 0.40 | 0.42 | 0.67 | 0.67 | 0.50 | 0.46 | 0.67 | 0.83 |
| B | 0.54 | 0.42 | 0.67 | 0.67 | 0.62 | 0.46 | 0.83 | 0.83 |
| C | 0.54 | 0.42 | 0.67 | 0.67 | 0.62 | 0.46 | 0.83 | 0.67 |

### 2.5 Ablation findings

- **The RF does not depend on ClamAV.** Removing it never lowers performance. At 75 % it raises
  privilege-escalation recall from 0.38 to 0.75 (3 more correct steps), and in fox, shaw and wheeler it raises
  per-scenario macro-F1.
- ClamAV ranked high in Phase 3 importance because it is a frequent, periodic background count. That makes it
  noise the trees could split on, not a source of skill.
- Removing the other periodic AMiner streams (C) has no consistent effect.
- **The B improvement is not adopted.** The CIs touch 0, and adopting the best ablation after seeing test
  results would be post-hoc selection. The finding is only that **the Phase 3 result is robust to removing
  background jobs**.

## 3. Experiment 2 — bin-size sensitivity

### 3.1 Native results (each bin size with all of its own training samples)

| Bin | CP | Macro-F1 [95 % CI] | Balanced acc. | Accuracy |
|---:|---|---|---:|---:|
| 1 s | 25 / 50 / 75 % | 0.563 [0.48, 0.63] / 0.506 [0.43, 0.55] / 0.591 [0.50, 0.69] | 0.623 / 0.558 / 0.603 | 0.613 / 0.548 / 0.597 |
| 10 s | 25 / 50 / 75 % | 0.388 [0.33, 0.42] / 0.525 [0.44, 0.59] / 0.633 [0.52, 0.73] | 0.435 / 0.556 / 0.636 | 0.419 / 0.548 / 0.629 |
| 30 s | 25 / 50 / 75 % | 0.229 [0.15, 0.30] / 0.380 [0.26, 0.46] / 0.582 [0.49, 0.64] | 0.272 / 0.397 / 0.583 | 0.258 / 0.387 / 0.581 |
| 60 s | 25 / 50 / 75 % | 0.124 [0.07, 0.17] / 0.210 [0.13, 0.27] / 0.213 [0.12, 0.29] | 0.188 / 0.219 / 0.232 | 0.177 / 0.210 / 0.226 |

Per-class precision / recall / F1 at 75 % (columns as in §2.3):

| Bin | Precision | Recall | F1 |
|---:|---|---|---|
| 1 s | .33 .50 .75 .88 1.00 .23 1.00 1.00 | .12 .38 .75 .88 .86 .71 .12 1.00 | .18 .43 .75 .88 .92 .34 .22 1.00 |
| 10 s | .33 .43 .75 .86 1.00 .26 1.00 1.00 | .12 .38 .75 .75 1.00 .71 .38 1.00 | .18 .40 .75 .80 1.00 .38 .55 1.00 |
| 30 s | .25 .29 .62 .60 1.00 .31 1.00 1.00 | .12 .25 .62 .75 .57 .71 .62 1.00 | .17 .27 .62 .67 .73 .43 .77 1.00 |
| 60 s | .20 .22 .22 .33 1.00 .21 .00 1.00 | .12 .25 .25 .25 .14 .71 .00 .12 | .15 .24 .24 .29 .25 .32 .00 .22 |

All four sizes' 25 % and 50 % per-class tables are in `results/phase3b/binsize/b*/native/metrics.json`.

### 3.2 Data, sparsity and cost

Fold averages; peak RSS is the whole process, including data loading.

| Bin | Training samples (total) | Training step-instances with ≥ 1 sample | Evaluable steps | Fold columns | Density (nnz / cells) | nnz per row | Fit+predict, 8 folds | Peak RSS |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 s | 28,411 | 62 | 62 | 319 | 0.157 | 50.0 | 29.7 s | 2,007 MB |
| 10 s | 2,841 | 62 | 62 | 256 | 0.190 | 48.6 | 6.7 s | 867 MB |
| 30 s | 945 | 60 | 62 | 256 | 0.198 | 50.8 | 5.5 s | 769 MB |
| 60 s | 468 | **40** | 62 | 190 | 0.234 | 44.4 | 4.5 s | 761 MB |

- The **evaluation** set is identical at every bin size: 62 steps × 3 checkpoints at the same exact times.
- What changes is the **training** data:
  - its size (28,411 → 468 samples);
  - its step coverage (at 60 s, 22 of the 62 eligible step-instances have no training sample);
  - its features (the shortest look-back window is one bin, so 60 s loses the 10 s window).

### 3.3 Separating temporal resolution from sample size

**Control** (seed 20261129, same folds and checkpoints): for 1/10/30 s, randomly subsample each fold's training
samples to the size of the 60 s fold.
- *count-matched*: any step;
- *count- and coverage-matched*: only step-instances that also have samples at 60 s.

Macro-F1 at 25 / 50 / 75 %:

| Bin | Native | Count-matched | Count + coverage matched |
|---:|---|---|---|
| 1 s | 0.563 / 0.506 / 0.591 | 0.501 / 0.501 / 0.435 | 0.308 / 0.301 / 0.365 |
| 10 s | 0.388 / 0.525 / 0.633 | 0.460 / 0.433 / 0.478 | 0.216 / 0.348 / 0.410 |
| 30 s | 0.229 / 0.380 / 0.582 | 0.229 / 0.346 / 0.443 | 0.270 / 0.317 / 0.389 |
| 60 s | 0.124 / 0.210 / 0.213 | (reference) | (reference) |

Reading at 75 % (the CIs are wide: ±0.10–0.17 for the matched runs):

| Effect | Comparison | Change in macro-F1 |
|---|---|---|
| Sample size (10 s) | native 0.633 → count-matched 0.478 | −0.16 |
| Step coverage (10 s) | count-matched → coverage-matched 0.410 | −0.07 |
| **Resolution**, with size and coverage identical | 10 s coverage-matched 0.410 vs 60 s 0.213 | **+0.20** |
| Resolution, 1 s vs 30 s (same control) | 0.365 / 0.389 vs 10 s 0.410 | no clear difference |

### 3.4 Per-scenario macro-F1 at 75 % (native)

| Bin | fox | harrison | russellm. | santos | shaw | wardbeck | wheeler | wilson |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 s | 0.40 | 0.42 | 0.52 | 0.52 | 0.50 | 0.46 | 0.67 | 0.83 |
| 10 s | 0.40 | 0.42 | 0.67 | 0.67 | 0.50 | 0.46 | 0.67 | 0.83 |
| 30 s | 0.27 | 0.42 | 0.67 | 0.58 | 0.46 | 0.62 | 0.61 | 0.56 |
| 60 s | 0.19 | 0.30 | 0.06 | 0.19 | 0.00 | 0.08 | 0.28 | 0.27 |

### 3.5 Bin-size findings

- **60 s is too coarse.** It loses training coverage of 22 steps and short-window evidence, and it is worse than
  every finer size even under matched sample count and coverage.
- **1 s vs 10 s is a trade-off, not a win.** 1 s is better at 25 % (0.563 vs 0.388: more early samples per
  short step) and slightly worse at 75 % (0.591 vs 0.633). The CIs overlap at 50 % and 75 %. It costs 4.4× the
  fit time and 2.3× the memory.
- **10 s remains the primary configuration.** It was chosen a priori, and the data give no clear reason to
  change it. The 1 s advantage at 25 % is noted as an open question rather than acted on.

## 4. Experiment 3 — error analysis (Phase 3 RF, 10 s, original features)

### 4.1 Accuracy by current attack action (each cell: 7–8 steps)

| Current action (true next) | 25 % | 50 % | 75 % |
|---|---:|---:|---:|
| network_scans (→ service_scans) | 0.00 | 0.12 | 0.12 |
| service_scans (→ wpscan or dirb) | 0.12 | 0.25 | 0.25 |
| wpscan (→ dirb or webshell) | 0.75 | 1.00 | 1.00 |
| dirb (→ wpscan or webshell) | 0.00 | 0.50 | 0.62 |
| webshell (→ cracking) | 0.86 | 0.86 | 1.00 |
| cracking (→ reverse_shell) | 1.00 | 0.71 | 0.71 |
| reverse_shell (→ privilege_escalation) | 0.00 | 0.00 | 0.38 |
| privilege_escalation (→ END) | 0.75 | 1.00 | 1.00 |

Scenario accuracy at 25 / 50 / 75 %:

| Scenario | Accuracy |
|---|---|
| fox | 0.38 / 0.38 / 0.50 |
| harrison | 0.50 / 0.50 / 0.50 |
| russellmitchell | 0.25 / 0.62 / 0.75 |
| santos | 0.50 / 0.62 / 0.75 |
| shaw | 0.50 / 0.50 / 0.50 |
| wardbeck | 0.50 / 0.50 / 0.50 |
| wheeler | 0.33 / 0.50 / 0.67 |
| wilson | 0.38 / 0.75 / 0.88 |

### 4.2 Evidence at the checkpoint

- **"Step-indicative" alert type for action *a*:** in the **training** scenarios of the fold, its rate inside
  *a*'s windows is ≥ 10× its rate outside all annotated intervals (or it never occurs outside), in ≥ 2 training
  scenarios.
- Without event-level labels this is the closest available proxy for "alerts caused by the step's own
  activity".

| Evidence before τ inside the step | 25 % acc (n) | 50 % acc (n) | 75 % acc (n) |
|---|---|---|---|
| no alerts at all | 0.30 (10) | 0.29 (7) | 1.00 (2) |
| only background-type alerts | 0.15 (13) | 0.21 (14) | 0.25 (12) |
| step-indicative alerts present | 0.54 (39) | 0.71 (41) | 0.71 (48) |

### 4.3 reverse_shell vs privilege_escalation

The RF predicts the next action. Counts over all three checkpoints:

| True current action | → END | → privilege_escalation | → reverse_shell | → service_scans |
|---|---:|---:|---:|---:|
| cracking (true → reverse_shell) | 0 | 0 | 17 | 4 |
| reverse_shell (true → privilege_escalation) | 0 | 3 | **21** | 0 |
| privilege_escalation (true → END) | 22 | 2 | 0 | 0 |

- **The reverse-shell step is predicted as "still cracking" in 21 of 24 cases.** It lasts about 40 s and leaves
  1–25 alerts, mostly background types.
- Its 900 s look-back window lies entirely inside the preceding cracking window, so its features look like late
  cracking.
- Privilege escalation is recognised well (22/24), from the Wazuh sudo/UID rules.

### 4.4 network_scans

- network_scans is predicted with next = `reverse_shell`, i.e. treated as cracking-like background, in 22 of 24
  checkpoints.
- Its alerts are ordinary background types: there are 3–643 per step, and per Phase 1, 0–86 % of each step's
  alerts are excess over the background rate.
- Before it there is no attack activity, so nothing in a ≤ 900 s window separates it from the long
  background-heavy steps.

### 4.5 Scan order (dirb / wpscan)

- Scenarios run either wpscan → dirb or dirb → wpscan (4 : 4).
- After wpscan the RF gets the next step right in **both** orders from 50 % onward (8/8).
- After dirb it is right in only 50–75 % of steps. In the extensive-scan scenarios dirb lasts 17–26 min, longer
  than the 900 s window, so whether wpscan already happened is out of view.
- After service_scans, where the next scan type depends only on the scenario's plan, accuracy stays at
  0.00–0.50.

### 4.6 Is a sequence-aware model needed? A history probe

- **What it is:** a pre-specified **diagnostic** (`history_probe.recency_cap_s = 7200`). It is not tuned, not
  adopted, and is reported whatever the outcome.
- **What it adds:** the same RF plus, per alert type, `max(0, 7200 − seconds since that type was last seen
  before τ)`. This gives the RF causal history beyond the 900 s window without any recurrent model.

| | 25 % | 50 % | 75 % |
|---|---|---|---|
| D macro-F1 [95 % CI] | 0.623 [0.54, 0.70] | 0.757 [0.68, 0.81] | 0.769 [0.68, 0.83] |
| Paired Δ vs A [95 % CI] | **+0.235** [0.169, 0.306] | **+0.232** [0.130, 0.316] | **+0.136** [0.004, 0.266] |
| Recall: service_scans / wpscan / dirb / webshell / cracking / reverse_shell / priv_esc / END | 1.00 .00 .62 .50 .86 1.00 .38 .88 | 1.00 .25 .75 .88 1.00 1.00 .38 1.00 | 1.00 .25 .88 .88 1.00 1.00 .38 1.00 |

Per-scenario macro-F1 at 75 %: fox 0.54, harrison 0.83, russellmitchell 0.83, santos 0.67, shaw 0.83,
wardbeck 0.83, wheeler 0.56, wilson 0.67.

What the probe fixes and what it does not:

| Error | Result with history |
|---|---|
| **network_scans** | Fixed: recall 0.12 → 1.00. Mechanism: at network_scans the attack-type alert types (web errors, AMiner Apache anomalies) are mostly absent from the previous 2 h (mean recency value 1,527 vs ~7,000 at later steps). |
| **cracking** | Improved: recall → 1.00. "Time since the webshell-type alerts" separates cracking from the steps around it. |
| **reverse_shell → privilege_escalation** | **Not fixed** (0.38): the step itself has no distinctive evidence. |
| **service_scans → wpscan/dirb** | **Not fixed** (0.25): the order is a per-scenario choice that earlier alerts cannot reveal. |

**Caveat on the network_scans fix.** It works because the evaluation, like every model in this project, is
conditioned on already being inside an annotated attack step. In a deployment over the full timeline, "no recent
attack alerts" is also true of all benign time, so this gain would need an upstream "attack in progress"
detector.

## 5. Limitations

1. **8 scenarios / 62 evaluable steps.**
   - CIs are typically ±0.05–0.17.
   - Several differences in this report (B vs A, 1 s vs 10 s) are within noise.
2. **The matched-sample controls use a single random subsample per fold.** Their own sampling variance is not
   estimated beyond the scenario bootstrap.
3. **Background-feature identification** relies on a fixed-schedule criterion. Irregular background processes
   are not caught, and this criterion cannot separate them from attack-related types without event labels.
4. **The history probe is post-hoc diagnostic evidence.**
   - It was pre-specified in `configs/phase3b.yaml`, but it was evaluated on the same 8 test folds.
   - Treating it as the new best model would be selection on test data.
   - Its network_scans gain depends on the attack-step conditioning (§4.6).
5. **Evidence categories** use rate-ratio proxies, not event labels (AIT-LDSv2 is not used).
6. **Peak RSS** is per process and includes the pandas tables loaded for every scenario. It is an upper bound on
   what the model itself needs.

## 6. Recommendation on GRU / LSTM

**Do not attempt GRU/LSTM as the next step.**

The reasons:
- **History does matter**: +0.14 to +0.24 macro-F1, with CIs excluding 0. A recurrent model would therefore have
  something to learn.
- But the probe shows that **most of that history signal is captured by one simple, transparent recency feature
  per alert type**.
- **The errors that remain come from information limits, not modelling limits:**
  - reverse_shell leaves almost no own evidence;
  - the service_scans → {wpscan, dirb} order is a per-scenario plan.
  - A recurrent model sees the same alerts and cannot recover either.
- **There are only 8 attack sequences** (55 step transitions; about 2,500 highly autocorrelated training bins per
  fold). A GRU/LSTM would be heavily over-parameterised for that amount of data, and its LOSO estimates would be
  even noisier than the RF's.

**Proposed next step (Phase 4, for your decision):**
1. Make "RF + recency features" a **pre-registered candidate**.
2. Compare it with the Phase 3 RF using **nested LOSO**. The choice between them is made inside each training
   fold (inner leave-one-scenario-out on the 7 training scenarios), so the outer test scenario never influences
   model selection.
3. Report the conditioning caveat (§4.6) alongside it.
4. Only if that comparison holds up, and a sequence model is wanted for completeness, run **one** small,
   pre-registered GRU with the same inputs, fixed hyper-parameters, strong regularisation and the same nested
   protocol, explicitly labelled exploratory.

## 7. Files

| Path | Contents |
|---|---|
| `configs/phase3b.yaml` | ablation criterion, bin sizes, control seed, history-probe setting |
| `src/experiments/phase3b.py` | the three experiments |
| `tests/test_phase3b.py` | periodic-stream detection, training-only selection, exact drop filter, causal recency features |
| `results/phase3b/ablation/` | `A_original`, `B_no_clamav`, `C_no_periodic_background`, `D_history_probe`; `periodic_streams.csv`, `removed_per_fold.json`, `removed_alert_counts.json`, `paired_deltas.csv` |
| `results/phase3b/binsize/b{1,10,30,60}/` | `native` (+ `count_matched`, `count_and_coverage_matched` for 1/10/30 s); `run_info.json` with sparsity, runtime and peak memory |
| `results/phase3b/errors/` | `checkpoint_errors.csv` (per checkpoint, with evidence category), `by_action.csv`, `by_scenario.csv`, `by_evidence.csv`, `rs_pe.csv`, `network_scans.csv`, `step_type_rate_ratios.csv` |
