# Next-Stage Prediction of Ongoing Cyberattacks

Engineering mini project: *Machine Learning-Based Prediction of the Next Stage of an Ongoing Cyberattack from
Partial Network Behaviour.*

**Version: Live Attack Version** (expo build). Inject a real recorded intrusion and watch the held-out model call the
attacker's next move live (`#/live`, the landing page); start the API with
`python -m src.backend --config configs/backend_expo.yaml`.

**Status:** Phases 1–10 done; Phase 11 M0 and M1 done, M2 researched (no lab built yet); Phase 12 live-range
ingestion (Mac side, off by default); Live Attack Version for the project expo.

- **Phases 1–3D:** dataset audit, data pipeline, LOSO baselines + RF + HMM (`reports/phase3_experiments.md`),
  robustness (`reports/phase3b_robustness.md`), nested validation (`reports/phase3c_nested_validation.md`), and
  robustness to missing, delayed and noisy alerts (`reports/phase3d_robustness.md`).
- **Phase 4:** frozen model `rf_recency_v1` (`models/rf_recency_v1/MODEL_CARD.md`), prediction engine, raw-alert
  adapter, trusted raw-data manifest, localhost backend API (`docs/api.md`), held-out reliability bands and a local
  dashboard. Stage-by-stage summary: `reports/phase4_summary.md`. From a fresh clone to a running dashboard:
  `docs/reproduce.md`.
- **Phase 5:** dashboard foundation: themes, shared components, Sessions, Replay and Model screens, release QA
  (`reports/phase5_0_foundation.md` … `reports/phase5_5_final_qa.md`).
- **Phases 6–10:** the dashboard became the CyberStage application:
  - Phase 6: redesign, design system and per-screen rework (`reports/phase6_*.md`);
  - Phase 7: guided judge experience (`reports/phase7_judge_experience.md`);
  - Phase 8: a controlled attack **simulation** of synthetic, clearly labelled events that never reach the research
    model (`sim/attack.py`, `reports/phase8_command_platform.md`);
  - Phase 9: the attack track (`reports/phase9_*.md`);
  - Phase 10: five areas, investigations, evidence, incident dossiers, presentation mode, then UI refinement and
    functional clarity (`reports/phase10_*.md`).
- **Phase 11:** architecture audit and roadmap (`reports/phase11_architecture_audit.md`,
  `reports/phase11_implementation_roadmap.md`).
  - **M0** fixed dossier backup (JSON export and import), added Previous event and Previous stage, and enforced the
    model's precondition (R-1, below).
  - **M1** refined the visual design.
  - **M2** compared UTM with VMware Fusion for a future isolated lab
    (`reports/phase11_m2_virtualisation_feasibility.md`, template `lab/range.example.yaml`). Nothing is installed.
  - Evidence: `reports/phase11_m0_m1_implementation.md`.
- **Phase 12 (Mac side):** a **live cyber-range telemetry** feed. The isolated Linux lab now runs on a separate
  Windows laptop; its sensors' events (Suricata, Wazuh, optionally Zeek) reach the Mac through a signed,
  allow-listed ingest listener that is **off by default**, and appear on the Live Cyber-Range page (`#/range`). They
  are never sent to the model. Setup and protocol: `docs/range.md`.
- **Expo: Live Attack (`#/live`, the landing page).** Press *Inject attack*: one step of a real recorded intrusion is
  replayed, the held-out fold model (never trained on that intrusion) predicts the next action and stage live at 25, 50
  and 75 % of the step, and the call is scored against the attacker's recorded next move. Start the API with
  `python -m src.backend --config configs/backend_expo.yaml` (reference overlay on, 8 sessions; still loopback-only).
- **Not built:** no LSTM/GRU; nothing on the Windows side (VMs, sensors, attack tools) is part of this repository.

## Dataset

[AIT Alert Data Set (AIT-ADS)](https://zenodo.org/records/8263181) — Wazuh, Suricata and AMiner alerts for
8 simulated enterprise scenarios, with attack-step time intervals in `labels.csv`.
Place the extracted files in `data/raw/ait_ads/` (git-ignored, ~2.9 GB). Cite:
Landauer, Skopik, Wurzenberger (2024), *Introducing a New Alert Data Set for Multi-Step Attack Analysis*, CSET '24.

## Models

Majority-class baseline · transition-probability baseline · Random Forest · Hidden Markov Model, evaluated with
leave-one-scenario-out validation (Phase 3). The deployed model is the Phase 3C-selected Random Forest,
`rf_recency_v1`: one final model and 8 fold models, each without its held-out scenario.

## Environment

```
conda activate cyberstage          # Python 3.12.16
pip install -r requirements.txt    # only if recreating the env
```

## Layout

| Path | Contents |
|---|---|
| `src/data/audit_ait_ads.py` | Streaming dataset audit (read-only) |
| `src/preprocessing/` | Streaming alert extraction, Suricata dedup, host roles |
| `src/sequence/` | Bins, case-A segments, causal prefix samples and targets |
| `src/training/folds.py` | LOSO folds and fold-fitted feature transform |
| `src/training/run_phase3.py` | Phase 3 models and shared training context |
| `src/experiments/` | Phase 3B, 3C and 3D experiments (`phase3b.py`, `phase3c.py`, `phase3d.py`, `phase3d_r2.py`) |
| `src/predict/` | Phase 4: model training (`train.py`), artifacts, predictor, raw-alert adapter, reliability bands |
| `src/data/raw_manifest.py` | Trusted SHA-256 manifest of the raw data (`configs/raw_data_manifest.json`) |
| `src/backend/` | Localhost HTTP/JSON API: sessions, predictions, timelines, reference overlay (`docs/api.md`) |
| `docs/api.md` | Backend API reference |
| `docs/reproduce.md` | Runbook: fresh clone → verified data → models → backend → dashboard |
| `app/` | The CyberStage application: vanilla HTML/CSS/ES modules, no build step. Routes in `app/js/routes.js` |
| `app/sim/attack_simulation.v1.json` | Synthetic attack-simulation events played by the Attack Simulation screen (generated) |
| `sim/attack.py` | Deterministic generator of that file: no network, process or host access; documentation-only IP ranges |
| `src/range/` | Live cyber-range telemetry: event schema, HMAC auth, ingest listener, spool, read-only API routes, Windows-side sender (`docs/range.md`) |
| `configs/range_ingest.yaml` | Range ingest settings; `enabled: false` by default |
| `lab/range.example.yaml` | Template for the future isolated lab (external-drive storage, host-only network); read by nothing yet |
| `configs/` | Pipeline settings, stage mapping, server_configs manifest |
| `models/rf_recency_v1/` | Manifest, model card and reliability bands (tracked); the `*.joblib` binaries are git-ignored |
| `reports/` | Audit, label mapping and statistics; Phase 3–3D results; Phase 4 designs, training report and summary |
| `results/` | Lightweight machine-readable outputs of Phases 1–3D (`*.parquet` is git-ignored) |
| `tests/` | `pytest -q tests` (backend, pipeline, models, fixtures); `app/test/` holds the frontend tests |

## Reproduce

Commands marked **writes** regenerate outputs or retrain models. None of them is needed to run the dashboard on the
frozen models: see `docs/reproduce.md`.

```
# Phases 1–3 (writes data/processed, data/sequences, reports, results)
python -I src/data/audit_ait_ads.py data/raw/ait_ads reports results   # Phase 1 audit
python -m src.preprocessing.extract_alerts                              # Phase 2 extraction
python -m src.pipeline                                                  # bins/samples, 10 s + 1/30/60 s
python -m src.training.run_phase3                                      # Phase 3 models (writes, trains)
python -m src.experiments.phase3b {ablation | binsize-all | errors}     # Phase 3B (writes results/phase3b/)
python -m src.experiments.phase3c                                      # Phase 3C, ~4 min (writes results/phase3c/)
python -m src.experiments.phase3d                                      # Phase 3D R1, ~10 min (refuses to overwrite; --replace)
python -m src.experiments.phase3d_r2                                   # Phase 3D R2, ~80 s (refits in memory, saves no model)

# Phase 4
python -m src.predict.train                                            # retrains the 9 models (writes; refuses if models/rf_recency_v1 exists)
python -m src.data.raw_manifest verify                                  # re-verify raw data against the trusted manifest
python -m src.predict.reliability verify                                # re-verify the reliability bands (~40 s)
python -m src.backend                                                   # backend API on http://127.0.0.1:8000
python -m http.server 5173 -d app -b 127.0.0.1 --protocol HTTP/1.1      # dashboard on http://127.0.0.1:5173

# Tests
python -m pytest -q tests
node --test "app/test/*.test.mjs"
python -m pytest -q sim                                                 # simulation generator (safety boundary, determinism)
python -m pytest -q tests/test_range.py                                 # live cyber-range ingest (Phase 12)
python sim/attack.py --check                                            # exit 1 if app/sim/ is out of date
RAW_ADAPTER_FULL=1 BACKEND_FULL=1 python -m pytest -q tests/test_raw_adapter.py tests/test_backend_predictions.py  # opt-in: all 186 checkpoints (~1 h)
```

The official `server_configs/*.yaml` go in `data/raw/server_configs/` (see `configs/server_configs_manifest.csv`).

## Prediction precondition (Phase 11, R-1)

The model is only valid while an attack step is in progress, so the backend enforces this before any model call.
- **Declaration required:** every `POST …/predictions` and `POST …/timelines` body must include
  `"precondition": {"attack_step_in_progress": true, "declared_by": "analyst"}`, where `declared_by` is
  `"analyst"` or `"orchestrator"`.
- **Refusals:**
  - no declaration: 422 `precondition_not_declared`;
  - `false`: 422 `precondition_not_met`;
  - a malformed declaration: 400.
- **History gate:** with less than the model's recency window (2 h) of alerts before τ, the result is
  `status: "refused"` and the model is not asked.

The declaration is the caller's statement, recorded in the response and the audit log. It is not attack detection.
Details: `docs/api.md`.

## Running the application

A local application for the backend (first built in Stage 4.8 as a dashboard). Open http://127.0.0.1:5173: it starts
on the Attack Simulation. The rail has five areas: Attack Simulation, Investigations, Intelligence, Incident
Dossiers and System. Older addresses such as `#/sessions` still work and are rewritten to the current page. It needs no build step and installs nothing. Two processes, both bound
to loopback:

```
python -m src.backend                                                      # terminal 1: API on http://127.0.0.1:8000
python -m http.server 5173 -d app -b 127.0.0.1 --protocol HTTP/1.1         # terminal 2: dashboard files
```

- **Keep both flags on the dashboard server.**
  - `-b 127.0.0.1` keeps it off the local network.
  - `--protocol HTTP/1.1` turns on keep-alive. The default HTTP/1.0 opens one connection per file. The page loads about
    30 module files at once, which overflows `http.server`'s listen backlog of 5. Some module requests are then reset,
    and the page stays blank (seen on 3 of 10 cold loads; 0 of 20 with the flag).

- **Open exactly http://127.0.0.1:5173.** The backend allows only that origin (`cors_origins` in
  `configs/backend.yaml`), so `http://localhost:5173` is refused, and the page says so.
- **Stop** either process with Ctrl+C. The backend cancels its jobs and audits the shutdown; the page shows "Server
  unreachable" until it is back.
- **Sessions live in server memory and are lost on a restart.** The browser keeps each session's recipe, and
  Investigations → Library → "Ended and lost sessions" reloads them. A recipe with saved hashes is verified on reload. After a
  restart, the top bar says "Restarted" until every lost session has been reloaded or forgotten.
- **Replay** (`#/replay/<session id>`, or "Open replay" in Investigations) answers "at this cut time τ, what does the model
  expect next, and how far can I trust it?".
  - **Moving τ.** Click or drag the strip, or focus the τ handle: ← / → move one bin, Shift moves 10 bins, and
    Home / End jump to the first alert or just after the last one.
  - **Predictions.** Moving τ sends nothing. Tick "An attack step is in progress at τ" (the model's precondition,
    Phase 11 R-1), then press "Predict at τ" or Enter. Without the tick, nothing is sent.
  - **Run timeline** predicts at 200 evenly spaced cut times. It took 13 s on russellmitchell, and it fills the
    "Predicted next stage" lane. There are no partial results.
  - **The strip's activity lanes** are each on their own linear scale, labelled with their maximum.
  - **Reading the numbers.** Vote share is not a probability. The reliability band is historical accuracy on other
    scenarios.
- **Model** (`#/model`) answers "what model is this, and how reliable has its training procedure been on held-out
  scenarios?". It shows the precondition, the vote-share note, the classes, the nine reliability tables
  (`GET /model` → `reliability`) and their provenance hashes.
  - **Choosing a table.** "Final (procedure, all 8)" is procedure-level: the final model saw every scenario and has
    no reliability of its own. A scenario's table (e.g. `russellmitchell`) is the one Replay shows for that
    scenario's fold model. It is built from the other 7 scenarios only.
  - **Reading a row.** Every row shows n, correct, accuracy and the 95 % scenario-bootstrap interval. Small samples
    are flagged, never hidden.
- **The ground-truth overlay** appears only with `evaluation_overlay: true` in `configs/backend.yaml`. It is
  reference-only:
  - it draws grey bands in its own lane;
  - it can supply its checkpoints as cut times;
  - it is never compared with a prediction.
- **Fixture mode:** `http://127.0.0.1:5173/?fixtures=1` renders recorded responses from `app/test/fixtures/`, with no
  backend. It is used for screenshots and the taste inspector. The top bar says "Fixture data", so it cannot pass for
  a live server.
  - **Error and edge states:** add `&state=<name>`, for example `?fixtures=1&state=session_expired#/replay/<id>`.
    `app/test/fixtures/states.json` lists every state with its route and a note on how it was made: recorded from a
    live backend put in that state, or (for `loading`, `unreachable` and `stale`) a client-side network failure.
    Requests that a state does not override fall through to the main fixtures.
  - **Theme for screenshots:** add `&theme=light` or `&theme=dark`. It works only in fixture mode and is never stored.
- **Themes (Phase 5.0):** the System · Light · Dark control in the top bar (inside the Menu sheet on a phone) picks the
  theme. "System" follows the operating system, including live changes.
  - The choice is kept in `localStorage` under `nsr.theme.v1` and is shared by every open tab. If storage is blocked,
    the page follows the system.
  - `js/theme-init.js` sets the theme before the first paint, so there is no light flash.
  - **Motion:** a slow ambient background and a short entrance when the screen changes. Numbers are never animated.
    With the system's *reduce motion* setting, nothing moves; with *reduce transparency*, the bar is opaque and the
    background is plain.
  - Colours, glass and contrast rules are in `app/styles/theme.css` and `reports/phase5_0_foundation.md`.
- **Shared components (Phase 5.1):** panels, buttons, switches, inputs, notices, skeletons, tooltips and the delete
  confirmation dialog are styled once in `app/styles/components.css`; see `reports/phase5_1_components.md`.
- **Tests:**
  - `node --test "app/test/*.test.mjs"` for the dashboard's view models and the theme (resolution, storage, contrast
    of every text tier on the worst-case glass composite, token parity between themes);
  - `python -m pytest -q tests/test_frontend_fixtures.py` checks that the fixtures still match the live API. Re-record
    them with `FRONTEND_FIXTURES_WRITE=1`.
- **Third-party files:**
  - `app/vendor/`: taste-skill `app.css` and `charts.js`, MIT, Copyright (c) 2026 Leonxlnx;
  - `app/fonts/`: Geist and Geist Mono, SIL OFL 1.1, Copyright (c) 2023 Vercel, in collaboration with basement.studio.

  Their sources, pinned versions and hashes are in each folder's `README.md`.

## Licence

The project code is under the MIT licence (`LICENSE`). The AIT-ADS dataset is not included and keeps its own terms
(see Dataset); third-party files in `app/vendor/` and `app/fonts/` keep theirs (see above).
