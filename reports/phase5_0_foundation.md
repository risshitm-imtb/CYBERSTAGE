# Phase 5.0: Adaptive Liquid Glass — design foundation (results)

**Status:** implemented, awaiting review. Not committed.
**Plan:** `reports/phase5_implementation_plan.md` (D1–D6 approved 2026-12-10).
**Scope:** the foundation only:
- tokens, light and dark themes, and theme start-up;
- chrome glass, the ambient layer and motion tokens;
- the shell (bar, phone sheet, banner) and tests.

Sessions, Replay and Model inherit the new tokens and are otherwise unchanged. Panels and other shared components are
Phase 5.1.

## 1. Files changed

| File | Change |
|---|---|
| `app/styles/tokens.css` → `app/styles/theme.css` | Renamed with `git mv`. Contents: primitives; light, dark and no-JS dark semantic blocks; glass rule and fallbacks; ambient fields and keyframes; entrance keyframes; reduced-motion, reduced-transparency and forced-colours rules. Holds every D1 exception |
| `app/styles/app.css` | Bar on chrome glass. `#menu` wrapper for the phone sheet. Theme-control styles. `#main.enter` entrance. Two hard-coded colours → tokens: `.runt` `#ffffff` → `--on-ink`, `.notice` `#fde68a` → `--notice-border`. Override of the vendor `.switch::after` `#fff` |
| `app/index.html` | `color-scheme` and `theme-color` meta. `js/theme-init.js` before the stylesheets. `theme.css`. `.ambient` layer. `#menu` wrapper holding the nav and the theme control. Brand mark → `currentColor` / `var(--hue)`. `aria-controls="menu"` |
| `app/js/theme-init.js` (new, 9 lines) | Blocking start-up script |
| `app/js/theme.js` (new) | `resolveTheme`, guarded storage, the radio-group control, `matchMedia` and `storage` listeners, `theme-color` |
| `app/js/ambient.js` (new) | Passive, rAF-throttled `--scroll`. Off under reduced motion; paused while hidden |
| `app/js/model/contrast.js` (new) | WCAG luminance, contrast and alpha compositing |
| `app/js/main.js` | Mounts theme and ambient. Sheet toggles `#menu`. Focus ring includes the tabbable radio. Route entrance class |
| `app/js/config.js` | `THEME_KEY`, `FIXTURE_THEME` |
| `app/test/theme.test.mjs` (new) | T1–T5 and the D1 annotation check (8 tests) |
| `README.md` | Dashboard section: themes, stored key, motion and transparency settings, `&theme=` |
| `reports/phase5_0_foundation.md`, `reports/phase5_0_screens/` (new) | This report and 20 screenshots |

**Not changed:** `app/vendor/*`, `app/fonts/*`, `src/`, `configs/`, `models/`, `data/`, `results/`, `tests/`,
`scripts/` and `docs/`. `git diff --stat` on those paths is empty.

## 2. Design decisions implemented

- **D1. Lint exceptions are narrow.**
  - Every gradient, `backdrop-filter`, `box-shadow` highlight and looping animation is in `theme.css`. Each line
    carries `taste-skill-ignore: Phase 5 approved (D1)`.
  - A unit test fails if any such line lacks the note, or if `app.css` or `index.html` contains any of them.
- **D2. Motion.**
  - Ambient drift: 41 / 53 / 67 s, transform only.
  - Scroll parallax: at most −40 px, plus a small opacity shift.
  - Route entrance: 260 ms fade and 6 px rise.
  - The theme control's pill slides with `--ease-spring`.
- **D3.** Skeletons are untouched and static.
- **D4.** The control is a System · Light · Dark `role="radiogroup"` with `aria-checked` and a roving tabindex.
  - Arrows move and select, Home and End jump to the ends.
  - In the bar it shows icons and text. At ≤ 1100 px it shows icons only; the names stay as visually hidden text.
  - On a phone it sits inside the Menu sheet.
- **D5. The contrast test tuned the values.** Final changes from the plan's provisional values:
  - light `--muted` / `--faint` `#4f5868` → `#485162`;
  - ambient alphas: light `.16/.14/.12` → `.12/.10/.09`, dark `.30/.18/.26` → `.24/.14/.20`.

  The other §2.3 values are as proposed.
- **D6.** Chrome automated. Safari.app could not be automated, but its WebKit engine was tested through `WKWebView`;
  the remaining gaps are listed in §6. Firefox untested. *Update, 10 December 2026:* the manual Safari.app checklist
  passed (§6).
- **Glass:** "glass frames, solid content".
  - The blur sits on `::before`, so the bar does not become a containing block for the fixed phone sheet.
  - Fallbacks:
    - no `backdrop-filter` support → opaque `--surface`;
    - `prefers-reduced-transparency` → opaque, and the ambient layer is hidden;
    - `forced-colors` → `Canvas`, no blur, and a `CanvasText` bar border.
- **Invariants kept:**
  - vote share keeps its "not a probability" label and neutral bars;
  - the reference lane stays `--axis-ink` / `--chart-2` grey;
  - no colour encodes correctness;
  - no live indicators, pulses or count-ups;
  - numbers are never tweened;
  - §17 states and both layout deviations are untouched.

## 3. Tests and results

| Check | Result |
|---|---|
| `node --test "app/test/*.test.mjs"` | 42 passed (34 existing + 8 new), 0 failed |
| `python -m pytest -q tests` | 949 passed, 0 failed, 0 skipped (546 s, full run with no repository writes during the run). An earlier run had 1 failure because this report was written mid-run, tripping a repo-snapshot test. |
| `agylite design taste lint --app app` (T7) | 0 FAIL, 0 WARN |
| T1 `resolveTheme` 3 × 2 + invalid; `theme-init.js` run in a VM agrees for every case; `&theme=` honoured only with `fixtures` | pass |
| T2 guarded storage (valid round trip, invalid, missing, throwing) | pass |
| T3 contrast, both themes, worst of 8 ambient combinations × (bare, chrome glass, sheet glass) + solid surfaces | pass |
| T4 token parity light / dark; no-JS copy identical to the dark block | pass |
| T5 keyframes use only `transform` / `opacity`; no keyframes in `app.css` | pass |

**Thresholds in T3:**
- text, muted and faint text: ≥ 4.5;
- `--hue` as text on glass and solid surfaces: ≥ 4.5;
- `--accent` as a mark or focus ring everywhere: ≥ 3;
- status dots on the bar: ≥ 3;
- chart marks on a panel: ≥ 3;
- `--on-ink` labels on run bars: ≥ 4.5;
- the 4 pills, the theme control and the primary button: ≥ 4.5.

**Browser checks** (Chrome 158, headless, CDP; scripts in the session scratchpad):

| # | Check | Result |
|---|---|---|
| B1 | No flash: 3 stored × 2 system; `data-theme` and body ground correct at the first animation frame, before first contentful paint | 6 / 6 pass |
| B2 | System mode follows a live OS change; manual Light ignores it; `theme-color` follows; a second tab follows (storage event); reload keeps the choice; `&theme=` never written | 6 / 6 pass |
| B3 | Reduced motion: 0 ambient animations, `--scroll` never written, no parallax. Normal: 3 drifting fields animating `transform` only | pass |
| B3b | Hidden tab (simulated `document.hidden` + `visibilitychange`): drift paused, scroll listener off, both resume | pass |
| B4 | Reduced transparency, both themes: bar `::before` opaque `--surface`, no blur, no ambient. Default: `blur(20px) saturate(1.6)`. Forced colours: no blur, no ambient | pass |
| B6 | Inspector, 3 screens × 3 widths × 2 themes, fixtures: see below | approved exception only |
| B7 | Keyboard: one tab stop after the nav links; arrows, Home and End; 2 px `--accent` focus ring on the glass bar; phone sheet trap = menu button, 3 links, the radio; Escape closes and returns focus | pass |
| — | Theme switch on Replay (816 activity rects): strip, τ line, handle, lane labels and vote bars match a fresh dark load; 0 DOM mutations; 5.2 ms from click to recomputed style | pass |

**B6: inspector results.**
- In all 6 runs the only FAIL is `gradient`, and it is exactly the three `.ambient` fields (`i.f1`–`i.f3`). These
  are the D1-approved radial gradients. Because the run was made without `--allow`, this also shows that no other
  gradient renders.
- The inspector reads the rendered page, so it cannot see the source annotations. Running it with `--allow gradient`
  would hide the finding rather than narrow it, so the run was left without it.
- The one WARN, Replay `panel-void` at 1440, is the pre-existing one defended in `stage4_8_frontend_verification.md`.
- The inspector's own contrast probe ignores the fixed ambient layer, so T3 is the contrast evidence for the composite.
- **Why `report.json` shows the gradient FAIL only at 1440.** This is how the report is written; the FAIL itself
  occurs at every width.
  - `inspect.mjs` lines 260–268 merge findings that repeat across viewports. They keep the widest occurrence and
    list the other widths in `alsoAt`.
  - Every run's gradient finding has `width: 1440, alsoAt: [768, 390]`.
  - Separate `--widths 768` and `--widths 390` runs (Sessions, light and dark) each report "3 gradient fill(s)": `i.f1`,
    `i.f2` and `i.f3` with the theme's ambient colours, and nothing else.
- **The exception cannot be limited to the three elements.**
  - The gradient rule (`lib/rules.mjs:68`) can only be switched off as a whole, with `--allow gradient`.
  - The probe (`lib/probe.mjs:321–329`) counts every element whose background is a gradient and covers at least 2% of
    the viewport. It has no element exemption. `data-ui` exempts shadows and hairlines, not gradients.
  - Making the exception per-element would need a change to the vendored inspector, which is out of bounds.
- **What still guards against a stray gradient:**
  1. **The inspector, run without `--allow`.** The probe lists up to 4 sample elements, so a 4th gradient would appear
     by name, and the count would rise from 3.
  2. **The design lint (`--app`).** It checks source line by line, and any gradient without a `taste-skill-ignore`
     note fails. There are exactly 3 gradient lines in `app/` (`theme.css` lines 119–124), each with the D1 note.
     The only other ignore notes (`app.css:4` and `activity.js:41`) predate Phase 5.
  3. **The D1 unit test.** It fails if a gradient, backdrop-filter, shadow or looping animation in `theme.css` lacks
     the note.
- **Gap.** A gradient covering less than 2% of the viewport is invisible to the inspector. Only the lint would catch
  it, and only in source.

## 4. Performance against the baseline

Both runs used the same harness, `perf.mjs`:
- 1440 × 900, headless Chrome 158 with SwiftShader;
- first contentful paint: median of 5 loads;
- idle: 10 s;
- scroll: wheel.

The baseline is the untouched `phase4-complete` code. Replay is a real russellmitchell session.

| Screen | Metric | Baseline | After, light | After, dark | Budget |
|---|---|---|---|---|---|
| Sessions | FCP median (ms) | 24 | 28 | 24 | ±50 ms |
| | idle main-thread % / long tasks | 0.53 / 0 | 0.70 / 0 | 0.70 / 0 | < 5 % / 0 |
| | scroll fps / long tasks | 62.7 / 0 | 61.0 / 0 | 61.3 / 0 | ≥ 55 |
| Model | FCP median (ms) | 24 | 20 | 24 | ±50 ms |
| | idle % / long tasks | 0.01 / 0 | 0.10 / 0 | 0.10 / 0 | < 5 % / 0 |
| | scroll fps / long tasks | 61.8 / 0 | 60.8 / 0 | 60.9 / 0 | ≥ 55 |
| Replay | FCP median (ms) | 24 | 28 | 16 | ±50 ms |
| | idle % / long tasks | 0.00 / 0 | 0.08 / 0 | 0.09 / 0 | < 5 % / 0 |
| | scroll fps / long tasks | 61.8 / 0 | 60.0 / 0 | 60.7 / 0 | ≥ 55 |
| | JS heap (MB) | 1.1 | 2.1 | 1.1 | — |
| Replay | theme switch (ms) | — | 5.2 | | < 100 |

Every budget is met. Caveats:
- **Compositor and GPU cost are not in these numbers.** The metrics count main-thread work only, and headless
  SwiftShader is not a real GPU. The scroll frame rate is the only figure that would expose compositor stalls.
- **The 2,000-bin case was not measured.** The plan's "2,000-bin strip" cannot be reached at 1440 px, because the
  client asks for at most about one bin per pixel. Replay ran with 816 activity rects.
- **The 2.1 MB heap** in the light Replay run is a single sample. The dark run gave 1.1 MB.

## 5. Accessibility findings

- Contrast holds on the worst-case composite in both themes (T3).
- Focus:
  - The focus ring is now `--accent` electric blue (it was near-black in light).
  - It measures ≥ 3:1 on every backdrop and is visible on the glass bar (B7).
- Reduced motion, reduced transparency and forced colours are honoured (B3, B4).
- The theme control is a labelled radio group ("Theme"). Each radio has a visible or visually hidden name, and the
  phone focus trap includes it.
- No change to slider ARIA, live regions, `role="alert"`, the error frames or not-colour-alone.
- **Known weakness, carried from Stage 4.8 and outside 5.0's scope:** in dark, the selected state of the Model
  screen's existing `.segmented` filter is a faint pill on its track. The theme control fixes this for itself by
  using `--active` as the track. The Model filter is Phase 5.4.

## 6. Browser compatibility

**Summary: three separate kinds of evidence.**

| Browser / engine | How it was verified | Status |
|---|---|---|
| Chrome 158 | Automated: headless Chrome over CDP (§3, B1–B7) | Pass |
| WebKit 22625.2.8.11.9 through `WKWebView` | Automated: a Swift harness driving the system WebKit engine. Not Safari.app (below) | Pass, with the gaps listed below |
| Safari.app 27.2 | Manual only: the 5-item checklist below, run by the project owner on 10 December 2026. No automated Safari testing took place | Pass (update below) |
| Firefox | Not tested | Untested |

The text below keeps the account as first written, before the manual Safari check. The dated update at the end of the
Safari entry records the later result.

- **Chrome 158:** fully automated (above).
- **Safari.app 27.2 (build 22625.2.8.11.9): not tested** at the time this report was first written. The manual
  result came later (update below).
  - `safaridriver` refuses: "Could not create a session: You must enable 'Allow remote automation' in the Developer
    section of Safari Settings to control Safari via WebDriver."
  - No computer-use or in-app browser tool was available, and no Playwright or WebKit build is installed. Nothing was
    installed, and no Safari or macOS security setting was changed.
- **WebKit engine through `WKWebView`: tested.** This is the system `WebKit.framework` (build 22625.2.8.11.9), the
  same engine and build Safari 27.2 uses, driven by a scratchpad Swift program.
  - Real `NSEvent` key presses were delivered to its window. Hooks injected at document start recorded errors,
    rejections, `console.error` and `console.warn`, plus the first animation frame and the moment `data-theme` was set.
  - It is **not** Safari.app: Safari's UI, Safari's preferences, extensions and Safari-only content settings are not
    exercised.

  | Check (WebKit) | Result |
  |---|---|
  | Init before first paint | Pass. Fresh storage with macOS appearance Light and Dark, and stored light / dark / system under each: in all 8 loads `data-theme` was set before the first animation frame (7–15 ms against 13–21 ms) and matched; ground, body background and `theme-color` were correct |
  | System, Light, Dark switching | Pass. A click updates `data-theme`, `aria-checked`, the roving tabindex, storage and `theme-color`. With System selected, changing the web view's appearance flips the theme live, both ways |
  | Persistence after reload | Pass. Light, Dark and System each survive a reload, under both appearances |
  | Glass: computed style | Pass. Bar `::before` has `backdrop-filter` and `-webkit-backdrop-filter` set to `blur(20px) saturate(1.6)`, tint 0.72 (light) / 0.64 (dark), `isolation: isolate`, sticky. The phone sheet `::before` has the same blur, tint 0.82 / 0.76, `position: fixed`. `CSS.supports` is true for both properties |
  | Glass: what it looks like | **Not verified.** `WKWebView.takeSnapshot` does not draw `backdrop-filter`. A control page with no app code shows `filter: blur()` drawn but `backdrop-filter: blur(20px)` missing. So the WebKit screenshots show the page unblurred behind the bar and sheet, which is a snapshot artefact. Capturing real window pixels needs ScreenCaptureKit and Screen Recording permission, which was not requested |
  | Reduced motion / transparency / forced colours | **Behaviour not verified.** WebKit parses all three media features (`matchMedia(...).media` is not `not all`) and loads all 3 fallback `@media` rules plus the `@supports not` rule. `WKWebView` has no public API to emulate these preferences, and the system values were off. Whether the fallbacks look right in WebKit is untested |
  | Ambient layer | 3 fields, `drift-1/2/3` running; scrolling writes `--scroll`; `.bar.scrolled` applied |
  | Keyboard, desktop | Pass with real key presses. Tab reaches the theme control's one tabbable radio, `:focus-visible` is on, and the outline is 2 px solid `--accent`. Right / Left change the choice and the theme; Shift+Tab leaves |
  | Phone menu (390 px) | Pass. Closed: `display: none`. Space on Menu opens a fixed sheet (0, 48, 390 × 796) with `aria-expanded=true`. Tab cycles Menu → Replay → Sessions → Model → radio → Menu, and Shift+Tab goes backwards. Escape closes the sheet and returns focus to Menu. `:focus-visible` is on throughout |
  | Sessions, Replay, Model at 1440 and 390, light and dark (12 loads) | Pass. All render (h1 present, Replay draws its SVG); horizontal overflow 0; bar overflow 0; entrance animation `enter` |
  | Replay theme switch | Pass. 32 sampled elements × 4 computed colours (text, background, fill, border) after Light → Dark are identical to a fresh dark load (0 of 128 differ) |
  | Console | 0 errors, warnings or rejections across every load |

  **WebKit-specific findings:**
  1. **Safari's default Tab order skips links and plain buttons.** This is WebKit's default when Safari's "Press Tab to
     highlight each item on a webpage" is off, and it was reproduced on a control page with no app code. In that mode,
     Tab does not reach the brand, the nav links or the phone Menu button; the theme radio is reached because it has
     `tabindex="0"`. Option+Tab reaches everything. This is Safari's normal behaviour for every site, not a Phase 5
     regression, and nothing was changed.
  2. **Harness note.** After script-driven `.click()` and `.focus()` calls in the same web view, WebKit stopped setting
     `:focus-visible` on later Tab presses. A fresh process using only real keys shows it correctly (rows above), so
     the earlier `false` readings are not counted as a defect.

  Harness and raw output, in the session scratchpad `webkit/`: `wk.swift`, `plan.mjs`, `kb.json`, the `control*.html`
  pages, `out.jsonl` and `shots/`.
- **What still needs real Safari.app.** These checks need "Allow remote automation" or a person:
  - the glass blur as actually drawn;
  - the reduced-motion, reduced-transparency and increased-contrast fallbacks as drawn;
  - the default Tab behaviour as a Safari user meets it.

  To enable automation:
  1. In Safari, open Settings → Advanced and tick "Show features for web developers".
  2. In Settings → Developer, tick "Allow remote automation".
  3. Run `safaridriver --enable` once in Terminal; it asks for an administrator password.

  Manual checklist, to run at `http://127.0.0.1:5173/?fixtures=1#/sessions`:
    1. **No flash:** reload with System, Light and Dark, with macOS in Light and in Dark.
    2. **Glass:** the bar is blurred over the page when scrolled.
    3. **System appearance:** with System selected, switching macOS appearance flips the page live.
    4. **Reduced motion and transparency:** under Accessibility → Display, "Reduce motion" makes the background still;
       "Reduce transparency" makes the bar opaque and the background plain.
    5. **Keyboard:** in a narrow window, the Menu sheet traps Tab and the arrows work in the theme control.

  Alternatively, enable "Allow remote automation" in Safari and the same CDP-equivalent checks can be scripted over
  WebDriver.

  **Update, 10 December 2026: manual Safari.app verification.**
  - The project owner ran the complete manual checklist above (items 1–5) in Safari.app 27.2. They reported that
    every item passed.
  - This was a manual check by a person. After the refusal above, `safaridriver` was not run again, and no automated
    Safari testing took place. The automated evidence above is still Chrome (CDP) and WebKit (`WKWebView`) only.
  - In Safari.app, the checklist covers:
    - no flash of the wrong theme on reload;
    - the glass blur as actually drawn;
    - System mode following a live macOS appearance change;
    - the Reduce motion and Reduce transparency fallbacks;
    - the phone Menu sheet's focus trap and the theme control's arrow keys.
  - Not covered by the agreed checklist, so not verified in Safari.app:
    - forced colours or increased contrast;
    - Safari's default Tab behaviour (WebKit-specific finding 1).
- **Firefox: untested** (not installed; D6).
- **Feature reliance:**
  - `translate` property: Safari 14.1+.
  - `prefers-reduced-transparency`: Chrome 118+. WebKit 22625 parses it (above); whether the fallback looks right is
    checklist item 4.
  - `color-scheme` meta.

## 7. Deviations from the plan and unresolved issues

1. **No `themechange` event, and no change to `views/replay.js`.** Nothing draws colours in JS: the strip uses CSS
   classes and the vote bars use inline `var(--…)`. A switch therefore recolours everything through the cascade, with
   no redraw. This was verified as identical to a fresh load, with 0 DOM mutations.
2. **`.glass-panel` utility and `--elev-*` tokens not added.** There is no user in 5.0. `--glass-panel-tint` exists,
   is used by the phone sheet and is contrast-tested. 5.1 adds the panel rule with its first use.
3. **Route entrance animates the whole view once, with no 40 ms panel stagger.** Views re-render their children on
   polling, and a per-child animation would replay on every poll.
4. **Shell markup.** A `#menu` wrapper now holds the nav and the theme control, so the phone sheet contains both. The
   Menu button's `aria-controls` is now `menu`. The nav landmark still holds only the 3 links.
5. **Theme control:** icons only at ≤ 1100 px, so the 768 px bar fits (measured overflow 0 at 1440, 768 and 390).
   Its track is `--active` rather than the vendor `--raised`, for a visible selection.
6. **Visible changes on the screens, from the tokens:**
   - the focus ring is now blue;
   - `--hue` changed from `#1d5fbf` to `#0a5cff` (τ line, current run, handle);
   - the checkpoint switch knob is `--surface`;
   - the blue-grey palette replaces the Stage 4.8 neutral greys.
7. **Fixture-only `&theme=light|dark`** was added for the inspector, which has no dark mode. It is never stored.
8. **Inspector `gradient` FAIL:** this is the approved exception, at all 3 widths (§3, B6). It cannot be scoped to the
   3 elements without modifying the vendored inspector. The lint and the D1 test cover the rest.
9. **Not done:**
   - Safari.app itself (§6): WebKit is tested; Safari.app needs "Allow remote automation" or a person.
     *Update, 10 December 2026:* the manual checklist has since passed in Safari.app; there was no automated Safari
     test (§6).
   - In WebKit, the glass as drawn and the accessibility-preference fallbacks as drawn.
   - The hidden-tab test is simulated, not a real background tab.
10. **Open question for 5.1:** with the ambient layer behind them, the solid panels read as flat cards on a lit
    ground. That is intended until panels move to glass in 5.1.
