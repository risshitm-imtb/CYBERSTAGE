# Phase 5.2: Sessions screen layout — results

**Status:** implemented and verified on 2026-12-12; Safari.app manual check done by the project owner (§7); awaiting
commit approval. Nothing is committed or pushed.

**Basis:** `reports/phase5_2_implementation_plan.md` with decisions D-S1 to D-S5 approved as recommended, and the
added requirements in the approval (Live visible without scrolling at desktop width, phone readability, no horizontal
overflow, focus never stolen by polling or asynchronous work, both themes at 1440, 768 and 390 px, Replay and Model
preserved, no backend, API, ML, model, dataset or research change). After the first review you also approved the
keyboard-focus fix proposed as open item 1 (§1.1).

## 1. What changed

| File | Change |
|---|---|
| `app/js/views/sessions.js` | Block order Live → Verified scenarios → Ended (D-S1); empty-state text "…below". Live row: one "Created · expires" cell (D-S4), model key kept on one line, compact subline that breaks only at the "·"; live table spans 5 columns. Scenario row: phone subline and phone-only missing-files pill (D-S2); Copy button for the Wazuh SHA-256 in the hash column (D-S3), announced in a visually hidden polite region. Integrity: files table is `table.stack` with `data-label`s (P5); manifest hash carries its full value in `title` (P7). Title meta is one text run (P8). |
| `app/styles/app.css` | Sessions-only rules: `.nw`; the two-line date cell; scenario rows at 44 px on desktop; `.hash`; `.phone-only`; one `--raised` tier for both expansion rows (P9); `.kv dd.mono` on one line with an ellipsis (P7); tablet live-table rules (P4); phone two-line scenario rows (D-S2); phone segmented halves inside `.start-form` (P6). |
| `app/js/model/sessions.js` | `scenarioRows` gains `summary` (the phone subline); `sessionRow` gains `manifestSha` (full hash for `title`). |
| `app/test/sessions.test.mjs` | Asserts the `summary` format on all 8 fixture scenarios and on a scenario with every file missing. |
| `reports/phase5_2_sessions.md`, `reports/phase5_2_screens/` (new) | This report and 35 screenshots. |

Diff: 4 files under `app/`, +102 / −50 lines including the focus fix (§1.1); `git diff --check` clean. `components.css`, `theme.css`, the Replay and
Model views, the component modules, `README.md` and every protected path are unchanged.

Not changed, by design: polling (`LIST_POLL_MS`, `SESSION_POLL_MS`), the delete dialog and its post-delete focus
rules, recipes and reload, the start request, error frames. The live-row action order already matched the plan (Open replay,
Integrity, Start again/Retry, Delete).

### 1.1 Keyboard focus fix (approved after the first review)

**Defect (pre-existing at `7f80e72`):** every render of the scenario block or the live/ended block rebuilt its rows,
including the button that had focus, so focus fell to `<body>`. This happened on Enter on Start or Cancel, on
choosing a segmented option, after "Start session" (success or failure), on Enter on Integrity, and — the most
serious case, found while writing the test — whenever **polling** re-rendered the live rows (every 1 s while a
session is queued, every 15 s otherwise) while focus was on a live-row button. S4 had missed the polling case
because it only parked focus inside the start form.

**Fix (`sessions.js` only):** one helper, `keepFocus(blocks, draw, fallback)`. `renderScenarios()` and
`renderSessions()` now call it around their drawing code. Before drawing it notes the `data-key` of the focused
control if, and only if, focus is inside one of the blocks being redrawn; after drawing, if focus fell to `<body>`, it
focuses the control with the same key, or the fallback. Every action control has a stable key (`start:<scenario>`,
`model:<value>`, `on_error:<value>`, `submit`, `open:<id>`, `integrity:<id>`, `retry:<id>`, `del:<id>`,
`reload:<id>`, `forget:<id>`). After a successful start the form and its button are gone, so the fallback is that
scenario's Start button (the notice announces the start; moving focus to the new live row would land on its Delete
button while it loads). Focus the user has moved outside the redrawn blocks is never touched. The post-delete rules
(next row → previous row → `#h-live`) are unchanged and still run when the deleted row's button is gone.

## 2. Measurements (fixtures: 4 live sessions, 8 scenarios, 1 tombstone; Chrome, both themes identical)

### 2.1 Nothing open

| Width | Top of Live sessions (before → after) | First live row visible without scrolling | Live row heights (before → after) | Scenario row (before → after) | Page height (before → after) | Overflow |
|---|---|---|---|---|---|---|
| 1440 × 900 | 718 → **159** | yes → yes (bottom 858 → **299**) | 69/109/91/91 → **69/89/91/91** | 55 → **45** | 1,388 → **1,288** | 0 |
| 768 × 1024 | 830 → **159** | **no → yes** (bottom 1,032 → **323**) | 131/131/151/131 → **93/129/131/111** | 69 → 69 | 1,684 → **1,604** | 0 |
| 390 × 844 | 1,939 → **215** | **no → yes** (bottom 2,212 → **488**) | 218/240/240/220 → unchanged | 200 → **89** | 3,236 → **2,348** | 0 |

The scenario block at 390 shrinks from 1,600 px to 712 px.

### 2.2 Start form and one Integrity row open

| Width | Top of Live (before → after) | Page height (before → after) | Overflow |
|---|---|---|---|
| 1440 × 900 | 823 → **159** | 1,767 → **1,659** | 0 |
| 768 × 1024 | not measured before | 2,203 | 0 |
| 390 × 844 | 2,252 → **215** | 4,165 → **3,289** | 0 |

## 3. Tests and checks

### 3.1 Gates

| Check | Result |
|---|---|
| `pytest -q tests` (full suite, no repository writes during the run) | **949 passed**, 0 failed, 0 skipped (9 min 10 s, on the tree including the focus fix; rerun in §10) |
| `node --test app/test/*.test.mjs` | **45 passed**, 0 failed (the scenario-row test gains the `summary` assertions) |
| T3 contrast (in the JS suite) | pass; `--text` and `--muted` on `--raised` were already covered (solid backdrops) |
| Design lint `--app app` | **0 FAIL, 0 WARN** |
| Inspector, no `--allow`, 3 screens × 3 widths × 2 themes | identical to 5.1: only the D1 ambient-gradient FAIL, plus Replay's pre-existing `panel-void` WARN; overflow 0 everywhere |
| Phase 5.0 checks (`checks.mjs`) | 26 PASS, 0 failing |
| `git diff --check` | clean |

### 3.2 Browser checks (Chrome over CDP unless stated; scripts in the session scratchpad)

| ID | Check | Result |
|---|---|---|
| S1 | Geometry, both themes, 1440 / 768 / 390 | pass: Live starts at 159 / 159 / 215 px and its first row is fully visible without scrolling at every width (§2) |
| S2 | Horizontal overflow | 0 in every case: closed and with form + Integrity open (both themes × 3 widths), all 18 full-page captures, and every §17 state below |
| S3 | §17 states on the Sessions route: `loading`, `unreachable`, `stale`, `internal_error`, `origin_forbidden`, `session_limit`; both themes × 3 widths (36 runs) | pass: block order kept, overflow 0; error frames in the right block (unreachable and origin_forbidden: Live and Scenarios; stale and internal_error: Live; session_limit: Scenarios); stale keeps the last data under "Last updated"; loading shows skeletons |
| S4 | Focus during polling: form open, "Final: in-sample" focused, 17 s (18 active-session polls, 1 list poll) | pass at 1440 and 390: focus and form state unchanged |
| S4b | Keyboard focus through re-renders (`focuskeep.mjs`, real keys; fixtures at 1440 and 390, live backend for D) | **red before the fix: 18 of 18 cases lost focus to `<body>`**; after: **20 of 20 pass** — A Enter on Start → "Cancel"; B Space on "Final: in-sample" → stays; C failed "Start session" → stays; G Enter on Cancel → "Start"; E Enter on Integrity → "Hide integrity"; F focus on Integrity, a queued row's Delete and Open replay kept through 3 s of 1 s polls; D successful start (live) → the row's Start, still there after the list and active polls; H focus outside the blocks (nav link, `#h-live`) never taken. The focus ring shows in every case |
| S5 | Successful-delete focus, live backend, 3 disposable sessions, guarded script | pass in Chrome light 1440 and dark 390, and WebKit light 1440: following row → previous row → `#h-live`; nothing left behind |
| S6 | Copy (D-S3), real mouse click | permission granted: clipboard holds the full 64-hex SHA-256, "Copied fox Wazuh SHA-256" announced; permission denied: "Copy failed for fox Wazuh SHA-256" announced; focus stays on the button in both |
| S7 | Phone (390), both themes | pass: Start 57 × 44 on line 1, subline on line 2; segmented halves 160 × 44, labels on one line; files table shows File, SHA-256, Bytes, Lines, Verified labels; manifest hash on one 20 px line with the full value in `title`; no visible button under 44 × 44; both expansion rows on the same tier; a missing-file scenario (fixture served with one file absent) shows the red "2 of 3 present" pill on line 1 |
| S8 | K7 on Replay, plus K1, K2, K4 rerun | K7 unchanged (reference lane = axis ink, no accent in vote shares, no correctness pills or words); K1 pass at light 1440, dark 1440, light 390; K2 0 defects in 8 runs; K4 unchanged |
| — | Plan §11 risk: start a session from the first scenario at 1440 (live backend) | pass, both themes: the new row is at 276–346 px, visible without scrolling; the notice announces the start; the disposable session was deleted |
| — | Replay and Model preserved | pixel comparison with the committed 5.1 screenshots: 0–5 differing pixels per capture, all inside the logo mark (JPEG noise); their JS is unmodified |

### 3.3 WebKit (WKWebView, not Safari.app)

Sessions in fixtures at 1440 / 768 / 390 × light / dark, closed and with form + Integrity open: overflow 0 in all
12 cases, block order Live → Scenarios → Ended, row heights within 1 px of Chrome (live 70/90/91/91 at 1440,
93/110/131/111 at 768; scenario rows 45 / 70 / 89), phone Start 57 × 44, phone segmented halves 44 px with no
clipped label, one expansion tier. The dialog and delete-focus pass (light 1440) is as in 5.1, rerun after the focus fix. Focus fix in WebKit (real
NSEvent keys, 1440 and 390): cases A, B, C, G, E and F all pass (12 of 12).

## 4. Performance against Phase 5.1

Same harness (`perf.mjs`) and machine; a real russellmitchell session with a 200-cut timeline for Replay.

| Screen | Theme | FCP ms (5.1 → 5.2) | Idle main-thread % | Long tasks | Scroll fps | Heap MB |
|---|---|---|---|---|---|---|
| Sessions | light | 24 → 28 | 0.67 → 0.63 | 0 → 0 | 60.7 → 60.8 | 1.3 → 1.5 |
| Model | light | 24 → 24 | 0.11 → 0.11 | 0 → 0 | 61.0 → 60.9 | 1.2 → 1.2 |
| Replay | light | 24 → 28 | 0.10 → 0.10 | 0 → 0 | 60.0 → 59.1 | 1.1 → 1.1 |
| Sessions | dark | 28 → 32 | 0.68 → 0.78 | 0 → 0 | 61.0 → 61.0 | 1.3 → 1.5 |
| Model | dark | 24 → 24 | 0.11 → 0.10 | 0 → 0 | 61.1 → 60.5 | 1.2 → 1.2 |
| Replay | dark | 24 → 24 | 0.10 → 0.10 | 0 → 0 | 60.0 → 59.4 | 2.1 → 1.1 |

FCP medians move by one 4 ms timer tick, within the run-to-run spread (e.g. Sessions light runs: 52, 16, 28, 24,
32 ms). No long tasks; scroll ≥ 59 fps. No new JavaScript runs per poll. No regression.

## 5. Deviations from the plan

1. **Tablet live table (768) needed two extra rules.** With actions wrapping as a row and dates breaking only at
   the "·", the 32-character session id (24 ch minimum) and the one-line model key pushed the table to 922 px in
   a 720 px column (179 px overflow, measured). Tablet-only fixes: the action group has a two-button minimum width
   (`11.5rem`) so it wraps as "Open replay · Integrity / Delete" and never stacks vertically; the session id fills
   its cell without setting the column width (at 768 it shows about five characters with an ellipsis; the full id
   stays in the DOM and in `title`); the model key may wrap. An intermediate version that forced all actions onto
   one rigid line was rejected because the date lines then broke inside the timestamps.
2. **Phone scenario rows are 89 px, not about 72 px.** At 390 the subline shares its column with Start, so it
   takes two lines; it breaks at the "·" before "SHA". The plan's text is kept; the hash is shown at 8 hex
   characters (the plan's example showed 4). The scenario block is still 712 px instead of 1,600.
3. **Copy reuses Model's pattern, not a shared module.** On the Model screen "Copy" is a `btn small` plus a
   three-line closure inside `model.js`; there is no component to import. The same button, wording and
   announcement are reproduced in `sessions.js` (one five-line function), which leaves `model.js` untouched. The
   announcement goes to a visually hidden polite region, as on Model, not to the visible `.notice`.
4. **Missing-files pill on phones** is a second, phone-only pill in the name cell, because the Files cell is
   hidden on phones.
5. **Two view-model fields** (`summary`, `manifestSha`), as the plan allowed, with a unit test for `summary`.
6. **Harness corrections.** Three scratchpad harnesses assumed the old block order: the open-state screenshot
   script and the S4 script clicked "the first small button" (now "Open replay" or Copy), and K1's "click behind
   the scrim" landed on the dialog's own "Delete session" at 390. Because of the first, the open-state captures
   taken after step 5.2.1 showed Replay; this was caught in step 5.2.2. All three now select by text or by
   position outside the dialog; every open-state, S4 and K1 result in this report comes from the corrected
   scripts.

## 6. Open items

1. **Resolved:** keyboard focus lost on re-render (§1.1). Remaining edge: "Forget" on a lost session removes its own
   row, so focus falls to `<body>` (no neighbour rule as for Delete). Mouse clicks in Safari do not focus buttons,
   so there is nothing to restore there; this is browser behaviour.
2. **Phone loading skeleton for scenarios** is still the six-bar card (about 130 px per row) while real rows are
   now 89 px. `loadingRows()` was not changed.
3. **Session id at 768** shows about five characters (deviation 1).
4. **Safari.app:** manual check done, all 7 steps passed (§7). The VoiceOver part of step 2 was not run manually.
5. **Firefox:** untested.

## 7. Safari

Three kinds of evidence, kept apart:

| Tier | Who ran it | What it covers |
|---|---|---|
| Manual Safari.app | the project owner, 2026-12-12 | the 7-step checklist below: desktop window at 1440 and Responsive Design Mode for 768 and 390, Light and Dark themes |
| Automated WebKit (WKWebView) | automated harness, 2026-12-12 | layout at 3 widths × 2 themes, the keyboard-focus cases, the dialog and delete focus (§3.3) |
| Not tested | — | VoiceOver reading the Copy announcement (the text of the announcement is checked in Chrome, S6); real touch hardware; Firefox |

The automated harness cannot operate Safari.app itself (Phase 5.0 §6). The manual results are as reported by the
owner; they were not observed by the automated runs.

### 7.1 Manual Safari.app results

| Step | Result |
|---|---|
| 1. 1440 layout | pass |
| 2. Copy (1440) | pass: the pasted value is the full hash. VoiceOver was not used, so the spoken announcement was not checked manually |
| 3. 768 | pass |
| 4. 390 scenario rows | pass |
| 5. 390 open state | pass |
| 6. Polling keeps the focused choice | pass |
| 7. Keyboard focus | pass |

Both themes; desktop window plus Responsive Design Mode.

### 7.2 Checklist as run (Responsive Design Mode, both themes)

Open `http://127.0.0.1:5173/?fixtures=1#/sessions` (add `&theme=light` or `&theme=dark`).

1. **1440:** Live sessions is the first block and its first row is visible without scrolling; each live row shows
   the created time and "expires …" on two lines in one cell; scenario rows are compact with a Copy button next to
   each hash.
2. **Copy (1440):** click Copy on fox, paste somewhere: the full 64-character hash. With VoiceOver on, "Copied fox
   Wazuh SHA-256" is read.
3. **768:** no sideways scrolling; live-row actions wrap as "Open replay · Integrity" then "Delete", never one per
   line; dates break only at the "·".
4. **390:** each scenario is two lines (name + Start, then "Wazuh 5 · AMiner 2 lines · 3 of 3 files · SHA …");
   no sideways scrolling.
5. **390, open state:** tap Start on fox and Integrity on the first live row: the Model and Malformed choices are
   two equal halves with one-line labels; the files list shows File / SHA-256 / Bytes / Lines / Verified labels;
   the manifest hash stays on one line; both opened areas have the same slightly darker background.
6. **Polling:** with the start form open, wait 20 s: the form stays open and the focused choice keeps focus.
7. **Keyboard focus (Option+Tab in Safari):** press Return on Start: focus is on "Cancel"; press Space on "Final:
   in-sample": it stays focused; Tab to a live row's Integrity and wait 5 s: it keeps focus; press Return on it:
   focus is on "Hide integrity".

## 8. Screenshots (`reports/phase5_2_screens/`)

- `sessions_*`, `replay_*`, `model_*`: the three screens, both themes, 1440 / 768 / 390 (18, full page).
- `before_sessions_*`: Sessions before Phase 5.2, both themes, three widths (6).
- `open_*`: Sessions with the start form (final model chosen) and an Integrity row open, both themes, three
  widths (6).
- `scenarios_missing_file_*_390`: a scenario with a missing file on the phone (2).
- `state_stale_light_1440`, `state_session_limit_dark_390`, `state_loading_dark_390`: three §17 states (3).

## 9. Unchanged

- Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`):
  `git status --porcelain` on them is empty.
- Backend, API, ML, model artifacts, datasets and research results: no file outside `app/` and `reports/` is
  modified.
- The paused `attack.py` / live-telemetry investigation: untouched.

## 10. Final regression (2026-12-12, after the Safari.app check and the diff review)

The application code is unchanged since the focus fix; the only repository change since then is this report.

| Check | Result |
|---|---|
| `pytest -q tests` (full suite, no repository writes during the run, final tree) | **949 passed**, 0 failed, 0 skipped (9 min 15 s) |
| `node --test app/test/*.test.mjs` | 45 passed, 0 failed |
| Design lint `--app app` | 0 FAIL, 0 WARN |
| Inspector on Sessions, 3 widths × 2 themes | only the D1 ambient-gradient FAIL; overflow 0 |
| Phase 5.0 checks (`checks.mjs`) | 26 PASS, 0 failing |
| S1 geometry, both themes × 3 widths | identical to the step 5.2.4 measurements |
| S3 §17 states on Sessions (36 runs) | all pass, overflow 0 |
| S4 focus during polling (1440, 390) | focus kept |
| S4b keyboard focus through re-renders (Chrome, 20 cases incl. the live successful start) | 20 of 20 pass |
| S5 successful-delete focus, live backend | Chrome light 1440 and dark 390, WebKit light 1440: all three cases pass |
| S6 Copy (granted and denied) | pass |
| S7 phone checks, both themes (incl. the missing-file case) | pass |
| K1 dialog, K2 tooltips, K4 fallbacks, K7 chart invariants | K1 pass at light 1440, dark 1440, light 390; K2 0 defects; K4 unchanged; K7 unchanged |
| Plan §11: new session visible after Start at 1440 (live) | pass, both themes |
| WebKit layout (12 cases) and keyboard focus (12 cases) | all pass, overflow 0 |
| Disposable sessions | all deleted; 0 left by the test scripts |
| Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`) | no change |

Run note: during this regression the backend briefly held 4 sessions created outside the test scripts (the owner's),
which filled `max_sessions` (4). `checks.mjs` then hung on its Replay step, because it did not check that its
session request succeeded. Those sessions were left alone; the owner freed them, the live-backend checks were run
afterwards, and the scratchpad script now fails cleanly instead of waiting when a session cannot be created.

Not rerun after the focus fix: the performance comparison (§4). The fix adds `data-key` attributes and one focus
check per render; no new work runs per poll beyond that.
