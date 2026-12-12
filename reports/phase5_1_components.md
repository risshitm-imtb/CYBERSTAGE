# Phase 5.1: shared UI component system (results)

**Status:** implemented; follow-up verification of 2026-12-11 in section 8. Awaiting review. Not committed.
**Plan:** `reports/phase5_1_implementation_plan.md` (D-P1 to D-P6 approved 2026-12-10, with five mandatory additions).
**Scope:** the shared component layer only: panels, buttons, segmented control, switch, inputs, focus rings, notices,
error frames, skeletons, tooltips and the delete confirmation dialog. Screen layouts, charts, the backend, the API,
ML outputs and the Phase 5.0 theme and ambient layer are unchanged. Phase 5.2 has not started.

## 1. Files changed

| File | Change |
|---|---|
| `app/styles/components.css` (new, 83 lines) | The component layer. It restyles vendor classes at the same specificity and wins by load order. No hex values, gradients, shadows, blur, keyframes or `!important` (test C1). |
| `app/styles/theme.css` | Tokens: radii (`--radius-card` 16px, `--radius-control` 999px, `--radius-inner` 10px), `--panel-bg`, `--accent-hover`, `--accent-ink`, `--control-strong`, `--skeleton`, `--scrim`, `--elev-overlay`, primitive `--slate-825`; `--slate-400` tuned `#8892a3` → `#828c9e`. The panel top highlight and the overlay shadow are D1-annotated. Reduced-transparency and forced-colours fallbacks are added for the panel. |
| `app/styles/app.css` | Moved to `components.css`: the switch knob, `.btn.small`, `.notice`, `.frame-error`. The theme control uses the radius tokens. One sibling selector follows the tooltip wrapper. |
| `app/index.html` | Loads `styles/components.css` between `theme.css` and `app.css`. |
| `app/js/components/tip.js` (new) | Tooltip: a real `<button>` trigger with `aria-describedby` pointing to a `role="tooltip"` bubble. |
| `app/js/components/dialog.js` (new) | `confirmDialog()`: native `<dialog>` with `showModal()`, resolving `true`/`false`. |
| `app/js/views/sessions.js` | Delete uses `confirmDialog` instead of `window.confirm`. The Delete button carries `data-del` so focus can find it after a re-render. After the delete request, focus moves to a sensible control (section 8.1). The "Live sessions" heading has `tabindex="-1"` so it can take focus when the list empties; it is not a Tab stop. |
| `app/js/components/voteshares.js` | The "not a probability" note is a tooltip; the text is unchanged. |
| `app/js/views/model.js` | Reliability-band flags are tooltips; the text is unchanged. |
| `app/test/theme.test.mjs` | T3 extended (section 3). |
| `app/test/components.test.mjs` (new) | C1–C3 (section 3). |
| `README.md` | One line pointing to the component layer. |
| `reports/phase5_1_implementation_plan.md` (new) | The approved plan. |
| `reports/phase5_1_screens/` (new, 24 images) | 3 screens × 3 widths × 2 themes, plus the dialog and the tooltips. |

No file under `src`, `configs`, `models`, `data`, `results`, `tests`, `scripts`, `docs`, `app/vendor` or `app/fonts`
changed (`git status --porcelain` on those paths is empty).

## 2. Mandatory requirements

| Requirement | How it is met | Evidence |
|---|---|---|
| Escape closes the dialog safely | Native `cancel` closes it and resolves `false` | K1: no delete request after Escape |
| Cancel receives initial focus | `cancel.focus()` after `showModal()` | K1: active element "Cancel", `:focus-visible` |
| Focus returns to the trigger | On close: the opener if still in the page, else the same row's Delete (`data-del`), in case polling re-rendered it | K1: after Escape, focus is on the same row's Delete |
| Focus after a confirmed delete | The list reloads and replaces the button. Failed delete: the same row's Delete. Successful delete: the next row's Delete, else the previous row's, else the "Live sessions" heading | Failed: K1 (fixtures). Successful: live backend, disposable sessions (section 8.1) |
| Background interaction prevented | `showModal()` makes the page inert; Tab cycles inside the dialog | K1: clicks on a Start button behind the scrim and on the backdrop did nothing; 4 Tabs stayed in the dialog |
| No deletion through a backdrop click | Native `<dialog>` ignores backdrop clicks; no handler is added | K1: dialog still open, 0 delete requests |
| Polling and state continue | The page is inert but not paused | K1: 7 → 10 list fetches while open |
| Tooltips: keyboard | Real button; `:focus-within` shows the bubble; Escape dismisses | K2: shown on Tab focus on both screens, hidden after Escape |
| Tooltips: touch | A click/tap toggles `data-open`; a tap elsewhere closes | K2 (390px): tap opens, tap elsewhere closes |
| Not mouse-only; bubble hoverable (WCAG 1.4.13) | Hover, focus and tap all work; a gap bridge keeps it open while the pointer moves onto the bubble | K2: hover, hover over bubble, mouse away |
| vote_share is not a probability | Trigger text "not a probability" is unchanged; the bubble text is the predictor's note (`vote_share = mean of the 500 trees' class probabilities. It is not a calibrated probability …`) | K2 `describedBy`; `tooltip_vote_dark_1440.jpg` |
| Model flag explanations accessible | Flags are buttons named by the flag, described by the explanation | K2 Model: name "Small sample", description "Small sample (n = 22, 5 scenarios)" |
| Focus ring keeps the control's radius | `.nav a` and `.brand` reset the vendor's 4px focus radius; every other control already kept its own | `focusr` check: every control's radius is identical before and during focus; tip triggers 10px / 999px |
| Skeletons visible, static | `--skeleton` token, no animation | Contrast in section 4; visual review in section 8.3 |
| Reference lane stays grey | Unchanged chart code; the lane uses the axis ink | K7: reference fill = axis ink in both themes |
| Colour never shows correctness | No status colour in prediction output | K7: no pills or correctness words in the prediction panel; 0 accent fills in the vote shares |

## 3. Tests and results

| Check | Result |
|---|---|
| `pytest -q tests` (full suite, foreground, no repository writes during the run) | **949 passed**, 0 failed, 0 skipped (9 min 18 s) |
| `node --test app/test/*.test.mjs` | **45 passed**, 0 failed |
| Design lint `lint.mjs --app app` | **0 FAIL, 0 WARN** |
| `git diff --check` | clean |
| Phase 5.0 browser checks `checks.mjs` (B1–B4, B7, theme switch), rerun | 26 PASS, 0 failing |

New and extended tests:
- **C1:** `components.css`, comments removed, contains no gradient, `backdrop-filter`, `box-shadow`, `@keyframes`,
  `!important`, hex colour or `rgb()`/`hsl()`. Every colour comes from a token.
- **C2:** each moved selector (`.notice`, `.frame-error` and its children, `.btn.small`, `.switch::after`,
  `.skeleton`, `.panel`) starts a rule exactly once in `components.css` and never in `app.css`.
- **C3:** every `var(--x)` without a fallback in `components.css` is defined in `theme.css` or the vendor file.
- **T3 extended:** on the worst of the 8 ambient combinations, composited with the panel tint:
  - text tiers ≥ 4.5;
  - chart and accent marks ≥ 3;
  - pills ≥ 4.5;
  - primary-button text on the accent and on the hover colour ≥ 4.5;
  - switch on-track and off-track ≥ 3 against the panel, and the knob ≥ 3 on both tracks;
  - danger text (`--negative`) on `--surface` ≥ 4.5;
  - skeleton ≥ 1.25 against the panel and against `--surface`.

## 4. Contrast measurements

| Pair | Light | Dark |
|---|---|---|
| Primary button text on accent | 5.27 | 6.30 |
| Primary button text on hover | 6.57 | 7.94 |
| `--muted` text on panel | 7.60 | 7.72 |
| Switch on-track vs panel | 4.86 | 5.17 |
| Switch off-track vs panel (was 1.42 / 1.73) | 3.22 (worst ambient case 3.13) | 3.77 |
| Skeleton vs panel (was about 1.04) | 1.42 | 1.36 |

The panel composites used for these figures are light `#f7f9fe` and dark `#10192c`. T3 asserts each threshold on
all 8 ambient combinations, not only these.

## 5. Browser evidence (Chrome headless, real CDP input)

**Inspector, without `--allow`** (3 screens × 1440/768/390 × 2 themes). The results match Phase 5.0:
- the only FAIL is the D1-approved ambient gradient (explained in `phase5_0_foundation.md` §3);
- the only WARN is the pre-existing `panel-void` on Replay at 1440;
- there are no overflow, contrast or radius findings.

**K1, dialog** (light 1440, dark 1440, light 390): all rows of section 2 pass. Fixtures are read-only, so the
confirmed delete returns `fixture_read_only`; exactly one request was sent.

**K2, tooltips** (Replay vote share and Model flag; light and dark; 1440 and 390). Rest, keyboard focus, Escape,
hover, hover over the bubble, mouse away, tap and tap elsewhere all behave as specified. Every open bubble is inside
the viewport and not covered. The page width stays 1440 / 390 with a bubble open.

**K4, fallbacks:**

| Setting | Panel | Highlight | Tooltip transition |
|---|---|---|---|
| Normal | translucent | yes | 0.15 s |
| Reduced transparency | opaque `--surface` | none | 0.15 s |
| Forced colours | `Canvas` | none | 0.15 s |
| Reduced motion | — | — | ≈0 |

**K7, invariants:** in both themes:
- the reference-lane fill equals the axis ink;
- the vote-share bars use no accent colour;
- the prediction panel has no status pills and no correctness wording.

**Screenshots:** the 18 full-page captures all report zero horizontal overflow (`reports/phase5_1_screens/`).

## 6. Performance against Phase 5.0

Same harness (`perf.mjs`) and machine; a real russellmitchell session with a 200-cut timeline for Replay.

| Screen | Theme | FCP ms (5.0 → 5.1) | Idle main-thread % | Long tasks | Scroll fps |
|---|---|---|---|---|---|
| Sessions | light | 28 → 24 | 0.70 → 0.67 | 0 → 0 | 61.0 → 60.7 |
| Model | light | 20 → 24 | 0.10 → 0.11 | 0 → 0 | 60.8 → 61.0 |
| Replay | light | 28 → 24 | 0.08 → 0.10 | 0 → 0 | 60.0 → 60.0 |
| Sessions | dark | 24 → 28 | 0.70 → 0.68 | 0 → 0 | 61.3 → 61.0 |
| Model | dark | 24 → 24 | 0.10 → 0.11 | 0 → 0 | 60.9 → 61.1 |
| Replay | dark | 16 → 24 | 0.09 → 0.10 | 0 → 0 | 60.7 → 60.0 |

The theme switch on Replay takes 5.4 ms (5.0: 5.2 ms), with 0 DOM mutations. FCP differences are one or two 4 ms
timer ticks over 5 runs, which is within noise. The heap stays between 1.1 and 2.1 MB and moves both ways between
runs. No regression.

## 7. Deviations from the plan and unresolved issues

Deviations:
1. **Focus defect smaller than plan §1.3 stated.** Buttons, the segmented control and the switch already kept their
   radius on focus. Only the nav links and the brand link changed (0 → 4px); they are fixed. The slider handle keeps
   its own Stage 4.8 ring.
2. **`--slate-400` tuned to `#828c9e`.** Light `--chart-2` and `--control-strong` reached only 2.90 on the
   translucent panel. The tuned value slightly darkens the light reference-lane edge and the gap marks, which stay
   grey.
3. **`--control-strong` added for the switch off-track.** The old track had 1.42 / 1.73 contrast, which was a
   pre-existing gap.
4. **Panel border** uses the opaque `--border`, not `--glass-border`. The inspector treats border alpha as 1, so a
   translucent border would give a `heavy-borders` WARN.
5. **Error frame:** the left red rule was dropped. It clashed with the 16px corners, and the frame does not rely on
   colour. The title weight is now 500.
6. **Segmented control:** the inner pill is a capsule, not `--radius-inner`, to match the outer capsule.

Defects found and fixed during verification:
7. **Hidden tooltip bubbles widened phone pages.** A closed bubble was only `visibility: hidden`, so on Replay at
   390px it made the page 465px wide and taps landed in the wrong place. Closed bubbles are now `display: none`,
   with an `@starting-style` fade in. The bubble is also measured out of flow before it is clamped: one layout of an
   unclamped bubble was enough for mobile Chrome to keep the wider viewport.
8. **The switch shrank to half width on phones.** It is a flex item next to long label text. This was pre-existing
   but became visible with the new off-track. `.switch { flex: none }` fixes it.

Unresolved:
- **Browsers.** Chrome headless (automated), WebKit/WKWebView (automated) and Safari.app (manual, all 7 checklist steps passed, 2026-12-12) are covered (section 8.2). Real touch hardware and Firefox are not tested. `@starting-style` needs Safari 17.5+ and
  Firefox 129+; older engines skip the fade but still open and close correctly.
- **The inspector's `panel-void` WARN on Replay** is unchanged from Phase 5.0. It belongs to the Replay layout,
  which is Phase 5.2+.

## 8. Follow-up verification (2026-12-11)

Requested after the first review: focus after a successful delete, Safari, skeleton visibility and a final regression.
No other change was made.

### 8.1 Focus after a successful delete

**Change** (`app/js/views/sessions.js`, `remove()`). Before the delete request, the view records the row's position
among the live Delete buttons. After the list reloads, focus moves to the first of these that exists:
1. the same row's Delete, if the delete failed and the row is still there;
2. the Delete of the row that now holds that position, i.e. the following row;
3. the previous row's Delete;
4. the "Live sessions" heading (`tabindex="-1"`: programmatic focus only, not a Tab stop) when the list is empty.

This happens only when focus was lost with the replaced button, i.e. the active element is `body`. If the user moved focus elsewhere during the request (for example into a start form), it stays there. This follows the screen's rule that polling never steals focus. The guard was added after the final-diff review on 2026-12-12.

**Test.** Live backend, not fixtures. The fixtures cannot delete, so they are used only for the failed-delete path.
- Each run creates three disposable russellmitchell sessions and deletes the middle row, then the last row, then the
  only remaining row.
- Real key presses throughout: Enter on Delete, Tab to "Delete session", Enter.
- The live list was empty before the tests and is empty after them. No pre-existing session was touched.

| Engine | Theme × width | Middle → following row | Last → previous row | Only → heading | Announcement | Polling after the deletes |
|---|---|---|---|---|---|---|
| Chrome headless | light 1440, light 390, dark 1440, dark 390 | pass | pass | pass | "Session for russellmitchell closed." | list poll continued (4 → 5 in 16.5 s) |
| WebKit (WKWebView) | light 1440, light 390, dark 1440, dark 390 | pass | pass | pass | same | not measured |

Checks in every Chrome case:
- the session is gone from `GET /sessions`;
- its tombstone reason is "deleted by client";
- the dialog is closed;
- the focused element matches `:focus-visible`.

The theme was confirmed through `data-theme`. With the live backend, `?theme=` has no effect (it works only in
fixture mode), so each theme was set through `prefers-color-scheme` emulation.

Guard check (Chrome, live backend, disposable session): the DELETE request was held through CDP interception while focus moved to a scenario's Start button. After the request completed, the session was gone and focus was still on Start.

Rerun with fixtures, Chrome (K1): a failed delete returns focus to the same row's Delete, with exactly one delete
request.

### 8.2 Safari

Three kinds of evidence, kept apart:

| Tier | Who ran it | What it covers |
|---|---|---|
| Manual Safari.app | the project owner, 2026-12-12 | the 7-step checklist below: mouse, keyboard and Responsive Design Mode |
| Automated WebKit (WKWebView) | automated harness, 2026-12-11 | keyboard paths, focus, announcements and skeletons (table below) |
| Not tested | — | real touch hardware; Firefox |

The automated harness could not operate Safari.app itself: this environment has no authorised Safari automation,
and remote automation was not enabled (Phase 5.0 §6). The manual results below are as reported by the owner. They
were not observed by the automated runs.

**Automated WebKit evidence** (WKWebView on the system WebKit.framework: Safari's engine, not the Safari app). Real `NSEvent`
key presses, light and dark appearance, at 1440 and 390 px:

| Check | Result |
|---|---|
| Dialog opens modal (`:modal`), Cancel focused and `:focus-visible` | pass |
| Option+Tab ×3 keeps focus inside the dialog | pass |
| Escape closes without deleting; focus returns to the same row's Delete | pass |
| Option+Tab reaches "Delete session"; Enter deletes | pass |
| Focus after a successful delete (all three cases, section 8.1) | pass |
| Announcement after a delete | pass |
| Vote-share tooltip opens on keyboard focus: 10px ring, in view, no page widening at 390, correct text | pass |
| Escape hides the tooltip and keeps focus | pass |
| Enter on the trigger (the click path) opens the tooltip | pass |
| Skeletons: token colour, no animation | pass |
| Script errors | none |

**WebKit keyboard behaviour to know about.** With default macOS settings, Tab in WebKit skips buttons. From Cancel,
plain Tab therefore moves focus out of the dialog to the document. The dialog stays open and modal, the page stays
inert, and Escape still closes it and returns focus to the Delete button. Safari users reach buttons with Option+Tab,
or with Tab after turning on "Press Tab to highlight each item" (Safari → Settings → Advanced). This is platform
behaviour; the app does not override it.

**Not tested in WebKit.** The harness has no mouse or touch input. Backdrop clicks, hover, a real tap,
tap-elsewhere and the scrim's appearance are covered by the manual Safari.app check below. `takeSnapshot` also does not
draw some compositing effects (Phase 5.0 §6).

**Manual Safari.app check: all 7 steps passed, in light and dark** (project owner, 2026-12-12). Setup: Safari.app
on macOS desktop with the live backend; step 7 used Responsive Design Mode (iPhone, 390 px). Responsive Design Mode
reproduces the phone viewport and layout, but its taps are mouse clicks: behaviour on real touch hardware was not
tested. The checklist as run:
1. Light and dark (theme control): open Sessions and select a row's Delete with the mouse. The dialog opens, Cancel
   shows a focus ring, and the page behind is dimmed.
2. Click the dimmed backdrop and a button behind it. Nothing happens and the dialog stays open.
3. Press Escape. The dialog closes, nothing is deleted, and focus is on that Delete button.
4. Reopen it, press Option+Tab to reach "Delete session", then press Enter. The session moves to "Ended and lost",
   the notice reads "Session for … closed." and focus is on the next row's Delete (or the previous row's, or the
   "Live sessions" heading once the list is empty).
5. On Replay, hover "not a probability". The note appears, and you can move the pointer onto it. Move away and it
   closes.
6. On Model, click a flag pill. Its explanation opens. Click elsewhere and it closes.
7. Use Responsive Design Mode (iPhone, 390 px) or a phone: repeat steps 1, 4 and 6 with taps. The dialog buttons
   are stacked full width, and no page scrolls sideways.

### 8.3 Skeleton visibility

Reviewed with every request held pending:
- Sessions and Model: fixture `state=loading`.
- Replay: a disposable live session, with its prediction request held through CDP interception.

Both themes were checked at 1440 and 390 px.

| Screen | Skeletons | Light | Dark | Animation |
|---|---|---|---|---|
| Sessions | 40 (table rows) | `#c9d1dd` on the panel | `#2a3550` on the panel | none |
| Model | 43 (title line + band table) | same | same | none |
| Replay | 3 (prediction and evidence panels) | same | same | none |

All three read as placeholder blocks in the shape of the content to come: rounded bars aligned with the table
columns, and blocks where the figures and charts will be. On Replay the waiting text ("Waiting for the server's
worker") sits under them. Their contrast against the panel is 1.42 (light) and 1.36 (dark), above the 1.25 floor in
T3. No usability problem was seen, so the contrast values were not changed.

Observed and left alone (pre-existing, outside 5.1): while its session request is pending, Replay renders an empty
page with no skeletons. `replay.js` was not changed in 5.1. This belongs to the Replay screen phase.

### 8.4 Final regression (2026-12-12, after the Safari.app check and the diff review)

| Check | Result |
|---|---|
| `pytest -q tests` (full suite, foreground, no repository writes during the run, on the final tree) | **949 passed**, 0 failed, 0 skipped (9 min 19 s) |
| `node --test app/test/*.test.mjs` | 45 passed, 0 failed |
| Design lint `--app app` | 0 FAIL, 0 WARN |
| Chrome K1 (dialog, fixtures) | pass in light 1440, dark 1440, light 390 |
| Chrome K2 (tooltips), 44 recorded states | 0 defects |
| Chrome K7 (chart invariants) | reference lane = axis ink; no accent in vote shares; no correctness pills or words |
| Phase 5.0 checks (`checks.mjs`) | 26 PASS, 0 failing |
| Successful-delete focus, live backend | Chrome light 1440 and dark 390: all three cases pass; WebKit light 1440: all three cases pass; guard check passes |
| Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`) | no change (`git status --porcelain` on them is empty) |
| Backend, API, ML, model, dataset, research results | unchanged: no file outside `app/`, `reports/` and `README.md` is modified |

Earlier run history:
- 2026-12-11: one pytest run had 1 failure, `test_phase3d.py::test_pilot_run_preserves_every_frozen_file…`. Its
  only differing item was this report, edited while that run was in progress. The rerun with no writes passed
  (949).
- 2026-12-12: 949 passed before the focus guard was added; the run above is on the final tree.

Final-diff review (2026-12-12) found one issue: after a delete, focus was moved even when the user had already moved
it elsewhere. It was fixed by the guard in 8.1. No other finding.

Performance was not re-measured for this follow-up. The only code change is a focus call after a delete, so section
6 still applies.
