# Phase 5.4: Model screen — implementation plan

**Status:** approved (D-M1 A, D-M2 to D-M5 yes, D-M6 no), implemented in S1–S5, verified in S6 and closed on
2026-12-13 on automated evidence (Chrome, WebKit, pytest). Safari.app is untested. Results in
`reports/phase5_4_model.md`.

**Basis:**
- the approved Phase 5 direction (`reports/phase5_implementation_plan.md`), in particular the invariants in §1.3;
- the Phase 5.0 foundation, the Phase 5.1 components, the Phase 5.2 Sessions work and the Phase 5.3 Replay work
  (`31a752d`), including the shared focus helper `keepFocus` in `app/js/components/dom.js`;
- the Model specification in `reports/stage4_8_frontend_design.md` §10, §15, §17 and §18;
- an inspection of `app/js/views/model.js`, `app/js/model/modelscreen.js`, the Model rules in `app/styles/app.css`
  (the "Model screen (design §10)" block), `app/js/components/tip.js`, `app/js/components/state.js`,
  `app/test/model.test.mjs` and the `GET /model` fixture, at `31a752d` (working tree clean);
- measurements in Chrome over CDP, all read-only (no sessions created):
  - live `#/model` at 1440, 768 and 390 in Light and Dark;
  - the fixture states loading, not_ready, programming_error, unreachable, origin_forbidden and stale;
  - a keyboard and focus probe at 1440 and 390;
  - `agylite design taste lint` and `inspect` (Light and Dark).

**Scope:** the layout and behaviour of one screen, `#/model`:
- the title row and the "What it predicts" panel;
- the reliability selector, the explanation around it and the two band tables;
- the Provenance section;
- the §17 states as they appear on Model;
- the defects found in the audit.

**Not in scope:**
- Phase 5.5 work;
- the backend, the API (`GET /model` stays the only request), ML, models, datasets and research results;
- `attack.py`;
- the Phase 5.0 theme and the Phase 5.1 shared components (`.segmented`, `.btn`, `tip.js`, `state.js`), which are
  reused unchanged;
- new metrics, new charts of model quality, and any new wording about how reliable the model is.

---

## 1. Current-state audit

### 1.1 Structure and data flow

`GET /model` → `api.getModel()` → `modelScreen(d)` (pure view model, `modelscreen.js`) → `render()` (`model.js`).
The live response is identical to the fixture `app/test/fixtures/model.json` (checked field for field).

| Block | Content | Source |
|---|---|---|
| Title row | h1 "Model rf_recency_v1"; subline "verified · training commit 1bb9de0 · 9 models (final + 8 held-out folds)" | `model_id`, `status`, `training_commit`, `models` |
| What it predicts | `precondition` (body text), `vote_share_note` (small, muted), classes per target as a `dl` | verbatim server text |
| Reliability by vote-share band | segmented group (9 toggle buttons, `role="group"`, `aria-pressed`, server order, default `final`); a bold-prefixed explanation (`kind`); two band tables (next action, next stage) with 7 columns; the method caption | `reliability.tables[key]`, `reliability.method` |
| Provenance | a table of 11 SHA-256 rows (artifact, source predictions, 9 model files), each with a Copy button and a polite visually hidden "Copied X"; a `dl` with evaluation rows, build environment and the model card path | `reliability.*_sha256`, `source`, `build_environment`, `model_card` |

API fields the screen does not show: `reliability.note`, `method.small_sample_n` (30),
`method.small_sample_min_scenarios` (4), `method.min_valid_replicates`, `method.statistic`, `method.resampling`,
`source.rows_per_scenario`, `source.verified_against_*` and `tables[*].held_out_for_this_model`.

### 1.2 Measurements (live data; both themes give identical geometry)

| | 1440 | 768 | 390 |
|---|---|---|---|
| Page height | 1743 | 2035 | 3077 |
| "Reliability" h2 top | 415 | 455 | 639 |
| First band table top | 604 | 672 | 952 |
| Selector rows | 1 | 2 ("wilson" alone on row 2) | 4 (Final full width, then 3 + 3 + 2) |
| Selector button height | 28 | 28 | **28** (coarse pointer) |
| Band tables | side by side, 570 px each | stacked, 720 px | stacked, 358 px, two-line rows |
| Provenance section height | 782 (45 % of the page) | 782 (38 %) | 1328 (43 %) |
| Copy buttons | 57 × 30 | 57 × 30 | 57 × 44 |
| Flag pill | 80 × 22 (44 px hit area via `::after`) | same | 86 × 22 (same hit area) |
| Horizontal overflow (`scrollWidth − width`) | 0 | 0 | 0 |

Real-data facts that shape the design:
- 15 bands carry a Small sample flag, all on next_stage, spread over all 9 tables.
- No band in the committed artifact has a missing interval or n = 0. The view model still handles both, and the
  unit tests cover them.
- Many intervals are wide, and several reach 1.000.

### 1.3 States (fixtures, 1440 and 390, overflow 0 in all)

| State | What Model shows |
|---|---|
| loading | h1 "Model", a subline skeleton, a generic 7-column × 6-row table skeleton. It does not resemble the final layout (a panel, a selector, two 3-row tables) |
| not_ready | top-bar banner; error frame "Server not ready …" with Retry |
| unreachable | error frame with Retry |
| programming_error | error frame, no Retry (by design) |
| origin_forbidden | setup frame, no action |
| stale / error after good data | last good data stays, error frame with Retry and the "last updated" stamp above it (no fixture reaches this on Model; it was read from the code) |

### 1.4 Keyboard, focus and accessibility (probe at 1440 and 390)

- Tab order: Final, the 8 folds, the Small sample pill, then the 11 Copy buttons. Every stop shows the 2 px Electric
  Blue `:focus-visible` ring.
- Enter and Space switch tables, and focus stays on the pressed button (`aria-pressed` moves).
- The arrow keys do nothing. Each of the 9 buttons is its own Tab stop. This is the Phase 5.1 segmented pattern,
  and it is unchanged here.
- Flag tooltip: it opens on focus, and Escape dismisses it (`tip.js`, Phase 5.1 K2).
- **Defect:** activating Retry in the not_ready or unreachable state leaves focus on `<body>`. `render()` replaces
  the body, and with it the Retry button. This is the defect class that 5.2 and 5.3 fixed with `keepFocus`.
- The tables have visually hidden captions. Flags are buttons named by the flag and described by the sentence.
  Copy buttons are named "Copy SHA-256 of …".
- Inspector: only the D1 ambient-gradient finding (the named Phase 5 exception), in both themes. Lint: 0 FAIL,
  0 WARN.

### 1.5 Problems found

| # | Problem | Evidence |
|---|---|---|
| P1 | Provenance outweighs the content the screen exists for: 11 full-height hash rows take 38–45 % of the page, more than both reliability tables together | §1.2 |
| P2 | The selector has no visible context. "Final (procedure, all 8)" sits next to eight bare scenario names, and nothing before the explanation paragraph says that these are fold models, each named after the scenario it held out | 1440 screenshot |
| P3 | At 768 the selector wraps with "wilson" alone on the second row | 768 screenshot |
| P4 | At 390 the selector buttons are 28 px tall under a coarse pointer. The Sessions model selector is 44 px (5.2), and so are Model's own Copy buttons | §1.2 |
| P5 | Retry drops focus to `<body>` | §1.4 |
| P6 | At 390 the model card path breaks mid-word ("…/MODEL_C" / "ARD.md"), because `.kv dd` uses `overflow-wrap: anywhere` | 390 screenshot |
| P7 | The Small sample flag says "Small sample (n = 22, 5 scenarios)" but never gives the rule (n < 30 or fewer than 4 scenarios). The rule's values are in `method` and are not shown | §1.1 |
| P8 | The loading skeleton is a generic table, so the page jumps when the data arrives | §1.3 |
| P9 | The artifact's own descriptive note (`reliability.note`, "Descriptive only … not the probability that this prediction is correct …") is not shown. The screen's own wording covers the same points | §1.1 |
| P10 | The vote-share note, the screen's main warning against reading vote share as a probability, is set small and muted under the precondition | 1440 screenshot |

Not a problem: a horizontal seam at y ≈ 900 in the full-page captures. That is the fixed ambient backdrop (D1)
being captured once at viewport height; it is not visible in a browser.

---

## 2. Invariants: existing behaviour that must remain unchanged

1. **Numbers.** Every band row keeps n, correct, accuracy (3 dp), the 95 % interval and "k of N" scenarios. An
   empty band shows dashes, never zeros. Nothing is rounded differently, hidden, replaced by a gauge or a ring, or
   colour-coded by value.
2. **Wording about reliability.**
   - The final table stays "procedure-level", and the words "held-out" never describe the final model.
   - Fold tables keep their `kind` sentence.
   - "Historical accuracy, not a probability" stays in the caption.
   - No text says "probability" or "confidence" except in negation (the `unnegated` test).
3. **Verbatim server text.** `precondition`, `vote_share_note` and the class labels (snake_case and stage names)
   are shown exactly as served. Original labels are preserved.
4. **Selector semantics.**
   - `role="group"` with `aria-pressed` toggle buttons, in the server's order, default `final`.
   - One Tab stop per button; Enter and Space activate it; focus stays on the pressed button.
   - The `data-key` of each button stays its model key.
5. **Flags.** Empty band, Small sample and No interval keep their short label, full sentence and the 5.1 tooltip
   behaviour (hover, focus, tap, Escape, 44 px hit area). The warn style is a sample-size warning, not a
   correctness colour.
6. **Copy.** Every hash keeps its full value in `title` and a Copy button with the polite announcement.
7. **Model card.** The model card stays a path in text, marked as not served by the API.
8. **States.** Every §17 state keeps its frame, text and action. The last good data stays visible under an error,
   with its stamp. `onStatus` retries a failed load. programming_error keeps no Retry.
9. **Responsive tables.** Side by side above 1100 px, stacked below; the phone two-line band rows (§18) are kept.
10. **Shared layers.** Phase 5.0 tokens and theme, the Electric Blue accent, glass panels, radii, typography and
    reduced motion are unchanged. The 5.1 components are reused unchanged, and so are `api.js` and the fixtures.

---

## 3. Decisions requested

| ID | Question | Options | Recommendation |
|---|---|---|---|
| D-M1 | How to reduce Provenance (P1) | **A.** Keep the reliability artifact and source predictions rows visible; put the 9 model-file rows in a native `<details>` "Model files (9)", closed by default, with the same rows, Copy buttons and announcement inside. **B.** Keep all 11 rows visible, but drop them to the 5.2 compact row height. | **A.** About 782 → about 330 px at 1440. Nothing is removed, and the disclosure is keyboard- and screen-reader-native. B saves only about 30 %. |
| D-M2 | The selector's context line (P2) | A muted line under the h2: "Choose a table: the final model, or one of the 8 fold models. Each fold model is named after the scenario it held out." | Yes. The fold count comes from the data, not a constant. |
| D-M3 | Show `reliability.note` verbatim (P9) | **A.** As an "Artifact note" row in the Provenance `dl`. **B.** Above the tables. **C.** Not shown. | **A.** It is the artifact's own words, kept with the artifact's provenance. It does not add a fourth paragraph around the tables. |
| D-M4 | A layout-shaped loading skeleton (P8) | Static skeleton (D3, no shimmer): panel block, selector bar, two 3-row table blocks | Yes (Optional) |
| D-M5 | Raise the vote-share note from small to body size (still muted) (P10) | Yes / no | Yes (Optional) |
| D-M6 | An inline interval bar per band row (point plus range on a fixed 0–1 axis) | Yes / no | **No, not in 5.4.** The intervals are wide and sample sizes small. A chart invites comparing bands more finely than the evidence supports. The numbers already say it. |

---

## 4. Proposed visual design

No new visual language. The screen keeps the Phase 5 glass panels, the `--active` segmented track, 2 px Electric
Blue focus rings, the existing type scale and radii. The changes are about order and weight:

1. **Title row:** unchanged.
2. **What it predicts:**
   - The precondition stays as the lead sentence.
   - The vote-share note moves to body size, still muted (D-M5, Optional).
   - The classes are unchanged.
3. **Reliability by vote-share band:** this becomes the visual centre of the page.
   - h2, then the context line (D-M2), then the selector.
   - The selector is one row at 1440. At tablet width, Final is on a full-width row with the 8 folds in a 4 × 2 grid.
     At phone width, Final is full width with the folds in 3 columns, 44 px tall.
   - Then the `kind` sentence, the two band tables (unchanged cells) and the method caption, which now ends with the
     small-sample rule (P7).
4. **Provenance:** a lighter section.
   - Two hash rows, then a closed "Model files (9)" disclosure (D-M1 A).
   - Then the `dl`: Evaluation rows, Built with, Artifact note (D-M3 A) and Model card. The model card path breaks
     only at "/".

The caption addition is derived from `method`. With the committed values it reads:
"Small sample: n < 30 or fewer than 4 scenarios with data in the band."

## 5. Component-level changes (file by file)

Each item is marked **[R]** Required, **[O]** Optional or **[U]** must remain unchanged.

| File | Change |
|---|---|
| `app/js/views/model.js` | **[R]** `render()` draws through `keepFocus([body], draw, fallback)`. The fallback is the pressed selector button's key, so a successful Retry lands on the table selector; while still in error, the new Retry button keeps focus (text match). The selector's own focus line is left as it is. **[R]** Context line under the h2 (D-M2). **[R]** Model-file rows in a `<details class="files">` with `<summary>` "Model files (n)" (D-M1 A). **[R]** `<wbr>` after each "/" in the model card path. **[O]** "Artifact note" `dt/dd` (D-M3). **[O]** Layout-shaped loading skeleton (D-M4). **[U]** Columns, cells, flags, Copy, notice, error frames, `load`, `onStatus`. |
| `app/js/model/modelscreen.js` | **[R]** `methodCaption` appends the small-sample rule from `m.small_sample_n` and `m.small_sample_min_scenarios`, only when both are present. **[R]** The view model exposes `nFolds` for the context line. **[R]** Provenance is split into `provenance` (the artifact and source rows) and `modelFiles` (the model-file rows). **[O]** `note` (verbatim `reliability.note`). **[U]** `row`, `bandRange`, `tableLabel`, `kindText`, the `sub` text. |
| `app/styles/app.css`, the Model block only | **[R]** 641–1100 px: `.segmented.wrap` as a grid with Final spanning the row and folds in 4 columns. **[R]** ≤ 640 px: `.segmented.wrap button { min-height: 44px }` (the 5.2 Sessions precedent). **[R]** `details.files` summary styled like a table row: the row height, the existing chevron convention if any, otherwise a plain text summary. **[O]** Vote-share note size (D-M5) and skeleton block sizes. |
| `app/test/model.test.mjs` | **[R]** New assertions (§8). All existing tests stay unchanged and must pass. |
| `reports/phase5_4_model.md`, `reports/phase5_4_screens/` | Results report and before/after screenshots |

Unchanged: `components/*`, `api.js`, `config.js`, `state.js`, `tip.js`, the fixtures, `theme.css`,
`components.css`, every other view, and every protected path.

## 6. Desktop, tablet and mobile behaviour

| Width | Selector | Tables | Provenance |
|---|---|---|---|
| ≥ 1101 (1440: column 1152) | one row; context line above | side by side (unchanged) | 2 rows + closed disclosure; `dl` |
| 641–1100 (768: column 720) | Final full width, folds 4 × 2: no orphan | stacked (unchanged) | same |
| ≤ 640 (390: column 358) | Final full width, folds in 3 columns, 44 px buttons | two-line rows (unchanged) | stacked rows as today; Copy 44 px (unchanged) |

Expected page heights, to be confirmed by measurement: about 1300 / 1600 / 2300 px (from 1743 / 2035 / 3077).
On every width the first band table must not move down by more than the context line (about 24 px) plus, at 390,
the taller selector (about 64 px).

## 7. Accessibility requirements

1. Retry never leaves focus on `<body>`.
   - Still in error: focus stays on the new Retry.
   - Success: focus goes to the pressed selector button.
   - Reliability unavailable: no focusable fallback exists, so this case is documented. It cannot occur with the
     committed artifact.
2. Touch targets are ≥ 44 px at ≤ 640 px for the selector buttons, Copy buttons and the disclosure summary. The
   flag pill keeps its 44 px hit area.
3. The disclosure is a native `<details>/<summary>`.
   - The summary is reachable by Tab and toggles with Enter and Space.
   - Its text includes the count.
   - The Copy buttons inside keep their names and the announcement.
4. The context line is plain text above the group. The group's accessible name stays "Reliability table".
5. Focus rings stay visible on every control in both themes. The 2 px Electric Blue `:focus-visible` is unchanged.
6. The caption addition is text, not colour or icon.
7. Contrast: no new colours. The selected-state look of `.segmented` is the shared 5.1 component and is not
   changed in 5.4 (its 5.0 "faint pill in dark" note was resolved by 5.1's shared `--active` track; measured here:
   selected fill `#0e1524` with a `#3a4659` border on a `#1b2538` track, plus weight 500 and full-contrast text).
8. Reduced motion: no new motion. The `<details>` opens without animation.

## 8. Functional and interaction changes

- **[R]** Retry focus handoff (P5).
- **[R]** The model-file hashes are one click further away (D-M1 A). Their content, Copy action and announcement are
  unchanged.
- **[U]** Everything else: the selector, tooltips, Copy, the status-poll retry, and the error with last good data.
- There is no new request, no new route, no persistence (the disclosure starts closed on every load) and no
  dependency.

## 9. Test strategy

**Unchanged gates:**
- full pytest (`/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests`), with no repo writes while it runs;
  the baseline is 949 passed, 40 warnings;
- the JS tests (`node --test "app/test/*.test.mjs"`, baseline 46);
- `agylite design taste lint` (0/0);
- `git diff --check`;
- the protected paths unchanged.

**New JS assertions in `model.test.mjs`:**
1. `methodCaption` contains "n < 30 or fewer than 4 scenarios" for the committed method, and follows changed
   values in a clone (for example 20 and 3). Without these fields, the caption equals today's text exactly.
2. The view model's `provenance` + `modelFiles` together hold the same 11 labels and hashes as today, in the same
   order. `modelFiles` has one entry per `model_files_sha256` key.
3. `nFolds` equals the number of `fold:` keys (8).
4. If D-M3 is approved, `note` equals `reliability.note` verbatim, and it passes the `unnegated` probability check.
   It is absent when reliability is unavailable.
5. The existing contract test (tables equal `GET /model`, cell for cell) and the `unnegated` test run unchanged.

## 10. Browser verification strategy

**Chrome over CDP** (scripts in the session scratchpad; read-only, no sessions):

| ID | Check | Pass |
|---|---|---|
| M1 | Geometry at 1440/768/390 × Light/Dark: overflow, section tops, page height, selector rows, table widths, Provenance height | overflow 0; selector rows 1 / 3 / 4 with no orphan at 768; Provenance ≤ 45 % of its former height (D-M1 A); band cells identical to today's text |
| M2 | Tab sequence and focus ring | Final → 8 folds → pill → 2 Copy → summary → (open: 9 Copy); ring visible on every stop |
| M3 | Selector: Enter and Space on each button | `aria-pressed` moves, the table text matches `reliabilityTable(key)`, focus stays |
| M4 | Retry in not_ready and unreachable | focus on the new Retry, not `<body>` |
| M5 | Error after good data: CDP `Fetch` fails the second `GET /model`; then the request is allowed again and Retry is pressed | last good data and stamp shown; after success focus on the pressed selector button |
| M6 | Disclosure: keyboard open/close, Copy inside announces "Copied Model file fold:fox" | yes |
| M7 | Tooltip regression: pill focus shows the bubble; Escape hides it (`display: none`) | yes |
| M8 | Touch targets at 390 (coarse pointer) | selector, Copy, summary ≥ 44 px |
| M9 | States: loading, not_ready, programming_error, unreachable, origin_forbidden at 1440 and 390 | frame, text, action as in §1.3; overflow 0 |
| M10 | Inspector, Light and Dark | only D1 (the named exception) |
| M11 | Phase 5.0 checks | 26/26 |
| M12 | Sessions and Replay regression | loads at 1440 and 390 in both themes, overflow 0; their JS is unchanged |

**Automated WebKit** (`scratchpad/webkit/wk`): M1 (overflow and selector rows), M2 (Tab sequence), M4, M6 and M7
at 1440 and 390, in both appearances.

**Manual Safari.app** (performed and reported by you; I will not record it as passed from automated results):
1. `#/model` at full width, then narrow the window to about 768 and to phone width; check the selector rows and
   that nothing overflows.
2. Tab through the selector; Enter on "fox" and back on "Final".
3. Focus the Small sample pill: the bubble shows; Escape hides it.
4. Open "Model files (9)" with the keyboard; Copy one hash; paste it somewhere to confirm.
5. Repeat steps 1–4 in Light and Dark.

## 11. Risks and regression safeguards

| Risk | Safeguard |
|---|---|
| Hiding the model-file hashes reads as hiding provenance | The summary states the count. The rows are unchanged inside. The two hashes that identify the evaluation (artifact and source) stay visible. D-M1 B is the fallback. |
| The context line or caption addition overstates reliability | It is wording about table selection, not results. The caption values come from `method`. The `unnegated` test is extended to every new string. |
| The `keepFocus` change alters the selector's focus | The selector's own focus line is kept. M3 runs before and after. |
| Grid selector misbehaves with a different number of folds | The layout uses `grid-auto-flow` with Final spanning the row. A clone test with 3 folds is checked once in Chrome. |
| `<details>` styling differs in WebKit | WebKit M6; Safari step 4 |
| Sessions or Replay regress through shared CSS | Only the Model block of `app.css` changes; M12 |
| Work stalls while the Mac sleeps | `caffeinate -i` per command; checks rerun with the Mac unlocked |

## 12. Implementation stages and acceptance criteria

| Stage | Content | Acceptance |
|---|---|---|
| S1: focus and touch fixes | P5 Retry focus (`keepFocus`); P4 44 px selector at ≤ 640; P6 path break | M4 passes; M8 selector ≥ 44 px; the 390 model card path breaks only at "/"; JS 46 pass; no visual change at 1440 |
| S2: selector clarity | D-M2 context line; P3 tablet grid | M1 selector rows 1 / 3 / 4, no orphan; M2 and M3 pass; the context line uses the data's fold count |
| S3: reliability transparency | P7 caption rule; D-M3 note (if approved); D-M5 (if approved) | new JS assertions 1, 3 and 4 pass; the caption is unchanged when the fields are absent; the `unnegated` test passes; the table cells are unchanged (contract test) |
| S4: Provenance | D-M1 (A or B) | JS assertion 2 passes; M6 passes; Provenance height measured and reported; all 11 hashes still copyable |
| S5: loading skeleton (Optional) | D-M4 | M9 loading at 1440 and 390; the first table top moves ≤ 24 px between loading and loaded; no animation under reduced motion |
| S6: verification and report | full §9 and §10; before/after screenshots in both themes at 1440/768/390 plus the states; `reports/phase5_4_model.md` | every gate in §9 and §10 passes or is explained; WebKit results recorded separately from Chrome; the Safari.app section left pending until you report it |

Each stage is reviewed in the diff before the next begins. There is no commit until you approve it.

## 13. Not proposed

- **Aggregate performance metrics** (macro-F1, per-fold accuracy, confusion matrices). `GET /model` does not serve
  them. Showing them would need an API change, or numbers copied from the reports by hand, and both are outside
  this phase.
- **An interval chart (D-M6), gauges, confidence rings or accuracy colours.**
- **Rendering the model card.** It is not served by the API.
- **Arrow-key roving in the selector.** This would change the shared 5.1 segmented pattern.
- **Showing `rows_per_scenario`, `verified_against_*`, `statistic` or `resampling`.** These are available, but they
  add density without changing how a reader should interpret the tables. They can be revisited later.
