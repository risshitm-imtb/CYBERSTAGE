# Phase 10: Product transformation plan

Audience: the project owner and evaluators. Status: plan, written after a full audit; implementation follows in the
stages of §13 without intermediate stops, except where §2 names a decision that needs the owner.

## 1. Audit summary

| Area | Finding | Consequence |
|---|---|---|
| Git | HEAD `2205674`; 74 uncommitted paths (Phases 6–9); nothing staged | All work lands on top of the uncommitted tree; nothing is reset or committed |
| Front end | Vanilla ES modules, `h()`/`replace()` DOM helpers, hash router (`js/routes.js`, `js/main.js`), one network module (`js/api.js`), fixture mode (`?fixtures=1`) | Extend the same patterns; no framework, no build step, no new dependency |
| Navigation | Phase 9 icon rail; Command Center (4 chapters) + 8 workspace screens; Command *Scenarios* duplicates *Sessions*, *Results* duplicates *Evaluation*, *Explain* overlaps *Model* | Merge duplicates while regrouping into five areas (§3) |
| Simulation data | `app/sim/attack_simulation.v1.json` (from `sim/attack.py`, seed 2040): 14 fictitious hosts on RFC 5737 addresses, 3 templates (297–328 events, ≈ 57 min each), a scripted step list (`step`, `stage`, `t0`, `t1`, `note`) per template | Rich enough for a guided, seekable playback; no gateway/firewall host exists (§5.1) |
| Rule monitor | `js/sim/monitor.js`: 7 transparent rules, streaming, each alert names its rule, reason and evidence event ids; deterministic | Seeking = re-running the monitor to time t (≈ 330 events, < 1 ms); backward steps stay exact |
| Recorded data via API | Sessions, per-detector activity bins, prediction envelopes (answer, vote shares, evidence counts, warnings, model, input file hashes), documented reference checkpoints (server setting), status/model/scenarios | **No individual alert records are exposed** (§2, decision D1) |
| Persistence | Guarded `localStorage` (preferences, session recipes) and `sessionStorage` (selected session); last prediction memory-only | Investigations and dossiers use the same guarded pattern (§8) |
| Reports/PDF | None in back end or front end; no PDF library in the environment; `app/vendor` is protected | Print-quality HTML documents exported with the browser's print engine (§9.4) |
| Globe | `js/globe.js` (Phase 9): canvas 2D, data-reactive horizon, started once in the shell | Rebuild the renderer as a rotating 3D mesh; keep the one-canvas, signals-only architecture (§11) |
| Tests | JS 105 (`node --test`), Python 949; `tests/test_frontend_fixtures.py` pins `app/test/fixtures` and `js/model/timeline.js` | Do not change fixtures or `timeline.js`; extend JS tests |
| Reference images | The prompt mentions screenshots and a globe reference image; none were attached or present in the repository | Globe direction taken from the written brief (§11); the owner can supply the image later |

## 2. Decisions that need the owner (not blocking)

**D1. Recorded event records.** The Evidence Explorer can show every simulated event field by field. For recorded
AIT-ADS investigations the API returns aggregated evidence only (alert counts per detector per bin, the prediction's
evidence counts and warnings, input hashes, reference checkpoints). Showing individual recorded alerts needs a new
read-only endpoint in `src/backend` (protected) and a decision on raw IPs and hostnames in the UI.
*Plan:* build the explorer on what the API returns, label the gap in the Technical Details, and leave the endpoint for
an explicit approval. Nothing is invented to fill it.

**D2. Gateway/firewall node.** The simulation has no gateway or firewall host and no event passes through one. The
environment draws the **network perimeter** as a boundary (true: external vs lab addresses) and no firewall device.
Adding one would mean changing `sim/attack.py` to generate its events; left for an explicit request.

**D3. Storage scope.** Investigations and dossiers are kept in this browser (`localStorage`), not on the server.
A server store would need a protected back-end change. The UI says where data lives and offers JSON backup and restore.

## 3. Information architecture

Five areas in the rail, in story order. Each area has a short sub-navigation (in page flow, never fixed).

| Area | Pages (route) | Replaces / merges |
|---|---|---|
| **Attack Simulation** (landing) | Environment `#/simulation` · Attack story `#/simulation/story` · Exercises `#/simulation/exercises` | Phase 8/9 simulation |
| **Investigations** | Library `#/investigations` · Attack replay `#/replay/<sid>` · Evidence Explorer `#/evidence/<source>` · Workspace `#/workspace/<id>` | Sessions, Command *Scenarios* |
| **Intelligence** | Prediction `#/predict` · How the model works `#/model` · Performance `#/evaluation` | Command *Prediction*, *Explain*, *Results*; Model Intelligence; Evaluation |
| **Incident Dossiers** | Dossiers `#/dossiers` · Dossier `#/dossiers/<id>` | new |
| **System** | Overview `#/overview` · Data integrity `#/integrity` · Settings `#/settings` | Operational Overview, Integrity, Settings |
| Presentation | `#/present` (full screen, own controls) | Phase 7 Judge Mode idea |

Compatibility (rewritten with `history.replaceState`): `#/` and unknown → `#/simulation`; `#/sessions` →
`#/investigations`; `#/command[/prediction|intro|replay]` and `#/judge[/…]` → `#/predict`;
`#/command/scenarios|scenario` → `#/investigations`; `#/command/explain` → `#/model`; `#/command/results` →
`#/evaluation`. Malformed replay ids keep going to the Overview.

Shell: rail with five area icons (labels in flyouts), Present, Simple/Technical switch, theme, Settings. Title line:
`Area / Page`. Phone: in-flow top bar with the five areas + More sheet with every page.

## 4. Visual language

Graphite/navy surfaces; cyan = infrastructure and interaction; amber = suspicious; red = critical; violet = model;
green = healthy. Less boxing: sections separated by space and a hairline, cards only for selectable things. Labels in
sentence case at 12.5–13 px (no wall of tiny uppercase). One display size per page. Simulation gets the largest canvas.
All gradients/shadows/backdrop filters stay in `styles/theme.css` with an approval note (`Phase 10 approved (P10)`),
as the theme test requires.

## 5. Attack Simulation

### 5.1 Environment
SVG scene (accessible, crisp, cheap): *Outside* (attacker) → perimeter boundary → server tier (web, DNS, mail, files,
admin) → workstation tier, with depth from tier scale, soft node halos, gradient zone floors. Edges: the events of the
last 90 simulated seconds as arcs (cyan neutral, amber suspicious, red critical), a travelling pulse for the newest
events (off with reduced motion). Rule matches pin on the host their evidence touches (`hostOf`). Click a host →
its events in the Evidence Explorer filter. Static layer built once; the dynamic layer updates per tick.

### 5.2 Playback (`js/sim/player.js`, pure, tested)
State `{tpl, t, i, mon}`; operations `play/pause/resume/reset/restart`, `speed ∈ {0.5, 1, 2, 4}` (1× = 30 simulated
seconds per second: a run takes ≈ 2 min), `stepForward` (next event), `stepBack` (previous event, by re-running the
monitor to that time), `nextEvent`, `nextStage` (next scripted step start), `nextDetection`, `seek(t)` (timeline
click). Readouts: simulated time / total, current scripted step, events, rule matches, affected hosts, progress.
Every control reflects the real state (disabled at the ends, Pause only while playing).

### 5.3 Guided journey and Attack story (`js/sim/narrative.js`, pure, tested)
Per **moment** (a scripted step window, and each rule match inside it):
*What happened* (plain text per documented action, from the script note), *Why it matters*, *What the system
observed* (counts of the events in the window so far + the latest event), *Was it detected* (the actual rule
matches, or "no rule matched"), *Analyst takeaway* (careful wording: observation ≠ proof), *What happens next* (the
next **scripted** step, badged "Planned in the script, not a prediction"). Technical details: event id, source,
destination, time, sensor, rule id, evidence ids, severity and the rule's rationale. The Attack story page shows the
same moments as a scrolling narrative synchronised with playback (current, previous, next). Events outside every
scripted window are described as "background lab activity in the simulation", never as attack steps.

### 5.4 Timeline
Lanes: scripted steps (hatched, future steps outlined and labelled *planned*), simulated events, rule matches,
analyst bookmarks. Click/keyboard to seek. No recorded telemetry, documented reference steps or ML predictions on this
timeline: the legend says they live in Investigations and Intelligence.

### 5.5 Exercises
One card per template: what it represents, what the attacker attempts (ordered steps in plain words), systems involved
(from the events' hosts), observations to expect (rules whose indicated action is in the template), what you learn.
Each card states it is modelled on the documented action order of named AIT-ADS scenarios and is not validated by the
dataset.

## 6. Evidence Explorer (`#/evidence/sim:<template>` or `#/evidence/<sid>`)

Simulation source: table of played events (or the whole run) with filters by scripted step, host, sensor, severity,
event type and time range; an event drawer with every field, the rule matches that cite it, related events (co-evidence
of the same match, same source→destination within 60 s), the scripted step whose window contains it, provenance
("simulated · sim/attack.py seed 2040"). Relationship view: hosts ↔ rule matches ↔ stages (through the rule's
documented-action mapping, labelled *rule mapping*), edges only where an alert's evidence links them.
Recorded source: per-detector activity (the Attack Track), predictions saved to the investigation (answer, vote shares,
evidence counts, warnings, model, input hashes), documented reference steps when the server allows, and the D1 note.

## 7. Analyst workspace (`#/workspace/<id>`)

One investigation = `{id, kind: simulation|recorded, source, title, notes[], bookmarks[], important[], findings[{text,
evidence[]}], questions[{text, resolved}], conclusion, predictions[] (recorded only), created, updated}`. Evidence
references are typed (`event`, `match`, `prediction`, `activity`) and resolve against the source data, so a finding
always points at a record. Buttons in the Evidence Explorer and the simulation (Bookmark, Mark important, Add to
finding). No workflow engine.

## 8. Persistence (`js/investigations.js`, `js/dossiers.js`)

Keys `nsr.investigations.v1`, `nsr.dossiers.v1`; guarded reads/writes (the app works without storage), schema version
field, size check before writing (reports "storage full" instead of losing data), deletions only after a confirm
dialog, JSON backup download and restore. Nothing leaves the browser.

## 9. Incident Dossiers

### 9.1 Types
*Recorded investigation dossier*: scenario, session (id, model, state), activity summary per detector, the predictions
saved to the investigation, model limitations (precondition + vote-share note from the server), documented reference
steps (labelled reference only), evidence references, notes, findings, conclusion.
*Simulation exercise dossier*: always titled "Simulation exercise", watermark "SIMULATED EXERCISE · NOT A REAL
INCIDENT", template, run position, scripted steps reached, events, rule matches with reasons, fictional hosts affected,
notes, findings, conclusion, and the statement that the research model did not analyse synthetic data.

### 9.2 Contents
Cover, identification, executive summary (generated from counts and the analyst's conclusion; never claims compromise
unless a critical rule matched, and then says "the rule indicates"), classification, scope, timeline graphic, events,
rule matches, affected systems, ML predictions (recorded only), model limitations, reference steps, evidence
references, notes, findings, conclusion, data provenance, generation timestamp. A missing item prints "Unavailable:
<reason>".

### 9.3 Snapshot
Creating a dossier freezes a snapshot of the source data (so reopening shows the same report) plus provenance
(simulation file schema/seed/template; API request ids, manifest and input hashes, model id and commit).

### 9.4 Styles and export
Executive and Technical layouts render from the same snapshot. Export PDF uses the browser's print engine with a
print stylesheet (A4, running header, page numbers where supported, tables that break cleanly). Example PDFs for the
report are produced with headless Chrome's print-to-PDF.

## 10. Presentation Mode (`#/present`)

Full-screen, rail hidden, large type. Scenes: 1 What CyberStage is → 2 The simulated attack (map + narrative +
detections, presenter-paced by moment: →/← or buttons; Space plays/pauses) → 3 What the rules caught → 4 What the model
predicts on real recorded data (only a prediction made in this tab or saved to an investigation; otherwise an honest
"no prediction yet" with how to get one) → 5 Investigation summary. Esc exits.

## 11. Globe (`js/globe.js`)

One persistent canvas from the shell. Rotating sphere (≈ 0.6°/s) drawn as a fine cyan/blue dot mesh, a faint
graticule and a decorative triangular surface lattice, rim atmosphere and limb shading, subtle pointer parallax and
scroll drift, eased position changes between areas (recedes behind dense pages). Data reactions stay as in Phase 9 and
only where they mean something: violet pulse = a prediction received; amber/red flare = a simulated rule match while
playing; lit share = observed part of the window on the Prediction and Replay pages. Everything else is decorative and
labelled so in Settings; no places, origins, routes or connections. Reduced motion / Still = one static frame; Off =
none; no canvas → CSS fallback. 30 fps cap, device-pixel ratio ≤ 1.5, paused when the tab is hidden; frame cost
measured and exposed on `canvas.globe.perf`.

## 12. Simple and Technical views

Preference `nsr.view.v1` (`simple` default, `technical`), applied as `<html data-view>`, switch in the rail and
Settings. One renderer per record: `techDetails()` renders a *Technical details* disclosure that is open in Technical
view; `term(plain, technical)` shows the plain name, plus the original identifier in Technical view. No second data
path.

## 13. Implementation stages and files

| Stage | Work | Files |
|---|---|---|
| 1 Foundation | routes/aliases, shell (5 areas, sub-nav, Present, view switch), view pref, `techDetails`/`term`, visual tokens, globe | `routes.js`, `shell.js`, `main.js`, `index.html`, `config.js`, `prefs.js`, `theme-init.js`, `components/tech.js` (new), `globe.js`, `styles/*.css` |
| 2 Simulation | player, narrative, environment, controls, journey, story, timeline, exercises | `sim/player.js` (new), `sim/narrative.js` (new), `sim/topology.js`, `views/simulation.js` (rewrite) |
| 3 Investigation | library, evidence explorer, workspace, storage | `views/investigations.js` (new, from `sessions.js`), `views/evidence.js` (new), `views/workspace.js` (new), `investigations.js` (new) |
| 4 Dossiers | snapshot builders, document renderer, list, print CSS | `dossier/build.js` (new), `views/dossiers.js` (new), `dossiers.js` (new), `styles/print.css` (new) |
| 5 Pages + Present | Overview, Model, Evaluation, Integrity, Predict simplification; Presentation Mode | `views/overview.js`, `views/model.js`, `views/evaluation.js`, `views/integrity.js`, `views/judge.js`→Predict, `views/present.js` (new) |
| 6 Verification | JS tests, browser checks, PDFs, screenshots, live session-safe run, pytest, report | `app/test/*.test.mjs`, reports |

## 14. Back end and API

No change. All new features use existing endpoints or browser storage (§2). Protected paths untouched.

## 15. Testing

JS unit tests for routes/aliases, player (seek/step/back exactness against `monitorAll`), narrative (no moment claims
an event that did not occur; planned steps flagged), evidence relationships (edges only from alert evidence), storage
(guarded, versioned, size failure reported), dossier builders (unavailable labels, simulation watermark, no model claim
on synthetic data), isolation (simulation, evidence, dossier modules never import `api.predict` for synthetic data).
Browser checks (headless Chrome via CDP): every page, aliases, controls state, timeline seek, persistence across reload,
PDF generation, presentation keys, reduced motion, globe frame cost, overflow at 320/390/768, contrast both themes.
Safari/Firefox: report as untested unless automation is available without changing settings.

## 16. Risks

| Risk | Mitigation |
|---|---|
| Scope is large | Stage order puts the centrepiece first; each stage leaves a working app |
| Narrative over-claims | Text keyed only to scripted actions and actual rule matches; tests forbid "compromised" without a critical match |
| Browser storage loss | Backup/restore, explicit location note, write failures surfaced |
| Print differences across browsers | Chrome is the reference; page numbers via `@page` where supported |
| Globe cost | Frame cap, DPR cap, measured; Still/Off |
| Breaking old links | Alias table + tests |
