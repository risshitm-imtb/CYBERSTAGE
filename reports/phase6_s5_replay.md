# Phase 6 · S5: Attack Replay redesign

Status: **implemented and verified, awaiting approval.** Nothing is committed, staged, pushed or tagged. S6 has not started.

Replay is now an investigation workspace with five parts:
- an investigation header;
- a three-group telemetry timeline (Observed, Model output, Ground truth) with an explicit τ boundary;
- an explicit-only prediction workflow with five result states;
- a result panel that shows the server's response verbatim;
- an evidence panel that always names the τ it belongs to.

The backend, API contract, ML, data, methodology and protected paths are unchanged.

**Incident during verification (read first).** The live end-to-end script deleted a session that it did not create: `MUzQtRp5.CzkXh9-oYGWFmD8YciJYjw`, a fox, held-out session that existed before the run.
- **What went wrong.** The script was copied from S2. Its precondition "no live sessions" only logged a FAIL and kept going. It then took its session id from the first "Open replay" link, which was that pre-existing session, and deleted it through the UI at 17:17:00 UTC.
- **What it means for you.** The deletion cannot be undone. If that session was yours, it needs to be started again from Sessions (fox · held-out).
- **The session the run itself created.** The failed run also created `MUzQtRp5.OYhxRJs_8JvPcMQtHxKQvg` (russellmitchell) and left it running. Its recipe and creation time (17:16:02) match that run. There is no access log to prove it belongs to the run, so it was **not** deleted. It expires on its own (idle TTL, 18:16 UTC).
- **The fix.** The script now records every session that exists before the run and takes its id only from its own `POST /sessions` 202 response. It aborts before touching anything if it has no such id, and it deletes only that id.
- **The re-run.** The fixed script passes 34/34, and the pre-existing session was untouched: the session list was identical before and after.

## 1 Design decisions

| Decision | Why |
|---|---|
| **Prediction is explicit only.** Nothing predicts on open, on a τ drag or on a key; only *Predict at τ* (or Enter on the τ handle) sends a request. | The brief says "do not trigger predictions automatically". This replaces Phase 5's predict-on-open and the debounced predict on τ commit (`PREDICT_DEBOUNCE_MS` was removed). |
| **No duplicate requests.** Predict is `aria-disabled` while a request is in flight and while the shown result is fresh for the current τ. The queue is `latestOnly` with `delay: 0`. | Double and triple clicks send exactly one request (verified in Chrome, WebKit and live). |
| **Five result states:** `empty`, `loading`, `fresh`, `stale`, `error`, computed by the pure function `resultState()` in `model/prediction.js`. | Prevents stale or failed results from looking fresh. **Stale:** the chip says *Out of date*, a ribbon names both τ values, the hero is greyed, and the strip shows a dashed line at the result's τ. **Error:** the chip says *Request failed*, the error and its code sit under the τ bar with a Retry button, and any earlier result is labelled as not for this τ. |
| **Timeline groups.** *Observed* has a "Model input · before τ" side and a "Not used for prediction" side. *Model output* holds the timeline runs. *Ground truth* is reference only and appears only while the overlay is on. | Separates the three kinds of information the brief lists. |
| **Region after τ.** A surface-coloured shade (0.62) plus a hatch, labelled *Not used for prediction*, starting exactly at the τ line (offset 0 px, checked). | Marks future telemetry without hiding the bars or implying it was supplied. |
| **The τ marker uses the text ink, not the accent.** | The accent blue is also the Wazuh series colour. |
| **Suricata gets a neutral series colour** (`--series-suricata`: light `#6b7588`, dark `#8f9bad`), and the lane order is Suricata, Wazuh, AMiner. | No third hue clears both the existing series colours and the reserved status colours: teal reads as positive green, orange as warning, violet and cyan as too close to blue. The neutral sits beside blue only. Validator results are in §1.1. |
| **Tooltip on each bin.** It shows the bin span `[t, t+bin_s)` in UTC, the date, the served count per detector, the total, and the bin's side of τ (Before / Contains / After). It appears on hover, while the τ handle has focus, and during a drag; Escape hides it. | §3 asks for accurate timestamps and counts. All values come from the `/activity` bin, and nothing is interpolated. The bin that holds τ is labelled "only its alerts before τ are used". |
| **Phone layout is redrawn, not shrunk.** Below 560 px of plot there is no gutter, lane labels sit inside the lanes with a halo, lanes are taller, a 44 × 44 px handle appears under a coarse pointer, and there are step buttons with a touch drag. | §10 says not to simply shrink the desktop timeline. |
| **Ground truth stays lane-only, with no right/wrong marks against the prediction.** | Keeps the existing rule that the dashboard never compares a prediction with the reference. The header states "reference only, never a model input" or "predictions do not depend on it". |
| **The header shows no session expiry.** | Each prediction refreshes the TTL, so a displayed expiry would go stale. Expiry stays on Sessions. |
| **The session switcher reads `GET /sessions`** (lists ready sessions as "scenario · model"). | A list read does not refresh any session's TTL. |
| **Motion** is limited to the approved `@keyframes enter` on a new result and the `.btn[aria-busy]` spinner. Both are off under `prefers-reduced-motion` (checked). | §9. |

### 1.1 Series palette validation (dataviz `validate_palette.js`, run on the shipped colours)

| Mode | Lightness | Chroma floor | CVD (worst adjacent) | Normal vision (worst adjacent) | Contrast vs surface |
|---|---|---|---|---|---|
| light (`#6b7588,#0a5cff,#b8329a` on `#ffffff`) | PASS | FAIL: `#6b7588` 0.032, reads grey (intended) | PASS ΔE 15.7 protan, tritan 8.5 | PASS ΔE 22.0 | PASS ≥ 3:1 |
| dark (`#8f9bad,#4d8dff,#d468b8` on `#141d29`) | PASS | FAIL: `#8f9bad` 0.03, reads grey (intended) | PASS ΔE 10.5 protan, tritan 9.1 | PASS ΔE 15.5 | PASS ≥ 3:1 |

The chroma FAIL is the deliberate choice of a neutral. Identity never relies on colour alone: every lane is labelled by name, the tooltip names each detector, and an SR table exists.

## 2 Data sources (everything shown comes from a response; nothing is invented)

| UI element | Source |
|---|---|
| Header: scenario, state, model key, in-sample, short session id | `GET /sessions/{sid}` (`recipe`, `state`, `model`) |
| Telemetry "N alerts after de-duplication" and the per-detector split | `GET /sessions/{sid}` `data.alerts`, `data.alerts_by_source` |
| Span | `data.t_first`, `data.t_last` |
| Integrity "N of M files verified", manifest | `integrity.files`, `integrity.manifest_sha256` |
| Ground-truth fact and lane | `GET /reference/{scenario}` (503 when the server setting is off) |
| Timeline bars, tooltip counts, clipped-bins table | `GET /sessions/{sid}/activity?bin_s=` (bin size chosen for the width) |
| Model-output runs | `POST /sessions/{sid}/timelines` → `GET /jobs/{id}` |
| Prediction hero, vote shares, note | `POST /sessions/{sid}/predictions {tau}` → `result.prediction`, `confidence.{next_action,next_stage}.top_vote_share`, `confidence.note` |
| Model, τ, Alerts before τ, At or after τ, Request id | the same response: `model_selection`, `tau_*`, `evidence.alerts_before_tau`, `evidence.ignored_future_alerts`, `request_id` |
| Session switcher | `GET /sessions` |

Vote share is labelled "vote share" everywhere, with a "not a probability" tip. No string on Replay calls it a probability, confidence or certainty; this is checked in Chrome fixtures, live and e2e.

## 3 Causal behaviour

- The request body is exactly `{tau}`, and τ equals the handle's `aria-valuenow`. This was verified with a double click in fixtures, live and e2e.
- Moving τ (keys, buttons, drag, touch) sends **no** request; checked in Chrome, WebKit, live and e2e.
- **Live verification against the bins (russellmitchell, held-out, 1 h bins).** τ was placed on five bin edges. Each row shows `alerts_before_tau`, the number of alerts in the bins wholly before τ, the alerts ignored at or after τ, and the session total.

  | τ (bin k) | alerts_before_tau | Σ bins before τ | ignored | before + ignored |
  |---|---|---|---|---|
  | 1642759200 (10) | 2,024 | 2,024 | 34,334 | 36,358 |
  | 1642809600 (24) | 6,325 | 6,325 | 30,033 | 36,358 |
  | 1642896000 (48) | 11,848 | 11,848 | 24,510 | 36,358 |
  | 1642982400 (72) | 18,800 | 18,800 | 17,558 | 36,358 |
  | 1643032800 (86) | 34,209 | 34,209 | 2,149 | 36,358 |

  The activity bins sum to `data.alerts` (36,358).
- **Half-open boundary.** Moving τ to τ + 1 s at bin 24 returned 6,325 → 6,325, so only alerts in [τ, τ + 1) could be added, and there were none.
- **In the UI** (live, τ 2022-01-23 09:24 UTC), "Alerts before τ: 13,598 used as input" and "At or after τ: 22,760 ignored" equal the response, and they sum to 36,358.
- **Ground truth is never sent.** Prediction bodies contain only `tau`, `/reference` answered 503 (overlay off), and the prediction panel is identical with the overlay off.

## 4 Changed files (S5)

| File | Change |
|---|---|
| `app/js/components/strip.js` | Rewritten. Same API (`strip(el,{onTau,onCommit,onStep,onEnter})` → `{draw,setTau,width}`). Adds groups, axis, after-τ shade and hatch, τ flag, stale-result line, bin tooltip, Enter → predict, and the phone layout. SR tables and the clipped-bins details are kept. |
| `app/js/views/replay.js` | Adds the investigation header, switcher, τ bar, explicit predict, result states, ribbon, hero, meta, empty-state steps, and the evidence "For τ" line. The skeleton mirrors the layout. |
| `app/js/model/activity.js` | Adds `binInfo()` and `binIndex()`, pure helpers for the tooltip. |
| `app/js/model/prediction.js` | Adds `resultState()`, plus `actionShare`, `stageShare` and `alertsBefore` on `predictionView`. |
| `app/test/replay.test.mjs` | Two new tests: the tooltip bin and side of τ, and the five result states. |
| `app/styles/app.css` | The Replay block is replaced by the S5 block. |
| `app/styles/theme.css` | Adds `--series-suricata` (light, dark, system dark); `.tl-tip` added to the approved overlay-shadow rule. |

Not changed in S5: the backend, `api.js`, `reference.js`, the fixtures, and all protected paths. `git status --short -- src configs models data results tests scripts docs app/vendor app/fonts` prints 0 lines.

Note: `git diff --stat` for `app.css` and `theme.css` is measured against the Phase 5.5 commit, so it also includes the uncommitted S2–S4 work.

## 5 Test results

| Suite | Result |
|---|---|
| JS unit and regression (`node --test app/test/*.test.mjs`) | **68/68** |
| Python regression (`pytest -q tests`, run alone) | **949 passed, 40 warnings in 572.53s (0:09:32)** |
| Chrome fixture checks (`p6s5/checks.mjs`): 6 layouts, header, keys/drag/no-request, τ boundary, predict ×4 layouts, loading, stale, error + recovery, 422, abstention, tooltip ×2 themes, Tab order, slider ARIA, phone touch with a 44 px target, timeline + overlay, overlay off, switcher, reduced motion, 3 frame states, resize, 5 screens | **58/58** |
| WebKit (`p6s5/wkplan.mjs` harness): 6 layouts, predict, tooltip on focus, ← out of date, Right+Enter fresh, 422, phone handle, phone step | **19/19 ok** |
| Live Replay and causal verification (`p6s5/live.mjs`) | **17/17** |
| Live end-to-end journey (`p6s5/e2e.mjs`, adapted from S2; see §5.1) | **34/34** (after the fix; the first, unguarded run gave 29/34 and caused the incident above) |

### 5.1 How the e2e was adapted

- **Precondition.** It now records the pre-existing sessions and leaves them alone. Previously it required no live sessions but did not stop when there were some.
- **Session id.** It comes from this run's own `POST /sessions` 202 response body. The script aborts if there is none.
- **Opening Replay** must send no prediction request.
- **Six Shift+← presses** must send no request.
- **Predict is double-clicked**: exactly one POST, with body `{tau}` equal to the handle.
- **Before the injected failure**, Predict is clicked explicitly, because moving τ no longer predicts.
- **The delete assertion** checks only this run's session, and cleanup deletes only that id.

## 6 Known limitations

- The fixtures are tiny: a ready session of 6 alerts over 3 minutes. Density and clipping are shown in the live screenshots (russellmitchell, 36,358 alerts).
- The live server runs with the reference overlay off (503), so the ground-truth lane was exercised in fixtures only.
- The coarse-pointer 44 px handle is verified in Chrome (emulated touch). The WebKit harness cannot emulate a coarse pointer; it reports the 24 px fine target.
- WebKit is the evidence for Safari's engine. Safari.app itself was not run.
- The touch tooltip appears only while dragging (touch has no hover).
- The redraw-on-resize check allows 4 px of slack, matching the ResizeObserver's > 4 px redraw threshold.
- The SOC collage reference image mentioned in earlier briefs was never supplied, so the design follows the Phase 6 design system only.
- Full-page screenshots at 1440 px show the fixed sidebar's background ending at the viewport height. This is a capture artefact, not a layout bug.
- A ground-truth lane does not mark predictions right or wrong; that comparison is out of scope by design (§1).

## 7 Screenshots (`reports/phase6_s5_screens/`)

| Brief item | Files |
|---|---|
| Replay initial state | `replay_initial_{dark,light}_{1440,768,390}.jpg` (+ `_full`), `live_replay_initial_dark_1440.jpg` |
| Timeline with τ selected, and tooltip | `timeline_tooltip_{dark,light}_1440.jpg`, `live_timeline_tooltip_dark_1440.jpg` |
| Prediction loading | `prediction_loading_{dark,light}_1440.jpg` |
| Successful prediction | `prediction_success_{dark_1440,light_1440,light_768,dark_390}.jpg`, `live_prediction_success_dark_1440.jpg`, `live_replay_{light_1440,light_768,dark_390}.jpg` |
| Result out of date after moving τ | `prediction_out_of_date_dark_1440.jpg` |
| Prediction error and retry | `prediction_error_dark_1440.jpg` (failed request, Retry under τ), `prediction_error_422_{dark,light}_1440.jpg` |
| Ground-truth overlay | `ground_truth_overlay_timeline_{dark,light}_1440.jpg`, `ground_truth_overlay_off_dark_1440.jpg` |
| Mobile timeline | `timeline_mobile_touch_dark_390.jpg`, `timeline_mobile_after_predict_dark_390.jpg`, `live_replay_dark_390.jpg` |
| Other states | `session_switcher_dark_1440.jpg`, `state_{loading,session_expired,unreachable}_dark_1440.jpg` |
| WebKit | `wk_replay_{dark,light}_{1440,768,390}.png`, `wk_prediction_success_dark_1440.png`, `wk_out_of_date_dark_1440.png`, `wk_error_light_1440.png`, `wk_timeline_dark_390.png` |

Both themes are covered at 1440 px; 768 and 390 px are covered in both themes for the initial state.
