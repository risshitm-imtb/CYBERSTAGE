# Model card: rf_recency_v1

## What it does
Given the IDS alerts observed **before a cut time τ** during an ongoing multi-step intrusion, it predicts the
**next attack action** (primary; 8 classes incl. END) and the **next stage** (secondary).

**Precondition: an attack step is already in progress.** Every evaluation conditioned on τ lying inside an annotated
case-A attack step. The model is **not an attack detector** and its output is meaningless on benign periods.

## Model
Phase 3C candidate B, selected by nested leave-one-scenario-out validation in 8/8 outer folds; nothing re-tuned.
Random Forest (500 trees, max_features=sqrt,
min_samples_leaf=1, class_weight=balanced, seed 20261129),
one forest per target, on causal window features ([10, 60, 300, 900] s windows, 10 s bins,
time since last alert capped at 3600 s) plus per-alert-type recency
(horizon 7200 s). Alert-type columns need ≥ 2
training scenarios, else they fall into UNK buckets. No raw IPs, absolute timestamps or future alerts are inputs.

## Training data
AIT Alert Data Set (AIT-ADS), case-A intrusion steps of all 8 scenarios
(fox, harrison, russellmitchell, santos, shaw, wardbeck, wheeler, wilson); 2841 10-second samples (step-boundary bins included, as in Phase 3/3C);
315 features. Data and config files are fingerprinted (SHA-256) in `manifest.json`.

Fold models `folds/<scenario>.joblib` exclude that scenario entirely and reproduce the Phase 3C held-out predictions
exactly (3027 rows incl. 186 checkpoints). Use them for any
demonstration on a dataset scenario; the final model has seen every dataset scenario.

## Expected performance (of the procedure, not of this model)
The final model has **no independently measured test performance**. The nested LOSO estimate for models trained
this way on 7 scenarios and tested on the 8th (macro-F1 at 25/50/75 % of the step's elapsed time; brackets: 95 %
scenario-bootstrap CI, shown for the primary next-action target):

| checkpoint | next action [95 % CI] | next stage |
|---|---|---|
| 25 % | 0.623 [0.54, 0.70] | 0.800 |
| 50 % | 0.757 [0.68, 0.81] | 0.824 |
| 75 % | 0.769 [0.68, 0.83] | 0.862 |

## Output confidence
Predictions come with the forest's **vote share** (mean of the trees' class probabilities). It is not a calibrated
probability: class weighting shifts it, and it was only examined on 186 held-out checkpoints from one testbed.

**Held-out reliability bands (Stage 4.7, `reliability.json`).**

Each prediction also reports, per target, how often predictions in the same vote-share band were correct on the 186
pre-registered Phase 3C checkpoints:
- **Bands:** `low` < 0.6, `mid` 0.6–0.8, `high` ≥ 0.8. The edges were chosen after the results were inspected; they
  are not pre-registered.
- **Reported per band:** `n`, `correct`, `accuracy` and the number of contributing scenarios.
- **Interval:** 95 % scenario-cluster bootstrap, 2,000 replicates, seed 20261129. There are no binomial intervals.
- **Flag:** `small_sample` when n < 30 or fewer than 4 scenarios contribute.

**Which checkpoints each model uses:**
- A fold model `fold:X` uses the 7 scenarios *other than X*. This describes the training procedure on other
  scenarios, not fold model X itself.
- The final model's table uses all 8 scenarios. It is **procedure-level**: the final model has no held-out data,
  and these numbers are not its reliability.

**How to read them.** The bands are empirical historical accuracy, **not calibrated probabilities**, and not the
probability that an individual prediction is correct. With only 7–8 scenario clusters, the intervals are
approximate and can under-cover.

`python -m src.predict.reliability verify` re-checks the artifact against the source predictions, the labels and the
fold models. Design and limitations: `reports/stage4_7_reliability_design.md`.

## Limitations
- 8 simulated scenarios from one testbed; alert types are specific to its Wazuh/Suricata/AMiner configuration, so other
  environments will mostly produce UNK features.
- Recency features look back 7200 s; shorter input history cannot be told apart from
  "no earlier attack activity" and biases predictions towards early steps.
- Errors concentrate where evidence is missing (e.g. reverse_shell vs cracking, network_scans) — reports/phase3b_robustness.md.
- `joblib` files are pickles, which can run code when loaded: load only through `src.predict.artifacts.load_model`.
  Its SHA-256 check catches a wrong or corrupted file, not deliberate tampering with both binary and manifest;
  trust rests on the git-tracked manifest, so load only model sets produced by this project.

## Most important features (final model, next action, impurity importance)
| feature | importance |
|---|---|
| `c:rec|W:31101` | 0.0430 |
| `c:rec|A:NewMatchPathDetector:AMiner: New event type.` | 0.0354 |
| `c:rec|A:NewMatchPathValueDetector:AMiner: New status code in Apache Access log.` | 0.0292 |
| `c:rec|A:EntropyDetector:AMiner: High entropy in Apache Access request.` | 0.0253 |
| `c:rec|W:31104` | 0.0233 |
| `c:rec|W:31151` | 0.0220 |
| `c:rec|A:NewMatchPathValueDetector:AMiner: New request method in Apache Access log.` | 0.0213 |
| `c:rec|W:30305` | 0.0206 |
| `c:rec|W:5706` | 0.0201 |
| `c:rec|A:CharsetDetector:AMiner: New characters in Apache Access request.` | 0.0170 |
| `c:w10|W:31101` | 0.0153 |
| `c:rec|W:31516` | 0.0151 |
| `c:w10|src:aminer` | 0.0146 |
| `c:w300|W:31101` | 0.0146 |
| `c:w60|R:intranet_server` | 0.0143 |
