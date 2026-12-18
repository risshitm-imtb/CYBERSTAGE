# Phase 9: Attack Track design and integration plan

**Status: prototype only.**
- The prototype is in `reports/phase9_attack_track_prototype/`.
- Nothing in `app/`, the backend, the model, the dataset, the research results or any protected path was changed.
- Nothing was staged or committed. HEAD is still `2205674`.
- This report asks for one decision: approve or amend the visual direction. Implementation should start only after that, and §9 lists five rule conflicts that need your decision first.

## 1. What was built

The prototype is a static, clickable page that runs from `file://` (open `index.html`). It makes no network request; this was checked in Chrome.

| Screen | Route | Highest-priority content |
|---|---|---|
| A. Command Center with Attack Track | `#/command/prediction`, plus chapters Scenarios, Explain and Results | The predicted next action (display size) and next new stage (violet), with the Attack Track and τ directly beneath |
| B. Attack Replay | `#/replay` | The track with per-detector lanes, τ playback, Predict, and an inspector holding the answer, inputs before τ and the forest vote |
| C. Attack Simulation | `#/simulation` | The fictitious lab topology, simulated connections drawn as arcs, rule matches pinned to hosts, a match feed and a timeline dock |

**Deliverables:**

| Path | Contents |
|---|---|
| `index.html`, `proto.css`, `track.js`, `globe.js`, `app.js` | The prototype (about 1,160 lines in total, no dependencies) |
| `data/research-data.js` | Real vocabulary, documented orders and results, plus the illustrative attack, labelled as such in the file and on screen |
| `data/sim-data.js` | Generated, read-only, from `app/sim/attack_simulation.v1.json` and `app/js/sim/monitor.js` |
| `screens/desktop/` (18) and `screens/mobile/` (10) | All three screens in dark and light at 1440 × 900 and 390 × 844. Key states: stale prediction, prediction reveal, gap precondition, each chapter, replay playing, rail flyout, globe key, simulation ready, running and complete, the mobile destinations sheet. |
| `screens/contact_sheet_desktop.jpg`, `screens/contact_sheet_mobile.jpg` | Overviews |
| `SPEC.md` | Tokens, component specifications, interactions, integration summary |
| `README.md` | How to open it; what is real, illustrative or simulated |

**Fonts:** Geist and Geist Mono were copied into the prototype's `fonts/` from `app/fonts`; nothing was downloaded and `app/fonts` is unchanged.

## 2. How the direction answers the Phase 8 review

| Phase 8 weakness (`reports/phase8_visual_acceptance_review.md` §3) | Prototype answer |
|---|---|
| 1. Screens open with explanation; the result is buried | The Command Center opens on the answer. "WordPress scan → Initial access" is the largest text on the screen, and the Attack Track sits directly under it. Explanation moved to chapter 3. |
| 2. Generic dashboard kit: cards, pills, uppercase labels, icon tiles | No content cards. Glass is used only on floating layers (rail, inspector, chapters, dock, handle). Identifiers appear in mono in their real form instead of uppercase micro-labels. One data-status label per screen. |
| 3. The globe is wallpaper | The globe reflects application state: its lit share is τ's observed share, a violet pulse marks a prediction, and amber or red flares mark simulated rule matches. It sinks on the Simulation route. A key says what it shows and what is decoration. Its decorative arcs are gone. |
| 4. Navigation duplicated three or four times | One rail of icons with flyout labels. The five-stage sidebar list, mode tabs, collapse control and breadcrumb bar are gone. Command Center progress lives in one chapters capsule that appears only there. |
| 5. Flat visualisations; the strip reads as a chart, not as the question | The Attack Track puts the research question in one picture: stage ladder, observed versus hidden signal around τ, reference-only steps, and a projection from τ to the predicted action and stage (SPEC §3.4). |

## 3. Architecture

### 3.1 Layers (target app)

```
index.html
  canvas#globe ── globe.js (one instance, started once by main.js; state API: setLit, pulse, flare, recede, theme)
  nav.rail ────── shell.js (modes, workspace destinations, theme, Settings, status)
  main#stage ──── routes.js → views/*.js (mount/unmount as today)
  nav.chapters ── shell.js (Command Center only)
views
  judge.js (Command Center chapters) ─┐
  replay.js (Attack Replay) ──────────┼── components/track.js  (AttackTrack: render only)
  model.js / evaluation.js (optional) ┘        ▲
                                               │ the same data contracts strip.js uses today:
                                               │ model/activity.js bins and lane caps, model/timeline.js runs,
                                               │ reference.js overlay, model/prediction.js view
  simulation.js ── components/topology.js + dock  (sim/* engine and monitor unchanged)
```

### 3.2 Principles carried over unchanged

- **DOM safety:** vanilla ES modules, the `h()` helper, no `innerHTML`. The prototype follows this; `shell.test.mjs` S2 DOM safety would pass on it.
- **Routing:** the hash router and fixture mode `?fixtures=1`.
- **Separation of data:** simulation data never reaches research views. The research model never receives simulated events (the pipeline line says "Research model · not connected").
- **Reference overlays:** documented steps come only from the server's overlay switch. AttackTrack draws them; it never derives them.
- **Model inputs:** none of these changes reaches what is sent to the model. Raw IPs, absolute timestamps and labels stay out of the inputs (CLAUDE.md scientific rules); the Explain chapter says so on screen.

### 3.3 AttackTrack contract (new `app/js/components/track.js`)

`AttackTrack(host, { mode, tau, prediction, showRef, lanes, onTau, onPredict })` returns `{ update, focus }`. It replaces `strip.js` as the renderer for Command Center and Replay. **Inputs come from the existing model modules, not from fixtures.**

| Track layer | Source in the app |
|---|---|
| Signal ribbon and lanes | `model/activity.js` (`lanes`, `laneCap` p95 cap, `binInfo`) from GET /activity |
| Observed or hidden | Each bin's relation to τ, as `strip.js` computes it today (before / contains / after) |
| Documented steps | `reference.js`, only when the server's overlay is on |
| Prediction and projection | `model/prediction.js` `predictionView` |
| Model output over time (Replay) | `model/timeline.js` `runAt` / `stageRuns`, drawn as a violet run row (the strip's "Model output" group) |
| Stage ladder | `model/judge.js` `STAGE_OF` and the next-new-stage rule |

**Features of `strip.js` that AttackTrack must keep:**
- bin hover and focus tooltips with exact span, counts and side of τ;
- the three relation labels (`REL`);
- lane order Suricata, Wazuh, AMiner (the adjacency check);
- `onCommit` and `onStep` for the replay queue (`model/queue.js` `latestOnly`);
- `observedOnly` (now `mode: "story"` with the reference off).

The prototype implements only the visual layer. It has no tooltips and no network queue (§10).

## 4. Component mapping: what replaces what

"Kept" means the behaviour and its tests stay; only presentation changes.

| Current | Proposed | Change | Functionality preserved |
|---|---|---|---|
| `app/index.html` `#sidenav` (`.sn-head`, `.sn-mode`, `.sn-steps`, groups, collapse, drawer) | `nav.rail` (SPEC §3.1). Mobile: bottom bar plus "All destinations" sheet. | Replace | Every destination stays one click away (§5). Mode switch kept. Theme and Settings kept. |
| `app/index.html` `.crumbs` bar | The scope line inside each view (SPEC §3.2) | Replace | The screen name stays visible; the `h1` / breadcrumb / nav label agreement becomes scope line / nav label |
| `app/js/shell.js` (crumb, collapse, theme select) | Rail builder. The theme select menu moves into the rail foot flyout, keeping System, Light and Dark. | Replace | `menuKey` and `typeahead` reused unchanged |
| `app/js/routes.js` `JUDGE_STAGES` (5) | `CHAPTERS` (4): prediction, scenarios, explain, results | Change | `#/command/intro` and `#/command/replay` alias to `prediction`. `#/judge/*` still works. Workspace hashes unchanged. |
| `app/js/views/judge.js` (5 stage mounts) | 4 chapter mounts. Intro and replay merge into Prediction (answer first). | Change | `parseUtc`, `span`, `researchBody` and the cited-source text kept |
| `app/js/components/strip.js` | `app/js/components/track.js` | Replace renderer | All data contracts and interactions in §3.3 |
| `app/js/views/replay.js` | Same view; the track in lane mode plus the inspector | Restyle | Session handling, queue, reliability card, timeline run unchanged |
| `app/js/views/simulation.js` | Topology, rule-match pins, feed, dock | Restyle and extend | `sim/*` engine and monitor untouched. Pipeline status semantics (ready, running, paused, complete) kept, including the Phase 8 fix. |
| `app/js/globe.js` | State API (`setLit`, `pulse`, `flare`, `recede`). Decorative arcs removed. Horizon layout. | Change | `fibonacciSphere`, `rotate`, `layout` and the started-once contract kept. Motion, Still and Off preferences kept. |
| `app/js/views/settings.js` "Background" text | Rewritten to describe the three state signals | Change | Same options |
| `app/js/prefs.js` `sidebar` (expanded or collapsed) | Retired: the rail has one width | Remove (needs approval) | A stored value is ignored, never an error |
| `app/styles/theme.css` | Tokens from `proto.css` §tokens. New names `--model`, `--hidden`, `--hatch`, `--glass-*` | Change | Contrast pairs tested by `theme.test.mjs` T-tests, recomputed (SPEC §2.1) |
| `app/styles/app.css`, `components.css` | Rewritten per component | Change | |
| Overview, Sessions, Model, Evaluation, Integrity views | Rail, tokens and scope line only in the first pass | Restyle | Content and behaviour unchanged |

## 5. Navigation: nothing becomes unreachable

| Destination | Today | Prototype / proposed |
|---|---|---|
| Command Center stages 1–5 | Sidebar list, top stage tabs, Next/Back | Chapters capsule (‹ 01–04 ›). Old stage hashes aliased. |
| Operational Overview, Session Management, Attack Replay, Attack Simulation, Model Intelligence, Evaluation and Validation, Data Integrity | Sidebar | Rail icons with flyout labels (workspace mode); mobile sheet |
| Settings | Sidebar foot | Rail foot; mobile sheet |
| Theme | Shell menu | Rail foot (System, Light, Dark in the integrated version) |
| Mode switch | Sidebar segmented control | Rail mode switch; mobile bottom bar |

**Prototype check:**
- The rail holds 7 workspace destinations plus Settings.
- The mobile sheet lists all 9.
- Unbuilt destinations show a toast rather than a dead link.

## 6. The honesty model

| Kind | Visual signature | Where |
|---|---|---|
| Real research result | Plain text with a report citation | Results chapter, Scenarios rows |
| Real model output (in the app) or illustrative output (in the prototype) | Violet only | Answer stage, projection, votes, checkpoints |
| Reference only, never an input | Dashed outline, "reference only" label, off switch | Step band, reference stage marker |
| Hidden after τ | Grey under a hatch, "Hidden from the model" | Track |
| Illustrative data (prototype only) | Hatched amber "Illustrative data" tag on every research screen | Scope line |
| Simulated data | Hatched frame around the whole viewport, "Simulated · fictitious lab", amber and red severities | Simulation only |
| Decorative | Explained in the globe key | Globe |

Fabricated geography is impossible by construction. The globe has no points representing places and no arcs. Simulated connections are drawn only on the lab topology, between the simulated hosts and the documentation-range addresses the generator uses.

## 7. Test and check impact (when implemented)

**Python suite (949):**
- No Python test reads `app/` presentation files.
- `tests/test_frontend_fixtures.py` covers `model/timeline.js` `tauGrid`, which is unchanged.
- Expected impact: none. The full run still needs an idle API (the `test_phase3d` snapshot).

**JS suite (99), by file:**

| Test file | Impact |
|---|---|
| `shell.test.mjs` "Phase 7/8 routes: five Command Center stages" | **Must change** to four chapters plus aliases (needs approval: §9.3) |
| `shell.test.mjs` S2 prefs (sidebar), theme-init `data-sidebar` | Changes if the sidebar preference is retired (§9.4) |
| `shell.test.mjs` S2 icons (sprite) | Keep: the rail uses the existing `index.html` sprite; new icons get symbols |
| `judge.test.mjs` (imports `JUDGE_STAGES`, reads `views/judge.js`) | Update for chapter keys; the cited-source checks stay |
| `globe.test.mjs` (geometry, started once) | Keep. The "decorative" header assertion, if any, is updated with §9.2. Add tests for `setLit` clamping and pulse expiry. |
| `theme.test.mjs` T5 (keyframes transform and opacity only), D1/G6 (approval notes) | **Conflicts** with two prototype effects (§9.1); every new glass `backdrop-filter` and shadow gets an approval note |
| `components.test.mjs` C3 (tokens defined) | Keep: new tokens are defined in `theme.css` |
| `replay.test.mjs`, `model.test.mjs`, `sessions.test.mjs`, `overview.test.mjs`, `sim.test.mjs` | Unchanged (pure model modules) |

**New tests:**
- AttackTrack geometry: τ → x, hidden and observed split, ladder index, no projection when the prediction belongs to another τ.
- Chapter alias parsing.
- Simulation alert-host mapping.

**Scratch Chrome regressions** (S3–S8, P7, P8 checks): selectors that target the sidebar, crumbs and stage tabs must be rewritten. The behaviours they verify carry over one for one: headings, keyboard τ, prediction states, sim states, no network beyond the local API.

## 8. Migration plan

Each step ends with the JS suite, the Chrome checks and an approval stop.

| Step | Scope | Approval stop |
|---|---|---|
| 1. Tokens and glass | `theme.css` tokens and the fallbacks. No layout change. | Light and dark screenshots |
| 2. Rail and scope line | Shell, `index.html`, routes. Sidebar, crumbs and stage tabs removed. Aliases. | Navigation audit (§5) |
| 3. AttackTrack | `components/track.js` on real `/activity` data in Replay first. `strip.js` kept until parity, then removed. | Parity checklist (§3.3) |
| 4. Command Center chapters | Answer-first Prediction chapter, Scenarios, Explain, Results | Judge walkthrough |
| 5. Globe state | State API, Settings text, decorative arcs removed | Globe key wording |
| 6. Simulation | Topology, pins, dock | Simulation states |
| 7. Remaining workspace screens | Restyle only | Final visual acceptance |

## 9. Decisions needed before implementation

1. **Animation rule T5.** The prototype animates two things T5 forbids:
   - `filter: blur()` in the route view transition;
   - `stroke-dashoffset` for the projection draw-on.

   Options:
   - (a) approve both, with approval notes;
   - (b) replace blur with opacity and scale only, and the draw-on with a transform/opacity reveal.

   Recommendation: (b) for blur, (a) for the projection draw. It is the one moment that should feel drawn.
2. **The globe stops being purely decorative.** Today, Settings and `globe.js` say it shows no data. The proposal makes three signals carry state: lit share = τ, pulse = prediction, flare = simulated match. Everything else stays decorative. This needs the Settings text and the globe contract wording changed.
3. **Five stages become four chapters.** Intro and replay merge so that the answer comes first. This changes `JUDGE_STAGES` and its test; old links keep working.
4. **Retire the sidebar collapse preference.** The rail has no collapsed state.
5. **Scope line instead of the breadcrumb bar.** The prototype keeps one quiet line ("Command Center / Prediction") because an icon-only rail needs the screen name somewhere. If you want no trail at all, the screen title alone can carry it.

## 10. Limitations of the prototype

- **Illustrative numbers.** Timing, alert counts and every prediction and vote share in A and B are illustrative; real ones come from the API in the app. The labels say so, and the vocabulary, orders and results are real.
- **Missing from AttackTrack:**
  - bin tooltips;
  - the replay request queue;
  - the model-output run row over time;
  - error, loading and empty states;
  - real API latency (the reveal assumes an instant answer).

  These must be built at parity (§3.3).
- **Theme options.** Only Light and Dark; System and the Motion, Still and Off preferences are not in the prototype (they stay in the app).
- **Browser coverage.** Tested in Chrome only. View transitions fall back to an instant swap where unsupported. Safari and Firefox were not tested. Reduced transparency and forced colours are styled but were not checked visually.
- **Mobile.** On mobile the chapters capsule covers the lower part of the track until you scroll. The per-scenario bar labels are tight at 390 px.
- **Track performance.** Each τ move re-renders the whole track SVG (about 200 elements in the Command Center and 450 in Replay). That was fine here; with longer real sessions it may need incremental updates.

## 11. Verification record

All checks are in Chrome via CDP on `file://`.

- **Interaction checks: 34/34.** They cover:
  - landing answer;
  - keyboard τ (±1 and ±10 minutes; focus kept);
  - stale state;
  - Enter-to-predict with reveal, one globe pulse, projection, and globe lit share = τ share;
  - pointer drag;
  - the ladder not scrubbing;
  - Predict disabled with no prior alert;
  - gap precondition;
  - Reference off;
  - chapters;
  - 8 scenarios and wheeler's missing step;
  - 24 checkpoints;
  - mode switch hiding chapters;
  - 7 + 1 rail destinations;
  - unbuilt destination toast;
  - no breadcrumb or tabs;
  - replay play;
  - theme toggle;
  - simulation recede and frame, 14 hosts, play, arcs, matches, pause, seek to complete (8 matches) and reset;
  - the same globe canvas across routes;
  - no page errors;
  - no request beyond `file://`.
- **Screenshots:** 28 captured, 0 with page errors.
- **Fonts:** Geist and Geist Mono report `loaded` from `file://`.
- **Contrast:** token pairs recomputed (SPEC §2.1). Four light-theme tokens that were below 4.5:1 were darkened: `--ink-3`, `--sys`, `--sus` and `--ok`.
- **Scripts:** `/private/tmp/claude-502/s/370332859097/scratchpad/p9/interact.mjs` and `capture.mjs` (scratch; not part of the repo).

## 12. Safety record

- **Writes:** only `reports/phase9_attack_track_prototype/` and this report.
- **Since Phase 8's review:** no file in `app/`, `src`, `configs`, `models`, `data`, `results`, `tests`, `scripts`, `docs` or `sim` was modified (checked by modification time).
- **`logs/backend_audit.jsonl` changed during this period.** It was the running API logging requests from a client that was polling it, not this work.
- **Git:** HEAD `2205674`; nothing staged, committed, pushed, reset or cleaned.
- **Processes:** the live API, the static server, Chrome and the orphaned Safari automation process were not touched. The prototype contacts none of them.
- **Model:** not retrained or modified.
