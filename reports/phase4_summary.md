# Phase 4 summary: from a frozen model to a local dashboard

Phase 4 turned the model selected in Phase 3C into something that can be run, checked and demonstrated on one
machine. It has three parts:

- a frozen model set;
- a prediction engine fed by raw alert files;
- a localhost API and dashboard.

It did not change the research question, the evaluation protocol or any Phase 1–3 result.

This page ties the eight stages together. It adds no new numbers. Every figure is quoted from the file named next
to it.

- **Close-out design:** `reports/phase4_closeout_design.md`.
- **How to run it all:** `docs/reproduce.md`.

## 1. What was built

```
raw AIT-ADS files ─▶ trusted manifest (4.6.1) ─▶ raw adapter (4.5) ─▶ Predictor (4.4) ─▶ backend API (4.6) ─▶ dashboard (4.8)
                                                                        ▲          ▲
                                       frozen rf_recency_v1 (4.1–4.3) ──┘          └── reliability bands (4.7)
```

| Stage | Delivered | Commit | Main record |
|---|---|---|---|
| 4.1–4.3 | Final-model config, shared alert parser, training of 9 models (final + 8 LOSO folds), safe artifacts, manifest and model card | `1bb9de0`, `3ed2481` | `reports/phase4_training.md`, `models/rf_recency_v1/MODEL_CARD.md` |
| 4.4 | `Predictor`: partial alert sequence + cut time τ → next action and next stage as JSON, with fail-closed loading | `75a6173` | commit message; `src/predict/predictor.py`, `src/predict/artifacts.py` |
| 4.5 | Raw-alert adapter: raw Wazuh/AMiner files → Predictor input, cutting at τ before pairing | `771d03d` | `reports/stage4_5_raw_adapter_design.md` |
| 4.6.1 | Trusted raw-data manifest: SHA-256 of the 16 alert files, `labels.csv` and 8 server configs, from an unbroken chain anchored at the Zenodo MD5 | `081a809` | `configs/raw_data_manifest.json`, `reports/stage4_6_backend_design.md` |
| 4.6.2–4.6.6 | Localhost backend: sessions, integrity-verified ingestion, predictions, timelines, reference overlay, hardening, API reference | `b4a4b40`, `7f384f3`, `254e63f`, `d836696`, `26986b8` | `reports/stage4_6_backend_design.md`, `docs/api.md` |
| 4.7 | Descriptive held-out reliability bands per vote-share band | `51da6e2` | `reports/stage4_7_reliability_design.md`, `models/rf_recency_v1/reliability.json` |
| 4.8.0–4.8.4 | `/activity` endpoint; dashboard with Sessions, Replay and Model screens; states, accessibility, verification | `e0a7e1e`, `2556e8c`, `88b8aea`, `0d2e192`, `97264a9` | `reports/stage4_8_frontend_design.md`, `reports/stage4_8_frontend_verification.md` |

Phase 3D, the robustness study, ran alongside Stage 4.8 on the frozen fold models (`39b9c79`, `06d4106`;
`reports/phase3d_robustness.md`). Its findings are part of the limitations in §3.

## 2. Stage by stage

### 4.1–4.3 Final model `rf_recency_v1`

- **Delivered:**
  - Phase 3C candidate B, chosen by nested LOSO in 8/8 outer folds, with nothing re-tuned (`MODEL_CARD.md`);
  - one final model on all 8 scenarios: 2,841 samples, 315 features;
  - 8 fold models, each without its own scenario (`phase4_training.md`, Models).
- **Decisions:**
  - Random Forest: 500 trees, `max_features=sqrt`, balanced class weights, seed 20261129;
  - causal window features over [10, 60, 300, 900] s, plus per-alert-type recency with a 7,200 s horizon;
  - no raw IPs, absolute timestamps or future alerts as inputs (`MODEL_CARD.md`, Model).
- **Verification:**
  - the fold models reproduce the Phase 3C held-out predictions exactly: 3,027 rows including 186 checkpoints, 0
    label mismatches, vote-share difference 0.0;
  - a refit of the final model is identical (`phase4_training.md`, Replay verification and Determinism).
- **Expected performance (of the procedure, not of the final model):** next-action macro-F1 at the 25 / 50 / 75 %
  checkpoints:

  | Checkpoint | Macro-F1 | 95 % CI |
  |---|---|---|
  | 25 % | 0.623 | [0.54, 0.70] |
  | 50 % | 0.757 | [0.68, 0.81] |
  | 75 % | 0.769 | [0.68, 0.83] |

  (`MODEL_CARD.md`, Expected performance.)

### 4.4 Prediction engine

- **Delivered:** `Predictor`. It computes features with the training-time `features_at()` and the model's fitted
  transform.
  - **Honest replay** uses the held-out fold model of the scenario.
  - **The final model** is in-sample on all 8 scenarios and is flagged as such.
- **Decisions:** loading fails closed on any check:
  - manifest schema and types;
  - model identity;
  - feature schema;
  - class contract;
  - fold exclusion;
  - forest internals;
  - the hash-verified training-time configs.

  (Commit `75a6173`.)

### 4.5 Raw-alert adapter

- **Delivered:** raw AIT-ADS Wazuh/AMiner lines → Predictor input, through the same hash-checked parser.
  - Lines at or after τ are cut before mirror pairing.
  - Malformed lines either raise with `file:line` or are skipped and reported.
- **Verification:** parity with the processed alerts on all 186 Phase 3C checkpoints (opt-in `RAW_ADAPTER_FULL=1`;
  commit `771d03d`).

### 4.6 Backend API

- **Delivered:** a Starlette app on 127.0.0.1:8000 (`docs/api.md`). It covers:
  - sessions over verified raw files;
  - single predictions and timelines of 1–500 cut times;
  - the read-only `/model`;
  - an off-by-default, reference-only ground-truth overlay;
  - an audit log.
- **Decisions:**
  - loopback only, with exact Host and Origin allowlists and no authentication;
  - raw files are verified against the trusted manifest before reading and re-hashed while read;
  - ids are scoped to the server instance (410 after a restart, with a reload recipe);
  - `labels.csv` is opened only by `src/backend/overlay.py`, enforced by AST tests, and predictions are
    byte-identical with the overlay on or off.

  (Commits `081a809` to `26986b8`.)
- **Verification:**
  - 186/186 Phase 3C checkpoints reproduced through the API (opt-in `BACKEND_FULL=1`);
  - hardening tests assert that no data IP or traceback appears in any response or audit line (commits `254e63f`,
    `26986b8`).

### 4.7 Held-out reliability bands

- **Delivered:** per target, the accuracy of three fixed vote-share bands on the 186 pre-registered checkpoints:
  - low < 0.6;
  - mid 0.6–0.8;
  - high ≥ 0.8.

  Each band has a 95 % scenario-cluster bootstrap interval (2,000 replicates, seed 20261129) and a small-sample
  flag.
  - **A fold table** uses only the other 7 scenarios.
  - **The final-model table** is procedure-level, never held-out.

  (`MODEL_CARD.md`, Held-out reliability bands.)
- **Decisions:**
  - band edges chosen after the results were inspected (not pre-registered);
  - no binomial intervals;
  - predictions and vote shares unchanged.
- **Verification:** `python -m src.predict.reliability verify` rebuilds the artifact byte for byte. 186/186
  checkpoints reproduce on the raw and API paths (commit `51da6e2`).

### 4.8 Dashboard

- **Delivered:** a static, build-free page on 127.0.0.1:5173 with three screens:
  - Sessions;
  - Replay: kill-chain strip, τ slider, prediction, reliability, evidence and warnings;
  - Model: the 9 reliability tables and provenance.

  It also added the `/activity` endpoint (4.8.0).
- **Decisions:**
  - vote share is labelled "not a probability";
  - reference data is held in one module that the prediction side cannot import;
  - the server's error codes each have one screen description;
  - two documented layout deviations (`stage4_8_frontend_verification.md` §6).
- **Verification:**
  - inspector 0 FAIL at 3 widths on all screens;
  - lint 0 FAIL;
  - 24 states with fixtures and screenshots;
  - a real-data end-to-end run on russellmitchell: a 200-cut timeline in 13.6–15.6 s, then restart and reload.

  (`stage4_8_frontend_verification.md` §1–§2.)

## 3. Limitations (consolidated)

1. **The model assumes an attack step is already in progress.** It was trained and evaluated only inside annotated
   case-A steps. It is not an attack detector, and its output is meaningless on benign periods (`MODEL_CARD.md`).
2. **Eight simulated scenarios from one testbed.** Alert types are specific to its Wazuh/Suricata/AMiner
   configuration, so other environments mostly produce UNK features (`MODEL_CARD.md`, Limitations).
3. **Vote share is not a probability**, and the reliability bands are descriptive:
   - only 7–8 scenario clusters;
   - band edges chosen after inspection;
   - intervals that can under-cover;
   - small samples flagged.

   (`MODEL_CARD.md`, `stage4_7_reliability_design.md`.)
4. **Short history looks like "no earlier attack activity".** Recency features look back 7,200 s (`MODEL_CARD.md`).
5. **The evidence is host- and log-based, not network-based.**

   | Condition | Next-action macro-F1 |
   |---|---|
   | All detectors, clean | 0.716 |
   | Suricata alone | 0.029 |
   | Suricata alone, retrained (R2) | 0.304 |

   Losing Wazuh costs −0.38 and losing AMiner −0.28. The title's "partial network behaviour" therefore means IDS
   alert observations from network and host sensors (`phase3d_robustness.md` §0, decision D7).
6. **Timing.** A uniform reporting lag of 60 s costs −0.48, mostly because half of all checkpoints lie ≤ 22 s into
   their step (`phase3d_robustness.md` §0 and §4).
7. **Deployment scope:**
   - localhost only, no authentication;
   - sessions live in memory and are lost on a restart (the dashboard reloads them from stored recipes);
   - the ground-truth overlay is reference-only and off by default (`docs/api.md`, `README.md`).
8. **Model files are pickles.** Load them only through `src.predict.artifacts.load_model`. The SHA-256 check catches
   a wrong file, not deliberate tampering with both the binary and the manifest (`MODEL_CARD.md`).
9. **A fresh clone has no model binaries** (`*.joblib` is git-ignored). They must be copied in and verified against
   `models/rf_recency_v1/manifest.json`, or retrained (`docs/reproduce.md`).

## 4. Final verification (C3)

Run on 2026-12-10 at commit `97264a9`, with the close-out documents uncommitted. Nothing was retrained.

**In this repository:**

| Check | Result |
|---|---|
| Full pytest (`python -m pytest -q tests`), quiet tree | **949 passed**, 0 failed, 0 skipped. Same result before (543 s) and after (548 s) the test-guard fix |
| Opt-in suite, all 186 checkpoints (`RAW_ADAPTER_FULL=1 BACKEND_FULL=1`, raw adapter and API paths) | **118 passed**, 0 failed. Pytest's timer: 3,710 s. Wall clock 1 h 50 min, because it shared the CPU with the clone run for its first part |
| `node --test "app/test/*.test.mjs"` | **34 passed**, 0 failed |
| `agylite design taste lint --app app` | 0 FAIL, 0 WARN |
| `python -m src.predict.reliability verify` | ok, "rebuild byte-identical: ok", 38 s, working tree unchanged |
| Preservation: the 111 protected files against `sha256_after` in `results/phase3d/run_info.json` and `results/phase3d/r2/run_info.json` | 111/111 identical in both |
| Change scope | `git diff -- src configs models data results app tests` is empty. Only `README.md`, `docs/reproduce.md` and `reports/phase4_*` changed |
| Number spot-check (acceptance criterion 2) | 15 figures in this summary searched in their cited files. All 15 found as quoted |

**Fresh local clone** of `97264a9`, executing `docs/reproduce.md` (Q3 (a): no training, no regenerated outputs):

| Step | Result |
|---|---|
| §1 Environment | Python 3.12.16, Node v24.14.1 |
| §2 Raw data → `raw_manifest verify` | "ok: full chain re-verified, 25 files, manifest_sha256 eb49c5db…" in 18 s. **Finding:** a symlinked `data/raw` is refused ("resolves outside"), by design. The runbook now says so and gives `cp -cR` |
| §5 Backend without model binaries | `ready: false`, "model file missing: …/model.joblib"; `GET /api/v1/model` → 503 (fails closed, as documented) |
| §3 Copy binaries → §5 Backend | `ready: true`, 9 models loaded in 1.0 s, manifest ok; `git status` clean |
| §6 Dashboard (served from the clone) | Sessions → Start russellmitchell → Replay prediction (`service_scans`, 0.886, high band) → Model → Delete (tombstone `closed`) |
| §4 Reliability verify | Not executed in the clone: it needs `data/processed/alerts/` from `extract_alerts`, a regenerated output. Executed in this repository instead (above) |
| §7 Tests | JS: 34 passed. Python, first run: 903 passed, 13 skipped, **15 failed or errored** with `FileNotFoundError` on the missing Phase 2 outputs. After the guard fix below: **903 passed, 28 skipped, 0 failed** |

**Found and fixed (separately approved, separate commit):**

- **Inconsistent test guards.** 15 tests needed the Phase 2 outputs but failed instead of skipping. They are in
  `test_phase4_artifacts.py` (3), `test_phase4_predictor.py` (7, through its `ctx` fixture), `test_raw_adapter.py`
  (2) and `test_reliability.py` (3). By contrast, `test_leakage.py` and `test_phase3.py` already skipped.
  - **Fix:** a skip guard on the missing input in those 4 files: "run python -m src.pipeline first" or "run python
    -m src.preprocessing.extract_alerts first". No assertion changed.
  - **Check without Phase 2 outputs** (fresh clone): exactly those 15 skip, and the 4 files give 540 passed, 15
    skipped.
  - **Check with them** (this repository): the 4 files give 555 passed and 0 skipped, and each of the named tests
    is reported PASSED.
- **The documented "~1 h"** for the opt-in suite is pytest's own timer. Allow longer on a busy machine.
