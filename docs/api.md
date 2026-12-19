# Backend API reference (Stage 4.6)

This is a local HTTP/JSON API. It replays the 8 AIT-ADS scenarios from integrity-verified raw files and predicts
the **next attack action** and the **next stage** at analyst-chosen cut times τ, using the frozen `rf_recency_v1`
models.

- **Design and rationale:** `reports/stage4_6_backend_design.md`.
- **Tests that keep this page in sync with the code:** `tests/test_backend_docs.py`.

**Precondition:** the model assumes an attack step is already in progress. It is **not an attack detector**. Vote
shares are not calibrated probabilities.

## Run

```
python -m src.data.raw_manifest verify          # optional: re-hash the full raw-data trust chain (~10 s)
python -m src.backend                           # http://127.0.0.1:8000, settings in configs/backend.yaml
```

- **Localhost only.** `host` must be `127.0.0.1`, `::1` or `localhost`; any other value refuses to start. There is
  no authentication in version 1.
- **Browser access.** A dashboard can call the API only if its exact origin is listed in `cors_origins`, for example
  `http://127.0.0.1:5173`.
- **Startup.** All 9 models (`final` and `fold:<scenario>` for 8 scenarios) are verified and loaded at startup. If
  any model or the raw-data manifest fails verification, `/status` reports `ready: false`, and every data or model
  endpoint answers `503 not_ready`.

## Conventions

- **Base path** `/api/v1`. Request and response bodies are UTF-8 JSON.
- **POST bodies** must be `Content-Type: application/json` and at most 64 KiB.
- **Strict JSON.** Requests are rejected for unknown keys, duplicate keys, `NaN`/`Infinity`, nesting deeper than 16
  and integers longer than 30 digits.
- **Times** are UTC epoch seconds. A cut time τ may also be an ISO-8601 string **with** an offset, e.g.
  `"2022-01-24T05:00:00+00:00"`. τ is passed unchanged to the predictor, which decides whether it is valid.
- **Response headers** on every response: `X-Request-ID`, `X-Instance-ID`, `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`.
- **Ids.** `session_id` and `job_id` are `<instance_id>.<token>`. After a server restart, old ids answer
  `410 *_lost_on_restart`.
- **Errors.** Every error has this body:
  `{"error": {"code", "message", "request_id", "details"?}}`. Messages are at most 500 characters and contain no
  IPs and no tracebacks.

## Endpoints

| Method | Path | Purpose | Success |
|---|---|---|---|
| GET | `/api/v1/health` | Liveness | 200 |
| GET | `/api/v1/status` | Instance id, readiness, models, raw-data manifest, session and job counts, worker slot | 200 |
| GET | `/api/v1/model` | Model set metadata, classes, precondition, vote-share note, reliability tables | 200 |
| GET | `/api/v1/scenarios` | The 8 scenarios with their manifest SHA-256, bytes, lines and file presence | 200 |
| POST | `/api/v1/sessions` | Create a session, or reload one from its recipe; starts an ingestion job | 202 |
| GET | `/api/v1/sessions` | Live sessions and the most recent 50 tombstones | 200 |
| GET | `/api/v1/sessions/{sid}` | Session detail: state, recipe, model, integrity, data summary, ingestion report | 200 |
| DELETE | `/api/v1/sessions/{sid}` | Close a session (cancels its jobs); leaves a tombstone | 200 |
| GET | `/api/v1/sessions/{sid}/activity` | Alert counts per time bin and detector, for the replay timeline | 200 |
| GET | `/api/v1/sessions/{sid}/alerts` | The most frequent alert types and host roles in a window before τ (Live Attack) | 200 |
| POST | `/api/v1/sessions/{sid}/predictions` | One prediction at τ | 200 |
| POST | `/api/v1/sessions/{sid}/timelines` | Predictions at 1–500 cut times, as a job | 202 |
| GET | `/api/v1/jobs/{jid}` | Job state, progress, result or error | 200 |
| GET | `/api/v1/reference/{scenario}` | Reference-only ground truth; off unless `evaluation_overlay: true` | 200 |
| GET | `/api/v1/range/status` | Live cyber-range telemetry: ingest connection state and counters; off unless `configs/range_ingest.yaml` has `enabled: true` | 200 |
| GET | `/api/v1/range/events` | Live cyber-range events after a cursor (`?after=<seq>&limit=<n>`) plus a CyberStage summary; read-only | 200 |

### Sessions

```jsonc
// POST /api/v1/sessions                     (a reload sends the full recipe, including "expect")
{ "scenario": "russellmitchell",             // required; one of GET /scenarios
  "model": "held_out",                       // "held_out" (default: the LOSO model that never saw this scenario)
                                             // | "final" (trained on all 8; every prediction is flagged in-sample)
  "on_error": "raise",                       // "raise" (default: a malformed raw line fails ingestion) | "skip"
  "expect": { "model_id": "…", "training_commit": "…", "raw_data_manifest_sha256": "…",
              "files_sha256": { "<sc>_wazuh.json": "…", "<sc>_aminer.json": "…", "<sc>.yaml": "…" } } }
```

**Ingestion** runs in the background.
1. **Before the read.** The scenario's two raw alert files and its server config are re-hashed against
   `configs/raw_data_manifest.json`.
2. **The read.** The Stage 4.5 adapter reads the files once, through openers that hash every byte as it is read.
3. **Ready.** The session becomes `ready` only if every hash, size and line count matches. Otherwise it becomes
   `failed`, and no alert data is kept.

**Session states:** `queued → loading → verifying → ready | failed`. Ended sessions become tombstones (`expired`,
`closed` or `cancelled`), which answer 410 with the **recipe**.

**Expiry.** A ready or failed session expires after `idle_ttl_s` (1 h) without a request naming it, but never while
one of its timelines is queued or running.

**Reload.** Send `POST /sessions` with the recipe. If the recipe contains `expect`, the new session becomes ready
only if its file hashes, manifest hash, `model_id` and `training_commit` are all identical. Otherwise it fails with
`reload_mismatch`.

### Activity (alert counts per bin)

`GET /api/v1/sessions/{sid}/activity?bin_s=<int>`.

**History.** This endpoint was approved in Stage 4.6 (design revision 2, endpoint 9) but was not implemented then.
It was added in Stage 4.8.0 (`reports/stage4_8_frontend_design.md` §3).

**The query.** `bin_s` is required: an integer from 60 to 86,400 (seconds). There is no default, and no other query
key is accepted.

**The session.** It must be `ready`; other states give the session errors (400 / 404 / 409 / 410). A request
refreshes the session's idle TTL.

**The bins:**
- `t0 = floor(t_first / bin_s) × bin_s`, aligned to UTC epoch multiples of `bin_s`;
- bin i covers the half-open interval `[t0 + i·bin_s, t0 + (i+1)·bin_s)`, so an alert exactly on an edge counts in
  the later bin;
- the last bin contains `t_last`;
- empty bins are listed with zeros.

**The cap.** At most `max_activity_bins` bins (2,000; the setting may lower it). If `bin_s` would give more, the
response is `400 invalid_request` with `details: {n_bins, min_bin_s, max_bins}`. `min_bin_s` is the exact smallest
bin size that fits.

**What it counts:** the session's de-duplicated alert frame, i.e. the alerts the predictor sees. It reads only their
time and detector, and returns no IPs, alert types or rows.

```jsonc
{"session_id": "…", "bin_s": 300, "t0": 1642992900.0, "n_bins": 1149,
 "sources": ["wazuh", "suricata", "aminer"],
 "bins": [{"t_start": 1642992900.0, "wazuh": 12, "suricata": 3, "aminer": 0}, …]}
// an empty session: {"t0": null, "n_bins": 0, "bins": []}
```

### Predictions

```jsonc
// POST /api/v1/sessions/{sid}/predictions
{ "tau": 1642996000.0,                        // optional; null/absent = just after the last alert
  "precondition": { "attack_step_in_progress": true, "declared_by": "analyst" } }   // required (Phase 11, R-1)

// 200 response (the same object is each item of a timeline result)
{ "request_id": "…", "session_id": "…", "scenario": "russellmitchell",
  "model_selection": { "key": "fold:russellmitchell", "selection": "held_out", "in_sample": false },
  "inputs": { "replay": "read_once", "adapter_on_error": "raise", "adapter_rejected_total": 0,
              "manifest_sha256": "…", "files_sha256": { … } },
  "precondition_declaration": { "attack_step_in_progress": true, "declared_by": "analyst" },
  "result": { … },                            // Predictor.predict(...).to_dict(), unchanged (see below)
  "backend_warnings": [ { "code": "backend.…", "message": "…" } ] }
```

**The `result` object** is the frozen Stage 4.4 predictor's own output (`src/predict/predictor.py`):
- `model`: `model_id`, `model`, `held_out_scenario`, `trained_on_scenarios`, `training_commit`;
- `tau_utc`, `tau_epoch`, `precondition`;
- `status`: `ok` | `abstained` | `refused` (backend history gate; see *History gate*);
- `prediction`: `{next_action, next_stage}`;
- `distribution`: per target, a list of `{class, vote_share}` sorted by vote share;
- `confidence`: per target `{top_vote_share, margin_to_second}`, plus `note` and `heldout_reliability` (see
  *Held-out reliability bands* below);
- `evidence`;
- `warnings`;
- `consistency`.

**Precondition (Phase 11, R-1).** The model is valid only while an attack step is in progress; it is not an attack
detector. Labels are never read at prediction time, so every prediction and timeline request must declare the
precondition as `{"attack_step_in_progress": true, "declared_by": "analyst" | "orchestrator"}`. The declaration is
echoed in `precondition_declaration` and recorded in the audit log. Without it the request is refused with
`precondition_not_declared` (422); with `attack_step_in_progress: false` it is refused with `precondition_not_met`
(422); a malformed declaration is `invalid_request` (400). The model is not called in any of these cases. The service
enforces that the precondition was declared; it cannot verify that the declaration is true.

**History gate (Phase 11, R-1).** If the alerts before τ span less than the model's recency horizon (7200 s), the
result is `status: "refused"`, returned as **200**, with `prediction`, `distribution`, `confidence` and `consistency`
null, `evidence: {alerts_before_tau, history_span_s, required_history_s, ignored_future_alerts}` and the warning
`backend.insufficient_history`. The model is not called. The decision uses only alerts before τ. In a timeline a
refused τ is one refused envelope; the job still completes. All 186 evaluation checkpoints have at least 270,895 s of
history, so none is refused.

**Causality.** Only alerts before τ are used. Later alerts in the session are counted in
`evidence.ignored_future_alerts` and change nothing else.

**Abstention.** If there are no alerts before τ, the result is `status: "abstained"`, returned as **200**.

**Timelines.**
- **Request:** `{"taus": [τ1, τ2, …], "precondition": {…}}` with 1–500 items, none of them null; the declaration
  is required as for a single prediction.
- **Response:** 202 with a job. Poll `GET /jobs/{jid}`.
- **Result:** `{"predictions": [envelope, …]}` in request order. Each envelope is identical to the single
  prediction at the same τ.
- **Fail-fast.** The first invalid τ fails the job with `invalid_input` and `details.index`. No partial results are
  returned.
- **Cancellation.** Deleting the session, or shutting down the server, stops the job at its next cut time.

**Job states:** `queued → running → done | failed | cancelled`. A job's `progress` is `{done, total}`, and its
`error` is `{code, message, retryable, …}`. Finished jobs expire after `job_result_ttl_s` (1 h).

### Held-out reliability bands (`confidence.heldout_reliability`)

**What a band says.** For an `ok` result, each target's top vote share falls into a fixed band:
`low` (< 0.6), `mid` (0.6–0.8) or `high` (≥ 0.8), after rounding to 6 decimals. The edges were chosen after the data
was inspected. The field then reports how often predictions in that band were correct on the **186 pre-registered
Phase 3C checkpoints**:
- `n` and `correct`;
- `accuracy`;
- `ci95`, from a scenario-cluster bootstrap with 2,000 replicates and seed 20261129;
- `scenarios_with_data`;
- `small_sample`: `true` when n < 30 or fewer than 4 scenarios contribute.

**Which checkpoints.**
- **Fold model `fold:X`** (the default `held_out` session): the 7 scenarios **other than X**. Each was predicted by
  a model that had not seen it, so the band describes the training *procedure* on other scenarios. It is not fold
  model X's own held-out score.
- **Final model:** all 8 scenarios, `kind: "procedure_all_scenarios"`, `held_out_for_this_model: false`. The final
  model has **no** held-out data, and these numbers are not its reliability.

**What a band is not.** It is empirical historical accuracy, **not a calibrated probability** and not the
probability that this prediction is correct. Intervals from 7–8 scenario clusters are approximate and can
under-cover.

**Unavailable cases.**
- **No reliability artifact:** `{"available": false, "reason": "no_reliability_artifact"}` and the warning
  `heldout_reliability_unavailable`.
- **Empty band:** that target's entry is `available: false` with reason `no_heldout_checkpoints_in_band`.
- **Invalid artifact:** it blocks model loading, so `/status` reports `ready: false` and every data or model
  endpoint answers `503 not_ready`.
- **Abstained results** have `confidence: null`.

**`GET /api/v1/model` → `reliability`.** Either the full artifact view (`available`, `reliability_sha256`, `method`,
`source`, `build_environment`, `model_files_sha256`, all 9 `tables`, `note`), or `{"available": false, …}`.
Design: `reports/stage4_7_reliability_design.md`.

### Reference overlay (ground truth, comparison only)

`GET /api/v1/reference/{scenario}` returns:
- `reference_only: true` and `labels_sha256`;
- `steps`: `[{attack, stage, case, start, end}]`;
- `checkpoints`: `[{current_action, current_stage, checkpoint, tau, step_start, next_action, next_stage}]`. These
  are the Phase 3C cut times at 25 %, 50 % and 75 % of each annotated step.

**Separation from prediction.**
- `labels.csv` is verified against the manifest before and after each read.
- It is read only by `src/backend/overlay.py`.
- Nothing from the overlay ever reaches ingestion or prediction.
- With the overlay off (the default), `labels.csv` is never opened.

## Alert types before τ (expo, Live Attack)

`GET /api/v1/sessions/{sid}/alerts?tau=<epoch seconds>&window_s=<int 10..86400>` → `{session_id, tau, window_s,
total, types: [{alert_type, source, count}], host_roles: [{host_role, count}]}`: the 8 most frequent alert types and
host roles among the session's de-duplicated alerts in `[tau − window_s, tau)`. Only alerts before τ are read. Both
query keys are required and no others are accepted (`invalid_request`); the session must be ready, as for `/activity`.

## Live cyber-range telemetry (Phase 12)

A third data source, kept apart from AIT-ADS replay and from the synthetic simulation. Events are received by a
**separate** ingest listener (`python -m src.range.ingest`; the only CyberStage process that may listen on a LAN
address), validated against `cyberstage.range.event.v1` (`src/range/schema.py`) and appended to `range/spool/`. The two
routes above only read that spool. Every response carries `"label": "LIVE CYBER-RANGE TELEMETRY"`, `"origin": "range"`
and `"ml": {"used": false, ...}`: range events are never sent to the model. `summary` is computed by CyberStage
(`"kind": "cyberstage_summary"`) and is not a sensor detection. `connection.state` is `not_running`, `waiting`, `live`
or `stale`. The ingest protocol (HMAC signing, limits, its own error codes) is in `docs/range.md`.

## Error codes (HTTP)

| Code | HTTP | When |
|---|---|---|
| `invalid_json` | 400 | Body is not valid strict JSON |
| `invalid_request` | 400 | Unknown key, wrong type, bad id, too many cut times, invalid `Content-Length`, a bad `bin_s` or too many activity bins (`details.min_bin_s`), … |
| `invalid_host` | 400 | `Host` header is not exactly `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (DNS-rebinding defence) |
| `origin_forbidden` | 403 | `Origin` header present and not exactly in `cors_origins` (every method) |
| `not_found` | 404 | No such endpoint |
| `unknown_scenario` | 404 | Scenario is not one of the 8 configured scenarios |
| `session_not_found` | 404 | No such session in this server instance |
| `job_not_found` | 404 | No such job in this server instance |
| `method_not_allowed` | 405 | Wrong method for the endpoint |
| `session_not_ready` | 409 | Session still `queued`, `loading` or `verifying` |
| `session_failed` | 409 | Session ingestion failed (`details.error`) |
| `session_expired` | 410 | Session expired; `details.recipe` reloads it |
| `session_closed` | 410 | Session deleted or cancelled; `details.recipe` reloads it |
| `session_lost_on_restart` | 410 | Session id from an earlier server instance |
| `job_expired` | 410 | Job result expired |
| `job_lost_on_restart` | 410 | Job id from an earlier server instance |
| `body_too_large` | 413 | Body over `max_body_bytes` (64 KiB) |
| `unsupported_media_type` | 415 | POST body not `application/json` |
| `invalid_input` | 422 | The predictor rejected τ (e.g. timezone-naive, epoch milliseconds, out of range) |
| `precondition_not_declared` | 422 | A prediction or timeline request without `precondition` (the model is not called) |
| `precondition_not_met` | 422 | `precondition.attack_step_in_progress` is false (the model is not called) |
| `session_limit` | 429 | `max_sessions` live sessions already exist |
| `job_queue_full` | 429 | `max_queued_jobs` jobs already queued |
| `not_ready` | 503 | Models or raw-data manifest failed verification, or the server is shutting down |
| `overlay_disabled` | 503 | Reference overlay is off |
| `range_disabled` | 503 | Live cyber-range telemetry is off, or `configs/range_ingest.yaml` is invalid (the message says which) |
| `overlay_integrity_mismatch` | 503 | `labels.csv` does not match the trusted manifest |
| `internal_error` | 500 | Unexpected error (details only in the server log and the audit log, under `request_id`) |

## Error codes (jobs)

These are returned in `GET /jobs/{jid}` → `error`, and in a failed session's `error`.

| Code | Job | Retryable | When |
|---|---|---|---|
| `raw_file_missing` | ingestion | no | A raw file or server config is missing |
| `integrity_mismatch` | ingestion | no | A raw file's size or SHA-256 differs from the manifest, or it is not a regular file inside the data root |
| `server_config_mismatch` | ingestion | no | The server config differs from the manifest |
| `read_changed_during_ingestion` | ingestion | no | The bytes the adapter read differ from the verified file |
| `line_count_mismatch` | ingestion | no | Adapter line counts differ from the manifest (backstop) |
| `adapter_input_error` | ingestion | no | Malformed raw line under `on_error: "raise"` (message names `file:line`) |
| `reload_mismatch` | ingestion | no | Reload `expect` differs (`details.differs`) |
| `invalid_input` | timeline | no | A cut time was rejected by the predictor (`details.index`) |
| `session_closed` | both | yes | Session deleted before the job finished |
| `cancelled_by_shutdown` | both | yes | Server shut down |
| `internal_error` | both | yes | Unexpected error |

## Warning codes

These are passed through verbatim in `result.warnings`, produced by the predictor:

| Code | Meaning |
|---|---|
| `no_evidence` | No usable alerts before τ: abstained |
| `stage_action_disagreement` | The predicted action implies a different stage than the stage model predicts; both are reported |
| `future_alerts_ignored` | Alerts at or after τ were ignored |
| `history_shorter_than_recency_horizon` | Input covers less than the 7200 s recency horizon |
| `secs_since_last_alert_capped` | The last alert is at or beyond the 3600 s feature cap |
| `unknown_alert_types` | Alert types outside the model vocabulary fed UNK features |
| `unmapped_hosts` | Alerts from hosts whose role has no own feature column |
| `detector_not_observed:<source>` | No alerts from that detector (`wazuh`, `suricata` or `aminer`) before τ |
| `heldout_reliability_unavailable` | No `reliability.json` for this model set: no reliability band (prediction unaffected) |

These are added by the backend in `backend_warnings` and never change `result`:

| Code | Meaning |
|---|---|
| `backend.in_sample_model` | The session uses the final model, which was trained on this scenario |
| `backend.adapter_records_skipped` | Malformed raw records were skipped at ingestion (`on_error: "skip"`) |
| `backend.tau_outside_ingested_range` | τ ≤ the first alert, or more than the 3600 s cap after the last one (informational) |

This one is added by the backend to `result.warnings` of a `refused` result (the predictor never produces it):

| Code | Meaning |
|---|---|
| `backend.insufficient_history` | Less than 7200 s of alerts before τ: refused, no model call |

## Audit and reproducibility

The audit log `logs/backend_audit.jsonl` is append-only and rotated at 50 MB, keeping 5 files.
- **Format:** each line is canonical JSON (sorted keys, no whitespace).
- **Events:** `startup`, `shutdown`, `request`, `session_state`, `job_state`, `prediction` and `reference_read`.
- **Never logged:** request bodies, IPs, alert rows and label contents.

**Replaying a prediction offline.** Each `prediction` record holds the model, the input file hashes, `tau_epoch` and
`result_sha256`, the SHA-256 of `canonical_json(result)`. To check it:
1. Verify the files against the recorded hashes.
2. Run `raw_adapter.read_raw_alerts`.
3. Run `Predictor.load(fold=…).predict(…, tau_epoch)`.

The result must have the same `result_sha256`. `tests/test_backend_predictions.py` checks this.
