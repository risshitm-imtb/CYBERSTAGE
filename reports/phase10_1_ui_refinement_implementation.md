# Phase 10.1: UI refinement and acceptance, implementation report

Date: 2026-12-17. Inputs:
- the audit, `phase10_1_ui_refinement_audit.md` (27 findings, prioritised);
- the Phase 10 report.

Screens: `phase10_1_ui_refinement_screens/`, with `before/` and `after/` laid out the same way, plus `after/states/` and `pdf/`.

This was a refinement, not a redesign. No route, feature, API call, storage key, model, label, dataset or research value changed. Every Phase 10.1 change is in `app/styles/app.css`, `app/styles/theme.css`, `app/js/sim/scene.js`, `app/js/views/simulation.js`, `app/js/globe.js`, `app/js/views/dossiers.js` and two test files.

## 1. What changed, by audit item

### Defects fixed (P1)
| Audit | Change |
|---|---|
| 1 | Overview *What next?*: the primary button wraps and shows the investigation's full name, left-aligned |
| 2, 3 | The global `section + section { margin-top: 48px }` no longer applies inside the simulation, Library, Evidence, Workspace, Model and Dossier grids, which set their own gaps (Library and Workspace 32 px). *Detections* now lines up with *Event feed*. A workspace panel left alone on its row takes the full row |
| 4 | The timeline moved into the scene column, under the scene and the transport bar. The journey card is sticky beside it (static below 1,180 px). The empty band under the controls is gone |
| 5 | Timeline steps are numbered 1–8, as in the story and Presentation Mode. The name appears only where it fits (a CSS container query on each step). The full name, stage and state are in the step's title |
| 6 | Evidence filters: one control height (36 px), labels on one baseline |
| 7 | Phone simulation: a compact header (15 px lead, picker and *Present* on one row, a 3-column HUD with the clock spanning two). The scene now starts about 620 px down, not 1,560 |

### Attack Simulation (P2 items 8–13)
- **Legibility:**
  - scene text was resized for its 0.75× display scale: host names 16 units (about 12 px), roles 15, zone titles 18, ranges 14;
  - nodes grew: servers 20, workstations 13, the attacker 24.
- **Attacker:**
  - a solid ring with a dashed outer actor ring, labelled *Attacker · simulated*;
  - the outer ring brightens only while the attacker's own events are on screen (the scene's existing `active` state).
- **Perimeter:**
  - a soft vertical light band behind the dashed boundary, with a horizontal *Network perimeter* label above it;
  - it is still drawn as a boundary, not a device (Phase 10 decision D2).
- **Depth:** each node has a soft face light (an SVG radial gradient); the scene has a key light and a faint violet fill light.
- **Rule matches:**
  - suspicious and critical arcs carry a wide, faint underlay in their signal colour;
  - critical timeline pins have a halo;
  - **a host ripples once when its rule-match count rises.** The ripple is tied to the count the rule monitor actually raised: never on the first draw, never on a re-render without a new match. It is hidden under reduced motion.
- **Transport:**
  - the playback buttons and speed control form one lifted bar;
  - the live control (Start, Resume or Pause) carries accent light;
  - the current timeline step glows;
  - the timeline cursor has a head.
- **Event feed:** one panel with row dividers and severity edges, replacing 30 bordered cards.
- **Integrity of the scene:**
  - every mark still comes from simulation state (events played, rule matches pinned, the attacker active);
  - nothing was added that implies real network activity;
  - the "fictitious lab, schematic layout" note is unchanged.

### Typography and layout (items 14–17)
- Uppercase, tracked micro-labels removed everywhere (13 rules in `app.css` and `components.css`); the label token went from 11 px to 12.5 px.
- One section-heading size (20 px) and one card-title size (17 px).
- The Phase 7 chapter titles that Library and Model embed as `h2` now use the section size, not 30 px.
- A 12 px floor for every text style the audit found under it.
- Page titles, dossier titles and slide titles use balanced wrapping, so no one-word last lines.

### Dossier (items 18–19), on screen and in print
- **Cover:** an accent rule, the kind and style label in accent, a 34 px title, and identification as a tinted block. In print the cover fills its page.
- **Sections:**
  - a rule and accent-coloured section number on each;
  - tables have a stronger header, roomier rows, and zebra rows in print;
  - words stay whole (`overflow-wrap: break-word`, not `anywhere`), so a time never splits across lines.
- **Timeline figure.** A simulation dossier's *Timeline* section opens with a bar of numbered steps across simulated time.
  - It is drawn only from that section's own Start/End rows.
  - It is hidden from assistive technology, because the table carries the same facts.
  - When any row does not parse as a clean Start ≤ End pair, nothing is drawn. This is tested.
- **Print furniture,** using Chrome's CSS page-margin boxes and named pages:
  - a running header (*CyberStage · Incident dossier*, or *… · Simulation exercise dossier*);
  - *Page N of M*;
  - on every page of a simulation dossier, including the cover, the footer *Simulated exercise · not a real incident*;
  - the cover carries no header or number.

### Globe (item 20)
- Scroll drift eases towards the scroll position (a time constant of about 0.25 s at 30 fps), so it no longer steps with the wheel.
- Depth:
  - the far hemisphere shows faintly through the sphere (every second mesh point, one fill);
  - a soft key light on the upper left of the surface, an in-limb glow and a wide outer haze are drawn **once** into the cached sprite, so per-frame work barely changes.
- The rotation (one turn in 240 s), the 30 fps cap, the area recede, reduced-motion still frame, *Background: Off* and the forced-colours and reduced-transparency fallbacks are unchanged.

### Motion and micro-interactions (item 22)
- *Technical details* and the dossier editor open and close with an animated height (Chrome's `::details-content`). The disclosure icon turns slightly.
- Buttons, rail items and tabs settle 1 px when pressed.
- Evidence rows, feed rows and workspace items fade their hover colour.
- A dossier preview eases in, like a route.
- All of it is off under reduced motion, both the system setting and *Settings → Motion: Reduced*. Nothing loops.

### Left as it was, on purpose
- **Audit item 25** (the model explained three times): that is tested Phase 10 content, not styling.
- **Audit item 23** ("Files verified on disk" on every card): it is a per-scenario fact from the API.
- **The timeline legend wording:** it is pinned by `sim.test.mjs`. Its spacing was tightened instead.

## 2. Effects policy
Every new gradient, shadow and glow is in `theme.css`, carries the note `Phase 10.1 approved (P101)`, and has a forced-colours fallback. `app/test/theme.test.mjs` now accepts that note alongside D1, G6, J1, K1, L1 and P10. `app.css` still holds no gradient, shadow or looping animation. Data panels stay solid. Glass is still limited to the rail, menus and sheets.

## 3. Verification

### 3.1 Automated tests
- **JS:** `cd app && node --test test/*.test.mjs` gives **117 pass, 0 fail**. That is the 116 from Phase 10 plus one new test: the dossier timeline spans come only from the table rows and refuse unclean rows. The theme test still enforces the effects policy and the WCAG contrast of every token pair. No colour token changed in this phase.
- **Python:** see §3.7.

### 3.2 Route sweep (headless Chrome 159, fixture mode)
20 routes at four widths, **80 checks, 0 failures**:
- 1440 px;
- 768 px (tablet, the width Phase 10 did not check);
- 390 px;
- 320 px (the other width Phase 10 did not check).

Each check confirmed:
- exactly one `main h1`;
- no horizontal overflow;
- no page or console error;
- no off-origin request;
- the old-link redirects.

At 320 px a targeted check found the simulation's *Present* button reaching 332 px. It is fixed: the exercise picker takes its own row below 380 px, and *Present* now ends at 111 px.

### 3.3 Before and after captures (`phase10_1_ui_refinement_screens/`)
| Set | Before | After |
|---|---|---|
| Desktop 1440 × 900, dark, full page | 17 | 17 |
| Desktop 1440 × 900, light | 16 | 16 |
| Tablet 768 × 1024, dark | 16 | 16 |
| Phone 390 × 844, dark | 16 | 16 |
| States (`after/states/`) | — | 13 |

The states set covers:
- hover: a rail flyout and a feed row;
- keyboard focus on *Start*;
- the detection moment, with the ripple in flight;
- loading;
- two error states (unknown investigation, unreadable session), each with a way out;
- a selected evidence record;
- reduced motion while playing;
- Technical view;
- light Presentation Mode;
- the light Attack story on tablet;
- the simulation at 320 px.

Pages needing no session were captured against the **live API**, with read-only `GET` requests only. Prediction and recorded evidence use fixture data, and so does the light theme, because `?theme=` only applies with fixtures. Across all 143 page captures:
- 0 page errors;
- 0 console errors or warnings;
- 0 off-origin requests;
- 0 `POST` or `DELETE` requests.

The **loading** state did not show a skeleton: on localhost the API answers before the first capture point (40 ms), so the shot shows the route's enter motion instead. The skeleton styles are unchanged from Phase 10.

### 3.4 Reduced motion, contrast, globe balance, coherence
- **Reduced motion** (the system setting, and *Settings → Motion: Reduced*):
  - the globe draws one still frame;
  - no ripple;
  - disclosures open instantly;
  - no pressed shift;
  - playback still works (screen `states/reduced_motion_sim`).
- **Contrast:**
  - text colours and tokens are unchanged, and the token contrast test (T3) passes;
  - the audit's under-12 px texts were raised;
  - the 11 px uppercase labels became 12.5 px sentence case.
- **Globe balance:** checked on every after page, in dark and light, at all three widths.
  - It stays to the right of the reading column on desktop and tablet, and sits as a horizon on phones.
  - It recedes behind the simulation and dossiers, as in Phase 10.
- **Coherence:** the same rail, crumb and tab header on every page. Section and card headings now share one scale, so moving between pages no longer changes heading sizes.

### 3.5 Globe frame cost (headless Chrome, `canvas.globe.perf`)
| | Phase 10 | Phase 10.1 |
|---|---|---|
| Simulation playing | 1.18 ms average | **1.35 ms** average (2.17 ms max) |
| Overview (globe at full presence) | 1.38 ms | **2.12 ms** (2.54 ms max) |

The increase is the far-hemisphere dots. At the 30 fps cap the budget is 33 ms, so the globe uses about 4–6% of it. A lower-powered machine scales from there. If it ever matters, the far hemisphere is the first thing to drop: one loop in `js/globe.js`.

### 3.6 Dossier PDFs (`phase10_1_ui_refinement_screens/pdf/`, Chrome `Page.printToPDF`, A4)
- Executive (simulation): **7 pages**. Technical (simulation): **12 pages**. Technical (recorded, **fixture data**): **6 pages**. The page counts match Phase 10, so no content moved between pages unexpectedly.
- PDFKit text extraction confirmed:
  - pages 2 onward start with the running header;
  - every simulation page, including the cover, carries *Simulated exercise · not a real incident*.
- Rendered pages 1 and 3 of each PDF sit beside them (`*_p1.png`, `*_p3.png`). They show the cover, the step figure, section numbering, table headers, whole-word times and *Page 3 of 7*.

### 3.7 Python suite
`/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests` was started after 180 s of API silence (idle since 13:54:06 UTC; run 13:57:10 to 14:06:21 UTC).

Result: **949 passed, 0 failed** (40 warnings) in one run. There was no audit-log growth and no repository change during the run. No Python file changed in this phase.

### 3.8 Browsers
- **Chrome 159 (headless):** everything above.
- **Safari:** not tested. Automation needs *Allow Remote Automation*, a browser setting I may not change.
- **Firefox:** not tested; it is not installed.

Two refinements rely on Chrome features:
- the animated disclosure height (`::details-content`);
- the print furniture (page-margin boxes and named pages).

Browsers without them open disclosures instantly and print without running headers or footers. Every page still states its data kind in the body, and a simulation dossier's cover banner still says it is simulated.

## 4. Phase 10.1 acceptance checklist
| Item | Result |
|---|---|
| Phase 10 limitation 5: empty space under the simulation controls | **Fixed** (audit 4) |
| Phase 10 §5: 320 px and 768 px checks | **Done**: 80-check sweep plus one targeted fix at 320 px |
| Phase 10 §5: contrast pass | **Done** through the token contrast test (no token changed) and the text-size floor. No manual per-pixel audit of composite backgrounds |
| Phase 10 §6.5: live screenshots predate the date-label fix | **Superseded**: the after set was captured from the live server after the fix. Recorded evidence is still fixture data, because a live session would need one to be created |
| §11 before/after of every primary page, desktop, tablet, phone | **Done** (§3.3) |
| §11 dark and light | **Done**: all pages in dark; all 16 in light on desktop; light Story on tablet; light Presentation |
| §11 hover, focus, active, loading, error | Hover, focus and error **captured**. The pressed (active) state is a 1 px CSS shift that a still image cannot show. Loading **could not be caught** on localhost (§3.3) |
| §11 reduced motion | **Done** (§3.4) |
| §11 typography and contrast | **Done** (§1, §3.4) |
| §11 globe balance on every page | **Done** (§3.4) |
| §11 coherence when navigating | **Done** (§3.4); the route sweep also ran every redirect |

## 5. Scientific boundaries
- No change under `src configs models data results tests scripts docs`, `app/vendor`, `app/fonts`, `app/test/fixtures` or `app/js/model/timeline.js`.
- Every research value on the Performance page is identical before and after (compare `desktop/12_performance` in both folders).
- The simulation draws only what its state contains. The new ripple fires on a rule-match count the monitor raised, and the new dossier figure is computed from the dossier's own table.
- No new wording calls vote share a probability or claims prevention. No data kinds were mixed.

## 6. Known limitations
1. The Phase 10 limitations still stand: no individual recorded alerts, browser-only storage, the 200-row evidence list, minute filters on multi-day sessions, and untested Safari and Firefox.
2. Two refinements are Chrome-only enhancements (§3.8).
3. Globe frame cost rose by about 0.2–0.7 ms (§3.5).
4. Audit items 23 and 25 were left as they were (§1).
5. The full-width recovery buttons in the error states and under the Prediction card (audit 24) are Phase 7 components and were not restyled.

## 7. Repository and session safety
- **Git:**
  - `HEAD` is still `2205674`. Nothing was committed, staged, stashed, tagged, pushed, reset or cleaned.
  - Protected paths: **0 changes**.
  - `git status --porcelain`: 91 entries, which is the 88 from before this phase plus the two Phase 10.1 reports and the screens folder.
- **Sessions:**
  - The session list was `[]` before and `[]` after.
  - This phase created no session, deleted none, and sent no `POST` or `DELETE` to the API.
  - Two tombstones predate the phase: my Phase 10 test session, and one that someone else created and that expired. Neither was touched.
- **Servers:** the backend (pid 37217) and the static server (pid 37219) ran throughout. Neither was stopped or restarted.
- No package was installed, no browser setting was changed, and `data/raw` was not touched.

## 8. GO / NO-GO
**GO** for review and demonstration in Chrome.

- All 27 audit findings were dealt with:
  - all 7 P1 defects are fixed;
  - every P2 refinement is applied, except item 25, which is content;
  - the P3 items are applied where the fix was one rule, or left with a stated reason.
- Tests: JS 117/117; Python 949/949.
- Route sweep: 80/80 at four widths.
- Captures: 143, with 0 errors and no writes to the API.
- Protected paths and sessions are unchanged.

Conditions:
- Demonstrate in Chrome, because Safari and Firefox are untested.
- Treat the recorded example PDF as fixture data.
- Nothing is committed: you review and commit Phases 6–10.1 yourself.
