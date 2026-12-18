# Phase 10: Product transformation, implementation report

Plan: `reports/phase10_product_transformation_plan.md`. Screens, example PDFs and the architecture diagram:
`reports/phase10_product_transformation_screens/`. Date: 2026-12-17.

## 1. What changed for the user

The app is now organised into five areas: **Attack Simulation**, **Investigations**, **Intelligence**, **Incident
Dossiers** and **System**. Each area has a plain-language first view; technical detail sits behind *Technical details*
disclosures. These open automatically in **Technical view** (a switch in the rail and in Settings; Simple view is the
default).

- **Attack Simulation** (default route, `#/simulation`):
  - **Environment:**
    - a network scene of the fictitious lab: outside the lab, the network perimeter, servers and workstations;
    - a heads-up display: time, current step, events, rule matches, hosts affected;
    - real controls: Restart, −10 s, Start/Pause/Resume, +10 s, Next event, Next stage, Next detection, Reset, and speed
      0.5×–4× (1× = 30 simulated seconds per second);
    - a guided journey card answering *What happened / Why does it matter / What did the system observe / Was it
      detected / Analyst takeaway / What happens next*. "What happens next" is marked *Planned in the script · not a
      prediction*;
    - a synchronised timeline with lanes for scripted steps, events, detections and bookmarks; clicking it seeks;
    - an event feed with raw events, Bookmark and Mark important;
    - detections with "Why this rule matched";
    - "Investigate this run" actions.
  - **Attack story:** the same exercise told step by step.
  - **Exercises:** pick an exercise.
- **Investigations:**
  - **Library:** your investigations, with backup and restore, and the recorded scenarios.
  - **Attack replay:** unchanged.
  - **Evidence Explorer** (`#/evidence/sim:<exercise>` or `#/evidence/<session>`):
    - filters for stage, host, detector, severity, type, a minute range and free-text search;
    - a record list;
    - a detail panel with the fields, the relationships (what a rule match cites, which matches cite an event, other
      events between the same hosts, the scripted step at that time; for recorded data, the count bins that were before
      τ for a prediction), the raw record, Bookmark, Mark important, and "add a finding with this record as evidence".
  - **Workspace** (`#/workspace/<id>`): findings with linked evidence (findings without evidence are flagged),
    observations, open questions, bookmarks and important items, kept predictions (recorded only), and a conclusion.
- **Incident Dossiers** (`#/dossiers`):
  - built from an investigation in **Executive Report** or **Technical Dossier** style;
  - 18 sections: a cover plus 17 numbered sections;
  - preview, save, reopen, edit notes and conclusion, delete;
  - **Print or save as PDF** via the browser's print dialog, with print CSS.
- **Presentation Mode** (`#/present`):
  - full-screen slides: intro, one per scripted step, summary;
  - ←/→/PageUp/PageDown/Space/Esc;
  - each step replays its window once (instant under reduced motion).
- **Intelligence:** Prediction (Phase 9's screen), *How the model works* (a four-step flow, key facts and the
  explanation chapter), and *Performance* (plain lead, per-scenario detail in Technical details).
- **System:** *System overview* (an at-a-glance answer to "Is it running? Is the data ready? Is the model ready? Your
  work. What next?"), *Data integrity* (a verdict first, the tables in Technical details), and Settings.
- **Old links:** `#/command/*`, `#/judge/*` and `#/sessions` redirect. Unknown routes go to the simulation.
- **Globe:** the decorative globe stays behind every page. Its frame cost is under §6.4. Reduced motion stills it.

## 2. Decisions, as implemented

The plan's three owner decisions (§2) were not changed.

- **D1, recorded evidence.**
  - The API serves alert *counts* per detector and bin, not individual alerts. The recorded Evidence Explorer lists
    exactly those counts, the documented reference steps (labelled as dataset labels, never model input) and the
    predictions the analyst kept or made in this tab. The page says this in a note.
  - No endpoint was added.
- **D2, no firewall node.** The scene draws the network perimeter as a boundary only.
- **D3, browser storage.**
  - Investigations (`nsr.investigations.v1`) and dossiers (`nsr.dossiers.v1`, 4 MB cap with a reported failure) live
    in this browser's `localStorage`. The view preference is `nsr.view.v1`.
  - The Library offers JSON backup and restore. The pages say where the data lives.

## 3. Scientific boundaries (checked)

| Boundary | How it holds | Evidence |
|---|---|---|
| No model, label, result or data change | No file under `src configs models data results tests scripts docs` changed; `app/sim/attack_simulation.v1.json`, `sim/attack.py` and `js/sim/monitor.js` last changed 2026-12-14 (before this phase) | `git status` on protected paths: 0 entries (§9) |
| Synthetic data never reaches the model | Simulation, Evidence (simulation side), Workspace, Dossier and Presentation code import no prediction call; recorded views use only `getSession`, `getActivity`, `getReference`, `listSessions` | `app/test/phase10.test.mjs` static checks; `app/test/sim.test.mjs` isolation test |
| Simulation dossiers never claim model analysis | Cover banner: "…the research model did not analyse it"; *ML predictions* section is *Not applicable: … was not run* | `phase10.test.mjs` dossier test; `dossier_simulation_*.pdf` |
| Vote share is never called a probability | Kept predictions are stored verbatim; evidence and dossier text is tested for `probab` | `phase10.test.mjs` |
| No prevention claims | Narrative keyed to scripted steps and actual rule matches; "What happens next" is marked as planned, not predicted | `sim.test.mjs` narrative safeguards |
| Data kinds stay separate | Every page and dossier carries its origin: *Simulated exercise*, *Recorded AIT-ADS session*, *Documented reference*, *Research model*. Mixed investigations are not possible (an investigation has one kind) | screens 08, 10, 13, 14 |
| Missing data is labelled, not filled | Dossier sections say *Unavailable: …* or *Not applicable: …* with a reason | live dossier (§6.5): reference steps *Unavailable* because the running server has the evaluation overlay switched off |

## 4. Files

All Phase 10 work sits in `app/` and `reports/`. The working tree already held uncommitted work from Phases 6–9; none of
it was reverted.

**New in Phase 10**
- Simulation: `js/sim/player.js`, `js/sim/narrative.js`, `js/sim/scene.js`, `js/sim/state.js`, `js/views/simulation.js`
  (rewritten from the Phase 9 view).
- Investigations: `js/evidence.js`, `js/investigations.js`, `js/views/evidence.js`, `js/views/workspace.js`,
  `js/views/investigations.js`.
- Dossiers: `js/dossier/build.js`, `js/dossiers.js`, `js/views/dossiers.js`.
- Presentation: `js/views/present.js`.
- Shared: `js/components/tech.js` (`techDetails`, `term`).
- Tests: `test/phase10.test.mjs`.

**Modified in Phase 10**
- `index.html`, `js/main.js`, `js/routes.js`, `js/shell.js`, `js/config.js`, `js/prefs.js`, `js/theme-init.js`,
  `js/globe.js`, `js/sim/topology.js`.
- `js/views/overview.js`, `model.js`, `evaluation.js`, `integrity.js`, `judge.js`, `sessions.js`, `settings.js`,
  `replay.js`.
- `styles/app.css`, `styles/theme.css`.
- `test/sim.test.mjs` (Phase 9 tests replaced by Phase 10 tests), `test/shell.test.mjs`, `test/judge.test.mjs`,
  `test/theme.test.mjs`, `test/globe.test.mjs`.

**Reports:** this file, the plan, and `phase10_product_transformation_screens/`.

**API changes:** none. **New browser storage keys:** `nsr.investigations.v1`, `nsr.dossiers.v1`, `nsr.view.v1`.

## 5. Deviations from the plan

- Print rules are in `styles/app.css` (`@media print`), not a separate `styles/print.css`.
- Phase 9 class names `.pr-*`, `.inv`, `.ev` and `.gl` collided with new components. The new ones are `.pm-*`, `.lib`,
  `.evx` and `.glance`.
- The plan's browser checks at 320 px and 768 px and the contrast pass were not repeated in this verification. Overflow
  was checked at 1440 px desktop and 390 px mobile only.

## 6. Verification

### 6.1 Automated
- **JS:** `cd app && node --test test/*.test.mjs` gives **116 pass, 0 fail**. This includes the Phase 10 suites: player
  exactness against `monitorAll`, narrative safeguards, evidence relationships and filters, dossier builders, stores
  (memory stub), view static checks (no `innerHTML`, no API calls from simulation-side views), and the CSS approval-note
  rule.
- **Python:** see §6.6.

### 6.2 Route sweep (headless Chrome via CDP, fixture mode)
20 routes × desktop (1440 px) and mobile (390 px) = **40 checks, 0 failures**. Each check confirmed:
- exactly one `main h1`;
- no horizontal overflow;
- no page or console errors;
- no off-origin request (the only non-app request is the inline `data:` chevron icon);
- the redirects above.

The sweep was rerun after the last CSS change.

### 6.3 Fixes made during verification
- A wrapped evidence link put its list marker on the last line. Fixed: `vertical-align: top`.
- On mobile, a dossier table could force the page wider than the screen because grid and flex items keep their
  min-content width. Fixed: `min-width: 0` on `.dos-page` and `.dossier-doc`. Mobile tables now keep words whole and
  scroll inside their own box.
- Recorded evidence labels lacked a date, but recorded sessions span several days: in live fox data `00:00:00 UTC`
  appeared five times. Labels now read `2022-01-15 00:00:00 UTC`. A regression assertion was added to `phase10.test.mjs`.

### 6.4 Performance (globe)
Frame cost was read from `canvas.globe.globe.perf` in headless Chrome:
- **1.18 ms** average (2.07 ms max) per frame while the simulation plays;
- **1.38 ms** average on the Overview.

Reduced motion renders a still globe (screen 29).

### 6.5 Live API, session-safe
1. **Before:** the session list was `[]`, with no pre-existing sessions.
2. **Create:** one session, `POST /sessions {"scenario":"fox","model":"held_out","on_error":"raise"}`. It returned
   `MUzQtRp5.Qm3q-W0a6HCeuRkAngmeKg` and reached `ready`.
3. **Check, in a browser without fixtures:**
   - Prediction: one real prediction at τ 2022-01-17 11:57:49 UTC (`service_scans`; vote share 0.762 / 0.778, shown
     with its "not a calibrated probability" note).
   - Evidence Explorer on the session: 813 records.
   - Start an investigation; keep the prediction: stored verbatim, 1 kept.
   - Technical dossier built from it: 18 sections. Reference steps are *Unavailable* because the running server answers
     `503 overlay_disabled`. Rule matches are *Not applicable*. It contains no simulation wording.
   - The browser's only network calls were to this session's endpoints, plus `/status`, `/sessions` and `/reference/fox`.
4. **Delete:** `DELETE /sessions/MUzQtRp5.Qm3q-W0a6HCeuRkAngmeKg` returned 200. No other id was touched.
5. **After:** the list was `[]`, matching the original.

The running servers (backend pid 37217, static server pid 37219) were not stopped or restarted. The live screenshots
(`live_*`) were taken before the date-label fix in §6.3, so their recorded rows show the time only.

### 6.6 Python suite
`/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests`, started after 180 s of audit-log silence:

- **Full run:** 948 passed, 1 failed (`test_phase3d.py::test_pilot_run_preserves_every_frozen_file…`). That test snapshots
  the whole repository. During this run the repository did change: I edited `app/js/evidence.js`,
  `app/test/phase10.test.mjs` and this report, and recaptured one screenshot. The audit log also grew between 09:00
  and 09:05 UTC. The failure came from the test environment, not from the code under test.
- **Rerun of `tests/test_phase3d.py`:** after a fresh idle window, with nothing touched (no audit-log growth, no
  repository change during the run): **18 passed, 0 failed**.

Net result: all 949 tests pass. No Python file changed in Phase 10.

### 6.7 Browsers
| Browser | Status |
|---|---|
| Chrome (headless, CDP) | Tested: all checks above, screenshots, PDFs |
| Safari | Not tested. Automation needs *Allow Remote Automation*, a browser setting change that was not permitted |
| Firefox | Not tested: not installed (installing software was not permitted) |

### 6.8 Example PDFs (Chrome `Page.printToPDF`, A4)
- `dossier_simulation_executive.pdf`: 7 pages.
- `dossier_simulation_technical.pdf`: 12 pages.
- `dossier_recorded_technical.pdf`: 6 pages. **Fixture data**, not a live session.

### 6.9 Architecture diagram
`phase10_architecture.html` shows the browser, the synthetic boundary and the unchanged server, with the data paths
between them. Archify `finalize --quality showcase` passed all four gates (validate, deliver, check, browser-check) with
0 diagnostics. File paths appear in node labels and cards. They are **not** machine-verified source citations: archify
requires a git remote (the repository has none), and the Phase 10 files are uncommitted, so they cannot be pinned to a
revision.

## 7. Screens (`phase10_product_transformation_screens/`)
- `before/`: six Phase 9 screens (simulation, overview, model, integrity, sessions, evaluation).
- `after/` (39), desktop 1440×900 at 2× unless noted:
  - Simulation: `01`–`04` (ready, playing, critical detection, host selected).
  - Story and exercises: `05`, `06`.
  - Investigations: `07` Library; `08` Evidence Explorer, simulation, rule match A5 selected; `09` filtered; `10`
    recorded, fixture data; `11` Workspace.
  - Dossiers: `12` list; `13` Executive preview; `14` Technical preview, recorded.
  - Intelligence: `15`–`17`.
  - System: `18`–`20`.
  - Presentation: `21`–`23`.
  - Views and themes: `24` Technical view; `25` globe; `26`–`28` light theme; `29` reduced motion.
  - Live API: `live_1`–`live_3`.
  - Mobile, 390 px: `m1`–`m6`, plus `m4b` (dossier table close-up).

## 8. Known limitations
1. **No individual recorded alerts (D1).** Recorded evidence is counts, reference steps and predictions only.
2. **Browser-only storage (D3).** Clearing site data deletes investigations and dossiers unless backed up.
3. **Recorded list is capped.** It shows 200 rows at a time ("Show N more"). A kept prediction in a five-day session can
   sit beyond the first 200; use the Type filter.
4. **Minute filters are relative.** On multi-day recorded sessions they count minutes from the first alert, which is
   accurate but awkward.
5. **Layout gap.** On desktop, when the journey card is longer than the scene, the controls column leaves empty space
   below the speed row (screen 03).
6. **Fixture data in the PDF.** The recorded example PDF uses fixture data; the live recorded dossier is in screen
   `live_3`.
7. **Untested browsers.** Safari and Firefox (§6.7).

## 9. Repository state at completion
- `HEAD` is still `2205674` (Phase 5.5). Nothing was committed, staged, stashed, tagged, pushed, reset or cleaned.
- Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts app/test/fixtures
  app/js/model/timeline.js`): **0 changes**.
- `data/raw` was not touched. No package was installed and no model was trained.

## 10. GO / NO-GO

**GO** for review and demonstration in Chrome.

- All tests pass: JS 116/116; Python 949 in total, with the one environment-caused failure passing on its rerun.
- 40/40 route checks pass.
- The live session-safe run passed, and the session list ended as it started.
- The protected paths are unchanged.
- The scientific boundaries in §3 are tested.

Conditions:

- Demonstrate in Chrome. Safari and Firefox are untested.
- Back up investigations before clearing browser data.
- Treat the recorded example PDF as fixture data.
- Nothing is committed: the owner reviews and commits Phases 6–10 together.
