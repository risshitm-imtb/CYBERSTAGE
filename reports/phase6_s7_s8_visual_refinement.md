# Phase 6 S7 + S8: visual refinement, interaction polish and final QA

Date: 2026-12-14. Branch `main`, HEAD `2205674` (unchanged). Nothing was staged, committed, pushed or tagged.
No backend code, API contract, model, dataset, pipeline or research result was changed. Protected paths
(`src configs models data results tests scripts docs app/vendor app/fonts`) show 0 changes.

## 1. Summary

S7 refined the existing S2–S6 design rather than replacing it. Every change was screenshotted, inspected and fixed
again; the before and after sets are in `reports/phase6_s7_s8_screens/before/` and `after/` (44 captures each).
The main visible changes:

- **Graphite dark theme.** The dark surfaces lost their navy tint: graphite and charcoal, with one electric-blue accent.
- **Overview.** An integrity summary in the page header. Two rows of panels without dead space. A totals row in the
  telemetry table. Lighter class chips.
- **KPI strips.** Overline labels and semibold tabular values. Values line up across tiles even when a label wraps.
- **Sessions.** The State column no longer squeezes failure and queue messages onto three lines.
- **Settings.** Rebuilt as a two-column preference centre. It shows only real preferences and facts.
- **Dialogs and menus.** Dialogs end in a full-width action band. Menus are roomier, on the existing glass.
- **Model Intelligence.** The two method panels end on aligned source lines.

Verification:

| Check | Result |
|---|---|
| JS tests | 73/73 |
| pytest | 949 passed |
| New S7 Chrome checks | 43/43 |
| S4, S5, S6 Chrome regressions | 62/62, 58/58, 43/43 |
| S3 Chrome regression | 31/33; the two failures are a stale assumption from before S5, explained in §6 |
| WebKit: S7 plan, S5 plan, S6 plan | 20/20, 14/14, 14/14 |
| Live read-only check | 7/7 |
| Live e2e | 34/34 on the second run; the first run stopped at a harness timeout, see §6 |
| Sessions on `:8000` | `[]` before every live run and `[]` after every live run |

Safari.app was not run.

## 2. Weaknesses found (S7.1 audit of the before captures)

All 44 before captures had zero horizontal overflow and no console errors. The visual weaknesses:

| # | Where | Weakness |
|---|---|---|
| D1 | Overview | Raw telemetry stretched to the System integrity height, leaving dead space inside the panel |
| D2 | Overview | Row 2 unbalanced: the short empty state for the last prediction left a void beside Model output classes |
| D3 | All KPI strips | Generic tiles with weak hierarchy; the model id in large mono; labels and values not aligned across tiles |
| D4 | Overview | Heavy bordered mono class chips |
| D5 | Overview | No command-centre header: nothing summarised the system state at a glance |
| D6 | Sessions | The State column was narrow, so failure and queue messages wrapped to three lines (with an orphaned "s") |
| D7 | Sessions | Scenario cards with plain numbers |
| D8 | Settings | Sparse single column with a large empty area; plain rows |
| D9 | Theme menu | Small and plain |
| D10 | Dialogs | Functional but flat; actions not separated from the content |
| D11 | Model | The Nested validation panel stretched beside the architecture panel, leaving a void above its source line |
| D12 | Theme | The dark surfaces read navy-blue rather than graphite or charcoal |
| D13 | Sessions, phone | The "Ended and lost sessions" disclosure was 20 px tall: below the 44 px touch target |
| D14 | Sessions, tablet | Live rows were tall: the expiry time and the raw-line subline wrapped |

D14 was found while fixing D6. D13 was found by the new S7 touch-target check.

## 3. Improvements and design decisions

| Change | Decision and why |
|---|---|
| **Dark palette → graphite** (D12) | Surfaces `#13171d`, raised `#1a1f27`, active `#232a34`, ground `#0a0c10`; borders and rules are neutral hairlines. The brief asked for graphite and charcoal with restrained blue. The accent and status inks are unchanged, so every semantic colour means what it did. Detector series were re-validated on the new surface with the dataviz validator: contrast ≥ 3:1, CVD and normal-vision separation pass. Suricata's grey is the known, documented neutral from S5. Text contrast on surface: 15.9 (text), 7.8 (muted), 6.9 (faint). The skeleton was raised to `#2b323e` after the theme test required ≥ 1.25 against the panel tier. The no-JS dark copy is identical (test T4). |
| **Overview integrity summary** (D5) | One line in the header, for example "6 of 6 integrity checks pass". It is computed only from the System integrity rows below: failing rows give "N checks failing" with a red dot; nothing answered gives "Integrity checks waiting for API answers"; partial answers give "· N without an answer". It never turns green without a served field, as the rows themselves never do. |
| **Telemetry totals row** (D1) | `All 8 · 41 · 16 · 24/24`: sums of the manifest records already shown. The totals have no bars, because a sum is on neither column's scale. With slightly taller rows, the panel now fills the row honestly. |
| **Row 2 stretches** (D2) | The empty state centres in a full-height panel instead of leaving a void below it. With a prediction, the panel grows to its content. |
| **KPI strips** (D3) | Overline labels in the faint ink, semibold tabular values, muted units. The KPI strip takes the panel's hairline elevation (the note in theme.css cites this brief). Each tile spans three rows of the strip through CSS `subgrid`, so values share one baseline however a label wraps: checked in Chrome and WebKit at 1440 and 1024. Only the model tile's commit subline is truncated; the full commit is on Model Intelligence. |
| **Class chips** (D4) | Borderless neutral chips in 12 px mono, because they are identifiers as `GET /model` serves them. The predicted class keeps the accent outline. |
| **Sessions State column** (D6, D14) | The column gets 24 % at desktop width. The visible session id is 18 ch (the full id stays in `title`). Messages use `text-wrap: pretty`. Above 840 px, the expiry time and the raw-line subline stay on one line; narrower tablets wrap again, because the table needs the room (641 px overflowed by 79 px otherwise; caught by the S4 resize check). |
| **Scenario cards** (D7) | More padding. Line counts in 20 px semibold tabular figures. |
| **Settings** (D8) | Two columns from 1101 px, one below. Left: *Appearance* (Theme, Motion) and *Layout* (Sidebar). Right: *Connection* (read only, unchanged) and *Kept in this browser* (read only). The latter lists the real storage keys from `config.js` (`nsr.theme.v1`, `nsr.sidebar.v1`, `nsr.motion.v1`, `nsr.recipes.v1` with its live count and limit of 20) and states that the last prediction is tab memory only. No new setting, button or behaviour was added. |
| **Dialogs** (D10) | The actions sit in a footer band across the dialog's full width (the hairline border and rule tint), and the title is 17 px. Focus order, Escape and focus return are unchanged and checked. |
| **Menus** (D9) | 196 px wide minimum, 36 px options, a 12 px radius, the glass border and a 140 ms hover transition. They stay on the existing approved glass. |
| **Model method panels** (D11) | The panels stretch to one height, with the source line pinned to the foot, as the Overview pins its panel feet. The header facts use the KPI overline. |
| **Touch target** (D13) | Under `pointer: coarse`, the disclosure is at least 44 px tall. |
| **Thin scrollbars** | Inner scrollers only: the matrix, tables, menus and dialogs. The page keeps the system scrollbar. |
| **Motion** | `--t-press` went from 80 to 120 ms, so every duration is inside the brief's ranges: micro 120–180 (press 120, hover 140, micro 140); normal 180–260 (nav 180, std 200); panel 220–320 (modal 220, panel 260). Easing stays `cubic-bezier(0.2,0,0,1)` with no overshoot. Reduced motion (the OS setting, or Settings → Motion → Reduced) zeroes transitions; checked live. |

What was deliberately not changed:

- **Glass placement.** Glass stays on the header, menus and dialogs only. A check confirms that panels, KPI strips and tables have `backdrop-filter: none`.
- **No added motion.** No count-ups, pulses or continuous animation were added.
- **Replay** needed no structural change. The τ boundary, the hatched "Not used for prediction" region and the out-of-date marker are as approved in S5.
- **Vote-share wording** is unchanged everywhere ("Not a probability" and the served note).
- **No fabricated metrics.** Macro-F1 and balanced accuracy remain "not served by the API", with document pointers only.

## 4. Files changed in S7/S8

| File | Change |
|---|---|
| `app/styles/theme.css` | Graphite dark tokens (both dark copies), skeleton, ambient strength, `--t-press` 120 ms; `.kpis` added to the approved E1 hairline elevation and to the forced-colours fallback |
| `app/styles/components.css` | Panel title tracking; the shared KPI strip style; dialog title and action band; menu size, radius, glass border and hover transition |
| `app/styles/app.css` | Scrollbars; Settings layout; Overview posture, totals row, row 2, chips, KPI subgrid; Sessions State column, nowrap cells, scenario cards, coarse-pointer disclosure; Model panel feet and fact overlines |
| `app/js/views/overview.js` | Posture line (computed from `integrity()`); telemetry `<tfoot>` totals; chip span class `ov-chip-t mono` (the `mono` class kept for existing checks) |
| `app/js/views/settings.js` | Grouped two-column layout; *Kept in this browser* panel from `config.js` constants and `loadRecipes()` |
| `app/js/views/sessions.js` | `ss-state` class on the State header and cells |
| `reports/phase6_s7_s8_screens/` | `before/` (44), `after/` (44), five `compare_*.jpg` |
| `reports/phase6_s7_s8_visual_refinement.md` | This report |

No test file was changed. The other modified or untracked files in `git status` predate S7 (S2–S6, all uncommitted).

## 5. Screenshots (`reports/phase6_s7_s8_screens/after/`)

| Required view | File |
|---|---|
| Overview, Sessions, Replay, Model: dark desktop | `overview_dark_1440.jpg`, `sessions_dark_1440.jpg`, `replay_dark_1440.jpg`, `model_dark_1440.jpg` |
| Overview, Sessions, Replay, Model: light desktop | `overview_light_1440.jpg`, `sessions_light_1440.jpg`, `replay_light_1440.jpg`, `model_light_1440.jpg` |
| Settings | `settings_dark_1440.jpg`, `settings_light_1440.jpg`, plus 1024, 768 and 390 |
| Sidebar expanded / collapsed | any 1440 capture / `sidebar_collapsed_dark_1440.jpg` |
| Dropdown open | `theme_menu_dark_1440.jpg`, `theme_menu_light_1440.jpg`, `switcher_menu_dark_1440.jpg` |
| Dialog open | `start_dialog_dark_1440.jpg`, `start_dialog_light_390.jpg`, `delete_dialog_dark_1440.jpg` |
| Overview, Sessions, Replay, Model: mobile | `*_dark_390.jpg`, `*_light_390.jpg` |
| Tablet | `*_dark_1024.jpg`, `*_dark_768.jpg`, `drawer_open_dark_768.jpg` |
| Drawer, tooltip, states | `drawer_open_dark_390.jpg`, `tooltip_dark_1440.jpg`, `overview_loading_dark_1440.jpg`, `overview_unreachable_dark_1440.jpg`, `sessions_unreachable_dark_1440.jpg`, `replay_picker_dark_1440.jpg` |
| Before / after | `before/` has the same 44 names; `compare_{overview_dark,overview_light,sessions_dark,settings_dark,model_dark}_1440.jpg` |

All 44 after captures: horizontal overflow 0 and no console errors (`cap.mjs`, fixture mode).

## 6. Tests run and actual results

All browser runs used fixture mode (no API traffic) unless marked live. Scripts are in the session scratchpad
(`s78/`, `p6s6/`). Copies of the earlier scripts were redirected so that no approved S3–S6 screenshot folder was
overwritten.

| Run | Result |
|---|---|
| `node --test app/test/*.test.mjs` | **73/73** (one intermediate failure, the skeleton contrast on the new surface, was fixed in the token, not the test) |
| `python -m pytest -q tests`, run alone (no API traffic, no repo writes) | **949 passed**, 40 warnings in 550.35 s (same count as the S6 baseline) |
| S7 Chrome checks (`s78/s7checks.mjs`) | **43/43**. Covered: the posture ok/unreachable/loading against the integrity rows; totals = manifest sums with no bar; KPI baselines at 1440 and 1024; balanced pairs; glass only on the header; the Replay → Predict at τ → Overview flow with exactly one prediction request; the Overview naming no session; Settings groups, keys, theme persistence and reduced motion; motion ranges; the dialog band, focus and Escape at 1440 and 390; State messages ≤ 2 lines; 5 routes × 4 widths with no overflow and no errors; 44 px targets at 390 |
| S3 Overview regression | **31/33**. The two failures ("last prediction (dark/light)") open Replay and expect it to predict on open, as Phase 5 did. S5 removed predict-on-open (brief: "do not trigger predictions automatically"; S5 report §2), so the check is stale, not the app. The S7 check replaces it with the explicit flow and passes. One earlier S3 failure (output classes) came from an S7 class rename; the `mono` class was restored on the chip and the check passes. |
| S4 Sessions regression | **62/62**. The first run caught 79 px of overflow at 641 px from the new nowrap cells; fixed (above 840 px only). |
| S5 Replay regression | **58/58** |
| S6 Model regression | **43/43** |
| WebKit (WKWebView), S7 plan | **20/20**: Overview dark/light 1440 and dark 1024 (posture, aligned KPIs, balanced rows, totals); unreachable posture; Settings dark/light 1440 and 768; Sessions State lines, dialog band, focus and Escape; 5 routes at 390 dark and 768 light with no overflow; the theme menu glass (`blur(18px) saturate(1.5)`) |
| WebKit, S5 and S6 plans (redirected) | **14/14** and **14/14** |
| Live read-only (`s78/live.mjs`) | **7/7**: Overview, Settings, Sessions and Model in both themes. GET only; no request names a session; the posture reads "5 of 6 integrity checks pass · 1 without an answer" (no session loaded); session list `[]` before and after |
| Live e2e (`p6s6/e2e.mjs`), run 1 | 29/30. Every journey step passed, including its own session created from its own POST 202 and deleted through the confirm dialog. Then a CDP `Runtime.evaluate` timeout ended the journey in the Settings theme step. Re-run alone, that step returns the correct values. The harness's `goto` to an identical hash URL never gets a load event, so each "reload" waits out its 25 s timeout. Sessions after: `[]`. |
| Live e2e, run 2 | **34/34**. Sessions before `[]`, after `[]`. The only HTTP ≥ 400 responses were the two known P3 items (favicon 404, overlay-off 503). |

Session safety: before each live run, `GET /sessions` was recorded and was empty. The e2e stops if any session
exists. It takes its id only from its own `POST /sessions` 202 response and deletes only that id. Both e2e runs
created one session each (`MUzQtRp5.xl_trz2Fuz6EA8k_8pRvTA`, then `MUzQtRp5.QdSTbfyoV7MRbgOdFh7YAg`); each was deleted by id. No other session was touched.

## 7. Responsive verification

All five screens were checked at 1440, 1024, 768 and 390 in Chrome; 390 and 768 also in WebKit. Results:

- Overflow 0 at every width.
- At 1101 px and above: sidebar, with the collapsed rail tested.
- 641–1100 px: icon rail and drawer.
- 640 px and below: drawer, stacked tables and full-width dialog actions.
- KPIs run 6 → 3 → 2 across.
- Settings goes from two columns to one.
- Coarse-pointer controls are at least 44 px, checked at 390 on all five screens.

## 8. Limitations

- **Safari.app is untested.** WebKit coverage is WKWebView through the scratchpad harness, not Safari.app.
- **The SOC collage reference image was never supplied,** so S7 did not compare against it.
- **The judgement of "premium" rests on the screenshots in §5**; no user study was run.
- **Live checks covered one scenario** (russellmitchell) and the default model; the backend's evaluation overlay was off (503), as before.
- **`subgrid` needs Chrome 117+ or Safari 16+.** Older engines lay the KPI tiles out as before S7, with unaligned values but no breakage.

## 9. Remaining issues

- At 641–840 px, the Sessions live table still wraps the expiry time and the raw-line subline. Rows are tall but legible, and there is no overflow.
- In the e2e harness, the Settings "reload" is not a real reload (a same-URL hash navigation) and costs about 25 s per step. Theme persistence across a true reload is still checked in fixture mode (S7 check 8). The harness is a scratchpad script, so it was not changed.
- The stale S3 "predicts on open" check stays in the S3 script, which is a historical artefact; the S7 check covers the current behaviour.
- The known P3 items are unchanged: favicon 404, and the overlay-off 503 on `/reference`.
