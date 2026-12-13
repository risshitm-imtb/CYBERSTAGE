# Phase 5.4: Model screen — results

**Status: closed.** Approved by the project owner on 2026-12-13 on the basis of the automated verification below.
The approval accepts automated WebKit (WKWebView) as the browser evidence. **Safari.app remains untested**, and
this report makes no claim of Safari.app compatibility (§9). Not yet committed: the commit awaits a separate
instruction.

Implemented in stages S1–S5 on 2026-12-12/13, each reviewed and approved. S6 verification was run on the final code
on 2026-12-13:
- Chrome: all checks pass.
- Automated WebKit:
  - earlier S6 runs: 73 of 90 with plain Tab, then 88 of 90 with Option+Tab;
  - final run, with the window confirmed key: **90 of 90**;
  - **all 11 Copy buttons put the full 64-character hash on the macOS clipboard: 66 of 66**.

  The two first-run failures were investigated to a deterministic cause: in WebKit, `:focus-within` does not match
  while the window is not key. The test window was not key; there is no app defect and no code change (§3.4).
- pytest: 949 passed on a clean final run. The first S6 run had 1 failure, caused by my concurrent browser checks
  writing to the API log (§3.1, §11).

**Safari.app is not tested** (§9). Automating it with the built-in `safaridriver` was refused three times: "You
must enable 'Allow remote automation' in the Developer section of Safari Settings". Nothing in this report stands in
for a Safari.app result.

Nothing is staged, committed or pushed. No code changed during S6.

**Basis:**
- `reports/phase5_4_implementation_plan.md`, with decisions D-M1 (A), D-M2, D-M3 (A, verbatim), D-M4 and D-M5
  approved, and D-M6 (no interval bars) approved as "no";
- the eight requirements added in the approval (§2 maps each to its evidence).

No change to the backend, API, ML, models, datasets, research results or prediction semantics.

## 1. What changed

| Stage | Change | Files |
|---|---|---|
| S1: focus and touch | <ul><li>Retry keeps keyboard focus through repeated failures and on recovery, via the shared `keepFocus` (unchanged), with the pressed selector button as the fallback key.</li><li>Phone (≤ 640) selector buttons are 44 px tall.</li><li>The model-card path breaks only after "/".</li></ul> | `views/model.js`, `app.css` |
| S2: selector clarity | <ul><li>A muted line above the selector, linked by `aria-describedby`. The fold count comes from the data. It reads: "Final is the model trained on all 8 scenarios. Each of the other 8 buttons is a fold model from leave-one-scenario-out evaluation: the same training procedure, run without the scenario it is named after."</li><li>Tablet (≤ 1100) selector as a 4-column grid with Final spanning the first row, so no fold is left alone on a row.</li></ul> | `model/modelscreen.js` (`selectorNote`, `nFolds`), `views/model.js`, `app.css` |
| S3: reliability transparency | The caption states the small-sample rule from `method.small_sample_n` and `method.small_sample_min_scenarios` as served (30 and 4 today): "A band is flagged Small sample when n < 30 or when fewer than 4 scenarios have checkpoints in it." If either field is missing or not an integer, the caption is exactly the old text. | `model/modelscreen.js` (`smallSampleRule`), `test/model.test.mjs` |
| S4: Provenance (D-M1 A, D-M3) | <ul><li>Reliability artifact and source predictions hashes stay visible.</li><li>The 9 model-file hashes sit in a native `<details>` "Model files (9)", closed by default, with the same rows and their own Copy buttons; its open state survives re-renders.</li><li>The `dl` gains "Artifact note" with `reliability.note` verbatim.</li><li>Fixed column widths keep the hashes aligned.</li></ul> | `model/modelscreen.js` (`hashRow`, `provenance`, `modelFiles`, `note`), `views/model.js`, `app.css`, `test/model.test.mjs` |
| S5: loading (D-M4) and note size (D-M5) | <ul><li>A static, layout-shaped skeleton: the real section headings, plus grey bars inside one `aria-hidden` wrapper at the loaded layout's size per breakpoint. No animation, no focusable elements; `aria-busy` is true only while loading.</li><li>The vote-share note under the precondition is raised from small to body size and stays muted. Its wording is unchanged.</li></ul> | `views/model.js`, `app.css` |

**Diff (`git diff --numstat`):**

| File | + | − |
|---|---|---|
| `app/js/views/model.js` | 58 | 22 |
| `app/js/model/modelscreen.js` | 22 | 5 |
| `app/styles/app.css` (Model rules only) | 40 | 1 |
| `app/test/model.test.mjs` | 57 | 1 |
| **Total, 4 files** | **177** | **29** |

New and untracked:
- `reports/phase5_4_implementation_plan.md`;
- `reports/phase5_4_model.md` (this report);
- `reports/phase5_4_screens/` (84 images, §10).

`git diff --check` is clean.

**Geometry, live data, both themes identical:**

| | 1440 | 768 | 390 |
|---|---|---|---|
| Page height, before → after | 1743 → 1467 | 2035 → 1787 | 3077 → 2667 |
| Provenance, before → after (closed) | 782 → 418 | 782 → 438 | 1328 → 726 |
| Selector rows | 1 | 3 (Final, then 4 + 4) | 4 (Final, then 3 + 3 + 2) |
| Selector button height | 28 | 28 | 44 |
| Horizontal overflow | 0 | 0 | 0 |

Provenance is 418 px against the plan's estimate of about 330 at 1440. The difference is the Artifact note row
(D-M3), approved after the estimate was made.

## 2. The approval's requirements

| # | Requirement | Evidence |
|---|---|---|
| 1 | Collapsed provenance: keyboard and screen reader, clear state | Native `<details>`/`<summary>`. S4 checks at 3 widths × 2 themes: <ul><li>Tab reaches the summary;</li><li>Enter opens and Space closes;</li><li>Tab enters the 9 Copy buttons when open;</li><li>Chrome's accessibility tree exposes `expanded` false/true;</li><li>the disclosure triangle shows the state;</li><li>the 44 px summary target.</li></ul> WebKit: "Tab to summary", "Enter opens", "Tab into files", "Space closes" pass 6/6. |
| 2 | All nine hashes accessible, each with its own Copy | <ul><li>2 + 9 rows, 11 Copy buttons (`copyKeys` = 11 at every width).</li><li>Copy inside the disclosure announces "Copied Model file fold:fox" and puts the full hash on the clipboard (Chrome).</li><li>WebKit, real Enter on all 11 buttons: the macOS clipboard holds the exact 64-character `GET /model` hash, 66 of 66 (§3.4).</li><li>The unit test checks the same 11 labels and hashes, in order, as before.</li></ul> |
| 3 | Small-sample rule from API values, not hardcoded | `smallSampleRule(method)` reads both fields. Unit tests: the committed values; a clone with 20 and 3; missing or non-integer fields give the old caption exactly. S3 checks the rendered caption at every width. |
| 4 | Research wording, values, intervals, counts and semantics unchanged | S3 "tables/kind/flags/note unchanged (9 tables)": all 9 tables match the pre-5.4 text cell for cell at every width and theme; pill count is unchanged. The `GET /model` contract test passes. |
| 5 | Vote share ≠ probability ≠ confidence | No new wording describes vote share. The `unnegated` probability test covers the selector line, caption rule and artifact note. The note's "Not a calibrated probability …" is shown as served. K7: no correctness colour or wording. |
| 6 | Selector keyboard, tooltips, Copy and error states preserved | <ul><li>M3: Enter and Space on each button move `aria-pressed`, update the table and keep focus.</li><li>S2: Tab order and visible rings.</li><li>K2/S3: the flag tooltip shows on focus and hover and hides on Escape.</li><li>M9 states unchanged (S1, S5).</li></ul> |
| 7 | Retry keeps focus, not-ready and unreachable | M4: Retry pressed twice keeps focus on Retry, in both states, at 1440 and 390. M5: a failed reload over good data, then Retry; focus returns to the pressed selector button. WebKit "Retry keeps focus": 6/6. |
| 8 | Phase 5 visual language and all three breakpoints | Only Model rules in `app.css`; theme and components untouched. Lint 0/0. Inspector: D1 only on the loaded screen (§3.1). Every check ran at 1440, 768 and 390. |

## 3. Tests and checks

### 3.1 Gates (final code)

| Gate | Result |
|---|---|
| `node --test app/test/*.test.mjs` | **50 passed**, 0 failed (46 + 4 new Model tests) |
| Design lint `--app app` | **0 FAIL, 0 WARN** |
| Inspector, Model, Light and Dark | Loaded screen: only the accepted D1 ambient-gradient finding. Loading state: D1 plus a `hero-void` finding (§7). |
| `pytest -q tests` | <ul><li>**First run (S6): 948 passed, 1 failed.** The failure was the phase3d snapshot test. It records every file in the repo, `logs/` included, and `logs/backend_audit.jsonl` grew by 746 bytes during the run. The growth came from `GET /model` and `/status` requests made by my browser checks, which I ran at the same time.</li><li>The test passed alone with no API traffic (34.7 s).</li><li>**Final clean run: 949 passed, 0 failed, 40 warnings** (§11).</li></ul> |
| Phase 5.0 `checks.mjs` (Chrome) | **26 PASS, 0 failing** |
| `git diff --check` | clean |

### 3.2 Chrome over CDP: S1–S5 rerun on the final code

| Script | Result | Covers |
|---|---|---|
| S1 | 13 / 13 | M4 Retry ×2 (not_ready, unreachable; 1440, 390); M5 fail-then-Retry focus; M3 Space; M8 geometry and 44 px phone selector, both themes, three widths |
| S2 | 42 / 42 | Selector line, rows, button heights, Tab order and rings, Enter/Space selection, overflow, console |
| S3 | 30 / 30 | Caption rule, 9 tables unchanged, flag tooltip, overflow, console |
| S4 | 60 / 60 | Closed by default, summary target, keyboard open and Tab, accessibility state, Copy inside, open layout and alignment, persistence over selector changes, artifact note verbatim, overflow, console |
| S5 | 20 / 20 | <ul><li>Static skeleton: 0 animations, `aria-hidden`, 0 focusables, `aria-busy` true → false.</li><li>Landmarks loading vs loaded.</li><li>D-M5 note at 14 px, muted.</li><li>Live layout shift: CLS 0.0022 at 1440 and 0.0052 at 390.</li></ul> |

All S1–S5 checks ran in both themes. The console was empty in every run.

### 3.3 Earlier-phase regression

| Check | Result |
|---|---|
| Phase 5.0 `checks.mjs` | 26 / 26 |
| Phase 5.1 overlays (K1, K2, K4, K7), run against the working tree and against HEAD | <ul><li>Identical results, ignoring request counts, except K1 Light 390. There, focus after the scripted backdrop clicks lands on "Delete" in some runs and on "Next-stage replay" in others.</li><li>**HEAD shows both outcomes** across three runs, so this is run-to-run variation in the script at phone width, not a 5.4 change. No Sessions file is changed.</li><li>K2 Model: the flag tooltip shows on focus and hover, hides on Escape and mouse-away, and stays in the viewport and uncovered.</li><li>K7: no accent colour in vote shares, reference lane in axis ink, no correctness words.</li></ul> |
| Sessions and Replay, pixel comparison: HEAD (committed `app/` served on 5175) vs the working tree; fixture data, reduced motion, full-page PNG | **24 of 24 identical (0 differing pixels):** Sessions, Replay, Sessions loading and Replay expired × Light/Dark × 1440/768/390. One HEAD capture was first taken before the page had loaded; recaptured, it is identical. |

### 3.4 Automated WebKit (WKWebView, not Safari.app)

**Coverage:** 15 checks × 3 widths × 2 appearances = 90; screenshots `wk_model_*` and `wk_loading_*` (from the second
run; the code is the same).

**The checks:**
- texts; theme and overflow; selector rows;
- Enter selects fox; Space selects Final;
- flag tooltip on focus; tooltip hides on Escape;
- provenance closed by default; Tab to summary; Enter opens; Tab into files; Space closes; hashes aligned;
- Retry keeps focus;
- loading placeholder (49 bars, 0 animations).

| Run | Result |
|---|---|
| First S6 run, plain Tab | 73 / 90. Plain Tab in WKWebView skips buttons, which is Safari's default with "Press Tab to highlight each item" off. The harness was switched to Option+Tab, as a Safari user would press. |
| Second S6 run, Option+Tab | 88 / 90. Tooltip on focus failed in Dark 768 and Dark 390: the bubble stayed `display: none`. |
| **Final run** (`p54/wkmodel2.mjs`) | **90 / 90.** Changes: <ul><li>the window is made key, and that is checked, before each configuration;</li><li>the pill is reached with a real Option+Tab;</li><li>a pasteboard read follows every Copy.</li></ul> All 6 tooltip checks pass with `hasFocus=true` and focus on the pill. |
| **Copy, final run** | **66 / 66.** At each of 3 widths × 2 appearances, all 11 Copy buttons were pressed with a real Enter. Each one: <ul><li>put a 64-hex string on the macOS pasteboard;</li><li>that string is a hash served by `GET /model`;</li><li>it begins with the 12 characters shown in its row;</li><li>focus stayed on the button.</li></ul> 11 distinct hashes per configuration. The user's clipboard was saved before the run and restored after it. |

**Tooltip investigation.** The runner gained steps that give the web view's window key status, or move key status
to a second window of the same app, and report the result.

| Sequence (3 widths × 2 appearances, real keys) | Bubble | `hasFocus` | Focus on pill | `:focus-within` |
|---|---|---|---|---|
| A. Window key, Option+Tab to the pill | block (18/18) | true | yes | — |
| B. Then the window loses key status | block (18/18) | false | yes | — |
| D1. Window not key, then `.focus()` on the pill (as the failing check did) | **none (12/12)** | false | yes | **false** |
| D2. Then the window becomes key | block (12/12) | true | yes | true |
| E1. Window not key, then Option+Tab to the pill | **none (12/12)** | false | yes | **false** |
| E2. Then the window becomes key | block (12/12) | true | yes | true |

**Conclusion:**
- When focus moves to an element while its window is not key, WebKit sets `document.activeElement` but does not
  match `:focus`/`:focus-within`. The tooltip opens on `:focus-within`, so the bubble stays hidden until the window
  becomes key.
- This is deterministic (48 of 48) and reproduces the original failure exactly (`none`, `hasFocus=false`).
- The cause is test-window focus combined with standard WebKit behaviour, not an app defect. A user can only Tab
  inside a key window. No code was changed.
- Chrome passed the check in all 12 runs (S3 and K2).
- Not confirmed in Safari.app (§9).

## 4. Browser and viewport coverage

| Engine | 1440 | 768 | 390 | Light | Dark | Notes |
|---|---|---|---|---|---|---|
| Chrome (CDP, headless) | ✓ | ✓ | ✓ (mobile, coarse pointer) | ✓ | ✓ | All S1–S5, 5.0, 5.1 and pixel checks |
| WebKit (WKWebView, automated) | ✓ | ✓ | ✓ (fine pointer) | ✓ | ✓ | Final run 90 / 90; Copy to clipboard 66 / 66 (§3.4) |
| Safari.app | not tested | not tested | not tested | not tested | not tested | WebDriver refused: remote automation off (§9) |

Other widths were not measured. Each layout spans a range, but only one width per breakpoint was checked.

## 5. Accessibility checks

| Area | What was checked | Result |
|---|---|---|
| Focus | Retry ×2 and recovery; selector focus through re-renders; summary and Copy in the Tab order; visible rings on every stop | Pass, Chrome and WebKit |
| Names and state | Selector `aria-pressed`; `aria-describedby` to the selector line; `<details>` expanded state in the accessibility tree; flag pill named and described by its tooltip (`role="tooltip"`) | Pass (Chrome accessibility tree) |
| Announcements | Copy inside the disclosure announces "Copied Model file fold:fox" | Pass (Chrome) |
| Copy by keyboard | All 11 Copy buttons by real Enter write the full hash to the system clipboard; focus stays on the button | Pass, WebKit 66 / 66 |
| Loading | Skeleton bars `aria-hidden`; real headings readable; `aria-busy` only while loading; 0 focusables in the skeleton | Pass, Chrome and WebKit |
| Motion | The skeleton is static in every mode. Reduced motion: tooltip transition 1e-05 s (K4). | Pass |
| Transparency and contrast modes | K4: reduced transparency gives opaque panels; forced colours give a system background | Pass (Chrome emulation) |
| Targets | Phone: selector 44 px; Copy 44 px; summary 44 px | Pass at 390 |
| Overflow and clipping | `scrollWidth − innerWidth` = 0 in every state, width and theme; no clipped text found in the screenshots or the cell-text comparison | Pass |

Not checked with a real screen reader (§8).

## 6. Deviations from the plan

All were found and fixed within their stage and reported at the time.

1. **D-M2 wording.** At S2 you asked for a sentence that does not suggest eight different algorithms. The plan's
   draft was replaced by the text in §1. It sits directly above the selector, not under the h2.
2. **S4 class name.** `.files` clashed with a Sessions rule, so it was renamed to `model-files`.
3. **S4 hash alignment.** Automatic table layout misaligned the hash column, so it is now
   `table-layout: fixed`, with 136 px and 96 px columns.
4. **S4 divider.** The summary's rounded border curved the divider, so the table's top border draws it instead.
5. **S5 skeleton fixes:**
   - a table block collapsed under `flex: 1`, fixed with `flex: none`;
   - the subline bars are now `aria-hidden`;
   - the phone layout uses one bar per line;
   - the Light selector track uses `--skeleton`, because it was invisible.
6. **Provenance height** is 418, not about 330 (§1, the Artifact note row).

## 7. Known limitations

- **`hero-void` on the loading state.** The inspector flags the skeleton as an empty hero region covering 61 % of
  the viewport. The S4-era placeholder had 87 % plus a no-title failure. It is a consequence of a static skeleton
  (D3), shown only while `GET /model` is pending. The loaded screen has only D1.
- **Skeleton heights are tuned to the committed artifact.** The fixed heights per breakpoint (e.g. scope 197 px and
  Provenance 384 px at 1440) match today's text and 8 folds. A different note or fold count would still render
  correctly, but the loading-to-loaded shift would grow beyond the measured CLS of 0.0022 / 0.0052.
- **In WebKit, a tooltip focused while its window is not key stays hidden until the window becomes key** (§3.4).
  This is engine behaviour that a user at the keyboard does not meet. It is unconfirmed in Safari.app.
- **Plain Tab in Safari skips buttons** unless the user enables "Press Tab to highlight each item" or uses
  Option+Tab. This is Safari behaviour, not app behaviour, and it applies to every screen.
- **Phase 5.1 K1 at 390** gives different focus results from run to run, at HEAD as well as on the working tree
  (§3.3). This is pre-existing and outside Model.

## 8. Explicitly untested

- **Safari.app**: every item. Automation was refused (§9), and no manual results have been reported.
- **Real screen readers** (VoiceOver, NVDA). Only Chrome's accessibility tree and the DOM attributes were checked.
- **The clipboard in Safari.app.** Copy was checked in Chrome, and in WebKit through the real macOS clipboard
  (66 / 66), but not in Safari.app, whose clipboard permissions may differ from WKWebView's.
- **`agylite verify --browser`.** Not run: it needs `agylite runtime install browser`, a network install that needs
  your approval.
- **Real touch devices.** Phone width was emulated: Chrome with a coarse pointer, WebKit with a fine pointer.
- **Widths other than 1440, 768 and 390**, and browser zoom or larger text settings.
- **A different artifact**, e.g. another fold count or a missing `method`. Covered only by unit tests on clones, not
  in a browser (the 3-fold clone check from plan §11 was not run).

## 9. Safari

### 9.1 Checklist (Safari.app, desktop window plus Responsive Design Mode; Light, then Dark)

Use `http://127.0.0.1:5173/`. Use **Option+Tab** to reach buttons, or turn on Safari ▸ Settings ▸ Advanced ▸ "Press
Tab to highlight each item".

1. **`#/model` at full width.** The selector is one row. The line above it starts "Final is the model trained on all
   8 scenarios". Narrow the window to about 768: Final sits alone on the first row, then two rows of 4. In
   Responsive Design Mode at an iPhone width (390), the selector buttons are tall (44 px) and nothing scrolls
   sideways.
2. **Selector keyboard.** Tab to "fox" and press Enter: the tables change and focus stays on "fox". Tab back to
   "Final" and press Space.
3. **Flag tooltip.** Tab to a "Small sample" pill: the bubble appears. Press Escape: it disappears.
4. **Caption.** Under the tables, it reads "… flagged Small sample when n < 30 or when fewer than 4 scenarios have
   checkpoints in it." The vote-share note under "What it predicts" is the same size as body text.
5. **"Model files (9)".** It is closed on load. Tab to it and press Enter: it opens and the triangle turns. Tab
   through the 9 Copy buttons; Copy one and paste it into a text field to check the full hash. Press Space on the
   summary: it closes.
6. **Artifact note.** In Provenance, "Artifact note" begins "Descriptive only: how often predictions in this
   vote-share band were correct …" and ends "… they are not the final model's reliability."
7. **States:**
   - `?fixtures=1&state=loading#/model`: static grey bars under the real headings, with no motion.
   - `?fixtures=1&state=not_ready#/model`: press Retry twice with the keyboard; focus stays on Retry.
8. Repeat steps 1–7 in the other appearance (System Settings ▸ Appearance, or `&theme=dark` / `&theme=light`).

### 9.2 Automation attempt (2026-12-13)

**Available locally:**
- `safaridriver` (built into macOS 27.2, Safari 27.2);
- no Playwright or other WebDriver client; none was installed.

**The runner,** `scratchpad/safari/run.mjs`:
- uses plain HTTP to `safaridriver`, Node's built-in `fetch`, and `pbpaste`/`pbcopy`;
- automates every item of §9.1 in Light and Dark at 1440, 768 and 390 window widths. It records the actual
  `innerWidth`, since Safari may not shrink a window to 390.
- checks each of the 11 copies against `GET /model` through the real clipboard;
- uses real key actions, including Option+Tab.

**Result:** session creation was refused three times, before and after you reported enabling the setting:

> Could not create a session: You must enable 'Allow remote automation' in the Developer section of Safari Settings
> to control Safari via WebDriver.

**Missing capability:** Safari ▸ Settings ▸ Developer ▸ "Allow remote automation". The Developer tab appears after
Settings ▸ Advanced ▸ "Show features for web developers". The alternative is running `safaridriver --enable` in your
own Terminal, which needs an admin password. Safari may need to be restarted after the change; this is unconfirmed.
I did not change any Safari or macOS security setting.

**Once enabled,** one command runs the whole checklist:
`node /private/tmp/claude-502/s/370332859097/scratchpad/safari/run.mjs`

### 9.3 Smallest manual check (if automation stays off)

WebKit automation already covers layout, keyboard selection, the disclosure, Retry and the clipboard. These three
steps cover what only Safari.app can show: Safari's own focus handling and clipboard permission. Do them in Light,
then Dark (`&theme=dark` on the fixture URLs).

1. `http://127.0.0.1:5173/#/model`: press **Option+Tab** repeatedly until the first "Small sample" pill is ringed. It
   comes right after "wilson", the last scenario button. The bubble appears. Press Escape and it disappears.
2. Keep pressing Option+Tab until "Model files (9)" is ringed, then press Enter. Option+Tab to the first Copy and press
   Enter. Paste into any text field: 64 hex characters.
3. `http://127.0.0.1:5173/?fixtures=1&state=not_ready#/model`: Option+Tab to Retry, press Enter twice. The focus ring
   stays on Retry.

### 9.4 Safari.app results

**None.** No Safari.app check was run, automated or manual. At closure (2026-12-13) the project owner accepted
automated WebKit as the browser evidence and kept Safari.app explicitly untested. WebKit results are not Safari.app
results:
- Safari's own focus handling, clipboard permissions and window sizing were not exercised.
- No Safari compatibility is claimed.

The runner in §9.2 and the manual check in §9.3 remain available if Safari.app is checked later.

## 10. Screenshots (`reports/phase5_4_screens/`, 84)

Each set has 6 images: Light and Dark × 1440, 768 and 390. JPEG unless noted.

| Set | Shows |
|---|---|
| `s2_selector_before` / `_after` | Selector and the line above it |
| `s3_caption_before` / `_after` | Caption with the small-sample rule |
| `s4_provenance_before`, `_after_closed`, `_after_open` | Provenance with "Model files (9)" closed and open |
| `s5_loading_before` / `_after`, `s5_loaded_after` | Loading placeholder vs skeleton, and the loaded screen |
| `s5_votenote_before` / `_after` | D-M5 note size |
| `wk_model`, `wk_loading` (PNG) | Automated WebKit, loaded and loading |

## 11. Integrity and final regression

**Changed:** only the four `app/` files in §1, plus the three new report items. No code changed after S5. The four
`app/` files were last written at 08:43 on 2026-12-13, before every S6 run (09:40 onwards). The S6 harness changes
(WebKit runner steps, the Safari runner) are in the session scratchpad, not the repo.

**Final reruns after the S6 follow-up:**
- JS: 50 / 50;
- lint: 0 FAIL, 0 WARN;
- `git diff --check`: clean;
- inspector on Model, Light and Dark: loaded = gradient only; loading = gradient + `hero-void` WARN.

**Zero changes** (`git diff` and `git status`):
- `src configs models data results tests scripts docs app/vendor app/fonts`;
- `theme.css`, `components.css`, `app/js/components/`, `api.js`, fixtures, `index.html`;
- the Sessions and Replay views and model files.

`data/raw/` is untouched. No file named `attack.py` (or `attack*.py`) exists in the project, so none was changed.
Nothing is staged or stashed.

**Final pytest** (after this report was written; no browser checks, no API traffic, no repo writes during the run):
**949 passed**, 0 failed, 40 warnings (the same 40 as Phase 5.3), 9 min 13 s. `logs/backend_audit.jsonl` was the
same size before and after.
