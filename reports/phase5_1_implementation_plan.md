# Phase 5.1: shared UI component system — implementation plan

**Status:** proposal, awaiting approval. Nothing in this document has been implemented.

**Basis:**
- the approved Phase 5 direction: `reports/phase5_implementation_plan.md`, decisions D1–D6;
- the Phase 5.0 results: `reports/phase5_0_foundation.md`;
- an inspection of the code at `3a465c0` (working tree clean).

**Scope of 5.1:** the shared component layer that every screen uses: surfaces, controls, status, feedback, overlays
and table chrome. 5.1 styles each component once, and the three screens inherit it through their existing class
names. Screen-specific layout stays for 5.2–5.4 (one screen per phase), and later Live Investigation screens build
on the same layer.

**Not in scope:**
- screen layouts;
- new screens or features;
- chart redesign;
- backend, API, ML, data and Phase 5.0 behaviour.

**Phase 5.0 stays as built:** the theme engine, the ambient layer, the chrome glass and the fallbacks. 5.1 only adds
tokens and rules next to them.

## 1. Current component architecture audit

### 1.1 How components are built today

- **Markup.** Views build DOM with `h()` from `components/dom.js`. Text always goes in as text nodes, never
  `innerHTML`. A component is a function returning nodes, plus classes styled in CSS. There are no custom elements
  and no shadow DOM.
- **Styles.** There are three layers, loaded in this order:
  1. `vendor/app.css`: the taste-skill base, MIT, byte-identical and SHA-pinned. It defines `.btn`, `.panel`,
     `.pill`, `.segmented`, `.switch`, `.input`, `.tabs`, `.empty`, `.skeleton`, `.kv`-like rows and tables.
  2. `styles/theme.css`: Phase 5.0 tokens, glass, ambient and motion. It is the only file allowed to hold D1
     exceptions.
  3. `styles/app.css`: 214 lines that mix shell, generic overrides and screen-specific rules.
- **Colour.** Every colour goes through a token. No JS reads colours: the strip uses classes, and the vote bars use
  inline `var()`. So a theme switch recolours everything with no redraw.

### 1.2 Inventory: what the screens actually use

The counts below are of class uses in `js/views/*` and `js/components/*`.

| Family | Classes in use (count) | Where | Finding |
|---|---|---|---|
| Surfaces | `.panel` (14), `.panel.flush` (8), `.grid` / `.span-*`, `.band-grid` | all screens | Opaque `--surface`, 8 px radius, 1 px `--border`. No panel tier yet: the plan's §5.1 "panel glass" was deferred to 5.1 |
| Buttons | `.btn` (15), `.btn.small` (8+), `.btn.primary` (3), `.btn.ghost` (4) | Sessions, Replay, error frames | Primary is near-black (light) or near-white (dark); the electric-blue accent is used only for marks and focus |
| Choice controls | `.segmented` + `aria-pressed` (Sessions start form ×2, Model table switch), `.switch` checkbox (Replay checkpoints), `.theme-ctl` radiogroup (bar) | 3 screens + shell | Two visual families. The theme control (5.0) has a sliding pill on an `--active` track. `.segmented` still uses the vendor `--raised` track, so its selection is faint in dark (5.0 report §5, known weakness) |
| Form fields | `.field` (start form) | Sessions | No text input, `<select>` or dropdown exists anywhere. The vendor's `.input` and `select.input` are unused |
| Status | `.pill` / `.pos` / `.neg` / `.warn` (session state, band flags, small-sample), `.dot` / `.ok` / `.bad` (server) | all | Green and red are limited to server status and session-state pills (invariant 3) |
| Feedback | `.notice` (banner), `.frame-error` with `role="alert"` (`state.js`), inline `role="status"` / `aria-live` texts | all | Errors keep their frame (§17). There are no toasts, and none are needed |
| Loading / empty | `.skeleton` (flat bar, D3), `loadingRows()`, `emptyRow()`, `.empty` (dashed) | all | **Defect:** a skeleton is `--raised` on `--surface`, 1.04:1 in light, so it is nearly invisible |
| Tables | `table` in `.panel.flush`, `table.stack` (phone two-line rows), `.form-row`, `.detail-row`, `.kv`, `table.bands`, `table.prov`, `.files` | Sessions, Model | Shared chrome is consistent. Screen-specific column rules stay in the screen phases |
| Tooltips | `title=` on hashes (5), band flags (Model), the vote-share note (`span` with `tabindex="0"`), the Reload button's verified or unverified explanation (`sessions.js:154`) | Sessions, Model, Replay | **Defect:** `title` is never shown on keyboard focus or on touch. The vote-share note ("not a probability" — design §15) and the flag meanings are not reachable without a mouse |
| Dialogs | `globalThis.confirm()` for Delete (`views/sessions.js:221`) | Sessions | **Defect:** the native confirm ignores the theme (a light system box over a dark page), blocks the main thread (polling stops while it is open) and cannot be styled or tested |
| Navigation | top-bar links with `aria-current`, phone menu sheet (5.0), the Model `.segmented` table switch | shell, Model | No tabs or dropdown menus are needed. The vendor's `.tabs` is unused |
| Charts | `components/strip.js` (SVG kill-chain strip), `Charts.barList` (vote shares, vendored), activity lanes | Replay | Styled by tokens in `app.css`. Invariants: vote bars use ink for the top row and neutral for the rest; the reference lane is grey; τ, the current run and the handle use `--hue` |

### 1.3 Vendor behaviours 5.1 must account for

- **The focus ring changes a control's shape.** `vendor/app.css` sets `:focus-visible { … border-radius: 4px }`. On
  a control with a different radius, focus changes its corner shape. That is already visible today on 6 px buttons
  (to 4 px), and it would be a jump from capsule to 4 px under the radius change in D-P2. 5.1 restores each
  control's own radius on `:focus-visible`.
- **The vendor's reduced-motion floor.** Its global `prefers-reduced-motion` rule zeroes every transition and
  animation. Every new motion inherits that floor, and 5.1 also states it per component.

## 2. Existing reusable components (kept, extended or replaced)

| Unit | Kind | 5.1 decision |
|---|---|---|
| `dom.js` `h()` / `replace()` | JS | **Reuse** as the only DOM builder. No framework and no templating |
| `state.js` `errorFrame()`, `loadingRows()`, `emptyRow()`, `lastUpdated()` | JS | **Reuse** unchanged. Their CSS (`.frame-error`, `.skeleton`) is restyled |
| `evidence.js`, `reliability-card.js` | JS | **Reuse**. They inherit the new `.pill`, `.kv` and type styles |
| `voteshares.js` | JS | **Modify one line.** The vote-share note becomes a `tip()` (§3.9). The bars are untouched |
| `strip.js`, `vendor/charts.js` | JS | **Untouched.** Chart styling stays token-driven (§3.12) |
| `theme.js`, `ambient.js`, `theme-init.js` | JS (5.0) | **Untouched** |
| `.btn`, `.panel`, `.pill`, `.segmented`, `.switch`, `.field`, `.notice`, `.frame-error`, `.empty`, `.skeleton`, table chrome | CSS | **Restyle once**, in the new `styles/components.css` (§4) |
| `.theme-ctl` | CSS (5.0) | **Generalise.** Its track and sliding-pill treatment becomes the shared `.segmented` look, so both choice controls match |
| `confirm()` | browser | **Replace** with `components/dialog.js` (§3.7) |
| `title=` tooltips with meaning | browser | **Replace** with `components/tip.js` for the vote-share note and the Model band flags. Hash `title`s stay (§3.9, D-P5) |

**Not created, because nothing uses them (YAGNI):**
- dropdowns or menus beyond the phone sheet;
- tabs;
- text inputs and selects;
- toasts;
- KPI tiles;
- card links;
- modal sheets other than the confirm dialog.

The vendor classes for these (`.tabs`, `.input`, `.kpis`, `.card-link`) stay unused and unstyled. A later Live
Investigation phase adds a component only together with its first real use.

## 3. Component inventory and design specifications

The values below are proposals. Every colour pair is fixed only after the contrast test (§8) passes. Measured values
quoted here were computed with `js/model/contrast.js` on the 5.0 tokens.

### 3.1 Tokens added (in `theme.css`, light / dark, and in the no-JS dark copy)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--radius-card` | 16 px (was 8) | same | panels, dialog, notice (D-P2) |
| `--radius-control` | 999 px (capsule; was 6) | same | buttons, segmented tracks and pills, switch |
| `--radius-inner` | 10 px | same | a segmented pill inside its track; the tooltip |
| `--accent-hover` | `#004fe0` | `#6ea2ff` | primary hover (D-P3) |
| `--accent-ink` | `#ffffff` | `#05070d` | text on accent |
| `--skeleton` | `--slate-100` `#dde3ec` | `--slate-850` `#1e2636` | loading bars, visible on the panel tint |
| `--elev-overlay` | `0 12px 32px rgb(11 15 23 / 0.16)` | `0 12px 32px rgb(0 0 0 / 0.5)` | dialog and tooltip only (D1 exception) |
| `--scrim` | `rgb(11 15 23 / 0.32)` | `rgb(0 0 0 / 0.56)` | dialog backdrop |

**Rules for the new tokens:**
- Every existing token name is kept.
- Primitives are not used directly by components.
- The token-parity test (T4) covers the new names automatically.

### 3.2 Surfaces: cards and panels (dependency root)

- **`.panel` is the panel tier from plan §5.1, without the blur:**
  - `background: var(--glass-panel-tint)` (white 0.82 light, `#0e1524` 0.76 dark);
  - `border: 1px solid var(--glass-border)`;
  - `box-shadow: inset 0 1px 0 var(--glass-highlight)`;
  - `border-radius: var(--radius-card)`.
- **Why no `backdrop-filter` on panels.** Behind a panel there is only the ground and the ambient fields, which are
  already very soft radial gradients. No content scrolls behind a panel, so blurring a smooth gradient changes
  almost nothing visibly. A blur would still cost a GPU pass per panel per scroll frame (Replay has 6 panels), and
  the inspector FAILs blurred panels (`glass` rule, "Opaque surfaces only"). Blur stays on the chrome tier (bar,
  sheet), which really does sit over scrolling content.
- **Content stays on the panel.** Rule "glass frames, solid content": the panel tint is near-opaque and contrast-tested.
  - Measured worst-case composites: light `#f7f9fe`, dark `#10192c`.
  - `--muted` measures 7.60:1 (light) and 7.72:1 (dark) on them, and `--hue` 5.47:1 (dark).
  - Inner fills that carry dense content (`.form-row`, `.detail-row`, selected rows) stay opaque `--raised` or
    `--active`.
- **No drop shadow at rest** (Stage 4.8 §19; inspector `heavy-shadow`). A panel is separated by its tint, hairline
  and highlight.
- **Fallbacks** (extended from 5.0):
  - reduced transparency: `--surface`, with no highlight;
  - forced colours: `Canvas` with a `CanvasText` border;
  - no `backdrop-filter` support: no change needed, since panels don't use it.
- **D1:** the `.panel` box-shadow highlight line lives in `theme.css` with the D1 note. The rest of `.panel` lives in
  `components.css`.

### 3.3 Buttons

| Variant | Spec |
|---|---|
| default `.btn` | Capsule; height `--control-height` 36 px (44 px minimum on the phone, as now); `--surface` fill, 1 px `--control` border, `--text` ink; hover `--raised`; press `translateY(1px)` (existing) |
| `.btn.primary` | `--accent` fill, `--accent-ink` text, no border; hover `--accent-hover`. **Measured:** white on `#0a5cff` = 5.27:1; `#05070d` on `#4d8dff` = 6.30:1; hover 6.57 / 7.94 |
| `.btn.ghost` | Transparent; hover `--raised`. Used for "Session details" and the Menu button |
| `.btn.small` | Height 30 px, 13 px text (existing); `≥ 44 px` on the phone (existing) |
| `[disabled]` / `aria-disabled` | 0.5 opacity on the whole control; `cursor: not-allowed`; no hover change |
| focus | The vendor ring: 2 px `--accent`, 2 px offset, **with the control's own radius kept** (§1.3) |

**Rules:**
- No gradients, glows or shadows on buttons.
- One primary per region at most. Today that is "Predict at τ", "Start" and "Open replay".
- **Using blue for the primary is not a statement about predictions.** The τ line also uses `--hue`, but the τ line
  means "the selected cut", which is consistent with "the selected or primary thing". The vote bars never use
  `--accent`.

### 3.4 Choice controls: segmented, theme control, switch

- **`.segmented`** (start-form options, Model table switch) adopts the 5.0 theme-control look:
  - an `--active` capsule track;
  - the selected option on a `--surface` inner pill (`--radius-inner`) with a hairline `--control` border;
  - text in ink at weight 500.
  - **Unselected:** `--muted` text.
  - **State is conveyed by text weight and ink, not by fill alone.** This fixes the 5.0 known weakness.
  - **No sliding pill on `.segmented`.** It re-renders on every click (`renderScenarios()`), so the selection snaps.
    The sliding pill stays specific to `.theme-ctl`, which keeps its DOM.
  - Semantics are unchanged: `role="group"` with `aria-pressed`.
- **`.theme-ctl`** keeps its 5.0 behaviour. Only its radii move to the shared tokens.
- **`.switch`:**
  - the capsule track is `--control` off and `--accent` on (was `--text`), so "on" is the accent as everywhere
    else;
  - the knob is `--surface` (5.0);
  - checked against unchecked track must measure ≥ 3:1 against the panel composite (tested).

### 3.5 Form fields

There is no new input type. `.field` keeps a label above the control, with hint text in `--muted`.

The vendor's `.input` and `select.input` are given the shared control treatment (capsule, `--surface`, `--control`
border, focus ring) **only in CSS**. They have no use yet, so a later form gets a consistent field without new work.
This costs about 3 CSS lines and adds no JS.

### 3.6 Badges and status indicators

- **`.pill`:**
  - the capsule radius is unchanged;
  - colours are unchanged (the 5.0 pill tokens);
  - pill ink on pill background on the panel composite must stay ≥ 4.5:1 (T3 extended).
- **No new pill colours.**
  - Green and red keep their current meanings only: session state and server status.
  - **No pill or badge may ever encode prediction correctness.** That is a test-backed invariant (§8.4).
- **`.dot`** (server status): unchanged. There is no pulse (5.0 condition 5).

### 3.7 Modal dialog: `components/dialog.js` (new)

- **API:** `confirmDialog({ title, text, confirmLabel, cancelLabel = "Cancel", danger = false }) →
  Promise<boolean>`.
- **Native element.** It is built on `<dialog>` with `showModal()`, which provides:
  - the top layer;
  - an inert background;
  - Escape firing `cancel`;
  - focus containment.

  It is supported since Chrome 37 and Safari 15.4. There is no polyfill.
- **Markup:**
  - `<dialog class="dialog" aria-labelledby aria-describedby>`;
  - an `h2` title and a `p` body;
  - Cancel (`autofocus`, the safe default for a destructive action) and the confirm button.
- **Focus:**
  - on close, focus returns explicitly to the element that opened the dialog;
  - one dialog is created per call and removed after closing;
  - text goes in as text nodes.
- **Style:**
  - solid `--surface` (overlays are never glass, plan §5.2);
  - `--radius-card`;
  - `--elev-overlay`;
  - width `min(420px, 100vw - 32px)`.
- **Backdrop:** `::backdrop { background: var(--scrim) }`, with **no backdrop blur**. That keeps it restrained, and
  no new D1 exception is needed.
- **Motion:**
  - opening fades from 0 and scales from 0.98 over `--t-ui`;
  - closing is instant;
  - nothing moves under reduced motion.
- **The confirm button.** When `danger: true` (Delete), it is a **default** `.btn` with `--negative` ink, not a red
  fill. Red ink here means "destructive". It says nothing about any prediction.
- **First use:** `views/sessions.js` `remove()`, which becomes
  `if (!(await confirmDialog({...}))) return;`.
  - The surrounding function is already `async`.
  - Polling keeps running while the dialog is open.
  - A session that ends meanwhile gives the existing `actionErr` frame. No new state is needed.

### 3.8 Alerts and notifications

- **`.notice`** (the banner): solid `--pill-warning-bg` with `--notice-border`, `--radius-card`, and padding
  12 × 16. It is unchanged in meaning.
- **`.frame-error`:**
  - it stays inside its panel (§17 frames);
  - it gains a 3 px left rule in `--negative` and a title at weight 500;
  - `role="alert"`, the code and request-id line, and its single action are unchanged.

  Its text never relies on the rule colour; the title says what failed (not colour alone).
- **No toasts and no "live" notification surfaces** (invariant 4). Polite status text stays inline as now.

### 3.9 Tooltip: `components/tip.js` (new)

- **API:** `tip(triggerText, tipText, { label })` returns
  `<span class="tip"><button type="button" class="tip-t" aria-describedby=id>…</button><span role="tooltip" id=id class="tip-b">…</span></span>`.
  - The trigger is a real button, so it is focusable and announced.
  - It has no click action beyond showing the tip on touch.
- **Showing it** (WCAG 1.4.13):
  - it appears on hover and on focus, via CSS `:hover` and `:focus-within`;
  - it stays while the pointer is over the bubble;
  - **Escape** hides it, through one shared `keydown` listener that sets `data-dismissed` until blur;
  - a tap focuses the trigger, which shows the tip on touch.
- **Placement:**
  - the bubble sits above the trigger by default, or below when there is no room (measured once on show);
  - it is shifted horizontally to stay inside the viewport, through one CSS variable written by `tip.js`;
  - max width `min(36ch, 100vw - 32px)`.
- **Style:**
  - solid `--surface`, `--text`, 13 px;
  - 1 px `--border`, `--radius-inner`, `--elev-overlay`;
  - never glass.
- **Motion:** a 120 ms fade, none under reduced motion.
- **Uses in 5.1:**
  1. the vote-share note: the "not a probability" label shows the predictor's `vote_share_note` (design §15
     requires a tooltip on the label);
  2. the Model band flags: the pill shows the short code, and the tip gives the full text that sits today in
     `title` / `aria-label`.
- **Hashes keep `title`.** The abbreviated hash is an identifier, the full value is in the integrity detail, and a
  tip on every hash would add one tab stop per row (D-P5).

### 3.10 Tables and data rows

The shared table chrome goes in `components.css`. Screen column rules stay in `app.css` until their screen phase.

- **Header:** `th` uses `--fs-small` and `--muted`, with a 1 px `--border` bottom.
- **Rows:**
  - rows are separated by `--rule` hairlines;
  - there is no row hover fill (vendor rule);
  - selected rows use `--active`;
  - `.form-row` and `.detail-row` are opaque `--raised`.
- **Corners.** With 16 px panels, the first and last cells of the last row take
  `border-bottom-left-radius` / `border-bottom-right-radius: calc(var(--radius-card) - 1px)`, so an opaque row fill
  never pokes out of the rounded panel. **No `overflow: hidden` on panels**, because it would clip focus rings and
  tooltips.
- **Numbers:** right-aligned with tabular numerals (existing).
- **Phone stacking:** `table.stack` is kept as is.

### 3.11 Navigation, loading and empty states

- **Navigation:** the top-bar links, the menu sheet and the theme control from 5.0 are kept. The only change is the
  shared radius tokens. No tabs are added.
- **`.skeleton`:**
  - fill `--skeleton`, static (D3), `aria-hidden` (existing);
  - its radius goes to `--radius-inner` / 2.
  - **Target:** ≥ 1.25:1 against the panel composite (tested), up from 1.04:1 today.
- **`.empty`:** a dashed `--control` border with `--radius-inner`; the text is unchanged.

### 3.12 Chart and timeline styling (rules only; no change to chart code in 5.1)

The strip, lanes and vote bars sit directly on the panel tint. 5.1 changes no chart code or chart CSS; Replay styling
is phase 5.3. 5.1 only fixes the rules every chart must keep, and tests them on the new panel composite.

**Rules:**
- **Marks:** solid fills only, with no gradient, glow, shadow or blur on any data mark (D1 forbids it outside
  `theme.css`).
- **Vote bars:** the top row in ink (`--ink`) and the others `--chart-muted`. They never use `--accent`, are never
  drawn as a ring or gauge, and keep the "not a probability" label.
- **Reference lane:** grey (`--axis-ink` fill at `--chart-span`, `--chart-2` edge), and never the accent.
- **Accent:** `--hue` is used only for τ, the current run and the handle.
- **Correctness:** no colour encodes correctness.
- **Contrast:** chart marks are ≥ 3:1 and chart text ≥ 4.5:1 against the panel composite (T3 extended).

## 4. Shared CSS and JavaScript architecture

### 4.1 Load order (one new stylesheet)

```
theme-init.js → vendor/app.css → styles/theme.css → styles/components.css (new) → styles/app.css
```

| File | Holds | Rule |
|---|---|---|
| `theme.css` | Tokens (primitives, semantic light and dark, no-JS copy); chrome glass; the **panel highlight**; `--elev-overlay` uses; ambient; motion keyframes; all accessibility fallbacks | Every D1 line is here and annotated. **Unchanged rule from 5.0** |
| `components.css` (new, about 180 lines) | Panel, buttons, segmented, switch, field, pill, notice, error frame, dialog, tooltip, skeleton, empty, table chrome, focus-radius fix | **No** gradient, `backdrop-filter`, `box-shadow`, `@keyframes` or literal colour: every colour is `var(--…)`. Enforced by a test (§8.2) |
| `app.css` | Shell layout and screen-specific rules | The generic rules that move to `components.css` are deleted from here (`.notice`, `.frame-error`, `.btn.small`, `.switch::after`), so there is one source per rule |

**Specificity.** `components.css` uses the vendor's class names at the same specificity and wins by source order.
There is no `!important` and no `:where()` trickery. Screen rules in `app.css` still win last.

### 4.2 JavaScript

| Module | Exports | Depends on | Size |
|---|---|---|---|
| `components/dialog.js` (new) | `confirmDialog(opts) → Promise<boolean>` | `dom.js` | about 35 lines |
| `components/tip.js` (new) | `tip(trigger, text, opts) → Node`; one lazy, module-level `keydown` listener for Escape | `dom.js` | about 40 lines |

**Changes to existing JS:**
- `views/sessions.js` (`remove()`, 1 line);
- `components/voteshares.js` (the note, 1 expression);
- `views/model.js` (the flags, 1 expression).

There is no other view change, no framework and no new dependency.

### 4.3 Dependency order between components

```
tokens (3.1) ─┬─ surfaces (3.2) ─┬─ tables (3.10) ─ loading/empty (3.11)
              │                  └─ alerts (3.8)
              ├─ controls: buttons (3.3) ─ choice (3.4) ─ fields (3.5)
              ├─ status: pills (3.6)
              └─ overlays: tooltip (3.9), dialog (3.7) ← buttons (3.3)
charts (3.12): rules + contrast assertions only, after surfaces
```

## 5. Accessibility requirements

All the 5.0 rules stay (plan §8.1). In addition:

1. **Contrast:**
   - every new text pair ≥ 4.5:1;
   - every control boundary, state indicator, chart mark and focus ring ≥ 3:1;
   - both themes, measured on the **panel composite** (worst ambient) as well as on solid surfaces.
2. **Focus:**
   - visible on every control in both themes;
   - each control keeps its own radius when focused;
   - focus is never clipped (no `overflow: hidden` on panels).
3. **Dialog:**
   - `aria-labelledby` and `aria-describedby`;
   - focus starts on Cancel and stays inside (native);
   - Escape cancels;
   - focus returns to the opener;
   - the background is inert.
4. **Tooltip:**
   - reachable by keyboard and touch;
   - linked by `aria-describedby`;
   - hoverable, dismissible with Escape and persistent (WCAG 1.4.13);
   - never the only place for essential information. The flags keep their short code visible.
5. **State not by colour alone:** segmented selection uses ink and weight, the switch uses position, pills carry
   text, and the error frame has a title.
6. **Targets:** ≥ 44 px on the phone (existing rule) for every button, segment and tooltip trigger.
7. **Preferences:**
   - reduced motion removes the dialog and tooltip fades;
   - reduced transparency makes panels opaque `--surface`;
   - forced colours: `Canvas` / `CanvasText` borders, no tints, the system colour for the focus ring.
8. **Unchanged:** slider ARIA, live regions, `role="alert"` and the phone focus trap.

## 6. Responsive behaviour

| Width | Components |
|---|---|
| ≥ 1101 | As specified; tooltips above their trigger |
| 641–1100 | Unchanged behaviour; `.segmented.wrap` may wrap |
| ≤ 640 | 44 px minimum on buttons, segments and tip triggers; dialog `width: calc(100vw - 32px)` with buttons stacked full width (Cancel last, so the primary action stays near the thumb); tooltip clamped to the viewport; `table.stack` rows keep their opaque fills inside the rounded panel |

There is no horizontal page scroll at 1440, 768 or 390 in either theme. The inspector checks this.

## 7. File-by-file implementation scope

| File | Change | Notes |
|---|---|---|
| `app/styles/theme.css` | Tokens in §3.1 (light, dark, no-JS copy); `.panel` highlight line (D1); `--elev-overlay` uses for `.dialog` and `.tip-b` (D1); `.panel` added to the reduced-transparency and forced-colours fallbacks | 5.0 rules untouched |
| `app/styles/components.css` | **New:** §3.2–3.11 | Lint-clean with no exceptions |
| `app/styles/app.css` | Remove the generic rules moved to `components.css`; keep the shell and screen rules | Net reduction |
| `app/index.html` | One `<link>` for `components.css` | |
| `app/js/components/dialog.js` | **New** | |
| `app/js/components/tip.js` | **New** | |
| `app/js/components/voteshares.js` | The note becomes `tip()` | Same text |
| `app/js/views/sessions.js` | `remove()` uses `confirmDialog` | Same wording |
| `app/js/views/model.js` | The flag pills get `tip()` | Same texts |
| `app/test/theme.test.mjs` | T3 pairs for §3 (panel composite, primary and hover, switch, skeleton, tooltip, dialog, scrim) | |
| `app/test/components.test.mjs` | **New** (§8.2) | |
| `README.md` | One line on `components.css`, `dialog.js` and `tip.js` | |
| `reports/phase5_1_components.md`, `reports/phase5_1_screens/` | **New:** the results report and screenshots | |

**Untouched:**
- `app/vendor/*`, `app/fonts/*`;
- `strip.js`, `charts.js`, `theme.js`, `theme-init.js`, `ambient.js`, `api.js`, `store.js`, `config.js`, `main.js`
  and the view models;
- `src/`, `configs/`, `models/`, `data/`, `results/`, `tests/`, `scripts/`, `docs/`.

## 8. Testing and design-lint strategy

### 8.1 Unchanged gates

- `node --test "app/test/*.test.mjs"`: the existing 42 must still pass.
- `python -m pytest -q tests`: 949 must pass. Run it in full with **no repository writes during the run** (lesson
  from 5.0).
- `agylite design taste lint --app app`: 0 FAIL, 0 WARN.

### 8.2 New automated tests

- **C1 (`components.test.mjs`): style confinement.** `components.css` contains:
  - no `gradient(`, `backdrop-filter`, `box-shadow`, `@keyframes` or `!important`;
  - no hex, `rgb(` or `hsl(` literal: every colour is `var(--…)`.

  `app.css` gains no new colour literals; its existing ones are listed and frozen.
- **C2: one source per rule.** The selectors moved in §4.1 (`.notice`, `.frame-error`, `.btn.small`,
  `.switch::after`) appear in exactly one project stylesheet.
- **C3: tokens.** Every `var(--x)` used in `components.css` is defined in `theme.css` or `vendor/app.css`, so there
  is no silent fallback to `initial`.
- **T3 extended (contrast), in both themes:**
  - primary and hover;
  - text, muted, hue, pills and chart marks on the panel composite;
  - checked-against-unchecked switch track;
  - skeleton ≥ 1.25;
  - tooltip and dialog text on `--surface`;
  - dialog text against the scrim composite;
  - the focus ring on the panel composite.
- **T4 (token parity):** covers the new tokens automatically, and the no-JS dark copy stays identical.
- **D1 annotation test (5.0):** keeps every new D1 line in `theme.css` annotated.

### 8.3 Browser checks (Chrome over CDP, as in 5.0; scripts in the session scratchpad)

| # | Check |
|---|---|
| K1 | Dialog: opens from Delete; focus starts on Cancel; Tab stays inside; Escape cancels with no request sent; Confirm sends exactly one `DELETE`; focus returns to the row's Delete button; polling continues while it is open |
| K2 | Tooltip: Tab to the vote-share note shows the tip; `aria-describedby` resolves; Escape hides it; hovering the bubble keeps it; inside the viewport at 390 px; not clipped inside table panels |
| K3 | Focus: every control in both themes shows a 2 px accent ring at its own radius (no shape change on focus) |
| K4 | Fallbacks: reduced transparency makes panels opaque; forced colours give `Canvas` panels with borders; reduced motion means no dialog or tooltip fade |
| K5 | All screens at 1440, 768 and 390 in both themes: no page overflow, no bar overflow, 0 console errors; before and after screenshots |
| K6 | Inspector, 3 screens × 3 widths × 2 themes, without `--allow`: the only FAIL is the D1 `gradient` (3 ambient fields); no `glass`, `heavy-shadow` or new `radius-mix` finding |
| K7 | Invariants: no element with `--accent` fill inside the vote-share block; the reference lane's computed fill is grey; no pill text in the prediction panel suggests correctness (the label set is frozen) |

**Safari.** The WebKit `WKWebView` harness from 5.0 is rebuilt in the scratchpad: K1–K3 and K5, with real key
presses. A manual Safari.app checklist (dialog, tooltip, focus rings and panels as drawn) is run by the owner. Firefox
stays untested.

## 9. Performance considerations

- **Panels have no `backdrop-filter`** (§3.2). This is the main cost decision. With blur on, Replay's 6 panels would
  each need a GPU blur pass on every scroll frame.
- **One extra stylesheet**, about 180 lines (local, cached). The expected effect on FCP is within noise; it is
  measured.
- **Dialog and tooltip** cost nothing until used:
  - the dialog is created on demand;
  - the tooltip uses no observer and no timer;
  - there is one `keydown` listener for Escape, added once;
  - a placement measurement happens once per show.
- **No new animation runs at idle.** Fades run only on open or show.

**Budgets against the 5.0 numbers** (`phase5_0_foundation.md` §4, same `perf.mjs` harness):

| Metric | Budget |
|---|---|
| FCP | within ±50 ms |
| Idle main thread | < 5 %, 0 long tasks |
| Scroll | ≥ 55 fps, 0 long tasks |
| Theme switch | < 100 ms |

## 10. Acceptance criteria

1. **Shared look across all three screens.** Every screen's panels, buttons, choice controls, pills, notices, error
   frames, skeletons, empties and tables use the 5.1 components in both themes. Screenshots at 3 widths × 2 themes
   are in the report.
2. **Rules defined once.** Each component style lives in one place: `components.css`, or `theme.css` for D1 lines.
   C1–C3 pass.
3. **Defects fixed:**
   - the native `confirm()` is replaced by the themed dialog (K1);
   - the vote-share note and the flag meanings are reachable by keyboard and touch (K2);
   - the focus shape no longer jumps (K3);
   - skeletons are visible (T3);
   - the dark segmented selection is clear (T3 plus a screenshot).
4. **Contrast:** T3 passes for every pair in §8.2, in both themes, on the worst-case composite.
5. **Invariants** hold (K7, §3.12):
   - vote share is distinct from probability and confidence;
   - the reference lane is grey;
   - no colour encodes correctness;
   - no live effects or count-ups.
6. **Gates:** JS tests green (42 existing + new); pytest 949 green; lint 0 FAIL, 0 WARN; inspector as in K6;
   performance within §9 budgets.
7. **Frozen paths:** `git diff --stat` is empty for `src`, `configs`, `models`, `data`, `results`, `tests`,
   `scripts`, `docs`, `app/vendor` and `app/fonts`.
8. **Browsers:** Chrome automated; WebKit harness for K1–K3 and K5; Safari.app manual checklist confirmed by the
   owner; Firefox stated as untested.

## 11. Implementation sequence with review gates

Each step ends with the step's tests, lint and screenshots. There is one commit at the end, after your approval, as
in 5.0.

| Step | Work | Gate (must pass before the next step) |
|---|---|---|
| **5.1.1** Tokens and surfaces | §3.1 tokens; `components.css` created and linked; `.panel` tier; fallbacks; C1, C3, T3 and T4 for surfaces | Tests and lint green; 3 screens × 2 themes screenshots; inspector shows no `glass` or `heavy-shadow` |
| **5.1.2** Controls | Buttons, focus-radius fix, segmented, switch, fields | T3 controls; K3; screenshots of Sessions start form, Model switch and Replay actions |
| **5.1.3** Status and feedback | Pills, notice, error frame, skeleton, empty; tables chrome and corners | T3; C2; screenshots of the §17 states via `&state=` fixtures, both themes |
| **5.1.4** Overlays | `tip.js` (vote-share note, Model flags), `dialog.js` (Delete) | K1, K2, K4; WebKit harness K1–K2 |
| **5.1.5** Verification | Full pytest, perf against 5.0, inspector 18 runs, K5–K7, Safari manual checklist, report `phase5_1_components.md` | All §10 criteria; **stop for approval before commit** |

**Rollback.** Each step is independent in CSS. Removing the `components.css` link reverts the visual layer, and the
three JS call sites revert to `confirm()` and `title`.

## 12. Risks and unresolved decisions

### 12.1 Decisions requested

| # | Decision | Recommendation | Alternative |
|---|---|---|---|
| **D-P1** | Panel surface | **Translucent panel tint, no blur** (§3.2): same look over the soft ambient field, no GPU cost, inspector-clean | Blurred panels: a visible difference only over the drifting fields, a per-panel GPU blur every scroll frame, and an inspector `glass` FAIL needing a new exception |
| **D-P2** | Radius scale | **Soft:** cards 16 px, controls capsule, inner 10 px (the "generous radii" of the Phase 5 direction; the vendor scale is bimodal and allows 16–24 with full controls) | Keep 8 / 6 (Stage 4.8) and change only surfaces and colours |
| **D-P3** | Primary button colour | **Electric blue** `--accent` (5.27:1 / 6.30:1 measured) | Keep the ink primary; blue stays for marks and focus only |
| **D-P4** | Delete confirmation | **Themed native `<dialog>`** (`dialog.js`) | Keep `window.confirm()`: zero code, but unthemed and it blocks polling |
| **D-P5** | Tooltips | **`tip.js` for the vote-share note and the Model flags only**; hashes keep `title`. The Reload button's `title` (verified or unverified reload) stays too: the button is already in the tab order, and a tip would add a second stop for the same control. Its meaning should move into visible text in the Sessions phase (5.2) | Tips on hashes too (one extra tab stop per table row), or keep `title` everywhere (keyboard and touch gap stays) |
| **D-P6** | Where component CSS lives | **New `styles/components.css`**, with D1 lines still only in `theme.css` | Grow `app.css` (no new file, but shell, components and screens stay mixed) |

### 12.2 Risks

| Risk | Mitigation |
|---|---|
| 5.1 visibly changes all three screens at once, because the components are shared | Intended: that is what a shared layer is. Step gates with before and after screenshots per family; layouts untouched until 5.2–5.4 |
| A blue primary reads as "the model's answer" next to the blue τ line | Primary buttons are actions, not data. Vote bars and prediction figures never use `--accent` (K7). Recheck on Replay screenshots at gate 5.1.2 |
| The radius change exposes square opaque fills at panel corners | Corner-cell radius rule (§3.10); `&state=` fixture screenshots cover form, detail and selected rows |
| Tooltip clipped or off-screen on the phone | No `overflow: hidden` on panels; viewport clamp; K2 at 390 px |
| The dialog changes the Delete flow from blocking to async (polling continues) | The existing `actionErr` path covers a session ending meanwhile; K1 checks that exactly one request is sent |
| `prefers-reduced-transparency` is not supported in every browser | Panels are near-opaque by design, so the fallback is a refinement, not a legibility dependency |
| The WebKit harness lives in the session scratchpad and is not in the repository | It is rebuilt from the 5.0 report's description when needed. Committing it would add Swift tooling to the repo, which is not proposed |

### 12.3 Not decided here (later phases)

- Screen layouts: 5.2 Sessions, 5.3 Replay (including the strip's visual pass), 5.4 Model.
- Any Live Investigation component (dropdowns, text inputs, tabs), each added together with its first use.
