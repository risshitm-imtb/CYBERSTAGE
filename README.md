# Next-Stage Prediction of Ongoing Cyberattacks

Engineering mini project: *Machine Learning-Based Prediction of the Next Stage of an Ongoing Cyberattack from
Partial Network Behaviour.*

**Status:** Phases 1–3C done: audit, data pipeline, LOSO baselines + RF + HMM (`reports/phase3_experiments.md`), robustness analysis (`reports/phase3b_robustness.md`), nested validation (`reports/phase3c_nested_validation.md`). Phase 4 done through Stage 4.6: final model `rf_recency_v1` (`models/rf_recency_v1/MODEL_CARD.md`), prediction engine, raw-alert adapter (`reports/stage4_5_raw_adapter_design.md`), trusted raw-data manifest, a localhost backend API (`reports/stage4_6_backend_design.md`, `docs/api.md`) and descriptive held-out reliability bands (`reports/stage4_7_reliability_design.md`). No LSTM/GRU, no UI yet.

## Dataset

[AIT Alert Data Set (AIT-ADS)](https://zenodo.org/records/8263181) — Wazuh, Suricata and AMiner alerts for
8 simulated enterprise scenarios, with attack-step time intervals in `labels.csv`.
Place the extracted files in `data/raw/ait_ads/` (git-ignored, ~2.9 GB). Cite:
Landauer, Skopik, Wurzenberger (2024), *Introducing a New Alert Data Set for Multi-Step Attack Analysis*, CSET '24.

## Planned models

Majority-class baseline · transition-probability baseline · Random Forest · Hidden Markov Model,
evaluated with leave-one-scenario-out validation.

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
| `src/predict/` | Phase 4 predictor and raw-alert adapter (`reports/stage4_5_raw_adapter_design.md`) |
| `src/data/raw_manifest.py` | Trusted SHA-256 manifest of the raw data (`configs/raw_data_manifest.json`) |
| `src/backend/` | Localhost HTTP/JSON API: sessions, predictions, timelines, reference overlay (`docs/api.md`) |
| `docs/api.md` | Backend API reference |
| `app/` | Local dashboard: vanilla HTML/CSS/ES modules, no build step (`reports/stage4_8_frontend_design.md`) |
| `configs/` | Pipeline settings, stage mapping, server_configs manifest |
| `reports/` | Audit, label mapping, sequence feasibility, per-step statistics |
| `results/` | Lightweight machine-readable audit outputs |
| `tests/` | `pytest -q tests` |

## Reproduce

```
python -I src/data/audit_ait_ads.py data/raw/ait_ads reports results   # Phase 1 audit
python -m src.preprocessing.extract_alerts                              # Phase 2 extraction
python -m src.pipeline                                                  # bins/samples, 10 s + 1/30/60 s
python -m src.training.run_phase3                                      # Phase 3 models
python -m src.data.raw_manifest verify                                  # re-verify raw data against the trusted manifest
python -m src.predict.reliability verify                                # re-verify the reliability bands (~40 s)
python -m src.backend                                                   # backend API on http://127.0.0.1:8000
python -m pytest -q tests
RAW_ADAPTER_FULL=1 BACKEND_FULL=1 python -m pytest -q tests/test_raw_adapter.py tests/test_backend_predictions.py  # opt-in: all 186 checkpoints (~1 h)
```

The official `server_configs/*.yaml` go in `data/raw/server_configs/` (see `configs/server_configs_manifest.csv`).

## Dashboard (Stage 4.8)

A local, read-only dashboard for the backend. It needs no build step and installs nothing. Two processes, both bound
to loopback:

```
python -m src.backend                                   # terminal 1: API on http://127.0.0.1:8000
python -m http.server 5173 -d app -b 127.0.0.1          # terminal 2: dashboard files (keep -b 127.0.0.1)
```

- **Open exactly http://127.0.0.1:5173.** The backend allows only that origin (`cors_origins` in
  `configs/backend.yaml`), so `http://localhost:5173` is refused, and the page says so.
- **Stop** either process with Ctrl+C. The backend cancels its jobs and audits the shutdown; the page shows "Server
  unreachable" until it is back.
- **Sessions live in server memory and are lost on a restart.** The browser keeps each session's recipe, and
  Sessions → "Ended and lost sessions" reloads them. A recipe with saved hashes is verified on reload.
- **The ground-truth overlay** (Replay, Stage 4.8.2) appears only with `evaluation_overlay: true` in
  `configs/backend.yaml`. It is reference-only.
- **Fixture mode:** `http://127.0.0.1:5173/?fixtures=1` renders recorded responses from `app/test/fixtures/`, with no
  backend. It is used for screenshots and the taste inspector.
- **Tests:**
  - `node --test "app/test/*.test.mjs"` for the dashboard's view models;
  - `python -m pytest -q tests/test_frontend_fixtures.py` checks that the fixtures still match the live API. Re-record
    them with `FRONTEND_FIXTURES_WRITE=1`.
- **Third-party files:**
  - `app/vendor/`: taste-skill `app.css` and `charts.js`, MIT, Copyright (c) 2026 Leonxlnx;
  - `app/fonts/`: Geist and Geist Mono, SIL OFL 1.1, Copyright (c) 2023 Vercel, in collaboration with basement.studio.

  Their sources, pinned versions and hashes are in each folder's `README.md`.
