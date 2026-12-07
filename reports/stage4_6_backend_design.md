# Stage 4.6 — Backend Architecture and API Design (revision 2)

Status: **approved and implemented** (Phases 4.6.1–4.6.6: commits `081a809`, `b4a4b40`, `7f384f3`, `254e63f`,
`d836696` and the Phase 4.6.6 hardening/docs commit). API reference: `docs/api.md`.
Base: `771d03d` (Stage 4.5, committed separately as required by D0) on top of `75a6173` (Stage 4.4).

Every "exists now" statement was checked against the repository on 2026-12-02. Every number was measured on this
machine with the `cyberstage` environment, unless it is marked as a proposal.

**Revision 2 incorporates the review of revision 1:**

| Review item | Where |
|---|---|
| D0: Stage 4.5 committed separately | Done: commit `771d03d` (4 files; Stage 4.6 files not included) |
| D3: trusted SHA-256 manifest, verified before ingestion, hashes recorded per session | §5 |
| D6: ground-truth overlay strictly separated, reference-only | §8 |
| D7: localhost-only v1, restrictive CORS and origin handling | §11 |
| D10: session expiration, backend restarts, failed jobs, reload workflow | §4 |

---

## 1. Repository findings that drive the design

| Area | Verified fact | Consequence |
|---|---|---|
| Prediction engine | `Predictor.load(model_id="rf_recency_v1", fold=None)`; `Predictor.predict(alerts, tau=None) -> PredictionResult` (`to_dict()`); `InputError(ValueError)`. The constructor re-runs every artifact, provenance and source-hash check. | The backend calls only these and returns the result unchanged. |
| Result shape | `model`, `tau_utc`, `tau_epoch`, `precondition`, `status` (`ok`/`abstained`), `prediction`, `distribution`, `confidence`, `evidence`, `warnings`, `consistency`. | Wrapped, never edited (§6.3). |
| Predictor warning codes | `no_evidence`, `stage_action_disagreement`, `future_alerts_ignored`, `history_shorter_than_recency_horizon`, `secs_since_last_alert_capped`, `unknown_alert_types`, `unmapped_hosts`, `detector_not_observed:<source>` | Passed through verbatim. |
| Raw adapter | `raw_adapter.RawSource(wazuh, aminer)` accepts **paths or zero-argument openers**; `load_roles`, `read_raw_alerts(source, roles, tau=None, on_error=…)`, `AdapterReport.to_dict()` contains no IPs. | Read-once ingestion. The backend's openers hash the bytes the adapter actually reads (§5.3) without changing Stage 4.5. |
| Read-once equivalence | 186/186 checkpoints identical for per-τ causal reading and for read-once followed by `predict(tau)` (Stage 4.5 opt-in run). | Replay uses the session frame. A regression test keeps this checked. |
| Models | `models/rf_recency_v1/manifest.json` (status `verified`, training commit `1bb9de0…`), `model.joblib` 11 MB, `folds/*.joblib` ×8 (79 MB in total). Final model loads in 0.13 s, all 8 folds in 0.8 s; RSS about 340 MB with all 9 loaded. | Eager, read-only load at startup. |
| Costs | Ingestion (`read_raw_alerts`, tau=None): russellmitchell 1.4 s; wilson 20.4 s (569,208 alerts, 34 MB frame, peak RSS 637 MB). Predict: 72 ms (russellmitchell), 245 ms (wilson) per τ. SHA-256 of the largest raw file (674 MB): 0.28 s. | Ingestion and timelines run as background jobs. Full hashing before every ingestion is affordable. |
| Parallelism | RF `n_jobs: -1` (`configs/models.yaml`) | One worker slot for model and adapter work. |
| Raw-data provenance | Zenodo record 10.5281/zenodo.8263181 (version 1, `is_last: true`) publishes `ait_ads.zip` (96,202,946 B, md5 `43db6b1f0996e0024befd617706c50e9`) and `labels.csv` (3,703 B, md5 `60ff33796c77fd2136c4d1a4bc841bd9`). Local checks, 2026-12-02:<br>• local zip md5 = published;<br>• local `labels.csv` md5 = published;<br>• `labels.csv` SHA-256 `633e09b4…` = the model manifest's `data` entry;<br>• all 16 zip members are byte-identical to the extracted `data/raw/ait_ads/*.json` (SHA-256 of each member stream = SHA-256 of each file);<br>• all 8 `server_configs/*.yaml` match their git blob SHA-1 in `configs/server_configs_manifest.csv` (official repository commit `ce927dd…`). | A **trusted** SHA-256 manifest can be built with an unbroken chain back to the published dataset (§5.1). No SHA-256 of the raw alert files exists in the repository yet. |
| Ground truth | `labels.csv`; `src/data/labels.load_labels`; `src/evaluation/checkpoints.checkpoint_table` | Used only by the isolated overlay (§8). |
| Web stack (D1) | Installed in `cyberstage`, not in `requirements.txt`: starlette 1.10.0, uvicorn 0.54.0, httpx 0.28.1, anyio 4.16.0. fastapi and pydantic are absent. | Starlette and uvicorn with exact pins, no installation. |
| Pinned configs | `pipeline.yaml` and `phase3c.yaml` are hash-pinned by the model manifest | New settings go in a new `configs/backend.yaml`. The pinned files are never edited. |

---

## 2. Scope

**In scope:** a localhost HTTP JSON API that:
- replays the 8 AIT-ADS scenarios from integrity-verified raw files;
- turns them into predictor input with the Stage 4.5 adapter;
- predicts at analyst-chosen cut times with the frozen Stage 4.4 engine;
- returns evidence, vote shares, warnings and abstentions unchanged;
- offers a separate, reference-only ground-truth overlay;
- audits every call.

**Out of scope:**
- the predictor, adapter, parser, models, manifests and pinned configs (unchanged);
- new ML models and retraining;
- frontend;
- uploads and client file paths (D4);
- client-supplied alert lists (D5);
- remote access and authentication (D7);
- persistence of sessions (D10).

---

## 3. Architecture

```
                 ┌────────────────────────────────── src/backend/ ─────────────────────────────────────┐
 dashboard ────► │ app.py        routes; middleware: TrustedHost -> Origin guard -> CORS -> body limit │
 (localhost,     │               -> JSON-only; error mapping; request ids; security headers            │
  allowed        │ schemas.py    strict request validation                                             │
  origin only)   │                                                                                     │
                 │ ── PREDICTION SIDE (never imports overlay, never reads labels.csv) ──────────────── │
                 │ service.py    create/reload session, predict, timeline, activity                    │
                 │ sessions.py   sessions, jobs, instance id, TTL, tombstones, worker slot              │
                 │ integrity.py  verifies raw files + server config against the SHA-256 manifest;      │
                 │               hashing openers for the adapter                                       │
                 │ registry.py   allow-listed scenario -> manifest entries -> paths                     │
                 │ models.py     9 verified Predictors, held-out selection                              │
                 │                                                                                     │
                 │ ── REFERENCE SIDE (never imports service/sessions/models, never called by them) ─── │
                 │ overlay.py    labels.csv (integrity-checked) -> steps + checkpoint taus, read-only  │
                 │                                                                                     │
                 │ audit.py      JSONL audit log        settings.py   configs/backend.yaml              │
                 └──────┬──────────────────────┬──────────────────────┬────────────────┬─────────────┘
                        │                      │                      │                │
        src/predict/raw_adapter.py   src/predict/predictor.py   src/data/raw_manifest.py   src/data/labels.py
        (Stage 4.5, unchanged)       (Stage 4.4, unchanged)     (NEW: build + verify)      src/evaluation/
                        │                      │                      │                   checkpoints.py
        data/raw/ait_ads/*.json      models/rf_recency_v1/*   configs/raw_data_manifest.json   (overlay only)
        data/raw/server_configs/*                             (NEW, git-tracked)
```

**Separation rules** (enforced by tests, §12):
1. `overlay.py` is the only backend module that may reference `load_labels`, `checkpoint_table` or `labels.csv`.
2. `overlay.py` imports none of `service`, `sessions`, `models` or `registry`. None of those import `overlay`.
3. `app.py` routes overlay requests directly to `overlay.py` and prediction requests to `service.py`.

**Runtime:**
- **Process:** one uvicorn process with one worker, bound to loopback only.
- **Request handling:** async handlers.
- **Model and adapter work:** CPU-bound adapter and predictor calls run in a single-thread executor (the worker
  slot).
- **State:** all state is in memory, except the append-only audit log.

---

## 4. Investigation-session lifecycle (D10)

### 4.1 Identity and restart detection

- At startup the process draws `instance_id = secrets.token_urlsafe(6)` and records `started_utc`. Both are in
  `/status`, every response header (`X-Instance-ID`) and every audit line.
- `session_id = "<instance_id>.<token_urlsafe(16)>"`; `job_id` is formed the same way.
- An id whose prefix is not the current `instance_id` was issued before a restart. The server answers **410
  `session_lost_on_restart`** (or `job_lost_on_restart`) with the reload instructions (§4.4). It never answers a
  misleading 404.

### 4.2 States

```
POST /sessions ─► queued ─► loading ─► verifying ─(ok)─► ready ──(idle TTL)──► expired  (tombstone)
                    │          │          │                │
                    │          └──────────┴─(error)──► failed ──(TTL)──► expired  (tombstone)
                    └─(DELETE / shutdown)─► cancelled (tombstone)
                     ready/failed ──(DELETE)──► closed (tombstone)
```

| State | Meaning | Allowed |
|---|---|---|
| `queued` | Ingestion job waiting for the worker slot | GET, DELETE |
| `loading` | Integrity check (§5.2) then `read_raw_alerts` running | GET, DELETE (cancels at the next line) |
| `verifying` | Post-read checks: bytes read = verified hashes, line counts, recipe expectations (§5.3, §4.4) | GET, DELETE |
| `ready` | Immutable frame, report, verified hashes, model | GET, predictions, timelines, activity, DELETE |
| `failed` | Ingestion did not produce a trustworthy frame; `error` = `{code, message, retryable}` | GET, DELETE |
| `expired` / `closed` / `cancelled` | Tombstone only: frame freed | GET → 410 with the state and the recipe |

### 4.3 Expiration

- **Idle TTL.** `session_idle_ttl_s` (default 3600). Every request naming the session refreshes `last_used_utc`. A
  session with a queued or running job never expires while that job lives.
- **When it is applied.** A sweeper runs every 60 s, and each lookup also checks expiry lazily. Expiry frees the frame
  and keeps a **tombstone** `{session_id, state, ended_utc, reason, recipe}` for `tombstone_ttl_s` (default
  86400). At most `max_tombstones` (default 1000) are kept, oldest dropped first.
- **Response.** A request for an expired session returns **410 `session_expired`** with the recipe. An id that was
  never issued returns 404 `session_not_found`.
- **Job results.** They expire after `job_result_ttl_s` (default 3600). After that the request returns 410
  `job_expired`.

### 4.4 Reload workflow (after expiry, restart or failure)

Every session exposes a **recipe** from the moment it is created:

```jsonc
"recipe": { "scenario": "russellmitchell", "model": "held_out", "on_error": "raise",
            "expect": { "model_id": "rf_recency_v1", "training_commit": "1bb9de0c…",
                        "raw_data_manifest_sha256": "…",          // hash of configs/raw_data_manifest.json
                        "files_sha256": { "russellmitchell_wazuh.json": "…", "russellmitchell_aminer.json": "…",
                                          "russellmitchell.yaml": "…" } } }
```

- `expect` is filled in when the session becomes ready. A failed session's recipe has no `expect`.
- **To reload**, the client sends `POST /sessions` with the recipe as the body. It may use the recipe from a
  tombstone, from a 410 body, or one it stored itself before a restart.
- **When `expect` is present**, the new session reaches `ready` only if all of these equal it:
  - its verified file hashes;
  - the manifest hash;
  - `model_id`;
  - `training_commit`.

  Otherwise it ends `failed` with `reload_mismatch` (not retryable). A reloaded session therefore replays exactly
  the same bytes with exactly the same model, so its predictions at the same τ are identical (tested, §12).
- **Restarts lose sessions by design.** No session state is persisted. The audit log keeps every recipe and every
  prediction's inputs, so an investigation can always be rebuilt.

### 4.5 Failed jobs

Errors have the form `{code, message, retryable}`. Messages are bounded at 500 characters and contain no IPs.

| Job | Failure | Session after | retryable |
|---|---|---|---|
| ingestion | `raw_file_missing`, `integrity_mismatch`, `manifest_invalid`, `server_config_mismatch`, `read_changed_during_ingestion`, `line_count_mismatch`, `adapter_input_error`, `reload_mismatch` | `failed` | no (fix data or recipe) |
| ingestion | `cancelled_by_shutdown`, `internal_error` | `failed` / `cancelled` | yes |
| timeline | `invalid_input` (a τ rejected by the predictor; `details.index`) | stays `ready` | no |
| timeline | `session_closed` (deleted or expired while queued or running), `cancelled_by_shutdown`, `internal_error` | unchanged | yes |

Rules:
- The worker slot is always released (`finally`).
- An exception in one job never affects another session.
- No partial timeline results are returned.
- Every transition is audited.
- Retrying means creating a new session or job with the same recipe or body. There is no in-place retry endpoint.

### 4.6 Startup and shutdown

- **Startup:**
  1. Load and validate the settings.
  2. Verify `configs/raw_data_manifest.json` (schema, self-hash, §5.1).
  3. Load and verify the 9 models.
  4. Write the audit `startup` event (instance_id, model status, manifest hash).

  If the manifest or the models fail verification, the server still starts. `/health` answers, `/status` reports
  `ready: false` with the reason, and every data or model endpoint answers 503.
- **Shutdown** (SIGINT/SIGTERM via uvicorn lifespan):
  1. Stop accepting jobs.
  2. Cancel queued and running jobs (`cancelled_by_shutdown`).
  3. Write the audit `shutdown` event with the counts.
  4. Flush the log.

---

## 5. Data-integrity strategy (D3)

### 5.1 Trusted manifest `configs/raw_data_manifest.json` (new, git-tracked)

**Built once** by `python -m src.data.raw_manifest build`, a new read-only script run in Phase 4.6.1 with your
approval. The output is committed. The build follows an unbroken trust chain and **refuses to write on any break**:

1. **Anchor.** The Zenodo record metadata is pinned in the script and in the manifest:
   - DOI `10.5281/zenodo.8263181`, version 1;
   - `ait_ads.zip` md5 `43db6b1f0996e0024befd617706c50e9`, size 96,202,946 B;
   - `labels.csv` md5 `60ff33796c77fd2136c4d1a4bc841bd9`, size 3,703 B;
   - the retrieval date 2026-12-02 and the API URL.
2. **Archive.** md5 and size of the local `ait_ads.zip` must equal the anchor. Its SHA-256 is recorded.
3. **Alert files.** For each of the 16 zip members, the decompressed member stream is hashed with SHA-256. The
   extracted file `data/raw/ait_ads/<member>` must have the same size and SHA-256. The member's zip CRC-32 is also
   checked. Recorded per file: `sha256`, `bytes`, `lines`, `zip_member`.
4. **Labels.** md5 and size of `labels.csv` must equal the anchor. Its SHA-256 must equal
   `models/rf_recency_v1/manifest.json` → `data["data/raw/ait_ads/labels.csv"]`, a second, independent anchor.
5. **Server configs.** Each `server_configs/<sc>.yaml` must match its git blob SHA-1 in
   `configs/server_configs_manifest.csv` (official repository commit `ce927dd…`). Its SHA-256 is recorded.
6. **Cross-check.**
   - `bytes` and `lines` must equal `results/audit_raw_summary.json`.
   - Only the 8 scenarios in `pipeline.yaml` `scenarios` are listed.
7. **Self-hash.** The manifest is serialised with the **canonical JSON** defined in §11.1.
   - `manifest_sha256` = SHA-256 of the canonical bytes of the manifest object **with the top-level `manifest_sha256`
     key removed**.
   - The manifest contains only strings, integers, booleans, lists and objects, and no floats, so its canonical form
     does not depend on float formatting.
   - Verification recomputes the hash the same way, after strict parsing with duplicate keys rejected. The file
     itself may be indented for review; the hash is independent of whitespace and key order.
   - Sessions record `manifest_sha256`.

All 7 steps were dry-checked on 2026-12-02 (§1). Every link holds, so the manifest can be built as specified.

**Trust statement (for the report):**
- The chain is "published Zenodo checksum → archive → member bytes → SHA-256 of the extracted files", plus "official
  git blob → server config".
- Zenodo publishes MD5, not SHA-256. MD5 identifies the archive against accidental change and is the strongest
  published anchor available. Everything downstream is SHA-256.
- Changing a trusted hash requires a reviewed git commit to the manifest.

### 5.2 Verification before ingestion (every session)

For the requested scenario, in the ingestion job, **before the adapter runs**:
1. Load `configs/raw_data_manifest.json`.
   - It must parse strictly (duplicate keys rejected, size ≤ 1 MiB), and its schema and self-hash must be valid.
   - On failure: `manifest_invalid`, and the server refuses every ingestion until restart.
2. The scenario must be in the manifest and in `pipeline.yaml` `scenarios`.
3. For `<sc>_wazuh.json`, `<sc>_aminer.json` and `server_configs/<sc>.yaml`:
   - the file must exist (`raw_file_missing`);
   - it must be a regular file under the configured root (`realpath` containment; symlinks out of the root are
     rejected);
   - its size must equal the manifest;
   - its streamed SHA-256 must equal the manifest (`integrity_mismatch` / `server_config_mismatch`).

   This costs about 0.3 s for the largest scenario.

### 5.3 Verification during ingestion (closes the check-then-read gap)

- The backend gives the adapter **hashing openers** (`RawSource(wazuh=opener, aminer=opener)`, a capability Stage 4.5
  already has).
- Each opener opens the verified path `"rb"` and yields its lines unchanged. It feeds the same bytes into a SHA-256 and
  counts lines.
- When each pass ends, the hash and line count must equal the manifest. The adapter reads the Wazuh file twice, and
  both passes are checked. If they differ, the ingestion fails with `read_changed_during_ingestion`, and no frame is
  kept.
- This proves that the bytes the adapter parsed are exactly the verified bytes, with no extra read.
- `roles` come from `raw_adapter.load_roles(sc)` after step 5.2 has verified that config. The config is read again,
  but it is a few KB, and its SHA-256 is re-checked on that read (the read is done through `integrity.py`).

### 5.4 Post-read checks and recording

- **Adapter report.** `rejected_total == 0` unless `on_error == "skip"`.
- **Line counts.** `report.stats.read_wazuh_file` and `read_aminer_file` must equal the manifest `lines`.
- **Recording.** The session records:
  - `integrity`: `{manifest_sha256, files: {name: {sha256, bytes, lines, verified_before_read: true,
    verified_during_read: true}}}`;
  - `verified_utc`.

  These appear in `GET /sessions/{sid}`, the recipe's `expect`, every prediction envelope (by manifest hash plus file
  hashes), and the audit `session_ready` event.

### 5.5 Overlay integrity

`overlay.py` verifies `labels.csv` against the manifest's SHA-256 before every read. On a mismatch it returns 503
`overlay_integrity_mismatch`, and predictions are unaffected.

---

## 6. API specification

**Conventions:**
- Base path `/api/v1`, JSON only.
- Times are UTC epoch seconds; ISO strings appear where the predictor gives them.
- Response headers: `X-Request-ID`, `X-Instance-ID`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

### 6.1 Final endpoint list

| # | Method | Path | Purpose | Response |
|---|---|---|---|---|
| 1 | GET | `/api/v1/health` | Liveness (no dependencies) | 200 |
| 2 | GET | `/api/v1/status` | `instance_id`, `started_utc`, `ready`, models and manifest status, worker slot, session and job counts | 200 |
| 3 | GET | `/api/v1/model` | Model set metadata, classes, precondition, vote-share note | 200 / 503 |
| 4 | GET | `/api/v1/scenarios` | The 8 scenarios: manifest entries (hashes, bytes, lines) and file presence. No hashing here. | 200 / 503 |
| 5 | POST | `/api/v1/sessions` | Create or reload a session (body = recipe) | 202 |
| 6 | GET | `/api/v1/sessions` | Live sessions and recent tombstones (summary) | 200 |
| 7 | GET | `/api/v1/sessions/{sid}` | Detail: state, recipe, integrity, ingestion report, error | 200 / 404 / 410 |
| 8 | DELETE | `/api/v1/sessions/{sid}` | Close or cancel, leaving a tombstone | 200 / 404 / 410 |
| 9 | GET | `/api/v1/sessions/{sid}/activity?bin_s=` | Alert counts per bin and source, for timeline display | 200 / 409 / 410 |
| 10 | POST | `/api/v1/sessions/{sid}/predictions` | One prediction at τ | 200 / 409 / 410 / 422 |
| 11 | POST | `/api/v1/sessions/{sid}/timelines` | Predictions at 1–500 cut times (job) | 202 / 409 / 410 / 429 |
| 12 | GET | `/api/v1/jobs/{jid}` | Job state, progress, result or error | 200 / 404 / 410 |
| 13 | GET | `/api/v1/reference/{scenario}` | **Reference-only** ground-truth overlay; disabled unless `evaluation_overlay: true` | 200 / 404 / 503 |

**Why endpoint 13 lives outside `/sessions`:** ground truth is per scenario, not per session. It cannot be attached
to, stored in or returned by any session or prediction object.

### 6.2 Requests

All objects reject unknown keys. The body limit is `max_body_bytes` 65,536. POST requires
`Content-Type: application/json`.

```jsonc
// POST /sessions      (create; a reload sends the full recipe including "expect")
{ "scenario": "russellmitchell",                 // required; one of the 8 configured scenarios
  "model": "held_out",                           // optional: "held_out" (default) | "final"
  "on_error": "raise",                           // optional: "raise" (default) | "skip"
  "expect": { … } }                              // optional; exactly the shape of recipe.expect (§4.4)

// POST /sessions/{sid}/predictions
{ "tau": 1642996000.0 }                          // optional; epoch s | ISO-8601 with offset | null (predictor default)

// POST /sessions/{sid}/timelines
{ "taus": [1642996000.0, "2022-01-24T04:00:00+00:00"] }    // required; 1..500 items, no null

// GET  /sessions/{sid}/activity?bin_s=600         integer 60..86400; at most 2000 bins
```

**JSON parsing:**
- Strict: NaN and Infinity rejected; integers bounded to 30 digits; depth ≤ 16; duplicate keys rejected.
- `sid`, `jid` and `scenario` are format-checked before lookup.
- Booleans are rejected for τ.

τ is otherwise passed **unchanged** to `Predictor.predict(tau=…)`. The predictor's `parse_time` is the only τ
validator, and its `InputError` maps to 422.

### 6.3 Responses

```jsonc
// Session
{ "session_id": "Xk3_ab.…", "instance_id": "Xk3_ab", "state": "ready", "created_utc": "…", "last_used_utc": "…",
  "expires_utc": "…", "recipe": { … §4.4 … },
  "model": { "key": "fold:russellmitchell", "selection": "held_out", "in_sample": false,
             "model_id": "rf_recency_v1", "training_commit": "1bb9de0c…" },
  "integrity": { "manifest_sha256": "…", "verified_utc": "…",
                 "files": { "russellmitchell_wazuh.json": { "sha256": "…", "bytes": 45282051, "lines": 41488,
                            "verified_before_read": true, "verified_during_read": true }, … } },
  "data": { "t_first": …, "t_last": …, "alerts": 36358,
            "alerts_by_source": { "wazuh": 23116, "suricata": 9186, "aminer": 4056 } },
  "ingestion": { "job_id": "…", "seconds": 1.6, "report": <AdapterReport.to_dict()> },
  "error": null }

// Tombstone (410 body and list entries)
{ "error": { "code": "session_expired|session_lost_on_restart|session_closed", "message": "…",
             "request_id": "…", "details": { "state": "expired", "ended_utc": "…", "recipe": { … } | null,
                                             "reload": "POST /api/v1/sessions with details.recipe as the body" } } }

// Prediction envelope (POST /predictions; each item of a timeline result)
{ "request_id": "…", "session_id": "…", "scenario": "russellmitchell",
  "model_selection": { "key": "fold:russellmitchell", "selection": "held_out", "in_sample": false },
  "inputs": { "replay": "read_once", "adapter_on_error": "raise", "adapter_rejected_total": 0,
              "manifest_sha256": "…", "files_sha256": { … } },
  "result": <PredictionResult.to_dict(), unchanged>,
  "backend_warnings": [ { "code": "backend.…", "message": "…" } ] }

// Job
{ "job_id": "…", "kind": "ingestion|timeline", "session_id": "…",
  "state": "queued|running|done|failed|cancelled", "progress": { "done": 120, "total": 500 },
  "created_utc": "…", "finished_utc": null, "expires_utc": null,
  "result": null | { "predictions": [ <envelope>, … ] } | { "session": <Session> },
  "error": null | { "code": "…", "message": "…", "retryable": false, "details": { … } } }

// Reference overlay (endpoint 13)
{ "reference_only": true, "scenario": "russellmitchell",
  "note": "Ground truth from labels.csv for comparison only. It is never an input to ingestion or prediction.",
  "labels_sha256": "633e09b4…",
  "steps": [ { "attack": "network_scans", "stage": "RECON", "case": "A", "start": …, "end": … }, … ],
  "checkpoints": [ { "current_action": "…", "current_stage": "…", "checkpoint": 0.25, "tau": …,
                     "step_start": …, "next_action": "…", "next_stage": "…" }, … ] }
```

**Model metadata** (`/model`) includes:
- `model_id`, `status`, `training_commit`, `targets`;
- `classes`: next_action has 8 classes including END; next_stage has 5;
- `models` (manifest keys), `precondition`, `vote_share_note`, the path of the model card.

---

## 7. Prediction workflow at timeline cut-offs

**Single cut-off:**
1. Validate the body.
2. Resolve the session (404/410/409 otherwise) and refresh its TTL.
3. In the worker slot, call `predictor.predict(session.alerts, tau)` with the session's model and the full immutable
   frame. This is read-once replay: the predictor excludes `t >= τ` itself and reports `ignored_future_alerts`.
4. Build the envelope and add backend warnings.
5. Audit and return 200, both for `ok` and for `abstained`.

**Timeline:**
- Validate up to 500 τ values and queue a job (202). The job runs the single-cut-off steps for each τ in request order
  and updates `progress`.
- It fails fast on the first `InputError`, with `details.index`.
- The result is the full envelopes in request order.
- The dashboard chooses the cut times; the server generates no grid.

**Backend warnings** (separate from the predictor's warnings; they never change `result`):
- `backend.in_sample_model`: final model on a scenario it was trained on.
- `backend.adapter_records_skipped`: `on_error="skip"` with `rejected_total > 0`; skipped records can change
  mirror pairing.
- `backend.tau_outside_ingested_range`: τ ≤ `t_first`, or τ > `t_last` + `secs_since_last_cap_s`.

---

## 8. Evidence, confidence, warnings, abstention, and the reference-only overlay (D6)

**Prediction outputs:**
- **Evidence, vote shares, confidence notes, consistency and predictor warnings** are passed through unchanged. Vote
  share is never called a probability. `confidence.heldout_reliability` stays `null` until Stage 4.7.
- **Abstention** is decided only by the predictor (`status: "abstained"`, `no_evidence`). It returns HTTP 200. The
  backend adds no abstention rule.
- **The precondition** is returned in every result and in `/model`.

**Strict separation of ground truth:**
1. **Code isolation.**
   - Only `src/backend/overlay.py` may reference `load_labels`, `checkpoint_table` or the string `labels.csv`.
   - `overlay.py` may not import `service`, `sessions`, `models`, `registry` or `src.predict.*`. Those modules, and
     `src/predict/*` and `src/preprocessing/*`, may not import `overlay`.

   Both rules are enforced by an AST import-graph test over `src/backend`, `src/predict` and `src/preprocessing`.
2. **Data isolation.**
   - The overlay keeps nothing: no cache, no session fields, no job fields.
   - Its response carries `reference_only: true`.
   - No session, prediction or timeline object has a field that can hold label data, and the schemas reject unknown
     keys.
3. **Runtime proof.** A test patches `open` and `os.open` so that any access to `labels.csv` raises. It then runs
   ingestion, a prediction and a timeline, and all of them pass. With the overlay enabled and called before and after,
   predictions are byte-identical to those with the overlay disabled.
4. **Off by default.** `evaluation_overlay: false`. When disabled, endpoint 13 returns 503 `overlay_disabled` and
   `labels.csv` is never touched by the process.
5. **Audit.** Overlay reads are logged as a distinct `reference_read` event, never mixed into prediction records.
6. **Cut times.** A client may send an overlay checkpoint τ as a timeline cut time, exactly as Phase 3C evaluated.
   τ is when the prediction is made, not a feature, and the request carries only the number.

---

## 9. Error model

Body: `{"error": {"code", "message", "request_id", "details"}}`. Messages are bounded at 500 characters and contain no
IPs and no tracebacks.

| HTTP | Codes |
|---|---|
| 400 | `invalid_json`, `invalid_request`, `invalid_host` (from the TrustedHost check) |
| 403 | `origin_forbidden` |
| 404 | `unknown_scenario`, `session_not_found`, `job_not_found`, `not_found` |
| 405 | `method_not_allowed` |
| 409 | `session_not_ready`, `session_failed` |
| 410 | `session_expired`, `session_closed`, `session_lost_on_restart`, `job_expired`, `job_lost_on_restart` |
| 413 | `body_too_large` |
| 415 | `unsupported_media_type` |
| 422 | `invalid_input` (a predictor `InputError`) |
| 429 | `session_limit`, `job_queue_full` |
| 503 | `not_ready` (models or manifest failed verification), `overlay_disabled`, `overlay_integrity_mismatch` |
| 500 | `internal_error` (the class and traceback go only to stderr and the audit log, under `request_id`) |

Ingestion and timeline failures are job errors (§4.5), not HTTP errors on the creating request.

---

## 10. Model loading and lifecycle (D8)

- **Startup load.** `Predictor.load()` plus 8 × `Predictor.load(fold=sc)`, each with the full Stage 4.4
  verification. `model_id` comes from `configs/backend.yaml`, never from a request.
- **Fail closed.** If any of the 9 fails, every model endpoint returns 503 `not_ready`. There is no partial subset.
- **Selection.**
  - `held_out` (default) uses `fold:<scenario>`.
  - `final` adds `backend.in_sample_model` to every prediction.
  - The choice is fixed per session, recorded in the recipe, the envelope and the audit log, and checked again on
    reload (`training_commit`).
- **Immutability.** There is no hot reload and no write under `models/`. A new model set needs a config change and a
  restart. Existing recipes then fail `reload_mismatch`, which is intended.

---

## 11. Security, origin handling, resource limits and audit (D7)

**Localhost-only v1.**
- `host` must be `127.0.0.1`, `::1` or `localhost`; any other value refuses to start.
- There is no `allow_remote` option.
- There is no authentication; the loopback restriction is the access control for v1.

**Origin handling.** Middleware runs in this order:
1. **TrustedHost.** The `Host` header must be `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`; otherwise
   400 `invalid_host`. This blocks DNS-rebinding pages.
2. **Origin guard.** If an `Origin` header is present and is not exactly in `cors_origins`, the request gets 403
   `origin_forbidden` for **every** method, before any handler runs. CORS headers alone do not stop a cross-site
   "simple" request from executing; this guard does. Requests without `Origin` (curl, tests, server-side tools on the
   same machine) are allowed.
3. **CORS.**
   - `allow_origins = cors_origins`, default empty.
   - Settings validation rejects `*`, `null`, non-http(s) schemes and any host other than
     `localhost`/`127.0.0.1`/`[::1]`, each with an explicit port.
   - `allow_credentials=False`.
   - `allow_methods=[GET, POST, DELETE]`, `allow_headers=[Content-Type]`, `max_age=600`.
4. **JSON only.** Every POST must declare `Content-Type: application/json` (otherwise 415). A cross-origin POST
   therefore always needs a preflight, which only allowed origins pass.
5. **Body limit.** Bodies are limited to 64 KiB (otherwise 413), checked while streaming, before parsing.

**DNS-rebinding defence (summary).** A rebinding page makes the victim's browser resolve an attacker hostname to
`127.0.0.1` and then call the API from the attacker's origin. Four independent layers stop it:
1. **Exact Host allowlist.**
   - Allowed: exactly `127.0.0.1:<port>`, `localhost:<port>` and `[::1]:<port>`.
   - A rebound request carries the attacker's hostname in `Host`, so it gets 400 `invalid_host` before routing.
   - No wildcard or suffix matching.
2. **Exact Origin allowlist.**
   - A browser request from any other origin, including `null`, gets 403 `origin_forbidden` for every method.
   - Comparison is exact on scheme, host and port, with no prefix or regex matching.
3. **Restrictive CORS.**
   - No credentials, an explicit origin list (default empty), only GET/POST/DELETE and `Content-Type`.
   - POST must be `application/json`, which forces a preflight.
4. **No filesystem reach.**
   - No endpoint accepts a path, file name or URL.
   - Scenario names are matched exactly against the manifest's 8 entries.
   - Every file opened is a manifest entry resolved under the configured root, with realpath containment and a
     regular-file check, then hash-verified.

   Even a request that passed layers 1–3 could only read the 8 verified scenarios.

**Untrusted input.**
- Allow-lists for scenario, `model`, `on_error` and `expect` keys.
- Format checks on ids, and strict JSON (§6.2).
- No client string reaches a path, an import, a pickle load or a shell.
- File paths come only from the manifest and the settings roots, with realpath containment.

**Pickle safety.** Models load only through `Predictor.load` (SHA-256 checked against the git-tracked manifest), at
startup.

**Limits (`configs/backend.yaml`, defaults):**

| Setting | Default |
|---|---|
| `max_body_bytes` | 65536 |
| `max_taus_per_timeline` | 500 |
| `max_sessions` | 4 (live, not tombstones) |
| `max_queued_jobs` | 8 |
| `session_idle_ttl_s` | 3600 |
| `job_result_ttl_s` | 3600 |
| `tombstone_ttl_s` | 86400 |
| `max_tombstones` | 1000 |
| `max_activity_bins` | 2000 |

Also: one worker slot; uvicorn `limit_concurrency=32`, `timeout_keep_alive=5`.

**Privacy.** No IPs or alert contents in responses or logs. The adapter output, its report and its errors are
IP-free (Stage 4.5 tests), and a backend test scans every response and log line for IPv4 patterns.

**Audit log** (`logs/backend_audit.jsonl`):
- **Format:** append-only, rotated at 50 MB, keeping 5 files.
- **Events:** `startup`, `shutdown`, `request`, `session_state`, `job_state`, `prediction`, `reference_read`.
- **Common fields:** `ts_utc`, `instance_id`, `request_id`.
- **Prediction fields:** `session_id`, `scenario`, `model_key`, `model_id`, `training_commit`, `manifest_sha256`,
  `files_sha256`, `tau_epoch`, `status`, the predicted classes, `top_vote_share` per target, and warning codes.
- **Never logged:** request bodies, IPs, alert rows, label contents.

**Reproducibility.** Any prediction can be reproduced offline from its audit record: verify the files against the
recorded hashes, run `read_raw_alerts`, then `Predictor.load(fold=…).predict(…, tau)` (tested).

### 11.1 Canonical JSON and replay equality

**Canonical JSON** (one function, `src/data/raw_manifest.canonical_json`, reused by the backend):

`json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")`

- Keys are sorted, there is no insignificant whitespace, and output is UTF-8.
- NaN and Infinity are rejected.
- Floats use Python's shortest round-trip `repr`, which is deterministic for the same value.

**Two kinds of replay equality are tested:**
1. **Byte-identical.**
   - Each prediction audit record stores `result_sha256` = SHA-256 of `canonical_json(result)`.
   - An offline replay (or a reloaded session) must produce a `result` with the same `result_sha256`.
   - `result` contains no wall-clock or request-specific field; `request_id` and timestamps live only in the
     envelope. Byte identity is therefore well-defined.
2. **Semantic.**
   - Byte identity can break for harmless reasons, for example a future library version formatting a float
     differently. So the tests also compare `prediction`, `status`, `consistency` and the warning codes exactly.
   - Vote shares in `distribution` and `confidence` are compared to within 1e-12, the same tolerance as the Phase 3C
     regression.
   - Evidence counts are compared exactly.

   A semantic match with a byte mismatch is reported as a failure of the reproducibility test, but with a separate
   message, so the two causes can be told apart.

---

## 12. Testing strategy

Starlette `TestClient` (httpx). Synthetic raw scenarios with their own test manifest in a temporary root, plus the
real models. Real-data tests are skipped without `data/raw`.

| Area | Tests |
|---|---|
| Manifest build (`src/data/raw_manifest.py`) | On a temporary synthetic zip and anchor: build succeeds. Each break refuses to write: wrong anchor md5, member ≠ extracted file, CRC mismatch, labels hash ≠ model manifest, server-config blob mismatch, line-count mismatch. Self-hash round trip. Strict JSON (duplicate keys, oversize). |
| Integrity before read | A byte flip, appended line, truncated file, wrong size, symlink outside the root, missing file or tampered manifest each give the matching ingestion error, and **no frame is created**. |
| Integrity during read | An opener whose bytes change between the pre-check and the read, or between Wazuh pass 1 and pass 2, gives `read_changed_during_ingestion`. |
| Recording | A ready session's `integrity`, `recipe.expect`, prediction `inputs` and audit `session_ready` all carry identical hashes. |
| Lifecycle | All §4.2 transitions; idle expiry (injected clock) gives 410 with the recipe; a running job blocks expiry; tombstone TTL and cap; delete during queued/loading/running cancels; restart simulation (new `instance_id`) gives 410 `*_lost_on_restart`; shutdown cancels jobs and writes the audit event. |
| Reload | A recipe from a tombstone recreates the session; predictions at the same τ are byte-identical to the original. A modified `expect` (file hash, training commit, manifest hash) gives `reload_mismatch`. |
| Failed jobs | Every §4.5 code: state, `retryable`, worker slot released, other sessions unaffected, no partial timeline results. |
| Contract | `result` == `Predictor.predict(frame, tau).to_dict()` exactly. Abstention gives 200 `abstained`. Predictor warnings are verbatim. Backend warnings never alter `result`. |
| Separation (D6) | AST import-graph and reference test (§8.1). Patched `open`/`os.open` on `labels.csv` during ingestion, predictions and timelines. Overlay disabled gives 503 and zero `labels.csv` access. Predictions identical with the overlay on or off and before or after overlay calls. The overlay keeps no state. |
| Origin and CORS (D7) | Foreign `Origin` gives 403 on GET, POST and DELETE. Allowed origin gets correct CORS headers and preflight. `Origin: null` gives 403. Bad `Host` gives 400. Non-JSON POST gives 415. Settings reject `*`, `null`, remote hosts and non-loopback bind. |
| Validation and errors | Every §9 code, with no traceback in any response. IPv4 scan over all responses and audit lines. |
| Regression (real data) | russellmitchell via the API: 24 checkpoints reproduce Phase 3C fixed-B within 1e-12, and the API (read-once) equals `raw_adapter.predict_raw` (causal) at those τ. Opt-in `BACKEND_FULL=1`: all 8 scenarios and 186 checkpoints, plus a full integrity verification of every file. |
| Reproducibility | An audit record replayed offline gives an identical `result`. |
| Preservation | Existing suite (577) green. No diff under `src/predict/`, `src/preprocessing/`, `models/` or the existing `configs/*.yaml`. `Predictor.load()` hash checks pass. |

---

## 13. Dependencies (D1, approved)

- **Web stack:** Starlette 1.10.0, uvicorn 0.54.0, httpx 0.28.1 (tests). They are already installed and get pinned in
  `requirements.txt`. No new installations.
- **Standard library:** `hashlib` (SHA-256, MD5 for the anchor only), `zipfile`, `secrets`, `concurrent.futures`,
  `logging.handlers`, `json`, `ast` (separation test).
- **Not used:** no database, task queue, FastAPI/pydantic or new ML library.

---

## 14. Directory and file structure

```
configs/backend.yaml                NEW  host/port (loopback only), cors_origins, model_id, roots, limits,
                                         evaluation_overlay (false), audit log path/rotation
configs/raw_data_manifest.json      NEW  trusted SHA-256 manifest (§5.1), generated once, git-tracked
src/data/raw_manifest.py            NEW  build (one-off, read-only on data/raw) + strict load/verify helpers
src/backend/__init__.py, __main__.py  NEW  python -m src.backend
src/backend/settings.py  app.py  schemas.py  service.py  sessions.py
src/backend/integrity.py  registry.py  models.py  overlay.py  audit.py      NEW
tests/test_raw_manifest.py          NEW
tests/test_backend_units.py         NEW  schemas, settings, sessions/lifecycle, integrity, registry, models
tests/test_backend_api.py           NEW  contract, errors, origin/CORS, separation, failed jobs, reload, audit
tests/test_backend_regression.py    NEW  real-data checkpoints, read-once vs causal, reproducibility
docs/api.md                         NEW  endpoint reference, error and warning code tables
requirements.txt                    EDIT pins (D1)
.gitignore                          EDIT logs/
README.md                           EDIT layout row + run command
```

**Unchanged:**
- `src/predict/*` (including the Stage 4.5 adapter), `src/preprocessing/*`, `src/data/labels.py`,
  `src/evaluation/*`;
- the existing configs, `models/`, `data/`, `results/`;
- the existing tests.

---

## 15. Implementation phases and acceptance criteria

Each phase ends with the full test suite green, the preservation check clean, and a stop for review. Nothing is
committed without your instruction.

| Phase | Content | Acceptance criteria |
|---|---|---|
| **4.6.0** | Commit Stage 4.5 separately | ✅ Done: `771d03d`, 4 files, tree otherwise unchanged. |
| **4.6.1** | Integrity foundation: `src/data/raw_manifest.py`, build `configs/raw_data_manifest.json` | • Build succeeds on the real data, and every chain link in §5.1 is recorded.<br>• Each break case refuses to write (tests).<br>• Manifest hashes equal independent `shasum -a 256` output for all 16 alert files, `labels.csv` and the 8 configs.<br>• The `labels.csv` SHA-256 equals the model manifest's entry.<br>• No file under `data/raw` is modified (mtimes and hashes unchanged). |
| **4.6.2** | Backend skeleton: `settings`, `audit`, `models`, `app` with middleware; endpoints 1–3 | • 9 models verified at startup (< 3 s).<br>• Manifest or model failure gives `ready: false` and 503.<br>• Non-loopback bind is refused.<br>• Origin, Host, CORS, JSON-only and body-limit tests pass.<br>• Startup and shutdown audit events are written. |
| **4.6.3** | `integrity`, `registry`, `sessions`, ingestion jobs; endpoints 4–8, 12 | • A russellmitchell session reaches `ready`; its frame equals `read_raw_alerts` output and its hashes equal the manifest (before and during the read).<br>• Every integrity failure leaves no frame.<br>• Lifecycle tests: expiry, tombstones, restart 410, cancel, shutdown, limits.<br>• Reload: identical recipe gives identical session hashes; mismatch gives `reload_mismatch`. |
| **4.6.4** | Predictions, timelines, activity, envelope, backend warnings, error mapping; endpoints 9–11 | • Contract test exact.<br>• Every §9 and §4.5 code is tested.<br>• 24-checkpoint regression within 1e-12.<br>• Read-once equals causal.<br>• Reload gives byte-identical predictions.<br>• Reproducibility from the audit record. |
| **4.6.5** | Reference overlay (endpoint 13) | • AST separation test passes.<br>• `labels.csv` access is impossible on every prediction and ingestion path (patched-open test).<br>• Overlay off gives 503 and zero label access.<br>• Predictions are identical with the overlay on or off.<br>• `labels.csv` is integrity-checked before each read. |
| **4.6.6** | Hardening and docs | • IPv4 and traceback scans are clean.<br>• `docs/api.md` matches the routes (test enumerates the routes against the doc).<br>• Opt-in `BACKEND_FULL=1` (186 checkpoints) is green.<br>• README is updated.<br>• Preservation diff is clean. |

---

## 16. Risks

1. **The anchor is MD5.** Zenodo publishes only MD5. It is fine for accidental change, but weak against deliberate
   collisions. Mitigation: the second independent anchor for `labels.csv` (model manifest SHA-256); per-member
   SHA-256 from the archive onward; manifest changes need a reviewed commit.
2. **Wilson ingestion takes about 20 s and peaks around 640 MB of RSS.** Mitigation: background job, one at a time,
   at most 4 live sessions.
3. **Timelines take up to about 2 min for 500 τ on wilson.** Mitigation: job with progress; the predictor
   re-validates the frame each call, which keeps its contract.
4. **No authentication in v1.** Mitigation: loopback bind, Host check, Origin guard and no-credentials CORS.
   Remote use needs a future auth stage.
5. **Restarts lose sessions by design.** Mitigation: 410 `*_lost_on_restart` with reload by recipe, plus hash and
   model verification on reload.
6. **The backend's own code is not covered by the model manifest hash.** Mitigation: contract, regression,
   separation and reproducibility tests.

---

## 17. Decision record

| # | Decision | Status |
|---|---|---|
| D0 | Stage 4.5 committed separately before Stage 4.6 | Approved; done (`771d03d`) |
| D1 | Starlette + uvicorn (+ httpx), pinned, no installation | Approved |
| D2 | `held_out` fold model by default; `final` flagged in-sample | Approved |
| D3 | Trusted SHA-256 manifest with a chain to the Zenodo checksums and official config blobs; verified before **and during** every ingestion; hashes recorded per session, recipe, envelope and audit | Approved with revision (§5) |
| D4 | Only the 8 configured scenarios; no uploads or client paths | Approved |
| D5 | No client alert-list endpoint in v1 | Approved |
| D6 | Reference-only overlay, off by default, code-, data- and runtime-isolated from all prediction and preprocessing paths | Approved with revision (§8) |
| D7 | Loopback only; Host check; Origin guard (403); restrictive, credential-free CORS; JSON-only POST | Approved with revision (§11) |
| D8 | Fail closed on any model verification failure | Approved |
| D9 | Ingestion and timelines as background jobs; single predictions synchronous | Approved |
| D10 | In-memory sessions with instance-scoped ids, TTL expiry, tombstones, 410 responses, recipe-based verified reload, explicit failed-job semantics, graceful shutdown | Approved with revision (§4) |
