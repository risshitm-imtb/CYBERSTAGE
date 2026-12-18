# Phase 10.1: UI refinement audit

Date: 2026-12-17. Scope: every primary page of the running application (static server `127.0.0.1:5173`, API `127.0.0.1:8000`), not the Phase 10 screenshots. Companion: `phase10_1_ui_refinement_implementation.md` (what was changed and verified). Screens: `phase10_1_ui_refinement_screens/before/`.

## 1. Method

- **Pages (17):**
  - Attack Simulation: Environment (ready, step 4, detection), Attack story, Exercises.
  - Investigations: Library, Evidence Explorer (simulation and recorded), Workspace.
  - Incident Dossiers: Executive preview.
  - Intelligence: Prediction, How the model works, Performance.
  - System: Overview, Data integrity, Settings.
  - Presentation Mode.
- **Viewports:**
  - desktop 1440×900, full page;
  - tablet 768×1024;
  - phone 390×844.
- **Themes:** dark (all viewports) and light (desktop).
- **Data:**
  - Pages that need no session were captured against the **live API**, with read-only `GET` requests only.
  - Prediction and recorded evidence need a session, so they use the **fixture** responses, and no session was created.
  - The light theme was captured in fixture mode, because the `?theme=` override only applies there (`js/theme-init.js`).
- **Session list:**
  - before: `sessions: []`;
  - after: `sessions: []`.
  - The tombstone of an earlier session that someone else created and that expired (`…wXKFNXY4…`) was left alone.
- **Tool:** headless Chrome 159 over CDP.
  - No page errors, no console errors or warnings.
  - The only network calls went to the app's own origin and to `GET /api/v1/*`.

**About full-page captures.** The globe is a fixed, viewport-sized canvas, so a full-page capture shows it stopping at 900 px. In the real browser it stays behind the viewport while the page scrolls. This is a capture artefact, not a defect.

**The Phase 10.1 acceptance checklist.** It was never written down. It is assembled here from the open items of the Phase 10 report plus §11 of the Phase 10.1 brief:

- the desktop layout gap under the simulation controls (Phase 10 limitation 5);
- the 320 px and 768 px checks and a contrast pass (Phase 10 §5);
- live screenshots that predate the recorded-date label fix (Phase 10 §6.5);
- before/after captures of every primary page on desktop, tablet and phone, in dark and light;
- interaction states;
- reduced motion;
- globe balance;
- cross-page coherence.

## 2. Overall judgement

The product already reads as one system:

- a dark graphite ground;
- one cyan accent;
- solid data panels;
- a glass rail;
- plain-language first, with technical detail behind *Technical details*.

The weaknesses are refinement problems, not structural ones. The simulation scene is the centrepiece, but it reads as a diagram: small labels, uniform arcs, an attacker lost in an empty box, and no moment when a detection lands. Several layout bugs break otherwise good pages. Uppercase micro-labels and mixed heading sizes make some pages feel assembled from different phases.

## 3. Findings, by priority

P1 = a visible defect or a usability problem. P2 = a refinement with clear value. P3 = polish. Every item names its evidence.

### P1: defects

| # | Page | Finding | Evidence |
|---|---|---|---|
| 1 | System overview | The *What next?* primary button clips its label at both ends (": Simulation exercise · WordPress s"): a centred, single-line button with `overflow: hidden` | `desktop/13_overview` |
| 2 | Simulation | The *Detections* column starts 48 px below *Event feed*: the global `section + section { margin-top: 48px }` applies inside the two-column grid | `desktop/02_simulation_stage4` |
| 3 | Workspace, Library | The same global rule adds 48 px on top of the grid gap, so the gaps between panels are 70 px; *Bookmarks* sits alone with an empty half row | `desktop/08_workspace`, `desktop/06_library` |
| 4 | Simulation (desktop) | About 220 px of empty space under the speed row, because the journey card is taller than the scene and controls (Phase 10 limitation 5) | `desktop/02_simulation_stage4` |
| 5 | Simulation timeline | Step labels are truncated to "Host …", "Port and …", "We…", "Reve…", so the lane is unreadable without hovering | `desktop/02`, `desktop/04_story` |
| 6 | Evidence Explorer | The filter row is misaligned: the *Search* label sits 6 px higher than the other labels, and the search field (38 px) is taller than the dropdowns (34 px) | `desktop/07_evidence` |
| 7 | Simulation (phone) | The scene starts about 1,560 px down (two screens of header, picker and HUD), so the centrepiece is below the first two screens | `mobile/02_simulation_stage4` |

### P2: refinements

| # | Area | Finding | Evidence |
|---|---|---|---|
| 8 | Scene | Host names and roles render at about 9–10 px (12 px in a 1,000-unit viewBox shown at about 890 px), and the rotated "Network perimeter" label is about 9 px. This is the smallest text in the product, in the most important view | `desktop/02`, `desktop/16_present` |
| 9 | Scene | The attacker is a 9 px glyph centred in a 360 px empty dashed box; it is the actor of the story but the least visible node | `desktop/02` |
| 10 | Scene | Every arc has the same weight; suspicious and critical arcs differ only by hue. Nothing marks the moment a rule match arrives, and the badge simply appears | `desktop/03_simulation_detection` |
| 11 | Scene | The perimeter is a dotted hairline; the boundary between outside and inside does not read as a boundary | `desktop/02` |
| 12 | Controls | Eight loose ghost buttons and a separate speed row read as a list of links rather than one transport bar | `desktop/02`, `tablet/02` |
| 13 | Event feed | 30 rows, each a bordered card: a wall of boxes. Row separators would carry the same structure with less noise | `desktop/02` |
| 14 | Typography | Uppercase, tracked 11 px micro-labels (*NEXT-ACTION MACRO-F1…*, *BALANCED ACCURACY*, *AS MORE OF THE CURRENT STEP IS OBSERVED*, *MODEL / DATASET / VALIDATION*, *RESEARCH REPLAY · RECORDED DATA*) are the hardest text to read and clash with the sentence-case product voice | `desktop/12_performance`, `desktop/11_model`, `desktop/06_library` |
| 15 | Typography | Section headings use six different sizes (15, 17, 18, 20, 24, 28 and 30 px) for the same level. Examples: "Choose an attack scenario" is 28 px under a 38 px page title; "What the prediction means" is 30 px; "How CyberStage works" is 18 px | `desktop/06`, `desktop/11` |
| 16 | Typography | Some text is under 12 px: timeline axis 11 px, step label 11.5 px, scene role 11.5 px, timeline hover 11.5 px, dossier chip 11.5 px | CSS audit |
| 17 | Long titles | "Simulation exercise · WordPress scan first" leaves a one-word orphan line ("first") | `desktop/08_workspace` |
| 18 | Dossier (print) | No running header or footer and no page numbers; a printed simulation dossier only says "simulated" on its cover and in its last-page footer | `phase10_product_transformation_screens/dossier_*.pdf` |
| 19 | Dossier | Sections are plain bold headings; there is no visual hierarchy between section number and title, and tables have no header weight. The 18 sections run together | `desktop/09_dossier_exec` |
| 20 | Globe | Scroll drift follows `scrollY` directly, so the globe jumps with the wheel instead of easing; the sphere has rim light but no surface light, so it reads as flat | code review, `desktop/10_prediction` |
| 21 | Overview | The integrity chip and the *Refresh* row sit in the corner of the title block, flush against the cards below | `desktop/13_overview` |
| 22 | Motion | *Technical details* opens and closes with a jump; a dossier preview appears without the route's enter motion; buttons have hover colour but no pressed feedback | live check |

### P3: polish

| # | Area | Finding |
|---|---|---|
| 23 | Library | "Files verified on disk" is repeated on all eight scenario cards; it is one fact about the data set |
| 24 | Prediction | *All eight scenarios* is a full-width ghost bar under a single card |
| 25 | Model | The same three-step idea is explained three times (4-step flow, Observe/Analyse/Predict, Count/Remember/Vote) |
| 26 | Light theme | Coherent and readable; it shares the scene's small labels (item 8) |
| 27 | Presentation | Strong composition; it inherits items 8–11 because it uses the same scene |

## 4. What was judged fine and left alone

- **Navigation:** the rail, area tabs and crumb line. They are consistent on every page.
- **Signal colours:** one meaning each, validated earlier.
- **Data colours:** the performance charts (LOSO grid, comparison bars, per-action bars) are clear and sourced.
- **Simple and Technical view:** the split is consistent.
- **Presentation Mode layout and Settings:** both read well.
- **The Phase 10 boundary language:** simulated, recorded, reference, model. It is correct everywhere it was checked.

## 5. Plan of changes (in priority order)

1. **Fix P1 items 1–7:**
   - layout rules for items 1–4 and 6;
   - numbered timeline steps whose names show when they fit (a container query);
   - a compact phone header.
2. **Simulation scene (items 8–13):**
   - larger labels;
   - a distinct attacker;
   - a perimeter band;
   - arc glow for rule matches;
   - a one-shot ripple when a host's rule-match count rises. It is tied to the monitor's count and is off under reduced motion.
   - one transport bar;
   - a feed list with dividers;
   - the timeline in the scene column, beside a sticky journey card.
3. **Typography (items 14–17):**
   - sentence-case labels at 12.5 px;
   - one section-heading size;
   - a 12 px text floor;
   - balanced title wrapping.
4. **Dossier (items 18–19):**
   - print page numbers;
   - a running header and footer, with "Simulated exercise · not a real incident" on every page of a simulation dossier;
   - a stronger cover, section rules and table headers.
5. **Globe (item 20):**
   - eased scroll drift;
   - a soft key light and a faint far-side hemisphere for depth;
   - the same frame budget.
6. **Motion (item 22):**
   - animated disclosures;
   - pressed feedback;
   - a dossier preview fade.
   - All of it is off under reduced motion.
7. **P3 items:** only where the fix is a single rule. Item 25 is content and is not changed, because the explanations are tested text from Phase 10.
