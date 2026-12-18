# Phase 6 · S2 — Design system and application shell

**Status:** S2 implemented, waiting for approval. Not committed, pushed or tagged.
**Plan:** `reports/phase6_s1_redesign_plan.md` (S1), as amended by the S2 approval: G2 approved (not-served panel,
no hard-coded metrics), **G3 rejected** (Overview will not fetch session telemetry by itself), G8 approved, G9
approved, the server's vote-share wording kept exactly.

## 1. Baseline and protected paths

| Item | Before S2 | After S2 |
|---|---|---|
| Branch / HEAD | `main` / `2205674c0c2743e9ca7617d767d8354cd7f4da12` | unchanged (nothing committed or staged) |
| Working tree | only `reports/phase6_s1_redesign_plan.md` untracked | §2 |
| Protected paths `src configs models data results tests scripts docs app/vendor app/fonts` | clean | `git status` shows no change under any of them; vendor and font git blobs identical to the recorded baseline |

## 2. Files changed

| File | Change |
|---|---|
| `app/index.html` | New shell: icon sprite (13 symbols), skip link, sidebar (brand, grouped nav, Settings, collapse toggle), scrim, glass header (menu button, breadcrumb, server chip, theme menu slot). Title "CyberStage". |
| `app/styles/theme.css` | Rewritten tokens for both themes (same semantic names + `--ground-2`, `--border-strong`, `--cyan`, `--elev-*`), type/radius/spacing/motion scales, glass tiers (header; dense glass for menus and dialogs), elevation, static ambient light, spinner, Settings → Reduced motion rule, fallbacks. |
| `app/styles/components.css` | Button system (secondary default, primary, ghost, danger, icon, small, disabled, loading), segmented/radio, switch, focus radii, tooltip bubble, dialog, dropdown/listbox. |
| `app/styles/app.css` | Shell layout (sidebar, rail, drawer, header, content column), Settings page; removed the old bar/menu-sheet/theme-control rules; section headings and the Replay title on the new type scale; Model selector radii on the 8 px control radius; gap between Replay's two action buttons. |
| `app/js/main.js` | Router uses `routes.js`, mounts Settings, titles "… · CyberStage"; old menu-sheet and ambient wiring removed; focus moves to `<main>` on route changes but not on first load (so the first Tab reaches the skip link). |
| `app/js/theme.js` | Owns theme state for two controls: `initTheme`, `setTheme`, `onTheme`, `themeChoice`; `readChoice`/`writeChoice` now use `prefs.js` (same behaviour, same tests). |
| `app/js/theme-init.js` | Also sets `data-motion="reduce"` and `data-sidebar="collapsed"` before the first paint. |
| `app/js/config.js` | `MOTION_KEY`, `SIDEBAR_KEY`. |
| `app/js/ambient.js` | **Deleted** (G8: no drift; the ambient light is static CSS). |
| `app/js/prefs.js` (new) | Guarded preference storage; `motion`, `sidebar`. |
| `app/js/routes.js` (new) | Pure route parser and titles. |
| `app/js/shell.js` (new) | Drawer (inert page, Escape, scrim, focus return), sidebar collapse toggle, breadcrumb, header theme menu. |
| `app/js/components/icons.js` (new) | `icon(name)` → `<svg><use href="#i-name">` via `createElementNS`. |
| `app/js/components/choice.js` (new) | Radio group as a segmented control (arrow keys, Home/End). |
| `app/js/components/menu.js` (new) | Dropdown select (button + listbox): keyboard, typeahead, outside press, viewport placement. |
| `app/js/views/settings.js` (new) | Settings page: Theme, Collapse the sidebar, Motion; read-only Connection facts. |
| `app/test/theme.test.mjs` | Approval-note rule accepts the Phase 6 tag; keyframe minimum 4 → 2 (drift loops removed by G8); new `--cyan` contrast check. |
| `app/test/shell.test.mjs` (new) | 6 tests: routes, prefs, early-paint attributes, dropdown key model, icon sprite coverage, no string-to-markup APIs. |
| `reports/phase6_s2_screens/` (new) | 31 screenshots (25 Chrome, 6 WebKit). |
| `reports/phase6_s2_design_system.md` (new) | This report. |

No change to `api.js`, `model/*`, `store.js`, `reference.js`, the Sessions/Replay/Model view code, or any backend,
ML, dataset or research file.

## 3. Design decisions

1. **Tokens keep their names.** Screens not redesigned until S3–S6 inherit the new palette, radii and type without
   code changes; only values changed. Contrast is enforced by the existing T3 test on the worst composite backdrop in
   both themes; it caught `--faint` below 4.5:1 in both themes during S2, and the values were raised.
2. **Glass where something moves under it.** Header (content scrolls beneath), dropdown lists and dialogs (dense tint
   0.9–0.92). Data panels, tooltips and **the navigation drawer are solid**: in review the blurred tables behind a
   tall drawer read as noise, so legibility won over the S1 plan's glass drawer.
3. **Sidebar:** 248 px expanded; 68 px icon rail when collapsed (stored) on desktop and always on tablets; a drawer on
   phones. Tablets also get the drawer from the header so touch users can see labels. The rail's label tooltips
   appear on hover and keyboard focus; the accessible name is the visually hidden label.
4. **Navigation lists only screens that exist.** Overview (S3) and System Integrity (S7) are added when built; until
   then the default route stays Sessions and `#/overview` falls back to it (tested).
5. **Theme control:** a header dropdown (quick access) and the Settings radio group, both driving one state in
   `theme.js`. Storage key unchanged (`nsr.theme.v1`), so existing choices survive.
6. **Motion:** 80–260 ms, no overshoot, opacity/transform only; route entrance 180 ms / 4 px. The ambient drift
   loops are removed. Settings → Motion → Reduced applies the same rule as `prefers-reduced-motion`, before the first
   paint.
7. **Controls:** 8 px radius (G7), 32 px default and 28 px small height, ≥ 44 px on coarse pointers; status pills stay
   capsules. A loading state (spinner, `aria-busy`) is defined for S4/S5's Start and Predict.
8. **Brand:** an original hexagon mark with two ascending chevrons (stage progression), in the accent with one cyan
   stroke; no emoji. Icons are an original 13-glyph sprite, 20 × 20, 1.5 px stroke.

## 4. Tests and checks (actual results)

| Check | Result |
|---|---|
| JS unit tests `node --test "app/test/*.test.mjs"` | **56 passed, 0 failed** (50 earlier + 6 new) |
| Python `pytest -q tests` | **949 passed, 0 failed**, 40 warnings, 551 s (run with no concurrent repo writes or API traffic) |
| Live end-to-end journey (Phase 5.5 script; theme step moved to Settings) | **32/32**: session start → integrity → replay → debounced prediction equals the API → held-out model → causality (`ignored_future_alerts` > 0 at an earlier τ) → negated "probability" wording → reference 503 not exposed → prediction failure and Retry → timeline 200/200 → Model values → navigation → delete via dialog → theme persistence → no unexpected console errors or failed requests. Its session was deleted; 0 live sessions afterwards. |
| Shell checks, Chrome (fixture mode) | **24/24**: 4 screens × 2 themes at 1440 (nav state, breadcrumb, title, no overflow, no console errors); collapsed rail + keyboard tooltip; collapse toggle stores; dropdown ↓/↑/Enter/Escape/typeahead/Tab and focus return; dialog Cancel-first and focus return (both themes); tooltip on focus; 768 and 390 in both themes (rail/hidden sidebar, drawer opens with labels, page inert, Escape returns focus, a link navigates and closes it); Settings at 390 both themes; Motion/Sidebar/Theme settings apply and stay in step; stored prefs apply on load; skip link is the first Tab stop. |
| WebKit (WKWebView harness) | 10/10 functional checks (header blur, menu blur and placement, Escape, dialog focus, rail and stored collapse, 390 drawer + inert + Escape). The first-Tab check needs **Option+Tab** in WebKit (Safari's default "Press Tab to highlight each item" is off); with Option+Tab the order is skip link → brand → Sessions. Not a defect. |

Known console output during the live journey: only the two earlier P3 items (`favicon.ico` 404, `/reference` 503)
and the deliberately injected connection failure.

## 5. Screenshots (`reports/phase6_s2_screens/`)

Desktop 1440: `sessions_{dark,light}_1440`, `settings_{dark,light}_1440`, `replay_{dark,light}_1440`,
`model_{dark,light}_1440` · sidebar collapsed with tooltip: `sidebar_collapsed_tooltip_dark_1440` · dropdown:
`theme_menu_open_{dark,light}_1440` · dialog: `dialog_delete_{dark,light}_1440` · tooltip: `tooltip_focus_dark_1440` ·
skip link: `skip_link_dark_1440` · tablet: `sessions_{dark,light}_768`, `drawer_open_{dark,light}_768` · phone:
`sessions_{dark,light}_390`, `drawer_open_{dark,light}_390`, `settings_{dark,light}_390` (full page) · WebKit:
`wk_sessions_dark_1440`, `wk_theme_menu_dark_1440`, `wk_dialog_dark_1440`, `wk_settings_collapsed_light_1440`,
`wk_drawer_dark_390`, `wk_skip_link_dark_1440`.

## 6. Known limitations

- **No SOC reference image exists in this conversation or the repository**; the S2 approval refers to one "supplied
  earlier", but none was. The visual direction follows the brief's written specification. Send the image and S3 can
  be checked against it.
- Screens are not redesigned yet (by instruction): Sessions, Replay and Model inherit the tokens but keep their Phase 5
  layouts (e.g. the Replay strip, the scenario table) until S4–S6.
- Overview and System Integrity are not in the navigation yet (S3, S7). Per the G3 decision, Overview in S3 will not
  fetch `/activity`; telemetry will be an explicit, labelled action or an unavailable state.
- Toast and hash-chip components were planned for S2 but are deferred to the stage that first uses them (S4/S6), so
  no unused code ships.
- The drawer slides in on phones; on tablets the rail expands in place without a slide. Dropdowns fade in and close
  instantly.
- Safari.app remains untested (WebKit harness only); real screen readers and real touch devices untested.
