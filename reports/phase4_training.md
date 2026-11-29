# Phase 4 · Stage 4.3 — final model training

Model set `rf_recency_v1`, created 2026-11-29T16:32:43+00:00, status **verified**.
Code: commit `1bb9de0c692e67f45048e19dcf0f65293dd0c14c` (clean working tree).

## Models

| model | held out | training samples | features | size (MB) | fit (s) |
|---|---|---|---|---|---|
| final | — | 2841 | 315 | 11.6 | 0.73 |
| fold:fox | fox | 2386 | 311 | 9.9 | 0.66 |
| fold:harrison | harrison | 2286 | 307 | 10.0 | 0.64 |
| fold:russellmitchell | russellmitchell | 2257 | 310 | 10.3 | 0.66 |
| fold:santos | santos | 2577 | 311 | 10.5 | 0.68 |
| fold:shaw | shaw | 2576 | 315 | 10.4 | 0.67 |
| fold:wardbeck | wardbeck | 2568 | 315 | 10.6 | 0.67 |
| fold:wheeler | wheeler | 2706 | 309 | 10.4 | 0.68 |
| fold:wilson | wilson | 2531 | 308 | 10.5 | 0.68 |

Total size on disk: 94.3 MB.

## Time and memory

- Context build: 1.1 s
- Training (9 models): 6.9 s
- Determinism refit: 1.1 s
- Replay verification: 1.7 s
- Total: 11.0 s
- Peak resident memory of the process: 0.87 GB

## Replay verification (fold models vs Phase 3C fixed-B outer predictions)

Reference `results/phase3c/fixed_B_recency/predictions.csv`; tolerance 1e-12 on vote shares.

| scenario | rows | checkpoints | label mismatches (action/stage) | max vote-share diff (action/stage) | passed |
|---|---|---|---|---|---|
| fox | 479 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| harrison | 579 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| russellmitchell | 608 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| santos | 288 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| shaw | 289 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| wardbeck | 297 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |
| wheeler | 153 | 18 | 0/0 | 0.0e+00/0.0e+00 | True |
| wilson | 334 | 24 | 0/0 | 0.0e+00/0.0e+00 | True |

Total: 3027 rows, 186 checkpoints, passed = True.

## Determinism

Refitting the final model: labels identical = True, max vote-share difference = 0.0e+00, feature columns identical = True.

## Expected performance

Nested leave-one-scenario-out estimate of the TRAINING PROCEDURE (Phase 3C, 8 scenarios). The final model itself has no held-out data and no independently measured test performance.
