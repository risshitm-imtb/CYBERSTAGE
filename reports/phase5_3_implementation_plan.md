# Phase 5.3: Replay screen and strip visual pass — implementation plan

**Status:** proposal, awaiting approval. Nothing in this document has been implemented.

**Basis:**
- the approved Phase 5 direction (`reports/phase5_implementation_plan.md`), in particular the invariants in §1.3;
- the Phase 5.1 component layer (`7f80e72`) and the Phase 5.2 Sessions work (`d873d4d`), including its focus
  pattern (`keepFocus`, `reports/phase5_2_sessions.md` §1.1);
- the Replay specification in `reports/stage4_8_frontend_design.md` §8, §11, §12, §15–§18 and §20;
- an inspection of `app/js/views/replay.js`, `app/js/components/strip.js`, `app/js/model/activity.js` and the Replay
  rules in `app/styles/app.css` at `d873d4d` (working tree clean);
- measurements in Chrome over CDP:
  - on real data, using a held-out russellmitchell session with one 200-cut timeline, in both themes;
  - on every Replay fixture state;
  - on the activity counts of three scenarios;
  - with a focus probe and a drag probe.

  Every session the scripts created was deleted, and the server had 0 live sessions afterwards.

**Scope:** the layout and behaviour of one screen, `#/replay/<sid>`:
- the title row, the strip's visual pass, and the prediction and evidence row;
- the §17 states as they appear on Replay;
- the defects found in the audit.

**Not in scope:**
- Model (5.4);
- new data, new endpoints or new features;
- the backend, the API, ML, models and datasets;
- prediction methodology, and what the prediction panel says;
- the Phase 5.0 theme and the Phase 5.1 components, other than the shared focus helper in §5;
- the reference-overlay isolation rules (§16), which are unchanged.

## 1. Audit of the current screen

### 1.1 Structure

`build()` renders three blocks:

1. **Title row** (`.replay-title`):
   - left: `h1` (the scenario), the subline (model · alerts · span) and the finding line;
   - right (`.side`): the τ readout (`.tau-box`) and three actions: **Predict at τ**, **Run timeline** and
     **Session details**.
2. **Strip panel:**
   - a chart head;
   - `.strip`, holding the SVG and the `role="slider"` handle;
   - `.tl-status`, the checkpoint option and the precondition note.
3. **`.replay-grid`:** the prediction panel (`span-8`) and the evidence panel (`span-4`).

What gets re-rendered, and when:
- `renderPrediction()` replaces both panels on every delivered prediction.
- `status()` replaces `.tl-status` on every job poll.
- The strip redraws on every prediction, poll and resize.

Before `getSession` returns, `load()` renders nothing. `waiting()` and `gone()` each render a single panel.

### 1.2 Measurements (real data: russellmitchell, held-out, 200-cut timeline; both themes identical)

| | 1440 | 768 | 390 |
|---|---|---|---|
| Title row height | 77 | 129 | **331** |
| Strip panel top / height (SVG) | 182 / 446 (294) | 234 | **436** |
| Prediction panel top | 640 | 712 | 1,088 tall |
| "Next action" bottom (first screen 900 / 1024 / 844) | 774 ✓ | 846 ✓ | **1,040 ✗** |
| Empty space at the bottom of the prediction panel | **91** (about 300 with fixtures) | 25 | 0 (stacked) |
| Page height | 1,445 | 2,184 | 2,802 |
| Horizontal overflow | 0 | 0 | 0 |
| τ handle box | 24 × 24 | 24 × 24 | **24 × 24** (touch target needs 44) |

On real data, the strip draws:
- 816 activity rectangles;
- 7 stage runs, 3 of them labelled.

### 1.3 Activity-scale legibility (linear, 48 px lane, 600 s bins, held-out sessions)

"Floor" means the share of non-zero bins that are drawn less than 1.5 px tall, which reads as an empty lane.

| Scenario | Lane | Non-zero bins | Max / p99 / median | Floor, scaled to max (today) | Floor, cap at p99 | Floor, cap at p95 (bins clipped) | Floor, sqrt |
|---|---|---|---|---|---|---|---|
| russellmitchell | Wazuh | 420 | 7,706 / 135 / 28 | **100 %** | 16 % | 16 % (20) | 29 % |
| | Suricata | 300 | 368 / 268 / 12 | 39 % | 39 % | 21 % (14) | 0 % |
| | AMiner | 96 | 3,453 / 3,453 / 2 | **99 %** | 99 % | 45 % (4) | 70 % |
| fox | Wazuh | 525 | 209,347 / 201 / 48 | **99 %** | 17 % | 10 % (25) | 99 % |
| | Suricata | 242 | 608 / 292 / 20 | 47 % | 28 % | 16 % (12) | 0 % |
| | AMiner | 298 | 5,323 / 1,773 / 1 | **99 %** | 98 % | 0 % (14) | 88 % |
| wilson | Wazuh | 680 | 212,109 / 332 / 87 | **100 %** | 22 % | 21 % (33) | 86 % |
| | Suricata | 595 | 576 / 470 / 92 | 13 % | 13 % | 13 % (0) | 0 % |
| | AMiner | 258 | 3,200 / 2,119 / 1 | **98 %** | 98 % | 0 % (12) | 78 % |

The cap applies only when the lane maximum is more than twice the percentile; otherwise the lane is scaled to its
maximum.

Today, the Wazuh and AMiner lanes show a flat 1 px line with one or two spikes: the burst sets the scale, and nothing
else is visible. A sqrt scale does not fix the 1,000× bursts (fox and wilson Wazuh: 86–99 %). A cap at the 95th
percentile does: no lane is above 45 % at the floor, and at most 33 bins (by definition at most 5 % of the non-zero bins) are clipped.

### 1.4 Problems found

| ID | Problem | Evidence |
|---|---|---|
| P1 | **Phone title row is 331 px.** The τ readout sits above the strip, and the three actions stack as full-width 44 px buttons. The strip starts at 436, and the next action is at 1,040, past the first screen. §18 places the τ readout *under* the strip on the phone. | §1.2; `live_*_390.jpg` |
| P2 | **The phone subline breaks inside a timestamp** ("2022-01- / 21 …"). | `live_light_390.jpg` |
| P3 | **The τ handle is 24 × 24 on touch.** §18 requires ≥ 44 px. | §1.2 |
| P4 | **Dragging the handle does nothing.** The handle covers the SVG at its own position and has no pointer listeners (only `keydown`). A drag that starts on it leaves τ unchanged, while a click on the SVG next to it moves τ. The handle is also styled `cursor: grab`. Confirmed with a CDP drag (`handledrag.mjs`). | `strip.js`; probe |
| P5 | **Activity lanes are unreadable** on Wazuh and AMiner: 98–100 % of non-zero bins at the floor (§1.3). | §1.3 |
| P6 | **Empty space in the prediction panel at 1440.** The grid stretches the prediction panel to the evidence panel's height (91 px on real data, about 300 with fixtures). This is the inspector's long-standing `panel-void` WARN. | inspector; §1.2 |
| P7 | **Re-renders drop keyboard focus.** <ul><li>Focus on the "not a probability" tip falls to `body` when a new prediction arrives.</li><li>Focus on **Stop waiting** falls to `body` within 2.5 s, because of the job polls.</li><li>The τ handle already keeps focus.</li></ul> This is the same defect class as 5.2 §1.1. | `replayfocus.mjs` |
| P8 | **`loading` is a blank page** until `getSession` returns. §17 asks for the final layout with flat grey bars at their real size (open item from 5.1). | `states/loading_*` |
| P9 | **`session_not_ready` shows one plain panel.** §17: "The strip and panel keep their frames". | `states/not_ready_queued_*` |
| P10 | **`invalid_input` lands in the wrong place.** <ul><li>The message appears in the prediction panel.</li><li>The evidence panel's 220 px skeleton never resolves, and does the same after any prediction error with no earlier prediction.</li><li>§17: "The predictor's message under the τ readout".</li></ul> | `states/invalid_input_*` |
| P11 | **Ended states lose the scenario name.** Expired, closed, lost, not-found and failed sessions all show the heading "Replay", even when the stored recipe names the scenario. The frame and actions are otherwise correct. | `states/session_*`, `closed_*`, `failed_*` |

Observed, but no change is proposed:
- **τ appears three times:** in the readout, the finding line and the panel heading. The heading names the τ of
  the prediction it shows. While τ moves, the heading lags by one debounce, which is honest: it never claims a τ it
  was not computed for.
- **"Detectors observed"** wraps after a comma in the 376 px evidence column.
- The reference overlay is off on the live server (legend: "Reference overlay off (server setting)"). Fixtures
  cover the on, disabled and mismatch cases.
- **States already correct:** abstained, in-sample, timeline done, `job_queue_full`, `job_expired`, both overlay
  states and the picker are all fine. Horizontal overflow is 0 in every state.

## 2. Invariants (unchanged by 5.3)

1. **Vote share is "not a probability".** The label, the tip and the wording of the prediction panel are unchanged.
2. **The reference lane stays grey.** It is labelled "Reference only (ground truth)" and is never compared with a
   prediction. Reference data reaches only the strip lane and the checkpoint option (§16; the import-graph and
   byte-identity tests stay green).
3. **Colour never encodes correctness.** The hue appears only on the τ line, its handle and the run at τ. Clipped-bin
   marks (D-R1) use ink, not the hue.
4. **No live-data styling** and **numbers appear at once**: no tweens, pulses or counters.
5. **Every §17 state keeps its frame, text and action.** 5.3 adds frames where they are missing (P8–P10) and removes
   none.
6. **Honesty rules of §11 hold:**
   - no interpolation between cut times;
   - uncomputed spans stay "not computed";
   - the precondition note sits under the strip;
   - the hidden data tables keep exact counts.
7. **Prediction and timeline behaviour is unchanged (§12):**
   - the debounce and latest-only queue;
   - the 1 s job polling, "Stop waiting" and the keep-alive;
   - the keyboard steps.
8. **No new data.** Every value shown already comes from `/sessions/{sid}`, `/activity`, `/predictions`, `/jobs` or
   `/reference`.

## 3. Decisions requested

| ID | Question | Recommended | Alternatives |
|---|---|---|---|
| **D-R1** | Activity scale (P5). **This amends design §11** ("own linear y-scale, with its maximum labelled … No log scale"). | **Linear, capped at the lane's 95th percentile of non-zero bins** when the maximum is more than 2× that value. <ul><li>The cap is computed in the browser from this session's bins, so it is display only and uses no fold or label information.</li><li>Clipped bins draw at full lane height with a 2 px ink tick on top.</li><li>The lane title says "scale 0–135 per 10 min · max 7,706 · 20 bins clipped".</li><li>Each clipped bin has a `<title>` with its exact count. The hidden table is unchanged.</li><li>Lanes without a burst keep today's title and scale.</li></ul> Still linear and still no log scale; only the top of the lane changes. | (b) Keep the scale as specified: Wazuh and AMiner stay flat lines. (c) sqrt scale: non-linear, and leaves fox and wilson Wazuh at 86–99 % floor. (d) Cap at p99: fixes Wazuh but leaves AMiner at 98–99 %. |
| **D-R2** | Phone title row (P1, P2) | **§18 as written, plus two compactions:** <ul><li>The τ readout moves under the strip on ≤ 640 px. The node is moved, not duplicated, on a `matchMedia` change.</li><li>**Predict at τ** and **Run timeline** sit side by side, two 44 px halves.</li><li>**Session details** stays a full-width ghost button below them.</li><li>The subline wraps only at " · ": each segment is `nowrap`, as in 5.2.</li></ul> Estimated title about 210 px; the strip starts near 320, inside the first screen. | (b) The same, with Session details also moved out of the button stack, to a text link in the subline: about 50 px more. (c) Only fix P2. |
| **D-R3** | τ handle (P3, P4) | **Fix both.** <ul><li>A pointer drag that starts on the handle uses the same capture, move and commit path as the SVG. One shared function in `strip.js`.</li><li>Under `(pointer: coarse)` the handle's hit box is 44 × 44; the visible 10 px mark is unchanged.</li></ul> | Fix only the hit box, and leave dragging to the SVG: the handle would keep blocking a 24 px or 44 px patch. |
| **D-R4** | Empty space at the bottom of the prediction panel at 1440 (P6) | **`align-items: start` on `.replay-grid`.** Each panel is as tall as its content. The bottom edges no longer align, and the inspector WARN goes away. | (b) Keep, and keep defending the WARN (Stage 4.8 verification §1). (c) Move the evidence panel's "Inputs" list into the prediction panel to balance heights: changes what sits where, for a cosmetic gain. |
| **D-R5** | Missing state frames (P8–P11) | **Use one Replay frame for every state:** the title row, the strip panel and the two panels. <ul><li>**Loading:** static grey bars at real size (D3: no shimmer).</li><li>**Not ready:** the title shows the scenario and model. The strip panel holds "Session is queued: …" and the polling note. The two panels show "Appears when the session is ready."</li><li>**`invalid_input` and other prediction errors:** the message goes in a `role="alert"` line under the τ readout. Each panel either keeps the last prediction or shows "No prediction at this τ", never an endless skeleton.</li><li>**Ended states:** the heading is the scenario when known (`details.recipe` or the stored recipe), otherwise "Replay".</li></ul> | Fix only P8 and P10, and leave the not-ready and ended layouts as they are. |
| **D-R6** | Focus across re-renders (P7) | **Reuse 5.2's `keepFocus`.** <ul><li>Move it from `views/sessions.js` to `components/dom.js` without changing its behaviour, so Sessions and Replay share one copy.</li><li>Replay applies it to the two panels and to `.tl-status`.</li><li>Replay's own controls get `data-key`s; a component control with no `data-key` is matched by its text.</li><li>When the focused control goes away (Stop waiting at job end, Retry after success), focus goes to **Run timeline** or **Predict at τ**.</li></ul> | Copy the helper into `replay.js` (two copies), or stop re-rendering the panels (a larger change to `renderPrediction`). |

## 4. Layout specification

### 4.1 1440 (desktop, column 1152)

1. **Title row.** Unchanged: `h1`, subline and finding on the left; τ readout and the three actions on the right.
2. **Strip panel.**
   - The lanes and heights are unchanged (stage band 28, activity 3 × 48, axis 24; reference 28 when on).
   - Activity lanes follow D-R1.
   - The handle follows D-R3, so it is draggable.
3. **Prediction and evidence row.** 764 + 12 + 376, top-aligned (D-R4).

### 4.2 768 (tablet, column 720)

- No layout change. The title stacks above the actions, which wrap as a row. The panels stack.
- D-R1, D-R3 and D-R5 apply as at 1440.

### 4.3 390 (phone, column 358)

1. **Title row:**
   - `h1`;
   - the subline, wrapping only at " · ";
   - the finding;
   - then **Predict at τ | Run timeline** as two halves;
   - then **Session details** at full width.

   All three are 44 px tall (D-R2).
2. **Strip panel:**
   - chart head, strip (lanes 32 px), then **τ readout** and bin note, then the timeline status, checkpoint option
     and precondition;
   - the handle hit box is 44 × 44 (D-R3).
3. **Prediction**, then **evidence**. Vote shares stay in one column.

### 4.4 States (D-R5)

| State | Title row | Strip panel | Prediction / evidence |
|---|---|---|---|
| Loading | Grey bar at `h1` size; grey subline bar | Grey block at the strip's height | The existing static skeletons |
| Not ready | Scenario and model | "Session is queued: …" plus the polling note | "Appears when the session is ready." |
| Prediction error, no earlier prediction | Unchanged; error line under the τ readout | Unchanged | "No prediction at this τ" in each panel; Retry next to the error |
| Prediction error after a prediction | Unchanged; error line under the τ readout | Unchanged | The last prediction stays, with its own τ in its heading |
| Ended (410, 404, failed) | Scenario if known, else "Replay" | — (as today) | The error frame and its action, as today |

## 5. File-by-file scope

| File | Change |
|---|---|
| `app/js/views/replay.js` | <ul><li>Phone τ-readout placement (D-R2).</li><li>The one frame for loading, not-ready and ended states (D-R5).</li><li>The prediction-error line under τ, and the panel fallbacks (D-R5).</li><li>`keepFocus` around the panel and status re-renders, plus `data-key`s (D-R6).</li></ul> No change to the queue, polling, debounce, keep-alive, the reference path or the text of any prediction field. |
| `app/js/components/strip.js` | <ul><li>Capped lane scale, clipped ticks and the lane title (D-R1).</li><li>Handle drag through the shared pointer path (D-R3).</li></ul> |
| `app/js/model/activity.js` | `lanes()` also returns `cap` and `clipped` (p95 rule, D-R1), as pure functions. |
| `app/js/components/dom.js` | Gains `keepFocus`, moved from `views/sessions.js`. Its behaviour is unchanged, apart from the element fallback in D-R6. |
| `app/js/views/sessions.js` | Imports `keepFocus` instead of defining it. No behaviour change; 5.2's focus checks are rerun. |
| `app/styles/app.css` | Replay rules only: `.replay-grid` alignment, the phone action halves, subline segments, the τ readout in the strip panel, the coarse-pointer handle box, the clipped-tick style, and the state frames. |
| `app/test/replay.test.mjs` | Unit tests for the cap rule: <ul><li>no cap without a burst;</li><li>p95 with a burst;</li><li>clipped count;</li><li>empty and all-zero lanes.</li></ul> These are added to the existing activity tests. |
| `reports/phase5_3_replay.md` (new) | Results report. It records the D-R1 amendment to design §11 (the design document itself is not edited). |
| `reports/phase5_3_screens/` (new) | Before and after screenshots. |

Unchanged:
- `src/`, `configs/`, `models/`, `data/`, `results/`, `tests/`, `scripts/`, `docs/`;
- `app/vendor/`, `app/fonts/`;
- `theme.css`, `components.css`;
- `model/prediction.js`, `reference.js`, `api.js`, `queue.js`, `voteshares.js`, `reliability-card.js`, `evidence.js`;
- the Model view.

## 6. Accessibility

- **The τ handle** stays `role="slider"`, with the same `aria-value*` attributes and keys. Pointer dragging now
  works from the handle too (D-R3). On touch it meets the 44 px target.
- **The τ readout moving on the phone:**
  - the same node is moved, so there are no duplicate ids or announcements;
  - DOM order equals visual order at each width (readout before the timeline status).
- **Focus** is never dropped by a re-render (D-R6). When the focused control disappears, focus goes to the nearest
  meaningful action, never to `body`.
- **Errors** under the τ readout use `role="alert"` (§20). Predictions and job completion stay in the existing polite
  regions.
- **Clipped bins** are explained in text in the lane title, not by a mark alone. Exact counts stay in the hidden
  table and in each clipped bin's `<title>`.
- **Loading bars** are `aria-hidden`. The frame carries one polite "Loading session" status.
- **Reduced motion, reduced transparency and forced colours:** no new motion. The clipped tick uses ink, which
  forced colours keep.

## 7. Tests and checks

### 7.1 Unchanged gates

- `pytest -q tests`: 949 passed, run with no repository writes during the run.
- `node --test app/test/*.test.mjs`: the existing suite, plus the new cap tests.
- Design lint `--app app`: 0 FAIL, 0 WARN.
- Inspector, without `--allow`, on 3 screens × 3 widths × 2 themes. Expected: only the D1 gradient FAIL. Replay's
  `panel-void` WARN goes away under D-R4.

### 7.2 Browser checks (Chrome over CDP, WebKit where noted; scripts in the session scratchpad)

| ID | Check | Pass |
|---|---|---|
| R1 | Geometry on real data at 1440, 768 and 390, in both themes | Title ≤ about 220 px and strip inside the first screen at 390; 1440 and 768 no worse than §1.2; overflow 0 |
| R2 | Activity lanes on russellmitchell, fox and wilson | Floor share and clipped count match §1.3's p95 column; titles show scale, max and clipped count; the hidden table is unchanged |
| R3 | Handle drag with mouse (CDP) and touch emulation; hit box under `pointer: coarse` | A drag from the handle moves τ and commits one prediction; hit box ≥ 44 × 44 on coarse pointers |
| R4 | Focus: the tip during a new prediction; Stop waiting through polls and job end; Retry after success; the handle (regression) | Focus kept, or moved to the named fallback; never `body` (Chrome and WebKit) |
| R5 | Every Replay fixture state at light 1440 and dark 390 | Each keeps its frame, text and action; loading and not-ready show the full frame; no skeleton remains after an error |
| R6 | K7 invariants: reference lane colour, no hue in vote shares, no correctness marks, hue pixels only on τ, handle and run | Unchanged from 5.2 S8 |
| R7 | Sessions regression after the `keepFocus` move: 5.2's `focuskeep` and delete-focus checks | Same results as 5.2 |
| R8 | §16 isolation tests and the in-sample and abstained fixtures | Green; the panel text is unchanged |

### 7.3 Manual

- **Safari.app**, run by you and recorded as in 5.2, in Desktop and Responsive Design Mode, both themes:
  - dragging the handle;
  - the phone title and the τ readout under the strip;
  - clipped lanes;
  - keyboard focus after a prediction;
  - the loading and not-ready frames.
- **Firefox:** untested unless you choose otherwise.

## 8. Performance

The cap adds one sort per lane per activity response (at most 2,000 values), not per frame. The τ drag path is
unchanged. Measured with the same `perf.mjs` against the 5.2 Replay numbers:

| Theme | FCP | Idle CPU | Scroll |
|---|---|---|---|
| Light | 28 ms | 0.10 % | 59.1 fps |
| Dark | 24 ms | 0.10 % | 59.4 fps |

Pass: no long tasks, FCP within noise, scroll ≥ 58 fps, and τ drag on the real session without dropped frames
(≥ 55 fps during a 2 s drag).

## 9. Acceptance criteria

1. D-R1 to D-R6 are implemented as approved.
2. P1–P11 are fixed, with before and after screenshots.
3. The §7 gates and checks R1–R8 pass. The inspector shows no new finding.
4. The §2 invariants hold, and no file outside §5 changes.
5. The report `reports/phase5_3_replay.md` lists:
   - files, tests, measurements and deviations;
   - the §11 amendment, if approved;
   - open items.

## 10. Implementation sequence and review gates

| Step | Content | Gate |
|---|---|---|
| 5.3.1 | Shared `keepFocus` and Replay focus (D-R6, P7) | JS tests; R4, R7 |
| 5.3.2 | State frames and the error line (D-R5, P8–P11) | R5; screenshots in both themes |
| 5.3.3 | Strip: capped scale (D-R1) and handle drag and hit box (D-R3) | Cap unit tests; R2, R3, R6 |
| 5.3.4 | Layout: phone title and τ readout (D-R2), grid alignment (D-R4), subline (P2) | R1; inspector; screenshots at 3 widths |
| 5.3.5 | Verification: full gates, inspector, R1–R8, performance, report and screenshots; then the Safari checklist for you | All of §7, plus §9 |

After each step, its tests are run and screenshots inspected in both themes. Nothing is committed until you
approve.

## 11. Risks

| Risk | Mitigation |
|---|---|
| A capped scale could be read as hiding bursts | <ul><li>The title states the scale, the max and the clipped count.</li><li>Clipped bins are marked and carry their exact count.</li><li>The hidden table is exact.</li><li>Lanes without a burst are unchanged.</li><li>The amendment is recorded in the report.</li></ul> |
| The cap differs between sessions of the same scenario at different widths (bin size changes) | It is recomputed with each activity response; the title always states the current scale. This is the same behaviour as today's per-response maximum. |
| Moving the τ readout on resize loses focus or announcements | The readout holds no focusable control. It has no live region (the finding line does), so moving it announces nothing. R1 runs a resize across 640 px. |
| The handle drag starts a prediction storm | It goes through the existing `onTau` / `onCommit` path: one commit on pointer-up, debounced and latest-only. R3 counts the requests. |
| Moving `keepFocus` breaks Sessions | The function moves unchanged. R7 reruns 5.2's focus and delete checks in Chrome and WebKit. |
| `align-items: start` makes the row look ragged | The panels already differ in content, and the gap is now visible as page background instead of an empty card. This is reviewed on the 1440 screenshots; option (b) stays available. |

## 12. Not decided here

- Model (5.4).
- The paused **`attack.py` / live-telemetry extension**. It is a separate workstream; nothing for it was written or
  changed, and it does not affect this plan.
