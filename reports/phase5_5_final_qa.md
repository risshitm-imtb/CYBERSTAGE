# Phase 5.5: Final integration and release QA

**Date:** 2026-12-13. **Commit examined:** `9bb6b37` (`main`). **Result: no P0 or P1 defects. No code was changed.**
Four P3 findings are documented (§10). Safari.app is untested; no Safari.app compatibility is claimed.

## 1. Executive summary

| Question | Answer | Evidence |
|---|---|---|
| Does the application start? | **Yes.** A fresh backend instance started from HEAD in 4 s: 9 models verified and loaded in 0.98 s, raw-data manifest verified (25 files), `ready: true`. It shut down cleanly, and the shutdown was audited. | §3, §5 |
| Does the complete prediction journey work? | **Yes**, through the real UI, on live data: Sessions → start russellmitchell (held-out) → Integrity → Replay → τ by keyboard → prediction → error and Retry → timeline → Model → delete. | §7: 32 / 32 |
| Do backend and frontend integrate? | **Yes.** <ul><li>Every value the UI displayed was compared with the exact backend response.</li><li>Causality holds exactly: the predictor used precisely the alerts before τ.</li><li>No unexpected request failures or console errors.</li></ul> | §5, §7 |
| Python tests | **949 passed**, 0 failed, 0 skipped (baseline 949) | §8 |
| JavaScript tests | **50 passed**, 0 failed (baseline 50) | §8 |
| Browser checks (Chrome, automated) | API probe 55 / 55; journey 32 / 32; responsive and states 78 / 78; Phase 5.0 regression 26 / 26 | §5, §7, §9 |
| Defects | P0: 0 · P1: 0 · P2: 0 · P3: 4 | §10 |

**Readiness:** ready to close (§14), with the limitations in §13.

## 2. Git state and commit examined

| Item | Value |
|---|---|
| Branch | `main` |
| HEAD before and after | `9bb6b37b358592fc9e53cb1ee0117116840e9a46`, "feat(frontend): complete Phase 5.4 Model screen" |
| Working tree before testing | clean (`git status -sb` → `## main`) |
| History | Unchanged. Last commits: `9bb6b37` 5.4, `31a752d` 5.3, `d873d4d` 5.2, `7f80e72` 5.1, `3a465c0` / `29acce3` 5.0, `9e06d79` Phase 4 close-out |
| Files changed by Phase 5.5 | only this report, `reports/phase5_5_final_qa.md` (untracked) |

Backend code, configs and models were last changed by `06d4106` (2026-12-09). The running backend on :8000 was
started on 2026-12-10, so it runs the HEAD code. The app files at HEAD are the tree verified in Phase 5.4 S6.

## 3. Environment and startup procedure

| Item | Value |
|---|---|
| OS | macOS 27.2.1 |
| Python | `/opt/miniconda3/envs/cyberstage/bin/python` (3.12) |
| Node | v24.14.1 |
| Browser for automation | Chrome headless over CDP |
| Dependencies installed | none |

**Documented startup** (`README.md` "Dashboard", `docs/api.md` "Run"):

```
python -m src.backend                                                   # API on http://127.0.0.1:8000
python -m http.server 5173 -d app -b 127.0.0.1 --protocol HTTP/1.1      # dashboard on http://127.0.0.1:5173
```

**Running processes.** Both servers were already running with exactly these commands (`ps`), started 2026-12-10
18:52. They were not restarted.

**Fresh-start check.** To prove a clean start without disturbing them, a second backend was started from HEAD with
a scratch copy of `configs/backend.yaml`. Only the port (8001) and the audit file (`logs/qa55_audit.jsonl`,
git-ignored) differed:

```
python -m src.backend --config <scratch>/backend_8001.yaml
```

- Uvicorn: "Application startup complete"; `/health` answered after 4 s.
- `/status`:
  - `ready: true`;
  - models `rf_recency_v1`, 9 loaded (`final` + 8 folds) in 0.981 s;
  - `raw_data_manifest.ok: true`, 25 files.
- Stopped after the API probe (§5): "Application shutdown complete". The audit log recorded
  `{"event":"shutdown", … "jobs":{"done":10,"failed":5}, "sessions":{}}`.
- The scratch audit file was then deleted.

**Settings checked:** host `127.0.0.1`; `cors_origins: ["http://127.0.0.1:5173"]`; `evaluation_overlay: false`.
No secrets, keys or credentials are involved. The API has no authentication in version 1, which is documented, and
is localhost-only.

## 4. Application architecture verified

| Layer | As found | Note |
|---|---|---|
| Frontend | Vanilla HTML/CSS/ES modules in `app/`, no build step. Routes `#/sessions`, `#/replay[/<sid>]`, `#/model`. API base fixed to `http://127.0.0.1:8000/api/v1` (`app/js/config.js`). | as documented |
| Backend | Starlette + Uvicorn, one worker, loopback only (`src/backend/`). 13 routes under `/api/v1` (`app.py`), matching the endpoint table in `docs/api.md`. | as documented |
| Storage | **No database.** <ul><li>Sessions and jobs live in server memory and are lost on restart.</li><li>Raw AIT-ADS files are hashed against `configs/raw_data_manifest.json` on every ingestion.</li><li>Model binaries are verified against `models/rf_recency_v1/manifest.json`.</li><li>The audit log is JSONL.</li></ul> | **The QA brief lists "SQLite". No SQLite or other database is used**: no reference in `src/`, `configs/`, `docs/` or `requirements.txt`. "Database access" is therefore not applicable; ingestion integrity and model loading were tested instead. |
| ML | Frozen `rf_recency_v1`: final + 8 LOSO fold models; held-out sessions use the fold model that never saw the scenario | unchanged, not retrained |

## 5. Backend test results

**Command:** `python -I api_check.py 8001`, run against the fresh instance; the script is in the session scratchpad.

**Result:** 55 executed, **55 passed**, 0 failed. The probe created 6 sessions and deleted all of them.

| Area | Checks (all passed) |
|---|---|
| Health and schemas | <ul><li>`/health` ok.</li><li>Standard headers on every response: `X-Request-ID`, `X-Instance-ID`, `Cache-Control: no-store`, `nosniff`, exact CORS origin.</li><li>`/status`: ready, 9 models, manifest ok.</li><li>`/model` has every key the Model screen reads, 9 reliability tables and 9 model-file hashes.</li><li>`/scenarios`: 8 scenarios, all files present.</li><li>`/sessions`: `sessions` and `tombstones`.</li></ul> |
| Sessions and ingestion | <ul><li>`POST /sessions` returns 202.</li><li>Prediction before ready returns 409 `session_not_ready`.</li><li>The session reaches `ready`.</li><li>Its detail has the recipe with `expect`, integrity, model and data.</li></ul> |
| Prediction | <ul><li>200 at mid τ: status ok, model `fold:russellmitchell`, `in_sample: false`, τ echoed.</li><li>The same τ gives an identical result.</li><li>`next_action` is the top vote-share class.</li><li>The confidence note says it is not a probability.</li><li>A held-out reliability band is present.</li></ul> |
| **Causality** | At τ = the middle activity bin edge: <ul><li>`alerts_before_tau` = **11,848** = the sum of the `/activity` bins before τ;</li><li>`ignored_future_alerts` = **24,510** = all later alerts.</li></ul> τ at the first alert gives 200 `abstained`. |
| No ground truth as input | <ul><li>`inputs.files_sha256` lists only `russellmitchell_wazuh.json`, `_aminer.json` and `.yaml`, never `labels.csv`.</li><li>`/reference/russellmitchell` returns 503 `overlay_disabled`.</li></ul> |
| Timelines | <ul><li>202 job, polled to `done`.</li><li>Each of the 3 items is byte-identical to the single prediction at that τ.</li><li>A bad τ fails fast (`invalid_input`, index 1, no partial result).</li><li>An empty list gives 400.</li></ul> |
| Final model | Predictions flagged `in_sample: true`, key `final` |
| Lifecycle | <ul><li>DELETE returns 200, then 410 `session_closed` with the recipe; prediction afterwards gives 410.</li><li>Reload from the recipe reaches ready in 2.0 s and predicts identically.</li><li>A tampered `expect` fails with `reload_mismatch`, and predicting on it gives 409 `session_failed`.</li></ul> |
| Invalid requests | <ul><li>Bad JSON: 400 `invalid_json`.</li><li>Unknown key: 400.</li><li>Unknown scenario: 404.</li><li>`text/plain`: 415.</li><li>70 KB body: 413.</li><li>Malformed id: 400.</li><li>Unknown session: 404.</li><li>Another instance's session or job: 410 `*_lost_on_restart`.</li><li>`PUT` with JSON: 405.</li><li>Unknown path: 404.</li><li>Foreign `Origin`: 403.</li><li>Bad `Host`: 400 `invalid_host`.</li><li>Activity without `bin_s`, with an extra key, or over the 2,000-bin cap: 400, the last with `details.min_bin_s`.</li><li>τ in epoch ms or timezone-naive: 422.</li></ul> Every error body has `code`, `message` and `request_id`, and no traceback. |

**Findings:** P3-3 and P3-4 (§10). Neither affects the dashboard.

## 6. Frontend test results

| Check | Command or script | Result |
|---|---|---|
| Unit tests | `node --test "app/test/*.test.mjs"` | **50 passed**, 0 failed, 0 skipped |
| Design lint | `agylite design taste lint --app app` | **0 FAIL, 0 WARN** |
| Design inspector (fixtures, 3 screens × Light/Dark) | `agylite design taste inspect "<url>" --app --out <dir>` | <ul><li>Sessions and Model: only the accepted D1 `gradient` finding.</li><li>Replay: D1 plus `ragged-row` WARN on fixture data.</li></ul> Both are unchanged since the Phase 5.3 and 5.4 baselines. |
| Screens, navigation, theme, empty, loading, error states | `e2e.mjs`, `s4.mjs` (Chrome) | §7 and §9 |

## 7. End-to-end prediction test results

**Command:** `node e2e.mjs`, run against the live :8000 backend and the :5173 dashboard.

**Result:** 32 executed, **32 passed**. Earlier runs gave 26/32 and 29/32. Every failure there was traced to the
script, and fixed and documented as such:
- it counted CORS preflights as predictions;
- it took the preflight for the timeline POST;
- its console check did not yet name P3-1 and P3-2.

No app behaviour changed between runs. The journey ran through real UI controls:

| Step | Observed |
|---|---|
| Start | <ul><li>Precondition: no live sessions on :8000, so none of the user's was touched.</li><li>`/` loads, top bar "Server ready · 0 live", not fixture data.</li></ul> |
| Sessions | <ul><li>The 8 scenarios equal `GET /scenarios`.</li><li>The start form defaults to held-out and stop-on-malformed.</li><li>"Start session" sends `POST /sessions` `{"scenario":"russellmitchell","model":"held_out","on_error":"raise"}` (202); the row turns ready with "Open replay".</li></ul> |
| Integrity | <ul><li>3 files, with full SHA-256 values equal to the session recipe's hashes.</li><li>Alerts after de-duplication: 36,358, equal to `GET /sessions/{sid}` `data.alerts`.</li></ul> |
| Replay | <ul><li>`#/replay/<sid>`, titled russellmitchell.</li><li>`/activity` 200 (`bin_s=600`).</li></ul> |
| τ and prediction | <ul><li>Six Shift+← presses on the τ handle sent **exactly one** POST, body `{"tau": 1643031554}`, equal to the handle's `aria-valuenow`.</li><li>The panel heading "Prediction at 2022-01-24 13:39:14 UTC" equals the response's `tau_utc`.</li><li>The displayed next action `service_scans` and next stage `INITIAL_ACCESS` equal `result.prediction`.</li><li>Model `fold:russellmitchell`, not in-sample; no in-sample pill.</li></ul> |
| Causality | The response used 34,032 alerts before τ and ignored 2,326 later ones |
| Wording | <ul><li>Every "probability" on Replay is negated: "not a probability" ×2, "Historical accuracy, not a probability" ×2.</li><li>No "confidence", "certain", "guaranteed", "definitely" or "will be".</li><li>Vote shares are labelled as vote share ("expects service_scans next (vote share 0.746, mid band)").</li></ul> |
| Ground truth | `/reference` answered 503 `overlay_disabled`; the lane says "Reference overlay off"; every prediction POST sends only `tau` |
| Error state | <ul><li>One prediction was failed on purpose (CDP `Fetch.failRequest`, ConnectionRefused). An error frame with Retry appeared under τ.</li><li>**The panel kept the previous τ's heading**, so it does not claim a prediction at the new τ.</li><li>Retry cleared the error, and the panel showed the new τ from the new response.</li></ul> |
| Timeline | "Run timeline" sent a 202 job, polled 15 times to `done` (200 / 200), with no error shown |
| Model | Shows `rf_recency_v1`, commit `1bb9de0`, the precondition and the vote-share note exactly as served; the Artifact note equals `reliability.note` |
| Navigation | <ul><li>Nav links between all three screens; back and forward work.</li><li>The Replay picker lists sessions.</li><li>`#/nonsense` falls back to Sessions, not a blank page.</li></ul> |
| Delete | The confirm dialog deleted the session; the server shows tombstone "deleted by client" and 0 live sessions |
| Theme | <ul><li>Dark applies at once and survives a reload (`nsr.theme.v1` = dark); Light likewise.</li><li>System restores and follows the OS.</li></ul> |
| Network and console | <ul><li>137 requests; the only failed request is the injected one.</li><li>HTTP ≥ 400: only `favicon.ico` 404 (P3-1) and `/reference` 503 (P3-2).</li><li>Console: only those two, plus the injected failure's network line.</li><li>No exceptions; all 73 asset responses below 400.</li></ul> |

## 8. Regression test results

| Suite | Command | Result |
|---|---|---|
| Python, full | `python -m pytest -q tests -rs` (no API traffic or repo writes during the run) | **949 passed**, 0 failed, 0 skipped, 40 warnings (the same sklearn `y_pred contains classes not in y_true` warnings as the baseline), 556 s; `logs/backend_audit.jsonl` unchanged during the run |
| JavaScript | `node --test "app/test/*.test.mjs"` | **50 passed**, 0 failed (baseline 50) |
| Phase 5.0 browser checks | `node checks.mjs` (creates and deletes its own session) | **26 PASS, 0 failing** |
| Phases 5.1–5.4 browser checks | not rerun | No app file changed since they passed on this exact tree in Phase 5.4 S6 (`reports/phase5_4_model.md` §3) |
| Opt-in full checkpoint suite | `RAW_ADAPTER_FULL=1 BACKEND_FULL=1 …` (about 1 h) | **Not performed.** Last run: Phase 4 C3, 118 passed. No backend or ML code has changed since. |

## 9. Browser and responsive test results

**Command:** `node s4.mjs` (Chrome).

**Result:** 78 executed, **78 passed**. A first run stopped after 20 checks: a CDP timeout while the Mac was in
Maintenance Sleep from 15:10:21 to 15:19:15 (`pmset -g log`). It also had one failure from a wrong locator in the
script (the message exists: "No live sessions. Start one from a verified scenario below."). The rerun was awake and
complete.

| Group | Checks | Result |
|---|---|---|
| Empty states (live, no sessions) | "No live sessions. Start one from a verified scenario below."; Replay picker points to Sessions; no console errors or failed requests | 3 / 3 |
| Live data, 4 views (Sessions, Replay picker, Replay with a live session, Model) × 1440/768/390 × Light/Dark | Horizontal overflow 0, no clipped headings, cells or buttons, theme applied, no console errors, no failed requests (beyond P3-1/2) | 24 / 24 |
| Phone navigation (390, both themes) | The Menu button opens the nav; the three links are visible; Sessions is reachable | 2 / 2 |
| Every recorded §17 state (16 states; loading, unreachable, not_ready and origin_forbidden on all three screens) × 1440 Light and 390 Dark | Non-blank, overflow 0, no exceptions; loading shows skeletons | 48 / 48 |

**Not covered here:** Firefox; real touch devices; widths other than 1440, 768 and 390; zoom and larger text.

**Safari.app** was not tested in Phase 5.4 or 5.5. Automation was refused because "Allow remote automation" is off
(`reports/phase5_4_model.md` §9). Phase 5.4 WebKit results (90 / 90, clipboard 66 / 66) are WebKit, not Safari.app.
**No Safari.app compatibility is claimed.**

## 10. Defects discovered

| ID | Severity | Finding | Impact | Action |
|---|---|---|---|---|
| P3-1 | P3 | `GET /favicon.ico` returns 404 on every first load. `index.html` has no icon link, so the browser asks for the default path, and Chrome logs a console error. | Console noise only; no visible effect | Documented. Not fixed: adding an asset is outside 5.5's no-new-UI scope |
| P3-2 | P3 | Replay asks for `/reference/<scenario>` to learn whether the overlay is on. With the overlay off (the default), the documented answer is 503 `overlay_disabled`. Chrome logs every non-2xx as a console error. | Console noise; the UI correctly says "Reference overlay off (server setting)". No ground truth reaches the page. | Documented, by design |
| P3-3 | P3 | A `PUT`/`PATCH`/`DELETE` with a body but no JSON content type gets 415 with the message "POST bodies must be application/json", not 405. With a JSON body the answer is 405 `method_not_allowed`. | Misleading error text for methods the dashboard never sends | Documented. Not fixed: backend change, out of scope |
| P3-4 | P3 | `docs/api.md` says a failed timeline reports `details.index`; the API returns `error.index`. `tests/test_backend_predictions.py` asserts `error.index`, and the dashboard reads both (`replay.js:291`). | Documentation only | Documented. Not fixed: `docs/` is a protected path |

**Investigated and found not to be defects:**
- **The first pytest failure in Phase 5.4 S6:** concurrent API traffic changed the audit log while the snapshot test
  was running.
- **All script-side failures above:** each was traced to the test script, not the app.
- **Activity at `bin_s=60` returns 400:** the documented 2,000-bin cap.
  - Observed: the UI chose `bin_s=600` at 1440 px, within the cap.
  - The code retries with `details.min_bin_s` on that 400 (`replay.js`, `activity()`). That path was not exercised
    in 5.5.

## 11. Fixes applied

**None.** No P0 or P1 defect was found. No application, backend, test, configuration, model or data file was
changed. The only file added is this report.

## 12. Tests rerun after fixes

Not applicable: there were no fixes. The final gates were run on the unchanged tree after all browser work:
- pytest (§8);
- JS 50 / 50;
- lint 0 / 0;
- `git diff --check` clean.

## 13. Known limitations and untested areas

**Still in force from Phase 4** (`reports/phase4_summary.md` §3):
- the model assumes an attack step is in progress and is not a detector;
- 8 simulated scenarios from one testbed;
- vote share is not a probability, and the bands are descriptive;
- recency horizon of 7,200 s;
- host- and log-based evidence;
- sensitivity to reporting lag;
- localhost only, no authentication;
- in-memory sessions;
- pickled model files;
- a fresh clone needs the model binaries.

**Front end** (Phases 5.0–5.4 reports):
- the `hero-void` inspector WARN on the Model loading state;
- skeleton heights tuned to the committed artifact;
- WebKit's `:focus-within` dependence on the key window;
- plain Tab in Safari skips buttons;
- run-to-run variation in the Phase 5.1 K1 check at 390 px.

**Not performed in 5.5:**
- Safari.app;
- Firefox;
- real screen readers;
- real touch devices;
- the opt-in 186-checkpoint suite;
- `agylite verify --browser` (needs a network install that needs approval);
- a fresh clone of HEAD (last done at Phase 4 C3);
- restarting the user's :8000 backend (a second instance was used instead);
- widths other than 1440, 768 and 390.

**Test scripts** are in the session scratchpad, not the repository. They can be lost when the scratchpad is cleared.

## 14. Final release-readiness assessment

**Ready to close Phase 5.5.**
- The application starts cleanly from HEAD.
- The full Sessions → Replay → prediction → Model journey works on live data through the real UI.
- The displayed predictions equal the backend responses.
- Causality was confirmed by exact alert counts.
- Ground truth stays off the input path.
- Error states do not pass for success.
- The Python and JavaScript baselines hold.

The four findings are P3 and need no change before release. The remaining risks are the documented model and
deployment limitations (§13) and the untested Safari.app.
