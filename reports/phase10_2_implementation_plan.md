# Phase 10.2: implementation plan (functional repair, clarity, simulation experience)

Date: 2026-12-18. Scope: the Phase 10.2 brief. Inputs:
- the Phase 10 and 10.1 reports;
- a fresh read of `app/js/views/simulation.js`, `views/present.js`, `sim/player.js`, `sim/scene.js`, `shell.js`, `routes.js` and `index.html`;
- the simulation file `app/sim/attack_simulation.v1.json`.

## 1. Repository state at the start
- `HEAD` is `2205674`. 91 uncommitted entries: Phases 6–10.1, preserved. 0 staged, 0 stashed.
- Protected paths are unchanged: `src configs models data results tests scripts docs app/vendor app/fonts app/test/fixtures app/js/model/timeline.js`.
- API session list `[]`, with two tombstones that predate this phase. Servers: pid 37217 (API) and pid 37219 (static).

## 2. Reproduced failures (before any change)
Script: `scratchpad/p102/repro.mjs`. It drives headless Chrome 159 over CDP with **real mouse input**: press, hold 90 ms like a person, release on the same spot. It checks the effect on state, not the button: whether simulated time stopped, whether the current step changed, whether the slide changed.

| Interaction (while playing) | Presses ignored |
|---|---|
| Simulation · Pause | **10 / 10** |
| Simulation · Next stage | **10 / 10** |
| Presentation · Next | **9 / 10** |
| Presentation · Pause | **10 / 10** |

## 3. Root causes
1. **Controls are rebuilt on every tick (primary).**
   - **The mechanism.** While the simulation plays, a 100 ms interval calls `go()`, which calls `draw()`, which calls `drawControls()`. That function does `replace(el.ctl, …)`, which builds new `<button>` elements every 100 ms. Presentation Mode does the same in its `draw()` (`replace(el.ctl, …)` and `replace(el.dots, …)`).
   - **Why clicks are lost.** A click is a press and a release on the *same* element. A press lasting longer than the time to the next tick lands on a button that is then detached, and the release lands on its replacement. The browser fires no `click`. Keyboard activation (a single `keydown`) and `element.click()` in tests do not have this gap, so Phase 10's tests did not see it.
   - **Where else it applies.** Timeline pins are replaced whenever a rule match arrives. Event-feed rows are replaced whenever an event plays (about 3 per second at 1×). The journey card is replaced on every full redraw, which also collapses any open *Technical details*.
2. **Presentation "Replay this step" resumes instead of replaying.** `replay()` restarts the step only when the position is at the step's end. Pressing it mid-step continues from the current point.
3. **Presentation can start a second interval.** `replay()` assigns `st.timer = setInterval(…)` without clearing an existing one. A replay that starts while a timer still runs would leave two clocks advancing the position.
4. **No message at the end.** *Next event*, *Next stage* and *Next detection* become `disabled` when nothing remains. The user sees a dead button with no explanation.
5. **Missing advertised controls.** There is no *Previous step* or *Next step* (scripted step), no *Replay step*, and no *Restart presentation*. `prevStepTime`, `nextStepTime` and `prevEventTime` exist in `player.js` but are not wired.
6. **Pause does not freeze everything.** The Phase 10.1 detection ripple, a 1.2 s CSS animation, keeps running after Pause.
7. **Reset is incomplete.** Reset leaves the host filter, open feed rows and transient ripples in place.

Ruled out:
- **Router lifecycle.** `main.js` always unmounts before mounting, and `unmount()` stops the interval.
- **Duplicate intervals in the simulation view.** `play()` clears before setting.
- **Speed.** The radio group is built once.

## 4. Fix design
### 4.1 One playback state: `js/sim/transport.js` (new, pure)
A transport wraps the existing player. It has no DOM and no timers.

- **State:**

  ```js
  { P, playing, speed, msg }
  ```

- **Actions** each return `{ ok, msg }`:

  ```js
  play / pause / toggle
  tick(dtMs)                     // advances only while playing; stops at the end
  stepBy(±10 s)
  nextEvent / prevEvent
  nextStep / prevStep            // scripted step
  nextStage
  nextMatch                      // a clear message when none remains
  replayStep                     // back to the current scripted step's start, then play
  reset                          // paused at 0, message cleared
  setSpeed                       // 0.5, 1, 2 or 4 only
  seekTo
  ```

- **Presentation** gets pure deck helpers in the same module:

  ```js
  slide count, clamp, next / previous by exactly one
  each step's replay window
  ```

- **Effect.** Every control, the timeline, the journey, the feed, the scene and Presentation Mode read the same transport, so they cannot disagree. Unit tests drive whole sequences deterministically (§6).

### 4.2 Views keep their nodes
- **Controls.** Built **once** per page. Each update only changes the label, icon, `aria-pressed` and `disabled` in place, so a press always ends on the element it started on.
- **Lists.** Timeline pins and marks use **event delegation** on the persistent timeline element. The event feed reuses one `<li>` per event id: it moves existing nodes and never recreates them. The journey card redraws only when its content changes. Its *Technical details* keep their open state.
- **One clock per view.** The view keeps a single interval, guarded with clear-before-set. It advances by **measured real time**, which avoids drift when a tab is throttled.
- **Pause** freezes simulated time and the scene. It also pauses running ripples (`animation-play-state`). **Reset** clears the position, the selection, the host filter, open rows and ripples.
- **Messages.** A clear message appears for *no further event, step, stage or detection* and at the end of the run. No control is silently dead.

## 5. Experience and clarity work (after the controls are correct)
- **Attack Journey** (renamed from *Attack progression*):
  - a milestone track of the scripted steps with title, plain description, status (done, now, planned in the script), the system involved and its rule matches;
  - clicking a milestone moves to that step's start;
  - planned steps are visibly different and never described as having happened.
- **Event feed:** selecting an event pauses, moves the playback to that event, and highlights its hosts and connection in the scene.
  - The guide shows the event's plain explanation.
  - Identifiers stay under *Technical details*.
- **Scene:**
  - **activity marks** driven only by events that actually played:
    - probe rings on the hosts swept during host discovery;
    - service marks on the scanned server during the service scan;
    - an inspection mark on the web server during the directory and WordPress scans;
  - the attacker's identity is clearer, and the web server is marked as the target;
  - there is no compromise marking beyond what rule matches show, and nothing animates while paused.
- **Exercises:** each card is written from its template and script: name, what it demonstrates, start and first target, stages, what is different, and the learning goal.
  - The *without password cracking* exercise states which step is omitted.
- **Navigation:** an expandable rail with three groups and nine destinations, each showing its name and a one-line description.
  - **Expanded** by default. **Collapsed** shows icons, with tooltips that carry the description.
  - The preference is kept in `nsr.nav.v1` and is set before first paint.
  - The phone sheet lists names with descriptions.
  - No command palette: it is not needed for discoverability and would add a component.
- **Investigations:** a plain introduction (recorded, not a live attack), a ten-step workflow, and an explicit statement of the evidence limitation (counts per time bin, not individual alerts).
- **Intelligence:**
  - a five-stage pipeline: recorded activity → features → Random Forest (500 trees) → next action → next new stage;
  - the existing plain explanations, plus leave-one-scenario-out validation in the brief's words;
  - no result changes.
- **System overview:** the categories server health, dataset readiness, model readiness, investigation sessions and available actions, under an explicit "this is about CyberStage itself, not about attackers".
- **Data integrity:**
  - SHA-256 explained as a fingerprint;
  - three things kept apart: the stored manifest, the check at session load, and what this page shows (no fresh check).
- **Responsive and theme pass:**
  - 320, 390, 768, 1024 and 1440 px, in dark and light;
  - the globe is unchanged apart from performance.

## 6. Testing plan
1. **Unit tests** (`node --test`, new `app/test/transport.test.mjs`): full sequences such as Start → Pause → time frozen → Resume → Next event → Previous step → Reset → Start. Also:
   - end of run;
   - no next event, stage or detection;
   - rapid repeated actions;
   - speed values;
   - Presentation steps exactly one at a time, with clamping;
   - Replay restarting a step.
2. **Browser interaction tests** (headless Chrome, real mouse presses held 90 ms): every control while playing and while paused, checked against state.
   - Navigate away and back, and confirm no second clock.
   - Pause during a detection ripple.
   - Reduced motion.
   - Phone width.
   - The rail expanded and collapsed, its persistence across reload, and keyboard paths.
3. **Regression:**
   - all JS tests;
   - the full Python suite after an idle window;
   - the 100-check route sweep (20 routes × 5 widths);
   - before and after captures in dark and light.
4. **Live API:** only read-only pages. No session is needed for this work. If one is created, the brief's session protocol applies.

## 7. Risks
- **Rebuilding by key** could leave stale content. Mitigation: each reused node is re-rendered when its data changes, and the browser tests check the visible text against the transport state.
- **Navigation rewrite** touches every page's chrome. Mitigation: the route sweep checks one `h1`, no overflow and the active item on every page and width.
- **Research boundaries.** None of this work touches the model, data, labels or results. The simulation stays client-side and never reaches the API.
