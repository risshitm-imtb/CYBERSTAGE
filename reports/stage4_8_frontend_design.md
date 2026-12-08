# Stage 4.8 — Frontend Dashboard (design)

Status: **design for review; not implemented.** Base: `51da6e2` (Stage 4.7). Decisions F1–F6 were approved on
2026-12-08.

**Evidence base.** Every contract below was checked against the code at `51da6e2`:
- `src/backend/app.py`, `sessions.py`, `service.py`, `schemas.py`, `models.py`, `overlay.py`;
- `src/predict/reliability.py`;
- `docs/api.md`;
- `configs/backend.yaml`;
- `reports/stage4_6_backend_design.md`, both the committed revision 2 and the revision 1 recorded in the
  project conversation.

Facts that could not be settled from that evidence are marked **UNRESOLVED** with a recommendation (§27). They are
never silently decided.

---

## 1. Executive summary

A local, three-screen dashboard (**Replay**, **Sessions**, **Model**) for the Stage 4.6 backend. It lets an analyst:
- verify and load an AIT-ADS scenario;
- move a cut time τ across the attack;
- see what the frozen `rf_recency_v1` model predicts next, with its evidence, vote shares and descriptive held-out
  reliability band;
- optionally compare that with the reference-only ground truth.

**How it is built:**
- **Stack:** vanilla HTML, CSS and ES modules in `app/`, served by `python -m http.server` on `127.0.0.1:5173`.
  No build step, no npm packages; Geist fonts vendored.
- **Style:** the taste skill's `achromatic-ledger` (light, seed 652313805). Ink chrome on a blue-grey ground
  `#f2f4f7`, with one data hue, `#1d5fbf`, on the cut-time line and the current prediction.
- **Signature element:** the **kill-chain replay strip**. One time axis carrying:
  - alert activity per detector;
  - the cut-time line;
  - the predicted next stage at every timeline cut;
  - reference-only ground-truth bands, when the server allows them.

**A corrective backend task comes first (Phase 4.8.0).** The `/activity` endpoint was approved in Stage 4.6 but
never implemented (§3).

## 2. Project context and existing architecture

| Layer | State | Used by the dashboard |
|---|---|---|
| Prediction engine (4.4) | `Predictor.predict(alerts, tau)`; frozen | Through the API only |
| Raw adapter (4.5) | Read-once ingestion; `t < τ` causal cut | Through sessions |
| Trusted raw-data manifest (4.6.1) | SHA-256 chain to Zenodo | Hashes shown on Sessions |
| Backend (4.6.2–4.6.6) | Localhost API, 12 routes; exact Host and Origin allowlists; credential-free CORS; sessions, jobs, audit | Every screen |
| Reliability bands (4.7) | `confidence.heldout_reliability`; `/model.reliability` | Replay, Model |

**Backend facts the design relies on** (verified):

1. **The 12 routes** are listed in `docs/api.md`, and `tests/test_backend_docs.py` enforces that list.
2. **Error bodies.** Every error is `{"error": {"code", "message", "request_id", "details"?}}`.
3. **CORS headers.** `CORSMiddleware(allow_origins=cors_origins, allow_credentials=False,
   allow_methods=[GET, POST, DELETE], allow_headers=[Content-Type], max_age=600)` with **no `expose_headers`**.
   A page on another origin therefore **cannot read** `X-Request-ID` or `X-Instance-ID`. It uses `request_id`
   from bodies and `instance_id` from `/status` and session views.
4. **Origin guard.** Any `Origin` not exactly in `cors_origins` gets 403 `origin_forbidden` on every method. A
   browser sends `Origin` on cross-origin GET and POST, so the dashboard origin must be listed (§21).
5. **Host guard.** It accepts exactly `127.0.0.1:8000`, `localhost:8000` and `[::1]:8000`. The dashboard calls
   `http://127.0.0.1:8000`.
6. **Ingestion jobs report no progress** (`progress: null`). Only the session `state` moves:
   `queued → loading → verifying → ready | failed`.
7. **Timeline jobs report `progress: {done, total}`.** Results come back in request order, there are at most 500
   cut times, and one failed cut time fails the whole job (`details.index`).
8. **Expiry.** A ready session expires after 1 h without a request naming it. `GET /sessions/{sid}` refreshes it;
   `GET /jobs/{jid}` does **not**.
9. **No recipe after a restart.** A 410 `session_expired` or `session_closed` carries `details.recipe`. A 410
   `session_lost_on_restart` carries **no recipe**, only `instance_id`, `current_instance_id` and `reload`.
10. **The overlay** answers 503 `overlay_disabled` unless `evaluation_overlay: true`. That flag is `false` in the
    committed config.

## 3. Stage 4.6 omission: the `/activity` endpoint (corrective Phase 4.8.0)

### 3.1 Finding

Revision 2 of the approved Stage 4.6 design (`reports/stage4_6_backend_design.md`) specifies endpoint 9:
- §6.1 row 9: `GET /api/v1/sessions/{sid}/activity?bin_s=`, "Alert counts per bin and source, for timeline
  display", returning 200 / 409 / 410;
- §6.2: `bin_s` is an integer from 60 to 86,400, with at most 2,000 bins;
- §11 limits: `max_activity_bins: 2000`;
- §4.2 lifecycle: allowed on `ready` sessions;
- §15: scheduled for Phase 4.6.4.

**It was never implemented.** It is not in `app.py`'s routes, `docs/api.md` lists 12 endpoints, and
`test_endpoint_table_equals_the_registered_routes` asserts 12. The Phase 4.6.4 and 4.6.6 reports did not flag the
omission.

### 3.2 What the approved texts fix, and what they leave open

| Aspect | Source | Value |
|---|---|---|
| Method and path | rev 2 §6.1 | `GET /api/v1/sessions/{sid}/activity` |
| Query | rev 2 §6.2 | `bin_s`: integer 60..86400 |
| Bin cap | rev 2 §6.2, §11 | at most 2000 bins; setting `max_activity_bins: 2000` |
| Responses | rev 2 §6.1 | 200 / 409 / 410 (plus the generic 400, 404 and 503 that every session route has) |
| Session state | rev 2 §4.2 | `ready` only |
| Response body | **Not in rev 2.** Rev 1 §6.3 (superseded) had an example: `{"bin_s": 600, "t0": …, "bins": [{"t_start": …, "wazuh": 12, "suricata": 3, "aminer": 0}, …]}` | Not an approved contract: **UNRESOLVED U7**, proposed in §3.3 as a Stage 4.8 contract |
| Bad `bin_s` | rev 1 §9 | 400 `invalid_request` |
| Too many bins | rev 1 §6.2 "else 422" | rev 2 is silent: **UNRESOLVED U1** |
| `t0` alignment, bin edges, coverage | neither revision | **UNRESOLVED U2** |
| `bin_s` default | neither revision (rev 2 shows `?bin_s=` with no value) | **UNRESOLVED U3** |

### 3.3 Specification for Phase 4.8.0

The recommendations for U1–U3 and the proposed response contract (U7) are applied here. Approving this document
approves them.

- **Request:** `GET /api/v1/sessions/{sid}/activity?bin_s=<int>`.
  - `bin_s` is **required** and must match the regex `[0-9]{1,5}`, i.e. 60 ≤ `bin_s` ≤ 86400.
  - No other query keys are allowed. An unknown key, a missing or repeated `bin_s`, or a non-integer gives 400
    `invalid_request` (U3).
- **Session:** resolved with the existing `store.ready_session(sid)`. That gives:
  - 400 for a malformed id, 404 for an unknown one, 410 for an expired, closed or lost one;
  - 409 `session_not_ready` or `session_failed`;
  - and it refreshes the session's TTL, as every request naming a session does.
- **Bins** (U2), with `t_first` / `t_last` from the session's data:
  - `t0 = floor(t_first / bin_s) * bin_s`, aligned to UTC epoch multiples of `bin_s`, so bins of different sizes
    nest;
  - bin i covers the half-open interval `[t0 + i·bin_s, t0 + (i+1)·bin_s)`, the same half-open convention as the
    `t < τ` cut;
  - `n_bins = floor((t_last − t0) / bin_s) + 1`, so the last bin contains `t_last`;
  - empty bins are listed with zeros, never omitted, so the axis is continuous.
- **Too many bins** (U1): if `n_bins > max_activity_bins`, the answer is **400 `invalid_request`**, with message
  `"bin_s too small: N bins > <cap>; use bin_s >= M"` and `details: {"n_bins": N, "min_bin_s": M,
  "max_bins": <cap>}`. Here `<cap>` is the configured `max_activity_bins`: 2000 by default, possibly lower.
  - 422 stays reserved for the predictor's `invalid_input`, as `docs/api.md` documents.
  - **`M` is computed exactly, not approximated:**
    - define `n_bins(b) = floor((t_last − floor(t_first / b)·b) / b) + 1`, the exact formula above, with the
      UTC-aligned `t0` of that `b`;
    - then `M` is the smallest integer `b` in [60, 86400] for which `n_bins(b) ≤ max_activity_bins`;
    - find it by scanning `b = max(60, ceil((t_last − t_first) / max_activity_bins))`, `b + 1`, … until the
      condition holds. Alignment can add one bin, so the start value alone may fail; the scan ends after a few
      steps.
    - If no `b ≤ 86400` satisfies it (a span over about 5.5 years at a 2,000-bin cap, which is impossible for
      AIT-ADS), `details.min_bin_s` is `null`.
  - The client avoids this case anyway by computing the bin size itself (§12).
- **Response 200: a new Stage 4.8 contract that needs explicit approval (U7).**
  - Revision 2 of the Stage 4.6 design establishes the path, `bin_s`, the 2,000-bin cap, the ready-only rule and
    the 200 / 409 / 410 statuses. It contains **no response body**.
  - The structure below **inherits** revision 1's example: `bin_s`, `t0`, and `bins[]` of
    `{t_start, wazuh, suricata, aminer}`. Revision 1 is superseded, so that structure is not an approved
    contract by itself.
  - Stage 4.8 **adds** three fields: `session_id`, `n_bins` and `sources`. It also adds the bin semantics (U2),
    the empty-session form, and the 400 details (U1).
  - Approving this document approves the whole response as the endpoint's contract.

  Example (values illustrative):

  ```json
  {"session_id": "…", "bin_s": 300, "t0": 1642992900.0, "n_bins": 1149,
   "sources": ["wazuh", "suricata", "aminer"],
   "bins": [{"t_start": 1642992900.0, "wazuh": 12, "suricata": 3, "aminer": 0}, …]}
  ```

  `sources` is the constant `src.sequence.bins.SOURCES`, which is `("wazuh", "suricata", "aminer")`.
  - Counts are ints, `t0` and `t_start` are floats in epoch seconds, and `bins` is sorted by `t_start`.
  - An empty session (`alerts == 0`) returns `t0: null, n_bins: 0, bins: []`.
- **What it counts:** the session's immutable 4-column alert frame `session.alerts`, whose columns are
  `("t", "source", "alert_type", "host_role")`:
  - this is `raw_adapter.PREDICTOR_COLUMNS` (`src/predict/raw_adapter.py:34`), equal to
    `predictor.REQUIRED_COLUMNS`, and stored by `service.ingest`;
  - the endpoint **reads only `t` and `source`**, and returns nothing from `alert_type` or `host_role`;
  - the frame is already de-duplicated: paired fast.log mirrors removed, unpaired ones and content duplicates
    kept, exactly the alerts the predictor sees.
- **What it never exposes:** IPs, alert types or rows.
- **Pipeline impact: none.** It reads `session.alerts` under the store lock, takes a reference, then computes
  outside the lock. It does not touch ingestion, prediction, the worker slot or the audit schema. One `request`
  audit event is written, as for every route.
- **Cost:** `numpy.floor_divide` plus `bincount` over at most 570k rows: milliseconds. It runs inline in the
  handler, not in the worker slot.
- **Settings:** add `sessions.max_activity_bins: 2000` to `configs/backend.yaml` and `settings.py`:
  - default 2000, strict validation in the range **1..2000**;
  - the setting can lower the cap but never raise it above the approved 2,000 (rev 2 §6.2, §11);
  - this follows the existing `max_taus_per_timeline` pattern, which is likewise capped at its approved 500;
  - `backend.yaml` is not hash-pinned.

### 3.4 Phase 4.8.0 tests and docs

- **Tests:** new tests in `tests/test_backend_activity.py`:
  - the bins exactly equal an independent `numpy.histogram` over the frame, per source;
  - the sum over bins equals `data.alerts`;
  - per source, the sums equal `alerts_by_source`;
  - `t0` alignment, a half-open edge (an alert exactly on an edge lands in the later bin), and `t_last` in the
    last bin;
  - an empty session; `bin_s` at 59, 60, 86400 and 86401; missing, repeated, non-integer and unknown keys;
  - too many bins, with the exact `details`: `min_bin_s` must equal a brute-force scan of every `b` from 60
    to 86400 under the §3.3 `n_bins(b)` formula, including a span where UTC alignment makes the start value fail;
  - 409, 410 and 404;
  - the TTL is refreshed;
  - no IPv4 string anywhere in the response;
  - the real russellmitchell scenario at `bin_s = 300`;
  - the hardening scan (`test_backend_hardening.py`) extended to call the endpoint.
- **Existing tests that change:**
  - `test_backend_docs.py`: the route count goes from 12 to 13. The error-code test should need no change, since
    the endpoint emits no new code; verify that.
  - `test_backend_units.py`: the new settings key.
- **Docs:**
  - `docs/api.md`: endpoint row, request and response, the bin semantics, the 400 cases, and a "Stage 4.6
    omission, corrected in 4.8.0" note;
  - `reports/stage4_6_backend_design.md` keeps its text; this document records the correction.

## 4. Objectives and non-goals

**Objectives:**
1. Answer, for any cut time τ in a verified scenario: "what does the model expect next, and how much should I trust
   it?". Show the prediction with its evidence, vote shares, warnings and reliability band, and keep the
   precondition visible.
2. Make every limitation visible where it applies:
   - the in-sample final model;
   - vote share is not a probability;
   - small reliability samples;
   - unknown alert types and unmapped hosts;
   - abstention;
   - predictions outside attack steps.
3. Produce screens that can go straight into the academic report: deterministic, ink-led, legible at 1440 px.

**Non-goals (version 1):**
- authentication, uploads, editing, user accounts;
- remote access, and any server other than `127.0.0.1`;
- new models or any change to prediction semantics;
- client-side prediction;
- any screen beyond Replay, Sessions and Model;
- charts of training metrics;
- dark theme;
- a build pipeline, npm packages, frameworks;
- live streaming of alerts;
- editing the ground truth.

## 5. Technology stack and rationale

| Choice | Why |
|---|---|
| Vanilla HTML, CSS and ES modules, no build | No new dependencies (CLAUDE.md requires approval for installs); auditable; runs from static files. |
| `python -m http.server 5173 -d app -b 127.0.0.1` | Already available in the `cyberstage` environment. **`-b 127.0.0.1` is required**: without it `http.server` binds `0.0.0.0` and exposes the dashboard to the local network, breaking the localhost-only rule. This adds one flag to the approved F2 command without changing its intent. |
| Taste skill `app.css` and `charts.js` (copied into `app/vendor/`) | A neutral base that already implements the app-screen rules. Its licence must be checked first (**UNRESOLVED U4**). |
| Geist and Geist Mono, vendored (F3) | No outside request at runtime. SIL Open Font License 1.1, so the licence travels with the files. |
| `node --test` (Node 24, built in) | Unit tests with no packages. |
| The taste skill's lint and inspect (Node and Chrome, both installed) | Visual and house-rule checks at 1440, 768 and 390 px. |

## 6. Application architecture and directory structure

```
app/
  index.html               shell: top bar, three views, <noscript> note, font preloads
  styles/tokens.css         achromatic-ledger tokens (+ ground #f2f4f7), @font-face
  styles/app.css            screen styles (built on vendor/app.css)
  js/main.js                boot: config, /status, hash router, view mount/unmount
  js/config.js              API_BASE = "http://127.0.0.1:8000/api/v1"; poll intervals; limits mirrored from the API
  js/api.js                 the ONLY module that calls fetch: typed request functions, error normalisation (§17)
  js/store.js               in-memory state + localStorage recipes (§9.4); no DOM
  js/model/                 pure data shaping, no DOM (unit-tested):
      activity.js            bin-size ladder, lane scales
      timeline.js            τ grid, stage strip runs
      prediction.js          envelope → view model
      reliability.js         band rows and wording
      format.js              number, time and hash formatting
      errors.js              error code → UI action table
  js/views/                 DOM only, from view models:
      replay.js, sessions.js, model.js
  js/components/
      strip.js (kill-chain replay strip)
      voteshares.js, reliability-card.js, evidence.js, warnings.js, state.js (loading / empty / error frames)
  vendor/app.css, vendor/charts.js   (taste skill, licence per U4)
  fonts/Geist[wght].woff2, fonts/GeistMono[wght].woff2, fonts/OFL.txt
  test/*.test.mjs           node --test unit tests
  test/fixtures/*.json      API responses recorded from the real backend (§22)
```

- **One-way data flow:** `api.js → store.js → model/* → views/*`.
- **Views never call `fetch`, and `model/*` never touches the DOM.** This is the separation of shaping from
  presentation that §6 of the request requires.
- **Static only.** No inline `<script>` with data; the page loads no remote resource.

## 7. Navigation and screen hierarchy

**Shell.** The skill's "No sidebar" shell, as the sheet deals it:
- a 48 px top bar on the page ground over a centred 1152 px column;
- the product mark and name ("Next-stage replay") on the column's left edge;
- three text links: **Replay · Sessions · Model**;
- on the right, the server state: a 6 px dot plus "Server ready", "Not ready", "Unreachable" or "Restarted".

**Routes (hash router):**

| Route | Shows |
|---|---|
| `#/sessions` (default when there is no session) | Sessions screen |
| `#/replay/<sid>` | Replay screen |
| `#/model` | Model screen |

- `<sid>` must match `^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{22}$` before any request is made.
- **Restarts.** `/status` is polled every 30 s while the page is visible. A changed `instance_id` marks every held
  session as lost on restart, and the top bar shows "Restarted".

## 8. Replay screen (`#/replay/<sid>`)

**The question:** "At this cut time, what does the model expect the attacker to do next, and how far can I trust
it?"

**The finding line** sits under the title and is computed from the prediction, e.g. "At 04:18 UTC the held-out
model expects *service_scans* next (vote share 0.88, high band)".

**Blocks, top to bottom, 1440×900:**

1. **Title row.**
   - h1: the scenario name (24/700).
   - Subline (14 grey): the model key ("held-out model fold:russellmitchell", or "final model, in-sample"), the
     alert count and the UTC span.
   - Right side:
     - the cut-time readout (Geist Mono 14, e.g. "τ 2022-01-24 04:18:10 UTC");
     - **Predict at τ**, the primary button (near-black);
     - **Run timeline**, a secondary button;
     - an overflow menu with "Session details" (→ Sessions).
2. **Kill-chain replay strip** (§11): full width (1152), about 260 px tall.
3. **Two-column row** (8 + 4 columns, §19):
   - **Left (764 px): Prediction at τ.**
     - **Next action** as the screen's largest figure (30/500).
     - **Next stage** at 24/400 beside it.
     - **Vote share** (`Charts.barList`, thin): the top class in ink, the others grey. The full distribution is
       shown, at most 8 rows.
     - **Reliability card** (§15).
     - The `consistency` line, e.g. "Predicted action implies stage EXECUTION; the stage model agrees".
   - **Right (376 px): Evidence and warnings.**
     - The `evidence` fields as key–value rows. Missing values (`null`) show as a grey dash.
     - Then the predictor warnings, followed by the backend warnings, each with its code in Geist Mono 12 and its
       message. In-sample and skipped-records warnings come first.

**Precondition note.** It appears **once** under the strip, in 12 px grey with a 1px rule above, with the
predictor's exact text: "Assumes an attack step is already in progress … not an attack detector".

**Main job, one click from the first screen.** Move τ, then **Predict at τ**. Dragging or keyboard-stepping τ
issues a debounced single prediction (§12).

## 9. Sessions screen (`#/sessions`)

**The question:** "Which verified scenario am I investigating, and is it ready?"

1. **Title row.**
   - h1: "Sessions".
   - Subline: "Raw-data manifest `eb49c5db…` verified at server start", from `/status.raw_data_manifest`.
   - Right side: the server instance and the session count against its limit ("2 of 4").
2. **Scenarios table** (8 rows, from `GET /scenarios`):

   | Column | Content |
   |---|---|
   | Scenario | Its name |
   | Wazuh lines | `files[<sc>_wazuh.json].lines` |
   | AMiner lines | `files[<sc>_aminer.json].lines` |
   | Files | "3 of 3 present" from `present` |
   | Wazuh SHA-256 | First 12 hex characters in Geist Mono, with a copy action |
   | Action | **Start** button |

   **Start** opens an inline row form:
   - a **Model** segmented control: "Held-out (default)" or "Final: in-sample";
   - **On malformed lines**: "Stop (default)" or "Skip and report";
   - **Start session**.

   Choosing Final shows a one-line in-sample warning before the session is started.
3. **Live sessions** (from `GET /sessions` plus the store). For each session:
   - scenario, model key, state with a pill (`queued`, `loading`, `verifying`, `ready`, `failed`), created time,
     expiry;
   - actions: **Open replay** (ready only) and **Delete**.

   While a session is loading, its row shows "Verifying hashes and reading raw files…" with elapsed seconds. There
   is no percentage, because ingestion reports no progress (§2.6).

   When a session is ready, an expandable row shows:
   - its `integrity.files`: SHA-256 (mono), bytes, lines, "verified before read ✓", "verified during read ✓";
   - the ingestion report: rejected count, and stats such as `dropped_fast_mirror`, `unpaired_fast` and
     `content_dups`.

   **Failed sessions** show `error.code`, its message and `retryable`. **Retry** (when `retryable`) and
   **Start again** both re-POST the recipe.
4. **Ended sessions**, the 50 most recent tombstones, show state, reason and ended time, with **Reload**, which
   POSTs `recipe` including its `expect`.

### 9.4 Recipes kept in the browser
- **Why:** a 410 `session_lost_on_restart` carries no recipe (§2.9).
- **What:** on every session view received, the store saves `{session_id, recipe}` in `localStorage` under the
  key `nsr.recipes.v1`.
  - At most 20 entries, oldest dropped first.
  - Only the recipe, which holds no IPs, alerts or labels.
  - Every access is wrapped in `try`/`catch`, and the dashboard works without storage.
- **Reload after a restart** uses the stored recipe. A recipe without `expect` reloads unverified, and the screen
  says so.

## 10. Model screen (`#/model`)

**The question:** "What model is this, and how reliable has its training procedure been on held-out scenarios?"

1. **Title row.**
   - h1: "Model `rf_recency_v1`".
   - Subline: "verified · training commit `1bb9de0` · 9 models (final + 8 held-out folds)".
2. **Precondition and vote-share note:** the exact `precondition` and `vote_share_note` texts.
3. **Classes:** next_action has 8 classes, next_stage 5, from `classes`.
4. **Reliability tables** (§15), from `GET /model` → `reliability`.
   - A segmented control picks the table: "Final (procedure, all 8)" or one of the 8 `fold:<sc>` tables.
   - Per target, a 3-row table:

     | Band | n | Correct | Accuracy | 95 % interval | Scenarios | Flag |
     |---|---|---|---|---|---|---|

   - A caption shows the method in one line: `method.interval`, `replicates`, `seed`, and the
     `bands_chosen_after_inspection` disclosure.
   - The selected table's `kind` is shown in words. For `final`: "Procedure-level: the final model has no held-out
     data."
5. **Provenance:**
   - `reliability_sha256`, `source.sha256` and `model_files_sha256`, shortened to 12 hex characters in mono, with
     copy actions;
   - `build_environment`;
   - the model card path as text: `models/rf_recency_v1/MODEL_CARD.md` (there is no endpoint that serves it).

**When there is no artifact** (`reliability.available: false`): "No reliability artifact for this model set:
predictions carry no reliability band." The tables are not drawn.

## 11. Kill-chain replay strip

One SVG on one shared x-axis (UTC time) spanning the session from `t0` to `t0 + n_bins·bin_s`.

**Lanes, top to bottom** (lane heights at 1440 px):

| Lane | Height | Content | Encoding |
|---|---|---|---|
| Reference steps (only when the overlay is on, §16) | 28 | One band per labelled step | Grey fill at `--chart-span` with a 1px grey edge; the label inside if it fits, otherwise in a tooltip. Lane title: "Reference only (ground truth)" |
| Predicted next stage | 28 | The latest timeline job's results: runs of equal `prediction.next_stage` between consecutive cut times | Ink segments, with the stage code (`RECON`, `IA`, `CA`, `EXE`, `PE`, `END`) inside. Abstained cut times are a gap with a grey 1px baseline. The run containing τ takes the **one hue**. Lane title: "Predicted next stage (model output at each cut)" |
| Wazuh, Suricata, AMiner | 3 × 48 | `/activity` counts per bin | Square columns in ink. **Each lane has its own linear y-scale**, with its maximum labelled (e.g. "max 4,812 per 5 min") because counts differ by 100×. No log scale. Zero bins draw nothing. |
| Time axis | 24 | UTC ticks | 4–8 labels on one step (e.g. every 12 h, "24 Jan 00:00"); never rotated |

**The cut-time line** is a 1px vertical line in **`#1d5fbf`** through every lane. A 10 px handle sits on the axis
lane, and the τ readout is in the title row.

**Colour budget:** the hue appears only on the τ line, its handle and the stage run at τ. That is far under 1 % of
pixels, as the style requires. Everything else is ink or grey.

**Implementation:**
- `js/components/strip.js`, built on `vendor/charts.js` conventions: its `ticks()` and `Charts.fmt`, and the
  `--grid` / `--chart-*` tokens.
- It adds lane composition; it does not write new axis code. This follows the skill's "use the helper, then extend
  it" rule.
- It has `role="img"` with an `aria-label` that summarises the lanes and τ, plus the slider described in §20.

**Honesty rules:**
- **Predictions outside attack steps.** The predicted-stage lane shows what the model outputs at every cut, even
  where the precondition is false. The lane title says "model output at each cut", and §8's precondition note
  sits directly under the strip.
- **No interpolation** between cut times. Runs end at the next cut time, never a smoothed curve.
- **Uncomputed spans stay empty.** A part of the span the timeline did not cover is blank, labelled "not computed".

## 12. Timeline interaction and cut-time semantics

**What τ means.** τ is UTC epoch seconds. A prediction at τ uses alerts with `t < τ` (the predictor's half-open
cut).
- The strip shows τ at its exact x.
- Activity bins are `[t_start, t_start + bin_s)`, so the bin containing τ may include alerts at or after τ. The
  readout says so: "bin contains alerts after τ: they are not used".
- The prediction's `evidence.ignored_future_alerts` gives the exact count of excluded alerts.

**Choosing a bin size.** `bin_s` is the smallest value in the ladder
`[60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400]` that satisfies:
- at most `max_activity_bins` (2000) bins over the span; and
- at most one bin per CSS pixel of plot width (`n_bins ≤ plot width`, about 1,100 px at 1440).

For russellmitchell's full span (`t_last − t_first` = 344,520 s):
- **The API** accepts any integer `bin_s` from 60 to 86,400 that keeps `n_bins ≤ 2000`, i.e. about 173 s or
  more for this span (exactly `M` of §3.3).
- **The ladder's** finest value that satisfies the 2,000-bin cap is **300 s**.
- **At 1440 px**, the one-bin-per-CSS-pixel rule (about 1,100 px of plot, so at least 313 s) selects **600 s**.
  300 s is used only where the plot is at least about 1,150 px wide.
- **Zoom is visual only** (CSS transform of the SVG) at this resolution, because the approved contract has no
  `from`/`to` window (**UNRESOLVED U5**).

**Moving τ:**
- drag the handle, or click anywhere in the strip; τ snaps to whole seconds;
- keyboard (§20): ← / → move by one bin, Shift+← / Shift+→ by 10 bins, Home / End jump to `t_first` / just after
  `t_last`.

**Single predictions:**
- on pointer-up or keyboard input, after 250 ms of quiet, one `POST /predictions {tau}`;
- **at most one in flight**; a newer τ queues and replaces any queued one;
- each response is tagged with a sequence number, and stale responses are dropped;
- the server serialises predictions in its one worker slot, so this keeps the dashboard from flooding it.
- Each prediction takes 70–250 ms. During an ingestion (up to 20 s on wilson) predictions wait for the worker
  slot, and the panel shows "Waiting for the server's worker" after 1 s.

**Timelines** ("Run timeline"):
- **Cut-time grid:** `N = min(200, max_taus_per_timeline)` evenly spaced cut times over the visible span, rounded
  to whole seconds and deduplicated, sent in ascending order.
  - The grid starts at `t_first + 1` s, so its first cut is not an abstention by construction.
- **Polling:** `GET /jobs/{jid}` every 1 s, backing off to 2 s after 30 s, paused while the tab is hidden, and
  every 10th poll also `GET /sessions/{sid}` to keep the session alive.
- **Progress:** the strip's stage lane fills as `done / total`, from `job.progress`, and a text "120 / 200".
- **Cancel:** there is no endpoint that cancels a job, so the dashboard offers "Stop waiting", which stops polling
  and discards the result. The server job finishes anyway. Deleting the session is the only server-side cancel,
  and the UI explains that.
- **Failure:** `invalid_input` with `details.index` names the cut time. Other failures show `error.code` and
  message, with **Retry** when the error is `retryable`.

**Checkpoint cut times from the overlay** are allowed, as in Phase 3C: when the overlay is on, a "Use reference
checkpoints" option sends `reference.checkpoints[*].tau`. These are cut times only, never features (§16).

## 13. Dataset-to-endpoint mapping

| Screen element | Endpoint | Field(s) |
|---|---|---|
| Server state, instance | `GET /status` | `ready`, `instance_id`, `models.error`, `raw_data_manifest`, `sessions`, `jobs`, `worker_busy` |
| Scenarios table | `GET /scenarios` | `scenarios[].scenario`, `files.{name}.sha256/bytes/lines/present`, `raw_data_manifest_sha256` |
| Start or reload a session | `POST /sessions` | Body: `{scenario, model, on_error[, expect]}`; 202 returns the session view |
| Session list and tombstones | `GET /sessions` | `sessions[]` (view without `ingestion`), `tombstones[]` |
| Session detail, integrity, data span | `GET /sessions/{sid}` | `state`, `recipe`, `model`, `integrity`, `data.{t_first,t_last,alerts,alerts_by_source}`, `ingestion.report`, `error`, `expires_utc` |
| Ingestion and timeline status | `GET /jobs/{jid}` | `state`, `progress`, `result`, `error` |
| Activity lanes | `GET /sessions/{sid}/activity?bin_s=` (Phase 4.8.0) | `t0`, `bin_s`, `bins[].{t_start,wazuh,suricata,aminer}` |
| Prediction panel | `POST /sessions/{sid}/predictions` | `result.{status,prediction,distribution,confidence,evidence,warnings,consistency,precondition,tau_utc,tau_epoch,model}`, `model_selection`, `inputs`, `backend_warnings`, `request_id` |
| Predicted-stage lane | `POST /sessions/{sid}/timelines`, then `GET /jobs/{jid}` | `result.predictions[i].result.{status,prediction.next_stage,tau_epoch}` |
| Reliability card | (inside the prediction) | `result.confidence.heldout_reliability` |
| Model screen | `GET /model` | `model_id`, `status`, `training_commit`, `targets`, `classes`, `models`, `precondition`, `vote_share_note`, `model_card`, `reliability` |
| Reference lane | `GET /reference/{scenario}` | `reference_only`, `labels_sha256`, `steps[]`, `checkpoints[]` (or 503 `overlay_disabled`) |
| Delete | `DELETE /sessions/{sid}` | `{session_id, state}` |

## 14. API integration contract

All requests go through `js/api.js`:
- **Base and options:** base `http://127.0.0.1:8000/api/v1`; `fetch` with `mode: "cors"`,
  `credentials: "omit"`, `cache: "no-store"`.
- **POST** sends `Content-Type: application/json` and a body from `JSON.stringify`. No other headers are sent,
  because the CORS allowlist only permits `Content-Type`.
- **Timeouts** (`AbortController`):
  - 10 s on GETs;
  - 30 s on prediction POSTs, longer than the worst-case wait for an ingestion holding the worker slot.
- **Results** are `{ok: true, data}` or `{ok: false, status, code, message, requestId, details}`. A network
  failure is `{ok: false, status: 0, code: "unreachable"}`, a client-side code that the error table maps (§17).
- **Body limit.** Requests never exceed the 64 KiB limit; the largest is a 200-cut timeline of about 4 KB.
- **Numbers** go out as JSON numbers. τ is always sent as epoch seconds, never as an ISO string, to avoid
  time-zone bugs.
- **Request ids** come from `error.request_id` and `envelope.request_id`, since headers are not readable (§2.3).
  They are shown in error frames so an audit log line can be found.

**Function surface:**
- `getStatus()`, `getModel()`, `getScenarios()`, `listSessions()`, `getSession(sid)`
- `createSession(recipe)`, `deleteSession(sid)`
- `predict(sid, tau)`, `startTimeline(sid, taus)`, `getJob(jid)`
- `getActivity(sid, binS)`, `getReference(scenario)`

## 15. Reliability presentation and limitations

**Reliability card** (Replay), per target: a single sentence built from `heldout_reliability[t]`. For a fold
model:

> **High band (vote share ≥ 0.8).** On the 7 scenarios other than russellmitchell, predictions in this band were
> correct **52 of 62** times (0.839), 95 % scenario-bootstrap interval **0.773–0.940**. Historical accuracy, not
> a probability.

(These are the committed artifact's real values for `fold:russellmitchell`, next_action, high band:
n 62, correct 52, accuracy 0.83871, ci95 [0.772727, 0.94].)

- **Required on every display:** `n`, `correct`, the accuracy and the interval. They are never hidden, never
  replaced by a gauge, a ring or a percentage-as-confidence.
- **Final model:** the sentence starts "Procedure-level, all 8 scenarios (the final model has no held-out data):"
  and the word "held-out" never describes it.
- **`small_sample: true`:** a pale warning pill "Small sample (n = 21, 4 scenarios)". The numbers still show.
- **`ci95: null`:** "interval not computed (too few non-empty bootstrap replicates)", taken from `ci_note`.
- **Target `available: false`:** "No held-out checkpoints in this band".
- **`heldout_reliability.available: false`:** "No reliability artifact: predictions carry no band", together with
  the `heldout_reliability_unavailable` warning.
- **Vote share** is labelled "vote share", never "probability" or "confidence %". The predictor's
  `vote_share_note` appears in a tooltip on the label.

## 16. Ground-truth overlay isolation

**Loading:**
- `GET /reference/{scenario}` is requested **only** after `/status` shows the server is ready, and only to draw
  the reference lane.
- A 503 `overlay_disabled` hides the lane, and the strip's legend says "Reference overlay off (server setting)".

**Isolation rules, enforced by code structure and tests:**
- **Separate code paths.** Reference data lives only in `store.reference[scenario]`. Only
  `components/strip.js` (the reference lane) and the "Use reference checkpoints" option read it.
- **Never in the prediction panel.** `model/prediction.js`, `views/replay.js`'s prediction panel and `api.predict`
  never receive it. A unit test feeds a full reference object into the store and asserts that the prediction view
  model is byte-identical with and without it. An import-graph test asserts that `model/prediction.js` and
  `components/voteshares.js`, `reliability-card.js` and `evidence.js` never import the reference store.
- **No "correct / incorrect" marks.** The dashboard never compares a prediction with the reference. The lane
  shows the steps; the analyst compares.
- **Labelled everywhere it appears:** "Reference only (ground truth)", grey only, never the data hue.

## 17. Error, loading, empty and unavailable states

| Code(s) | Where | UI |
|---|---|---|
| `unreachable` (client) | Any request | Top bar shows "Server unreachable at 127.0.0.1:8000"; the block keeps its frame and gets a one-line error with **Retry**; the last good data stays visible with "last updated HH:MM" |
| `not_ready` (503) | Any | "Server not ready: <message>" in the top bar; data blocks show their frames with a "server not ready" sentence |
| `origin_forbidden` (403), `invalid_host` (400) | Any | Setup error frame: "The backend does not allow this page's origin. Add `http://127.0.0.1:5173` to `cors_origins`", with a link to the README section |
| `session_not_found` (404), `invalid_request` (400 on an id) | Replay route | "No such session in this server instance", with a link to Sessions |
| `session_expired`, `session_closed` (410) | Replay, Sessions | "Session ended (<state> at <ended_utc>)" with **Reload**, which POSTs `details.recipe` |
| `session_lost_on_restart`, `job_lost_on_restart` (410) | Replay, Sessions | "The server restarted", with **Reload** using the stored recipe (§9.4); without a stored recipe, **Start again** from Sessions |
| `job_expired` (410) | Timeline | "Timeline results expired", with **Run again** |
| `session_not_ready` (409) | Replay | The strip and panel keep their frames; "Session is <state>…" with the elapsed time; polling continues |
| `session_failed` (409) | Replay | `details.error.code` and message, with a link to Sessions |
| `session_limit`, `job_queue_full` (429) | Sessions, Replay | "Server limit reached (<message>)"; **Delete a session** link or **Try again** |
| `invalid_input` (422) | Prediction | The predictor's message under the τ readout |
| `overlay_disabled`, `overlay_integrity_mismatch` (503) | Reference lane | Lane hidden; legend note. On a mismatch: "Reference data failed verification", never drawn |
| `internal_error` (500) | Any | "Server error. Request id <id>" with **Retry** |
| `unknown_scenario` (404) | Start | Should not happen from the UI; shown as a frame error |
| `body_too_large`, `unsupported_media_type`, `method_not_allowed`, `not_found` | — | Programming errors: a frame error with the code and request id |

**Domain states:**
- **Abstained** (`status: "abstained"`): the panel keeps its layout and shows "No prediction: no usable alerts
  before τ (`no_evidence`)". Vote shares and reliability show their empty frames with that sentence; nothing is
  drawn as zero.
- **Unknown alert types and unmapped hosts:** their warnings sit at the top of the warnings list, with the
  evidence counts `unknown_type_alerts` / `unknown_type_fraction` and `unmapped_role_alerts`.
- **Detector not observed:** each `detector_not_observed:<source>` warning also dims that detector's lane title
  with "no alerts before τ".

**Loading.** The final layout appears at once, with each value replaced by a flat grey bar at its real size. There
is no shimmer and no layout shift. A refresh keeps the old values and updates the freshness stamp.

**Empty.** A session with 0 alerts shows the activity lanes with the line "0 alerts in this scenario" and no
bars. A session with no timeline yet shows the stage lane with "Run timeline to see the model's output across the
span".

## 18. Responsive layout

| Width | Shell | Replay | Sessions | Model |
|---|---|---|---|---|
| 1440 (desktop) | 48 px bar; 1152 px column centred (144 px gutters) | Strip 1152 × about 260; row 764 + 12 + 376 | Scenarios table full width; sessions list 764 + rail 376 for the selected session's integrity | Tables 2 × 570 (targets side by side) |
| 768 (tablet) | Column 720 (24 px margins); links stay | Strip 720 wide, lane titles above their lanes; panel and evidence stack | Table keeps scenario, files, action; hashes move to a subline | Targets stack |
| 390 (phone) | Bar with mark, server dot and a menu button (sheet with the 3 links); column 358 (16 px margins) | Strip 358 wide, 3–4 x labels, lanes 32 px; τ readout under the strip; prediction then evidence; buttons full width | Tables become two-line rows; Start opens a bottom sheet | Each band one row: band and accuracy on line 1, n, interval and scenarios on line 2 |

There is no horizontal page scroll at any width. Touch targets are at least 44 px on the phone.

## 19. Design tokens, typography, spacing, grid

**Tokens.** The achromatic-ledger sheet (seed 652313805) as dealt, with one change: the face, a ground
`#f2f4f7`.

```css
:root{--ground:#f2f4f7;--surface:#ffffff;--raised:#eeeeee;--border:#e6e6e6;--rule:#f0f0f0;--control:#d4d4d4;
--text:#0a0a0a;--muted:#6b6b6b;--accent:#141414;--positive:#2e7d32;--negative:#c4242a;--warning:#92400e;
--chart-1:#141414;--chart-2:#8a8a8a;--chart-3:#1d5fbf;--grid:#e5e5e5;--chart-span:0.06;
--pill-neutral-bg:#eeeeee;--pill-neutral-ink:#3d3d3d;--pill-warning-bg:#fffbeb;--pill-warning-ink:#92400e;
--pill-negative-bg:#ffedea;--pill-negative-ink:#831c1e;--pill-positive-bg:#dcfae5;--pill-positive-ink:#04250e;
--radius-card:8px;--radius-control:6px;--row-height:44px;--gap:12px;--pad:24px;--control-height:36px;
--fs-title:24px;--fs-section:16px;--fs-kpi:30px;--fs-body:14px;--fs-small:12px;
--font:"Geist",system-ui,sans-serif;--mono:"Geist Mono",ui-monospace,monospace}
```

**Typography:**
- Geist 400/500/700 from one variable file; Geist Mono 400/500 for IDs, hashes and the τ readout only.
- 700 only on the scenario h1 (the sheet allows 700 for one job).
- Every figure uses `tabular-nums`; numbers in tables are right-aligned.
- The predicted next action at 30 px is the largest figure on the screen and answers the title row's question.

**Grid at 1440:**
- 12 columns × 85 px + 11 gaps × 12 px = 1020 + 132 = **1152** ✓.
- Prediction panel: 8 columns = 8 × 85 + 7 × 12 = **764**.
- Evidence panel: 4 columns = 4 × 85 + 3 × 12 = **376**.
- 764 + 12 + 376 = **1152** ✓, so both panels share the strip's edges.
- Model targets: 6 + 6 columns = 570 + 12 + 570 = **1152** ✓.

**Spacing.** One gap value, 12 px, horizontally and vertically. Card padding 24. Sections 48 px apart. 1px borders
`--border`, no shadows at rest, radius 8 / 6.

## 20. Accessibility and keyboard

- **Contrast.** Every text tier is at least 4.5:1 on its surface (`--muted` `#6b6b6b` on white and on `#f2f4f7`).
  The hue `#1d5fbf` is a mark, not text; it is ≥ 3:1 on white.
- **The τ handle** is a focusable `role="slider"`:
  - `aria-valuemin` / `aria-valuemax` = the span, `aria-valuenow` = τ (epoch);
  - `aria-valuetext` = "24 January 2022, 04:18:10 UTC";
  - the keys of §12.
- **Charts** carry `role="img"` and an `aria-label` that states what they show, and each lane has a visually
  hidden table of its data for screen readers.
- **Live regions** (polite) announce prediction results and job completion; errors use `role="alert"` inside their
  frame.
- **Focus.** A visible 2px ink focus ring. Tab order follows the reading order. The phone menu sheet traps focus
  and closes on Escape.
- **Not colour alone.** Stage runs carry text codes; reference bands carry a label; warnings carry codes.
- **Motion.** None beyond press, hover and focus feedback (app-screen rule); `prefers-reduced-motion` needs no
  change.

## 21. Local development and CORS configuration

1. Phase 4.8.1 adds one line to `configs/backend.yaml`: `cors_origins: [http://127.0.0.1:5173]`. The existing
   settings validator accepts exactly this form.
2. Start the backend: `/opt/miniconda3/envs/cyberstage/bin/python -m src.backend` (port 8000, loopback).
3. Start the dashboard: `/opt/miniconda3/envs/cyberstage/bin/python -m http.server 5173 -d app -b 127.0.0.1`.
4. Open **`http://127.0.0.1:5173`** exactly. `http://localhost:5173` is a different origin and gets 403
   `origin_forbidden`.
5. Stop either one with Ctrl+C. The backend cancels its jobs and audits the shutdown, and the dashboard shows
   "Server unreachable" until it is back.
6. **Optional overlay:** set `evaluation_overlay: true` in `configs/backend.yaml` and restart the backend.

**Security and preservation:**
- the Host and Origin guards are unchanged;
- only one exact loopback origin is added;
- there are no credentials;
- the static server serves only `app/`;
- no `0.0.0.0` bind.

## 22. Testing strategy

| Level | What | How |
|---|---|---|
| Backend (4.8.0) | `/activity` | pytest, §3.4 |
| Unit (JS) | `model/*.js`: bin-size ladder; τ grid (count, ascending, deduplicated, `t_first + 1`); stage runs (gaps at abstentions, no interpolation); envelope view model (abstained, warnings ordering, missing values as dashes); reliability wording for fold, final, small-sample, `ci95` null, target unavailable and artifact unavailable, asserting "probability" never appears except in "not a probability"; formatting; error table covers every code in `docs/api.md` | `node --test app/test` |
| Contract | The JS view models applied to **recorded real responses** in `app/test/fixtures/`. A pytest (`tests/test_frontend_fixtures.py`) re-creates every fixture from the live backend (TestClient, synthetic tree plus the real models) and asserts that each fixture's **key structure** still matches. Volatile values (ids, timestamps) are normalised, so an API change breaks a test. | pytest + node |
| Isolation | Reference never reaches prediction (§16); import-graph test over `app/js` | node |
| Visual and house rules | `agylite design taste lint --app app` and `agylite design taste inspect --app` at 1440, 768 and 390 | A **fixture mode** (`?fixtures=1`) makes `api.js` read `app/test/fixtures/` instead of the network, so screenshots are deterministic and need no backend. It is enabled only by that query flag, and shows a "Fixture data" pill in the top bar. |
| Manual end-to-end | Real backend and real scenario (russellmitchell): start a session, predict, run a timeline, restart the backend (410 then Reload), delete | Checklist in the Phase 4.8.4 report |
| Regression | The full pytest suite stays green; the backend opt-in runs are not needed (no prediction code changes) | pytest |

## 23. Inspector requirements and acceptance criteria (whole stage)

1. **Inspector:** `agylite design taste inspect --app` reports **0 FAIL** at 1440, 768 and 390 on all three
   screens, in fixture mode with realistic data. Every WARN is either fixed or defended in one sentence in the
   report. Monospace use is limited to IDs, hashes and the τ readout, as the sheet allows.
2. **Lint:** `agylite design taste lint --app app` reports 0 FAIL.
3. **Screenshots** show:
   - the scenario name and model key, the τ line in `#1d5fbf`, and the predicted next action as the largest
     figure;
   - the reliability sentence with n and the interval;
   - the precondition note.
4. **Reliability wording:** no screen shows "probability" except in "not a probability". No final-model text
   says "held-out" (unit and DOM text tests).
5. **States:** every error code in §17 has a test, and every state in §17 has a fixture screenshot.
6. **Performance:** a whole-span timeline of 200 cuts on russellmitchell completes and renders, and τ stepping
   never has more than one prediction in flight (unit test of the queue).
7. **Preservation:**
   - no change to `src/predict`, `src/preprocessing`, models, data, the raw-data manifest, Stage 4.5, or
     prediction semantics;
   - the backend changes only by `/activity`, its setting and the `cors_origins` line;
   - the full suite is green.

## 24. Documentation requirements

- `README.md`: a "Dashboard" section with the §21 steps, the exact URL, how to stop it, the overlay flag, and the
  font attribution.
- `docs/api.md`: the `/activity` endpoint (Phase 4.8.0); a CORS note naming the dashboard origin.
- `app/fonts/OFL.txt`: the SIL OFL 1.1 text and the Geist copyright line, plus `app/fonts/README` with source,
  version and SHA-256 of the two files.
- `app/vendor/README`: origin, version and licence of the taste-skill files (per U4).
- The Phase 4.8.4 report must list every sample or fixture dataset, so it can be told apart from real data.

## 25. Implementation phases

Each phase ends with its tests green and a stop for review; nothing is committed without approval.

| Phase | Depends on | Deliverables | Acceptance criteria |
|---|---|---|---|
| **4.8.0** Activity endpoint (corrective) | — | Route, `max_activity_bins` setting, `tests/test_backend_activity.py`, docs-sync route count 13, hardening scan extended, `docs/api.md` | All §3.4 tests pass. Bins equal an independent histogram; per-source sums equal `alerts_by_source`. The full suite is green. No change to ingestion, prediction or existing routes' behaviour. |
| **4.8.1** Shell and Sessions | 4.8.0 (approved order; Sessions itself does not call `/activity`) | `app/` skeleton (§6), tokens and fonts (download only with the F3 approval already given, SHA-256 recorded), vendor files (after U4), `api.js`, `store.js`, error table, Sessions screen, `cors_origins` line, README run section | Start, ready, delete, reload (tombstone and stored recipe) work against the real backend. The inspector reports 0 FAIL on Sessions at 3 widths. Unit and contract tests pass. |
| **4.8.2** Replay | 4.8.1 | `strip.js` (all lanes), τ interaction and keyboard, single-prediction queue, timeline jobs, prediction panel, reliability card, evidence and warnings, overlay lane | §11, §12, §15 and §16 behaviour by unit tests. 200-cut timeline end to end. Isolation tests pass. The inspector reports 0 FAIL on Replay at 3 widths. |
| **4.8.3** Model | 4.8.1 | Model screen with all 9 tables, provenance, unavailable state | Tables equal `/model.reliability` (contract test). Final-model wording rule holds. The inspector reports 0 FAIL. |
| **4.8.4** States, phone, a11y, docs, final verification | 4.8.2, 4.8.3 | Every §17 state with fixtures, §18 layouts, §20 accessibility, §24 docs, manual end-to-end checklist | All §23 criteria. Full pytest and `node --test` green. Screenshots attached to the report. |

## 26. Risks, limitations and rollback

**Risks:**
- **Predictions where they don't apply.** The stage lane can show model output where the precondition is false
  (benign periods). This is mitigated by the lane title, the precondition note and the optional reference bands.
  It is not hidden, because hiding it would require labels at inference.
- **Activity resolution.** The 1440 px layout uses 600 s bins (the one-bin-per-CSS-pixel rule). 300 s is the
  finest ladder value under the 2,000-bin cap for a full span of about 4 days; the API itself accepts anything
  from about 173 s for such a span. Finer bins would need a `from`/`to` window, which the approved contract lacks
  (U5). Short steps of a few minutes appear as one bin.
- **Two processes and one exact origin.** Opening `localhost:5173` fails with 403, so the setup frame explains
  the fix.
- **No browser automation** (no Playwright, no new dependencies). Interaction is covered by unit tests of
  `model/*`, fixture screenshots and a manual end-to-end checklist.
- **A dependency on vendored skill files** (licence U4), and on fonts stored in the repository.
- **Worker-slot contention.** A timeline of 200 cuts takes 15–50 s and blocks single predictions meanwhile.
  "Run timeline" is disabled while one is running, and the panel says why.

**Rollback:**
- the dashboard is purely additive: delete `app/` contents and the `cors_origins` line;
- the `/activity` endpoint can be reverted on its own (Phase 4.8.0 is its own commit);
- no data, model or prediction change is involved.

## 27. Unresolved items, with recommendations

| # | Item | Recommendation (applied in §3.3, §5, §12 and §21 if this document is approved) |
|---|---|---|
| U1 | HTTP code for "too many bins": rev 1 said 422; rev 2 is silent; 422 is reserved for `invalid_input` in `docs/api.md` | 400 `invalid_request` with `details.n_bins`, `details.min_bin_s` (exact, §3.3) and `details.max_bins` |
| U2 | `t0` alignment, bin edges, coverage, empty bins | `t0 = floor(t_first/bin_s)·bin_s`; half-open bins; last bin contains `t_last`; zero bins listed |
| U3 | Whether `bin_s` has a default | Required; no default |
| U4 | Licence of the taste-skill `app.css` / `charts.js` for vendoring into the repository | Check before Phase 4.8.1. If redistribution is not allowed, write equivalent local CSS and the strip's SVG code from the app-screen rules instead (about 1 extra day) |
| U5 | Finer zoom needs `from`/`to` on `/activity`, which is not in the approved contract | Version 1 without it; propose as a later, separately approved extension |
| U6 | The F2 command binds `0.0.0.0` by default | Use `-b 127.0.0.1` (§5, §21); a one-flag correction preserving the approved intent |
| U7 | The `/activity` response body: rev 2 has none; rev 1's superseded example is the only precedent | Adopt the §3.3 response as a new Stage 4.8 contract: rev 1's structure plus `session_id`, `n_bins`, `sources`. It needs explicit approval with this document |
