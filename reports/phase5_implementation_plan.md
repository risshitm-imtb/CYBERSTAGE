# Phase 5.0: Adaptive Liquid Glass redesign — design foundation plan

**Status:** proposal, awaiting approval. Nothing in this document has been implemented.

**Basis:**
- the approved Phase 5 visual specification (the user's brief of 2026-12-10);
- the attached glassmorphism dashboard image, used as a mood reference only (§1.4);
- an inspection of the code at `phase4-complete` (`9e06d79`, working tree clean).

**Scope of 5.0:** the foundation only:
- tokens;
- light and dark themes;
- theme start-up without a flash;
- glass surfaces;
- the ambient background;
- motion;
- the test harness.

These are applied to the shell only (top bar, page ground, banner). The shared components (5.1) and the three
screens (5.2–5.4) come later, one phase at a time.

## 1. Findings from the inspection

### 1.1 What exists

| Area | Current state | Consequence for Phase 5 |
|---|---|---|
| Stylesheets | `vendor/app.css` (taste skill, MIT, 219 lines; SHA-256 pinned in `app/vendor/README.md`); `styles/tokens.css` (25 lines, light tokens and `@font-face`); `styles/app.css` (199 lines, project rules) | Keep `vendor/app.css` byte-identical (provenance). Override it from project files only |
| Token names | Components and `vendor/charts.js` read semantic custom properties at draw time: `--ground`, `--surface`, `--raised`, `--text`, `--muted`, `--chart-1…`, `--grid`, `--axis-ink`, `--hue`, `--pill-*` | Keep every existing name and give it per-theme values. No JS or component code needs to know which theme is active, except to redraw charts (§7) |
| Dark theme | None in the project. `vendor/app.css` already ships a `:root[data-theme="dark"]` block (true-neutral greys), which `tokens.css` does not override | Use the same `data-theme` attribute convention. The project's dark tokens override the vendor's |
| Theme switching, persistence | None. The only `localStorage` use is the recipe store (`nsr.recipes.v1`, guarded `try/catch` in `store.js`) | New key `nsr.theme.v1`, with the same guarded pattern |
| Navigation | Top bar with 3 links, a server-status pill and a phone menu sheet (`main.js`: focus trap, Escape). There are **no dropdowns** in the app today | The theme control is the first new control (§2.4) |
| Shared components | `components/dom.js` (`h`, `replace`), `state.js` (error frame, skeleton table), `strip.js` (SVG kill-chain strip), `voteshares.js` (`Charts.barList`), `reliability-card.js`, `evidence.js` | All style through classes and tokens. Only `strip.js` and `voteshares.js` read colours, and they read them at draw time |
| Charts | `vendor/charts.js` (`Charts.barList`, `Charts.fmt`) and the project's own SVG strip; both read CSS variables with `getComputedStyle` when they draw | A theme change must trigger one redraw of the strip and the vote-share bars (§7.3) |
| Motion | Press, hover and focus transitions only (`--t-press` 120 ms, `--t-hover` 150 ms, `--t-ui` 200 ms, `--ease-out`). `vendor/app.css` ends with a global `prefers-reduced-motion` rule that zeroes all transitions and animations | That rule already gives a correct reduced-motion floor for anything new |
| Hard-coded colours | Brand mark fills `#141414` / `#1d5fbf` in `index.html`; `.strip-svg .runt { fill: #ffffff }` and `.notice` border `#fde68a` in `app.css`; `.switch::after` `#fff` in the vendor file; skeleton inline sizes (no colours) | Each becomes a token or `currentColor` in 5.0 / 5.1, so the dark theme has no stray light-only colour |
| Fonts | Geist and Geist Mono, vendored, OFL 1.1 | Keep. Apple's SF Pro is proprietary and is not used (the spec forbids proprietary assets) |
| Tests | `node --test "app/test/*.test.mjs"` (34, pure view models, no DOM); `python -m pytest -q tests` (949, including fixture contract tests); `agylite design taste lint --app app`; `agylite design taste inspect --app` at 1440/768/390; ad-hoc CDP scripts for end-to-end runs | Theme logic and contrast become pure, unit-testable modules. Browser checks use the same CDP approach. No new dependency |
| Browsers available here | Chrome 158, Safari 27.2 (Firefox not installed) | Chrome is automated through CDP. Safari is checked by hand from a checklist. Firefox support is stated as untested |
| Security | The page is served by `http.server` with no CSP. The backend's headers apply only to the API | A blocking external theme script (§3) needs no CSP change. Inline script is avoided anyway, so a later CSP stays possible |

### 1.2 Conflicts with earlier approved rules (decisions needed)

The Phase 5 direction deliberately departs from three Stage 4.8 rules. Phase 5 needs an explicit ruling on each, so
that the old gates do not silently block the new work or get silently dropped.

| # | Earlier rule | Conflict | Recommendation |
|---|---|---|---|
| **D1** | §23 gate: `taste lint` 0 FAIL | The lint **FAILs** on any `linear-/radial-gradient` (the ambient background needs one) and on `box-shadow` outside app-level relaxations. It **WARNs** on `backdrop-filter` ("glass cards are a tell") and on looping animations | Keep the lint as a gate, with **named exceptions**. Each permitted gradient, glass or shadow declaration lives in one file (`styles/theme.css`) and carries a `taste-skill-ignore: Phase 5 approved (D1)` comment. Lint must stay 0 FAIL, and every remaining WARN is listed and defended in the 5.x report. Other gradients and shadows stay forbidden (for example on data marks, text or buttons) |
| **D2** | Stage 4.8 design §20: "Motion: none beyond press, hover and focus" | The spec asks for ambient moving backgrounds, scroll-responsive movement and premium animations | §20's motion rule is superseded for Phase 5 by §6 of this plan. The rest of §20 (contrast, slider ARIA, live regions, focus, not colour alone) stays in force |
| **D3** | §17: "loading is flat grey bars … no shimmer" | "Subtle premium animations" could mean a skeleton shimmer | Keep skeletons **static** (a pulse is a looping attention animation and adds no information). Motion goes to state changes, not to waiting |

### 1.3 Invariants that the redesign must keep (from Stages 4.7–4.8, not negotiable without separate approval)

1. **Vote share is "not a probability".** No visual treatment (glow, gauge, ring, percentage styling) may make it
   read as a probability or a confidence meter.
2. **The reference lane stays grey and is never compared with a prediction.** No accent, no correct/incorrect colour
   (design §16).
3. **Colour never encodes correctness.** Green and red stay limited to server status and the existing pills.
4. **No live-data styling.** This is a replay of recorded scenarios. No pulsing "live" dots, no count-up numbers and no
   decorative sparklines suggest real-time detection or invented metrics. In the reference image, "Live Users",
   "Upgrade to Pro" and the fake KPIs are exactly what must **not** be borrowed.
5. **Numbers appear at once.** Values are never tweened, so a transient number is never shown.
6. **Every §17 state keeps its frame, text and action.** The two documented layout deviations stay
   (`stage4_8_frontend_verification.md` §6).

### 1.4 How the reference image is used

The image is a mood reference only:
- a dark, deep ground;
- soft luminous colour fields behind translucent panels;
- thin bright panel edges;
- generous radii.

What this plan does **not** take from it:
- its layout (sidebar, KPI row, donut, map);
- its teal-and-purple palette (our accent is electric blue; purple is also a lint FAIL);
- its glowing chart fills;
- its decorative content (avatars, upsell card, fake metrics).

The identity stays this project's: the three screens and the existing information architecture.

## 2. CSS token architecture (light and dark)

### 2.1 Three layers

| Layer | Purpose | Where | Example |
|---|---|---|---|
| **Primitives** | Raw palette, never used by components directly | `styles/theme.css`, `:root` | `--blue-500`, `--slate-950`, `--slate-50`, `--amber-…` |
| **Semantic** | What components use. Every existing name is kept; new names are added for glass and motion | `styles/theme.css`, one block per theme | `--ground`, `--surface`, `--text`, `--muted`, `--hue`, `--accent`, `--chart-*`, `--pill-*`; new: `--glass-*`, `--ambient-*`, `--elev-*` |
| **Component** | Only where one component needs a value no other uses | next to the component rule in `app.css` | `--strip-lane-ink` |

`styles/tokens.css` is renamed by content to `styles/theme.css`, keeping the `@font-face` rules. Load order stays:
`vendor/app.css` → `styles/theme.css` → `styles/app.css`. The vendor file stays unmodified.

### 2.2 Theme blocks

```
:root, :root[data-theme="light"] { color-scheme: light; …semantic light values… }
:root[data-theme="dark"]                { color-scheme: dark;  …semantic dark values… }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) { color-scheme: dark; …same dark values… }   /* no-JS fallback only */
}
```

The no-JS fallback duplicates the dark block. 5.0 keeps it in sync with a unit test that parses `theme.css` and
asserts both dark blocks are identical. CSS `light-dark()` is **not** used: its Safari support is newer than the
other features here, and the duplicated block is simpler to test.

### 2.3 Proposed values (to be verified by the contrast test in 5.0, then fixed)

| Role | Light | Dark | Rule |
|---|---|---|---|
| Ground (behind the ambient layer) | `#eef2f8` cool off-white | `#05070d` deep blue-black | — |
| Glass surface (panel) | white at 72 % | `#0e1524` at 64 % | Text contrast is checked against the worst-case composite (§8.2) |
| Opaque surface (fallback, tables) | `#ffffff` | `#0e1524` | — |
| Text / muted | `#0b0f17` / `#4f5868` | `#f3f6fb` / `#a3adbd` | ≥ 4.5:1 on every surface, including composites |
| **Electric blue `--hue` / `--accent`** | `#0a5cff` | `#4d8dff` | ≥ 4.5:1 where used as text (links); ≥ 3:1 as a mark (τ line, focus ring) |
| Focus ring | `--hue`, 2 px, offset 2 px | same | ≥ 3:1 against adjacent colours |
| Chart ink (`--chart-1`), secondary (`--chart-2`), grid | `#1b2230` / `#8892a3` / `#dde3ec` | `#d7deea` / `#6b7587` / `#1e2636` | Activity bars stay neutral. Blue is reserved for τ and the current run, as today |
| Positive / negative / warning | existing, tuned | `#3fc07a` / `#ff6b81` / `#f2b34c` (vendor-derived) | Status only (§1.3 invariant 3) |

### 2.4 Theme control

A three-way **System · Light · Dark** control in the top bar. It is a `role="radiogroup"` of three buttons with
`aria-checked`, built on the existing `.segmented` pattern, with icons and visible text on desktop. On the phone it
sits inside the menu sheet, so it joins the existing focus trap.

A segmented control is recommended over a dropdown menu. It needs no popover, no extra focus management, and shows
the current state at a glance. The "dropdowns" in the scope are the phone menu sheet and this control; no new menus
are added.

## 3. System theme detection and manual persistence

- **Stored value:** `localStorage["nsr.theme.v1"]` is one of `"system"`, `"light"` or `"dark"`.
  - Missing, unreadable or invalid values mean `"system"`.
  - Every access is guarded, as in `store.js`, so a page without storage still works and follows the system.
- **Resolution** is one pure function, `resolveTheme(stored, systemPrefersDark) → "light" | "dark"`, in a new
  `js/theme.js`. It is unit-tested for all 3 × 2 inputs plus invalid input.
- **Live system changes:** in `"system"` mode, a `matchMedia("(prefers-color-scheme: dark)")` `change` listener
  re-applies the theme. In manual modes the listener does nothing.
- **Applying a theme:**
  1. set `document.documentElement.dataset.theme`;
  2. update `<meta name="theme-color">`;
  3. dispatch a `themechange` event on `window` (charts redraw, §7.3).

  The control's `aria-checked` state follows the stored value, not the resolved theme.
- **Tabs:** a `storage` event listener keeps other open tabs of the dashboard in step.

## 4. Theme start-up without a flash

1. **`js/theme-init.js`**, a tiny classic (non-module) script of about 15 lines, loaded **synchronously in `<head>`
   before the stylesheets**. It:
   - reads the stored value;
   - resolves it against `matchMedia`;
   - sets `data-theme` on `<html>`;
   - sets `color-scheme`.

   It is guarded with `try/catch`. Being an external file avoids inline script, which keeps a future CSP possible. On
   localhost the extra request costs well under a millisecond.
2. **`<meta name="color-scheme" content="light dark">`** in `<head>`. The browser then paints the right canvas
   colour before the CSS arrives.
3. **The no-JS CSS fallback** (§2.2) covers a blocked or failed script.
4. **No transition on load.** `html.theme-switching` is set for one frame while the theme changes, and it disables
   transitions. Panels therefore never animate from light to dark, on start-up or on a switch.
5. **Check:** a CDP script loads the page with each stored value and each emulated system preference, and samples
   the computed `background-color` of `<html>` at the first `requestAnimationFrame`. It must already be the target
   theme in all 6 combinations (§10).

## 5. Glass surfaces

### 5.1 Surface tiers

| Tier | Used for | Treatment |
|---|---|---|
| **Chrome glass** | Sticky top bar, phone menu sheet, theme control | `backdrop-filter: blur(20px) saturate(160%)`, tint at the glass-surface alpha, a 1 px top highlight, a hairline border |
| **Panel glass** | `.panel` cards (strip, prediction, evidence, model tables' frames) | Lighter blur (`12px`), higher tint alpha, so text sits on a near-solid surface |
| **Solid** | Tables' row areas, form rows, inputs, tooltips, error frames, skeletons | Opaque `--surface`/`--raised`, never translucent: dense text and numbers stay on solid ground |

The rule is **glass frames, solid content**. Translucency shows at panel edges and in the chrome. Table cells,
figures and long text sit on an opaque fill, which keeps contrast deterministic.

### 5.2 Implementation

- **Tokens:**
  - `--glass-tint`, `--glass-blur`, `--glass-sat`;
  - `--glass-border` (1 px, white at 8–14 % in dark, black at 6–8 % in light);
  - `--glass-highlight` (inset top line);
  - `--elev-1` and `--elev-2` (soft shadows, D1 exception).
- **Utility classes:** two, `.glass-chrome` and `.glass-panel`, in `theme.css`. The current `.panel` and `.bar` rules
  adopt them in 5.0 (bar) and 5.1 (panels).
- **Safari:** both the `-webkit-backdrop-filter` and `backdrop-filter` declarations are written.
- **Fallbacks:**
  - `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` makes every glass tier
    opaque;
  - `@media (prefers-reduced-transparency: reduce)` makes them opaque too, where the browser supports it;
  - `@media (forced-colors: active)` removes tints, blur and shadows and keeps borders.
- **Stacking:** glass never stacks on glass (no blurred panel inside a blurred panel). Popovers and tooltips are
  solid.

## 6. Ambient background and scroll-responsive movement

### 6.1 Structure

- **Layer:** one fixed layer, `<div class="ambient" aria-hidden="true">`, the first child of `<body>`.
  - `position: fixed; inset: 0; z-index: -1; pointer-events: none; contain: strict`.
- **Fields:** inside it, three large soft colour fields. Each is a `radial-gradient` on an absolutely positioned
  element. They are pre-softened by the gradient itself; **no `filter: blur()`**, which is costly to animate.
- **Colours:** derived from `--hue` per theme:
  - dark: electric blue, a cyan and a deep indigo-blue;
  - light: the same hues at low saturation, around 10–18 % opacity.

  The fields must never lower text contrast, because content sits on glass and solid tiers.

### 6.2 Motion

- **Drift:** each field drifts on a slow CSS `@keyframes` loop of 40–70 s with different periods, using `transform`
  only (translate and scale). That keeps it on the compositor, with no layout or paint per frame.
- **Scroll response:**
  - **Listener:** one passive `scroll` listener, throttled to one `requestAnimationFrame`.
  - **Variable:** it writes `--scroll` (0…1 over the page height) on `.ambient`.
  - **Effect:** the fields add a small parallax offset, `translate3d(0, calc(var(--scroll) * -40px), 0)`, and a hue
    shift of a few degrees through the field opacities.
  - **Why not native:** CSS scroll-driven animations (`animation-timeline: scroll()`) are not used, because support
    across Safari and Firefox is not assured. The rAF variable works everywhere.
- **Pausing:** all motion pauses when `document.hidden` (`animation-play-state: paused` and the listener detached).

### 6.3 Reduced motion

Under `prefers-reduced-motion: reduce`:
- the drift loops do not run;
- `--scroll` is not written;
- the fields are static.

The vendor's global reduced-motion rule already zeroes animation; `theme.css` also states it explicitly for
`.ambient`. A dashboard setting is **not** added: the OS setting is the single source.

## 7. Motion architecture and component integration

### 7.1 Motion tokens

These extend the vendor names, which are kept:

| Token | Value | Use |
|---|---|---|
| `--t-press` / `--t-hover` / `--t-ui` | 120 / 150 / 200 ms (existing) | Press, hover, toggles |
| `--t-enter` | 260 ms | View and panel entrance |
| `--t-theme` | 0 ms (switch is instant, §4) | — |
| `--ease-out` (existing), `--ease-spring` `cubic-bezier(0.2, 0.9, 0.25, 1.1)` | — | Entrances, the theme control's selection pill |

### 7.2 What moves

| Moves | Does not move |
|---|---|
| **Route change:** a view fades in and rises 6 px (`--t-enter`); panels stagger by 40 ms, with at most 3 steps | Numbers, figures, table values, the τ readout (instant, §1.3 invariant 5) |
| Press, hover, focus (existing) | Skeletons (static, D3) |
| The theme control's selection pill slides | Chart data (strip bars, vote shares), drawn at once |
| Ambient fields (drift, scroll) | Errors and banners (appear at once, `role="alert"` unchanged) |
| The phone menu sheet opens with a slide and fade | — |

Every entrance is CSS-only (classes added by the router in `main.js`). No animation delays content becoming
interactive: entrances use `opacity` and `transform` and never block focus or input.

### 7.3 Integration strategy for later phases

- **5.0 (this phase):** tokens, themes, theme control, theme start-up, ambient layer, motion tokens, glass utilities,
  and the shell (bar, ground, banner, phone sheet). Screens are untouched except that they inherit the new tokens.
  - Inheriting the tokens recolours them in both themes. That is acceptable, because every colour already goes
    through tokens; the hard-coded few are fixed in 5.0.
- **Chart redraw on `themechange`:** `views/replay.js` calls `redraw()` and re-renders the vote shares;
  `views/model.js` has no charts. This is a 3-line listener per view, added and removed with the view's lifecycle.
- **5.1–5.4:** one screen or component family per phase, each with before and after screenshots in both themes, the
  inspector at 3 widths × 2 themes, and the existing tests unchanged.

## 8. Accessibility and contrast

### 8.1 Rules (in force for all of Phase 5)

- Every text tier ≥ 4.5:1 and large text ≥ 3:1. Marks, focus rings and control borders ≥ 3:1. Both themes count.
- The focus ring is visible on glass and on solid surfaces, in both themes (2 px `--hue` plus a 2 px offset on the
  surface colour).
- The theme control is a labelled radio group ("Theme"), operable with the keyboard (arrow keys within the group),
  and announces its state.
- `prefers-reduced-motion`, `prefers-reduced-transparency` (where supported) and `forced-colors` are all honoured
  (§5.2, §6.3).
- The §20 rules other than motion stay: slider ARIA, live regions, `role="alert"`, the phone focus trap, and
  not-colour-alone.

### 8.2 Contrast on glass: tested, not eyeballed

A glass surface's real colour depends on what is behind it. 5.0 adds a pure module, `js/model/contrast.js`, with
WCAG relative luminance and alpha compositing. A unit test computes, **for each theme**:

1. the composite of each glass tint over the ground **and** over each ambient field colour at its maximum opacity;
2. the contrast of `--text`, `--muted`, `--hue` (as text) and the pill inks against the **worst** of those
   composites.

The test fails if any pair is below its threshold. The tint alphas in §2.3 are tuned until it passes, and the passing
values are what gets committed. The inspector's rendered-page contrast check then confirms this on screenshots.

## 9. Performance constraints

| Constraint | Budget | How it is checked |
|---|---|---|
| Animated properties | `transform` and `opacity` only. Never `filter`, `backdrop-filter` values, `width`, `top` or colours | Code review plus a lint-style grep test on `theme.css` keyframes |
| Number of blurred layers | At most the bar plus visible panels (Replay has 3–4). No blur inside scrolling tables | Review |
| Idle cost | With the ambient animation running and nothing else happening: no long tasks (≥ 50 ms) over 10 s; main-thread busy time < 5 % | CDP `Performance.getMetrics` / trace over 10 s idle at 1440, Replay with a 2,000-bin strip |
| Scroll | ≥ 55 fps average while scrolling Replay at 1440 (rAF frame counter in the page) | CDP script |
| Theme switch | Repaint and chart redraw < 100 ms on Replay with 2,000 bins | CDP timing around the `themechange` event |
| Start-up | First paint unchanged within ±50 ms of today's; no flash (§4) | CDP navigation timing, 5 cold loads |
| Hidden tab | Ambient animation paused; scroll listener detached | CDP `Page.setWebLifecycleState` / visibility check |

These budgets are proposals. 5.0 measures today's baseline first and records it next to the new numbers.

## 10. Tests and acceptance criteria for 5.0

### 10.1 Automated

| # | Test | Where |
|---|---|---|
| T1 | `resolveTheme` for all stored × system combinations; invalid and missing values → system | `app/test/theme.test.mjs` (new) |
| T2 | Guarded storage: read and write with a throwing storage → system, no exception | same |
| T3 | Contrast of every text, mark and pill pair, both themes, worst-case glass composite (§8.2) | `app/test/theme.test.mjs`, using `js/model/contrast.js` (new) |
| T4 | The dark block and its no-JS `prefers-color-scheme` copy in `theme.css` are identical; every semantic token is defined in both themes | same (reads the CSS file as text) |
| T5 | Keyframes in `theme.css` animate only `transform` / `opacity` | same |
| T6 | All 34 existing JS tests and all 949 Python tests still pass; fixture contract tests unchanged | existing |
| T7 | `taste lint`: 0 FAIL; each Phase 5 exception carries its `taste-skill-ignore` note (D1) | existing command |

### 10.2 Browser checks (CDP scripts, results in the 5.0 report)

| # | Check |
|---|---|
| B1 | No flash: 3 stored values × 2 emulated system preferences; the first-frame background matches the target (§4) |
| B2 | System mode follows an emulated preference change live. Manual modes ignore it. The choice persists across reload and syncs to a second tab |
| B3 | Reduced motion (emulated): no running animations (`document.getAnimations()` is empty for `.ambient`); `--scroll` not written |
| B4 | No `backdrop-filter` support (forced through a test class): opaque fallback, all text still ≥ 4.5:1 |
| B5 | Performance budgets of §9 |
| B6 | `taste inspect`: 0 FAIL on all three screens at 1440, 768 and 390, **in both themes** (6 runs per screen), in fixture mode. Any WARN is fixed or defended |
| B7 | Keyboard: the theme control is reachable, has an arrow-key radio group, is inside the phone focus trap, and its focus ring is visible on glass |
| B8 | Safari 27.2 by hand: no flash, glass renders (prefixed property), reduced motion and reduced transparency honoured; screenshots attached |

### 10.3 Acceptance for 5.0

All of T1–T7 and B1–B8 pass. Screenshots of the shell over each screen are taken in both themes at 3 widths.
Firefox is stated as untested.

Unchanged:
- the screens' functionality;
- `git diff` outside `app/` and `reports/`;
- the 111 protected files.

## 11. Files likely to change in 5.0

| File | Change |
|---|---|
| `app/index.html` | `color-scheme` and `theme-color` meta; `theme-init.js` before the stylesheets; `tokens.css` → `theme.css`; the `.ambient` layer; the theme control's slot in the bar; brand-mark fills → `currentColor` / `var(--hue)` |
| `app/styles/tokens.css` → **`app/styles/theme.css`** | Primitives; light and dark semantic tokens; the no-JS fallback; glass, motion and ambient tokens; `.glass-*` utilities; `.ambient` and its keyframes; reduced-motion, reduced-transparency and forced-colours rules (D1 exceptions live only here) |
| `app/styles/app.css` | Shell rules (bar, nav, server pill, phone sheet, banner) on glass tokens. Hard-coded `#ffffff` (`.runt`) and `#fde68a` (`.notice`) become tokens. A project override of the vendor `.switch::after` `#fff`. The route-entrance classes |
| `app/js/theme-init.js` (new) | Blocking start-up script (§4) |
| `app/js/theme.js` (new) | `resolveTheme`, guarded storage, apply, `matchMedia` and `storage` listeners, `themechange` event, theme-control rendering |
| `app/js/ambient.js` (new) | rAF-throttled passive scroll → `--scroll`; pause on hidden; inert under reduced motion |
| `app/js/model/contrast.js` (new) | Pure WCAG luminance, contrast and alpha compositing (tests only, plus a possible dev assertion) |
| `app/js/main.js` | Mount the theme control and the ambient script; route-entrance class; include the theme control in the phone focus ring |
| `app/js/views/replay.js` | `themechange` → redraw the strip and vote shares (listener added and removed with the view) |
| `app/js/config.js` | `THEME_KEY = "nsr.theme.v1"` |
| `app/test/theme.test.mjs` (new) | T1–T5 |
| `README.md` (Dashboard section) | Themes, the control, the stored key, reduced-motion behaviour |
| `reports/phase5_0_foundation.md` (new) | Results, screenshots, budgets, defended WARNs |

**Not changed:**
- `app/vendor/*` (provenance);
- `app/fonts/*`;
- everything outside `app/`, `README.md` and `reports/`;
- in particular, no file under `src/`, `configs/`, `models/`, `data/`, `results/` or `tests/` (Python).

## 12. Decisions requested

| # | Decision | Recommendation |
|---|---|---|
| D1 | Lint gate with named, annotated exceptions for gradients, glass and shadows, confined to `theme.css` | Approve |
| D2 | Stage 4.8 §20 "no motion" superseded by this plan's §6–§7; the rest of §20 stays | Approve |
| D3 | Skeletons stay static (no shimmer) | Approve |
| D4 | Theme control is a three-way segmented radio group (System · Light · Dark), not a dropdown | Approve |
| D5 | The electric-blue values in §2.3 are provisional; the T3 contrast test fixes the final values | Approve |
| D6 | Firefox stated as untested (not installed); Safari checked by hand | Approve, or provide Firefox |

## 13. Risks

| Risk | Mitigation |
|---|---|
| Glass lowers legibility of dense tables | "Glass frames, solid content" (§5.1); T3 worst-case composite test |
| GPU cost of blur over a moving background on a 2,000-bin Replay | Compositor-only animation, few blurred layers, budgets B5, pause when hidden; the opaque fallback is one class away |
| Decoration drifts into implying live detection or probability | §1.3 invariants checked in each 5.x review |
| Vendor CSS defaults leaking light-only colours into dark | T4 (every token defined in both themes) plus inspector runs in dark |
| Scope creep into features | The phase list is visual only; any new feature needs separate approval |
