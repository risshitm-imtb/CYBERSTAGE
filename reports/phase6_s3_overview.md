# Phase 6 S3: Overview Dashboard

Status: implemented and verified, awaiting approval. Nothing is committed, staged, pushed or tagged. S4 has not started.

The Overview is the new home route (`#/overview`, G1). It uses only the S2 design system: tokens, panels, the vendor KPI strip, pills, dots, tooltips and error frames. The one addition is a pair of validated detector-series colour tokens.

**Visual reference.** The brief refers to a "previously supplied SOC dashboard collage". No image was supplied in this conversation or in the repository. The design follows the written brief and the S2 system; nothing was inferred from an image.

## 1. Data-source mapping (verified before implementation)

Every element on the page comes from one of four GET endpoints or from the last prediction this tab received. Backend semantics were read in `src` (read-only) before any wording was chosen.

| Element | Source | Exact field(s) | Wording rule |
|---|---|---|---|
| KPI: Sessions held | `GET /status` (shell poll, `ctx.status`) | `sessions{state: count}` | Count plus state breakdown. No trend. |
| KPI: Scenarios on disk | `GET /scenarios` | `scenarios[].files[*].present` | "8 of 8", "24 of 24 files present". |
| KPI: Wazuh / AMiner raw log lines | `GET /scenarios` | `files["<s>_wazuh.json" / "<s>_aminer.json"].lines`, summed | "raw log lines" / "Lines, not alerts". |
| KPI: Model | `GET /model` | `model_id`, `models.length`, `training_commit` | Identity only. |
| KPI: Raw-data manifest | `GET /status` | `raw_data_manifest{ok, files, manifest_sha256}` | "25 files" and a short SHA. |
| Raw telemetry by scenario (bar table) | `GET /scenarios` | per-scenario `lines`, `bytes`, `present` | Manifest records; each column on its own linear scale, which the page states. |
| System integrity: API connection | `ctx.status` / `ctx.statusErr` | `instance_id`, `started_utc` | Green only after a `/status` answer. |
| System integrity: Server readiness | `GET /status` | `ready`, `models.error`, `raw_data_manifest.error` | Red with the server's reason. |
| System integrity: Raw-data manifest | `GET /status` | `raw_data_manifest.ok` | "Loaded … the manifest's own hash was checked at server start". `src/backend/app.py` + `src/data/raw_manifest.load_manifest` self-hash-check the manifest; raw files are **not** re-hashed at start, and the page does not claim they are. |
| System integrity: Scenario files | `GET /scenarios` vs `/status` | `present`; `raw_data_manifest_sha256` equals the status SHA | "Present"; `present` is `os.path.isfile` per request (`app.py:scenarios`). |
| System integrity: Model set | `GET /status` + `GET /model` | `models.ready`, `loaded[]` vs `/model.models[]`, `load_seconds` | "Verified": `ModelSet.load` runs full `Predictor.load` verification, fail-closed. |
| System integrity: Loaded session data | `GET /sessions` (list) | `integrity.files[*].verified_before_read && (verified_during_read \|\| verified_after_parse)` | Grey "None loaded" when no ready session exists. |
| Last prediction in this tab | in-memory store (`js/lastprediction.js`), filled by Replay | the prediction envelope as received: `result.prediction`, `confidence.{top_vote_share, margin_to_second, note}`, `distribution` | Reuses `predictionView` and the Replay vote-share component. The server note is the "not a probability" tooltip, verbatim. |
| Model output classes | `GET /model` | `classes.next_stage[5]`, `classes.next_action[8]`, `precondition` | "Model output classes" in served order. "The order is not a sequence an attack follows, and no class here has been observed." The only highlight is the class this tab's last prediction named. |
| Sessions on the server | `GET /sessions` (list only, polled every 15 s) | `data.alerts`, `data.alerts_by_source{wazuh, suricata, aminer}`, `state`, `model`, `expires_utc` | "Deduplicated alerts". Suricata alerts are lines inside the Wazuh files (`_is_suricata`, `src/preprocessing/alert_records.py`). |
| Model & evaluation | `GET /model` | `model_id`, `status`, `training_commit`, `models`, `targets`, `reliability.source.rows_used`, `model_card`, `vote_share_note` | Macro-F1 and balanced accuracy appear nowhere. A callout names `models/rf_recency_v1/MODEL_CARD.md` (served path) and `reports/phase3c_nested_validation.md`. |
| Data availability | `GET /scenarios` | `present`, `bytes` per file | Sizes labelled as the manifest's records. |

**Idle-timer check (G3).** In `src/backend/sessions.py`, `SessionStore.get(sid, touch=True)` is the only read that moves `last_used`. `list_sessions` in `src/backend/app.py` builds its list from `st.sessions.values()` and never calls `get()`. The Overview therefore never calls `GET /sessions/{sid}` or `/activity`; a unit test enforces this and the live run confirms it (§4).

Not on the page:

- anything from `/reference` or ground truth;
- predictions started by the Overview;
- trends, percentages or historical comparisons;
- evaluation scores;
- the word "probability", except in the negated server note.

## 2. Design decisions

1. **Layout.** It runs top to bottom:
   - a 6-tile KPI strip;
   - a row with raw telemetry and system integrity;
   - a row with the last prediction and the model output classes;
   - sessions;
   - a row with model & evaluation and data availability.

   On tablets (≤1100 px) the rows stack into one column. The KPI strip shows 6 columns at ≥1361 px, 3 at 641–1360 px, and 2 on phones.
2. **Telemetry chart.** It is an HTML bar table, not a canvas. This keeps it accessible (real `<table>`, row headers, caption), responsive, and its own table view.
   - Wazuh peaks at 625,303 lines and AMiner at 12,222, so one shared axis would flatten AMiner. Each detector column has its own linear scale (small multiples), and the note under the chart says so.
   - Bars start at a 1 px baseline, with a 4 px rounded data end and a faint track.
   - Rows are focusable. One tooltip shows on hover or focus and gives lines and size per file. It is linked by `aria-describedby`, and Escape, blur or scroll hides it.
3. **Series colours.** Wazuh uses the accent blue (`--chart-3`); AMiner uses new tokens `--series-aminer` `#b8329a` (light) and `#d468b8` (dark). The S2 `--cyan` failed the dataviz validator (light chroma 0.099; dark lightness 0.758; blue and cyan are too close for tritan vision). The chosen pair passes every check in both themes: normal-vision ΔE 28.2 and 21.7, worst CVD ΔE 15.7 and 10.5. Columns are also labelled, so identity never depends on colour alone.
4. **Integrity rows.** Each row has a dot, the check, the evidence text and a word pill. A row turns green only from a served field. No answer gives a hollow grey ring with "Unknown", "Waiting" or "None loaded". A stale `/status` held while the latest poll fails is not treated as evidence.
5. **Last prediction.** It is held in module memory only: it survives route changes inside the tab and is lost on reload. Replay records `r.data` exactly as received, at the one place it already handles a successful prediction (`delivered()`). The isolation test now covers `lastprediction.js` and `model/overview.js`, so neither can reach `reference.js` or `api.js`. "Open in Attack Replay" states that opening the session restarts its idle timer.
6. **States.**
   - Loading: static skeletons at panel size, and KPI tiles with bars.
   - Errors: the S2 `errorFrame` inside the failing panel, with Retry.
   - The last good session list stays visible with "Last updated".
   - Empty: dashed frames with one action (Open Attack Replay, Open Sessions).
7. **Paired panels.** Rows A and C stretch to one height, with the foot link pinned to the bottom. Row B (prediction and classes) top-aligns, because its heights differ a lot between states.
8. **Motion and number animation.** None was added. The S2 route enter animation and the reduced-motion preference still apply.

## 3. Files changed in S3

Everything is relative to the S2 working tree. S2's own uncommitted changes are unchanged apart from the edits listed here.

| File | Change |
|---|---|
| `app/js/views/overview.js` | **new**: the Overview screen (275 lines) |
| `app/js/model/overview.js` | **new**: pure view models (`bytes`, `telemetry`, `kpis`, `integrity`, `sessionVerified`, `sessionRows`, `stateBreakdown`) |
| `app/js/lastprediction.js` | **new**: in-tab memory store for the last prediction (no imports) |
| `app/test/overview.test.mjs` | **new**: 7 tests (view models, green-only-with-evidence, store, Overview request whitelist, no evaluation numbers) |
| `app/js/routes.js` | `overview` route; `DEFAULT_ROUTE = "overview"` (G1) |
| `app/js/main.js` | Overview view registered |
| `app/index.html` | `i-overview` sprite symbol; "Monitor" nav group with the Overview item; brand link goes to `#/overview` |
| `app/js/views/replay.js` | one import and one call: `rememberPrediction(r.data, now())` on a successful prediction |
| `app/styles/app.css` | Overview section (tokens only; no gradient, shadow, blur or animation) |
| `app/styles/theme.css` | `--series-wazuh` / `--series-aminer` in light, dark and the no-JS dark copy; `.ov-tip` added to the approved overlay-shadow rule |
| `app/test/shell.test.mjs` | route expectations: `#/overview` resolves, and it is the default |
| `app/test/replay.test.mjs` | isolation list adds `lastprediction.js` and `model/overview.js` |
| `reports/phase6_s3_overview.md`, `reports/phase6_s3_screens/` | this report and 41 screenshots |

Protected paths: `git status` on `src configs models data results tests scripts docs app/vendor app/fonts` shows **no changes**. There are no backend, API, ML, dataset or research changes, and no new dependencies.

## 4. Test results

| Suite | Result |
|---|---|
| JS unit (`node --test "app/test/*.test.mjs"`) | **63/63** pass (56 from S2 + 7 new) |
| Python (`python -m pytest -q tests`, run alone with no other API traffic) | **949 passed**, 0 failed, 40 warnings, 571.5 s |
| Chrome Overview checks (fixture mode, `scratchpad/p6s3/checks.mjs`) | **33/33** |
| Live Overview checks (live backend, `scratchpad/p6s3/live.mjs`) | **20/20** |
| WebKit (`scratchpad/webkit/wk`, plan `p6s3/wkplan.json`) | **9/9** checks ok (5 layouts, Option+Tab to Overview, row tooltip, last prediction, unreachable) |
| S2 shell regression (Chrome) | **24/24** after one expectation update (below) |
| Live end-to-end journey (S2 `e2e.mjs`, unchanged) | **32/32** |

**What the Chrome checks cover:**

- **Layout:** 3 widths × 2 themes (default route, nav state, crumb, title, 7 panels, no overflow, no console errors).
- **Data:** KPI values, telemetry rows and output classes equal the served fixture values.
- **Copy:** the page text contains no evaluation score, "probability" claim or "observed stage" claim.
- **Tooltip:** shows on hover and on keyboard focus; Escape closes it.
- **Keyboard:** Tab order is skip, brand, nav (Overview first), header, Refresh, then telemetry rows.
- **Navigation:** real clicks from Overview reach Replay, Model, Sessions and a session's Replay; the brand returns home.
- **Last prediction:** carried from Replay in both themes, with the server note verbatim and the predicted classes marked; a fresh tab shows the empty state.
- **States:** loading, unreachable (including keyboard Retry), not_ready and internal_error; none shows green without an answer.
- **Resizing:** 1440 → 1100 → 768 → 390 → 1440 keeps zero overflow, and bars and the KPI grid rescale.
- **Other screens:** Sessions, Model, Settings and Replay render without errors.

**What the live checks cover:**

- Over 20 s the Overview sent only `GET /status`, `/scenarios`, `/model` and `/sessions`, with the list re-polled.
- Live KPIs equal the API: Wazuh 2,600,263 and AMiner 55,558 raw lines; telemetry rows equal the per-scenario counts.
- With no session loaded, the integrity check for loaded session data is grey.
- One test session was created (russellmitchell, held-out) and Replay predicted on open, as before. The Overview then stayed open for 17 s:
  - the session's `last_used_utc` stayed at `2026-12-13T14:57:29.847+00:00`;
  - every request was the list, never one naming the session;
  - the session row showed **36,358 deduplicated alerts** (23,116 Wazuh, 9,186 Suricata, 4,056 AMiner), against 41,488 + 4,056 raw lines for that scenario.
- The test session was deleted (200), and no other session existed before or after.

**S2 expectation update.** One S2 shell check expected the third Tab in the collapsed rail to land on "Sessions". Overview is now the first nav item, so the copy used for this run expects "Overview". The original S2 script is unchanged.

**Bug found and fixed during S3.** `integrity()` read `telemetry().missing`, which only existed per row. The new integrity unit test caught it before any browser run. It is now an aggregate and is covered by that test.

**WebKit.** WebKit is the evidence for Safari's engine; Safari.app itself was not tested. Keyboard navigation in WebKit uses Option+Tab, as recorded in S2.

## 5. Screenshots (`reports/phase6_s3_screens/`, 41 files)

**Live backend (real data):**

- `live_overview_{dark,light}_{1440,768,390}.jpg`, plus `_full` versions;
- `live_overview_with_session_dark_1440_full.jpg`;
- `live_overview_last_prediction_dark_1440.jpg`.

**Fixture mode:**

- `overview_{dark,light}_{1440,768,390}.jpg`, plus `_full` versions;
- `overview_last_prediction_{dark,light}_1440.jpg`;
- `overview_tooltip_dark_1440.jpg`;
- `overview_state_{loading,unreachable,not_ready,internal_error}_dark_1440.jpg`.

**WebKit:**

- `wk_overview_{dark_1440,light_1440,dark_768,dark_390,light_390}.png`;
- `wk_overview_tooltip_dark_1440.png`;
- `wk_overview_last_prediction_dark_1440.png`;
- `wk_overview_unreachable_dark_1440.png`.

Fixture scenario files are tiny recorded stand-ins (5 Wazuh lines each). The live screenshots show the real distribution.

Full-page captures show the sticky sidebar ending at the viewport height. This is a capture artefact also seen in S2, not a layout defect.

## 6. Known limitations

- **Last prediction lifetime.** It exists only in the tab that made it and is lost on reload. This is deliberate: nothing is written to storage, and nothing is fetched to rebuild it. The session it came from may have expired since; opening it in Replay then shows Replay's existing "session ended" handling.
- **Raw line counts are manifest records.** `GET /scenarios` checks only that each file exists. A file changed on disk after the manifest was built would still show the recorded count until a session load re-hashes it and fails.
- **No activity over time on the Overview.** Showing it needs `GET /sessions/{sid}/activity`, which extends the idle timer (G3). The page says this and points to Attack Replay.
- **Refresh scope.** It re-reads `/scenarios`, `/model` and `/sessions`. `/status` stays on the shell's 30 s poll, so the integrity and session KPIs can lag by up to 30 s.
- **Uneven heights in error and loading states.** In rows A and C a panel in an error or loading state stretches to its neighbour's height and leaves empty space inside the frame.
- **Sessions table at tablet and phone widths.** The model and per-detector counts move into sublines; the per-detector columns exist only at >1100 px.
- **Macro-F1 and balanced accuracy.** They are referenced by document path only. The page does not link to repository files, because the static server serves only `app/`.
- **SOC collage.** It was not supplied, so it was not used.
