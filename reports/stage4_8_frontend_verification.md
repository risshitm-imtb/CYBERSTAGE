# Stage 4.8.4: Dashboard verification

Scope (design §25, 4.8.4): every §17 state with a fixture, the §18 layouts, §20 accessibility, §24 docs, a manual
end-to-end run on real data, and the §23 acceptance criteria. Screenshots are in `reports/stage4_8_screens/`.

## 1. Results against §23

| # | Criterion | Result |
|---|---|---|
| 1 | Inspector 0 FAIL at 1440 / 768 / 390 on all three screens | Sessions 0 FAIL 0 WARN; Model 0 FAIL 0 WARN; Replay 0 FAIL 1 WARN (defended below) |
| 2 | Lint 0 FAIL | 0 FAIL, 0 WARN |
| 3 | Screenshots show scenario, model key, τ line, predicted action largest, reliability sentence with n and interval, precondition note | Yes: `screen_replay_1440.jpg`, `e2e_5_timeline_done.jpg` |
| 4 | "probability" only in "not a probability"; no final-model text says "held-out" | Unit and DOM text tests (4.8.2, 4.8.3), still passing |
| 5 | Every §17 error code has a test; every §17 state has a fixture screenshot | Codes: yes (§3). Screenshots: 24 states (§3); 6 codes the browser cannot trigger share a pictured frame |
| 6 | 200-cut timeline on russellmitchell completes and renders; at most one prediction in flight | 13.6 s and 15.6 s in two real runs (36,358 alerts); queue unit test passes |
| 7 | No change to `src/predict`, `src/preprocessing`, models, data, manifest, Stage 4.5 or prediction semantics; suite green | `git diff --stat -- src configs models data` is empty; pytest and node results in §7 |

**The Replay WARN (panel-void at 1440).** The prediction card stretches to the height of the evidence column. The
evidence column is longer because it carries the warnings list. The blank space sits under the reliability block, not
inside a chart. This is the same WARN defended in 4.8.2.

## 2. Manual end-to-end on real data (§22)

Real backend (`python -m src.backend`), real raw data, scenario russellmitchell, held-out model `fold:russellmitchell`.
The run was driven by a headless-browser script and repeated three times; the numbers below are from the last two runs.

| Step | Observed | Screenshot |
|---|---|---|
| Start session from the scenario row | ready after 2.5 s (36,358 alerts) | `e2e_1_sessions_ready.jpg` |
| Open Replay; prediction at the default τ (just after the last alert) | `service_scans`, vote share 0.886, high band; warning `unknown_alert_types`. The prediction appears 157 ms after navigation | `e2e_2_replay_default.jpg` |
| Home (τ = first alert) | abstained: "no usable alerts before τ" (`no_evidence`) | `e2e_3_replay_home.jpg` |
| One step right (τ + 10 min) | `detector_not_observed:suricata`. The Suricata lane title is dimmed with "no alerts before τ". `history_shorter_than_recency_horizon`, a small-sample pill on the stage band | `e2e_4_detector_not_observed.jpg` |
| Run timeline (200 cuts) | done in 13.6 s / 15.6 s; stage lane filled | `e2e_5_timeline_done.jpg` |
| Restart the backend while the page stays open | the top bar turns "Restarted" and the banner appears 3.5 s / 5.6 s later (next `/status` poll). The open Replay shows the `session_lost_on_restart` frame with **Reload** | `e2e_6a_restart_banner.jpg`, `e2e_6_lost_on_restart.jpg` |
| Reload (stored recipe, verified) | new session in the new instance, predicting again 2.5 s later | `e2e_7_reloaded.jpg` |
| Delete from Sessions | "Session for russellmitchell closed", 0 live | `e2e_8_deleted.jpg` |

API timings on the same session: a prediction takes 0.06–0.09 s; `/activity` takes under 0.01 s.

## 3. States (§17) and their fixtures

**Main fixtures** (`app/test/fixtures/`, 20 files plus `index.json`). These are not real data. They are recorded
from the live backend app running on a synthetic 8-scenario raw tree (5 Wazuh lines and 2 AMiner lines per
scenario, synthetic reference steps) with the real frozen models. Ids and timestamps are normalised to placeholders
(`Fx7Tq2Lm`, 2026-12-08 13:00 UTC). The top bar always says "Fixture data".

**State overlays** (`app/test/fixtures/states.json` and `states/`, new in 4.8.4). They are opened with
`?fixtures=1&state=<name>`. Three kinds:

- **recorded:** the live app was put in that state and the response saved;
- **paired:** a real recorded error, served for a request the page can actually send;
- **client:** no response at all, the browser's own failure.

`tests/test_frontend_fixtures.py::test_state_fixtures_match_the_live_api` re-records them and checks:

- the error codes;
- the key structure;
- that every overridden request is one the page really makes.

| State | Kind | How it was made | Screenshot |
|---|---|---|---|
| `internal_error` | recorded | the session table raised during GET /sessions | `state_internal_error.jpg` |
| `invalid_input` | paired | the 422 for τ = 0, served for the default cut time (the page cannot send a bad τ) | `state_invalid_input.jpg` |
| `job_expired` | recorded | store clock +2 h; click Run timeline | `state_job_expired.jpg` |
| `job_lost_on_restart` | recorded | GET of the job from a new instance | `state_job_lost_on_restart.jpg` |
| `job_queue_full` | recorded | `max_queued_jobs: 1` with the worker held | `state_job_queue_full.jpg` |
| `loading` | client | every request stays pending | `state_loading.jpg` |
| `not_ready` | recorded | empty models directory | `state_not_ready.jpg` |
| `origin_forbidden` | recorded | Origin `http://localhost:5173`. A real browser sees no body (the 403 has no CORS headers), so it shows "Server unreachable" plus the origin banner | `state_origin_forbidden.jpg` |
| `overlay_disabled` | recorded | `evaluation_overlay: false`; legend note | `state_overlay_disabled.jpg` |
| `overlay_integrity_mismatch` | recorded | `labels.csv` changed after the manifest; legend note, lane not drawn | `state_overlay_integrity_mismatch.jpg` |
| `programming_error` | paired | the 404 `not_found` of an unknown endpoint, served for GET /model | `state_programming_error.jpg` |
| `session_expired` | recorded | store clock +2 h | `state_session_expired.jpg` |
| `session_limit` | recorded | `max_sessions: 1`; click Start, then Start session | `state_session_limit.jpg` |
| `session_lost_on_restart` | recorded | GET of the session from a new instance | `state_session_lost_on_restart.jpg` |
| `stale` | client | first load succeeds, then every poll fails; "Last updated HH:MM UTC" above the kept data | `state_stale.jpg` |
| `unreachable` | client | every request fails to connect | `state_unreachable.jpg` |

**States from the main fixtures:**

- `session_not_found`, `session_closed`, `session_not_ready` (queued, still polling), `session_failed`;
- abstained;
- the warnings list with no timeline yet;
- the in-sample final model;
- a finished timeline.

Each has a `state_*.jpg`. The real-data states (`detector_not_observed`, unknown alert types, abstained) are in §2.

**Codes with a test but no screenshot of their own.** The UI cannot trigger these codes:

- `invalid_host`: the page is always at 127.0.0.1;
- `invalid_request` on an id: the router rejects malformed ids before any request;
- `unknown_scenario`: scenarios come from `/scenarios`;
- `body_too_large`, `unsupported_media_type` and `method_not_allowed`: the client never sends these.

They render through the same frame as `origin_forbidden` (`invalid_host`) or `programming_error` (the rest).

Each has a backend test (`tests/test_backend_api.py`, `test_backend_sessions.py`, `test_backend_overlay.py`). A JS
test checks that every code in `docs/api.md` has a screen description.

**Empty (0 alerts).** It is implemented: each lane title reads "0 alerts in this scenario", and no bars are drawn
([strip.js:84](../app/js/components/strip.js#L84)). The lane model has a unit test. There is no screenshot. No real
or synthetic scenario has 0 alerts, and a hand-written `/activity` body would break the rule that every fixture is
recorded from the live API. The other §17 empty state ("Run timeline to see…") is in `state_no_timeline_and_warnings.jpg`.

## 4. Defects found and fixed in this phase

1. **Sessions hid a dead server while a session was queued.**
   - **Cause:** while any session was queued or loading, the list polled only `GET /sessions/{id}` and ignored its
     failures. If the server went away at that point, the page kept showing "queued" with no error.
   - **Fix:** a failed per-session poll now reloads the list. The list then shows the error frame, or the tombstone if
     the session ended. While the list is in error, polling falls back to the 15 s list interval, so the error frame
     (and a focused Retry button) is not rebuilt every second.
   - **Where:** `app/js/views/sessions.js`.
2. **A late activity reply could leave the wrong bin size.**
   - **Cause:** each strip resize can request new bins. A reply for an older width could arrive last and stay on
     screen. Coarse replies are small and fast, so this is the likely order.
   - **Found:** in the e2e run, full-page screenshots relayout the page and left 1-day bins on a 4-day span.
   - **Fix:** a request counter drops out-of-date replies, the same latest-only rule the predictions use.
   - **Where:** `app/js/views/replay.js`.
3. **`lastUpdated(null)` printed "Last updated 00:00 UTC"** (epoch). It now returns nothing.
   - **Where:** `app/js/components/state.js`.

Also added in this phase:

- the stale-data line on the Sessions and Model error frames;
- the phone menu focus trap;
- a README pointer in the origin error text;
- the state-overlay fixture mode (`api.js`, `config.js`);
- three JS tests (`lastUpdated`, `clientError` shape, every state fixture serves a describable code).

## 5. Accessibility (§20)

Checked in a headless browser on all three screens and an error state:

- **Contrast:** no visible text node below 4.5:1 against its computed background on any screen.
- **τ slider:**
  - `role="slider"`, `tabindex=0`;
  - `aria-valuemin` / `aria-valuemax` = the span, `aria-valuenow` = τ (epoch);
  - `aria-valuetext` "21 January 2022 at 00:22:01 UTC", `aria-label` "Cut time τ";
  - keys per §12;
  - a redraw keeps focus on the handle.
- **Charts:** the strip has `role="img"` and a label that states the span, bin size, runs and τ. A visually hidden
  table gives the per-bin counts. It uses one column per lane, not one table per lane: same data, one table to
  navigate. After a timeline it also gives the stage runs.
- **Live regions:**
  - `aria-live="polite"` on the server status, the banner, the prediction summary and the timeline status;
  - `role="alert"` inside error frames.
- **Focus:**
  - a 2 px ink ring (`rgb(20,20,20)`) on every tabbed element;
  - route changes move focus to `#main`;
  - the phone menu traps Tab / Shift+Tab over the button and its 3 links, and Escape closes it.
- **Not colour alone:**
  - stage runs carry text codes (e.g. "IA");
  - warnings carry their codes;
  - flags are pills with text.

## 6. Layouts (§18) and deviations for your decision

All three screens pass at 1440, 768 and 390 with no horizontal scroll (`screen_*_{1440,768,390}.jpg`). Model follows
§18 exactly:

- targets side by side, then stacked;
- on the phone, each band takes two lines.

Two deviations were inherited from 4.8.1. I am reporting them and have not rebuilt them:

1. **Sessions has no 376 px integrity rail.** Integrity opens as an expandable detail row under its session.
   - **Why it was done this way:** it keeps the table full width at every size.
   - **Cost:** you cannot compare two sessions' integrity side by side.
   - **Recommendation:** keep.
2. **Start is inline on the phone, not a bottom sheet.** The same inline form row is used at every width.
   - **Recommendation:** keep. A sheet would add a second focus trap and a second form layout for no new information.

The design left one behaviour open. It was resolved at commit time:

3. **When "Restarted" clears.** A changed `instance_id` sets "Restarted" (red) and the banner, as §7 says.
   - **Problem found:** they used to stay until the page was reloaded, even after every lost session had been
     reloaded.
   - **Now:** they clear once the backend is ready and no session lost to the restart can still be reloaded. That
     means every stored recipe from an earlier instance has been reloaded on this instance or forgotten. The
     comparison is on scenario, model and `on_error` (`pendingReloads`, `app/js/model/sessions.js`).
   - **What stays:** while anything is left to reload, the warning stays and Reload stays available. "Ended and lost
     sessions" in Sessions keeps its rows either way (history, Reload, Forget).
   - **Verified:** in the real e2e, the page shows "Restarted" plus the banner while the session is lost, then "Server
     ready" with no banner right after Reload (`e2e_6_lost_on_restart.jpg`, `e2e_7_reloaded.jpg`). There is a unit
     test for `pendingReloads`.

## 7. Documentation (§24) and test runs

- **README Dashboard section:**
  - steps, exact URL, stop, overlay flag, font attribution;
  - **new:** `&state=<name>` fixture mode.
- **`docs/api.md`:** `/activity` and the CORS note.
- **`app/fonts/README.md` and `app/vendor/README.md`:** all 6 recorded SHA-256 hashes re-verified against the files.
- **This report** lists every fixture dataset (§3).
- **Tests:**
  - `node --test "app/test/*.test.mjs"`: 34 pass, 0 fail;
  - full pytest: 949 passed, 0 failed (552 s).
    - An earlier run had 1 failure: the Phase 3D tree-snapshot test. It failed because the e2e backend and this
      report were writing to the tree during the run.
    - The final run was on a quiet tree.
    - All 111 protected files match the `sha256_after` recorded in both Phase 3D `run_info.json` files.

## 8. Screens

All screenshots, including every state and the e2e steps, are in `reports/stage4_8_screens/`. The core screens:

**Replay**: 1440 / 768 / 390

![replay at 1440 px](stage4_8_screens/screen_replay_1440.jpg)
![replay at 768 px](stage4_8_screens/screen_replay_768.jpg)
![replay at 390 px](stage4_8_screens/screen_replay_390.jpg)

**Sessions**: 1440 / 768 / 390

![sessions at 1440 px](stage4_8_screens/screen_sessions_1440.jpg)
![sessions at 768 px](stage4_8_screens/screen_sessions_768.jpg)
![sessions at 390 px](stage4_8_screens/screen_sessions_390.jpg)

**Model**: 1440 / 768 / 390

![model at 1440 px](stage4_8_screens/screen_model_1440.jpg)
![model at 768 px](stage4_8_screens/screen_model_768.jpg)
![model at 390 px](stage4_8_screens/screen_model_390.jpg)

**Real data** (russellmitchell, after the timeline):

![Replay on russellmitchell after a 200-cut timeline](stage4_8_screens/e2e_5_timeline_done.jpg)
