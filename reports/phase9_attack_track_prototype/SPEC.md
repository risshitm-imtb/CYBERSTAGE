# Attack Track: tokens, components and interactions

Source of truth: `proto.css`, `track.js`, `globe.js` and `app.js` in this folder. This document describes them; where it disagrees with the code, the code wins.

## 1. Principles

1. **Answer first.** The first screen shows the predicted next action and next new stage at display size. Explanation sits one chapter later, not above the answer.
2. **One signature visualisation.** The Attack Track carries progression, τ, hidden information and the prediction everywhere a prediction appears.
3. **One job per colour.**
   - Cyan is the system and observed signal.
   - Violet is model output, and nothing else.
   - Amber and red are simulated rule matches only.
   - Grey under a hatch is hidden or reference-only.
4. **Glass only for floating layers:** rail, inspector, chapters, dock, handle, flyouts, globe key and toast. Content sits directly on the scene, with no cards around it.
5. **Honesty is visual, not only textual.**
   - Illustrative data carries a hatched amber tag.
   - Simulated data carries a hatched frame around the whole screen.
   - Reference-only content is dashed.
   - The globe has a key.

## 2. Tokens

### 2.1 Colour

Contrast ratios below are against the ground colour, as computed for this document (WCAG 2 relative luminance).

| Token | Role | Dark | Light |
|---|---|---|---|
| `--ground` | Scene background | `#030507` | `#f2f0eb` |
| `--ink` | Primary text | `#eef2f6` (18.1:1) | `#15181c` (15.6:1) |
| `--ink-2` | Secondary text | `#a3adb8` (9.0:1) | `#4a525c` (7.0:1) |
| `--ink-3` | Meta text, axis | `#75808c` (5.1:1) | `#5f6670` (5.1:1) |
| `--sys` | System, navigation focus, observed signal | `#6fd6f2` (12.2:1) | `#0b6c8c` (5.2:1) |
| `--model` | Model output only | `#b39dfa` (8.9:1) | `#6b4fd8` (4.9:1) |
| `--sus` | Simulated match, suspicious | `#f3b54a` (11.2:1) | `#8f5a00` (5.1:1) |
| `--crit` | Simulated match, critical | `#f2675f` (6.7:1) | `#c2362f` (4.8:1) |
| `--ok` | Healthy | `#57d39a` (10.9:1) | `#187348` (5.1:1) |
| `--hidden` | Hidden after τ (with `--hatch`) | ink at 22 % | ink at 18 % |
| `--hair`, `--hair-2` | Rules and outlines | ink at 9 % / 16 % | ink at 9 % / 16 % |

### 2.2 Glass

| Property | Value |
|---|---|
| Fill | `--glass`: dark `rgb(13 17 23 / .52)`, light `rgb(255 255 255 / .56)` |
| Blur | `backdrop-filter: blur(28px) saturate(170%)` |
| Edge | 1 px `--glass-edge` |
| Specular | 1 px top inset in `--glass-spec`, plus a fainter left inset |
| Shadow | `--glass-shadow` (two layers) |

**Fallbacks:**
- no `backdrop-filter` support: `--glass-strong`;
- reduced transparency: a solid `--ground-2`, and the globe at 35 %;
- forced colours: Canvas with a CanvasText border.

### 2.3 Type

Geist and Geist Mono only.

| Use | Size / weight / tracking |
|---|---|
| Answer: next action | `clamp(52px, 5.6vw, 96px)` / 600 / −0.045em |
| Results hero | `clamp(72px, 8vw, 128px)` / 600 / −0.055em |
| Chapter statement | `clamp(40px, 4.4vw, 68px)` / 600 / −0.045em |
| Answer: next new stage | `clamp(28px, 2.8vw, 42px)` / 560 / −0.03em, violet |
| Screen title (workspace) | 30 px / 600 / −0.03em |
| Body | 15 px / 400 |
| Meta | 12.5–14 px, `--ink-3` |
| Identifiers | Geist Mono 11.5–13 px (`wpscan`, `INITIAL_ACCESS`, times) |

- Tabular figures are on globally (`tnum`).
- No uppercase micro-labels: identifiers are shown in their real lowercase or uppercase form, in mono.

### 2.4 Space, radius, motion, layers

- **Rail:** 76 px wide, 14 px from the edges. Content starts 40 px after the rail.
- **Radii:**
  - rail 24, inspector 22, dock 20;
  - chapters 18, flyouts and buttons 10–12;
  - handle 12, steps 3.
- **Motion:**

| Token | Value | Use |
|---|---|---|
| `--ease` | `cubic-bezier(.22,1,.36,1)` | Settling movement |
| `--spring` | `cubic-bezier(.34,1.4,.64,1)` | Grabbed or selected things: handle, pill, mode slider |
| `--t-fast` | 160 ms | |
| `--t-mid` | 320 ms | |
| `--t-slow` | 560 ms | |

- **Layers (z-index):**
  - 0: globe and vignette;
  - 1: stage;
  - 2: simulation frame;
  - 12: globe key;
  - 15: chapters and dock;
  - 20: rail;
  - 25: mobile sheet;
  - 30: toast.

## 3. Components

### 3.1 Rail (primary navigation)

A fixed glass column. From top to bottom:

1. the mark;
2. the mode switch (Command Center or Investigation Workspace), with a sliding pill on `--spring`;
3. in workspace mode only, the seven workspace destinations as icons:
   - Overview, Sessions, Replay, Simulation, Model, Evaluation, Integrity;
4. at the foot:
   - the prototype status (two dots: API and data);
   - the theme toggle;
   - Settings.

Behaviour:
- Every icon has a glass flyout label on hover and focus, and an `aria-label`.
- `aria-current` marks the route, and `aria-pressed` marks the mode.

What this replaces:
- the 240 px sidebar;
- its repeated five-stage list;
- the collapse control;
- the duplicate mode tabs;
- the breadcrumb bar.

**Mobile (≤ 720 px):**
- The rail becomes a bottom bar: modes, Replay and Simulation shortcuts, "All destinations" (a glass sheet listing every destination, including Settings) and the theme toggle.
- No destination is lost.

### 3.2 Scope line

One line at the top of each screen: mode / screen name, with the data-status label on the right ("Illustrative data" or "Simulated · fictitious lab").
- It replaces both the breadcrumb bar and the repeated `h1` + breadcrumb pair.
- On mobile only the screen name remains.

### 3.3 Answer block (Command Center)

Two columns:
- **Next action:** label, display-size human name, mono identifier, plain-language note.
- **Next new stage:** label, violet stage name, mono identifier, vote share.

| State | Treatment |
|---|---|
| current | Normal |
| stale | τ moved after the last prediction. 42 % opacity, desaturated, plus an amber note naming both times. |
| reveal | Children rise 10 px and fade in, staggered by 60 ms |

`aria-live="polite"`.

### 3.4 Attack Track (`track.js`)

`AttackTrack(host, { mode, tau, prediction, showRef, lanes, onTau, onPredict, fresh })` returns `{ update(partial), focus() }`. It is one SVG plus one HTML handle, and re-renders on `ResizeObserver`.

| Layer | Encoding | Notes |
|---|---|---|
| Stage ladder | The five stages and End, in order, equally spaced (ordinal, not time). | Nodes passed by the reference are filled ink. The reference stage at τ gets a larger node and "reference stage at τ". The predicted next new stage gets violet fill, a halo and "predicted next new stage". |
| Signal ribbon | Alerts per minute, mirrored around a midline. | Before τ: solid cyan, "Observed · sent to the model". At or after τ: grey bars over a hatched zone, "Hidden from the model". |
| Documented steps | Dashed outlines on the time axis, labelled with the real action id when it fits, otherwise the step number. | Steps already started are solid-outlined and lightly filled. Always titled "reference only, never a model input". Toggled by "Reference on/off". |
| Detector lanes (`lanes: true`) | One tick row per detector, each on its own scale. | Same observed and hidden rule. |
| Checkpoints (`mode: "results"`) | Violet dotted marks at 25, 50 and 75 % of every step. | No τ in this mode. |
| τ | A 1.5 px ink line with a soft cyan glow, plus a glass handle showing the time. | `role="slider"`, with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-valuetext`. |
| Projection | A violet dashed curve from τ to a node labelled `next · <action>` just right of τ, continuing up to the predicted stage on the ladder. | Drawn only when the prediction belongs to the current τ. It draws on once (700 ms) per new prediction. |

**Modes:**
- `story`: Command Center Prediction;
- `replay`: lanes;
- `results`: checkpoints, no τ.

**Narrow (< 640 px):**
- only the reference and predicted stages are named on the ladder; the others keep a tooltip;
- hour ticks every 60 minutes;
- the handle shows HH:MM.

**Why it is not a progress bar:**
- It separates what the model saw from what it did not, on the real time axis.
- It keeps the reference visibly apart from the input.
- It connects the cut-off directly to the predicted action and stage.

### 3.5 τ bar

Under the track:
- **Predict at τ:** the primary button, the only filled button on screen, with a violet dot.
- **A hint:** "Drag τ, or focus it and use ← → (Shift: 10 min)".
- **The Reference on/off segment.**

Predict is disabled when no alert precedes τ, with a tooltip saying why. In Replay the bar also has Play/Pause and ±1 minute.

### 3.6 Inspector

A glass column on the right; below the content at ≤ 1180 px. It contains:
- **Rows** (label left, value right): τ, prediction time, reference stage, per-detector inputs.
- **Forest vote:** the top five actions, each with a 3 px bar. The winner is violet.
- **Fine print** stating what is illustrative.
- **An amber precondition line** when τ is between documented steps.

### 3.7 Chapters (contextual progress)

A fixed glass capsule at the bottom, shown in Command Center only:
- ‹ 01 Prediction · 02 Scenarios · 03 Explain · 04 Results ›

Behaviour:
- A spring pill slides to the current chapter (`aria-current="step"`).
- Earlier chapters are marked `done`.
- On mobile only the current chapter's title is shown, with numbers for the rest.

### 3.8 Chapter bodies

- **Scenarios:** one statement, three facts, and eight scenario rows. Each row has:
  - the name;
  - the documented order in mono, with positions that differ from the BASIC order in cyan and the missing step as "—";
  - the per-scenario macro-F1.
- **Explain:** the statement "It saw N alerts. Nothing after τ.", per-detector facts, the track in lane mode with the reference off, and the votes.
- **Results:**
  - the 0.757 hero with its interval and both baselines;
  - a trio: stage F1, balanced accuracy, 25 % → 75 %;
  - per-scenario bars;
  - sources;
  - the track in checkpoint mode.

### 3.9 Simulation

- **Simulation frame:** a hatched 6 px border around the whole viewport while on this route.
- **Pipeline line:**
  - Generator → events → monitor rules → matches → "Research model · not connected" (dashed violet, never lit).
- **Topology:** two zones, "Outside the lab" and "Lab network", with their documentation-range subnets.

  | Host type | Drawing |
  |---|---|
  | Servers | 14 px nodes with name and IP |
  | Workstations | 9 px nodes |
  | Attacker | Dashed red outline |
  | Addresses with no host | One dashed point |

- **Connections:** each simulated event in the last ~1.8 s of wall time is drawn as a curved arc that draws on and fades.

  | Event | Arc |
  |---|---|
  | Attacker traffic | Ink |
  | Background traffic | Faint grey |
  | Web → attacker | Red |
  | Host-local events (process start, sudo) | An expanding ring on the host |

- **Rule matches:**
  - **Pins:** diamonds numbered by match, beside the host the rule is about.
  - **Host outline:** turns amber or red.
  - **Feed:** the newest match first, showing rule name, time, the generated "why" and the indicated action.
- **Dock:** a fixed glass bar holding:
  - Play/Pause;
  - speed 30×, 60× or 120×;
  - Reset;
  - a timeline with the script steps (hatched), event ticks (attacker events taller), match diamonds and the cursor.

  The timeline is a slider: click to seek; ← → move 30 s; Home and End; Space plays.

### 3.10 Globe (`globe.js`)

A horizon sphere of 1,500 points rising from the bottom of the screen, about 30 fps. It stops when the tab is hidden and draws one still frame under reduced motion.

| API | Meaning | Visual |
|---|---|---|
| `setLit(f)` | Observed share at τ, `(τ − start) / duration` | The terminator moves; points on the lit side are brighter |
| `pulse()` | A prediction arrived | One violet ring, 1.6 s |
| `flare(sev)` | A simulated rule matched | One amber or red ring, 1.4 s |
| `recede(on)` | Simulation route | The sphere sinks and dims |
| `theme()` | Theme changed | Recolour |

The key "What the globe shows" explains these three signals and states that everything else is decoration.

### 3.11 Toast

A glass toast, top centre, 2.8 s. In the prototype it explains destinations that exist only in the current app.

## 4. Interactions

| Trigger | Response | Timing |
|---|---|---|
| Drag the ribbon or the handle | τ follows the pointer. The handle scales to 1.06. Hidden and observed shading, inputs and globe light update. The prediction becomes stale. | Per pointer move. Spring on grab. |
| ← → on the handle (Shift ×10) | τ ±1 min (±10). Home and End jump to the ends. Focus stays on the handle. | Immediate |
| Enter on the handle, or Predict | New prediction at τ. Answer reveal, projection draws, one globe pulse. | Reveal 560 ms staggered; draw 700 ms; pulse 1.6 s |
| Click on the ladder | Nothing: the ladder is not a scrubber | n/a |
| Reference on/off | Step band and reference stage marker shown or hidden | Immediate |
| Chapter click or ‹ › | View transition: the old view fades, scales to 0.985 and blurs. The track, answer and inspector morph via shared names. | 380 ms root, 520 ms morph |
| Mode switch | Slider springs. The rail shows or hides the workspace icons. Chapters hide in the workspace. | 320 ms |
| Rail hover or focus | Glass flyout slides in by 6 px | 160 ms |
| Unbuilt destination | Toast; route unchanged | 2.8 s |
| Replay Play | τ advances 1 min every 120 ms (400 ms under reduced motion) and stops at the end | n/a |
| Simulation Play | The clock runs at the chosen speed. Arcs draw on and fade. Matches pin, flare the globe and enter the feed. | rAF |
| Theme toggle | Tokens swap and the globe recolours. The choice is saved locally. | 320 ms colour transition |

**Reduced motion:**
- CSS animations and view transitions are off;
- the globe draws one still frame;
- replay playback slows.

## 5. Integration plan (summary)

The full plan, with a per-file mapping and test impact, is in `reports/phase9_attack_track_design.md`.

1. **Tokens and glass** replace `app/styles/theme.css` values under the existing names where a name maps one-to-one; new names are added for `--model`, `--hidden` and `--hatch`. Motion, Still and Off background preferences and the System theme option stay.
2. **The rail** replaces the sidebar markup in `app/index.html` and `shell.js`. Routes keep their hashes.
3. **AttackTrack** becomes `app/js/components/track.js`, a reimplementation of `strip.js`'s rendering on the same data contracts:
   - GET /activity bins and lane caps;
   - the server's reference overlay;
   - timeline runs;
   - bin tooltips.
4. **The Command Center** moves from five stages to four chapters. Old links are aliased: `intro` and `replay` go to `prediction`.
5. **The globe** gains the state API. Its decorative arcs are removed, and its Settings text is rewritten to match.
6. **The simulation view** adopts the topology and dock. The simulation engine and monitor stay as they are.
