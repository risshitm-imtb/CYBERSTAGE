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
