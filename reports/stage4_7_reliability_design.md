# Stage 4.7 — Descriptive Held-out Reliability Bands (design)

Status: **approved and implemented (2026-12-08); awaiting review before commit.**
Base: `26986b8` (Stage 4.6 complete).

> **Implementation state (2026-12-08).** The design was approved and implemented, and is **uncommitted**, pending
> review. A partial implementation started before the audit was reconciled with this revision: B1 (build loads models
> without the artifact) and the `note` phrase check (§10.1) were applied. Everything else already matched (§18).
> - **Tests:** `tests/test_reliability.py` (69 tests) added; full suite 891 passed.
> - **Artifact:** `models/rf_recency_v1/reliability.json` (`reliability_sha256 d416b79a…`); `verify` rebuilds it
>   byte-identically.
> - **Docs:** `docs/api.md`, the model card and the README are updated.

**Decisions.** Discovery decisions Q1–Q6 and the additional decisions were approved on 2026-12-07 and 2026-12-08
(§14). This revision applies the audit corrections listed in §15. Every "exists now" statement was checked against
the repository. Every number was measured read-only on committed files, unless it is marked as a proposal or as
measured during the partial implementation.

---

## 1. Purpose and scope

**What a band says.** Every `ok` prediction reports each target's `top_vote_share`. Stage 4.7 adds, next to it, a
**descriptive, empirical** statement of this form:

> *"On the 186 pre-registered Phase 3C checkpoints of the other scenarios, predictions made by models trained with
> the same procedure, whose top vote share fell in the same band, were correct k of n times (95 %
> scenario-bootstrap interval [a, b])."*

**What a band is not:**
- not a calibrated probability;
- not the probability that *this* prediction is correct;
- not a measurement of the final model on unseen data.

It is historical accuracy of the training **procedure** on held-out AIT-ADS scenarios, grouped by vote share. It
inherits every limitation of that evaluation (§12).

**About the field's name.** The reserved field is called `confidence.heldout_reliability` (fixed in Stage 4.4).
Its name is not a claim. For the final model, the object in that field states `held_out_for_this_model: false` and
`kind: "procedure_all_scenarios"`, and its text never calls the numbers held-out reliability (§6).

**In scope:**
- a reliability artifact `models/rf_recency_v1/reliability.json` with a deterministic, verifiable build;
- filling the reserved field in the predictor (approved Q1);
- fail-closed validation;
- read-only exposure on `/api/v1/model`;
- tests;
- documentation: `docs/api.md` and the model card.

**Out of scope:**
- any change to vote shares, predicted classes, distributions, evidence, existing warnings, abstention or
  consistency;
- retraining;
- recalibration (no Platt or isotonic scaling);
- new models or data;
- frontend work.

### 1.1 What exists now (verified)

| Item | Fact |
|---|---|
| Reserved field | `src/predict/predictor.py:319`: `conf["heldout_reliability"] = None  # … added in Stage 4.7`. `confidence` holds `next_action`, `next_stage`, `note` and `heldout_reliability`; it is `None` for abstained results. |
| Construction | `Predictor.__init__(self, model, manifest, name)` re-runs every Stage 4.4 check, so a direct construction is checked like a load. `Predictor.load(model_id, fold, models_dir)` calls it. Direct construction has **no models directory**, which §9.1 addresses. |
| Reserved artifact path | `.gitignore:13`: `!models/*/reliability.json` (git-tracked). |
| Source data | `results/phase3c/fixed_B_recency/predictions.csv` (git-tracked; SHA-256 `65215ab6f625fc1cf48b81752b0b564e4e4840bceaec579c06f064130a3bd74e`). 3,027 rows: **186 `checkpoint`** + 2,841 `bins`. |
| Link to the served models | `manifest.json` → `replay_verification`: the 8 fold models reproduce that file (3,027 rows, max vote-share difference 0.0, tolerance 1e-12). The manifest does **not** record the file's SHA-256. |
| Vote-share values | The CSV stores 3 decimals. For the 186 checkpoints, the served fold models' top vote shares equal the CSV values within 1e-12 (`tests/test_phase4_predictor.py`). Fresh predictions are float64 means over 500 trees and need **not** sit exactly on a 3-decimal grid: a value meant to be 0.6 can come out as 0.5999999999999999. §2 handles this. |
| Package check | `artifacts.check_packages` requires the training scikit-learn exactly, but only the same numpy **major** version. Training environment: python 3.12.16, numpy 2.5.5, pandas 3.1.1. Bit-for-bit equality across numpy minor versions is therefore **not** guaranteed by the existing check; §7 and §8 handle this. |
| Bootstrap precedent | `src/evaluation/metrics.bootstrap_macro_f1` resamples **scenarios** with replacement (`rng.choice`) and takes the 95 % percentile interval. `configs/models.yaml`: `bootstrap.reps: 2000`, `seed: 20261129`. |
| Canonical JSON | `src/data/raw_manifest.canonical_json`: sorted keys, `(",", ":")` separators, `ensure_ascii=False`, `allow_nan=False`, UTF-8. |
| Backend | `src/backend/models.ModelSet.load` loads the 9 predictors with `Predictor.load` and fails closed on **any** exception. `/api/v1/model` returns `ModelSet.metadata()`. `tests/test_backend_docs.py` requires every `"code": "…"` in `predictor.py` to be documented in `docs/api.md`. |
| Tracking test | `tests/test_phase4_artifacts.py::test_binaries_ignored_and_metadata_trackable` requires every file under `models/` other than `manifest.json` and `MODEL_CARD.md` to be git-ignored. A tracked `reliability.json` therefore needs this test extended (§11.1). |
| Atomic-write precedent | `src/data/raw_manifest.write_manifest` writes through `tempfile.mkstemp`, which creates mode `0600`. The committed `configs/raw_data_manifest.json` is `0600` on disk as a result. It is pre-existing and not in Stage 4.7 scope, but the Stage 4.7 writer must not repeat it (§8 step 7). |
| Phase 3C provenance | The checkpoint rows are outer-fold predictions of the fixed candidate B (`results/phase3c/fixed_B_recency`). Nested selection chose B in 8 of 8 outer folds (model card), so these are the deployed procedure's held-out predictions. |

### 1.2 Integration points (where Stage 4.7 touches existing code)

| Component | Change | Must stay unchanged |
|---|---|---|
| `src/predict/reliability.py` (new) | Constants, banding, bootstrap, validator, lookup (`describe`), `/model` view (`summary`), offline `build` / `verify` CLI | Nothing else in `src/predict` imports its build code |
| `src/predict/predictor.py` | `__init__(…, reliability=None)`; `load()` reads the artifact; `predict()` fills the reserved field and the unavailable warning | Feature computation, transform, forests, vote shares, every other result field, `INFERENCE_SOURCES` |
| `src/backend/models.py` | `metadata()` gains `reliability` | `ModelSet.load` and its fail-closed behaviour |
| `models/rf_recency_v1/reliability.json` (new) | Generated by `build` | `manifest.json`, `MODEL_CARD.md` text other than the "Output confidence" section, every binary |
| `docs/api.md`, `MODEL_CARD.md`, README | Documentation | Every other documented contract |

---

## 2. Bands (fixed)

| Band | Rule on `v = round(top_vote_share, 6)` of the target |
|---|---|
| `low` | v < 0.6 |
| `mid` | 0.6 ≤ v < 0.8 |
| `high` | v ≥ 0.8 (and ≤ 1.0) |

- **Rounding before banding.** Each value is rounded to 6 decimals (Python `round`) **before** it is compared, both
  at build time and at prediction time. This removes float noise at the edges (0.5999999999999999 → 0.6 → `mid`),
  and its effect on any real vote share is far below the 0.002 vote granularity.
- **Each target uses its own top vote share.** `next_action` reliability uses `confidence.next_action.top_vote_share`,
  and `next_stage` uses its own.
- **The edges were chosen after the observed results were inspected.** They are fixed round numbers chosen so no
  band is tiny. They are not tuned to any metric, no other edges will be tried, and they are **not** pre-registered.
  This is stated in the artifact (`method.bands_chosen_after_inspection: true`), in the model card and in the API
  docs.

**Discovery figures** (186 checkpoints, all 8 scenarios, measured 2026-12-07). They are shown only to justify the
merged low band:

| Finer band | next_action n / accuracy | next_stage n / accuracy |
|---|---|---|
| < 0.4 | 9 / 0.56 | 3 / 1.00 |
| 0.4–0.6 | 42 / 0.69 | 19 / 0.84 |
| 0.6–0.8 | 67 / 0.67 | 31 / 0.77 |
| ≥ 0.8 | 68 / 0.85 | 133 / 0.93 |

Accuracy is **not monotone** in vote share below 0.8.

---

## 3. Data: the 186 pre-registered checkpoints only

- **Rows used.** Only `eval_kind == "checkpoint"`: 24 per scenario, except 18 for wheeler, 186 in total. These are
  the cut times at 25, 50 and 75 % of each eligible annotated case-A step, the protocol fixed before Phase 3.
- **Bins are excluded.** The 2,841 `bins` rows are **never read into any statistic**. They are autocorrelated
  10-second samples that include step-boundary bins and over-represent long steps.
- **"Correct"** means `pred_<target> == <target>` for that row.
- **The truth columns are verified (§8 step 3)** against the label pipeline, and they are used **only at build
  time**, never at inference.

---

## 4. Interval: scenario-cluster bootstrap

**Statistic.** The pooled accuracy of a band: correct ÷ n over the table's checkpoints whose banded vote share (§2)
falls in the band.

**Precomputation, all integer.** For each scenario s in the table, each target t and each band b:
- `n[s,t,b]` is the number of s's checkpoints in band b for t;
- `c[s,t,b]` is how many of those are correct.

**Procedure for one table**, with scenario list S in `configs/pipeline.yaml` order (the fold table drops its own
scenario and keeps the order), and k = |S| (8 or 7):
1. `rng = numpy.random.default_rng(20261129)` (PCG64). The table gets **its own fresh generator**, so its intervals
   do not depend on build order.
2. For each replicate r = 1..R, with **R = 2000**:
   - draw **one** index vector `idx = rng.integers(0, k, size=k)`, i.e. scenarios with replacement. A scenario
     drawn m times contributes **all** of its checkpoints m times: whole clusters are resampled, and checkpoints
     are never resampled inside a scenario;
   - the **same** draw serves both targets and all three bands;
   - aggregate with integers: `n_r[t,b] = Σ_j n[S[idx_j],t,b]` and `c_r[t,b] = Σ_j c[S[idx_j],t,b]`;
   - if `n_r[t,b] > 0`, append `c_r[t,b] / n_r[t,b]` (one float64 division) to that (t, b)'s list, in replicate
     order. Otherwise the replicate contributes nothing to that (t, b).
3. `valid_replicates[t,b]` is the length of that list.
4. **95 % interval:** `numpy.percentile(list, [2.5, 97.5], method="linear")`, computed only if
   `valid_replicates ≥ 1900` (95 % of R). Otherwise `ci95 = null` and
   `ci_note = "too few non-empty bootstrap replicates"`.
5. **Point estimate** on the original sample: `accuracy = c / n` over S, or `null` if n = 0.
6. **Rounding.** Every stored float (accuracy, interval ends) is `round(x, 6)`. Integers are stored exactly.

**Why this order matters.** Integer aggregation makes `n`, `correct` and every replicate ratio exact and
independent of summation order. The only floating-point steps are one division per replicate and the percentile
interpolation. The only random step is `Generator.integers` under PCG64. §8 covers reproducibility.

**What the interval means.** It describes uncertainty in the **historical, procedure-level** accuracy of a band:
how much that accuracy would vary if a different set of AIT-ADS scenarios had been observed. It is **not** an
interval for the probability that an individual prediction is correct.

**No binomial intervals.** The checkpoints are clustered: 24 per scenario and 3 per step, from the same alert stream.
A binomial (Wald, Wilson or Clopper-Pearson) interval treats them as independent and is far too narrow. None is
computed or reported anywhere, and a test enforces this (§11).

**Uncertainty that the interval itself understates:**
- **Few clusters.** With k = 7 or 8, a percentile bootstrap is known to under-cover. Its interval can never extend
  beyond the range of per-scenario band accuracies.
- **Empty replicates are dropped.** Excluding replicates where a band is empty conditions the interval on the band
  being non-empty, which can bias it.
- **Few scenarios in a band.** When only 1–3 scenarios have data in a band, the interval mostly reflects which of
  them were drawn. These bands are flagged `small_sample` (§4.1).

The interval is reported as a description of variation between scenarios, **not** as a coverage guarantee. §12 says
so explicitly.

### 4.1 Empty bands, insufficient replicates, small samples (stored in every band entry)

| Condition | Stored values |
|---|---|
| n = 0 | `accuracy: null`, `ci95: null`, `valid_replicates` as counted, `ci_note: "no checkpoints in band"`, `small_sample: true` |
| n > 0 and `valid_replicates < 1900` | `ci95: null`, `ci_note: "too few non-empty bootstrap replicates"` |
| `small_sample` | `true` **iff** `n < 30` **or** `scenarios_with_data < 4` (approved) |

- `scenarios_with_data` is the number of distinct scenarios in S that have n[s,t,b] > 0.
- `small_sample` only **flags**. Values are never hidden.

---

## 5. Fold tables exclude their own held-out scenario

**Contents.** For each scenario X, the table `fold:X` uses only the checkpoints of the **other seven** scenarios,
`S = pipeline order minus X`.

**Enforcement:**
- **At build time,** rows are filtered by `scenario != X`, and every count is computed from that filtered set.
- **At validation** (§10), each `fold:X` must satisfy all of these:
  - `excluded_scenario == X`;
  - `scenarios` equals the pipeline order without X, with exactly 7 entries;
  - per target, the three bands' `n` sum to 186 minus X's checkpoint count, as recorded in
    `source.rows_per_scenario`.
- **In tests,** an independent recomputation (§8) confirms that X's rows never affect `fold:X`.

**Use.** Replaying scenario X with `Predictor.load(fold=X)`, the default held-out model, shows `fold:X`, which
contains **none** of X's own outcomes.

**What a fold table describes.** Each of the seven scenarios' checkpoints was predicted by **its own** fold model,
which never saw that scenario. So `fold:X` describes the **procedure's** held-out performance on other scenarios. It
is **not** an independent held-out measurement of fold model X, which has held-out data only on X. Hence:
- `kind: "procedure_heldout_other_scenarios"`;
- `held_out_for_this_model: false`.

## 6. The final model: procedure-level, all eight scenarios, never "held-out"

- **The final model was trained on all 8 scenarios** and has no held-out data.
- **Its table, `final`, uses all 186 checkpoints.** These are the 8 fold models' held-out predictions. They describe
  the procedure that produced the final model, **not** the final model.
- **It is marked in every place it appears:**
  - `kind: "procedure_all_scenarios"`, `held_out_for_this_model: false`, `excluded_scenario: null`;
  - the fixed note *"The final model has no held-out data. These bands describe how models trained by the same
    procedure behaved on scenarios they had not seen; they are not the final model's reliability."*;
  - a `basis` text without the word "held-out".
- **No output text calls the final model's band "held-out reliability"**, and a test checks this (§11). Its
  predictions on AIT-ADS scenarios are also in-sample, which the existing `backend.in_sample_model` warning states.

---

## 7. `reliability.json`: exact schema

- **Location:** `models/rf_recency_v1/reliability.json`, git-tracked.
- **Written** indented (2 spaces), with sorted keys and UTF-8, followed by a newline.
- **Hashed** over canonical JSON (§1.1).
- **Floats** are stored as `round(x, 6)`. Every listed key is required, and no other keys are allowed.

### 7.1 Top level

| Key | Type | Value |
|---|---|---|
| `reliability_version` | int | `1` |
| `model_id` | str | = manifest `model_id` (`rf_recency_v1`) |
| `training_commit` | str | = manifest `code.git_commit` |
| `model_files_sha256` | object str→str | exactly the 9 manifest model keys (`final`, `fold:<sc>` ×8) → manifest `models.<key>.sha256` (64 hex) |
| `source` | object | §7.2 |
| `method` | object | §7.3; must equal the code constants exactly |
| `build_environment` | object | `{"python": str, "numpy": str, "pandas": str}`, the versions that ran the build |
| `tables` | object | exactly `final` plus `fold:<sc>` for the 8 scenarios (§7.4) |
| `note` | str | fixed constant in code: the predictor-level note (§9.2) followed by the final-model sentence (§6). It must contain, case-insensitively, "not a calibrated probability" and "not the probability that this prediction is correct" |
| `reliability_sha256` | str | SHA-256 (64 hex) of `canonical_json(document without this key)` |

### 7.2 `source`

| Key | Type | Value |
|---|---|---|
| `path` | str | `results/phase3c/fixed_B_recency/predictions.csv` |
| `sha256` | str | SHA-256 of that file at build time |
| `eval_kind` | str | `"checkpoint"` |
| `rows_used` | int | `186` |
| `checkpoint_fractions` | list[float] | `[0.25, 0.5, 0.75]` |
| `rows_per_scenario` | object str→int | per scenario (24 each; wheeler 18). Keys must be exactly the 8 configured scenarios, compared as a **set**: the file is written with sorted keys, so JSON key order carries no meaning |
| `verified_against_fold_models` | bool | `true` (§8 step 4) |
| `verified_against_labels` | bool | `true` (§8 step 3) |

### 7.3 `method` (fixed constants)

| Key | Type | Value |
|---|---|---|
| `bands` | list[object] | `[{"name":"low","lower":0.0,"upper":0.6,"upper_inclusive":false}, {"name":"mid","lower":0.6,"upper":0.8,"upper_inclusive":false}, {"name":"high","lower":0.8,"upper":1.0,"upper_inclusive":true}]` |
| `band_value` | str | `"round(top_vote_share, 6)"` |
| `bands_chosen_after_inspection` | bool | `true` |
| `targets` | list[str] | `["next_action", "next_stage"]` |
| `statistic` | str | `"pooled accuracy: correct / n"` |
| `interval` | str | `"scenario-cluster bootstrap, percentile 2.5/97.5, numpy.percentile method=linear"` |
| `resampling` | str | `"per table: numpy.random.default_rng(seed) (PCG64); per replicate one draw rng.integers(0, k, size=k) over the table's scenarios in pipeline order, shared by all targets and bands; integer aggregation"` |
| `replicates` | int | `2000` |
| `seed` | int | `20261129` |
| `min_valid_replicates` | int | `1900` |
| `small_sample_n` | int | `30` |
| `small_sample_min_scenarios` | int | `4` |
| `rounding_decimals` | int | `6` |

### 7.4 Tables and band entries

```jsonc
"tables": {
  "final":    { "kind": "procedure_all_scenarios",           "held_out_for_this_model": false,
                "excluded_scenario": null,  "scenarios": [8 names, pipeline order],
                "targets": { "next_action": { "low": <band>, "mid": <band>, "high": <band> },
                             "next_stage":  { "low": <band>, "mid": <band>, "high": <band> } } },
  "fold:fox": { "kind": "procedure_heldout_other_scenarios", "held_out_for_this_model": false,
                "excluded_scenario": "fox", "scenarios": [7 names, pipeline order, no "fox"],
                "targets": { … } },
  …
}
```

`<band>`:

| Key | Type | Notes |
|---|---|---|
| `n` | int ≥ 0 | |
| `correct` | int, 0 ≤ correct ≤ n | |
| `accuracy` | float \| null | `round(correct / n, 6)`; null iff n = 0 |
| `ci95` | [float, float] \| null | ordered, within [0, 1] |
| `valid_replicates` | int, 0..2000 | |
| `scenarios_with_data` | int, 0..k | |
| `small_sample` | bool | §4.1 |
| `ci_note` | str \| null | `null`, `"no checkpoints in band"` or `"too few non-empty bootstrap replicates"` |

---

## 8. Deterministic build and independent verification

**Build:** `python -m src.predict.reliability build`. It is a new read-only offline tool, run once in
implementation with your approval, and it **refuses to write on any failure**. It reads `labels.csv`, processed
alerts and results, as training does; the predictor never does. Its heavy imports live inside the build function,
so importing the module for prediction pulls in no build code.

1. **Models.**
   - Load the final model and the 8 folds with `art.load_model(model_id, fold, models_dir)` and construct each
     with `Predictor(model, manifest, name)`, **without** a reliability document. All Stage 4.4 checks still apply.
   - Do **not** use `Predictor.load`. It would validate an existing `reliability.json`, so a corrupt artifact would
     block the `build --replace` meant to repair it.
   - Record `model_id`, `training_commit` and `model_files_sha256` from the manifest. These are the manifest's
     `models.<key>.sha256` values, which `art.load_model` has just verified against the binaries.
2. **Inputs pinned.**
   - Verify `labels.csv` and the 8 processed alert parquet files (`data/processed/alerts/<sc>.parquet`) against the
     SHA-256 values in the model manifest's `data` section.
   - `labels.csv` must also match `configs/raw_data_manifest.json`, via `raw_manifest.verify_file`.
   - Require `configs/models.yaml` `checkpoints == [0.25, 0.5, 0.75]`, read through `src.predict.config.final_inputs()`.
   - Read `predictions.csv` and record its SHA-256 (`art.sha256_file`).
   - Select the `checkpoint` rows. Require:
     - exactly 186 rows, with the per-scenario counts and only configured scenarios;
     - unique `sample_id`s;
     - vote shares in [0, 1];
     - predicted and true classes within the manifest class lists.
3. **Verify the truth.**
   - Rebuild the checkpoint table with `checkpoint_table(load_labels(cfg), cfg, [0.25, 0.5, 0.75])` and ids
     `CP_OFFSET + arange(len)`, as in `run_phase3`.
   - The set of `sample_id`s must be identical.
   - For every one of the 186 rows, `scenario`, `current_action`, `checkpoint`, `next_action` and `next_stage` must
     be identical.
   - This table also supplies each row's τ. "Correct" then rests on verified labels.
4. **Verify the predictions against the served models.**
   - Load each scenario's processed alerts as `run_phase3.build_context` does: the 4 columns, stable-sorted by `t`.
   - Call the fold model's `Predictor.predict(alerts, tau=τ)`. This is the path
     `tests/test_phase4_predictor.py::test_all_186_checkpoints_reproduce_phase3c_through_the_api` already proves
     equals Phase 3C.
   - The predicted class must be identical, and the top vote share within 1e-12, for both targets and every row.
5. **Compute.**
   - Build the 9 tables in a fixed order: `final`, then `fold:<sc>` in pipeline order. Within a table: targets
     `next_action`, `next_stage`; bands `low`, `mid`, `high`.
   - Vote shares come from the CSV (3 decimals, verified in step 4) and are banded by §2.
   - The bootstrap follows §4.
6. **Validate** with the same validator the predictor uses (§10), then add `build_environment` and
   `reliability_sha256`. The source CSV hash was covered in step 2.
7. **Write** atomically:
   - `tempfile.mkstemp` in the target directory, then write, `fsync` and `os.chmod(…, 0o644)` (mkstemp creates
     `0600`), then `os.replace`;
   - remove the temporary file on any failure;
   - identical existing content is a no-op;
   - an existing file with different content is replaced **only** with `--replace`, otherwise `ArtifactError`.

**Cost** (measured during the partial implementation): a full build, or a `verify` that rebuilds, takes about 40 s.
That covers loading 9 models, 186 predictions and 9 × 2,000 replicates.

**Reproducibility.** The rules that make the artifact reproducible are:
- a fixed seed and one fresh PCG64 generator per table;
- the draw method `integers(0, k, k)`;
- scenario order from `pipeline.yaml`;
- integer aggregation;
- the percentile method `linear`;
- `round(x, 6)`;
- sorted-key canonical JSON.

**Byte identity is claimed only when the environment is identical.** Python, numpy and pandas must equal
`build_environment`. Rounding alone is not enough: a different numpy could change the random stream or the
percentile arithmetic. The Stage 4.4 package check allows numpy minor drift, so it does not ensure this either.

**Independent verification** (`python -m src.predict.reliability verify`):
- **Always:**
  - the self-hash and every §10 check;
  - the source CSV's SHA-256 equals `source.sha256`;
  - steps 2–4 re-run;
  - `n`, `correct` and `scenarios_with_data` of every band are recomputed with a **separate minimal pandas
    implementation** (groupby; no shared code with the builder) and must be equal. `accuracy` and `small_sample`
    then follow from them.
  - `valid_replicates` and `ci95` cannot be recomputed without a bootstrap. They are covered by the byte-identical
    rebuild below and by a test that runs its own minimal bootstrap loop (§11.1).
- **If** the running python, numpy and pandas equal `build_environment`: the full rebuild must be byte-identical to
  the committed file.
- **Otherwise,** `verify` reports `environment differs from build_environment: interval byte-identity not
  verifiable` and exits non-zero unless `--allow-env-drift` is passed. Even with that flag, the counts and point
  estimates must still match exactly.

---

## 9. Predictor and backend integration

### 9.1 Loading (approved Q1)
- **Signature.** `Predictor.__init__(self, model, manifest, name, reliability=None)`.
  - `reliability` is a parsed `reliability.json` document, or `None`.
  - When it is given, `__init__` runs the full §10 validation against `manifest` and `name`, so a direct
    construction is checked exactly like a load (the Stage 4.4 invariant).
- **Loading.** `Predictor.load(model_id, fold, models_dir)` reads `models_dir/<model_id>/reliability.json`.
  - **Missing:** passes `None`.
  - **Present:** reads at most 1 MiB, parses strictly and passes the document.
  - **Unreadable** (permissions, a directory, oversize, invalid UTF-8 or JSON): `ArtifactError`, i.e. invalid,
    which blocks loading.
- **Stored on the predictor:** the validated document, `self.reliability` (or `None`), and its own table,
  `tables[name]`. The name is `final` or `fold:<sc>`, matching the existing `Predictor.name`.

### 9.2 Prediction output (`ok` results)
For each target t, with `v = round(confidence[t]["top_vote_share"], 6)` banded by §2 (numbers illustrative, not
measured):

```jsonc
"heldout_reliability": {
  "available": true,
  "table": "fold:russellmitchell",                   // = Predictor.name
  "kind": "procedure_heldout_other_scenarios",       // final model: "procedure_all_scenarios"
  "held_out_for_this_model": false,
  "excluded_scenario": "russellmitchell",            // final model: null
  "basis": "186 pre-registered Phase 3C checkpoints; 7 scenarios other than russellmitchell, each predicted by a model that had not seen it",
  "reliability_sha256": "…",
  "next_action": { "available": true, "band": "high", "lower": 0.8, "upper": 1.0, "upper_inclusive": true,
                   "n": 60, "correct": 51, "accuracy": 0.85, "ci95": [0.78, 0.91], "valid_replicates": 2000,
                   "scenarios_with_data": 7, "small_sample": false, "ci_note": null },
  "next_stage":  { … },
  "note": "Descriptive only: how often predictions in this vote-share band were correct on held-out AIT-ADS scenarios (186 pre-registered Phase 3C checkpoints). Not a calibrated probability and not the probability that this prediction is correct."
}
```

For the final model:
- `basis` is *"186 pre-registered Phase 3C checkpoints of all 8 scenarios, each predicted by a model that had not
  seen it; procedure-level description, not the final model's own reliability (it has none)"*. It must not contain
  "held-out reliability" (§6, §11.1);
- `note` adds the fixed §6 sentence.

### 9.3 Missing versus invalid, and per-band availability

| Situation | Model set loads? | `heldout_reliability` (ok results) | Warning |
|---|---|---|---|
| No `reliability.json` | yes | `{"available": false, "reason": "no_reliability_artifact"}` | `heldout_reliability_unavailable` (only on `ok` results) |
| File present but invalid or unreadable (§10) | **no**: `ArtifactError`, so the backend reports `ready: false` and answers 503 | — | — |
| Artifact valid, band has n = 0 for that target | yes | top level `available: true`; that target's entry is `{"available": false, "band": "<name>", "lower", "upper", "upper_inclusive", "n": 0, "reason": "no_heldout_checkpoints_in_band"}` | none |
| Abstained result | yes | `confidence` stays `null`, unchanged | none added |

After Stage 4.7, `heldout_reliability` is never `null` on an `ok` result.

**Warning placement.** `heldout_reliability_unavailable` is appended to `warnings` at the point where `predict()`
fills `heldout_reliability` today: after all warnings from `_warnings(evidence)` and before a possible
`stage_action_disagreement`. Its message states that the prediction is unaffected. With a valid artifact,
`warnings` is identical to the pre-Stage-4.7 list.

**No shared mutable state.** `describe()` returns fresh objects (deep copies of the band entries), and the predictor
keeps its own deep copy of the validated document. A caller that mutates a result cannot change later results or
the `/model` view.

**One file, nine predictors.** All 9 predictors of a model set read the same `reliability.json`. Each validates the
whole document, including all 9 tables, and uses only `tables[name]`.

### 9.4 What must not change
- Byte-for-byte unchanged: predicted classes, `distribution`, `top_vote_share`, `margin_to_second`,
  `confidence.note`, `evidence`, existing `warnings`, `consistency`, `status`, `model`, `tau_*` and `precondition`.
- Only the value of `confidence.heldout_reliability` changes, plus the new warning when the artifact is missing.
- The band lookup reads `top_vote_share` and never writes it.

### 9.5 Backend
- **Startup.** `ModelSet.load` is unchanged. Because `Predictor.load` now validates the artifact, an invalid one
  makes the model set fail closed through the existing path (`ready: false`, 503 `not_ready`). A missing one does
  not.
- **`/api/v1/model`** gains a read-only `reliability` key, taken from the final predictor's stored document:
  - when the artifact is present: `{"available": true, "reliability_sha256", "method", "source",
    "build_environment", "model_files_sha256", "tables", "note"}`, copied from the validated document. `tables` is
    the full 9-table object.
  - when it is missing: `{"available": false, "reason": "no_reliability_artifact"}`.

  The backend never recomputes anything.
- **Predictions** pass through unchanged inside `result`, as they do now. The prediction audit's `result_sha256`
  covers the new field automatically.
- **No new backend warning code.** The new predictor warning appears in `result.warnings`.

---

## 10. Fail-closed validation (shared by build, `verify`, `Predictor.__init__`)

Input: a document parsed strictly (duplicate keys and NaN/Infinity rejected; ≤ 1 MiB before parsing). Any failure
raises `ArtifactError`.

1. **Schema.** Exactly the keys and types of §7, `reliability_version == 1`, and bools are not accepted as ints.
   `note` must contain, case-insensitively, "not a calibrated probability" and "not the probability that this
   prediction is correct". `build_environment` values must be non-empty strings.
2. **Self-hash.** `reliability_sha256` equals the recomputed SHA-256 of the canonical JSON without that key.
3. **Binding.** `model_id`, `training_commit` and all 9 `model_files_sha256` values equal the given manifest, and the
   predictor's `name` is a key of `tables`. The trust chain is artifact → manifest → binaries: `art.load_model`
   (run before validation) has already checked each binary's SHA-256 against the manifest.
4. **Method.** `method` equals the code constants exactly. Any other bands, seed, replicate count, thresholds,
   rounding or flags are rejected.
5. **Tables.**
   - Exactly `final` plus `fold:<sc>` for the configured scenarios (`configs/pipeline.yaml`), which are the
     manifest's fold keys.
   - `final`: all 8 scenarios in pipeline order, `kind: procedure_all_scenarios`, `excluded_scenario: null`.
   - `fold:X`: the pipeline order without X (7 entries), `excluded_scenario: X`,
     `kind: procedure_heldout_other_scenarios`.
   - `held_out_for_this_model` is `false` everywhere.
6. **Bands.**
   - 0 ≤ `correct` ≤ `n`;
   - `accuracy` equals `round(correct/n, 6)`, and is `null` iff n = 0;
   - `ci95` is null or a pair with 0 ≤ a ≤ b ≤ 1;
   - `ci95` is null if `valid_replicates < 1900`;
   - `small_sample` equals `n < 30 or scenarios_with_data < 4`;
   - `ci_note` is consistent with the §4.1 cases;
   - per table and target, the 3 bands' `n` sum to the table's checkpoint count, from `source.rows_per_scenario`.
7. **Source fields.** `rows_used == 186`, `eval_kind == "checkpoint"`, `checkpoint_fractions == [0.25, 0.5, 0.75]`,
   both `verified_*` flags `true`, and `rows_per_scenario` sums to 186 over the 8 scenarios.

**Checked by `verify` and tests only, never at load:** the source CSV's SHA-256. Prediction code must not depend on
`results/`.

---

## 11. Testing, acceptance criteria and preservation

### 11.1 Tests: new `tests/test_reliability.py`; existing files adjusted only where noted

| Area | Tests |
|---|---|
| Bands | Edges: 0.5999999999999999 → `mid`; 0.6, 0.798, 0.8 and 1.0 each go to the right band. Each target is banded by its own vote share. |
| Data selection | Adding `bins` rows to a fixture changes nothing. Missing, duplicate or extra checkpoint rows, or wrong per-scenario counts, refuse to build. |
| Truth and prediction verification | A fixture with one changed truth label refuses to build (§8 step 3). A fixture with one changed vote share or predicted class refuses to build (§8 step 4). |
| Bootstrap | Equals an independent minimal loop exactly (same seed, draw method and order). One shared draw per replicate. A table's intervals are the same whether it is built alone or in the full build. Cluster effect: a fixture where one scenario is all-correct and another all-wrong gives a much wider interval than one with mixed rows spread evenly. Empty-band replicates are excluded, and the 1,900 rule applies. AST check: the module uses no binomial or proportion interval (`binom`, `beta.ppf`, `wilson`, `proportion_confint`, `norm.ppf`). |
| Small samples and empty bands | Every §4.1 case, including `n = 29` / `scenarios_with_data = 3` (flagged) and `n = 30` / `scenarios_with_data = 4` (not flagged). |
| Fold exclusion | Each `fold:X` structurally excludes X. Changing X's rows in a fixture leaves `fold:X` byte-identical and changes the others. A crafted artifact that includes X, or has wrong band sums, is rejected. |
| Final model | `kind`, `held_out_for_this_model: false`, `excluded_scenario: null` and the note. No string **value** in the final-model output contains "held-out reliability" or "heldout reliability". The field *name* is exempt (§1). |
| Artifact | Self-hash definition. Canonical-JSON round trip: indented file gives the same hash. Two builds are byte-identical. `build_environment` is recorded. Every §10 rule has a failing fixture: tampered number, wrong hash, other model id, commit or model hash, other bands, seed or R, a fold including its scenario, wrong sums, NaN, a duplicate key, oversize, a bool where an int belongs, an unknown key. Each gives `ArtifactError`. |
| `verify` | Passes on the committed artifact. A changed CSV byte fails. Environment drift is reported, and fails without `--allow-env-drift`. |
| Predictor | `load` with a valid, missing, invalid or unreadable artifact; direct construction with and without `reliability` behaves the same as loading. `fold:X` uses table `fold:X` and `final` uses `final`. The band matches the rounded vote share. Abstentions are unchanged. The missing-artifact object and warning. An n = 0 band entry. |
| Unchanged outputs | Two predictors over the same model: one loaded **with** the artifact, one constructed **without** it. For the 186 checkpoints (default suite) and the bin samples the existing parity tests cover (4 per scenario), their `to_dict()` outputs must be byte-identical after removing `confidence.heldout_reliability` and the `heldout_reliability_unavailable` warning, so the artifact provably changes nothing else. The existing parity tests, unmodified, still require Phase 3C labels and vote shares within 1e-12. That ties both predictors to the pre-4.7 results. |
| Backend | A valid artifact: the API `result` carries the field, and `/model.reliability.tables` equals the artifact's tables. A missing artifact: `ready` stays true, `/model` says `available: false`, results carry the warning. An invalid artifact: `/status` reports `ready: false`, and `/model` and predictions answer 503. |
| Docs sync | `docs/api.md` documents `heldout_reliability_unavailable` (the existing test requires every predictor code) and the `/model` `reliability` key. |
| Real data | `verify` passes, and the independent recomputation equals the artifact. |

**Existing tests that change** (each one intentional):
- `tests/test_phase4_predictor.py:214` asserts `heldout_reliability is None`. It now asserts the documented object.
- `tests/test_backend_api.py`'s `/model` test gains assertions on the `reliability` key. The current test checks
  individual keys, not the exact key set, so it does not break by itself.
- `tests/test_phase4_artifacts.py::test_binaries_ignored_and_metadata_trackable` must list `reliability.json` as
  tracked, next to `manifest.json` and `MODEL_CARD.md`. Otherwise it fails as soon as the file exists, because it
  expects every other file under `models/` to be git-ignored.
- **Risk to check during implementation.** Tests that construct `Predictor(model, manifest, name)` directly pass no
  `reliability`, so their `ok` results gain `available: false` and the new warning. A test that asserts an exact
  `warnings` list, or a full `to_dict()` equality between a loaded and a directly constructed predictor, would
  change. None was found by search (`grep "Predictor("` in `tests/`: about 25 direct constructions, all asserting
  errors, `status` or single fields), but the full suite is the arbiter.

### 11.2 Acceptance criteria
1. The build passes step 3 (truth against labels) and step 4 (predictions against fold models). Two builds are
   byte-identical, and `verify` passes in the recorded environment.
2. The independent recomputation of every count and point estimate, and of one table's intervals, matches the
   artifact.
3. Every fold table excludes its own scenario, both structurally and numerically.
4. The final model is described as procedure-level, all-scenario and not held-out everywhere: artifact, predictor
   output, `/model`, API docs and model card.
5. Apart from `confidence.heldout_reliability` (and the warning when the artifact is missing), predictions are
   byte-identical, and the 186 checkpoints still reproduce Phase 3C (default suite, `RAW_ADAPTER_FULL=1` and
   `BACKEND_FULL=1`).
6. Every invalid-artifact case fails closed. The missing-artifact case is explicitly unavailable, with the warning.
7. The full suite passes, the docs-sync tests pass, and the preservation checks are clean.
8. `/api/v1/model` returns `reliability` with `available`, `reliability_sha256`, `method`, `source`,
   `build_environment`, `model_files_sha256`, `tables` and `note`, equal to the artifact. Without the artifact it
   returns `{"available": false, "reason": "no_reliability_artifact"}`. With an invalid artifact the backend
   answers 503.
9. Rollback works: with `reliability.json` removed, the model set still loads and predictions are unchanged
   (§17).

### 11.3 Preservation
**Unchanged:**
- model binaries, `manifest.json`, raw data and `configs/raw_data_manifest.json`;
- every hash-pinned config (`pipeline.yaml`, `phase3c.yaml`, `models.yaml`, `final_model.yaml`,
  `stage_mapping.yaml`) and `configs/backend.yaml`;
- `results/` (read only);
- the Stage 4.5 adapter;
- every `INFERENCE_SOURCES` file, so the manifest's source hashes still match;
- the backend's prediction and ingestion code.

**Changed:**
- `src/predict/predictor.py` (approved Q1; not in `INFERENCE_SOURCES`);
- `src/backend/models.py` (`metadata()` gains `reliability`);
- new: `src/predict/reliability.py` and `models/rf_recency_v1/reliability.json`;
- docs: `docs/api.md`, `models/rf_recency_v1/MODEL_CARD.md` ("Output confidence") and the README status.

`reports/stage4_6_backend_design.md` remains a historical record. Its line *"stays `null` until Stage 4.7"* is
superseded by this document. Nothing is retrained.

---

## 12. Limitations (repeated in the model card and API docs)

1. **Small samples.** 186 checkpoints from 8 scenarios (7 per fold table). Per band, `n` ranges from about 20 to
   130. Some bands will be `small_sample`.
2. **Bootstrap uncertainty is itself uncertain.** With 7–8 clusters, percentile intervals can under-cover. They
   cannot extend beyond the per-scenario range, and dropping empty replicates conditions them. Read them as a
   description of variation between scenarios, not as guaranteed 95 % coverage.
3. **Not calibrated probabilities.** Accuracy is not monotone in vote share (0.4–0.8 for next_action). A band is
   historical accuracy of a group of predictions. It is not this prediction's chance of being right.
4. **One testbed.** Every scenario comes from one simulated environment. The bands say nothing about other networks.
5. **Conditioned on the precondition.** The checkpoints lie inside annotated case-A attack steps. On benign periods,
   or before an attack step, the bands do not apply.
6. **Procedure, not model.** Fold tables describe models trained the same way on other scenarios. The final model
   has no held-out measurement at all, whatever its field is called (§1, §6).
7. **Edges chosen after inspection** (§2): coarse, fixed and not pre-registered. The inspected table pooled all 8
   scenarios, so every fold table's edges were also chosen with sight of that fold's own scenario. This is a mild
   selection effect on the *grouping*. It is not leakage into a model or a prediction: no model, vote share or
   label changes. It is disclosed, not corrected, because re-choosing edges per fold would itself be tuning.
8. **Reproducibility is environment-bound.** Byte identity holds only in the recorded python, numpy and pandas
   versions. Counts and point estimates are exact everywhere.
9. **Lookup code is not hash-pinned.** `reliability.py` and `predictor.py` are outside the frozen
   `INFERENCE_SOURCES`. The safeguards are the tests and the artifact's binding to the model hashes.
10. **Older audit records.** `result_sha256` values recorded before Stage 4.7 will not match replays made after it.
    Replays must use the code version of the record. Every result carries `reliability_sha256`.

---

## 13. Implementation sequence (after approval)

0. **Reconcile the uncommitted partial implementation** (header note, §18): apply B1 to its `build()`, keep the rest.
   Alternatively revert it (`git checkout -- src/predict/predictor.py src/backend/models.py docs/api.md
   tests/test_phase4_predictor.py tests/test_phase4_artifacts.py` and delete `src/predict/reliability.py` and
   `models/rf_recency_v1/reliability.json`) and start from step 1.
1. Write the tests first (§11.1), using fixtures.
2. `src/predict/reliability.py`:
   - constants;
   - banding;
   - integer precomputation and the bootstrap;
   - table building;
   - the validator;
   - lookup;
   - `build` / `verify`.
3. Build `models/rf_recency_v1/reliability.json` (steps 1–7), then run `verify`.
4. `predictor.py`: the `reliability` parameter, loading, lookup and the unavailable warning. Adjust the three
   existing tests (§11.1).
5. `src/backend/models.py`: `/model` `reliability`. Then `docs/api.md`, the model card and the README.
6. Full suite, `RAW_ADAPTER_FULL=1` and `BACKEND_FULL=1`, `raw_manifest verify` and the preservation diff. Then stop
   for review.

## 14. Decision record

| # | Decision | Status |
|---|---|---|
| Q1 | Fill `confidence.heldout_reliability` inside `predictor.py` | Approved |
| Q2 | Only the 186 Phase 3C checkpoints; never the 2,841 bins | Approved |
| Q3 | Bands low < 0.6 ≤ mid < 0.8 ≤ high, per target, edges disclosed as chosen after inspection | Approved |
| Q4 | Scenario-cluster bootstrap, R = 2000, seed 20261129, 95 % percentile, fixed order, no binomial intervals | Approved |
| Q5 | Fold tables exclude their scenario; final model all 8, procedure-level, never held-out | Approved |
| Q6 | This document | Approved |
| R1 | `small_sample` iff n < 30 or fewer than 4 contributing scenarios | Approved |
| R2 | Present-but-invalid artifact blocks loading; missing gives `available: false` and warning `heldout_reliability_unavailable` | Approved |
| R3 | `/api/v1/model` exposes the tables read-only | Approved |
| R4 | Stored floats rounded to 6 decimals | Approved |
| R5 | Fold tables describe the procedure on other scenarios, not fold-model held-out performance | Approved |

## 15. Audit corrections (2026-12-08)

| # | Section | Correction |
|---|---|---|
| A1 | §2, §9.2 | **Band edges on float noise.** Fresh vote shares are float means and need not sit on the CSV's 3-decimal grid (e.g. 0.5999999999999999). Banding now uses `round(v, 6)` at build and lookup. The earlier claim that all vote shares are multiples of 0.002 was narrowed to the verified 186 checkpoints. |
| A2 | §3, §8 step 3, §7.2 | **Truth verification was missing.** The build checked predictions against fold models but not the truth columns that define "correct". It now rebuilds the checkpoint table from `labels.csv` (hash-verified) and requires identical ids, steps and targets. `verified_against_labels` was added. |
| A3 | §8 step 2 | Processed-alert parquet and `labels.csv` are now hash-checked against the model manifest (and the raw-data manifest) before the recomputation. |
| A4 | §4 | **Bootstrap made exact:**<br>• a fresh `default_rng(seed)` per table, so intervals do not depend on build order;<br>• the draw method is `integers(0, k, k)`, over scenarios in pipeline order;<br>• one draw is shared across targets and bands;<br>• integer aggregation;<br>• `numpy.percentile(method="linear")`.<br>The earlier "one stream per table in a fixed build order" wording was ambiguous. Known biases (few clusters, conditioning on non-empty replicates) are now stated. |
| A5 | §4.1, §7.4, §9.3 | **Empty band.** The artifact stores `accuracy`/`ci95: null` and a `ci_note`, and has **no** `available` key. Availability is decided only by the predictor (per-target `available: false`). The earlier text implied the artifact stored it. `small_sample` now uses the approved two-part rule (n < 30 **or** fewer than 4 scenarios); previously the scenario threshold was missing from `method`. |
| A6 | §5, §7.4 | Fold `kind` renamed from `heldout_excluding_own_scenario` to `procedure_heldout_other_scenarios`, so a fold table cannot be read as fold model X's own held-out performance (R5). |
| A7 | §7 | **Exact schema.** Every key now has a type. Added: `build_environment`, `method.band_value`, `bands_chosen_after_inspection`, `resampling`, `small_sample_min_scenarios`, `rounding_decimals`, `source.verified_against_labels`. Unknown keys are forbidden. |
| A8 | §8 | **Reproducibility.** Six-decimal rounding alone does not guarantee identical bytes. `check_packages` allows numpy minor drift. Byte identity is now claimed only in the recorded python, numpy and pandas versions, and `verify` reports and fails on environment drift unless `--allow-env-drift` is given. Counts and point estimates must always match. |
| A9 | §9.1 | **Direct construction.** `Predictor(model, manifest, name)` has no models directory, so the artifact is passed in as `reliability=` and validated in `__init__`, keeping the Stage 4.4 rule that direct construction is checked like loading. An unreadable file counts as invalid. |
| A10 | §9.3, §9.5, §11 | **Missing artifact.** The warning applies only to `ok` results, not abstentions. `/model` reports `available: false`. Backend tests cover the valid, missing and invalid artifact cases. The `/model` test change is listed. |
| A11 | §1, §6, §11, §12 | **Field name.** The reserved field `heldout_reliability` is named "held-out" even for the final model. Its content (`kind`, `held_out_for_this_model: false`, `basis`, `note`) carries the distinction, and the test checks string values, not the key name. |
| A12 | §11.3 | `configs/backend.yaml` and the backend prediction code are listed as unchanged, `src/backend/models.py` as changed, and `reports/stage4_6_backend_design.md`'s "stays null" line as superseded. |
| B1 | §8 step 1 | **The build could lock itself out.** It loaded models with `Predictor.load`, which validates an existing `reliability.json`, so a corrupt artifact would block the `build --replace` meant to repair it. The build now uses `art.load_model` plus `Predictor(...)` without a reliability document. |
| B2 | §8 steps 3–4 | The truth check (which also supplies τ) now runs **before** the prediction check. The prediction check uses `Predictor.predict` on the processed alerts, the path the existing 186-checkpoint test proves, instead of the heavier `build_context`. |
| B3 | §8 step 7, §1.1 | The atomic writer must `chmod 0644`, because `mkstemp` creates `0600`. The pre-existing `configs/raw_data_manifest.json` is `0600` for this reason: recorded, not in scope. |
| B4 | §7.2, §10 | `rows_per_scenario` is compared as a **set**: the file is written with sorted keys, so key order is meaningless. |
| B5 | §8 verify | The independent pandas recomputation covers `n`, `correct` and `scenarios_with_data` (and so `accuracy` and `small_sample`), not `valid_replicates`. That one is covered by the byte-identical rebuild and an independent bootstrap test. |
| B6 | §9.3 | Warning placement, deep-copy semantics and the one-file / nine-predictor rule are specified. |
| B7 | §11.1, §1.1 | A third existing test changes (`test_binaries_ignored_and_metadata_trackable`). The risk from direct-construction tests is recorded. |
| B8 | §4, §7.1 | Explicit: duplicate draws contribute whole scenarios; what the interval means; the required phrases in `note`. |
| B9 | §12 | The selection effect of the edges on fold tables is disclosed. |
| B10 | §1.2, §16–§18 | Added the integration-point table, non-goals, rollback, and implementation risks with the divergences of the partial code. |
| B11 | §9.2 | **Second-pass fix.** The final model's `basis` example contained "held-out reliability", contradicting §6 and §11.1, and the example `note` said "other held-out scenarios", wrong for the final model. Both were reworded to match the required phrases. |
| B12 | §9.5, §10 | `/model` key list made consistent with §11.2. `note` phrases and `build_environment` are validated. The binding chain (artifact → manifest → binaries) is stated. The table set is defined by `pipeline.yaml`. |

---

## 16. Explicit non-goals

- No change to any prediction, vote share, class, distribution, evidence, existing warning, abstention or
  consistency rule.
- No recalibration of any kind: no Platt or isotonic scaling, temperature, or "probability" wording.
- No use of the 2,841 bin rows, and no binomial, Wilson, Clopper-Pearson or normal-approximation interval.
- No per-prediction correctness probability, and no claim that the final model has held-out reliability.
- No retraining, new models (LSTM, GRU or others), data changes, or changes to the raw-data manifest, Stage 4.5
  parsing, Phase 3C results or existing model artifacts.
- No reliability for scenarios or environments outside AIT-ADS. No per-step or per-class bands (only the 3 vote-share
  bands × 2 targets).
- No backend endpoint beyond the read-only `reliability` key on `/api/v1/model`, and no frontend.

## 17. Rollback

- **Disable without code changes:** delete `models/rf_recency_v1/reliability.json`.
  - The model set still loads, because a missing artifact is non-blocking.
  - `ok` results show `available: false` plus `heldout_reliability_unavailable`.
  - `/model` shows `available: false`.
  - Predictions are unaffected.
- **Full revert:** `git revert` the Stage 4.7 commit(s). The predictor then returns `heldout_reliability: null`
  again, and every Stage 4.4–4.6 test passes unchanged, because they were not modified except for the three tests
  listed in §11.1, which the revert restores.
- **API clients:** the type of `confidence.heldout_reliability` changes from `null` to an object, and back on
  revert. Clients must accept `null`, `{"available": false, …}` and the full object.
- **Audit continuity:** `result_sha256` values differ across the change (§12.10). Replays must use the code version
  of the record.

## 18. Implementation risks, and how the partial code differs

**Risks:**
1. **Environment drift.** Byte identity is tied to python 3.12.16, numpy 2.5.5 and pandas 3.1.1. A dependency
   upgrade makes `verify` fail unless `--allow-env-drift` is passed. Rebuild then with `--replace` and review the
   diff.
2. **Source file edits.** `results/phase3c/fixed_B_recency/predictions.csv` is git-tracked but not pinned by the
   model manifest. Any edit changes `source.sha256` and fails `verify`, but does not fail loading (§10).
3. **Coupling to private helpers.** The validator uses `art._unique_keys` and `art.ArtifactError`. Renaming them
   breaks loading. This is covered by the tests.
4. **Build-time label access.** The build reads `labels.csv`. It must stay out of every import path of the predictor
   and the backend (the Stage 4.6.5 AST tests cover `src/backend`). `reliability.py` must import build-only modules
   inside `build()`.

**Where the uncommitted partial implementation differs from this revision** (to reconcile before continuing):

| Item | Partial code | This design |
|---|---|---|
| Build model loading | `Predictor.load` (B1 lock-out) | `art.load_model` + `Predictor(...)` without reliability |
| Step order | Truth checked before predictions (as now specified), with the prediction check via `Predictor.predict` | Same; no change needed |
| File mode | `os.chmod(tmp, 0o644)` added | Same |
| `rows_per_scenario` check | Set comparison | Same |
| `note` validation | Only checks that `note` is non-empty | Must also check the two required phrases (§10.1) |
| Tests | `tests/test_reliability.py` not written; the model card and README not updated; full suite and opt-in runs not run | §11 complete |
| Artifact | `reliability.json` generated before this revision (`d416b79a…`) | Rebuild after reconciling: the content should be unchanged, because B1 does not affect the computed numbers, but confirm with `verify` |

