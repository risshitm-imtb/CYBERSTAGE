# CyberStage Phase 9: Attack Track prototype

This is a static, clickable design prototype of the proposed new visual identity. It is not the application, and it changes nothing in `app/`.

## How to open it

Double-click `index.html`, or open it from `file://` in Chrome. It needs no server, makes no network request and uses no build step. The scripts are classic `<script>` files because browsers block ES modules on `file://`.

| Screen | URL hash | What it shows |
|---|---|---|
| A. Command Center | `#/command/prediction` (chapters `scenarios`, `explain`, `results`) | The answer first: next action and next new stage. Below it, the Attack Track with τ. |
| B. Attack Replay | `#/replay` | The Attack Track with detector lanes, τ playback and the prediction inspector. |
| C. Attack Simulation | `#/simulation` | The fictitious lab topology, simulated connections and rule matches, with a timeline dock. |

**Query parameters** (used for the screenshots):

| Parameter | Effect |
|---|---|
| `theme=dark\|light` | Sets the theme. |
| `tau=<min>` | Sets τ, in minutes after the illustrative start. |
| `pred=<min>` | Sets the time of the last prediction. If it differs from `tau`, the prediction shows as stale. |
| `ref=off` | Hides the documented-steps overlay. |
| `play=1` | Starts Replay or Simulation playing. |
| `t=<s>` | Sets the simulation clock, in seconds. |
| `sheet=1` | Opens the mobile "all destinations" sheet. |

## What is real and what is illustrative

| Content | Status | Source |
|---|---|---|
| Action and stage vocabulary, plain-language action notes, next-new-stage rule | **Real** | Copied from `app/js/model/judge.js` |
| Documented action order of the eight scenarios | **Real** | `app/js/model/judge.js` |
| Results (0.757, 0.824, 0.781, the baselines, per checkpoint and per scenario) | **Real** | The reports cited on screen |
| Attack timing, alert counts, every prediction and vote share in A and B | **Illustrative** | `data/research-data.js`, labelled "Illustrative data" on every research screen |
| Simulation events, hosts and rule matches in C | **Simulated** | Generated from `app/sim/attack_simulation.v1.json` and `app/js/sim/monitor.js` by a read-only script. Hatched frame and "Simulated" label. Never mixed into A or B. |
| The globe | **Decorative, with two exceptions** | The lit share equals τ's observed share, and a violet pulse means a prediction arrived (amber or red flares are simulated rule matches). Everything else (rotation, dots, rim) is decoration: no point is a place, host or attack. The on-screen key "What the globe shows" says so. |

## Files

| Path | Contents |
|---|---|
| `index.html` | The shell: globe canvas, rail, stage, chapters, globe key, toast |
| `proto.css` | Design tokens and every component style |
| `track.js` | `AttackTrack`, the signature component |
| `globe.js` | The state-driven horizon globe (`window.Globe`) |
| `app.js` | Router, rail, chapters, the three screens and the simulation player |
| `data/research-data.js` | Real vocabulary and results, plus the illustrative attack |
| `data/sim-data.js` | Generated simulation data |
| `fonts/` | Copies of Geist and Geist Mono with their OFL licence. `app/fonts` is untouched. |
| `screens/` | 18 desktop (1440 × 900 @2x) and 10 mobile (390 × 844 @3x) screenshots, plus two contact sheets |
| `SPEC.md` | Design tokens, component specifications, interactions and the integration plan |

The architecture and migration plan are in `reports/phase9_attack_track_design.md`.
