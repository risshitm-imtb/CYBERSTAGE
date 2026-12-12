# Phase 5.2: Sessions screen layout — implementation plan

**Status:** proposal, awaiting approval. Nothing in this document has been implemented.

**Basis:**
- the approved Phase 5 direction (`reports/phase5_implementation_plan.md`), in particular the invariants in §1.3 and
  the use of the reference image in §1.4;
- the Phase 5.1 component layer, committed at `7f80e72` (`reports/phase5_1_components.md`);
- the Sessions specification in `reports/stage4_8_frontend_design.md` §9, §17 and §18;
- the two layout deviations approved in `reports/stage4_8_frontend_verification.md` §6;
- an inspection of `app/js/views/sessions.js`, `app/js/model/sessions.js` and `app/styles/app.css` at `7f80e72`
  (working tree clean), with measurements taken on fixture data in Chrome.

**Scope:** the layout of one screen, `#/sessions`: block order, row structure at each width, and the defects found
in the audit.

**Not in scope:**
- Replay (5.3) and Model (5.4);
- new data or new features;
- the backend, the API, ML, models and datasets;
- the Phase 5.0 theme and ambient layer, and the Phase 5.1 components, other than the one component fix named in
  §5.4.

## 1. Audit of the current screen

### 1.1 Structure

There are three blocks. Each renders on its own, so polling never re-renders the start form or steals focus
(`sessions.js` header comment). The blocks are:
1. **Verified scenarios:** 8 rows, a Start button per row and an inline start form.
2. **Live sessions:** state pills, actions and an expandable Integrity row.
3. **Ended and lost sessions:** tombstones and recipes kept in the browser, with Reload and Forget.

### 1.2 Measurements (fixtures: 4 live sessions, 1 tombstone; Start form and one Integrity row open)

| Width | Top of "Live sessions" | Page height | Horizontal overflow |
|---|---|---|---|
| 1440 × 900 | 823 px: below the first screen | 1,767 px | 0 |
| 390 × 844 | 2,252 px: the 2.7th screen | 4,165 px | 0 |

With nothing open, Live sessions starts at about 720 px at 1440, and at about 1,950 px at 390.

### 1.3 Problems found

| # | Width | Problem | Evidence |
|---|---|---|---|
| P1 | all | The screen's main task, opening or checking a live session, sits below the eight-row scenario table, so it needs scrolling at every width. | §1.2 |
| P2 | 390 | Each scenario is a labelled card about 160 px tall (name, hash, three labelled lines and a Start button). Eight of them fill 2.4 screens. | `phase5_1_screens/sessions_light_390.jpg` |
| P3 | 1440 | Live rows are uneven. Created and Expires each wrap onto two lines, and the model text wraps ("final model (in- / sample)"). | `sessions_light_1440.jpg` |
| P4 | 768 | Live rows reach 4–5 lines: the created/expires subline wraps three times, and the three actions stack vertically. | `sessions_dark_768.jpg` |
| P5 | 390 | **Defect.** The Integrity files table has no labels on the phone: name, hash, bytes, "—" and "before read…" stack as bare values. | `p52/open_light_390.jpg` |
| P6 | 390 | **Defect.** Segmented-control labels wrap inside their capsules ("Held-out / (default)", "Skip and / report"). | same |
| P7 | 390 | The manifest hash in the Integrity list breaks mid-hash ("5ee00000000 / 0…"). | same |
| P8 | all | The title-row meta reads "Instance  Fx7Tq2Lm  · 4 live": the flex gap puts uneven space around the dot. | all screenshots |
| P9 | all | The Integrity row uses a solid `--surface` band inside the translucent panel, while the start-form row uses `--raised`. The two expansion rows look like different tiers. | `p52/open_dark_1440.jpg` |
| P10 | all | §9 specifies a **copy action** for the Wazuh SHA-256. It was never built on Sessions; Model has one. | `stage4_8_frontend_design.md` §9 |

**Not problems:**
- The background field stops at about 900 px in full-page captures. This is a capture artefact: the ambient layer
  is fixed and sized to the viewport.
- "2 of 4" (§9) cannot be shown: `/status` does not report `max_sessions`, and the API is out of scope. The meta
  keeps "N live".

## 2. Invariants (unchanged by 5.2)

1. **No live-data styling** (Phase 5 §1.3.4). "Live sessions" stays a plain heading. No pulsing dots and no counters
   beyond the existing elapsed time of an active session.
2. **Colour is not correctness.** Green and red stay on server-state pills (`ready`, `failed`) only.
3. **Numbers appear at once.** There are no tweens.
4. **Every §17 state keeps its frame, text and action** on Sessions: `loading`, `unreachable`, `stale`,
   `internal_error`, `session_limit`, `origin_forbidden`, `not_ready` and the restart banner.
5. **The render blocks stay separate.** Polling must not re-render the start form, and focus must not be stolen.
6. **Phase 5.1 behaviour is kept:**
   - the delete dialog;
   - focus after a delete, which relies on `live` (the tbody), `[data-del]` and `#h-live`;
   - tooltips and components.
7. **The approved Stage 4.8 deviations are kept** unless D-S5 reopens them: the Start form is inline (no bottom
   sheet), and Integrity opens as a detail row (no 376 px rail).
8. **No new data.** Every value shown already exists in `scenarioRows`, `sessionRow`, `tombstoneRow` and
   `lostRows`.

## 3. Decisions requested

| ID | Question | Recommended | Alternatives |
|---|---|---|---|
| **D-S1** | Block order and arrangement (P1) | **Live sessions first**, then Verified scenarios, then Ended and lost. All full width. The empty-state text changes from "…from a verified scenario above" to "…below". | (b) Two columns at ≥1100 px: Live + Ended in 8 columns, scenarios as a 4-column rail. Everything sits above the fold, but the rail forces scenario data into sublines and the start form into a narrow column: a bigger change. (c) Keep the order and only compact the rows: Live starts at about 620 px at 1440, but at about 900 px on the phone. |
| **D-S2** | Phone scenario rows (P2) | **Two-line row:** line 1 is the name plus Start (right); line 2 is the subline "Wazuh 5 · AMiner 2 lines · 3 of 3 files · SHA f26a…". About 72 px per row (≈ 580 px for 8, down from ≈ 1,280). Missing files keep their red pill on line 1. | Keep the labelled card. |
| **D-S3** | Hash copy action (P10) | **Add it.** A "Copy" button for the Wazuh SHA-256, reusing Model's pattern: `navigator.clipboard`, a polite announcement ("Copied fox Wazuh SHA-256") and an `aria-label` naming the scenario. Desktop only, in the hash column. On tablet and phone the hash is a subline and keeps `title`. | Defer: the §9 gap stays documented. |
| **D-S4** | Live-row dates (P3, P4) | **One "Created · expires" cell, two lines.** Line 1 is the created time and line 2 "expires …", each on one line (`nowrap`). At ≤1100 px they become the existing one-line compact subline, with wrapping allowed only at the "·". | Keep two columns and add `nowrap`. This needs about 1,210 px of columns, which overflows 1,152 unless Model is narrowed. |
| **D-S5** | Reopen the two Stage 4.8 deviations? | **No.** Keep the inline Start form and the Integrity detail row. | Integrity rail at 1440; bottom sheet for Start on the phone. |

## 4. Layout specification

### 4.1 1440 (desktop, column 1152)

1. **Title row.** Unchanged, except the meta is one text run: "Instance `Fx7Tq2Lm` · 4 live" (P8).
2. **Live sessions** (D-S1). Columns:
   - **Scenario:** name, plus the session id as a mono subline.
   - **Model:** `nowrap` on the model key. "every prediction flagged in-sample" stays a subline.
   - **State:** the pill, plus the active text or the error as a subline.
   - **Created · expires** (D-S4).
   - **Actions,** right-aligned, in this order: Open replay (primary), Integrity, Start again or Retry, Delete
     (ghost).

   Target: a ready row is two lines (about 64 px).
3. **Verified scenarios.** The columns are unchanged, plus Copy in the hash column (D-S3). Row height comes from
   `--row-height` (44 px) instead of the current 55 px.
4. **Ended and lost sessions.** Unchanged.

### 4.2 768 (tablet, column 720)

- **Live:** Scenario · Model · State · Actions. Dates use the compact subline in State, wrapping only at "·" (D-S4).
- **Actions** sit on one line and wrap as a row, not as a vertical stack: `flex-wrap: wrap` with
  `justify-content: flex-end`.
- **Scenarios:** unchanged from today (the hash is already a subline).

### 4.3 390 (phone, column 358)

- **Live:** the existing stacked rows (`table.stack`) are kept.
- **Scenarios:** two-line rows (D-S2). Start stays a ≥44 px touch target.
- **Integrity files table** (P5): it gets `table.stack` and `data-label`s (File, SHA-256, Bytes, Lines, Verified),
  so each file reads as a labelled group.
- **Start form** (P6): each segmented control spans the full width as two equal halves, with one-line labels
  (13 px, `nowrap`). "Held-out (default)" is about 120 px of the 163 px available.
- **Hashes** (P7): one line with an ellipsis (`.mono.id` behaviour); the full value stays in `title`.

### 4.4 Expansion rows (P9)

The start-form row and the Integrity row both use `--raised` as the inner tier, with the same 4 px top padding.
Contrast is checked by T3: `--text` and `--muted` on `--raised`, at 4.5:1 or more.

## 5. File-by-file scope

| File | Change |
|---|---|
| `app/js/views/sessions.js` | Block order (D-S1) and empty-state wording. Live row: merged date cell (D-S4). Scenario row: phone subline (D-S2) and Copy button (D-S3). Integrity files table: `class: "stack"` and `data-label`s (P5). Title meta as one text run (P8). No change to polling, focus, the dialog or recipes. |
| `app/styles/app.css` | Sessions rules: date cell, tablet action wrapping, phone scenario rows, segmented halves inside `.start-form`, hash ellipsis, expansion-row tier. Only rules scoped to the Sessions screen's existing classes. |
| `app/styles/components.css` | Only if P6 is solved at component level (`.segmented` full width inside a form on ≤640 px). Preferred: scope it to `.start-form` in `app.css`, leaving 5.1 untouched. |
| `app/js/model/sessions.js` | None expected. If the D-S2 subline needs a formatter, it is added here with a unit test. |
| `app/test/*.test.mjs` | A test for any new formatter. T3 gains `--text` / `--muted` on `--raised` if missing. |
| `reports/phase5_2_sessions.md` (new) | Results report. |
| `reports/phase5_2_screens/` (new) | Before and after screenshots. |
| `README.md` | None expected. |

Unchanged:
- `src/`, `configs/`, `models/`, `data/`, `results/`, `tests/`, `scripts/` and `docs/`;
- `app/vendor/` and `app/fonts/`;
- Replay and Model views.

## 6. Accessibility

- **DOM order equals visual order.** With D-S1 the Tab order becomes title, Live, Scenarios, Ended: one change of
  order, no reordering by CSS.
- **Headings:** `h1` Sessions, then `h2` for each block. `#h-live` keeps `tabindex="-1"` for focus after a delete.
- **Copy** (D-S3): a real button whose `aria-label` names the scenario. The result is announced in the existing
  polite live region and never by colour alone.
- **Touch targets** are ≥44 px on the phone, including Start in the two-line row and the segmented halves.
- **Focus rings** keep the control radius (5.1). The new rows add no custom focus styles.
- **Reduced motion, reduced transparency and forced colours:** no new motion. The expansion-row tier follows the
  panel fallbacks.

## 7. Tests and checks

### 7.1 Unchanged gates

- `pytest -q tests`: 949 passed, run with no repository writes during the run.
- `node --test app/test/*.test.mjs` (45 tests, plus any new ones).
- Design lint `--app app`: 0 FAIL, 0 WARN.
- Inspector, without `--allow`, on 3 screens × 3 widths × 2 themes. Expected: only the D1 gradient FAIL and the
  Replay `panel-void` WARN.

### 7.2 Browser checks (Chrome over CDP; scripts in the session scratchpad)

| ID | Check | Pass |
|---|---|---|
| S1 | Geometry at 1440, 768 and 390 in both themes: top of Live, page height, row heights | Live starts in the first screen at 1440 and 768; the page is shorter than §1.2 at 390 |
| S2 | Horizontal overflow, with the form and Integrity open, in every §17 state | 0 at every width |
| S3 | §17 state fixtures on Sessions | Each keeps its frame, text and action (screenshots) |
| S4 | Focus during polling: open the start form, focus a segmented button, wait through a list poll and an active-session poll | Focus and form state unchanged |
| S5 | Delete focus regression (live backend, disposable sessions, guarded script) | Following / previous / heading cases pass in Chrome and WebKit |
| S6 | Copy (D-S3), with the clipboard permission granted over CDP | Clipboard holds the full SHA-256; announcement text correct |
| S7 | Phone: touch targets ≥44 px; files table labelled; segmented labels on one line | All pass |
| S8 | K7 invariants on Replay, rerun | Unchanged |

### 7.3 Manual

- **Safari.app:** a short checklist covering the new order, the phone rows, Copy and the open form and Integrity row
  in Responsive Design Mode, both themes. Run by you, recorded as in 5.1.
- **Firefox:** untested unless you choose otherwise.

## 8. Performance

No new JavaScript runs per poll; the change is markup order and CSS. Measured with the same `perf.mjs` against the
5.1 numbers for Sessions (FCP 24/28 ms, idle 0.67/0.68 %, scroll about 61 fps, no long tasks). Pass: no long
tasks, FCP within noise and scroll ≥ 58 fps.

## 9. Acceptance criteria

1. D-S1 to D-S5 are implemented as approved.
2. P5–P9 are fixed (P10 if D-S3 is approved), with before and after screenshots.
3. §7 gates and checks S1–S8 pass. The inspector shows no new finding.
4. The §2 invariants hold, and no file outside §5 changes.
5. The report `reports/phase5_2_sessions.md` lists files, tests, measurements, deviations and open items.

## 10. Implementation sequence and review gates

| Step | Content | Gate |
|---|---|---|
| 5.2.1 | Block order and empty-state wording (D-S1); title meta (P8) | JS tests; S1, S4 and S5; screenshots in both themes |
| 5.2.2 | Live rows: date cell (D-S4) and tablet actions (P3, P4) | S1, S2; screenshots at 1440 and 768 |
| 5.2.3 | Scenario rows: phone two-line rows (D-S2) and Copy (D-S3) | S6, S7; screenshots at 390 and 1440 |
| 5.2.4 | Phone and tier fixes: files table, segmented halves, hash ellipsis, expansion tier (P5–P7, P9) | S2, S7; T3; screenshots with the form and Integrity open |
| 5.2.5 | Verification: full gates, inspector, S3, S8, performance, report, screenshots, then the Safari checklist for you | All of §7, plus §9 |

After each step: run its tests and inspect screenshots in both themes. Nothing is committed until you approve.

## 11. Risks

| Risk | Mitigation |
|---|---|
| With Live first and no live sessions, the first block is an empty frame | The empty text points to the scenarios below. The block keeps its frame (§17). This is acceptable because the empty state is short (one row). |
| Reordering changes where a just-started session appears relative to the Start button | The polite notice already announces the start. The new row appears in the block above, near the top of the page. S1 checks it is visible at 1440 after Start on the first scenario. |
| The merged date cell hides the created time on narrow tablets | It is not hidden: it moves to the compact subline that already exists at ≤1100 px. |
| Copy fails where the clipboard API is unavailable (non-secure context, older browsers) | The same handling as Model: "Copy failed for …" is announced; the hash stays selectable and in `title`. 127.0.0.1 counts as a secure context. |
| CSS for the phone rows leaks into the Model or Replay tables | The rules are scoped to Sessions' own classes; the inspector and screenshots cover all three screens. |

## 12. Not decided here

- Replay (5.3, including the strip's visual pass) and Model (5.4).
- The paused **`attack.py` / live-telemetry extension**. It is a separate workstream. Its architecture investigation
  was started and paused at your request; nothing for it was written or changed. It does not affect this plan.
