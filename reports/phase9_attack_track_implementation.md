# Phase 9: Attack Track implementation

Status: implemented and verified in fixture mode and against the live API. Nothing committed (HEAD `2205674`).
Design reference: `reports/phase9_attack_track_design.md`, `reports/phase9_attack_track_prototype/`.
Screens: `reports/phase9_attack_track_implementation_screens/` (`before/` from the Phase 8 build, `after/` from this one).

## 1. What changed for the user

| Area | Before (Phase 8) | After (Phase 9) |
|---|---|---|
| Command Center | Five stages (Intro, Scenario, Replay, Explain, Results) | Four chapters: **Prediction · Scenarios · Explain · Results** |
| Prediction screen | Answer below the timeline | Answer first: **next action** large, **next new stage** separate in violet, vote share with its caveat; the **Attack Track** directly underneath |
| Timeline | `strip.js` (observed lanes, τ) | `track.js`: glass τ handle, *Observed · model input* / *Hidden after τ · not used* side labels, hatched hidden region, a MODEL OUTPUT band with the prediction line drawn on at τ, loading / unavailable notes inside the track |
| Documented steps | Mixed into the timeline | A separate ladder, dashed, tagged **Reference only**, "never sent to the model", ordinal (no times) |
| Replay | Strip, Predict, results | Same Attack Track with detector rows and the reference row; playback and explicit Predict kept; "Next new stage" tiles; a vote-share definition |
| Simulation | Feed, timeline, hosts table | Adds a **Lab map**: fictitious lab topology (RFC 5737 addresses), arcs for simulated events of the last 90 s, rule-match pins and counts on the evidence hosts, hatched frame and SIMULATED tags |
| Navigation | Collapsible sidebar + top bar + drawer | Fixed 64 px frosted-glass **icon rail** (labels in hover/focus flyouts); phone: an in-flow top bar plus a **More** sheet naming every destination; subtle title line `Command Center / Prediction` |
| Globe | Decorative arcs, nodes, orbit, particles | **Data-reactive**: lit share = share of the attack window observed before τ; violet pulse = a prediction received; amber/red flare = a simulated rule match; dots, rotation and rim are decorative and named so in Settings |
| Route transitions | Blur + fade | No blur. The only added motion is the prediction line draw-on |
| Settings | Layout group with the sidebar preference | Preference removed; Background text describes exactly what the globe shows and what it does not |

## 2. The five decisions, as implemented

1. **Animation.** Route blur removed. The prediction line draws on (`stroke-dashoffset` transition from `@starting-style`, `pathLength=1`) only when a new prediction arrives; stale lines and reduced motion draw without transition.
2. **Globe.** `js/signals.js` defines the only inputs (`observed{share}`, `predicted`, `matched{severity}`, `simulating{on}`, `reset`). Views emit; only `globe.js` listens. `predicted` fires only after an `ok` API prediction; `matched` only inside the simulation's live `tick()` (not on skip); `observed` from τ and the session's `t_first`/`t_last`. The header of `globe.js` lists data vs decoration. No places, hosts, connections or attackers are drawn. Still mode applies changes without motion and skips pulses/flares; Off removes it.
3. **Command Center.** `routes.js` `CHAPTERS` + `CHAPTER_ALIASES` (`intro→prediction`, `replay→prediction`, `scenario→scenarios`). Old links (`#/judge/...`, `#/command/intro`, `#/command/replay`, `#/command/scenario`, unknown chapters) redirect with `history.replaceState`, so Back does not loop.
4. **Sidebar collapse.** Removed from markup, CSS, `prefs.js`, `config.js` (`SIDEBAR_KEY`), `theme-init.js` (`data-sidebar`), Settings and tests. A stored `nsr.sidebar.v1` is ignored (tested).
5. **Title line.** `div.scope`: mode / screen, not interactive, plus the server chip.

## 3. Scientific boundaries

- No change to `src configs models data results tests scripts docs app/vendor app/fonts` (git diff and untracked check empty, §8).
- No API contract change. The Command Center calls only existing endpoints; `api.predict` is called only from the Predict button / Enter on τ.
- Moving τ never predicts: the answer turns **stale** ("τ moved. This answer is for … press Predict for the new τ") and no request is sent (verified live, §6).
- Vote share is always "agreement among the 500 trees, not a calibrated probability and not certainty"; the word *confidence* does not appear in the Command Center (test).
- Next action and next new stage are separate blocks with separate labels everywhere (answer, Explain, Replay tiles).
- Observed (model input), hidden after τ (not used), model output, documented reference steps and simulated events each have their own visual treatment and label. The documented ladder is ordinal and uses `J.sequenceFor`, not the reference overlay (`reference.js` stays imported only by `views/replay.js`, tested).
- Simulation never imports `api.js` or calls predict (test); its data is tagged SIMULATED in the header, the notice, the map and the legend.

## 4. Files

New: `js/signals.js`, `js/components/track.js`, `js/sim/topology.js`, `test/globe.test.mjs` (rewritten for the data globe).
Rewritten: `js/globe.js`, `js/views/judge.js`, `index.html` shell, `js/shell.js`, `js/routes.js`.
Modified: `js/main.js`, `js/views/replay.js`, `js/views/simulation.js`, `js/views/settings.js`, `js/prefs.js`, `js/config.js`, `js/theme-init.js`, `styles/app.css`, `styles/theme.css`, `test/shell.test.mjs`, `test/judge.test.mjs`, `test/replay.test.mjs`, `test/sim.test.mjs`, `test/theme.test.mjs`.
Kept unused: `js/components/strip.js` (holds earlier uncommitted work; `track.js` derives from it). Delete it when those changes are committed.

All files sit inside an already-uncommitted working tree (Phases 6–8); none of that earlier work was reverted.

## 5. Deviations from the design and prototype

| Design / prototype | Implementation | Why |
|---|---|---|
| Floating, fixed chapter capsule | Chapters in the page flow at the top, plus an in-flow prev/next footer | A fixed capsule covered the τ handle and prediction line on phones; the brief forbids that |
| Phone bottom bar | Phone top bar (in flow) + More sheet | Same reason: nothing fixed at the bottom over the track |
| Rail shows only the active mode's items | Rail shows every workspace destination in both modes | "Every destination accessible"; one click from anywhere |
| Ladder with times | Ordinal ladder | Times come from the reference overlay, which is reserved to Replay |
| "Change scenario" in the header | Hidden on phones under 720 px (chooser is still one chapter away and in the empty state) | Space above the answer |
| — | Short phones (≤720 × ≤700): title row visually hidden (kept for screen readers), 2-column answer, smaller track head | Keep answer + track + τ handle on the first screen at 375×667 |
| `strip.js` replaced | Kept, unused | Preserve uncommitted work in that file |

## 6. Verification

### Automated
- JS: `node --test "app/test/*.test.mjs"`: **105 / 105 pass** (new: routes aliases/redirects, rail/sheet reach every route, no sidebar remnants, Command Center order and copy, signals discipline, globe terminator/pulses/flares/layout, lab map geometry, simulation isolation).
- Python: `python -m pytest -q tests`: **949 passed** (§6.4).

### Browser behaviour checks (Chrome headless via CDP, 55 checks, all PASS)
Capabilities; four chapters; old links redirect (`#/judge/replay`, `#/command/intro`, `#/command/replay`, `#/command/scenario`, unknown); τ keyboard (arrows, Shift, Home/End) and pointer; τ moves change the globe's lit share but send no request; Predict makes at most one prediction lookup (fixture file; the live run below confirms one `POST …/predictions` per click); prediction pulse only after an ok answer; slow prediction message after 4 s; prediction error shown in the answer (live errors offer *Try again*); loading, unreachable, internal error, not ready, session expired, session lost on restart, overlay disabled; simulation flares only during live play, never on skip, no API traffic; sheet opens with all 9 destinations, focus moves in, Escape closes it and returns focus; rail width fixed at 64 px with `aria-current`; reduced motion: static globe, no pulses, line without transition; no console errors; no requests outside 127.0.0.1:5173 in fixture mode.

### Layout and contrast
- Horizontal overflow, every screen at 320 and 390 px (phone) and 768 px (tablet): none. Wide tables (Model, Integrity, Replay, Simulation hosts) scroll inside their own containers.
  Fixed during this pass: Results chapter widened the phone page to 505 px (`.jg` grid had no column template, and the footer button label did not fit); Explain widened 320 px pages by 3 px (unbroken file path); rail flyouts could extend a narrow desktop page; Lab map scrolled by 20 px at 768.
- Text contrast scan, both themes: all pairs ≥ 4.5:1. Two scanner reports were artifacts (it measured against the panel, not the actual fill): τ flag 16.7 (dark) / 18.7 (light); lab badges 5.8–10.8.

### 6.4 Python suite
`/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests`, started after 180 s of API audit-log silence: **949 passed**, 40 warnings, 0 failed (9 min 24 s). The audit log did not grow during the run.

### Live API (session-safe)
| Step | Result |
|---|---|
| Session list before | `[]` (0 sessions) |
| Created | `MUzQtRp5.xgZZlgYTWml3kpEXOHwHKg` (fox, held-out `fold:fox`, ready) |
| Command Center, desktop + phone | 1 `POST …/predictions` per Predict click; answer `service_scans` / `Initial access`, vote share 0.964 / 0.974; projection line drawn; globe counted `predicted: 1` |
| τ moved after predicting | Answer stale with the explicit notice; no request |
| Replay, desktop + phone | Same track over 462,020 alerts; Predict at τ → one POST; reference overlay off (server setting) shown as such |
| Console / network | No errors; requests only to `127.0.0.1:5173` and `127.0.0.1:8000/api/v1` |
| Deleted | exactly `MUzQtRp5.xgZZlgYTWml3kpEXOHwHKg` → `closed` |
| Session list after | `[]`: **matches the original** |

No other session was selected or deleted. The running API (pid 37217), static server (pid 37219) and browsers were not touched.

### Browser compatibility
| Browser | Result |
|---|---|
| Chrome (headless, CDP) | Tested: everything above |
| Safari 27.2 | **Not tested.** `safaridriver` refused: "You must enable 'Allow remote automation' in the Developer section of Safari Settings". That is a user setting; not changed. CSS used: prefixed and unprefixed `backdrop-filter`, `:has()`, `@starting-style` (degrades to no animation) |
| Firefox | **Not tested.** Not installed; installing is outside the approved scope |
| Agylite `verify --browser` | Not run: its Playwright/Chromium runtime is not installed (download needs approval). Its checks (1440/768/390 shots, console, failed requests, 390 overflow) are covered by the CDP runs above |

## 7. Screens

`after/desktop` (1440×900), `after/tablet` (768×1024), `after/mobile` (390×844 and 375×667), each dark and light where the screen has both:
- `A0`/`A1` Prediction empty and answered, `A2` Scenarios, `A3` Explain, `A4` Results, `B1` Replay predicted, `B2` rail flyout, `C1` Simulation with the Lab map, `D_*` workspace screens, `N1` phone sheet, `S1`/`S2` unreachable and loading.
- `L1`–`L3` live API (dark only: the `theme=` URL override works only in fixture mode by design).
- `after/states/`: error, slow, expired, lost, not-ready, overlay-disabled and sheet states from the behaviour checks.

## 8. Outstanding issues

1. Safari and Firefox untested (§6). Recommend one manual pass in Safari before the demo.
2. `strip.js` is dead code until the earlier uncommitted work is committed.
3. On phones the Lab map scrolls sideways inside its frame (min 560 px so host names stay legible).
4. The Explain chapter shows "No prediction yet" until a prediction is made in this tab, by design (explanations come only from a real answer).

## 9. GO / NO-GO for the live demo

**GO**, on Chrome, with the API running on 127.0.0.1:8000 and the page served from 127.0.0.1:5173.
Conditional: if the demo machine uses Safari, run the Prediction → Predict → Replay path once by hand first.

## 10. Repository state at completion

- HEAD: `2205674` (unchanged; nothing committed, pushed or tagged).
- Staged files: none.
- Protected paths (`src configs models data results tests scripts docs app/vendor app/fonts`): no modifications, no new files.
- Working tree: the earlier uncommitted Phase 6–8 work plus the Phase 9 files in §4 and this report; nothing reset, cleaned or discarded.
- Sessions: list before `[]`, after `[]`; only the test's own session was created and deleted.
