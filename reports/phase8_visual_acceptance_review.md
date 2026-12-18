# Phase 8 visual acceptance review

Date: 2026-12-14. State reviewed: the current Phase 8 working tree (HEAD `2205674` plus uncommitted Phase 6–8 work).

**This review changes no application code.** Its outputs are:
- screenshots and contact sheets in `reports/phase8_visual_acceptance/`;
- this report.

Nothing is staged or committed. No process was stopped, and no session was touched. All captures used fixture mode (`?fixtures=1`), so the live API received no requests from this review.

**Verdict.** The application is correct, honest, legible and consistent. It does **not** yet look like premium, next-generation cybersecurity software. It looks like a well-made, conventional dark admin dashboard with a decorative globe behind it.

A substantially different direction is proposed in §5. It keeps all research behaviour and every honesty guarantee, and changes composition, navigation and the role of the globe.

---

## 1. Screenshot inventory

**Capture method:**
- headless Chrome via CDP, fixture mode, no live API traffic;
- desktop 1440 × 900 at 2× pixel density (2880 × 1800), viewport unless marked `_full`;
- mobile 390 × 844 at 3×;
- 0 px horizontal overflow and no console errors on every capture.

**Script:** a scratchpad file, `va.mjs`, kept outside the repository.

| # | Requested | Files (`reports/phase8_visual_acceptance/…`) |
|---|---|---|
| 1 | Command Center landing | `desktop/01_command_center_landing_dark.jpg`, `…_full.jpg` |
| 2 | Investigation Workspace landing | `desktop/02_workspace_landing_dark.jpg`, `…_full.jpg` |
| 3 | Persistent animated globe | `globe/03_globe_route_1…4.jpg`: the same canvas object across `#/command/intro → scenario → overview → simulation`, frame counter 124 → 172 → 221 → 269. `globe/03_globe_alone_t0s / t2s / t4s.jpg`: the globe 2 s apart with the shell hidden *for inspection only* (CSS visibility on the sidebar and workspace; the canvas untouched) |
| 4 | Expanded sidebar | `desktop/04_sidebar_expanded_dark.jpg` (Workspace, Simulation active); expanded Command sidebar visible in 01, 07, 08, 09 |
| 5 | Collapsed sidebar | `desktop/05_sidebar_collapsed_dark.jpg` |
| 6 | Attack Simulation | `desktop/06_simulation_running_dark.jpg` (120×, 18:36 simulated), `06_simulation_complete_dark.jpg`, `…_full.jpg` |
| 7 | Attack Replay | `desktop/07_attack_replay_command_dark.jpg`, `07_attack_replay_command_predicted_dark.jpg`, `07_attack_replay_workspace_dark.jpg` (Advanced Attack Replay) |
| 8 | Prediction Intelligence | `desktop/08_prediction_intelligence_dark.jpg`, `…_full.jpg` |
| 9 | Model Performance | `desktop/09_model_performance_dark.jpg` (Command stage 5), `09_model_intelligence_workspace_dark.jpg` |
| 10 | Data Integrity | `desktop/10_data_integrity_dark.jpg` |
| 11 | Sessions | `desktop/11_sessions_dark.jpg` |
| 12 | Light theme | `desktop/12_light_command_center.jpg`, `12_light_workspace_overview.jpg`, `12_light_simulation_complete.jpg`, `12_light_attack_replay_predicted.jpg` |
| 13 | Mobile Command Center | `mobile/13_mobile_command_center.jpg`, `13_mobile_command_replay_predicted.jpg`, `13_mobile_command_drawer.jpg` |
| 14 | Mobile Investigation Workspace | `mobile/14_mobile_workspace_overview.jpg`, `14_mobile_workspace_simulation.jpg`, `14_mobile_workspace_drawer.jpg` |

**Contact sheets:**
- `contact_sheet_desktop.jpg`: the 18 desktop viewport captures;
- `contact_sheet_mobile.jpg`: the 6 mobile captures;
- `contact_sheet_globe.jpg`: 4 route frames and 3 globe-alone frames.

**Not captured.**
- **Motion itself** (rotation, parallax, pointer response) cannot be shown in stills. The `globe_alone` frames 2 s apart show the rotation; the route frames and counter show persistence.
- **Safari / WebKit** remains unverified.

---

## 2. Critical visual audit

This assessment comes from the screenshots, not the test results.

| Criterion | Verdict | Evidence |
|---|---|---|
| Premium commercial cybersecurity software? | **No, competent but generic** | The shell, rounded bordered cards, uppercase tracked labels, KPI strip and status pills are the standard dark admin vocabulary. Nothing on screen is specific to CyberStage except the words (01, 02, 11) |
| Globe integrated into the application? | **No** | It is a stock wireframe sphere (even graticule, uniform dot lattice, an orbit ring), cropped at the right edge and largely covered by opaque cards (01, 02, 07, 08). It reacts to nothing the user does, so it reads as wallpaper. In the light theme it nearly disappears (12) |
| Sidebar genuinely sophisticated? | **No** | A 248 px list with group labels, a segmented mode switch and a cyan outlined active pill with a left bar: the most common generated-dashboard sidebar. In the Command Center it repeats the five-step stepper shown at the top, and the footer repeats it a third time with "Next" (01, 07, 08) |
| Visual hierarchy strong? | **Weak** | Every screen opens with breadcrumb → eyebrow → heading → paragraph, so the first 30–45 % of the viewport is explanation. The screen's answer sits below the fold: the replay result (07 predicted), rule matches (06), the prediction on phone (13). The one strong moment, the prediction (08), shares equal weight with explanation panels |
| Proportions and spacing professional? | **Mostly yes** | Even gutters, a consistent radius, no overflow. But the rhythm never changes: identical card padding and sizes everywhere, so no screen has a focal point. Large type is spent on headings, not on data |
| Glass refined rather than excessive? | **Neither: barely visible** | Glass over near-black over near-black has nothing to refract. The sidebar and top bar look like flat dark panels. The few visible effects are outlined, glowing tiles (06 pipeline), which read as "neon border", not glass |
| Cohesive across pages? | **Yes, too uniform** | The tokens, type and components are consistent, but every page is the same column of panels. Command Center and Investigation Workspace look identical apart from the stepper; the two modes are not two experiences |
| Data visualisations compelling? | **No** | Replay telemetry draws 6 alerts as three full-width saturated bars (07): big colour, little information. Raw telemetry repeats almost identical bars for 8 scenarios, 5/2 lines each (02). The simulation timeline is three 14 px lanes with truncated labels (06). Vote shares (08) are a plain, correct bar list. The model chart (09) is the best of them |
| Command platform rather than admin dashboard? | **No** | The Command Center landing is a marketing hero ("Predicting an attacker's next move") plus "How it works, in three steps" icon tiles. That is a landing-page template, not an operations surface. There is no live state, no attack track and no single place where scenario, τ and prediction meet |

**What already works and must survive the redesign:**
- every screen is honest: labelled sources, "not a probability", "SIMULATED DATA", ground truth kept separate;
- strong text contrast;
- correct keyboard and reduced-motion behaviour;
- no overflow at any width;
- the prediction answer (08) and the model-performance headline (09) are clear;
- the simulation keeps four kinds of information visibly separate.

## 3. The five biggest visual weaknesses

1. **The first screen is explanation, not the product.**
   - Each screen spends its top third on eyebrow, heading and a paragraph of instructions.
   - The thing the screen exists for sits below the fold: the prediction answer, the rule match, the attack's progress.
   - Premium operational software leads with the state of the world and keeps the explanation one click away.
   - Evidence: 01, 06, 07 predicted, 13 mobile replay.
2. **It is built from the generic dashboard kit.**
   - Rounded bordered cards on every block, uppercase tracked micro-labels, KPI tiles with captions, icon-in-tinted-square tiles ("Observe / Analyse / Predict"), coloured status pills, an outlined active pill with a left bar.
   - Each is a known tell of a generated dashboard. Together they make CyberStage look like every other dark admin template.
   - Evidence: 01, 02, 06, 11.
3. **The globe is decoration with no relationship to the product.**
   - It is a generic sphere, placed off-centre and cropped, hidden behind opaque panels, and indifferent to state.
   - It cannot carry meaning because nothing connects it to the scenario, τ, a prediction or the simulation.
   - Evidence: `globe/*`, 01, 12.
4. **Navigation is duplicated and conventional.**
   - The Command Center shows its five stages three times: sidebar list, top stepper, footer Next/Back.
   - The Workspace sidebar is a standard 248 px text list.
   - The two "modes" differ only in which list is shown, so the product does not feel like a command platform with a presenter mode and an analyst mode.
   - Evidence: 01, 04, 05, 07.
5. **The data visualisations are flat and under-designed.**
   - The most important visual in the product, the replay timeline where τ splits observed from hidden, is drawn as three saturated solid bars.
   - The simulation's attack progression is a thin strip of ticks.
   - No visual shows the attack's movement through stages, which is the project's central idea (next action, next new stage).
   - Evidence: 06, 07, 02.

**Secondary issues:**
- monospace bold for headline answers ("Initial access" in Geist Mono reads like code, not a verdict);
- light theme is generic white SaaS with the globe almost invisible;
- the seven equal pipeline tiles take a whole phone screen before any event (14);
- long sentence-length captions everywhere compete with the data.

## 4. Why it looks mediocre

The design was assembled from safe, correct parts, and the parts are the average of the category:
- every block is a card;
- every card is the same;
- every page explains itself before showing anything.

Phase 8 added identity at the edges (palette, glass tokens, globe), but the composition underneath is still a form-and-panel admin layout.

Three things are missing:
- **A signature element** that only CyberStage has. The obvious one is unused: an attack moving through its stages, with τ cutting it and the model's next-step prediction pointing ahead.
- **Depth.** Glass needs something behind it; here everything sits on one flat black plane.
- **Answer-first composition.**

## 5. Proposed new visual direction: "Attack track"

**Audience.** Project judges and examiners watching a presenter, and an analyst exploring alone. Both need to grasp, in seconds and from across a room, where the attack is now and what the model expects next.

**Tone.** Calm, exact, cinematic only where something happens. Closer to a flight-deck or mission-control display than to a SaaS dashboard. Nothing blinks without a reason.

**Dials (and why):**

| Dial | Setting | Reason |
|---|---|---|
| Density | medium–high on work screens, low on the Command Center | analysts scan; presenters need one idea per screen |
| Colour budget | ≤ 4 hues per screen, colour only on data and state | the existing semantic palette (cyan system, amber suspicious, red critical, violet model, green healthy) is good; it is currently spent on chrome (outlines, pills, buttons) |
| Motion | medium, event-driven | motion should mean "something changed": τ moved, a prediction arrived, a rule matched. Idle motion stays minimal |
| Glass | floating layers only, over a real scene | glass is only legible over content with depth |
| Type contrast | large figures, small labels | answers should be the biggest things on screen, not headings |

**Precedence used:**
1. the owner's brief (premium SOC, Apple-inspired glass, persistent globe);
2. the project's design system and honesty rules;
3. the taste house rules, which would otherwise discourage glass and glow.

**Font constraint.** The project ships Geist and Geist Mono in `app/fonts` (a protected path), and adding a face needs a download. The direction therefore works with Geist: weight, size and tabular figures carry the character; Mono only for ids, hashes and timestamps.

### 5.1 Redesign completely

1. **The Command Center composition**: one stage instead of five text pages (§5.4).
2. **The shell and sidebar**: a slim glass command rail, not a 248 px list (§5.3).
3. **The globe's role**: a state-driven scene, not wallpaper (§5.2).
4. **The Replay and Simulation visualisations** (§5.6, §5.7).
5. **The card system.** Most content should sit on the page as typography and hairline dividers; only floating, interactive layers get surfaces.

Remove:
- icon-in-square tiles;
- outlined glowing tiles;
- repeated status pills where one state mark will do.

### 5.2 The globe as the scene

The globe should become the *ground* the product stands on, with honest meaning, never invented geography or fake attacks.

**Composition:**
- On the Command Center, the globe moves to the centre-low of the viewport as a large horizon (about 120 % of the viewport width, cropped by the bottom edge), like a planet seen from orbit. Content floats above it on glass. This gives the glass something to refract and the screen its depth.
- On work screens, it recedes: dimmed, lower and slower, never behind tables.

**Meaning, without fabrication.** The globe reflects the app's own real state, not the world:
- **Prediction arrives:** one violet pulse travels from the "now" meridian to a point labelled with the predicted next stage. The label comes from the served response, and the visual says "model prediction".
- **τ moves:** the terminator (the day/night line) sweeps with τ. The lit side is "observed, sent to the model" and the dark side is "hidden from the model". This makes the project's core idea, the cut time, physically visible.
- **Simulation:** arcs are drawn only from actual simulated events (attacker → lab host, from `app/sim/attack_simulation.v1.json`, which already holds the lab hosts with names, roles and zones). Rule matches flare amber or red on that host's point. A persistent "SIMULATED" ring makes the synthetic status impossible to miss.
- **Idle:** slow rotation only. No random arcs, which today could be mistaken for attacks.

**Visual form:**
- replace the uniform dot lattice and graticule with a finer, less "stock" form: a dense dot field with brightness falloff toward the limb, a thin atmospheric rim, and a specular highlight;
- in the light theme, invert to graphite on paper rather than fading out.

**Constraints kept:**
- Canvas 2D, 30 fps cap;
- pause when hidden;
- still under reduced motion;
- off with Background: Off;
- hidden under forced colours;
- no dependency.

### 5.3 The sidebar, reimagined

- **One navigation system per mode.**
  - Command Center: no stage list in the sidebar. The five stages become a single chapter scrubber at the bottom of the stage, and the footer Next/Back merges into it.
  - Investigation Workspace: the nav lives in the rail.
- **A 72 px glass command rail.**
  - Icons with labels on hover and focus as an expanding glass flyout (Apple-style vibrancy), keyboard-reachable, with the current item marked by brightness rather than a coloured pill and bar.
  - Mode becomes the rail's top control: two large glyphs, "Command" and "Workspace", with a sliding highlight.
- **A real status cluster at the rail's foot, using real values only:**
  - API state;
  - data mode (fixture or live);
  - the served model id;
  - the session in use.

  This replaces the "Fixture data" pill in the top bar.
- **Drop the breadcrumb bar.** The page title and the rail carry location, which frees the top 90 px.

### 5.4 The Command Center, composed

**One persistent stage, five chapters:**

```
┌ rail ┐┌──────────────────────────── stage (globe horizon behind) ─────────────────────────────┐
│ ◎ C  ││  fox · held-out fold · 6 alerts · 00:20–00:23 UTC                     [scenario ▾]       │
│ ▤ W  ││                                                                                          │
│      ││        Recon ── Initial access ── Credential access ── Execution ── Priv. esc.            │
│      ││        ●━━━━━━━━━━━━━━━━━━●- - - - - - - - - - - - - - - - - - - - - - - - -               │
│      ││                       τ 00:22:01         ▲ predicted next stage (violet)                  │
│      ││                                                                                          │
│      ││   NEXT ACTION            service_scans          vote share 0.65 (not a probability)      │
│      ││   NEXT NEW STAGE         Initial access                                                  │
│      ││  ┌ glass inspector ──────────────┐                                                       │
│      ││  │ alerts before τ 6 · detectors │   ◀ chapter: 1 Overview 2 Scenario 3 Replay 4 Predict 5 Results ▶ │
│ api ●││  └───────────────────────────────┘                                                       │
└──────┘└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- **The signature element is the attack track.** It shows the five documented stages as a horizontal track, with τ as a draggable cut and the prediction as a violet marker on the next stage.
  - The track is the same object in every chapter. Chapter 1 explains it; chapter 3 makes τ interactive; chapter 4 opens the explanation inspector; chapter 5 overlays the held-out results per stage.
  - Ground-truth stages appear only with the existing reference-only overlay, labelled as such.
- **The answer is the largest type on screen,** in Geist at display size, not monospace. Vote share and "not a probability" sit right beside it.
- **Explanatory text moves into chapter captions** (one line) and an optional "Why?" glass sheet.
- **Chapters are transitions on one stage, not page loads.** The track, globe and inspector morph between states, so a presenter moves through the story without the screen resetting.

### 5.5 Glass and animation, done properly

**Glass:**
- **Where:** the rail, the chapter scrubber, inspectors, menus and sheets. These are layers that float over the globe or data.
- **Not:** data tables, lists or dense text.
- **Material:**
  - a stronger blur (about 24–32 px) with saturation over a scene that actually has light;
  - a 1 px inner specular edge on the top and left;
  - a soft drop shadow for elevation;
  - a tint that adapts per theme;
  - no outline glow.
- **Fallbacks:** the existing reduced-transparency and forced-colours fallbacks stay unchanged.

**Motion vocabulary:** few moves, always tied to a change.
- **Route and chapter change:** a shared-element transition (View Transitions API where available, otherwise a cross-fade). For example, the chosen scenario card becomes the stage header.
- **τ drag:** spring easing, with the globe terminator and the track cut moving together.
- **Prediction reveal:** a 300–400 ms staged reveal: the cut locks, the violet marker travels to the next stage, then the answer text fades up. No count-up numbers.
- **Rule match (simulation):** a single flare on the host and a list entry sliding in, never a loop.
- **Constraints kept:** transform and opacity only, the existing reduced-motion off switch, and no infinite animation except the idle globe.

### 5.6 Replay, improved

- **Answer-first:** the timeline and the prediction share the first screen. The result sits in a right-hand glass inspector beside the τ control, not below it.
- **Telemetry as signal, not slabs:** per-detector lanes become event ticks and density, with the count per bin as tick height and the existing detector hues on the ticks only. Hatch shows "hidden from the model". The empty right side becomes a visible, labelled void.
- **Context:** the attack track (§5.4) sits above the lanes as context, and τ is one line through both.
- **One-line hint** in place of the paragraph: "Drag τ. Only Predict sends a request."

### 5.7 Simulation, improved

- **The hero is the lab:** a network map of the simulated lab, built from the hosts already in the simulation file.
  - The attacker sits outside the boundary.
  - Events animate as arcs to their real target hosts.
  - Rule matches pin to the host they concern.
- **The timeline becomes a bottom dock,** a scrubbable strip with the script segments as the ground-truth band, full-width labels on hover and focus, and play/pause/speed controls.
- **Event monitor and rule matches move to a right-hand inspector,** with the newest rule match on top.
- **The seven pipeline tiles collapse into one thin status strip:** Simulation → Events → Monitor → Flagged → Stages → ML (not run) → Analyst.
- **"SIMULATED" becomes a frame:** a hatched border band around the whole stage with the label, replacing the paragraph notice. The full notice stays one click away. The synthetic status stays unmistakable.

### 5.8 Light theme and mobile

**Light theme:**
- graphite globe on warm paper;
- the same depth model;
- glass becomes frosted white with a darker specular edge;
- it must keep its own identity rather than becoming white SaaS.

**Mobile:**
- The stage becomes a vertical story: the attack track at the top, the answer, then a bottom-sheet inspector.
- The rail becomes a bottom bar with the two modes plus Settings.
- The simulation map collapses to an event-first list with a mini map.

## 6. Recommended redesign priorities

Ordered by visual impact per unit of risk. Each item preserves behaviour; tests that pin layout or text will need deliberate, reviewed updates, never deletion.

| # | Work | Impact | Risk and notes |
|---|---|---|---|
| 1 | **Command Center stage and attack track** (§5.4): one composed stage, answer-first, chapters instead of five text pages | Highest: the demo's first impression | Medium. Rewrites the `judge.js` layout. Phase 7 checks (stage order, stepper, footer Next) will need equivalent new assertions. API calls stay exactly as they are (one explicit `POST …/predictions {tau}`) |
| 2 | **Globe as the scene** (§5.2): horizon composition, τ terminator, prediction pulse, simulation arcs from real events | High | Medium. Needs a small event bus from views to `globe.js`; the globe must stay decorative where no state is bound. Performance budget unchanged (30 fps, ~2.5 ms/frame) |
| 3 | **Shell: glass command rail and status cluster** (§5.3), removing duplicate navigation and the breadcrumb bar | High | Medium. S3/S4/S5 Tab-order checks and drawer checks change; the keyboard model must be re-verified |
| 4 | **Replay visualisation** (§5.6): ticks and density lanes, answer in the inspector | High for credibility | Medium. `strip.js` is shared by Command and Workspace replay; the S5 regression covers it |
| 5 | **Simulation stage** (§5.7): lab map, dock, inspector, SIMULATED frame | Medium–high | Low–medium. Isolated view; the monitor and data are unchanged; separation tests stay |
| 6 | **De-kit the components** (§5.1): fewer cards, no icon tiles, no glowing outlines, a monospace-free answer type | Medium, everywhere | Low. Mostly CSS; theme tests (effects only in `theme.css`, approval notes) keep enforcing discipline |
| 7 | **Light theme identity and mobile story** (§5.8) | Medium | Low–medium |

**Suggested sequence:**
1. a static, clickable visual prototype of priorities 1–3 in a scratch area (no app changes), reviewed by you on screenshots;
2. only then implementation in the app, one priority at a time, each with before/after captures from the same script as this review.

## 7. Existing functionality to preserve

| Area | Must not change |
|---|---|
| Research and model | The validated Random Forest + recency features, the nested leave-one-scenario-out results, the protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`), the 949 research tests |
| API semantics | Manifest-verified sessions only; predictions only on an explicit request (`POST …/predictions {tau}`); moving τ never sends a request; no automatic predictions |
| Honesty | "Not an attack detector"; vote share "not a probability"; every figure with its report source; ground truth reference-only and visually separate; held-out fold named; fixture vs live clearly shown |
| Simulation | Deterministic synthetic generator with documentation-only addresses; the seven transparent rules and their evidence; "SIMULATED" labelling; the ML model never run on simulated events; zero API calls from the simulation |
| Workflows | The two workflows kept apart (research and prediction vs simulation); Command Center and Investigation Workspace both available; `#/judge` alias; Go to time; all Workspace screens (Overview, Sessions, Advanced Replay, Model, Evaluation, Integrity, Settings) |
| Accessibility and performance | Keyboard access and visible focus; WCAG AA contrast (T3); reduced motion, reduced transparency and forced colours; Background: Globe / Still / Off; globe pauses when hidden; no horizontal overflow at 1440/1024/768/390 |
| Engineering rules | Vanilla JS, no `innerHTML`; effects only in `theme.css` with approval notes; no new dependency without justification |

## 8. Decisions needed from you

1. **Direction.** Approve "Attack track" (§5), or ask for alternatives. A second direction could be offered, for example an editorial, report-like presentation instead of a mission-control one.
2. **Navigation.** Is removing the sidebar stage list and the breadcrumb bar acceptable (§5.3)?
3. **The globe's meaning.** May the globe show app state (τ terminator, prediction pulse, simulation arcs from real simulated events), or must it stay purely decorative?
4. **Typography.** Stay with the shipped Geist, or approve evaluating an additional display face? That would need a download and a change to the protected `app/fonts`.
5. **Prototype first?** Is the static prototype step (§6) acceptable before any change to the app?

## 9. Safety record

| Item | State |
|---|---|
| Application code changed by this review | none |
| New files | `reports/phase8_visual_acceptance/` (22 desktop, 6 mobile, 7 globe images, 3 contact sheets) and this report |
| Git | HEAD `2205674`; nothing staged, committed, pushed, tagged, reset, cleaned or discarded |
| Protected paths | unchanged |
| Live API and sessions | not contacted; fixture mode only |
| Running processes (API server, static server, automation Safari PID 39077) | not touched |
