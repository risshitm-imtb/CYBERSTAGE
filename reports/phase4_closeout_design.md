# Phase 4 close-out: design

**Status:** approved 2026-12-10 with all four §7 recommendations: Q1 (a), Q2 yes, Q3 (a), Q4 yes (local tag only).

## 1. Purpose

Phase 4 built a deployable form of the frozen model in eight stages (4.1–4.8). Each stage has its own report or
design, but nothing ties them together. The README also stops at Stage 4.6. The close-out makes Phase 4 complete and
checkable:

- one summary;
- one correct README;
- one runbook from a fresh clone to a running dashboard;
- a final verification pass.

It adds no features and no experiments.

## 2. Non-goals

- **No retraining.** The models, Phase 3 outputs and Phase 3D results stay as they are.
- **No changes** to models, data, results, prediction logic, the API or the dashboard. A defect found during
  verification is reported and fixed only with separate approval.
- **No new numbers.** Every figure in the summary is quoted from an existing report or results file, with its path.
- **No push**, and no publishing.

## 3. Current state (findings)

| Area | Finding |
|---|---|
| Phase 4 stages | 4.1–4.3 training (`reports/phase4_training.md`, `models/rf_recency_v1/MODEL_CARD.md`); 4.4 prediction engine; 4.5 raw-alert adapter; 4.6.1–4.6.6 backend (`docs/api.md`); 4.7 reliability bands; 4.8.0–4.8.4 dashboard. Phase 3D robustness ran alongside. |
| README status line | Says "Phase 4 done through Stage 4.6 … no UI yet". It omits Phase 3D and Stage 4.8. |
| README "Planned models" | Still worded as a plan. Phases 3–3D have run. |
| README Reproduce block | Has Phases 1, 2, 3 and verify commands. It lacks 3B, 3C, 3D (`src.experiments.*`), Phase 4 training (`src.predict.train`) and the dashboard command (that is in the Dashboard section). |
| README Layout table | Lacks `src/experiments/` and `src/predict/train.py`. The `reports/` row lists only Phase 1 contents. |
| Fresh-clone gap | `*.joblib` and `results/**/*.parquet` are git-ignored. A fresh clone has no models and no Phase 3 predictions. The backend refuses to start without models (`not_ready`). `src.predict.reliability verify` likely needs the Phase 3C prediction files (to confirm in C3). Each model's SHA-256 is in `models/rf_recency_v1/manifest.json`, so any copy can be verified. |

## 4. Deliverables

**D1. `reports/phase4_summary.md`.** One page per stage, in a fixed shape:

- what it delivered;
- the decisions approved for it;
- the verification evidence (test names, gate results, report sections);
- known limitations;
- the commit.

It closes with one consolidated limitations list. Every item is taken from an existing report:

- the model assumes an attack step is already in progress;
- vote share is not a probability;
- the reliability bands are descriptive, with small-sample flags;
- the Suricata-only and type-corruption fragility found in 3D;
- localhost only, no authentication, and sessions lost on restart;
- the overlay is reference-only.

**D2. README refresh.**

- Status line, "Models" section and Layout table brought up to date.
- Reproduce block completed. Every command that retrains or rewrites results is marked as such, for example
  "retrains the 9 models; not needed to run the dashboard".

**D3. `docs/reproduce.md` runbook.** It goes from a fresh clone to a running dashboard:

1. environment;
2. raw data placement;
3. `raw_manifest verify`;
4. models (per decision Q1);
5. reliability verify;
6. backend;
7. dashboard;
8. tests.

Each step gives:

- the command;
- the expected output line;
- its time;
- whether it needs raw data, models or regenerated outputs.

**D4. Final verification pass**, recorded in the summary:

- `raw_manifest verify` and `reliability verify`;
- backend start (model SHA-256 checks);
- full pytest;
- `node --test`;
- design lint;
- the opt-in 186-checkpoint suite (Q2);
- the runbook executed in a fresh local clone (Q3);
- the 111-file preservation check against Phase 3D's recorded `sha256_after`.

## 5. Implementation phases

| Phase | Content | Stop |
|---|---|---|
| **C1** | This design | Approval |
| **C2** | D1, D2, D3 (documentation only) | Review |
| **C3** | D4 verification. Results go into the summary. Commit only when asked | Review |

## 6. Acceptance criteria

1. Every command, path and option in the README and the runbook was run (or, for training commands, opened and
   checked against its code) and matches the code.
2. Every number in the summary traces to a cited file. A spot-check of 10 numbers finds no mismatch.
3. The full pytest suite and `node --test` are green, and lint reports 0 FAIL.
4. The protected 111 files match the recorded hashes. `git diff` touches only `README.md`, `docs/reproduce.md` and
   `reports/phase4_*`.

## 7. Decisions needed

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | How does a fresh clone get the frozen models? | (a) Document the gap only: get `models/` out of band and verify it against `manifest.json`. (b) Retrain with `python -m src.predict.train` and check it reproduces the manifest hashes. (c) Git LFS or a release archive. | **(a)** for the runbook, with (b) described as the fallback. Its exact reproducibility claim is checked only if you approve a retraining run. (c) changes repository hosting, so it is out of scope. |
| Q2 | Run the opt-in full suite (`RAW_ADAPTER_FULL=1 BACKEND_FULL=1`, about 1 h, no training)? | Yes / no | **Yes.** It is the end-to-end check over all 186 checkpoints. |
| Q3 | How far to execute the runbook in a fresh local clone (no network, raw data linked read-only)? | (a) Only steps that need no training and no regenerated outputs. (b) Also regenerate the Phase 2/3 outputs, which retrains the Phase 3 models. | **(a).** Steps that need (b) are listed as "not executed: needs retraining". |
| Q4 | Add a local tag `phase4-complete` after the C3 commit? | Yes / no (never pushed) | **Yes, local only.** |
