# Phase 8: CyberStage Command Platform

Date: 2026-12-14. Base commit: `2205674` (HEAD unchanged). Nothing staged, committed, pushed, tagged, reset, cleaned or discarded.

Phase 8 has four parts:
- a new visual identity;
- a persistent decorative globe;
- a renamed two-mode navigation (Command Center, Investigation Workspace);
- a controlled attack simulation with a transparent rule-based monitor.

The research model, dataset, API and their semantics are unchanged. The simulation is a separate workflow: its synthetic events never reach the model.

**Verdict in one line (confirmed by the final verification, §18):** GO for a rehearsed, presenter-driven demo in Chrome. Still NO-GO for unguided judges, for the Phase 7 reasons (§17), and Safari remains unverified.

**Input that did not arrive.** The brief names an attached reference image as the primary visual direction. No image was attached to the message. The identity below follows the brief's written principles only. If the image exists, the palette and glass levels can be checked against it in a short follow-up.

---

## 1. Existing architecture audit

What was there at `2205674` plus the uncommitted Phase 6/7 work:

| Layer | State found | Phase 8 rule |
|---|---|---|
| Research (`src`, `configs`, `models`, `data`, `results`, `tests`, `scripts`, `docs`) | Validated Random Forest + recency features; nested leave-one-scenario-out evaluation; 949 pytest tests | Protected. Not touched (§15). |
| API (FastAPI, port 8000) | Serves manifest-verified sessions of recorded AIT-ADS scenarios; predictions only on `POST …/predictions {tau}` | Protected. No endpoint added or changed. |
| Frontend (`app/`) | Vanilla ES modules, hash router, `h()`/`replace()` DOM helpers (no `innerHTML`). Judge Mode (default, five stages) and Analyst Mode (Overview, Sessions, Replay, Model, Settings). Fixture mode `?fixtures=1` | Changed. All changes in this report. |
| Styling | `vendor/app.css` → `theme.css` → `components.css` → `app.css`. Effects (gradients, blur, shadows, infinite loops) allowed only in `theme.css` with an approval note; tested by `theme.test.mjs` | Kept. New effects carry the note "Phase 8 approved (K1)". |

Phase 7 findings carried in unchanged:
- The model predicts the next attack action and the next new stage. It is not a detector.
- It runs offline on recorded AIT-ADS data, so there is no live ground truth.
- The default τ can fall outside the attack.
- Multi-day timelines make the attack window small.
- Stage 5 is dense.
- Safari is unverified.

None of these is claimed as solved here.

## 2. New visual identity

**Surfaces (dark):** obsidian ground `#050608`, ground-2 `#090a0d`, graphite surface `#0f1115`, raised `#16191e`, active `#1e2228`. Borders are cool white at low alpha. Glass tint `rgb(8 9 12 / 0.66)`.

**Colour by job.** Each colour has one purpose, set as primitive aliases in `theme.css`:

| Token | Colour | Only used for |
|---|---|---|
| `--sig-system` | cyan/ice/blue (`--accent`, `--ice`) | navigation, system state, the globe |
| `--sig-suspicious` | amber | simulation rule matches of severity *suspicious* |
| `--sig-threat` | red | critical simulated rule matches; real errors |
| `--sig-model` | violet | model output (vote shares, predictions) and the ML node in the simulation |
| `--sig-healthy` | green | verified / healthy integrity states |

**Typography and density** are unchanged from Phase 6/7. Uppercase eyebrows name the mode and stage ("STAGE 2 · ATTACK SCENARIOS").

**Contrast.** `theme.test.mjs` T3 checks text, marks and pills on the worst-case composite behind them. It passes in both themes with the Phase 8 palette. The dark theme block and its no-JS copy are identical (tested). T3 does not model the globe's pixels; the globe sits behind solid cards or the hero tint, and its alpha is at most 0.28 (rim).

## 3. Persistent globe implementation

**File:** `app/js/globe.js`, 185 lines, Canvas 2D, no dependency.

**What it draws:**
- a Fibonacci dot sphere (about 1,100 points);
- a graticule;
- a few arcs between fixed points, with travelling pulses;
- a faint orbit and a few drifting particles.

**Why Canvas 2D and not WebGL or three.js.** The globe is decorative and has a few thousand primitives per frame. Canvas 2D draws that within the frame budget (§13), works everywhere and adds no dependency. A 3D library would be over 500 KB for no visible gain.

**Persistence.**
- One `<canvas id="globe" aria-hidden="true">` sits in `index.html`, outside the routed `#main`.
- `main.js` calls `startGlobe()` once, after `initShell()`.
- No view imports or references the globe (tested in `globe.test.mjs`).
- A Chrome check confirms the same canvas object survives 10 route changes while its frame counter keeps rising (§12).

**Motion.**
- Idle rotation, one turn every 150 s, with drifting particles.
- A small parallax driven by page scroll.
- An eased response to the pointer.
- Capped at 30 fps. Device pixel ratio capped at 1.5, or 1.25 on small screens.

| Condition | Behaviour |
|---|---|
| Tab hidden (`visibilitychange`) | animation loop stops; resumes when visible |
| `prefers-reduced-motion`, or Settings → Motion: Reduced | one still frame, no loop |
| Settings → Background: Still | one still frame, no loop |
| Settings → Background: Off | canvas hidden (`display: none`), nothing drawn; applied before first paint by `theme-init.js` |
| `prefers-reduced-transparency`, `forced-colors: active` | canvas hidden by CSS |
| theme change | colours re-read from CSS variables |

**Placement.**
- On wide screens (≥ 900 px) the globe sits to the right of the content, behind the hero.
- On narrow screens it sits behind the top of the page.
- Content cards are solid, so the globe is visible only in gaps and through the hero's tint (§5).

**Honesty.** The globe is decorative, and it says so in three places:
- the Settings → Background hint ("it shows no data, hosts, locations or attacks");
- a note on the Command Center intro;
- the source header.

No point, arc or pulse stands for a host, an attack or a place.

## 4. Sidebar and navigation redesign

**Modes renamed.** Judge Mode becomes **Command Center** and Analyst Mode becomes **Investigation Workspace**. Old links keep working: `#/judge/*` is an alias for `#/command/*`.

The mode switch is a two-button group labelled "Experience". The buttons read "Command" and "Workspace", and their `aria-label`s carry the full names.

| Command Center (`#/command/<stage>`) | Investigation Workspace |
|---|---|
| 1 Intelligence Overview | **Operations:** Operational Overview, Session Management |
| 2 Attack Scenarios | **Investigation:** Advanced Attack Replay, Simulation `SYNTHETIC` |
| 3 Attack Replay | **Model & evidence:** Model Intelligence, Evaluation & Validation, Data Integrity |
| 4 Prediction Intelligence | Footer: Settings, Collapse sidebar |
| 5 Model Performance | |

**New screens:**
- **Evaluation and Validation** (`#/evaluation`): the full research results. It shares `researchBody(true)` with stage 5, so the figures cannot drift apart, and adds a per-scenario macro-F1 card. Every figure names its report source.
- **Data Integrity** (`#/integrity`): manifest state, file count and manifest SHA from `GET /status`. It also has a per-file table from `GET /scenarios`: present, bytes, lines and SHA-256.

**Workflow separation.** The Command Center nav has no simulation link. Its intro offers two tiles under "Two workflows, kept apart": research (→ Attack Scenarios) and simulation (→ `#/simulation`).

**Breadcrumb.** It reads `<mode> / <page>`, for example "Command Center / Attack Replay".

**Tab titles.** They follow the same pattern: "Attack Replay · Command Center · CyberStage", "Session Management · CyberStage".

**Keyboard.** The sidebar is a glass rail with three forms:
- on desktop, it collapses to icons with tooltip labels;
- on tablets, it is an icon rail;
- on phones, it is a drawer. The drawer opens from the menu button and closes on Escape or the scrim.

All items are links or buttons in DOM order.

**Command Center replay addition.** A "Go to time (UTC)" field moves τ to a typed time, so a presenter can jump into a multi-day attack window. It only moves τ: it sends no request and never predicts. Bad input is rejected with a format hint. `parseUtc` is unit-tested.

Internal names stay as they were: `judge.js`, `jg-*` classes and the `nsr.judge.sid.v1` key. Renaming them would only churn tests and stored state.

## 5. Animation and glass implementation

**Where glass is used (`theme.css`):**
- **New in Phase 8 (K1): the sidebar**, through a `::before` layer. `backdrop-filter` on the element itself would make it the containing block for fixed descendants and break the drawer. The open mobile drawer uses a denser panel tint `rgb(20 23 28 / 0.86)`.
- Kept from earlier phases:
  - the top bar (G6);
  - menus and popovers (G6);
  - the Command Center footer bar (J1).
- Each was re-tinted by the new palette.

**Not glass, by decision:**
- **Dialogs** stay solid. Phase 7 found that a blurred dialog clipped its own dropdown menu; that fix is kept.
- **Data panels**, tables and timelines stay solid, so their text contrast does not depend on what is behind them.
- **No nested glass.**
- **The Command Center hero** is a gradient tint (accent radial plus graphite linear) with no blur, so the globe shows through it.

**Fallbacks:**
- no `backdrop-filter` support → opaque tints;
- `prefers-reduced-transparency` → opaque surfaces, globe hidden;
- `forced-colors` → system colours, globe hidden.

**Animation.**
- Keyframes animate only `transform` and `opacity`. This is tested.
- Entrance animations are off under reduced motion.
- The simulation's active pipeline nodes get a soft glow, with no infinite animation.
- Severity edges on alerts and event rows are static.
- Every gradient, shadow and blur sits in `theme.css` under an approval note. `app.css` contains none, which is tested.

## 6. Simulation architecture

```
 sim/attack.py  (Python, stdlib only, seed 2040)          offline, run by hand
        │  python sim/attack.py  →  app/sim/attack_simulation.v1.json   (static file, 3 templates)
        ▼
 #/simulation  (app/js/views/simulation.js)               browser only; fetches the static file, nothing else
        │  plays events in simulated time (30× / 60× / 120×, pause, skip, reset)
        ▼
 createMonitor()  (app/js/sim/monitor.js)                 pure JS, 7 readable rules, sees only event fields
        │  rule matches: id, rule, severity, condition, evidence event ids
        ▼
 screen: event monitor · rule matches · rule→stage mapping · timeline lanes · network metadata

 Research workflow (unchanged):  recorded AIT-ADS → API (manifest-verified sessions) → Random Forest → prediction
 The two never meet: the simulation view imports no api.js, and the model never sees a synthetic event.
```

The screen keeps four kinds of information visibly apart, with a legend and distinct marks for each:

| Kind | Where | Look |
|---|---|---|
| Simulated event | "Simulated events" lane, event monitor table | neutral ticks / rows |
| Rule match | "Rule matches" lane and list | amber (suspicious) / red (critical) pins, each with rule id, condition, evidence and "investigate next" |
| Ground truth (simulation script) | "Simulation script" lane | hatched segments labelled with the documented action; tagged GROUND TRUTH |
| ML prediction | pipeline node and panel | violet, hatched, "Not run on simulated events" with the reason, plus a link to a real prediction on recorded data |

A seven-node pipeline lights up as the run progresses:

> Attack simulation → Security events → Event monitoring → Flagged activity → Attack-stage intelligence → Next-action prediction (research data only) → Analyst investigation

The first node shows ready, running, paused or complete.

## 7. attack.py implementation

**Role chosen.** `attack.py` is a deterministic generator of synthetic, labelled events: a data file, not an attack tool. It needs no network, sockets, subprocesses or targets. The brief's safety boundary rules out anything else, and a generator is also what the demo needs: a repeatable stream that judges can watch the monitor flag.

| Property | How it is enforced |
|---|---|
| Stdlib only, no network | `sim/test_attack.py` parses the AST: imports limited to `argparse, json, random, sys, pathlib`; no `socket`, `subprocess`, `os.system`, `urllib`, `requests`, `eval`, `exec` |
| No real addresses | lab `198.51.100.0/24`, attacker `203.0.113.66`, both RFC 5737 documentation ranges; tested on every event |
| Deterministic | fixed seed 2040; `python sim/attack.py --check` compares a regeneration with the committed file (tested) |
| Labelled synthetic | file `notice` begins "SIMULATED DATA"; every event has `origin: "simulation"` |
| No labels on events | events carry no `step`, `stage`, `label` or truth key; ground truth lives only in each template's `script` (tested) |
| Based on documented orders | the three templates' action orders are parsed from `reports/attack_label_mapping.md` §2.1 in the test and must match |

**Templates.** All three are web intrusions into a fictitious WordPress host:

| Template | Order | Modelled on | Events | Simulated time |
|---|---|---|---|---|
| WordPress scan first | network_scans, service_scans, wpscan, dirb, webshell, cracking, reverse_shell, privilege_escalation | fox, harrison, shaw, wardbeck | 325 | 56 min 49 s |
| Directory scan first | same, dirb before wpscan | russellmitchell, santos, wilson | 328 | 57 min 50 s |
| Without password cracking | directory-first without cracking | wheeler | 297 | 46 min 16 s |

**Background traffic.** Employee web, DNS and connections; admin SSH; and one legitimate admin `sudo` to root. The benign stream must raise zero rule matches (tested).

**Cracking.** It is offline, so the lab records nothing during it. That mirrors the real scenarios, where cracking leaves few victim-side traces. No rule claims to see it.

**Payloads.** Web-shell commands appear as `cmd=<redacted>`; reverse-shell commands are short descriptive strings. Nothing in the file is executable.

**Files:**
- `sim/attack.py` (227 lines);
- `sim/test_attack.py` (6 tests);
- `app/sim/attack_simulation.v1.json` (≈ 266 KB, generated).

## 8. Detection and event-flagging methodology

The monitor (`app/js/sim/monitor.js`) is a transparent rule engine, not a trained model.
- It reads only an event's observable fields: kind, source, destination, port, HTTP path, status, user agent and account names.
- It never reads the script windows. Removing them from the input changes no alert (tested), and the source contains no `.script`, `.step`, `.t0` or `.t1` access (tested).
- Windows are 60 s.
- After an alert, the same rule and key stay quiet for 10 min, so one burst does not flood the list.

| Rule | Name | Severity | Condition | Designed to surface |
|---|---|---|---|---|
| SIM-R1 | Host sweep | suspicious | one source → ≥ 10 different hosts within 60 s | network_scans |
| SIM-R2 | Port and service scan | suspicious | one source → ≥ 15 ports on one host within 60 s | service_scans |
| SIM-R3 | WordPress scanner | suspicious | HTTP User-Agent names WPScan | wpscan |
| SIM-R4 | Web path enumeration | suspicious | ≥ 20 HTTP 404 to one source within 60 s | dirb |
| SIM-R5 | Script run from an upload folder | critical | `.php` under `/wp-content/uploads/` returns 200 | webshell |
| SIM-R6 | Outbound shell from the web server | critical | `www-data` starts a shell and the same host connects outside the lab within 60 s | reverse_shell |
| SIM-R7 | Service account escalates to root | critical | `su` www-data → user, then that user `sudo` → root within 15 min | privilege_escalation |

**What each alert shows:**
- the rule;
- the exact condition;
- the numbers that met it;
- the evidence event ids, which are highlighted in the event table;
- an "investigate next" action for the analyst.

**Stage mapping.** The stage beside a rule comes from the documented action → stage table (`attack_label_mapping.md` §2) and is labelled "rule mapping". It is never shown as a model output.

**What the tests establish, and only this:**
- On all three templates, the first alert for each step falls inside that step's window.
- Cracking raises no alert.
- No alert falls outside the attack.
- The benign stream raises none.
- Streaming equals batch.

Observed on "WordPress scan first": R1 at 5:24, R2 at 9:08, R3 at 15:05, R4 at 20:53, R5 at 27:02, R5 again at 42:29 (the shell is reused), R6 at 42:31, R7 at 47:42. That is 8 matches.

**What is not claimed.** The rules were written for this simulation, by the same hand that wrote the generator. The tests show the two agree; they say nothing about real traffic. No detection rate, false-positive rate or accuracy is claimed, and the UI says "Transparent rules, not validated detection".

## 9. ML compatibility assessment

**Question:** can the research model legitimately consume the simulator's output?

**Answer: no. Two separate workflows are kept.**

1. **Vocabulary circularity.** The model's inputs are causal window counts and recency over the real AIT-ADS alert types (Wazuh rule ids, AMiner detector types, Suricata signatures) learned inside each fold.
   - Feeding it synthetic events would need a hand-written mapping from synthetic event kinds to those alert types.
   - Whoever writes that mapping decides what the model sees. Its "prediction" would then measure the mapping, not the model.
2. **The API serves only manifest-verified sessions.** Predictions run only on sessions built from SHA-256-verified recorded files.
   - Accepting synthetic input means changing the protected API and its integrity guarantee.
   - The brief says to document such a change, not make it.
3. **Scientific rules (CLAUDE.md).** Do not invent attack events; never present synthetic data as AIT-ADS. A model output on synthetic input shown next to the real results would blur exactly that line.

**What the screen does instead.**
- The "Next-action prediction" node and panel say "Not run on simulated events", with these reasons.
- They link to stage 2 of the Command Center for a real prediction on recorded data.
- Tests prove the separation: the simulation view imports no `api.js` and fetches only its static file, and a Chrome check counts zero API requests during a full run.

**If this were ever wanted:** a separate, documented study would generate synthetic alerts in the AIT-ADS vocabulary and report its results separately, never pooled. It would need explicit approval and is out of scope.

## 10. Research workflow preservation

The research and prediction workflow is unchanged in behaviour:
- **Command Center stages:** scenario cards from `GET /scenarios`, then Replay with τ, then one explicit `POST …/predictions {tau}`, then the explanation and the results.
- **Workspace screens:** Overview, Sessions, Replay and Model.

Changes are names, glass and layout, the Go-to-time field, and two new read-only screens (Evaluation, Integrity).

| Check | Result |
|---|---|
| Model, dataset, API code | untouched (§15) |
| Predictions only on explicit request | unchanged; Go-to-time and τ moves send nothing (Chrome check) |
| Figures | Evaluation and stage 5 render the same `researchBody` from the report-sourced model card |
| S5 Replay, S6 Model, S7 refinement regressions | pass (§12): 58/58 (Tab budget adapted), 43/43, 43/43 |

## 11. Screenshots

Folder: `reports/phase8_command_platform_screens/`.

- `before/`: the matching Phase 7 "after" set, copied unchanged.
- `after/`: the same screens recaptured on Phase 8, in fixture mode, with the same names.
- New screens appear only in `after/`.

**Contents:**
- `after/`: 92 screens.
- `before/`: 72 screens, the Phase 7 counterparts of the `after/` screens with the same names.
- The 20 screens without a counterpart are new.

**Capture.** Captured with a copy of the Phase 7 capture script, with only `#/judge` renamed to `#/command`, plus the new jobs. Every capture had 0 px horizontal overflow and no console error.

| Group | Screens |
|---|---|
| Command Center stages (were Judge Mode) | `intro_*`, `scenario_*`, `scenario_new_*`, `replay_*`, `replay_predicted_*`, `replay_nosession_*`, `explain_*`, `explain_empty_*`, `results_*`: dark at 1440/1024/768/390, light at 1440/390 |
| Investigation Workspace (were Analyst Mode; file names keep `analyst_` so pairs match) | `analyst_overview_*`, `analyst_sessions_*`, `analyst_replay_*`, `analyst_model_*`, `analyst_settings_*`: dark and light at 1440/390 |
| States and navigation | `intro_loading_dark_1440`, `scenario_unreachable_dark_1440`, `replay_unreachable_dark_1440`, `sidebar_collapsed_judge_dark_1440`, `rail_judge_dark_1024`, `drawer_judge_dark_390`, `drawer_analyst_dark_390`, `drawer_judge_light_768` |
| New in Phase 8 (after only) | `simulation_*` (before a run), `simulation_done_*` (after Skip to end; dark 1440/1024/768/390, light 1440/390), `evaluation_*`, `integrity_*` (dark and light, 1440/390), `globe_off_intro_dark_1440` (Settings → Background: Off), `drawer_workspace_light_390` |

**Suggested pairs for a quick look:**
- `intro_dark_1440`: the new palette, glass sidebar and globe behind the hero;
- `analyst_overview_dark_1440`: the Workspace with renamed groups;
- `simulation_done_dark_1440`: the four kinds of information side by side.

## 12. Test results

| Suite | Result | Notes |
|---|---|---|
| JS unit (`node --test app/test/*.test.mjs`) | **99 / 99** | new: `sim.test.mjs` (12, incl. a regression guard for the pipeline-state fix), `globe.test.mjs` (5); updated: `shell`, `judge`, `theme` (§ below) |
| Simulator (`pytest -q sim`) | **6 / 6** | `--check`: file up to date |
| Research (`pytest -q tests`, run alone), first run, superseded by §18.1 (949/949) | **948 passed, 1 failed** (570 s); the failure is environmental (below) and the test passes when rerun alone (1 passed, 36 s) | |
| Phase 8 Chrome checks (fixture mode) | **19 / 19** (21 / 21 after the final-verification additions, §18) | listed below |
| Route sweep: 13 routes × 4 widths × 2 themes | **104 pages, 0 problems** | no overflow, exactly one globe canvas, an `h1`, no console error |
| Phase 7 checks, adapted copy | **54 / 54** | only names changed: `judge→command`, `analyst→workspace`, crumb and title text, the last stage's link `#/overview → #/evaluation` |
| S3 Overview, adapted copy | **31 / 33** | the 2 failures are the stale "Replay predicts on open" checks, failing since Phase 6 S5 removed predict-on-open (recorded in the S7/S8 and Phase 7 reports) |
| S4 Sessions, adapted copy | **62 / 62** | title text and Tab budget (14 → 20) |
| S5 Replay, adapted copy | **58 / 58** | Tab budget 18 → 24; unadapted: 57/58, order correct but cut off by the budget |
| S6 Model | **43 / 43** | unchanged script |
| S7 refinement | **43 / 43** | unchanged script |

**The research-suite failure.** `tests/test_phase3d.py::test_pilot_run_preserves_every_frozen_file_and_writes_only_results_phase3d` snapshots the size and mtime of every file in the repo, runs a 35 s pilot, and requires the snapshot to be unchanged.

During the full run, the live API server (port 8000, left running as required) appended to its git-ignored audit log `logs/backend_audit.jsonl` at 10:58 UTC. Those entries were read-only `GET /scenarios`, `/model` and `/sessions` requests.

They did not come from the Phase 8 scripts:
- all of them use `?fixtures=1`;
- none was running at the time;
- fixture mode makes zero requests to port 8000 (Chrome check).

*Unverified inference:* the pattern, `GET /sessions` every 15 s plus occasional page loads, matches an app tab left open in live mode on the Sessions screen.

The test passes alone. A clean full run needs the live tab closed (or the API idle) for those 10 minutes.

**Unadapted Phase 7 / S3 / S4 scripts.** The originals fail where Phase 8 renamed things on purpose:
- Phase 7 stops at its first query, `.sn-judge`.
- S3: 23/33. Phase 7 recorded 24/33; the extra failure is the Tab test looking for the old "Overview" label within 16 Tabs.
- S4: 55/62. The failures are the six "Sessions · CyberStage" titles, now "Session Management · CyberStage", plus the Tab budget.

The adapted copies change only those literals; diffs are 32, 6, 3 and 1 lines.

**Phase 8 Chrome checks (`checks.mjs`, fixture mode):**
1. No hash opens the Command Center at Intelligence Overview, with the correct crumb and title.
2. `#/judge/*` is an alias.
3. The mode switch works both ways.
4. The Workspace nav lists its eight destinations.
5. The Command Center nav has no simulation link.
6. One globe canvas survives 10 route changes with frames rising.
7. No request leaves `127.0.0.1:5173`.
8. A hidden tab draws no frames and resumes when visible.
9. Background Still / Off / Globe behave as specified, and the stored Off setting applies before first paint.
10. `prefers-reduced-motion` gives a static globe.
11. The simulation is labelled synthetic.
12. Start streams events; Skip to end raises all seven rules (8 matches) and "Run again".
13. The ML panel says the model is not run.
14. The simulation makes zero API requests.
15. Regression: the pipeline shows complete / ready / paused, and the template labels are capitalised.
16. Go to time moves τ, rejects bad input and sends no request.
17. Evaluation and Data Integrity render.
18. The 390 px drawer opens, closes on Escape, has no overflow and carries a glass tint.

**Test-file changes, each for an intended behaviour change:**
- `shell.test.mjs`: default route `command`; new titles; the `#/judge` alias; `modeOf`.
- `judge.test.mjs`: `parseUtc`.
- `theme.test.mjs`: the approval-note pattern also accepts "Phase 8 approved (K1)". The rule itself is unchanged.

## 13. Performance assessment

Measured with CDP `Performance.getMetrics` on the idle Command Center intro, 10 s per row, fixture mode, headless Chrome 158.

**Method:**
- `busy` is main-thread task time as a share of wall time.
- The baseline is "off": the canvas is hidden and nothing is drawn, which is the Phase 7 condition.
- Same method and environment for every row.

| Width | CPU throttle | Background | fps | Main-thread busy | Script ms/s | ms per frame | JS heap |
|---|---|---|---|---|---|---|---|
| 1440 | 1× | globe | 30 | 7.5 % | 56.2 | 2.52 | 1.4 MB |
| 1440 | 1× | static | 0 | 0 % | 0 | n/a | 1.6 MB |
| 1440 | 1× | off | 0 | 0 % | 0 | n/a | 1.5 MB |
| 390 | 4× | globe | 30 | 3.9 % | 32.6 | 1.31 | 1.9 MB |
| 390 | 4× | static | 0 | 0 % | 0 | n/a | 1.3 MB |
| 390 | 4× | off | 0 | 0 % | 0 | n/a | 1.4 MB |

**Reading:**
- The animated globe costs about 2.5 ms of main-thread time per frame on desktop, against a 33 ms budget at 30 fps. It holds 30 fps under 4× CPU throttling on a phone-sized viewport, where the canvas is smaller and the pixel-ratio cap is lower.
- Still and Off cost nothing at idle.
- It adds no network requests and no dependency; `globe.js` is 185 lines.
- No optimisation was needed, so none was made.

**Not measured:**
- GPU compositing cost of `backdrop-filter` on the sidebar;
- battery;
- real low-end devices;
- Safari.

The simulation ticks every 100 ms and redraws its heavy panels only when the event or alert count changes. It was not profiled separately.

## 14. Security and session-safety verification

| Item | Result |
|---|---|
| Live API sessions touched | **None.** Every browser check and capture ran in fixture mode (`?fixtures=1`); no Phase 8 script listed, created or deleted a session on the live API. The API's audit log does show other traffic today (§12): read-only polling during the work, and session and prediction POSTs at 04:08 UTC, before this phase's testing. This report does not attribute those. |
| Network from the simulation | zero API requests during a full run (Chrome check); one static `GET app/sim/attack_simulation.v1.json` |
| Network from the globe | none; every request in a 10-route session stayed on `127.0.0.1:5173` (Chrome check) |
| `attack.py` | stdlib only; AST-tested import allow-list; no sockets, subprocesses or shell; documentation-only addresses |
| DOM | no `innerHTML`; all new views use `h()` / `replace()` |
| Secrets, raw IPs | none added; synthetic addresses are RFC 5737 |

The session-safety rules (record list, own-id-only, restore) were not exercised because no live test was needed.

## 15. Protected-path verification

| Check | Result |
|---|---|
| `git status --porcelain -- src configs models data results tests scripts docs app/vendor app/fonts` | **0 entries** |
| HEAD | `2205674`, unchanged |
| Staged files | **0** |
| `data/raw/` | not read or written by Phase 8 |
| Random Forest, feature code, API code | untouched |

**New files outside `app/`:** `sim/attack.py` and `sim/test_attack.py`, in a new top-level `sim/` folder, isolated from the research code and importing nothing from it.

**Research workflow edits:** none. The only research-adjacent file read is `reports/attack_label_mapping.md`, which the simulator test parses for the documented action orders and does not change.

## 16. Remaining limitations

1. **Reference image missing.** The identity follows the written brief only.
2. **Safari / WebKit unverified** for Phase 8. `backdrop-filter` (with prefix) and the canvas are standard, but this was not run.
3. **The simulation's rules are unvalidated.** Generator and rules were written together, so agreement is by construction, not evidence. There are no detection metrics, and none are claimed.
4. **The globe is decorative.** It carries no information and is labelled as such. Some viewers may still read the arcs as "attacks"; the intro note and the Settings hint address this.
5. **Sidebar glass layer.** The `::before` glass layer covers the visible sidebar. If the sidebar content ever scrolled, the tint would not move with it. That does not happen at the tested heights.
6. **Heading names (resolved in final verification, §18.2).** The Workspace headings now read "Operational Overview" and "Session Management", matching the nav and breadcrumb. My earlier reason for leaving them, that the change would churn the S3/S4 checks, was wrong: no check asserts those heading texts.
7. **Phase 7 limitations stand:**
   - the model is not a detector;
   - it runs offline on recorded data, with no live ground truth;
   - the default τ can sit outside the attack (Go-to-time helps a presenter but does not fix it);
   - multi-day timelines;
   - stage 5 density.

## 17. Final demonstration readiness

| Question | Answer |
|---|---|
| Visual identity transformed? | **Yes.** New obsidian/graphite palette with one purpose per colour, glass sidebar, Command Center hero, both themes, AA contrast tests passing. The reference image never arrived (§16). |
| Persistent globe? | **Yes.** One canvas, never recreated, 30 fps at about 2.5 ms per frame, pauses when hidden, static under reduced motion, switchable in Settings, hidden under reduced transparency and forced colours. Labelled decorative. |
| Sidebar and modes? | **Yes.** Command Center (5 stages) and Investigation Workspace (Operations / Investigation / Model & evidence, plus Settings). Old `#/judge` links still work. |
| `attack.py` and simulation? | **Yes,** as a deterministic generator of labelled synthetic events with a transparent seven-rule monitor. Simulated event, rule match, ground truth and ML prediction are visibly separate. |
| Model on simulated data? | **No, by design** (§9). The workflows are separate, and tests show they stay separate. |
| Research workflow intact? | **Yes.** Protected paths unchanged; S5/S6/S7 and the adapted Phase 7/S3/S4 checks pass. The only S3 failures are the two stale checks known since Phase 6. |
| Research test suite? | **949 / 949** in the final verification run (§18.1). The earlier 948/949 was caused by live-API log writes during the run. |

**Verdict.**
- **GO** for a rehearsed, presenter-driven demo in Chrome. Suggested path:
  1. Command Center stages 1 → 5, using Go to time to place τ inside the attack.
  2. Switch to the Workspace → Simulation and run "WordPress scan first" at 120×, or Skip to end.
  3. Show a rule match's condition and evidence, then the "Not run on simulated events" panel.
- **NO-GO for unguided judges.** The Phase 7 reasons are unchanged: the default τ, multi-day timelines and stage 5 density.
- **Safari unverified.**

Nothing has been staged or committed. A Git checkpoint is the user's decision after reviewing this report.

---

## 18. Final release verification (2026-12-14)

Requested after the implementation report.

**Scope:**
- no new phase, no redesign;
- no staging, committing or resetting;
- no process stopped;
- no session touched;
- no protected component changed.

### 18.1 Python test issue

**What the failing test monitors.** `tests/test_phase3d.py::test_pilot_run_preserves_every_frozen_file_and_writes_only_results_phase3d` runs a 35 s pilot of `src/experiments/phase3d.py` and asserts three things:

1. **The SHA-256 of the preservation set is unchanged.** The set, `phase3d.PRESERVED`, covers:
   - `models/rf_recency_v1/`;
   - `data/raw/ait_ads/labels.csv`;
   - `data/processed/alerts/`;
   - `results/phase3/`, `results/phase3b/`, `results/phase3c/`;
   - `configs/*.yaml`.
2. **The size and mtime of every file in the repository are unchanged** (`_snapshot()`). It skips only `.git`, `__pycache__`, `.pytest_cache`, `node_modules` and `results/phase3d/`. This is what failed: git-ignored files such as `logs/backend_audit.jsonl` count too.
3. **The pilot writes exactly the expected files** under `results/phase3d/_pytest_pilot/`.

**Environment found (read-only inspection; nothing stopped or changed):**

| Process | PID | Running since | Role |
|---|---|---|---|
| `python -m src.backend` | 37217 | 2026-12-10 | live API on 127.0.0.1:8000; appends one JSON line per request to `logs/backend_audit.jsonl` |
| `python -m http.server 5173 -d app` | 37219 | 2026-12-10 | static frontend |
| Safari with `--automation` (and its WebKit networking process 39094) | 39077 | 2026-12-10 19:15 | holds open connections to port 5173; no `safaridriver` running. Origin not established, possibly a leftover WebKit automation window from Phase 7. **Not touched.** |
| Google Chrome (user) | 36512 | 2026-12-10 | user's browser; not inspected |

**Who calls the API.** Requests are intermittent:
- page loads (`/status`, `/model`, `/scenarios`, `/sessions`);
- then `GET /sessions` every 15 s, which is the Sessions screen's refresh while its tab is visible;
- with pauses of minutes.

A 40 s sampling of port-8000 connections caught no client during a pause. The audit log records no client address or browser, so the client is **not identified**. Most likely it is a browser tab with the app open in live mode. None of my scripts made these requests: every Phase 8 browser script uses `?fixtures=1`, and none ran during the pytest window.

**Final run.**
- A wrapper waited for 180 s of API-log silence: idle from 11:16:01 UTC, start 11:19:01.
- It ran `pytest -q tests` alone, then compared a full repository snapshot from before and after the run.

| Result | Value |
|---|---|
| **Python suite** | **949 passed, 0 failed**, 40 warnings, 563.8 s (exit 0) |
| Repository files changed during the run (outside `results/phase3d/`) | `logs/backend_audit.jsonl` only |
| API requests during the run | 17 log appends, all `GET /api/v1/sessions` (11:19:14 – 11:25:54 UTC); no POST, DELETE or other write |

**Caveat.** The environment was not fully idle: the unidentified client resumed polling 13 s after the run started. 949/949 passed because none of those appends landed inside the 35 s pilot window. The test is correct and was not modified. It will fail again whenever a live-mode tab polls during that window.

For a guaranteed clean run, close any app tab that is open in live mode (fixture-mode tabs are fine), or pause the API during the run. I did not do either: the brief asks for approval before stopping anything that may be in use.

### 18.2 Workspace terminology

**Findings:**
- `views/overview.js` rendered the heading "Overview" and `views/sessions.js` rendered "Sessions". The nav, breadcrumb and tab titles said "Operational Overview" and "Session Management".
- Search: no JS test and no Chrome or regression script asserts either heading text. S3's Tab check looks for the *nav link* "Operational Overview"; the sweep only requires an `h1`.

**Change (two strings):** the headings now read **"Operational Overview"** and **"Session Management"**. No test was weakened or deleted.

**New regression check (`checks.mjs`):** for both routes, heading = breadcrumb = nav label.

**Not changed, by design:**
- the Replay heading is the scenario name, with an "Attack replay" eyebrow; with no session chosen it reads "Replay";
- the Model heading is the model family, with a "Model intelligence" eyebrow.

Both are content titles, not nav names.

### 18.3 Final visual review

**Method.** All 92 `after/` screenshots were reviewed as labelled contact sheets at full width and at 390 px, against the 72 `before/` counterparts. After the fixes below, 13 screens were recaptured: `analyst_overview_*`, `analyst_sessions_*`, `integrity_*`, `drawer_analyst_dark_390`.

| Area | Assessment |
|---|---|
| Persistent globe | Visible behind the hero at upper right (≥ 900 px) and behind the page top (< 900 px), in both themes; subordinate to the content. Persistence is not visible in a still image; the Chrome check confirms the same canvas across 10 routes with frames rising |
| Motion / Still / Off | Chrome checks: Still draws one frame and stops; Off hides the canvas (`globe_off_intro_dark_1440` shows no globe); reduced motion gives a still frame; a hidden tab stops drawing |
| Sidebar and navigation | Glass rail with grouped Workspace nav and 5-step Command nav; correct active item; collapsed rail (1440), icon rail (1024/768) and drawers (390/768) correct in both themes |
| Themes | Dark and light consistent on every screen; light-theme globe fainter by design (alpha × 0.7) |
| Glass | Sidebar, top bar, menus and Command footer show tint over content; data panels and dialogs solid; no nested glass seen |
| Simulation | Idle and completed states at 1440/1024/768/390 in both themes; legend, pipeline, three lanes, event table and rule cards distinct; no clipping |
| Research screens | Stages 1–5, Replay (predicted, no session, unreachable), Overview, Sessions, Model, Settings, Evaluation and Integrity match the Phase 7 layouts apart from the intended identity and naming changes |
| Responsive | 0 px horizontal overflow on all 104 swept pages and all 92 captures |

**Genuine defects found and fixed (both on the new Data Integrity screen):**
1. **Misaligned file names.** In every scenario group after the first row, the file name sat 4 px left of the first row's. Cause: `.panel.flush table td:first-child` gave card padding to the file cell of rows without the rowspan header. Fix: one rule in `app.css`, `.panel.flush .ig-table tbody td:first-child { padding-left: 12px; }`.
2. **Sideways-scrolling table not keyboard reachable.** At 390 px only Scenario and File are visible and the table scrolls inside its wrapper. The wrapper is now `tabindex="0"`, `role="region"` and labelled "Recorded scenario files (scrolls sideways on narrow screens)".

Both have a Chrome regression check: one x-position for every file cell; the region focusable, with role and label.

**Not defects:**
- `scenario_*_390` and some other full-page captures show the top bar missing or the sticky footer mid-page. These are full-page capture artifacts and are identical in the Phase 7 `before/` images.
- The τ tooltip in `replay_predicted_*` is the focused handle's tooltip after the End key.

**Remaining visual limitation.** At 390 px the Integrity table still hides State, Bytes, Lines and SHA-256 until it is scrolled sideways. The region label says so, but there is no visual cue. A card layout like Sessions would be a redesign and is out of scope.

### 18.4 Final engineering verification

| Check | Result |
|---|---|
| JavaScript unit tests (`node --test app/test/*.test.mjs`) | **99 / 99** |
| Python research suite | **949 / 949** (§18.1) |
| Simulation tests (`pytest -q sim`) | **6 / 6**; `python sim/attack.py --check`: up to date |
| Phase 8 Chrome checks (`checks.mjs`, fixture mode) | **21 / 21** (19 earlier + 2 new regression checks: Integrity alignment and region; heading = breadcrumb = nav) |
| Route sweep, 13 routes × 4 widths × 2 themes | **104 pages, 0 problems** |
| Phase 7 checks (adapted names) | **54 / 54** |
| S3 Overview (adapted) | **31 / 33**; the 2 failures are the stale "Replay predicts on open" checks, known since Phase 6 S5 |
| S4 Sessions (adapted) | **62 / 62** |
| S5 Replay (adapted Tab budget) | **58 / 58** |
| S6 Model / S7 refinement (unchanged) | **43 / 43** / **43 / 43** |
| `agylite verify --browser` | **not run.** Its browser runtime is not installed, and installing needs network and approval (CLAUDE.md). The project's own CDP checks above cover the same evidence: screenshots at 1440/1024/768/390, overflow, console errors and network |

**Git state:**

| Item | State |
|---|---|
| HEAD | `2205674` on `main` |
| Staged | 0 |
| Working tree | 22 modified and 1 deleted (`app/js/ambient.js`): the same files as at the start of this session (Phase 6–8 work), plus 43 untracked paths including all Phase 8 files |
| Destructive git operations | none performed |

**Protected paths.** `git status --porcelain -- src configs models data results tests scripts docs app/vendor app/fonts` gives 0 entries. The Random Forest was not altered or retrained. `results/phase3d/_pytest_pilot` is created and removed by the test itself.

**Session safety:**
- No Phase 8 script or check listed, created, predicted on or deleted a session on the live API. All browser work used fixture mode.
- The only reads of live state were local process and socket inspection (`ps`, `lsof`) and reading `logs/backend_audit.jsonl`.
- The pre-existing sessions shown by the fixture data are fixture records, not live sessions.
- Live sessions owned by the user were not inspected and were not touched.

**Simulation/research separation:**
- `app/js/views/simulation.js` is the only module that references the simulation file. It imports no `api.js` and fetches only its static JSON.
- Nothing under `src/` references the simulator.
- `sim/attack.py` imports only `argparse`, `json`, `random`, `sys` and `pathlib`.
- A full simulation run makes 0 API requests (Chrome check).

### 18.5 Simulation safety assessment

| Risk | Status |
|---|---|
| Real network activity | None possible: no network, socket, subprocess or shell imports (AST-tested allow-list); the generator only writes one JSON file |
| Real addresses or targets | None: lab `198.51.100.0/24`, attacker `203.0.113.66` (RFC 5737 documentation ranges), tested on every event |
| Executable payloads | None: web-shell commands are `cmd=<redacted>`; reverse-shell entries are descriptive strings |
| Synthetic data mistaken for AIT-ADS | Mitigated: "SIMULATED DATA" notice in the file and on screen, `origin: "simulation"` on every event, a SYNTHETIC badge in the nav, and a separate route in the Workspace only |
| Synthetic data reaching the model | Prevented: no code path; the ML panel states "Not run on simulated events" with the reasons (§9) |
| Overclaiming detection | Mitigated: "Transparent rules, not validated detection" on screen; no rates claimed; rules and generator were written together, so their agreement is by construction (§8, §16) |

### 18.6 Remaining known limitations

1. **Live-API polling breaks the research suite.** Its file snapshot fails if a live-mode tab polls during the 35 s pilot (§18.1). The client is unidentified, and an orphaned automation Safari (PID 39077) of unknown origin is running. **Both are yours to close or keep.**
2. **Safari / WebKit unverified** for Phase 8.
3. **Simulation rules unvalidated.** There are no detection metrics, and none are claimed.
4. **The globe is decorative.** Some viewers may still read the arcs as attacks; the on-screen notes address this.
5. **The Integrity table on phones** needs sideways scrolling, with no visual cue (§18.3).
6. **S3's two stale checks** remain in the historical script; the S7 check covers the current behaviour.
7. **Missing reference image.** The visual direction follows the written brief only.
8. **Phase 7 limitations are unchanged:**
   - not a detector;
   - offline recorded data, with no live ground truth;
   - the default τ can sit outside the attack (Go to time helps a presenter);
   - multi-day timelines;
   - stage 5 density.

### 18.7 Recommendation

**GO for a rehearsed, presenter-driven demonstration in Chrome.**
- Every suite passes, apart from the two documented stale S3 checks.
- The research workflow and protected components are unchanged.
- The simulation is isolated and labelled.
- The two visual defects found were fixed.

Before the demo:
- close stray live-mode tabs;
- rehearse the path in §17.

**NO-GO for unguided judges** and for any Safari-based demo, for the reasons above.

Nothing is staged or committed. The Git checkpoint awaits your authorisation.

