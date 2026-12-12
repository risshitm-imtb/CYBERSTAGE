# Phase 5.3: Replay screen and strip visual pass — results

**Status:** implemented on 2026-12-12. Verified on the final code in Chrome (all checks pass), automated WebKit (all
checks pass, including focus cases E and D, rerun with the Mac awake and unlocked: §3.3) and pytest (949 passed).
The **manual Safari.app check was done by the project owner: all 7 steps passed, in both themes** (§7.2).
Nothing is committed or pushed.

**Basis:**
- `reports/phase5_3_implementation_plan.md`, with decisions D-R1 to D-R6 approved as recommended;
- the ten requirements added in the approval (§2 maps each to its evidence).

No backend, API, ML, model, dataset, methodology or prediction-semantics change.

## 1. What changed

| File | Change |
|---|---|
| `app/js/model/activity.js` | `lanes()` also returns `cap` and `clipped` from the new pure `laneCap(values)` (D-R1). When a lane's maximum is more than 2× the 95th percentile of its non-zero bins, the scale tops out at that percentile. `values` and `max` stay exact; the input is not modified. |
| `app/js/components/strip.js` | **Activity lanes (D-R1):** <ul><li>A bin above the cap is drawn full height with a 2 px break near its top.</li><li>It carries a `<title>` with its exact count.</li><li>A collapsed **"Clipped bins (n): exact counts"** list under the axis gives detector, bin start and exact count for every clipped bin (deviation 3).</li><li>The lane title states the scale, the maximum and the clipped count, in a shorter form when it would not fit.</li></ul> **Handle (D-R3):** a drag can start on the τ handle as well as on the SVG, through one shared pointer path: capture, move, and one commit on release. A cancelled pointer commits its last position. |
| `app/js/components/dom.js` | Gains `keepFocus`, moved from `views/sessions.js` (D-R6). New behaviour: <ul><li>a component button without a `data-key` (a tip, Retry) is matched by its text;</li><li>the fallback may be an element as well as a key.</li></ul> |
| `app/js/views/sessions.js` | Imports `keepFocus` instead of defining it. No other change. |
| `app/js/views/replay.js` | <ul><li>**D-R5:** one frame for loading (static grey bars at real size) and not-ready states. Prediction errors go in a line under the τ readout. The panels keep the last prediction or say "No prediction at this τ", never an endless skeleton. Ended states keep the scenario name when it is known.</li><li>**D-R2:** on ≤ 640 px the τ readout node moves under the strip (moved on a `matchMedia` change, not copied). The subline wraps only between segments.</li><li>**D-R6:** `keepFocus` around the panel and timeline-status re-renders. Focus moves from "Run timeline" to "Stop waiting" when a timeline starts (deviation 4).</li><li>A small guard: an ended session stops asking for the overlay (deviation 5).</li></ul> |
| `app/styles/app.css` | Replay rules only: <ul><li>`.replay-grid { align-items: start }` (D-R4);</li><li>the error line under τ;</li><li>the strip skeleton height;</li><li>the clipped-bins list;</li><li>a 44 × 44 handle box under `(pointer: coarse)`, with the same 10 px mark;</li><li>phone action halves, with Session details at full width;</li><li>the τ readout under the strip.</li></ul> |
| `app/test/replay.test.mjs` | New test for the cap rule: <ul><li>empty and all-zero lanes;</li><li>no burst;</li><li>a flat lane;</li><li>a burst (p95 index, clipped count);</li><li>a short lane;</li><li>input and `values` untouched, and `max` exact.</li></ul> |
| `reports/phase5_3_replay.md`, `reports/phase5_3_screens/` (new) | This report and 44 screenshots (§8). |

**Diff:** 7 files under `app/`, +179 / −52 lines, and `git diff --check` is clean.

Unchanged:
- `theme.css`, `components.css`;
- `model/prediction.js`, `reference.js`, `api.js`, `queue.js`;
- `voteshares.js`, `reliability-card.js`, `evidence.js`;
- the Model view;
- every protected path.

**Amendment to design §11 (D-R1, approved).** §11 said "Each lane has its own linear y-scale, with its maximum
labelled … No log scale". It now reads:
- each lane has its own linear y-scale, topped at the lane's 95th percentile of non-zero bins when the maximum is
  more than twice that;
- the title states the scale, the maximum and the number of clipped bins;
- clipped bins are drawn full height with a break mark, and their exact counts are listed;
- there is no log scale.

`reports/stage4_8_frontend_design.md` itself is not edited.

## 2. The approval's requirements

| # | Requirement | Evidence |
|---|---|---|
| 1 | Counts never modified or discarded | <ul><li>Unit test: `laneCap` leaves its input unchanged; `values` and `max` are exact.</li><li>R2 on three real scenarios: the response bins are byte-identical after `lanes()`, and the bin sums equal the session's alert count.</li><li>The hidden data table is unchanged (R8).</li></ul> |
| 2 | Every clipped bin identifiable with its exact count | <ul><li>A break mark on each clipped bin, plus a `<title>`.</li><li>The "Clipped bins" list: 38 rows = 38 clipped bins on russellmitchell at 1440 (11 = 11 at 390), in Chrome and WebKit.</li></ul> |
| 3 | Title discloses scale, maximum and clipped count | E.g. "Wazuh · scale 0–107 per 10 min · max 7,706 · 20 bins clipped"; at 390 "Wazuh · 0–270 per 30 min · max 7,712 · 8 clipped" (R1, R2) |
| 4 | Only alerts with t < τ influence a prediction | <ul><li>No backend change.</li><li>The page sends the same τ it shows: R3 checks the POSTed τ equals `aria-valuenow`, and the panel heading names that τ.</li><li>The bin-at-τ note is unchanged.</li></ul> |
| 5 | Single-prediction queue and timeline semantics | <ul><li>`queue.js`, debounce, polling, keep-alive and Stop waiting are unchanged.</li><li>R3: one request per drag, click, tap, and burst of three keys (latest τ only).</li><li>Timeline runs end to end (R4, R6).</li></ul> |
| 6 | Mouse, touch and keyboard all work | R3: drag from the handle, SVG click and tap, touch drag starting 18 px from the handle's centre (inside the new 44 px box), and keyboard steps. 12 of 12 pass. |
| 7 | Chart honesty rules | <ul><li>R6: the hue appears only on the τ line, the run at τ and the handle; clipped marks are ink. The only "probability" wording is "not a probability".</li><li>K7: the reference lane is axis ink, there are no correctness pills or words, and no accent colour appears in vote shares.</li><li>No interpolation: `stageRuns` and its tests are unchanged.</li></ul> |
| 8 | Sessions not regressed by the shared focus change | R7: 5.2's focus-keep (incl. a live start), polling, segmented-focus, Start-visibility and delete-focus checks all pass in Chrome, and the WebKit focus cases pass (§3.2) |
| 9 | Light and Dark | Every check below ran in both themes unless stated |
| 10 | 1440, 768 and 390 | R1, R5, inspector and WebKit at all three widths. R3 and R4 at 1440 and 390. |

## 3. Tests and checks

### 3.1 Gates (final code)

| Gate | Result |
|---|---|
| `node --test app/test/*.test.mjs` | **46 passed**, 0 failed (45 + the new cap test) |
| Design lint `--app app` | **0 FAIL, 0 WARN** |
| Inspector, no `--allow`, 3 screens × 3 widths × 2 themes | <ul><li>Sessions and Model: only the D1 ambient-gradient FAIL, as before.</li><li>**Replay:** D1, plus a `ragged-row` WARN at 1440 (panel bottoms differ by 276 px on fixture data). It replaces the former `panel-void` WARN (deviation 1).</li></ul> |
| `pytest -q tests` | **949 passed**, 0 failed, 40 warnings (the same 40 as Phase 5.2), 9 min 16 s (§10) |
| Phase 5.0 browser checks (`checks.mjs`, Chrome) | **26 PASS, 0 failing** |
| `git diff --check` | clean |

### 3.2 Browser checks (Chrome over CDP unless stated; scripts in the session scratchpad)

| ID | Check | Result |
|---|---|---|
| R1 | Geometry on real data (russellmitchell, held-out, 200-cut timeline), fresh page per width, both themes | Pass, both themes identical: <ul><li>**1440:** title 77; "Next action" at 802 (first screen).</li><li>**768:** "Next action" at 874 (first screen).</li><li>**390:** title row **331 → 249**; strip bottom **752 → 670** (whole SVG in the 844 px first screen); τ readout under the strip; buttons 175 + 175 and 358 wide, all 44 tall; handle 44 × 44.</li><li>Overflow 0 everywhere, measured against the device width.</li></ul> |
| R2 | The app's `lanes()` on real activity (600 s bins), three scenarios | Matches the plan's §1.3 p95 column exactly, e.g. Wazuh floor 100 → 16 % (russellmitchell), 99 → 10 % (fox), 100 → 21 % (wilson); AMiner 99 → 45 %, 99 → 0 %, 98 → 0 %; clipped 4–33 per lane. Bins untouched; sums equal session alerts. |
| R3 | Handle drag (mouse at 1440, touch emulation at 390), SVG click and tap, keyboard ×3 | 12 of 12 pass: τ moves; exactly one prediction per gesture, for the τ shown; heading names it; handle keeps focus. Before 5.3 a drag starting on the handle did nothing (audit probe). |
| R4 | Focus through re-renders (real wilson session, real keys) | **Chrome, final code:** 16 of 16 at 1440 and 390. **WebKit, final code:** 12 of 12 (A–E at 1440 and 390, without the injected failures; §3.3). Cases: <ul><li>A: tip through a new prediction.</li><li>B: handle ArrowLeft.</li><li>C0: Enter on Run timeline lands on Stop waiting.</li><li>C: Stop waiting through polls.</li><li>E: Stop waiting at job end lands on Run timeline.</li><li>D: Enter on Stop waiting lands on Run timeline.</li><li>F: Retry that fails again stays on Retry (Chrome only: two prediction requests answered 500 by request interception).</li><li>G: Retry after a success lands on Predict at τ.</li><li>Extra fixture check (timeline Retry on `job_queue_full`): focus never reaches `body`.</li></ul> |
| R5 | Every Replay state, 3 widths × 2 themes (108 captures) | <ul><li>Every state keeps its frame and is identical across the 6 combinations.</li><li>Loading shows the full frame with static bars.</li><li>Not-ready keeps title, strip panel and both panels.</li><li>`invalid_input`: message under τ, panels say "No prediction at this τ", no skeleton left.</li><li>Ended states keep the scenario name when a recipe is stored ("Replay" for an unknown id).</li><li>Overflow 0 in all 108, after the fix in deviation 6.</li></ul> |
| R6 | Invariants | K1, K2, K3, K4 and K7 (`p52/overlays.mjs`): identical to the final 5.2 run. 5.3 additions on real data, both themes, 1440 and 390: hue only on `line.tau`, `rect.run now` and the handle mark; clipped marks are `--chart-1` ink; wording as in requirement 7. |
| R7 | Sessions regression after the `keepFocus` move | Chrome: <ul><li>focus-keep: all pass, incl. a live successful start;</li><li>focus during 17 s of polls: kept at 1440 and 390;</li><li>segmented focus: kept;</li><li>Start visibility, both themes: row at 276–346 px, focus on Start;</li><li>successful-delete focus, light 1440 and dark 390: following row, previous row, then `#h-live`, all pass.</li></ul> WebKit: the 12 Sessions focus cases all pass. Disposable sessions deleted. |
| R8 | Panel text against HEAD (committed app served from a scratch copy on port 5174, fixtures) | The prediction panel, evidence panel, finding, run labels, hidden table and lane titles are identical in 8 cases: ready ×2, abstained, in-sample, timeline done, both overlay states, `job_queue_full`. The §16 isolation tests pass. |

### 3.3 Final reruns on the final code

The timeline-Retry fallback (deviation 4) was the last code change. R4 was rerun after it, in this order.

| Run (local time) | Result | Cause |
|---|---|---|
| Chrome, 20:2x–20:34 | 1440: 8 of 8 pass. 390 not run: a `Runtime.evaluate` timed out, then the script crashed | The Mac was in **Idle Sleep from 20:21:09 to 20:34:21** (`pmset -g log`) |
| WebKit, 20:34–20:41 | A, B, C0 and C pass at 1440 and 390. **E and D fail at both:** focus stayed on "Stop waiting", and the status never left "Timeline: 200 cut times…" | The run started as the Mac woke at 20:34:21, behind the lock screen. The app pauses job polls while `document.hidden` (by design), so the job never appeared to finish. The cause is inferred from the timing and the frozen status; it is not proven. The harness's summary also wrongly said "FAILS 0": it did not count unquoted results. Fixed. |
| Chrome, diagnostic, 20:42–20:47 | 1440: 8 of 8 pass; then the browser stopped answering CDP in the trailing wait; 390 not run | Not fully explained: only a 3 s display-off (20:45:33) was logged |
| Chrome probe, with interception | evaluate timed out at about 40 s after Stop waiting | The lid was closed: Clamshell Sleep at 20:50:01 |
| Chrome probe, no interception, awake | responsive for 150 s; main-thread task time 0.00–0.05 s per 5 s | — |
| **Chrome, final, 21:02–21:09** | **16 of 16 pass at 1440 and 390**; visibility `visible` at step C | A later stall in the trailing wait (after every case) matches Idle Sleep at 21:09:37 |
| **WebKit, final, 21:49:54–21:57:11** (Mac awake and unlocked, at your request) | **12 of 12 pass at 1440 and 390, including E and D**; visibility `visible` at step C in both | No sleep or display event logged in the window. The run used the corrected result parser and deleted its session. |

**What the evidence shows:**
- The app's main thread was idle before every stall (the probes measured 0.00–0.05 s of task time per 5 s), so
  no app loop is involved.
- Every stall but one coincides with logged sleep.
- The harness now enables request interception only for cases F and G. It was briefly suspected; the clamshell
  timing later explained that probe. The change is harmless either way.

**WebKit E and D on the final code were first left unverified,** because the screen stayed locked after 20:41. I did
not keep the display awake or unlock anything to force a run. At your request they were rerun once you had the Mac
awake and unlocked (last row of the table), and both pass at both widths. That run supports the lock-screen
explanation for the 20:34 failure: with the page visible, both cases pass.

### 3.4 WebKit (WKWebView, not Safari.app)

Real data, 3 widths × 2 themes:
- the geometry equals Chrome: title 77 / 129 / 249, strip bottom 530 / 582 / 670, τ readout under the strip at 390;
- the same lane titles and clipped counts;
- overflow 0.

The handle stays 24 × 24 there: a macOS WKWebView has a fine pointer, so the coarse-pointer box does not apply, as
intended. Screenshots: `wk_replay_*`.

## 4. Performance against Phase 5.2

Same harness (`perf.mjs`), machine and procedure: a real russellmitchell session with a 200-cut timeline.

| Replay | FCP median | Idle main thread | Scroll | Long tasks | Activity rects |
|---|---|---|---|---|---|
| 5.2 light / dark | 28 / 24 ms | 0.10 / 0.10 % | 59.1 / 59.4 fps | 0 / 0 | 816 |
| **5.3 light / dark** | **24 / 28 ms** | **0.09 / 0.10 %** | **60.3 / 60.4 fps** | **0 / 0** | 854 (each of the 38 clipped bins draws 2 rects) |

**τ drag** (new, plan §8): a 2 s mouse drag from the handle on the real session ran at 60.2 / 60.3 fps, with no long
tasks. The CDP input made the drag last 4.2 s.

Sessions and Model were within noise of 5.2. Sessions: FCP 28 / 28 ms, idle 0.73 / 0.68 %. Model: FCP 24 / 24 ms,
idle 0.11 / 0.09 %. All screens scrolled at ≥ 60 fps.

## 5. Deviations from the plan

1. **Inspector: `panel-void` is replaced by `ragged-row` (D-R4). Kept as an intentional layout trade-off, at your
   decision.**
   - The two warnings describe the same fact from either side: the evidence panel holds more content than the
     prediction panel.
   - Stretched panels give an empty card bottom (`panel-void`); content-sized panels give unequal bottoms
     (`ragged-row`). The difference is 276 px on fixtures (three warnings in the evidence panel) and 66 px on real
     russellmitchell data (one warning).
   - Acceptance criterion 3 ("no new finding") is not met literally. The trade-off is accepted instead.
   - **Visual review** (1440, light and dark, fixture and real data; `after_replay_*_1440`, `after_state_*_light_1440`):
     - each panel ends with its normal 24 px inner padding, a closed border and rounded corners;
     - the prediction panel's last line is the consistency note; the evidence panel's is Inputs → Request id;
     - there is no clipped or truncated text, no empty card interior and no overlap;
     - the space beside the shorter panel is page background, and nothing follows the row that could misalign.

     Neither panel reads as incomplete or broken. At 768 and 390 the panels stack, so the warning does not apply.
   - The sizing implementation (`.replay-grid { align-items: start }`) is unchanged.
2. **Steps were coded in one pass, then gated in order.** The code for 5.3.1–5.3.4 was written before the first
   gate ran. The gates then ran step by step:
   - 5.3.1: R4, R7;
   - 5.3.2: R5;
   - 5.3.3: unit tests, R2, R3, R6;
   - 5.3.4: R1, inspector.

   Two defects were found and fixed by those gates (deviations 4 and 6).
3. **Clipped-bins list (new).** The plan gave exact counts only through tooltips and the hidden table. Tooltips
   need a mouse, and the hidden table serves screen readers only. Requirement 2 asks for the exact count to be
   available to everyone, so a collapsed `<details>` list was added under the axis. It is keyboard and touch
   reachable and adds 28 px to the strip panel at 1440.
4. **Focus on timeline start.** R4 found that pressing Enter on "Run timeline" dropped focus to `body`: the button
   disables itself. This was a pre-5.3 defect.
   - Focus now moves to "Stop waiting".
   - A timeline Retry falls back to "Stop waiting" while "Run timeline" is disabled.
   - Both are inside D-R6's scope; neither was itemised in the plan.
5. **Overlay guard.** `gone()` sets `st.ready = false`, so an ended session no longer requests `/reference` on the
   next status change. This is not in the plan. It is one line and only stops a request whose result could not be
   shown.
6. **Loading frame overflow (found and fixed).**
   - The first loading frame overflowed the phone by 46 px. On phones the title row is a wrapping flex column,
     whose line is as wide as its widest item: the 420 px grey bar. Fixed with `width: 100%` on that block.
   - The overflow check had missed it: under mobile emulation `innerWidth` grows with the content. All 390 checks
     now measure `scrollWidth − 390`.
   - Sessions, Model, Replay and the picker were rechecked that way: 0 overflow, so the Phase 5.2 figures stand.
7. **Phone title row is 249 px, not the ≈ 210 estimated.** The finding sentence wraps to three lines.
   - The SVG is wholly in the first screen (bottom 670 of 844).
   - The strip *panel*, which includes the τ readout, status and precondition, ends below it.
   - "Next action" is at 1,016 px. The plan did not promise it in the first screen; it was 1,040.
8. **Only the primary button moves τ.** The shared drag path ignores right and middle presses (`e.button > 0`).
   Before 5.3 they also moved τ.
9. **The cap depends on the bin size.** At 390 the strip uses 30 min bins instead of 10 min, so the caps differ.
   For example, Suricata has a burst at 1440 but not at 390, and its title changes accordingly. The title always
   states the current scale.

## 6. Open items

1. ~~Safari.app manual check pending~~: done by the project owner; all 7 steps passed, in both themes (§7.2). No
   code changed after the final regression, so no check needed a rerun (§10).
2. **The `ragged-row` WARN:** accepted as an intentional trade-off (deviation 1); no action.
3. ~~WebKit R4 cases E and D not re-verified~~: resolved; 12 of 12 pass on the final code (§3.3).
4. **Real touch hardware is untested.** Touch was checked with Chrome's touch emulation only. VoiceOver is untested.
   Firefox is untested.
5. **"Next action" below the first screen at 390** (1,016 px). A further gain would need a smaller title, or moving
   the finding sentence below the strip; neither is planned.
6. **"Detectors observed" wraps after a comma** in the 376 px evidence column (noted in the plan, unchanged).
7. **Harness notes, not app defects.**
   - A full-page CDP capture taken after resizing the viewport starts mid-page. The 5.3 screenshots use a fresh
     page per width.
   - Runs while the Mac sleeps stall (§3.3). The final Phase 5.0 checks and pytest ran under `caffeinate -i`, which
     blocks idle *system* sleep for that command only. The display still slept and the screen stayed locked; no
     setting was changed.

## 7. Safari

| Tier | Who ran it | What it covers |
|---|---|---|
| Manual Safari.app | the project owner, 2026-12-12 | the 7-step checklist below, Light and Dark themes: **all passed** |
| Automated WebKit (WKWebView) | automated harness, 2026-12-12 | layout at 3 widths × 2 themes on real data; R4 focus cases A–E at 1440 and 390 on the final code (12 of 12, §3.3); the Sessions focus cases (R7) |
| Not tested | — | real touch hardware, VoiceOver, Firefox |

### 7.1 Checklist (desktop window plus Responsive Design Mode, Light and Dark)

Start a held-out **russellmitchell** session in Sessions and open its replay. Click **Run timeline** and wait for
"Timeline done".

1. **1440, lanes:**
   - the Wazuh, Suricata and AMiner lanes show visible activity, not a flat line;
   - each lane title reads like "Wazuh · scale 0–107 per 10 min · max 7,706 · 20 bins clipped";
   - a few tall bars show a small gap near their top.
2. **1440, clipped list:** open "Clipped bins (38): exact counts" under the axis. Rows list detector, bin start
   (UTC) and count; one Wazuh row reads 7,706.
3. **1440, handle drag:**
   - press on the small blue square on the axis and drag it left;
   - τ follows, and on release the "Prediction at …" heading changes to the new time once;
   - clicking elsewhere on the strip still moves τ.
4. **1440, keyboard (Option+Tab to reach buttons):**
   - focus the τ handle and press ← three times: τ steps, and focus stays on the handle;
   - Tab to "not a probability", then press ← on the handle again: focus stays on "not a probability" after the new
     prediction arrives;
   - press Return on Run timeline: focus is on "Stop waiting" and stays there while the count rises;
   - leave it until "Timeline done": focus is on "Run timeline";
   - press Return on Run timeline again, then Return on "Stop waiting": focus is on "Run timeline".
5. **390 (Responsive Design Mode, iPhone size):**
   - Predict at τ and Run timeline sit side by side, with Session details below;
   - the τ readout appears under the strip;
   - the date line breaks between dates, never inside one;
   - there is no sideways scrolling.
6. **Loading and not-ready:**
   - reload the replay page: grey bars appear in the final layout, then the data;
   - start a new session and open its replay at once: the title, strip panel ("Session is …") and both panels show
     until it is ready.
7. **Both themes:** repeat 1 and 5 in the other theme.

### 7.2 Manual Safari.app results

As reported by the project owner. These results were not observed by the automated runs, and nothing here is
taken from the automated WebKit results.

| Step | Result |
|---|---|
| 1. 1440, lanes | pass |
| 2. 1440, clipped list | pass |
| 3. 1440, handle drag | pass |
| 4. 1440, keyboard (incl. E and D) | pass |
| 5. 390 | pass |
| 6. Loading and not-ready | pass |
| 7. Both themes | pass |

Themes: Light and Dark. The report records no further detail, for example which window or Responsive Design Mode
sizes were used per step, because none was given. Still untested: VoiceOver, real touch hardware, Firefox.

## 8. Screenshots (`reports/phase5_3_screens/`, 44)

- `before_replay_*`, `after_replay_*`: real data with a 200-cut timeline, both themes, 1440 / 768 / 390, full page
  (12).
- `before_replay_*_390_fold`, `after_replay_*_390_fold`: the phone's first screen (4).
- `after_replay_*_1440_clipped_open`: the clipped-bins list open (2).
- `before_state_*`, `after_state_*`: on fixtures, light 1440 and dark 390 (20):
  - loading, not-ready, `invalid_input` and session expired, before and after;
  - closed and not-found, after only.
- `wk_replay_*`: WebKit, real data, both themes, three widths (6).

## 9. Unchanged

- Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`):
  `git status --porcelain` on them is empty.
- Backend, API, ML, model artifacts, datasets, research results and prediction semantics: no file outside `app/` and
  `reports/` is modified.
- Phase 5.1 and 5.2 committed behaviour: confirmed by R6 (K1–K7 identical) and R7.
- The paused `attack.py` / live-telemetry investigation: untouched.
- Every session created by the check scripts was deleted. Two were left behind by a crashed WebKit run: identified
  by creation time and recipe, deleted by id, and the script fixed. The server had 0 live sessions at the end.

## 10. Final regression

Run on the final code after every code change. The repository was not written during pytest: the
`git status --porcelain` digest was identical before and after. The Safari.app check came afterwards and changed no
code, so no check needed a rerun. Afterwards only this report changed; the `app/` diff is the one tested.

| Check | Result |
|---|---|
| `pytest -q tests` (full suite) | **949 passed**, 0 failed, 0 skipped, 40 warnings (the same warning lines as Phase 5.2), 556 s |
| `node --test app/test/*.test.mjs` | **46 passed**, 0 failed |
| Design lint `--app app` | **0 FAIL, 0 WARN** |
| Inspector, 3 screens × 3 widths × 2 themes | Sessions, Model: D1 gradient FAIL only. Replay: D1 + `ragged-row` WARN (deviation 1). |
| Phase 5.0 browser checks (`checks.mjs`) | **26 PASS, 0 failing** |
| R4 Chrome (final code) | **16 of 16** |
| R4 WebKit (final code, Mac awake and unlocked) | **12 of 12**, including E and D (§3.3) |
| `git diff --check` | clean |
| Protected paths | `git status --porcelain` on them: empty |
| Changed files | 7 modified under `app/` (+179 / −52). New: this report, the plan, `phase5_3_screens/` (44 images). |
| Live sessions on the server at the end | 0 |
