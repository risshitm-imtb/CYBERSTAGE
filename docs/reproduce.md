# Runbook: from a fresh clone to a running dashboard

This gets the frozen `rf_recency_v1` model running behind the local dashboard, and checks every input on the way.
It trains nothing. Retraining and regenerating results are covered separately in §8.

All commands run from the repository root, with the project environment's Python. Each step lists what it needs
and what it writes.

## 1. Environment

```
conda activate cyberstage          # Python 3.12; create it from requirements.txt only if it does not exist
python --version                   # expect: Python 3.12.x
node --version                     # only for the dashboard's JS tests (built-in test runner, no packages)
```

## 2. Raw data (needed by everything below)

Download the AIT Alert Data Set from Zenodo (https://zenodo.org/records/8263181). Then place:

| What | Where |
|---|---|
| `ait_ads.zip`, unchanged | `data/raw/ait_ads/ait_ads.zip` |
| The extracted `<scenario>_wazuh.json` and `<scenario>_aminer.json` for the 8 scenarios, and `labels.csv` | `data/raw/ait_ads/` |
| The official `server_configs/<scenario>.yaml` (sources: `configs/server_configs_manifest.csv`) | `data/raw/server_configs/` |

`data/raw/` is git-ignored and is only ever read. The files must be real files inside the repository. A
`data/raw` symlink to a copy elsewhere is refused ("resolves outside"), deliberately: the verifier only trusts paths
inside the repository. To share one copy between checkouts on macOS, use `cp -cR` (APFS copy-on-write, no extra
disk space).

```
python -m src.data.raw_manifest verify
# expect: ok: full chain re-verified, 25 files, manifest_sha256 eb49c5db3bc2…   (~20 s)
```

This rebuilds the trust chain:

1. the Zenodo MD5 of the archive;
2. the archive members;
3. the extracted files;
4. `labels.csv`;
5. the server configs;
6. the audit counts.

It then checks it against the committed `configs/raw_data_manifest.json`. Any difference stops here with the file
and the reason.

## 3. Model files

A fresh clone has the model set's manifest, model card and reliability file. It does **not** have the binaries
(`*.joblib` is git-ignored). Copy them from an existing installation, into this layout:

```
models/rf_recency_v1/model.joblib
models/rf_recency_v1/folds/<scenario>.joblib      # 8 files
```

There is no separate check command. The backend verifies every binary against the SHA-256, size and contract in
`models/rf_recency_v1/manifest.json` when it starts (§5). Trust rests on the git-tracked manifest, so copy only
model sets produced by this project: the files are pickles (`MODEL_CARD.md`, Limitations).

If no copy is available, see §8, "Retraining".

## 4. Reliability bands (optional check)

Needs the processed alerts. They come from the Phase 2 extraction, which trains nothing:

```
python -m src.preprocessing.extract_alerts       # writes data/processed/alerts/
python -m src.predict.reliability verify         # ~40 s; rebuilds reliability.json and compares byte for byte
# expect, last line: rebuild byte-identical: ok
```

The check also uses the tracked Phase 3C predictions (`results/phase3c/fixed_B_recency/predictions.csv`), the
labels and the fold models. If the Python or package versions differ from those recorded, the byte-for-byte
comparison is refused. `--allow-env-drift` then still checks every band's n, correct and accuracy, but not the
bootstrap intervals.

## 5. Backend

```
python -m src.backend                            # expect: Uvicorn running on http://127.0.0.1:8000
curl -s http://127.0.0.1:8000/api/v1/status      # expect: "ready":true, 9 models in "loaded", raw_data_manifest "ok":true
# without the model binaries: "ready":false, "model file missing: …/model.joblib"; GET /api/v1/model answers 503
```

The backend has these properties:

- **Loopback only, with no authentication.** Settings are in `configs/backend.yaml`; `--config <file>` selects
  another settings file.
- **It fails closed.** If any model or the raw-data manifest fails verification, `/status` says `ready: false` with
  the reason, and the data endpoints answer `503 not_ready`.
- **Ctrl+C stops it.** Sessions live in memory and are lost on a restart.

API reference: `docs/api.md`.

## 6. Dashboard

In a second terminal:

```
python -m http.server 5173 -d app -b 127.0.0.1 --protocol HTTP/1.1
```

Open exactly **http://127.0.0.1:5173**. The backend allows only that origin. In Sessions, press Start on a scenario,
then Open replay. Usage and options: `README.md`, section "Dashboard".

Without a backend, `http://127.0.0.1:5173/?fixtures=1` shows recorded fixture data, labelled "Fixture data".

## 7. Tests

```
python -m pytest -q tests                        # ~9 min
node --test "app/test/*.test.mjs"
RAW_ADAPTER_FULL=1 BACKEND_FULL=1 python -m pytest -q tests/test_raw_adapter.py tests/test_backend_predictions.py
                                                 # opt-in, ~1 h: all 186 checkpoints through the raw and API paths
```

**Some tests need the Phase 2 outputs.** These are `data/processed/alerts/` from `extract_alerts` and
`data/sequences/` from `pipeline` (§8; neither trains). Without them, those tests skip and name the command to run
first.

| Fresh clone with raw data and model binaries | Result |
|---|---|
| Without Phase 2 outputs | 903 passed, 28 skipped |
| With them | all 949 run |

The dashboard JS tests need nothing.

## 8. Regenerating results and retraining (not needed for §1–§7)

These commands **write**. Run them only to reproduce the research outputs.

| Command | Writes | Trains |
|---|---|---|
| `python -I src/data/audit_ait_ads.py data/raw/ait_ads reports results` | Phase 1 audit reports and results | no |
| `python -m src.preprocessing.extract_alerts` | `data/processed/alerts/` | no |
| `python -m src.pipeline` | `data/sequences/` (10 s, plus 1, 30 and 60 s) | no |
| `python -m src.training.run_phase3` | `results/phase3/` | yes, the Phase 3 models (in memory) |
| `python -m src.experiments.phase3b {ablation \| binsize-all \| errors}` | `results/phase3b/` | yes, except `errors` |
| `python -m src.experiments.phase3c` | `results/phase3c/`, ~4 min | yes (nested LOSO) |
| `python -m src.experiments.phase3d [--replace]` | `results/phase3d/`, ~10 min; needs the model binaries | no: frozen fold models on perturbed inputs |
| `python -m src.experiments.phase3d_r2` | `results/phase3d/r2/`, ~80 s | yes, in memory; saves no model |
| `python -m src.predict.train` | `models/rf_recency_v1/` and `reports/phase4_training.md` | yes: the 9 deployed models |

**Retraining.** `src.predict.train` refuses to run if `models/rf_recency_v1/` already exists, so it never overwrites a
model version. It needs the outputs of `extract_alerts` and `pipeline`. It records the git commit and whether the
working tree was dirty in the new manifest. It writes a new manifest, so the committed manifest shows as a
`git diff`.

The training is deterministic (a fixed seed, and a refit check in `reports/phase4_training.md`). However, a retrained
set has **not** been checked to reproduce the committed manifest's file hashes. Treat it as a new model set until it
is compared:

- the model binaries' SHA-256 values in `manifest.json`;
- the replay verification against `results/phase3c/fixed_B_recency/predictions.csv`.
