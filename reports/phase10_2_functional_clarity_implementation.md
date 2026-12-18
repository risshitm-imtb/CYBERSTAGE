# Phase 10.2: functional repair, simulation experience and clarity (implementation report)

**Verdict: GO.** Every Priority 1 and Priority 2 control was reproduced as broken before the change and works after it. Both checks use real mouse input and verify the effect on state, not just the button. One optional item was skipped (the Cmd+K palette). Two browsers could not be tested (Safari and Firefox, see §9).

Plan: [phase10_2_implementation_plan.md](phase10_2_implementation_plan.md). Screens: [phase10_2_functional_clarity_screens/](phase10_2_functional_clarity_screens/).

## 1. What was broken, and why

### Reproduced before the change

The reproduction script, `repro.mjs`, drives headless Chrome over CDP with real mouse input: press, hold 90 ms, release on the same spot. It then checks the effect on state: did simulated time stop, did the step change, did the slide change.

| Interaction (while playing) | Before: presses ignored | After: presses ignored |
|---|---|---|
| Simulation · Pause | 10 / 10 | 0 / 10 |
| Simulation · Next stage | 10 / 10 | 0 / 10 |
| Presentation · Next | 9 / 10 | 0 / 10 |
| Presentation · Pause | 10 / 10 | 0 / 10 |

### Root causes

1. **Controls were rebuilt on every 100 ms tick (primary cause).**
   - While playing, `draw()` replaced the control buttons, timeline pins, feed rows and journey card. Presentation Mode did the same with its controls and dots.
   - A click needs the press and the release on the same element. Any press longer than the gap to the next tick landed on a node that was then detached, so the browser fired no `click`.
   - Keyboard activation and `element.click()` in tests have no such gap. That is why the Phase 10 tests never saw it.
2. **Presentation "Replay this step" resumed instead of replaying.** It only restarted when the position was at the step's end.
3. **Presentation could start a second interval.** `replay()` set a new timer without clearing the old one.
4. **Dead buttons with no explanation.** *Next event*, *Next stage* and *Next detection* became `disabled` at the end, with no message.
5. **Missing controls.** There was no *Previous step*, *Next step*, *Replay step* or *Restart presentation*.
6. **Pause did not freeze everything.** The detection ripple, a CSS animation, kept running.
7. **Reset was incomplete.** It left the host filter, open feed rows and ripples in place.

### Fixes

- **One playback state.** `app/js/sim/transport.js` is new and pure (no DOM). It returns `{ok, msg}` for every action, so an action with nothing to do always says why.
  - Actions: play, pause and toggle; a tick capped at 1 s of real time; speed (0.5/1/2/4 only); seek; ±10 s; next and previous event; next and previous scripted step; next stage; next detection; replay step; reset; restart.
  - Presentation slides: an intro, one slide per step and a summary.
- **One guarded clock per view.**
  - `startClock()` returns early if a timer exists.
  - Every action goes through `act()`, which starts or stops that one clock to match the transport state.
  - Unmount sets `alive = false` and clears the timer.
  - Measured time advances by real elapsed time, so a slow frame cannot drift the position.
- **Views keep their nodes.** Buttons, timeline, pins, milestones, journey actions and Presentation dots are built once and updated in place.
  - Lists use a keyed helper that only inserts new rows and removes gone ones.
  - Clicks use event delegation, and button children have `pointer-events: none`.
  - The feed and detection lists hold still while the pointer is over them; playback continues and a note says so.
- **Pause freezes the scene.** The SVG gets a `paused` class that sets `animation-play-state: paused`. Ripples are only created while playing.
- **Reset clears everything.** It clears the selection, host filter, open rows and ripples, then seeks to 0.
- **Presentation rebuilt on the same transport.**
  - Next and Previous move exactly one slide.
  - A held arrow key moves one slide; autorepeat is ignored.
  - Replay restarts the step from its start.
  - Every action flashes a spoken (`aria-live`) message.

## 2. Control test results (real browser, fixture mode)

`interact.mjs` drives the real page with real pointer or touch input and checks state after every action. It ran in three configurations:

| Configuration | Result |
|---|---|
| 1440 px desktop | **56 / 56** |
| 390 px touch | **56 / 56** |
| 1440 px, reduced motion | **52 / 52** (4 ripple checks do not apply) |

The 1440 px run verified, among other things:

**Playback**
- Start, then Pause: time and events frozen for 1.2 s.
- Resume continues from the same position.
- Next event, Next step ×2, then Previous step goes back exactly one step (521 → 300).
- Reset: t = 0, no events, no matches, no selection, no ripples.

**Rapid input**
- 10 real presses while playing for each of Pause, Next stage, Next step, Next detection, Previous step and Replay step: **0 / 10 ignored** in every case.
- 6 rapid Next-step presses land exactly on step 6.
- 20 rapid Play/Pause presses end paused, with no orphan clock.

**Speed**
- Measured 15.0, 30.0, 60.0 and 120.0 simulated seconds per real second at 0.5×, 1×, 2× and 4×.

**Pause, reset and the end of the run**
- A detection ripple caught mid-animation is frozen by Pause, and Reset removes it.
- At the end of the run it stops by itself and says "End of the run at 00:56:49. Press Play to watch it again."
- Next event and Next detection then explain that nothing remains, and the position does not move.

**Selection and the Attack Journey**
- A feed click pauses playback, selects the row and moves the position to its time.
- The guide explains that event with the 7 questions, and the host and arc are highlighted.
- Resume clears the selection.
- A milestone click seeks to its step. Later steps read "Planned in the script"; none is shown as done.

**Keyboard**
- Space toggles, N jumps to the next stage, D to the next detection.

**Navigation**
- Navigating away and back ×3 stops playback and keeps the position.
- After returning, the measured rate is exactly 30 s/s at 1×, so only one clock is running.

**Presentation Mode**
- Next, ×4 rapid Next, Previous ×2, a held → (8 autorepeats → one slide) and ←.
- Pause freezes the clock; Resume continues.
- Replay step goes back to the step start; Space pauses; Restart returns to the introduction.
- First and last slide messages, dot navigation and Escape all work.

Pure unit tests in `app/test/transport.test.mjs` (8) cover the same sequence without a browser. Among other things, they check that any random run of actions leaves exactly the state a fresh seek to that time would give.

## 3. Simulation redesign (P3)

**Who attacks whom.**
- The attacker node is drawn and tagged apart from the lab.
- The web server is labelled "Web server · the target".
- Arcs run from source to destination.
- The scene note says "A mark is not a compromise."
- For a step touching more than 4 hosts, the guide says "N lab machines … Reaching a machine is not breaking into it."

**State-driven activity marks.** Each mark comes from the attacker's events in the last 60 simulated seconds. All of them freeze on Pause.

| Mark | What it shows |
|---|---|
| Scan sweep | A probe ring on each host recently probed |
| Service indicators | One dot per distinct port touched, up to 12 |
| Directory inspection | A badge counting web requests |
| Rule match | A ripple on the host its evidence touches |

**The guide.** It answers the brief's seven questions for the current moment, or for a selected event:
1. What is happening?
2. What is the attacker trying to achieve?
3. Which system is involved?
4. What did the monitoring system observe?
5. Was it detected?
6. Why does it matter?
7. What happens next in the script?

Technical details sit in a collapsible section that stays open across redraws.

**ATTACK JOURNEY** replaces "Attack progression". It shows numbered milestones, each with:
- a status: Done, Now, or Planned in the script;
- a title and a plain goal;
- the systems involved;
- whether a rule caught it.

Clicking a milestone seeks to its start.

**Event feed.** Each row shows:
- a human title built only from observable fields (for example "WordPress scanner request");
- source → destination and sensor;
- an Attacker tag;
- detection status and severity;
- time.

Clicking a row selects it and syncs the whole screen. The scene stays the largest element on the page.

## 4. The three exercises (P4), as written from `app/sim/attack_simulation.v1.json`

| | A · WordPress scan first | B · Directory scan first | C · Without password cracking |
|---|---|---|---|
| Steps | 8 | 8 | 7 |
| Duration | 56:49 | 57:50 | 46:16 |
| Rule matches | 8 | 8 | 7 |
| Rules matched | the same 7 (R1–R7) | the same 7 | the same 7 |
| Scan order | WordPress scan before hidden-page search | hidden-page search first | hidden-page search first |
| Password cracking | yes | yes | **omitted** |

**What each exercise shows**
- **A** shows the full intrusion in its most common recorded order. You learn how reconnaissance narrows down to one weak plugin, and why offline password cracking leaves no trace a rule could catch.
- **B** is the same intrusion with the two web scans swapped. The same rules match in a different order: the order of evidence is part of the story.
- **C** is a shorter intrusion. After the break-in the attacker goes straight to a reverse shell, then to administrator rights.

**What C leaves out (stated explicitly on the card).** Exercise C omits offline password cracking.
- The script's privilege-escalation note still says the user switch uses a cracked password. The card therefore says the exercise does not show how that password was obtained.
- The same seven rules still match, because cracking was invisible to the rules in A and B too.

**Each card shows:**
- the letter;
- the path, with the skipped step drawn as skipped;
- the facts: start, first target (sim-web-01), stages, systems involved ("Host discovery checks 13 lab machines; every later step involves only sim-web-01 (web server).") and rule matches;
- what differs and what to learn;
- "Start exercise" and "Follow it as a story".

`app/test/phase10_2.test.mjs` checks every one of these claims against the template file, including the scan order, which exercise omits cracking, the 7 rules, the cracked-password note, and that C is the shortest.

## 5. Explanations added to the other pages

**Navigation rail (P5).**
- It is built from one `NAV` list with three groups. The tests check all nine names and descriptions word for word:
  - OPERATIONS: Attack Simulation, Attack Story, Investigations, Evidence Explorer;
  - INTELLIGENCE: Intelligence, Incident Dossiers;
  - SYSTEM: System Overview, Data Integrity, Settings.
- Expanded by default (272 px). Collapsed, it is a 64 px icon rail whose tooltips give name and description.
- The preference is "auto", "expanded" or "collapsed", remembered in `nsr.nav.v1`. It is applied before first paint by `theme-init.js`, so there is no flash. "Auto" collapses at ≤1100 px.
- Every route marks exactly one entry. Tab subpages mark their parent with `aria-current="true"`.
- The mobile sheet lists names and descriptions.

**Investigations (P6).**
- The intro uses the brief's wording verbatim.
- A "Recorded attack data" tag is on the page.
- The 10-step "What happens when you investigate" walkthrough has been added.
- A limitation box: the API gives counts of alerts per detector (Wazuh, Suricata, AMiner) in each time bin, not every individual original alert.

**Intelligence (P7).**
- A five-stage pipeline: recorded activity → feature extraction → Random Forest (500 trees) → next action → next new stage. Each stage has technical details:
  - windows of 10/60/300/900 s over 10 s bins;
  - recency `max(0, 7200 − seconds since last)`;
  - UNK below 2 training scenarios;
  - next stage = the first later step with a different stage, or END.
- "The model in ten questions" covers inputs, counts, types, detectors, recency, cutoff, next action, next new stage, vote share (never called a probability) and limits.
- The LOSO text is verbatim.
- No result value changed.

**System Overview (P8).**
- The lead says it covers CyberStage itself and "does not report attacks or detections".
- An overall status card is followed by Server health, Dataset readiness, Model readiness, Investigation sessions and Available actions.
- Technical details are collapsed.

**Data Integrity (P9).**
- The intro is verbatim.
- Three numbered cards separate the trusted manifest, the check when a session loads, and what this page shows ("Opening this page does not check any file again").
- SHA-256 is explained as a fingerprint.
- Counts shown: recorded scenarios, expected scenario files, files present, scenarios verified at session load, and mismatches reported.

## 6. Responsive, accessibility, performance

**Route sweep.** 20 routes × 320/390/768/1024/1440, in both the dark and light theme.
- Checks: exactly one `h1`, no horizontal overflow, no exceptions, exactly one current rail entry, and real content.
- Result: **100 / 100** in each theme.
- The first run found 5 overflows at 320/390, all pre-existing nowrap labels: the "Investigate this run" buttons, the Evidence session links, the exercise grid's 320 px minimum column and the 390 px header controls. Fixed in CSS, then re-run.

**Accessibility (13 routes).**
- 0 unnamed controls, 0 duplicate IDs, 0 heading-level skips; `main` and a labelled `nav` on every page.
- Focus is visible for 12 Tab stops on 8 routes at 1440 and 390. Scene hosts use a 32 px dashed accent ring.
- Target size (WCAG 2.2, 2.5.8): the System Overview links were 20 px tall and are now 24 px. The dotted-underline help buttons look 20 px but have a 44 px hit area through `::after`.
- Every status message is announced through `aria-live`.

**Found while reviewing the light-theme screenshots.** In the *expanded* rail, "Presentation Mode" and "Technical view" carried the collapsed flyout's shadow and surface. The cause was a `theme.css` selector (`.rail-foot .rtext`) without the collapsed prefix.
- Reproduced in the browser: with the new rule deleted, the foot labels compute a `rgba(15, 23, 42, 0.14)` shadow; with it, none.
- Fixed in `app.css` by setting the shadow's variable (`--elev-overlay: none`). The shadow itself still lives only in `theme.css`, as the effects-policy test requires.
- A regression check was added to `navtest.mjs`.

**Globe and playback performance (P11).** Measured at 1440×900 with the globe on; the globe code is unchanged.

| State | fps | p95 frame | Long tasks |
|---|---|---|---|
| Idle | 60 | 16.8 ms | 0 |
| Playing 1× | 60 | 16.7 ms | 0 |
| Playing 4× | 60 | 16.7 ms | 0 |
| Paused | 60 | 16.7 ms | 0 |

The DOM holds about 2,700 nodes, with the feed capped at 30 rows.

## 7. Tests

| Suite | Kind | Result |
|---|---|---|
| `node --test test/*.test.mjs` (app) | fixture / pure | **131 / 131** |
| of which new in 10.2 | `transport` 8, `phase10_2` 4, `shell` 3 | pass |
| pytest `tests/` (research + API), run after 3 min of API silence | Python | **949 passed**, 0 failed (9 min 14 s); no API audit-log growth during the run |
| `repro.mjs` (before → after) | real browser, fixture | 39/40 ignored → 0/40 |
| `interact.mjs` 1440 / 390 touch / reduced motion | real browser, fixture | 56/56 · 56/56 · 52/52 |
| `navtest.mjs` (rail) | real browser, fixture | 10 / 10 |
| `sweep.mjs` dark / light | real browser, fixture | 100/100 · 100/100 (light re-run at 320 and 1440 after the last CSS change: 40/40) |

The browser scripts (`repro.mjs`, `interact.mjs`, `navtest.mjs`, `sweep.mjs`, `a11y.mjs`, `a11y2.mjs`, `perf.mjs`, `shots.mjs`) are session tooling in `/private/tmp/claude-502/s/370332859097/scratchpad/p102/`, not part of the repository. The repository tests are the `app/test/*.test.mjs` files and `tests/`.

**Live checks.**
- Read-only `GET /sessions` before and after: `[]` both times.
- No session was created, selected or deleted in this phase.
- Every browser test used `?fixtures=1`, so nothing was sent to the API or the research model.

**Tests changed rather than added.** Old regex tests in `sim.test`, `shell.test` and the theme T1 check described the old rebuilt-every-tick structure. They were rewritten to the new structure with the same intent; none was deleted.

## 8. Git status and safety

- `HEAD` is still `2205674`. Nothing was staged, committed, stashed, reset or cleaned.
- Protected paths have **0 changes**: `src configs models data results tests scripts docs app/vendor app/fonts app/test/fixtures app/js/model/timeline.js`.
- No model, label, preprocessing, feature or evaluation change was made.
- Simulated events never reach the research model. The `sim.test` check for this still passes.
- Servers pid 37217 (API) and pid 37219 (static) were not touched.
- Nothing was installed.

## 9. Limitations

- **Browsers.** Only Chrome (headless, CDP) was tested.
  - Safari needs "Allow remote automation" turned on, which is a settings change the brief does not allow.
  - Firefox is not installed. **NOT TESTED** in both.
- **Cmd+K palette.** It was optional in the brief and was not built.
- **Touch: a live row can move before the finger lands.** During playback a new feed row can arrive between seeing a row and tapping it.
  - The list holds still while the pointer is over it, but a touch has no hover phase.
  - The tapped row is always the one selected, and the position always syncs to it. It may just be the neighbour of the row aimed at. Pausing first avoids this.
- **Space right after a tap.** On mobile, a hardware Space pressed less than about 50 ms after a tap can arrive before the tap's click, so the click wins. This is a test-timing artefact; the test uses a 300 ms gap.
- **Screenshots** are fixture data. The "before" set is the Phase 10.1 final set, captured before any 10.2 change.

## 10. Screens

Everything below is in `phase10_2_functional_clarity_screens/`, captured from fixture data.

| Folder | Contents |
|---|---|
| `before/` | the Phase 10.1 final set: simulation, step 4, exercises, library, model, overview, integrity, presentation, mobile |
| `after/` | 12 desktop screens in the dark theme (start, mid-run, selected event, story, exercises, investigations, model, overview, integrity, presentation, evidence, prediction) and 7 in the light theme |
| `sidebar/` | expanded and collapsed at 1440, expanded in the light theme, a short (768 px tall) screen, auto-collapsed at 1024, and the mobile menu at 390 |
| `responsive/` | mid-run simulation, exercises, investigations, overview and presentation at 320, 390, 768 and 1024 |

## 11. Acceptance matrix

| # | Requirement | Status | Evidence |
|---|---|---|---|
| P1.1 | Start / Pause / Resume change real state | PASS | interact 1440 & 390: time frozen 1.2 s; resume from the same t |
| P1.2 | Previous / Next scripted step exact | PASS | 521→300; 6 rapid presses → step 6; transport test |
| P1.3 | Step forward / back (10 s) | PASS | 300→310 after +10, +10, −10 |
| P1.4 | Next event, stage, detection, with a message when none remains | PASS | "No rule match remains after 00:56:49."; transport test |
| P1.5 | Replay (step and run) and Reset | PASS | Reset → t=0, no events, selection or ripples; Play again from 0 |
| P1.6 | Speeds 0.5/1/2/4 | PASS | measured 15/30/60/120 s/s |
| P1.7 | One synchronised state (scene, clock, journey, feed, markers, selection, stage, controls) | PASS | feed click syncs t, guide, host and arc; milestone seek; random-action test equals a fresh seek |
| P1.8 | Pause freezes all time-dependent visuals | PASS | ripple frozen mid-animation; `paused` class |
| P1.9 | No duplicate timers or stale handlers; rapid clicks; navigate away and back | PASS | 0/10 ignored ×6 controls; 20× Play/Pause; 30 s/s after 3 returns |
| P2.1 | Presentation Next/Previous move exactly one step | PASS | 4 rapid Next → slide 5; held key → one slide |
| P2.2 | Pause, Resume, Replay step, Restart | PASS | clock frozen; replay from 00:15:04; restart → intro |
| P2.3 | Keyboard and Escape; visual feedback | PASS | ←/→/Space/Home/R/Escape; flashing `aria-live` message |
| P3.1 | Attacker distinct, web server the target, no implied compromise | PASS | scene labels; "A mark is not a compromise"; screenshot `after/desktop_02` |
| P3.2 | State-driven animations, none after Pause | PASS | probe, ports, inspection and ripple from the last 60 s; frozen on Pause |
| P3.3 | 7-question explanations with expandable details | PASS | `phase10_2` test; interact check on a selected event |
| P3.4 | ATTACK JOURNEY milestones; click seeks; planned never shown as done | PASS | interact: t=1585 on milestone 5; status check |
| P3.5 | Event feed: title, explanation, time, system, detection, severity; click syncs | PASS | interact feed checks; screenshot `after/desktop_03` |
| P4 | Three exercises explained from templates; C's omission stated | PASS | `phase10_2` test against the JSON; `after/desktop_05_exercises` |
| P5.1 | Rail groups, names, descriptions per brief | PASS | `shell` test (verbatim); navtest |
| P5.2 | Expanded default; collapsed icons with tooltips; remembered; active indicator; stable layout | PASS | navtest 10/10; `sidebar/` screens |
| P5.3 | Mobile sheet with names and descriptions | PASS | `sidebar/mobile_menu_390` |
| P5.4 | Cmd+K palette (optional) | NOT TESTED | not built (optional) |
| P6 | Investigations intro verbatim, 10 steps, recorded vs simulated, evidence limit | PASS | `phase10_2` test; `after/desktop_06` |
| P7 | Intelligence pipeline, ten questions, vote share, LOSO verbatim, results unchanged | PASS | `phase10_2` test; protected paths unchanged; `after/desktop_07` |
| P8 | System Overview categories, overall status, "not attacks" | PASS | `phase10_2` test; `after/desktop_08` |
| P9 | Data Integrity intro verbatim; fingerprint; three-part distinction; counts; no re-verify claim | PASS | `phase10_2` test; `after/desktop_09` |
| P10 | UI refinement | PASS | screenshots reviewed at every width; overflow, target-size and rail-shadow fixes (§6); spacing of the clarity pages |
| P11 | Globe preserved; smooth during playback | PASS | globe code unchanged; 60 fps, 0 long tasks |
| P12 | Responsive 320/390/768/1024/1440 | PASS | sweep 100/100 in each theme; `responsive/` screens |
| P13.1 | Interaction sequence tests | PASS | interact 56/56 · 56/56 · 52/52; transport 8 |
| P13.2 | JS, pytest, routes | PASS | JS 131/131; pytest 949 passed; sweep |
| P13.3 | Accessibility | PASS | names, IDs, headings, focus and target size (§6) |
| P13.4 | Safe live checks | PASS | read-only GET; session list `[]` before and after |
| P13.5 | Chrome | PASS | all browser runs |
| P13.6 | Safari / Firefox | NOT TESTED | Safari needs a settings change (not allowed); Firefox not installed |
| P17 | Report and screens (before/after, sidebar, responsive, dark/light) | PASS | this file; screens folder |
| R1 | Every fixed issue reproduced before and verified after | PASS | §1 table |
| R4 | Fixture tests kept apart from live tests | PASS | §7 |
| R5 | Phase 10 / 10.1 regression | PASS | all earlier JS tests still pass; pytest |
| — | No commit, push, reset or clean | PASS | §8 |
