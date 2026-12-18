# Phase 6 · S1 — CyberStage redesign: inspection, audit and design plan

**Status:** S1 plan, waiting for approval. **No application code was changed in S1.**
**Scope of this document:** what exists today, what data the API can honestly support, what must not regress,
the proposed information architecture, the design system, every screen, and the stage plan S2–S8.
Decisions that need your approval are collected in §14.

---

## 0. Baseline

| Item | Value |
|---|---|
| Branch | `main` |
| HEAD | `2205674c0c2743e9ca7617d767d8354cd7f4da12` (Phase 5.5 QA close) |
| Working tree | clean at the start of S1 |
| Regression baselines | Python 949 passed (Phase 5.5); JS 50 passed (`node --test "app/test/*.test.mjs"`) |
| Servers | UI `127.0.0.1:5173` (static), API `127.0.0.1:8000` (Starlette); CORS allows only `http://127.0.0.1:5173` |

**Protected (unchanged in every stage):** `src/ configs/ models/ data/ results/ tests/ scripts/ docs/`,
`app/vendor/` (MIT, hash-recorded), `app/fonts/` (OFL, hash-recorded), `app/js/api.js` contracts, the API.
**Redesign surface:** `app/index.html`, `app/styles/*`, `app/js/**` (except the API contract), `app/test/*`.

---

## 1. Current screen inventory

| Route | Screen | Purpose today | Data | Size |
|---|---|---|---|---|
| `#/sessions` (default) | Sessions | Live sessions, verified scenarios + start form, ended/lost sessions + reload | `/status`, `/scenarios`, `/sessions`, `/sessions/{sid}` | `views/sessions.js` 310 lines |
| `#/replay` | Replay picker | Choose a ready session | `/sessions` | in `views/replay.js` |
| `#/replay/{sid}` | Replay | Kill-chain strip (activity lanes, stage runs, τ handle), prediction at τ, vote shares, reliability band, evidence, warnings, timeline job, reference lane (off) | `/sessions/{sid}`, `/activity`, `/predictions`, `/timelines`, `/jobs`, `/reference` | `views/replay.js` 341, `components/strip.js` 205 |
| `#/model` | Model | What it predicts, reliability tables (Final + 8 folds), provenance + 9 model hashes | `/model` | `views/model.js` 148, `model/modelscreen.js` 116 |

Shell: a 48 px glass top bar (brand "Next-stage replay", 3 text links, System/Light/Dark radio group, server status),
centred 1152 px column, phone menu sheet with focus trap, `/status` poll every 30 s with restart detection, banner
region. Ambient layer: three radial fields drifting on 41–67 s loops.

Screens observed (committed screenshots, dark 1440): `reports/phase5_2_screens/sessions_dark_1440.jpg`,
`reports/phase5_3_screens/after_replay_dark_1440.jpg`, `reports/phase5_4_screens/s5_loaded_after_dark_1440.jpg`.

## 2. Component inventory

| Component | File | Notes for the redesign |
|---|---|---|
| DOM builder `h()` / `replace()` / `keepFocus()` | `components/dom.js` | Text-node only (no `innerHTML`). Kept as the only way to build DOM. |
| Confirm dialog | `components/dialog.js` | Native `<dialog>` + `showModal()`, Cancel first-focus, focus return. Kept; restyled. |
| Tooltip | `components/tip.js` | Button trigger, hover/focus/tap, Escape, viewport clamping (WCAG 1.4.13). Kept; restyled. |
| Error / loading / empty | `components/state.js` | Error keeps the frame + code + request id + one action. Kept; restyled. |
| Replay strip | `components/strip.js` | SVG lanes, τ slider (`role="slider"`, keys, 44 px coarse target), SR tables, clipped-bin list. Logic kept; layout restyled (§9.3). |
| Vote shares | `components/voteshares.js` | `Charts.barList`, "not a probability" tip. Kept. |
| Evidence / reliability card | `components/evidence.js`, `reliability-card.js` | Kept; restyled. |
| Segmented control, switch, pill, dot, btn, panel, kv, tables | vendor `app.css` + `components.css` | Restyled through tokens. |
| Theme control | `theme.js`, `theme-init.js` | Kept (key `nsr.theme.v1`); moves to Settings + header menu. |
| Charts | `vendor/charts.js` (`line`, `bars`, `barList`, `ring`, `bullet`, …) | Only `barList` and `fmt` used today. Vendor file untouched; new charts use its public functions or project SVG in `app/js`. |
| Icons | none (3 inline theme glyphs + brand mark) | A small project icon set is needed (§7.9). |
| Dropdown / listbox, toast, sidebar, KPI tile | none | New (§8). |

Duplicated code worth removing during the work: two identical `copy()` helpers (Sessions, Model) → one hash chip.

## 3. API data-availability matrix

Legend: **Yes** = served today · **Derived** = computed in the page from served fields · **No** = not served.

| Brief asks for | Source | Status | Plan |
|---|---|---|---|
| Server connectivity, readiness | `GET /status` → `ready`, `instance_id`, `started_utc` | Yes | Header status chip, Overview KPI |
| Active session count | `/status.sessions` (by state) | Yes | Header + KPI, with per-state breakdown |
| Verified scenarios | `/scenarios` → files `present`; `/status.raw_data_manifest.ok` | Derived | "8 of 8 scenarios: all files present · manifest verified at server start" |
| "Available telemetry alerts" | `/scenarios` → raw **line** counts | Derived, **lines not alerts** | Labelled "raw log lines (Wazuh + AMiner)". Alert counts after de-duplication exist only per session (`data.alerts`). |
| Model identity / artifacts | `/status.models` (9 loaded, load seconds), `/model` (id, commit, files SHA-256) | Yes | KPI, Model Intelligence, Integrity |
| Data verification status | `/status.raw_data_manifest`, session `integrity.*` | Yes | KPI, Integrity page, Replay header |
| Alert activity over time | `GET /sessions/{sid}/activity` | Yes, **per ready session only** | Overview chart needs a ready session (§14 G3). No global telemetry endpoint exists. |
| Detector distribution | `/sessions` → `data.alerts_by_source` | Yes, per session | Overview + Replay header |
| Attack stages (taxonomy) | `/model.classes.next_stage` (5 classes) | Yes | Stage ladder = the model's output classes |
| Observed actions / current stage | — | **No** (only via reference overlay, which is off) | Not shown as observed. Ladder is labelled "model output"; current stage shows "Reference overlay off (server setting)". |
| Predicted next action / stage, τ, model | `POST /predictions` | Yes, **on request** | Replay; Overview shows the last prediction made in this tab (§14 G4) |
| Vote share | prediction `distribution`, `confidence.note` | Yes | Served definition kept verbatim (§14 G5) |
| Ground truth | `GET /reference/{scenario}` | Off (503 `overlay_disabled`) | Separate lane only when on; unchanged semantics |
| LOSO validation | `/model.reliability.tables` (final + 8 folds), `method`, `source` | Yes | Model Intelligence |
| Accuracy per vote-share band + 95 % CI | `/model.reliability.tables.*.targets` | Yes | Tables + new CI dot-plot |
| **Macro-F1** | `models/rf_recency_v1/MODEL_CARD.md` (25/50/75 % table) | **No (not served)** | Designed "not served" state (§14 G2) |
| **Balanced accuracy** | `results/phase3/*`, Phase 3 reports | **No (not served)** | Same |
| Stage-level results | band tables for `next_stage` | Yes (per band, not per stage class) | Shown as served; no per-class metrics |
| Integrity hashes | `/scenarios` files, `/model` 9 model files + reliability + source predictions | Yes | Integrity page + Model + Sessions |
| Session lifecycle | `/sessions` CRUD, tombstones, recipes in `localStorage` | Yes | Unchanged behaviour |

Side effects to respect: `GET /sessions/{sid}` and `GET /activity` refresh a session's 1 h idle TTL
(`docs/api.md` §Sessions/Activity). `GET /sessions` does not name a session. Predictions and timelines cost server
work and must only run on user action or on opening Replay (as today).

## 4. Functionality that must not regress (acceptance checklist)

Shell: hash routing incl. invalid sid → Sessions; `/status` poll 30 s, paused while hidden; restart detection and
"Restarted" banner until lost sessions are reloaded/forgotten; wrong-origin banner; not-ready banner; fixture mode
(`?fixtures=1&state=&theme=`); focus moved to `<main>` on route; theme System/Light/Dark with arrow keys, persisted,
cross-tab sync, no flash (blocking `theme-init.js`); phone menu focus trap + Escape.

Sessions: start (model held_out/final, on_error raise/skip, both warnings), live list poll 15 s / 1 s while active,
states queued/loading/verifying/ready/failed with honest text, Open replay, Integrity detail (ingestion report, files,
verified before/during/after), Retry / Start again, Delete with confirm + focus restoration, ended & lost list, Reload /
Reload (unverified) / Forget, Copy Wazuh SHA-256 with announcement, keepFocus across re-renders.

Replay: loading frame, waiting (queued…), gone (404/410/failed) with the one helpful action, strip drag/keys
(←/→, Shift×10, Home/End), debounced latest-only prediction queue, worker-wait note, prediction error under τ,
abstention (`no_evidence`), in-sample pill, vote shares + "not a probability", reliability band, consistency line,
evidence/warnings/inputs, Run timeline + progress + Stop waiting + failure with cut-time index (`error.index` or
`details.index`), reference checkpoints switch (only when overlay on), bin note "the bin at τ may hold alerts after τ",
clipped-bin list, ResizeObserver redraw, phone τ readout under the strip, reference isolation (import-graph test).

Model: header, scope, classes, Final + 8 fold selector with keyboard focus kept, band tables cell-for-cell, flags with
tips, caption from `method`, provenance (2 rows) + Model files (9) disclosure state kept, Copy on all 11 hashes, skeleton
at loaded heights, retry on next status.

Global rules: no `innerHTML`; no number tweening; no wording calling vote share a probability/confidence; red/green only
for system/session state, never prediction correctness; UTC timestamps; WCAG AA contrast (T3 test) both themes.

## 5. Design weaknesses observed

1. **Document layout, not an application.** A centred 1152 px column wastes ~290 px per side at 1440 and more at
   1920; there is no persistent navigation or product identity ("Next-stage replay", bar-chart mark).
2. **No landing view.** The app opens on a management table; nothing answers "is the system healthy, what can I do".
3. **Flat hierarchy.** Every section is H2 + full-width panel + table; KPIs are absent; the Replay title row carries
   seven different facts in three text runs.
4. **Tables with dead space.** Sessions' scenario table: four columns of tiny numbers spread across 1150 px; long
   empty cells; Copy buttons repeated eight times.
5. **Replay strip reads as a chart, not an instrument.** Lane titles sit above each lane (vertical cost), the τ
   handle is a 10 px square on the axis, nothing shows the causal boundary (alerts after τ are ignored but not shown
   as such).
6. **Model screen is text-heavy.** Two long paragraphs, a caption block, and tables; no visual of accuracy + interval;
   the fold comparison needs nine clicks.
7. **Capsule everything.** Pills, buttons, tracks, segmented controls all `999px`: soft and consumer-like rather than
   precise.
8. **Motion is inconsistent:** a spring overshoot (`1.1`) on route entrance and theme pill; ambient fields drift
   continuously.
9. **Status vocabulary is scattered:** server state in the bar, manifest in the Sessions subtitle, instance id in the
   Sessions side, model status in the Model subtitle; no single integrity view.

## 6. Information architecture

| Nav item | Route | Question it answers | Replaces |
|---|---|---|---|
| Overview | `#/overview` (new default for `#/` and empty hash) | Is the system healthy, what data and model are loaded, what happened last? | — |
| Sessions | `#/sessions` | Which scenario do I start, and what is running? | Sessions |
| Attack Replay | `#/replay`, `#/replay/{sid}` | At τ, what does the model expect next, and how far can I trust it? | Replay |
| Model Intelligence | `#/model` | What is the model, how was it evaluated, what are its artifacts? | Model |
| System Integrity | `#/integrity` (new) | What was verified, when, against which hashes? | (scattered) |
| Settings | `#/settings` (new) | Theme, sidebar, motion; read-only connection info | theme control in bar |

Existing hashes keep working (bookmarks, tests, `Open replay` links). Unknown routes fall back to Overview.
Sidebar groups: **Monitor** (Overview) · **Investigate** (Sessions, Attack Replay) · **Model & data** (Model
Intelligence, System Integrity) · bottom: Settings, collapse toggle.

## 7. Design system specification

### 7.1 Colour — dark (primary)

| Token | Value | Use |
|---|---|---|
| `--ground` | `#090D13` | app background |
| `--ground-2` | `#0E141D` | sidebar, header base under glass |
| `--surface` | `#141D29` | panels (E1) |
| `--raised` | `#1A2634` | nested blocks, table header, hover rows |
| `--active` | `#213042` | pressed/selected fills, tracks |
| `--border` | `rgb(180 200 225 / 0.12)` | hairlines |
| `--border-strong` | `rgb(180 200 225 / 0.20)` | control outlines, focus-adjacent |
| `--text` | `#EDF3FA` | primary text |
| `--muted` | `#A0ADBD` | secondary text |
| `--faint` | `#738195` → tuned in S2 to pass 4.5:1 on `--surface` (likely `#8190A4`) | metadata |
| `--accent` | `#4D8DFF` (electric blue) | primary actions, selection, τ, focus |
| `--accent-hover` / `--accent-ink` | `#6EA2FF` / `#06101F` | |
| `--cyan` | `#2BC4E3` | technical emphasis only: hash chips, ids, telemetry series 1 |
| `--positive` | `#34C38F` (muted emerald) | server/session OK |
| `--warning` | `#F2B34C` | in-sample, small sample, not ready |
| `--critical` | `#F0566B` | failed, unreachable, destructive |
| detector series | Wazuh `--cyan`, Suricata `#8B9CFF` (indigo), AMiner `#C9D3E0` (neutral) | activity charts only |

### 7.2 Colour — light (designed, not inverted)

`--ground #F3F5F9`, `--ground-2 #EBEFF5`, `--surface #FFFFFF`, `--raised #F7F9FC`, `--active #E8EDF4`,
`--border rgb(15 23 42 / 0.09)`, `--border-strong rgb(15 23 42 / 0.16)`, `--text #0B1220`, `--muted #475467`,
`--faint #5E6B7E`, `--accent #0A5CFF`, `--cyan #0B7FA3`, `--positive #1E7F4F`, `--warning #92400E`,
`--critical #C4242A`. Shadows replace glow: panels get `0 1px 2px rgb(15 23 42 / 0.04)`.

Rules (kept from Phase 5, enforced by tests): every colour is a token; the T3 contrast test is extended to the new
tokens in both themes; green/red never encode prediction correctness; the accent marks interaction, selection and τ
only; cyan never marks an action.

### 7.3 Typography (Geist + Geist Mono, already vendored; no new font dependency)

| Role | Size / line | Weight | Notes |
|---|---|---|---|
| Page title | 22 / 28 | 600 | `-0.01em` |
| Section heading | 15 / 22 | 600 | |
| Panel title | 13 / 20 | 600 | |
| Overline label (KPI labels, table headers, sidebar groups) | 11 / 16 | 500 | `0.06em`, uppercase |
| Body | 14 / 20 | 400 | |
| Table text | 13 / 20 | 400 | |
| Metadata | 12 / 16 | 400 | `--muted` |
| KPI value | 26 / 32 | 600 | tabular |
| Hero prediction value | 28 / 34 | 600 | Replay next action / stage |
| Mono (ids, hashes, τ, timestamps in tables) | 12.5 / 18 | 450 | Geist Mono |

Weights 400/500/600 only (the current single 700 goes). `font-variant-numeric: tabular-nums` on every number,
time and hash cell. Minimum rendered size 11 px (overlines only); body text never below 12 px.

### 7.4 Spacing, radii, sizes

4 px base: `4 8 12 16 20 24 32 40 48`. Panel padding 20 (≥ 641 px) / 16 (phone). Grid gap 16 / 12.
Radii: panel 12, control 8, inner/chip 6, status pill capsule (§14 G7). Control heights: 28 (compact), 32 (default),
40 (large/primary hero), and ≥ 44 on `(pointer: coarse)`. Sidebar 248 px expanded / 68 px rail. Header 56 px.
Content max width 1680 px, fluid below.

### 7.5 Elevation

| Level | Element | Surface | Border | Shadow | Blur |
|---|---|---|---|---|---|
| E0 | ground | `--ground` + static ambient | — | — | — |
| E1 | panels, tables, charts | solid `--surface` | `--border` | none (dark) / hairline shadow (light) | **never** |
| E2 | hover/raised interactive cards | `--raised` | `--border-strong` | `0 1px 2px` | never |
| E3 | sidebar, header (sticky chrome) | glass tint 0.72 | `--border` + top highlight | none | 16 px, only header (content scrolls under it); sidebar is solid `--ground-2` because nothing scrolls beneath it |
| E4 | dropdowns, popovers, mobile drawer | glass dense tint 0.88 | `--border-strong` | `0 12px 32px` | 20 px |
| E5 | dialog | glass dense tint 0.92 on scrim `rgb(0 0 0 / 0.55)` | `--border-strong` | `0 24px 64px` | 20 px on panel, none on scrim |
| E6 | toast | glass dense tint 0.92 | `--border-strong` | `0 12px 32px` | 20 px |
| — | tooltip | **solid** `--raised` (legibility) | `--border-strong` | `0 8px 24px` | none |

Fallbacks kept: `prefers-reduced-transparency` and no `backdrop-filter` → opaque `--surface`; `forced-colors` →
system colours, no blur, no shadow. z-index scale: header 20, sidebar 30, drawer 40, dropdown 50, toast 60, dialog =
top layer.

### 7.6 Glass recipe

`background: var(--glass-tint)` + `backdrop-filter: blur(var(--glass-blur)) saturate(140%)` on a `::before`
(so fixed descendants keep their containing block, as today) + `box-shadow: inset 0 1px 0 var(--glass-highlight)`
+ hairline border. Blur is never animated; only opacity/transform of the glass element animates.

### 7.7 Motion tokens

| Token | Value | Use |
|---|---|---|
| `--t-micro` | 140 ms | hover, press, colour changes |
| `--t-std` | 200 ms | toggles, segmented pill, disclosure |
| `--t-panel` | 260 ms | sidebar width, drawer |
| `--t-modal` | 220 ms in / 160 ms out | dialog, dropdown |
| `--t-nav` | 180 ms | route content fade + 4 px rise |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | entrances |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | exits |
| `--ease-std` | `cubic-bezier(0.2, 0, 0.2, 1)` | movement |

No overshoot. Only `opacity` and `transform` animate (T5 test kept), except the sidebar's `width` which is a
one-shot 260 ms transition on a small DOM.

### 7.8 Focus

One ring everywhere: `outline: 2px solid var(--accent); outline-offset: 2px`, radius follows the control. Inside
dense tables the ring is inset (`outline-offset: -2px`) so it is not clipped. Never removed; `:focus-visible` only.

### 7.9 Icons

A project icon module `js/components/icons.js`: ~18 glyphs (overview, sessions, replay, model, integrity, settings,
collapse, menu, copy, check, play/predict, timeline, chevron, external, warning, error, info, server), 20×20 grid,
1.5 px stroke, `currentColor`, built with `createElementNS` from path data (no `innerHTML`). Original drawings, no
icon library dependency. New brand mark: an abstract stage glyph (three ascending chevrons inside a rounded
hexagon), not an emoji.

## 8. Component specification

| Component | Anatomy | States | A11y |
|---|---|---|---|
| **Button** | icon? + label; variants primary (accent fill), secondary (surface + border), ghost (transparent), destructive (critical ink; filled only inside the confirm dialog), icon-only (square, `aria-label` + tooltip) | rest, hover (bg step), active (bg step + `translateY(0.5px)`, 80 ms), focus ring, disabled (`aria-disabled`, 45 % ink, no hover), loading (spinner replaces icon, label kept, `aria-busy`, clicks ignored) | ≥ 44 px on coarse pointers |
| **Segmented control** | track `--active`, selected pill `--surface` + border, sliding indicator (`transform`) | as today (`aria-pressed` / radio) | arrow keys where radio |
| **Switch** | 32×18 track, knob | on/off/disabled | native checkbox `role="switch"` |
| **Dropdown / listbox** (new `components/menu.js`) | trigger button (value + chevron) → popover listbox (E4), optional group labels, check on selected | open/close (`--t-modal`), active option, selected, disabled option | ARIA listbox pattern: Enter/Space/↓ opens, ↑/↓/Home/End/typeahead, Enter selects, Escape closes and returns focus, Tab closes; positioned with viewport clamping/flip (tip.js approach); uses native `popover` for top layer |
| **Tooltip** | existing `tip.js`, solid E-tooltip | as today | as today (WCAG 1.4.13) |
| **Dialog** | existing `dialog.js`; title, text, optional body slot (for the Start form), actions | enter `opacity+scale(0.98)`, exit fade | native modal, Cancel first focus, Escape, focus return |
| **Toast** (new `components/toast.js`) | icon, one-line message, optional action; bottom-right stack (max 3), bottom-centre on phone | success/info auto-dismiss 5 s (paused on hover/focus), warning/error persist until closed | one `role="status"` live region (errors `role="alert"`); used only for real events: session started / reloading / deleted, copied |
| **Panel** | header (title, meta right, optional actions) · body · optional footer; padding 20 | default, `flush` (tables) | heading levels follow page outline |
| **KPI tile** | overline label, value, context line, status dot (only where state exists) | loading (static bar), unavailable ("—" + reason) | value is text, never animated |
| **Data table** | sticky header on long tables, 40 px rows (36 compact), right-aligned numbers, mono technical cells, row hover `--raised`, row actions right | empty row, loading rows, error frame above | phone: stacked rows (existing `table.stack`) |
| **Status pill / dot** | capsule pill, 6 px dot | positive/warning/critical/neutral/info | text always present (never colour alone) |
| **Hash chip** (new, replaces two `copy()` helpers) | mono 12 hex + "…", copy icon button, full value in `title` + tooltip | copied ✓ for 1.5 s + toast | button label "Copy SHA-256 of <file>" (kept) |
| **Disclosure** | native `<details>`, chevron rotates (`--t-std`) | open/closed persisted where it is today | native |
| **Skeleton** | static bars at loaded heights (no shimmer, kept rule D3) | — | `aria-hidden`, `aria-busy` on region |
| **Empty state** | 32 px line icon, one-sentence reason, one action | — | |
| **Error frame** | existing `state.js` content, critical left rule + icon | — | `role="alert"` (kept) |
| **Sidebar item** | icon 20 + label; active: accent 2 px inset bar + `--active` fill + text `--text` | hover, active, focus | `aria-current="page"`; collapsed: label visually hidden, tooltip on hover/focus |

## 9. Screen-by-screen design

ASCII layouts are at 1440 px, dark theme, sidebar expanded.

### 9.1 Shell

```
┌──────────┬───────────────────────────────────────────────────────────────────────┐
│ ⬡ Cyber- │ Overview                       ● Ready · 2 live   ◐ Theme ▾   ⋯       │ 56px glass header
│   Stage  ├───────────────────────────────────────────────────────────────────────┤
│ Attack   │                                                                       │
│ Intel.   │   page content (fluid, max 1680)                                      │
│ MONITOR  │                                                                       │
│ ▣ Overv. │                                                                       │
│ INVESTIG.│                                                                       │
│ ▤ Sess.  │                                                                       │
│ ▶ Replay │                                                                       │
│ MODEL&DATA                                                                       │
│ ◈ Model  │                                                                       │
│ ⛨ Integr.│                                                                       │
│          │                                                                       │
│ ⚙ Settings                                                                       │
│ « Collapse│                                                                      │
└──────────┴───────────────────────────────────────────────────────────────────────┘
```

Header: page title (+ breadcrumb on Replay: "Attack Replay / fox"), server chip (dot + "Ready · n live", or
"Not ready", "Unreachable", "Restarted", "Fixture data"), theme quick menu (dropdown: System/Light/Dark), banners
below the header as today. Sidebar ≥ 1101 px expanded by default (user can collapse; persisted), 641–1100 rail,
≤ 640 off-canvas drawer opened from a header menu button (focus trap + Escape + scrim, as the current sheet).

### 9.2 Overview (new, default)

```
┌ Server ──────┬ Live sessions ┬ Scenarios ───┬ Raw log lines ┬ Model ────────┬ Data integrity ┐
│ ● Ready      │ 2             │ 8 / 8        │ 1,234,567     │ rf_recency_v1 │ ● Manifest OK  │
│ up since …   │ ready 2·queued│ all files    │ Wazuh+AMiner  │ 9 loaded ·    │ 25 files ·     │
│ inst Fx7Tq2Lm│ 0·failed 0    │ present      │               │ 1bb9de0       │ 5ee000…        │
└──────────────┴───────────────┴──────────────┴───────────────┴───────────────┴────────────────┘
┌ Telemetry activity ─────────────── session: fox ▾ ──┐┌ Alerts by detector ──────────┐
│ stacked bars per bin (Wazuh/Suricata/AMiner),       ││ Wazuh      ████████  3       │
│ UTC axis, legend, tooltips; bin size from width     ││ Suricata   ███       1       │
│                                                      ││ AMiner     █████     2       │
│                                                      ││ 6 alerts after de-dup        │
└──────────────────────────────────────────────────────┘└──────────────────────────────┘
┌ Last prediction (this tab) ─────────┐┌ Stage outlook — model output, not observed stages ┐
│ NEXT ACTION   service_scans         ││ INITIAL_ACCESS ─ CREDENTIAL_ACCESS ─ EXECUTION ─   │
│ NEXT STAGE    INITIAL_ACCESS        ││ PRIV_ESC ─ END      ▲ predicted next (vote 0.824)  │
│ vote share 0.596 · not a probability││ stage runs ribbon from the last timeline, if run   │
│ fold:fox · τ 2022-01-21 00:02:01 UTC││ Reference overlay off (server setting)             │
│ [Open in Attack Replay]             ││                                                    │
└─────────────────────────────────────┘└────────────────────────────────────────────────────┘
┌ Scenario catalogue ───────────────────────────────────┐┌ System integrity ─────────────┐
│ fox  5 / 2 lines  3/3 files  [Start ›] … 8 rows       ││ manifest, models, reliability │
└────────────────────────────────────────────────────────┘│ artifact · [View integrity ›] │
                                                          └───────────────────────────────┘
```

Grid: 12 columns; KPI row 6×2 (≥ 1440), 3×2 (1101–1439), 2×3 (641–1100), 2×3 compact (phone). Telemetry 8 + detector
4; prediction 5 + stage outlook 7; catalogue 8 + integrity 4; each pair stacks below 1101 px.

Data and states:
- KPIs: `/status`, `/scenarios`, `/model` (one request each; status reuses the shell's poll).
- Telemetry: `/sessions` (poll 15 s, as Sessions) → default the most recent **ready** session, switchable via
  dropdown; `/activity` once per selected session and width (refreshes that session's TTL, stated in a hint).
  No ready session → empty state "Telemetry appears for a ready session" + "Start a session" button.
- Detector distribution: the selected session's `data.alerts_by_source`, no extra request.
- Last prediction: in-memory record written by Replay when a prediction arrives (session id, scenario, τ, model key,
  in-sample flag, next action/stage, top vote shares). Never persisted, never auto-requested. Empty state:
  "No prediction yet in this tab. Open Attack Replay to predict at a cut time." Session ended → shown with
  "session ended" pill.
- Stage outlook: ladder = `/model.classes.next_stage` in served order; the predicted next stage is marked; the
  ribbon appears only if a timeline was run in this tab for that session. No "current stage" or "observed stage"
  marker unless the reference overlay is on (then shown in its own grey lane, labelled reference-only).
- Catalogue "Start" opens Sessions with the start dialog for that scenario (`#/sessions/start/<scenario>`); no
  session is created from Overview directly.

### 9.3 Attack Replay (signature screen)

```
┌ fox  [held-out fold:fox]  Fx7Tq2Lm.sess…⧉   6 alerts · W3 S1 A2 · 00:00:01 → 00:02:00 UTC   ⛨ 3/3 verified  session ▾ ┐
├ Investigation timeline ────────────────────────────────── 1 min bins · Reference overlay off ─────────────────────────┤
│            ┌────────────── τ 2022-01-21 00:02:01 UTC ──┐                                                             │
│ Predicted  │ IA ████ CA ███████ │░░░░░░ after τ: not used ░░░░░│                                                      │
│ Wazuh      │ ▂▃▅▂ ▁▇▂▃          │░░░░░░░░░░░░░░░░░░░░░░░░░░░░░│                                                      │
│ Suricata   │ ▁  ▂ ▁             │░░░░░░░░░░░░░░░░░░░░░░░░░░░░░│                                                      │
│ AMiner     │ ▃▁   ▂             │░░░░░░░░░░░░░░░░░░░░░░░░░░░░░│                                                      │
│            └ 00:00   00:30   01:00   ◉ handle   01:30   02:00 ┘                                                       │
│ [▶ Predict at τ]  [⟲ Run timeline]  [Stop waiting]   status line · clipped bins ▸ · checkpoints switch (overlay on only)│
└───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Prediction at 2022-01-21 00:02:01 UTC ───────────── [In-sample model] ┐┌ Evidence ─────────────────────┐
│ ┌ NEXT ACTION ───────────┐ ┌ NEXT STAGE ─────────────┐                ││ alerts before τ          6    │
│ │ service_scans          │ │ INITIAL_ACCESS          │                ││ last 10/60/300/900 s  1/2/6/6 │
│ │ vote share 0.596  ⓘ   │ │ vote share 0.824  ⓘ    │                ││ …                             │
│ └────────────────────────┘ └─────────────────────────┘                ││ Warnings (3)  [code] message  │
│ vote-share distributions (both targets)                               ││ Inputs  model · commit · …    │
│ Held-out reliability band (sentence + n/correct/acc/CI)               ││                               │
│ consistency line · model · request id                                 │└───────────────────────────────┘
└────────────────────────────────────────────────────────────────────────┘
```

- **Investigation header:** sticky contextual toolbar (E3 glass) under the page header; holds scenario, model pill,
  session id chip, telemetry summary from `data.alerts_by_source`, integrity badge from `integrity` (files verified,
  manifest), session switcher (dropdown of ready sessions; navigates to `#/replay/{sid}`).
- **Timeline:** `strip.js` keeps its data logic, SR tables, clipped-bin handling and slider semantics. Visual
  changes: lane labels move into a 112 px left gutter (one line each, scale info in the label's tooltip and SR text);
  the region after τ is shaded with the label "after τ: not used" — a real property of the request (alerts at or
  after τ are ignored), which makes causality visible; the handle becomes a 14 px accent disc with a 2 px ring on the
  axis and a τ flag above the plot that moves with it; ≥ 44 px coarse target kept; detector lanes use the detector
  series colours at 70 % so the accent stays exclusive to τ and the current run.
- **Predict at τ:** primary button with loading state while a request is in flight (the existing latest-only queue
  already coalesces repeats; the button never fires a second parallel request). Worker-wait note and error under
  τ unchanged.
- **Result:** two hero cards (next action, next stage) with the top vote share and the served vote-share note as a
  tooltip; distributions; reliability card; consistency; model and request id in a footer meta row. Abstention keeps
  the layout with "No prediction: no usable alerts before τ (no_evidence)".
- **Ground truth:** unchanged — its own grey lane only when the overlay is on, never mixed with input or output.

### 9.4 Sessions

```
┌ Live 2 (ready 2 · queued 0 · failed 0) ┬ Ended 1 ┬ Scenarios 8/8 ready to start ┬ Instance Fx7Tq2Lm · manifest 5ee0… ┐
└────────────────────────────────────────┴─────────┴──────────────────────────────┴────────────────────────────────────┘
Live sessions ───────────────────────────────────────────────────────── Expire after 1 h without use
│ SCENARIO / SESSION        MODEL                 STATE                CREATED · EXPIRES (UTC)     ACTIONS          │
│ fox  Fx7Tq2Lm.sess…⧉      held-out fold:fox     ● ready              13:00:00 · 14:00:05         [Open replay] ⋯  │
Verified scenarios ─────────────────────────────────── Raw files are re-hashed against the trusted manifest
┌ fox ──────────────┐┌ harrison ─────────┐┌ russellmitchell ─┐┌ santos ──────────┐
│ Wazuh 5 · AMiner 2││ …                 ││ …                ││ …                │
│ ● 3/3 files       ││                   ││                  ││                  │
│ f26ad317c6fb…  ⧉  ││                   ││                  ││                  │
│        [Start ›]  ││                   ││                  ││                  │
└───────────────────┘└───────────────────┘└──────────────────┘└──────────────────┘   (4 cols / 2 tablet / 1 phone)
Ended and lost sessions (1) ▸   (disclosure; table inside, Reload / Forget as today)
```

- Summary strip from `/status` + list; no new data.
- Live sessions: enhanced table; secondary actions (Integrity, Retry/Start again, Delete) in a row `⋯` menu on
  ≤ 1100 px, inline at desktop; Integrity detail row restyled as a nested panel with the files table.
- Scenarios: compact cards; **Start opens a dialog** (§14 G9) with the two segmented choices, both warnings, the
  error frame and "Start session" (loading state). Focus returns to the card's Start on close.
- All behaviour in §4 preserved, including keepFocus targets (data-keys stay).

### 9.5 Model Intelligence

```
rf_recency_v1  ● verified   commit 1bb9de0 ⧉   9 models (final + 8 LOSO folds)
┌ What it predicts ────────────────────────────┐┌ Evaluation method ────────────────────────────┐
│ precondition (served)  · vote-share note     ││ Leave-one-scenario-out: 8 folds; 186          │
│ Next action (8) chips · Next stage (5) chips ││ checkpoints (25/50/75 %); bootstrap CI method  │
└──────────────────────────────────────────────┘└────────────────────────────────────────────────┘
Reliability by vote-share band          table: [Final] │ LOSO folds [fox][harrison]…[wilson]   (phone: dropdown)
┌ Next action: accuracy with 95 % CI ─────────┐┌ Next stage: accuracy with 95 % CI ───────────┐
│ low  ├──●──┤ 0.667 (34/51)                  ││ low  ├────●──┤ 0.864  [Small sample]          │
│ mid  ├──●───┤ 0.672                          ││ …                                            │
│ high    ├─●─┤ 0.853                          ││                                              │
│ table (cell-for-cell, as today) ▸            ││ table ▸                                      │
└──────────────────────────────────────────────┘└──────────────────────────────────────────────┘
┌ Across the 8 fold tables: high-band accuracy (dot per fold, CI whisker) ── both targets ───────┐
└────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Macro-F1 · balanced accuracy ── Not served by the API ──────────────────────────────────────────┐
│ These metrics are reported in models/rf_recency_v1/MODEL_CARD.md and reports/phase3c_*.md; the │
│ dashboard shows only what GET /model serves.                                                    │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
Artifact integrity & provenance: 2 provenance hashes + Model files (9) disclosure (kept), hash chips, build env,
artifact note verbatim, model card path.
```

- CI dot-plot: pure SVG from `targets.*.{accuracy, ci95, n, correct}`; missing interval → no whisker + "—"; empty
  band → "no checkpoints" (no zeros), matching existing tests' rules. Tables remain the primary accessible record.
- Fold comparison: 8 fold tables' `high` band (and selectable band) per target; each fold's excluded scenario named.
- Evaluation-method panel text is composed from served `method`/`source` fields (`rows_used`, `checkpoint_fractions`,
  `replicates`, `seed`, interval method) — no hand-written numbers.
- "Random Forest + Recency": shown as the served `model_id` plus the served vote-share note (500 trees); no other
  architecture facts are invented.

### 9.6 System Integrity (new)

Panels: **Server** (instance, started, ready, worker busy, job and session counts, model load seconds) ·
**Raw-data manifest** (OK, SHA-256 chip full, 25 files, "verified at server start"; "re-hashed before every read") ·
**Scenario files** (8 × 3 files: name, bytes, lines, present, SHA-256 chip) · **Model artifacts** (9 model files,
reliability artifact, source predictions; `verified_against_fold_models`, `verified_against_labels` flags as served) ·
**Reference overlay** (server setting; status shown only as Replay learns it — no extra 503 request).
Sources: `/status`, `/scenarios`, `/model`. Everything labelled with *when* it was verified, as served.

### 9.7 Settings (new, dedicated page; small)

| Group | Setting | Control | Storage |
|---|---|---|---|
| Appearance | Theme: System / Light / Dark | segmented (existing radio logic) | `nsr.theme.v1` (unchanged) |
| Layout | Collapse sidebar on desktop | switch | `nsr.sidebar.v1` (new) |
| Motion | Motion: System / Reduced | segmented; Reduced applies the same rules as `prefers-reduced-motion` via `<html data-motion="reduce">`, set before first paint by `theme-init.js` | `nsr.motion.v1` (new) |
| Connection (read-only) | API base, allowed origin, this page's origin, fixture mode, reference overlay = server setting | key–value | — |

Each setting: label, one-line effect, current state, immediate effect, keyboard operable. No other settings.

## 10. Motion design

Route change: outgoing content is replaced instantly; incoming content fades in with a 4 px rise (`--t-nav`), focus
lands on `<main>` immediately (no delay for screen readers). Sidebar collapse: width 260 ms, labels fade 140 ms.
Drawer: slide 260 ms + scrim fade. Dropdown/dialog/toast: opacity + 4 px translate / scale 0.98 (`--t-modal`), exit
faster. Hover 140 ms colour only; press 80 ms. Charts: bars fade in once on first data (200 ms), never on poll
refresh; no pulsing "live" indicators (status dot is static). Numbers never tween. Ambient: static fields, no drift
(§14 G8). `prefers-reduced-motion` or Settings → Reduced: all transitions ≤ 1 ms except opacity fades of overlays
(kept at 120 ms for orientation), no translate/scale.

## 11. Responsive design

| Band | Sidebar | Grid | Notes |
|---|---|---|---|
| ≥ 1440 | expanded 248 | 12 col, KPI 6-up | full density |
| 1101–1439 | expanded (collapsible) | 12 col, KPI 3-up | Replay evidence panel stays beside the result |
| 641–1100 | 68 px rail + tooltips | 8 col; paired panels stack | `⋯` row menus; Replay evidence under result |
| ≤ 640 | drawer | 1 col | KPI 2-up; tables → stacked rows (existing); Replay τ readout under the strip (existing); action bar sticky at the bottom of the timeline panel; all important controls ≥ 44 px |

Verified widths in S8: 390, 768, 1024, 1280, 1440, 1920.

## 12. Accessibility

Kept: semantic headings per page, landmarks (`nav`, `header`, `main`), `aria-current`, live regions, native dialog,
slider semantics, SR tables for charts, keepFocus, error `role="alert"`, 44 px coarse targets, contrast test T3,
reduced transparency/motion and forced-colors fallbacks.
Added: skip link "Skip to content"; sidebar `nav` with `aria-label="Primary"`; collapsed items keep accessible names;
drawer focus trap; listbox pattern for dropdowns; every new chart has an SR table or text equivalent; toasts use one
polite region; the Settings motion choice is honoured everywhere the media query is.

## 13. Technical approach and file plan

No framework, no build, no new dependency. `api.js` contracts unchanged; `model/*` view-models unchanged except
additions. Reference isolation preserved (Overview's prediction module may not import `reference.js`; the
import-graph test is extended to the new files).

| Stage | Files (expected) |
|---|---|
| S2 shell + system | `index.html` (sidebar, header, skip link), `styles/theme.css` (tokens both themes, glass, motion), `styles/components.css` (buttons, controls, menu, toast, chips, KPI), `styles/app.css` → shell + shared layout, `js/main.js` (routes), new `js/shell.js` (sidebar/header/drawer), new `js/components/{icons,menu,toast,hashchip}.js`, `js/theme-init.js` + `js/theme.js` (motion, sidebar prefs), `js/config.js` (keys), remove `js/ambient.js` |
| S3 Overview | new `js/views/overview.js`, new `js/model/overview.js` (pure, tested), new `js/lastprediction.js` (in-memory) |
| S4 Sessions | `js/views/sessions.js` (cards, start dialog, `⋯` menu), `components/dialog.js` (body slot) |
| S5 Replay | `js/views/replay.js`, `components/strip.js` (layout only), `components/voteshares.js`, `evidence.js`, `reliability-card.js` |
| S6 Model | `js/views/model.js`, `js/model/modelscreen.js` (CI/fold series), new small SVG chart helper in `js/components/` |
| S7 Settings + Integrity + polish | new `js/views/{settings,integrity}.js` |
| S8 QA | report `reports/phase6_*.md`, screenshots `reports/phase6_screens/` |

Tests (node, `app/test/`): new — routes, prefs (sidebar/motion round-trip and early apply), Overview view-model from
fixtures (sums, lines-vs-alerts labelling, no session → empty), last-prediction store (memory only, no reference
fields), menu keyboard model (pure state machine), CI dot-plot geometry (missing interval/empty band), "no
`innerHTML` in `app/js`" static check. Updated — T3 contrast for new tokens; D1 approval-note regex to accept the
Phase 6 note; components.css rule test (glass stays in theme.css). Existing assertions on copy (no "probability",
"confidence", held-out wording) stay as they are. Fixture mode covers every new screen (status, scenarios, sessions,
model and prediction fixtures already exist; Overview's "last prediction" gets a fixture-mode seed from the recorded
prediction).

## 14. Decisions needing your approval

| # | Decision | Recommendation |
|---|---|---|
| G1 | Overview becomes the default route; all existing hashes keep working | Yes |
| G2 | Macro-F1 / balanced accuracy are not served by the API | (a) **Designed "not served" state** naming where they are reported. Alternatives: (b) a frontend snapshot JSON generated from `results/` with a hash check test — new data path, needs separate approval; (c) a new endpoint — out of scope (no backend changes) |
| G3 | Overview telemetry reads `/activity` for the most recent ready session (refreshes its idle TTL once per view) | Yes, with the switcher and a one-line hint; alternative: load only on click |
| G4 | Overview prediction = last prediction made in this tab, memory only; Overview never POSTs | Yes |
| G5 | The brief's "tree-vote share … voting proportion" wording | Keep the **served definition** (mean of the 500 trees' class probabilities; not a probability). "Voting proportion" is not exactly what is computed. |
| G6 | Glass extends to dropdowns, drawer, dialog, toast (dense tint); tooltips and data panels stay solid | Yes |
| G7 | Controls move from capsule to 8 px radius; status pills stay capsule | Yes |
| G8 | Ambient drift animation removed; static low-contrast fields; delete `ambient.js` | Yes |
| G9 | Scenario start form moves from an inline table row to a dialog | Yes |
| G10 | New System Integrity page; Sessions keeps its Wazuh hash copy, Model keeps all 9 hashes | Yes |
| G11 | Settings = theme, sidebar, motion + read-only connection info; nothing else | Yes |
| G12 | Product name CyberStage in brand and titles; storage keys keep the `nsr.` prefix (renaming would reset theme and lose saved recipes) | Yes |
| G13 | The brief mentions a "supplied SOC dashboard reference"; none is in the repo or this conversation | Supply it before S2 if you want it used; otherwise the quality gate uses the brief's §17 questions |

## 15. Stage plan and gates

| Stage | Deliverable | Gate (each stage stops for approval) |
|---|---|---|
| S2 | Tokens, typography, glass, motion, icons, buttons, segmented, switch, dropdown, dialog, tooltip, toast, hash chip, sidebar, header, drawer, routes | JS tests (≥ 50 + new) pass; pytest 949; screenshots shell both themes × 390/768/1440, sidebar expanded/collapsed, dropdown + dialog open; keyboard walk of shell |
| S3 | Overview | Every KPI and chart traced to its API field in the stage report; fixture + live check; empty/no-session/error states |
| S4 | Sessions | Full lifecycle live: start (both options), poll, integrity, delete (+focus), reload, forget; scenario Copy |
| S5 | Attack Replay | τ drag/keys, predict, abstention, error, timeline + stop + failure index, causality check (`ignored_future_alerts`), reference isolation test |
| S6 | Model Intelligence | 9 tables cell-for-cell, CI plot values = served values, 11 hashes + copy, selector keyboard |
| S7 | Settings, Integrity, cross-app polish | prefs persist + apply before paint; integrity values = served |
| S8 | QA | Full regression; responsive 390–1920; keyboard; axe-style checks via harness; console clean (known P3-1/P3-2 aside); Chrome + WebKit screenshots; §17 quality questions answered with evidence |

Per-stage reporting (as requested): exact files changed, design decisions, actual test output, screenshots, known
limitations. No commits, pushes or tags unless you approve them.

## 16. Risks and limitations

- **Visual quality is judged, not measured.** The gate is screenshots against §17's questions; no reference image
  is available (G13).
- **Safari.app remains untested** (automation still refused, as recorded in Phase 5.4/5.5); WebKit via the harness
  is the browser evidence, Chrome the primary.
- **`strip.js` has no direct unit tests**; its redesign is covered by model-layer tests, screenshots and the live
  E2E script. S5 adds geometry tests for the τ shading.
- **More requests on landing:** Overview calls `/scenarios`, `/model`, `/sessions` (+ one `/activity`) instead of
  Sessions' set. Within current server limits; no polling faster than today.
- **`backdrop-filter` cost** is limited to the header, open overlays and the drawer; nothing animates blur.
- Real screen readers and real touch devices remain untested (unchanged limitation).
