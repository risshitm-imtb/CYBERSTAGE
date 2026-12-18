# Phase 11: repository audit, cyber-range architecture and UI evolution

**Status: audit and design only.** No virtual machine, sensor, attack tool or integration exists yet. Nothing in this
document is implemented unless §2 says it was verified in the current repository. The implementation plan is
[phase11_implementation_roadmap.md](phase11_implementation_roadmap.md).

**Audit date:** 2026-12-18. **Host:** MacBook Air, Apple M4 (10 cores), 16 GB RAM, macOS 27.2.1. The disk is
228 GiB with **21 GiB free**, which matters for §5–§7.

## Contents

1. [Existing repository architecture](#1-existing-repository-architecture)
2. [Current functional state](#2-current-functional-state)
3. [Outstanding Phase 10.2 work and defects found](#3-outstanding-phase-102-work-and-defects-found)
4. [Current UI strengths and weaknesses (UI audit)](#4-current-ui-strengths-and-weaknesses-ui-audit)
5. [Cyber-range feasibility](#5-cyber-range-feasibility)
6. [Recommended virtualisation approach](#6-recommended-virtualisation-approach)
7. [VM resource allocation](#7-vm-resource-allocation)
8. [Network isolation design](#8-network-isolation-design)
9. [Telemetry architecture](#9-telemetry-architecture)
10. [Event schema](#10-event-schema)
11. [ML compatibility analysis](#11-ml-compatibility-analysis)
12. [Research integrity risks](#12-research-integrity-risks)
13. [Proposed frontend architecture](#13-proposed-frontend-architecture)
14. [Backend architecture](#14-backend-architecture)
15. [API changes required](#15-api-changes-required)
16. [Storage requirements](#16-storage-requirements)
17. [Security considerations](#17-security-considerations)
18. [Development roadmap](#18-development-roadmap)
19. [Testing strategy](#19-testing-strategy)
20. [Performance considerations](#20-performance-considerations)
21. [Detailed risks and dependencies](#21-detailed-risks-and-dependencies)
- [Appendix A: evidence index](#appendix-a-evidence-index)
- [Appendix B: sources consulted](#appendix-b-sources-consulted)

---

## 1. Existing repository architecture

This section was inspected from source, not taken from earlier reports.

| Layer | Where | What it is |
|---|---|---|
| Research pipeline | `src/data`, `src/preprocessing`, `src/sequence`, `src/features`, `src/models`, `src/training`, `src/evaluation`, `src/experiments`, `src/pipeline.py` | Streams the AIT-ADS raw JSONL. Builds alert records, then 10 s bins, then causal window features. Trains and evaluates the RF, HMM and baselines under leave-one-scenario-out (LOSO). |
| Prediction engine | `src/predict/` (`predictor.py` 417 lines, `artifacts.py`, `raw_adapter.py`, `reliability.py`, `config.py`, `train.py`) | Loads `models/rf_recency_v1` with hash checks. `Predictor.predict(alerts, tau)` returns the next action and next stage with vote shares, evidence and warnings. |
| Model artifact | `models/rf_recency_v1/` (`model.joblib`, `folds/*.joblib`, `manifest.json`, `reliability.json`, `MODEL_CARD.md`) | `status: verified`; training commit `1bb9de0`. Holds a final model plus 8 LOSO fold models. |
| Backend API | `src/backend/` (Starlette, one uvicorn worker), `python -m src.backend` | 13 routes under `/api/v1`. Loopback only, enforced in `settings.py`. Guarded by exact Host and Origin checks, JSON-only bodies and size caps. Writes an audit log to `logs/backend_audit.jsonl`. |
| Frontend | `app/` (vanilla ES modules, no build step, no framework); `index.html`, `js/` about 7,900 lines, `styles/` 2,436 lines of CSS | Hash router; one persistent globe canvas; fixture mode (`?fixtures=1`) replays recorded API responses from `app/test/fixtures/`. |
| Synthetic simulation | `sim/attack.py` (generator), `app/sim/attack_simulation.v1.json` (output), `app/js/sim/*` (player, transport, monitor, scene, narrative) | Deterministic synthetic events in RFC 5737 documentation ranges. It **never** reaches the API or the model; a test enforces this. |
| Tests | `tests/` (Python, 949 tests), `app/test/*.test.mjs` (Node, 131 tests), plus browser scripts used per phase | |

**Routes, from `src/backend/app.py:364`:**

| Method | Path |
|---|---|
| GET | `health`, `status`, `model`, `scenarios` |
| POST, GET | `sessions` |
| GET, DELETE | `sessions/{sid}` |
| GET | `sessions/{sid}/activity?bin_s=` (60–86400 s, at most 2,000 bins) |
| POST | `sessions/{sid}/predictions {tau}` |
| POST | `sessions/{sid}/timelines {taus}` (at most 500 cut times) |
| GET | `jobs/{jid}` |
| GET | `reference/{scenario}` (off by default; with `evaluation_overlay: false`, `labels.csv` is never opened) |

**Frontend routes and areas (`app/js/routes.js`):**
- **Operations:** Attack Simulation (environment, story, exercises), Attack Story, Investigations (library, replay, evidence, workspace), Evidence Explorer.
- **Intelligence:** Prediction, How the model works, Performance; Incident Dossiers.
- **System:** System Overview, Data Integrity, Settings.
- **Also:** Presentation Mode.

**A hard boundary that shapes Phase 11.** `src/predict/predictor.py` lists `INFERENCE_SOURCES`: seven source files plus `configs/stage_mapping.yaml`. Their SHA-256 hashes are pinned in the model manifest, and `pipeline.yaml` and `phase3c.yaml` are hash-checked as well.

**Editing any of those files makes the model set unloadable.** Every Phase 11 component must therefore live outside them, in a new package, and call only `Predictor`'s public API.

## 2. Current functional state

Everything below was re-verified during this audit; the 10.2 report was not taken on trust. Browser checks used headless Chrome over CDP with a throwaway profile and real mouse input. "Fixture" means recorded API responses; "live" means the running API.

| Area | Check | Kind | Result |
|---|---|---|---|
| Simulation playback | `interact.mjs` (56 checks): Start, Pause (time frozen), Resume, Next and Previous step, ±10 s, Next event, Next stage, Next detection with "nothing left" messages, Reset, Replay, speeds measured at 15/30/60/120 s/s, rapid clicks, navigating away and back (a single clock), feed selection, milestone seek | real browser, fixture | **56/56** |
| Phase 10.2 regressions | `repro.mjs`: real presses while playing | real browser, fixture | **0/40 ignored** (was 39/40 before 10.2) |
| Presentation Mode | Next and Previous move exactly one slide; held key moves one; Pause, Resume, Replay step, Restart; Escape; first and last slide messages | real browser, fixture | pass (inside the 56) |
| Navigation rail | `navtest.mjs`: persistence, active entry on 14 routes, Tab order, accessible names, foot regression | real browser, fixture | **10/10** |
| Responsive | 20 routes × 320/768/1440: one `h1`, no overflow, no exceptions, one current entry | real browser, fixture | **60/60** |
| **Investigation cut-off and prediction** | Live session `russellmitchell` with the held-out model, run under the session protocol (§2.1) | **live API** | **6/6** (below) |
| **Dossier export and restore** | Simulation → investigation → dossier → save → edit → reload → reopen → print | real browser, fixture | **9/10**: restore is exact; no portable dossier file exists (D-1, D-2) |
| Unit tests | `node --test app/test/*.test.mjs` | pure / fixture | **131/131** |
| Python tests | `pytest -q tests` (Phase 10.2 close-out, same tree) | Python | 949 passed |

### 2.1 Live cut-off check

Script: `scratchpad/p11/live_cutoff.py`. Results: `live_cutoff.json`.

**Session protocol**
- The list held `[]` sessions before and after. The three pre-existing tombstones were not touched.
- This audit created two sessions and deleted exactly those two, by the IDs its own POSTs returned:
  - `MUzQtRp5.01akW0CHDx9416igZXDEzQ`: first attempt; the script misread the response shape, so its checks are void.
  - `MUzQtRp5.NRhKZbhIAsGAb4L_4uuIyQ`: the run reported here.

**Checks.** The session took 2.0 s to become ready. All three files had `verified_before_read: true`, and it used the model `fold:russellmitchell` (`in_sample: false`).
1. τ is echoed exactly in `tau_epoch`.
2. It is causal: 6,325 alerts before τ at ¼ of the span against 11,848 at ½, and the alerts at or after τ are counted and ignored (30,033 at ¼).
3. It is deterministic: the same τ gives the same prediction and vote share.
4. It uses the held-out fold model.
5. It abstains with `no_evidence` before the first alert.
6. The default τ is just after the last alert, with 0 future alerts.

**A finding with research weight (R-1).** At ¼ and ½ of the recording the model answered `service_scans / INITIAL_ACCESS` with vote shares of **0.862 and 0.872**.
- Those cut times are **51 h and 27 h before the first annotated attack step**. I checked this by reading `labels.csv` read-only; no label reached the API.
- This is the model's documented precondition ("an attack step is already in progress… this is not an attack detector", `MODEL_CARD.md`). Nothing in the API or UI *enforces* it.
- On recorded scenarios the analyst chooses τ. On a live range, predictions would be requested continuously, mostly outside attacks, and would look confident.
- The compatibility layer (§11) must gate on the precondition.

## 3. Outstanding Phase 10.2 work and defects found

Each item was reproduced in this audit.

| ID | Kind | What | Evidence | Cause |
|---|---|---|---|---|
| D-1 | **Defect** (false UI claim) | Settings tells the user dossiers have "backup and restore on the Dossiers page". The Dossiers page has no backup or restore control. | `dosbk.mjs`: on `#/dossiers` the matching controls are `[]`; on `#/settings` the claim is rendered | `app/js/views/settings.js:61` describes a feature that was never built. Only investigations have a backup (`js/investigations.js:109`, `kind: "cyberstage.investigations"`), and it does not include dossiers. |
| D-2 | Gap | A dossier can only leave the browser as print or PDF. There is no portable JSON export or import, so clearing site data loses saved dossiers. | `dossier_e2e.mjs`: the portable-export check fails | Not implemented. Store: `nsr.dossiers.v1` in localStorage, 4 MB cap. |
| G-1 | Gap against the Phase 11 control list | **Previous event** has no UI control. | `simulation.js:267-279` defines the buttons; no `sim-prev-ev` exists | `transport.prevEvent()` exists and is unit-tested, but nothing binds it. |
| G-2 | Gap against the Phase 11 control list | **Previous stage** is not implemented. | No `prevStageTime` in `js/sim/player.js`; no transport function | Never specified. Phase 10.2 asked only for Next stage. |
| G-3 | Optional, carried | No Cmd+K command palette | Phase 10.2 report, P5.4 | Optional; skipped. |
| G-4 | Carried | Only Chrome was tested. Safari needs a settings change; Firefox is not installed. | Phase 10.2 report, §9 | Environment |
| R-1 | Research risk (not a code bug) | The model's precondition is not enforced. It returns confident vote shares outside attack steps. | §2.1 | Documented model limitation with no gate |

**Not confirmed as defects.**
- **Covered heading.** The UI inspector reports `covered-text` on the `h1` at 768 px. A direct hit-test at scroll positions 0, 200, 400 and 800 px finds the `h1` on top every time. This is likely an artefact of the inspector's capture of the fixed globe and ambient layers.
- **Text at the screen edge.** `edge-text` at 390 px is the "Performance" tab inside the horizontally scrolling tab row; it is cut at the scroll edge (see U-9).

## 4. Current UI strengths and weaknesses (UI audit)

**Method.**
- The taste-skill app-screen rules, measured with `agylite design taste inspect --app` at 1440, 768 and 390 px on six screens. Output is in the scratchpad, not the repository.
- Plus a review of the Phase 10.2 screenshots.

**Owner policy conflict.** The inspector's `gradient`, `button-fx` and `heavy-shadow` FAILs are the effects approved in Phases 5–10.1: the ambient radial backdrop, the glass rail and the glow on the primary button. They carry `taste-skill-ignore` approvals in `theme.css`. They conflict with the app-screen house rules ("no glows, glass, backdrop blur"). That is a **decision for the owner**, not a defect (U-1).

### 4.1 Strengths

- **Truthful by construction.**
  - Every screen says which data it shows: recorded, simulated, fixture or model output.
  - Vote share is never called a probability.
  - The globe is decorative by policy (`js/globe.js` header): no dot or line stands for a host, place or connection. It reacts only to real app state: observed share, received predictions and simulated rule matches.
- **Functionally solid.** There is one playback state and one clock, with keyed lists and delegated events. Phases 10 and 10.2 have full interaction suites.
- **Plain language with technical depth.** The 7-question guide, the 10-step investigation walkthrough, "The model in ten questions" and the integrity three-part model; `details.tech` sections everywhere.
- **Accessibility.** No unnamed controls or duplicate IDs; visible focus; `aria-live` status messages; target sizes; reduced motion honoured.
- **Performance.** 60 fps with no long tasks while playing at 4× with the globe on (Phase 10.2 measurement).

### 4.2 Weaknesses: measured, per screen

| Screen | Inspector (FAIL / WARN, beyond the approved effects) | Visible problem | Recommendation |
|---|---|---|---|
| Attack Simulation | WARN `below-fold`: 4 of 14 blocks on the first 1440 px screen. `ragged-row`: the guide column and the scene differ by 353 px. `radius-mix`: 4 radii. `app-title-size`: 40 px. | Title, lead and HUD push the scene to y ≈ 380. The controls start below the fold, and the event feed at y ≈ 1,700. The network is not yet the first thing seen. | Make the network the first screen: compact the title row to 28 px with an inline source badge; dock the transport bar under the scene; show the feed and detections in a rail beside the scene at ≥1280 px. (U-2) |
| Investigations | WARN `below-fold`: 11 of 25 blocks. `ragged-row` (161 px). `panel-void` (82 and 62 px). FAIL (taste) index numbering 1–10. Pill above the `h1`. | The scenario chooser, the screen's main job, starts at y ≈ 1,250, under the 10-step explainer. | Put "Choose an attack scenario" first. Fold the 10 steps into a collapsible "How an investigation works" (still an `<ol>`). (U-3) |
| Prediction (Intelligence) | none beyond U-1 | First screen is thin: one 260 px scenario card and a full-width button, with about 60 % empty canvas over the globe. | Show prediction history for the session (τ, next action, next stage, vote share, later observed outcome when the overlay is on) and the scenario list. (U-4) |
| How the model works | FAIL `icon-chips`: 3 icons in tinted squares. `radius-mix`. FAIL `edge-text` at 390 (tab). | The pipeline stage icons sit in tinted squares (generated-dashboard tell). | Plain 16 px icons or none. (U-5) |
| System Overview | WARN `panel-void`: 78, 41 and 41 px. | Health tiles stretch to the tallest neighbour. | `align-items: start`, or one divided card with label over value. (U-6) |
| Data Integrity | none beyond U-1 | Good. Counts and the three-part model read clearly. | None |
| Incident Dossiers | none beyond U-1 | D-1 and D-2 | Add JSON export/import; fix the Settings text. (U-7) |
| All screens | WARN `app-title-size`: `h1` 40 px (app rule 18–32 px). WARN `heavy-borders` (source not isolated). Provenance pill above the `h1` (the "eyebrow" tell). | A landing-page title scale on work screens. | One title scale of 28 px desktop and 22 px phone. The source badge moves into the title row beside the `h1`. Two radii: 12 px panels, 8 px controls. (U-8) |
| Phone tab row | `edge-text` | Tabs cut at the right edge with no scroll affordance | Add a trailing fade mask and scroll the active tab into view. (U-9) |

### 4.3 Anti-slop criteria (taste app-screen house rules), per screen

The table marks each rule at the element where it was checked: P = pass, F = fail, F* = fail on an owner-approved effect (U-1).

| Criterion | Simulation | Investigations | Prediction | Model | Overview | Integrity | Dossiers |
|---|---|---|---|---|---|---|---|
| No gradient on grounds (`div.ambient`) | F* | F* | F* | F* | F* | F* | F* |
| No glow on buttons (`.btn.primary`) | F* | F* | F* | F* | F* | F* | F* |
| No floating shadow on resting panels (rail, 0.45 α) | F* | F* | F* | F* | F* | F* | F* |
| No icons in tinted squares | P | P | P | **F** (`.mw-flow` stage icons) | P | P | P |
| Title 18–32 px (`main h1`) | F (40) | F (40) | F (40) | F (40) | F (40) | F (40) | F (40) |
| No pill or eyebrow above the heading (`.sim-tag`, `.rec-tag`) | **F** | **F** | P | P | P | P | P |
| No index numbering except as data | P | **F** (`.inv-steps`) | P | P (stage numbers in the pipeline are data) | P | **F** (`.ig-three` 1–3) | P |
| One panel radius, one control radius | F (4) | F (4) | P | F (4) | P | P | P |
| No ragged rows or panel voids | F | F | P | P | F | P | P |
| Main job above the fold | **F** | **F** | P | P | P | P | P |
| Colour on data, not chrome | P | P | P | P | P | P | P |
| Monospace only for IDs, times and code (hosts, τ) | P | P | P | P | P | P | P |
| No tiny uppercase tracked labels (rail groups are sentence case) | P | P | P | P | P | P | P |
| No emoji, placeholder data or vanity figures | P | P | P | P | P | P | P |
| Product named in the shell (CyberStage mark) | P | P | P | P | P | P | P |

### 4.4 Direction for the premium evolution

Refine the existing product rather than redesign it, in line with the brief.

1. **One question per screen, answered by the biggest block.** For example, Simulation asks "What is the attacker doing to whom, right now?", and the topology answers it.
2. **Retire the landing-page title scale.**
3. **Decide U-1 once.** Either keep the ambient and glass effects on Presentation Mode and the Simulation only, or retire them on work screens. I recommend retiring them on dense work screens, because they cost contrast and draw the eye from data.
4. **One semantic colour system, kept as it is:**

   | Colour | Meaning |
   |---|---|
   | Cyan | Observed |
   | Amber / red | Detection severity |
   | Violet | Model output |
   | Dashed neutral | Planned or scripted |

   Extend it for range telemetry (§13) instead of adding hues.
5. **Motion is feedback only**, and the globe stays decorative.

## 5. Cyber-range feasibility

**Short answer.** A **three-VM isolated lab is feasible** on this Mac:
- attacker, vulnerable web server with a co-located database, and a sensor or manager;
- about **6 GB of RAM** while an exercise runs;
- only while exercises run, not alongside heavy host work.

The brief's four-VM layout (attacker, web server, database, workstation) is feasible at about 8 GB but tight. It is a second step, not the first.

**Disk is the binding constraint, not RAM.**
- 21 GiB free is not enough for three thin-provisioned Linux VMs plus snapshots plus a safe macOS margin. macOS needs free space for swap, updates and APFS snapshots.
- **Dependency:** free at least 40 GiB, or put the VMs on an external APFS SSD, before building any VM (roadmap M3).

**Model compatibility.** Even a faithful lab will very probably not produce input the existing model was validated on (§11).
- The range's first scientific value is a **new, labelled, isolated dataset**: live telemetry plus ground-truth step labels from the orchestrator.
- It is not live use of `rf_recency_v1`.

**Thermals.** The MacBook Air has no fan. Sustained scans with Suricata and Wazuh analysis will cause thermal throttling. Exercise timings would therefore vary, and inter-event timing *is* a model input (`secs_since_last_alert`, recency), so this is a confounder to record.

## 6. Recommended virtualisation approach

Only ARM64 guests run at native speed on Apple Silicon. x86 guests (for example Metasploitable 2/3) would need emulation and are excluded. VMware's documentation states its Apple Silicon build runs Arm guests only.

| Option | ARM64 guests | Isolated VM-to-VM network | Snapshots and CLI lifecycle | Notes |
|---|---|---|---|---|
| **UTM, QEMU backend** (recommended first) | Yes, hardware-accelerated | "Host Only" mode: VM, VM and host; no WAN (UTM docs) | qcow2 snapshots (`qemu-img snapshot`) work while the VM is off; the `utmctl` CLI starts and stops VMs. Snapshot support in `utmctl` is **not verified** | Free and open source. Kali publishes an official UTM guide. |
| UTM, Apple Virtualization backend | Yes | Not exposed as host-only in UTM per the sources found; the framework's `VZVmnetNetworkDeviceAttachment` allows custom topologies, but **only VMs started by the same process** can share a vmnet network | Limited | Not recommended for v1 |
| **VMware Fusion** (recommended fallback) | Yes (Arm only) | Custom host-only networks (VNET_n) without a paid licence since Nov 2024 | `vmrun` CLI with snapshot and revert | Proprietary; the strongest snapshot and CLI story |
| Lima, Colima, Tart | Yes | vmnet via `socket_vmnet` or one-process networks | Scriptable | Good for headless Linux. A one-process vmnet network gives isolation, but the tooling is newer. |
| Containers in one Linux VM (Docker internal networks) | Yes | Docker `internal: true` networks | Image rebuilds instead of snapshots | Lowest RAM, but **not VMs**. Kernel-level telemetry (auditd, AMiner on host logs) differs from AIT-ADS hosts. Acceptable only as a pre-VM prototype. |

**Recommendation.**
1. Run a **one-day spike (roadmap M2)** comparing UTM-QEMU Host Only with VMware Fusion custom host-only on four pass/fail criteria:
   - egress blocked;
   - VM-to-VM reachability;
   - snapshot and revert time;
   - scriptable start, stop and kill.
2. Choose UTM if it passes; otherwise Fusion.
3. Installing either needs your explicit approval (CLAUDE.md: no installs without approval).

**Guest images (all ARM64):**
- Ubuntu Server 24.04 LTS for the manager and the web target.
- Attacker: a **minimal Debian ARM64 with only the tools the scripted chain uses** (nmap, wpscan, dirb, john, netcat, curl). Kali's ARM64 image is the alternative; it is far larger, and disk is short.

## 7. VM resource allocation

**Budget.**
- Host reserve: macOS plus browser, IDE, the CyberStage API and the static server, about 7–8 GB.
- Lab: at most 6 GB while exercises run; VMs off at all other times.

| VM | Role | OS | vCPU | RAM | Disk (thin cap) | Software |
|---|---|---|---|---|---|---|
| `range-mgr` | Wazuh **manager only** (no indexer or dashboard) | Ubuntu 24.04 arm64 | 2 | 2.0 GB | 10 GB | `wazuh-manager`, chrony, SSH (pull-only key) |
| `range-web` | Target: WordPress, the vulnerable plugin and MariaDB (co-located in v1) | Ubuntu 24.04 arm64 | 2 | 2.5 GB | 10 GB | Apache, PHP, WordPress, MariaDB, Wazuh agent, Suricata (host NIDS on its own interface, eve.json read by the agent), AMiner (own JSON output), chrony, SSH (pull-only key); optional Zeek |
| `range-att` | Attacker | Debian arm64 minimal | 2 | 1.5 GB | 8 GB | nmap, wpscan, dirb, john, nc, curl; egress firewall limited to the lab subnet |
| **v1 total** | | | **6 of 10** | **6.0 GB** | **28 GB cap** (about 12–15 GB actually used) | |
| `range-db` (v2) | Database split out | Ubuntu 24.04 arm64 | 1 | 1.0 GB | 6 GB | MariaDB, Wazuh agent |
| `range-ws` (v2) | Internal workstation | Debian arm64 minimal | 1 | 1.0 GB | 6 GB | Wazuh agent, a scripted benign user |

**Why a manager-only Wazuh.**
- An all-in-one Wazuh with indexer and dashboard needs at least 4 GB for the indexer alone; 16 GB is recommended in the current docs.
- CyberStage does not need the indexer. The manager writes alerts as JSON lines to `/var/ossec/logs/alerts/alerts.json`, which is the very format of the AIT-ADS Wazuh files the parser already understands. The current docs give the server minimum as 2 GB and 2 cores.
- Wazuh publishes ARM64 packages for the server, indexer and dashboard.

**Why AMiner.**
- 20 of the model's 49 alert types and 2 of the 3 `obs:` detector features come from AMiner (`logdata-anomaly-miner`; Ubuntu 24.04 ships 2.6.1 in universe).
- A lab without it is missing a third of the model's evidence by construction (§11).

**Zeek** is useful network metadata but is **not a model input** (training never saw it). Its ARM64 package availability for 24.04 is not confirmed (the OBS repo needs checking, or a source build), so it is optional in v1.

## 8. Network isolation design

```
 macOS host ─ lab bridge (vmnet host-only, e.g. 10.66.0.0/24) ─┬─ range-att  10.66.0.10
   pf: block all in/out on the bridge except                    ├─ range-web  10.66.0.20
       host → range-mgr:22, range-web:22 (pull)                 └─ range-mgr  10.66.0.30
   no IP forwarding, no Internet Sharing, no NAT for the lab
```

**Rules.** Each is tested automatically before every exercise (roadmap M3, `isolation_check`).

1. **No path off the box.**
   - Host-only mode, no NAT or bridged adapter on any lab VM.
   - `sysctl net.inet.ip.forwarding=0` on the host.
   - Internet Sharing off.
   - Check: from every VM, a public IP, the LAN gateway and a LAN host all fail; DNS resolution of a public name fails.
2. **The host is not a target.**
   - With vmnet host-only the host has an address on the lab bridge. Any macOS service listening on all interfaces (AirPlay receiver, SSH if enabled, file sharing) is reachable from the VMs.
   - A **pf anchor blocks all inbound traffic on the bridge interface**. The only exception is the established return traffic of the host's own outbound SSH pull.
   - The CyberStage API and static server already bind 127.0.0.1 only (`settings.py` refuses non-loopback hosts). Keep that.
3. **The attacker is fenced twice.** Host-only blocks egress, and nftables on `range-att` allows only the lab subnet. A misconfigured VM network then still cannot scan the LAN.
4. **No shared folders, clipboard or drag-and-drop** on lab VMs. Telemetry leaves only by the host-initiated pull in §9. Images are copied in once at build time, with their checksums verified.
5. **One lab, one subnet.** Use a subnet unlikely to collide with home, VPN or Docker ranges, and record it in the range config.

**Emergency stop.** It has three layers and needs nothing else running:
1. A UI button calls `POST /range/emergency-stop`.
2. The API calls the range controller, which **hard-kills** every lab VM (`vmrun stop <vmx> hard` on Fusion; the UTM equivalent through `utmctl` is to be verified in the M2 spike, with QEMU process termination as the fallback) and loads a pf rule that drops all traffic on the bridge.
3. A standalone `range-kill` shell script does the same if the app is down.

Acceptance: all lab VMs are off and the bridge is dropped within 10 s, verified by a test.

## 9. Telemetry architecture

```
range-web: Suricata eve.json ──► Wazuh agent (localfile) ─► range-mgr: Wazuh manager → alerts.json (JSONL)
           auth/audit/syslog  ──► Wazuh agent ──────────────┘          (Wazuh + Suricata records, as in AIT-ADS)
           Apache/audit logs  ──► AMiner ─► aminer.json (JSONL, its own file, as AIT-ADS <scenario>_aminer.json;
                                                          never routed through Wazuh rules, which would turn A: types into W:)
host: range collector ── SSH pull (host-initiated, forced command `tail -F <file>`, read-only key per VM)
        │   from range-mgr (alerts.json) and range-web (aminer.json, optional Zeek logs)
        │  raw JSONL appended verbatim to range/runs/<run>/raw/<sensor>.jsonl   (immutable)
        ▼
      normaliser (per-source adapter) → common events (§10) → run store (SQLite, append-only)
        │                                   └─ duplicate detection, watermark, correlation
        ▼
      backend /api/v1/range/... → SSE stream → frontend Range console
```

**Collection adapters.** Each adapter declares what its source can and cannot provide.

| Source | Native time field | What it gives | What it does not give |
|---|---|---|---|
| Wazuh alert (`rule.description` not starting "Suricata: ") | `@timestamp` (UTC, as in AIT-ADS) | rule id, level, groups, agent and its IP, decoded fields | network flow identity |
| Suricata through Wazuh (`rule.description` starts "Suricata: ") | `@timestamp`; original `data.timestamp` kept | signature id and name, src/dst IP and port, proto, `flow_id` | host process context |
| Suricata `fast.log` mirror copies | `predecoder.timestamp` | (duplicate) | Paired 1:1 with eve alerts and dropped, exactly as `alert_records.py` does |
| AMiner | `LogData.DetectionTimestamp[-1]` (as in AIT-ADS) | detector type and name, the raw log line | network endpoints, severity (none native) |
| Zeek (optional) | `ts` (epoch) | conn, http and dns metadata; `uid` and `community_id` | a severity or a verdict: it is **metadata, not a detection** |

**Normalisation.** Pure functions from one raw record to one common event, or to a rejection with a reason. This mirrors `raw_adapter.py`'s strict mode. Raw lines are stored first and never altered; normalised rows point back to them by `raw_ref`.

**Timestamp handling.**
- Each event stores its native time, the parsed UTC epoch, the ingest time, and `clock_source` (which VM's clock).
- chrony syncs every VM to the host.
- The collector records the measured skew of each VM at run start and every 60 s. Skew above 250 ms is flagged on the run.

**Watermark (temporal validity).**
- The **watermark** is the newest time before which every sensor is complete: the minimum over sensors of their last event time, minus an allowed lateness of 30 s.
- A prediction or compatibility report may only use τ ≤ watermark. Without this, a late Wazuh batch would change the input after a prediction was made, which breaks causality.

**Duplicates.** Two kinds are handled separately:
- Exact re-delivery: the idempotency key is source plus sensor plus native id or content hash. These are dropped.
- Semantic duplicates: Suricata eve paired with its `fast.log` mirror. These use the existing pairing rule. Content duplicates are kept but flagged, as in the training pipeline (`dedup` in `pipeline.yaml`).

**Correlation.** Use only identifiers that exist in the data: Suricata `flow_id`, Zeek `uid` and `community_id`, the Wazuh agent and rule, and the run's own step window.
- **No invented links.** No geo-IP and no inferred attacker identity. A host is named only from the lab inventory (IP → VM name and role).

**Sensor health.**
- Each sensor has a heartbeat: the manager's `agent_control -l`, the Suricata stats event, the AMiner process, and the collector's last line time.
- States: `up`, `stale` (no data for twice its expected interval), `down`.
- A `down` sensor marks the run degraded. The compatibility layer then refuses predictions (missing detector, §11).

**Streaming to the frontend.**
- Server-Sent Events, one-way, on loopback, through the existing Guard.
- The server batches events per 250 ms.
- The client keeps keyed lists capped at about 200 rows, with older rows paged from the store. The stream never carries more than the screen can show; the store keeps everything.

## 10. Event schema

`cyberstage.range.event.v1`, one row per normalised event:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `event_id` | string | yes | Stable hash of (`source`, `sensor_id`, `native_id` or content hash) |
| `run_id` | string | yes | The exercise run this event belongs to |
| `origin` | enum `range` | yes | The data family. AIT-ADS (`recorded`) and synthetic (`simulated`) data never use this schema |
| `source` | enum `wazuh`, `suricata`, `aminer`, `zeek` | yes | The detector family. The first three match `src/sequence/bins.py:SOURCES` |
| `sensor_id` | string | yes | For example `range-web/suricata`, `range-mgr/wazuh` |
| `t` | float, epoch s UTC | yes | Event time, by the per-source rule (§9) |
| `t_native` | string | yes | The native time string, verbatim |
| `t_ingest` | float | yes | Collector receive time |
| `clock_source` | string | yes | The VM whose clock produced `t` |
| `category` | enum `alert`, `anomaly`, `network_metadata`, `host_log`, `health` | yes | What kind of observation it is. Zeek is `network_metadata`, never `alert` |
| `type` | string | yes | Native type in the **training vocabulary format** when it applies: `W:<rule id>`, `S:<signature id>`, `A:<type>:<name>`; for Zeek `Z:<log>` |
| `severity` | int or null | no | Native severity only (Wazuh `rule.level`; Suricata priority). **Null when the source has none (AMiner, Zeek). Never imputed.** |
| `src` / `dst` | object or null | no | `{ip, port, host}`. `host` comes from the lab inventory only; null when the source has no endpoints |
| `host` | string or null | no | The host the event concerns (agent or AMiner host), from the inventory |
| `host_role` | string | yes | From the **range role map** (§11.2); `unmapped` when absent |
| `correlation` | object | no | `{flow_id, zeek_uid, community_id, wazuh_rule_groups}`: present values only |
| `raw_ref` | object | yes | `{file, line_no, sha256_of_line}` into the immutable raw store |
| `flags` | list | no | `content_duplicate`, `unpaired_fast_mirror`, `late` (arrived after the watermark passed it), `clock_skew` |

Ground-truth step labels from the exercise orchestrator are **not events**. They are stored separately as `labels.csv` with columns `scenario,attack,start,end`, half-open `[start, end)`, the same shape as AIT-ADS. They are served only by an evaluation endpoint that is off by default (§15).

## 11. ML compatibility analysis

### 11.1 The model's actual input contract

Read from `models/rf_recency_v1/manifest.json`, the loaded `FoldTransformer` and `src/features/window_features.py`.

| Item | Value |
|---|---|
| Input records | `t` (epoch s), `source` ∈ {wazuh, suricata, aminer}, `alert_type` (string), `host_role` (string; missing becomes `unmapped`), via `normalise_alerts` |
| Alert-type format | `W:<Wazuh rule id>`, `S:<Suricata signature id>`, `A:<AMiner AnalysisComponentType>:<AnalysisComponentName>` (`src/preprocessing/alert_records.py`) |
| Times | Wazuh `@timestamp`; AMiner `DetectionTimestamp[-1]`; Suricata via the Wazuh record's `@timestamp` |
| Dedup | `fast.log` mirrors paired 1:1 with eve alerts are dropped; content duplicates are kept (`pipeline.yaml` `dedup`) |
| Bins and windows | 10 s bins; count windows 10, 60, 300 and 900 s (`c:w<W>`) |
| Features | **315**, as follows |
| | Per window: 49 alert-type columns, 1 `UNK`, 10 host-role columns (`R:`), 3 source columns (`src:`) and 1 `nonempty_bins`. That is 64 × 4 = 256. |
| | 55 recency columns `c:rec\|<type>`, each `max(0, 7200 − seconds since that type's last alert)` |
| | `secs_since_last_alert`, capped at 3600 s |
| | `obs:wazuh`, `obs:suricata`, `obs:aminer` (1 once that detector's first alert is before τ) |
| Feature order | The `FoldTransformer.columns` order. The first column is `c:rec\|A:CharsetDetector…`, the last `secs_since_last_alert` |
| Vocabulary rule | A type or role gets its own column only if seen in at least 2 training scenarios; otherwise its counts go to `UNK` and roles are dropped |
| Alert types with own columns | 49: 20 AMiner, 17 Wazuh, 12 Suricata. Examples: `W:31101` (top feature), `S:2013504`, `A:NewMatchPathDetector:…` |
| Host roles | 10 AIT testbed roles: `cloud_share`, `ext_mail`, `inet_dns`, `inet_firewall`, `internal_share`, `intranet_server`, `mail`, `monitoring`, `vpn`, `webserver` |
| Missing values | Sparse. Absent counts are 0; recency is 0 when the type is not seen within 7200 s; there are no NaN inputs |
| Labels | `next_action` ∈ {END, cracking, dirb, privilege_escalation, reverse_shell, service_scans, webshell, wpscan}; `next_stage` ∈ {CREDENTIAL_ACCESS, END, EXECUTION, INITIAL_ACCESS, PRIV_ESC} (next *different* stage, `src/sequence/samples.py`) |
| Training distribution | 2,841 ten-second samples over the 8 scenarios (wheeler 135 … russellmitchell 584), including 62 boundary samples. Heavily imbalanced: `next_action` = reverse_shell for 1,520 samples (the long cracking step), cracking 33, dirb 27, END 27. Handled with `class_weight=balanced` |
| Loading | `artifacts.load_model` checks: the manifest schema; tree internals; `status: verified`; package versions; SHA-256 of 7 inference sources and `stage_mapping.yaml`; the config hashes |
| API contract | `POST /sessions/{sid}/predictions {tau}` → `{result: {status: ok\|abstained, prediction, distribution, confidence{top_vote_share, margin, note, heldout_reliability}, evidence{alerts_before_tau, unknown_type_fraction, unmapped_role_alerts, ignored_future_alerts, …}, warnings}}` |
| Evaluation | Nested LOSO over 8 scenarios. Macro-F1 for next action at 25/50/75 % of the step: 0.623 / 0.757 / 0.769, with 95 % scenario-bootstrap CIs (`MODEL_CARD.md`) |
| Precondition | An attack step is in progress. Not an attack detector |

### 11.2 Why range telemetry will probably be incompatible

| Requirement | Why the lab can differ | Detectable? |
|---|---|---|
| Same alert vocabulary | Rule IDs depend on the Wazuh ruleset version and local rules. Suricata SIDs depend on the ET Open version and enabled rules. **AMiner type names come from AIT's own AMiner configuration.** A different config yields different names, so their counts fall into `UNK`. | Yes: `unknown_type_fraction` already exists in `evidence` |
| Same host-role semantics | The lab has 1–3 roles, not the testbed's 10. Mapping `range-web` to `webserver` is a modelling decision and must be fixed *before* any run. The other 9 role columns become structurally zero; in training they carried background activity. | Partly: the role coverage report |
| Same detector set | Without AMiner, `obs:aminer` stays 0 and 20 type columns plus 20 recency columns stay empty | Yes: the sensor set check |
| Same background behaviour | AIT-ADS has days of benign multi-user activity (mail, DNS, VPN). A quiet lab has almost none, so window counts and `secs_since_last_alert` move out of their training range. Training maximum for the gap: 2,054 s; cap 3,600 s (`predictor.py` docstring). | Yes: per-feature range checks against training statistics |
| Enough history | Recency looks back 7,200 s. Shorter history "biases predictions towards early steps" (`MODEL_CARD.md`) | Yes: history span against the horizon |
| Valid time order | Late or out-of-order sensor batches | Yes: watermark and `out_of_order` counts |
| The precondition holds | The model gives confident output outside attacks (R-1, §2.1) | Only from outside the features: see below |

### 11.3 Compatibility layer: design

A new package, `src/range/compat.py`, outside every hash-pinned file. It reads `Predictor`'s attributes (`types`, `roles`, `windows`, `recency_s`, `cap_s`) and a **new, separate** training-statistics artifact.

That artifact is computed read-only from `data/sequences/bins_10s/samples.parquet` and the training feature matrix: per-feature min, max and quantiles. It is stored under `models/rf_recency_v1/compat_stats.json` *only if you approve*; until then it lives under `range/`. It is never fed back into the model.

**Output:** `{verdict: compatible | incompatible, checks: [...], reasons: [...]}`. **A prediction is requested only if the verdict is `compatible`.** There is no "degraded but shown" state for range data.

| Check | Hard fail when (thresholds pre-registered in `configs/range_compat.yaml` before the first run; never tuned on results) |
|---|---|
| Detector set | Any of wazuh, suricata or aminer is not `up` for the whole window [τ − 7200 s, τ) |
| Vocabulary coverage | `unknown_type_fraction` in the recency horizon > 0.10 |
| Role coverage | Any event in the window has a role outside the 10 training roles, or the role map is not the pre-registered one |
| Rule semantics | The Wazuh ruleset version, Suricata ruleset version or AMiner config hash differs from the pinned "AIT-compatible" profile; or that profile is not declared |
| Distribution shift | More than *k* = 5 % of non-zero features lie outside the training [min, max], or `secs_since_last_alert` > 2,054 s |
| History | Sensor uptime before τ < 7,200 s |
| Temporal | τ > watermark; any event with `late` or `clock_skew` in the window; any non-monotonic sensor stream |
| Precondition | No orchestrator-declared attack step covers τ. This uses run metadata, **not a feature**. It mirrors how the research evaluation conditioned on τ inside annotated steps, and is stated on every result. |

**Even a `compatible` verdict does not make a prediction validated.** Such results are labelled "rf_recency_v1 on range telemetry: unvalidated; trained on AIT-ADS". They are stored in the range store, never in `results/`, and never mixed with AIT-ADS metrics.

A future range model is a **separate research effort**. It needs its own model id (for example `range_rf_v1`), its own labelled range dataset, a pre-registered protocol, and leave-one-run-out validation.

### 11.4 Keeping the three sources apart

| Source | Storage | API namespace | Model use | UI marking |
|---|---|---|---|---|
| A. AIT-ADS recorded | `data/raw` (read-only), `data/processed` | `/api/v1/sessions…` | Validated (LOSO) | "Recorded attack data" (existing) |
| B. Range telemetry | `range/runs/<run>/` (new, git-ignored) | `/api/v1/range/…` | Only through the compatibility gate; unvalidated | "Range telemetry · observed" (new) |
| C. Model output | Per source: session envelopes and audit log (A); `range/runs/<run>/predictions.jsonl` (B) | Under its source | n/a | Violet, "Model output" plus its source |
| (Existing) synthetic simulation | `app/sim/*.json` | none (static file) | Never | "Simulated exercise" |

Tests enforce the separation (§19, T-I1 to T-I5).

## 12. Research integrity risks

| # | Risk | Mitigation |
|---|---|---|
| I-1 | Range telemetry is mistaken for, or reported as, AIT-ADS research results | Separate storage, namespaces and badges. Tests: no range path under `results/` or `data/`; the results hashes are unchanged |
| I-2 | Precondition violation gives confident nonsense (R-1) | The precondition check in §11.3, and the result states the condition |
| I-3 | Silent `UNK` collapse is read as evidence | Vocabulary coverage check; the UI shows the coverage |
| I-4 | Tuning compatibility thresholds or the role map until predictions "look right" | Pre-register in config with a hash in each run record; any change needs a new config version and invalidates earlier comparisons |
| I-5 | Label leakage: orchestrator step labels used as features | Labels are stored apart and served only by an evaluation endpoint that is off by default. A test checks that no feature function imports the labels |
| I-6 | Editing hash-pinned files breaks or silently changes the model | All new code lives in `src/range/`. A CI check: `Predictor.load()` still succeeds and the manifest hashes still match |
| I-7 | The synthetic simulation leaks into model input | The existing test stays; extend it to the range store |
| I-8 | Thermal throttling and VM scheduling distort timing features | Record CPU and thermal state per run; note it as a confounder; never compare run timings across devices without saying so |
| I-9 | Faithfully re-staging the AIT chain is presented as generalisation | State it plainly: a re-staged chain on a near-copy setup tests transfer to *this* lab, not general live attack identification |

## 13. Proposed frontend architecture

Keep the stack: vanilla ES modules, `h()` and `replace()`, the hash router, keyed lists, delegated events. No framework migration.

**New area, Operations → "Cyber Range"**, with three routes:
1. `#/range`: console.
   - **Topology from the inventory**, not invented: each VM node shows its role, IP and sensors with live health dots.
   - **Arcs only for observed flows** in the last N seconds: Suricata or Zeek endpoints, solid cyan.
   - **Scripted next step** of the running playbook: dashed neutral, labelled "planned".
   - **Detections** as amber/red marks on the host they concern.
   - **Prediction checkpoints** as violet ticks on the run timeline, each with its compatibility verdict.
2. `#/range/runs`: list of runs.
3. `#/range/runs/<id>`: replay of a finished run, with the same transport as the simulation (`js/sim/transport.js` generalised to an event array).

**Live event stream.**
- A virtualised feed with columns time, source, type, severity, asset and detection status.
- A click opens the event drawer: normalised fields, `raw_ref` (the raw line on demand) and correlation links (same `flow_id` or `uid`).
- The feed freezes on hover, as in the simulation, and a "N new events" pill resumes it.

**Prediction intelligence panel.** Five stacked rows:
1. Observed evidence (counts per detector before τ);
2. Detected behaviour (rule matches);
3. Predicted next action;
4. Predicted next new stage, with vote share and the "not a probability" note;
5. Subsequently observed outcome, shown only after the run and only from orchestrator labels when evaluation is on.

**State.** One store per run view: `{run, events (ring buffer), health, watermark, verdicts, transport}`. SSE messages are applied in `requestAnimationFrame` batches.

**Reuse.** Scene (generalised), transport, keyed list, tech details, source badges and the dossier builder (a third kind, `range`).

**Navigation.** Add "Cyber Range" to the OPERATIONS group with a one-line description. The rail model already supports it. It stays hidden behind `range.enabled` until M6.

## 14. Backend architecture

**New package `src/range/`.** Nothing in `src/predict`, `src/features`, `src/sequence`, `src/preprocessing` or `src/data` changes.

| Module | Responsibility |
|---|---|
| `inventory.py` | The lab inventory, `configs/range.yaml`: VMs, IPs, roles, sensors, subnet, hypervisor kind. Validated at startup |
| `controller.py` | A wrapper over `utmctl` or `vmrun`: status, start, stop, hard-kill, snapshot and revert. Every call is logged to the audit log. It never runs a playbook itself |
| `orchestrator.py` | Runs **pre-approved playbooks** (files under `range/playbooks/`, hash-recorded). Writes step labels as half-open intervals and supports dry-run |
| `isolation.py` | Pre-flight isolation checks (§8); refuses an exercise on any failure |
| `collector.py` | Host-initiated SSH pull of the manager's `alerts.json` and of `range-web`'s AMiner JSON (and Zeek logs if enabled); appends to the raw store |
| `normalise.py` | Per-source adapters to `cyberstage.range.event.v1`. Reuses `alert_records.wazuh_row` and `aminer_row` read-only, so the type strings match the training format |
| `store.py` | An append-only run store (SQLite, WAL). Handles idempotent inserts, the watermark and cursor pagination |
| `compat.py` | §11.3 |
| `api.py` | Routes mounted on the existing Starlette app behind the existing Guard |

**Concurrency.**
- The collector runs as a background task in the API process; there is still one worker.
- Normalisation is cheap. Prediction stays in the existing worker slot (`run_in_slot`).
- **A separate `range-controller` CLI** is the only component that touches the hypervisor. The API calls it as a subprocess with a fixed argument allow-list, so a bug in the API cannot run arbitrary commands.

## 15. API changes required

All changes are additive under `/api/v1/range/`. They are disabled unless `range.enabled: true` in `configs/backend.yaml`, and return 503 `range_disabled` otherwise. The same Guard applies: exact Host and Origin, JSON bodies, size caps.

| Method | Path | Purpose |
|---|---|---|
| GET | `/range/status` | VM states, sensor health, last isolation-check result, `enabled` |
| POST | `/range/isolation-checks` | Run the pre-flight checks (VMs on, no playbook); returns the report |
| GET | `/range/playbooks` | The pre-approved playbooks: id, steps, target VM, hash |
| POST | `/range/runs {playbook_id, confirm: "<playbook hash>"}` | Start a run. Needs a passing isolation check from the last 10 min and the matching playbook hash |
| POST | `/range/runs/{id}/stop` | Graceful stop; labels are closed at the stop time |
| POST | `/range/emergency-stop` | Hard-kill all lab VMs and drop the bridge (§8). Idempotent; always allowed |
| GET | `/range/runs`, `/range/runs/{id}` | Run records: playbook hash, config hashes, timings, sensor health history, skew |
| GET | `/range/runs/{id}/events?after=<cursor>&limit=` | Normalised events, cursor-paginated |
| GET | `/range/runs/{id}/events/{event_id}/raw` | The raw line behind `raw_ref` |
| GET | `/range/runs/{id}/stream` | SSE: events, health, watermark, verdicts |
| GET | `/range/runs/{id}/compatibility?tau=` | The §11.3 report |
| POST | `/range/runs/{id}/predictions {tau}` | 409 `incompatible` with the report; or a prediction envelope with `origin: range`, `validated_for_source: false` |
| GET | `/range/runs/{id}/labels` | Orchestrator ground truth. 503 unless `range.evaluation_overlay: true`, like `/reference` |

There are **no changes to the existing endpoints**.

## 16. Storage requirements

| Item | Estimate | Basis |
|---|---|---|
| VM disks (v1) | 12–15 GB used, 28 GB cap | §7 |
| Snapshots | 1–3 GB each (one "clean" snapshot per VM, plus one pre-run) | qcow2 copy-on-write |
| Raw telemetry per run | 10–200 MB per 1-hour run | AIT-ADS `russellmitchell` is 48 MB over about 4 days; scans and brute force produce bursts. To be measured in M8 |
| Normalised store | About 1.5× raw in SQLite | Indexes on `t`, `type`, `host` |
| Retention | Keep the last 20 runs, or 10 GB; older runs are exported to an archive and pruned on request only; never auto-delete a labelled run | |
| **Total disk needed** | **About 40–50 GB** with headroom | Hence the 21 GiB problem (§5) |

`range/` must be git-ignored like `data/`.

## 17. Security considerations

- **Containment.** See §8: host-only networking, host pf, the attacker's own egress fence, no shared folders, and automated pre-flight checks.
- **Scope.** Playbooks target only lab IPs from the inventory, and the orchestrator refuses any other target. No playbook is written or run without your explicit approval. No real or external system is ever a target.
- **Intentionally vulnerable software** (an old WordPress plugin, as in AIT-ADS's CVE-2020-24186 chain) runs only on `range-web`, never on the host and never with a forwarded port.
- **Host exposure.** The vmnet bridge gives VMs a route to the host, so pf must block it. The API stays loopback-only. Range control adds a powerful capability behind the API: it is off by default, needs confirm hashes, and the controller's command list is fixed.
- **Credentials.** Lab-only keys, generated per lab and kept in the git-ignored `range/secrets/`. The host pull key is restricted with `command=` and `from=`.
- **Supply chain.** OS images, Wazuh, Suricata and AMiner packages, and wordlists are fetched only with your approval, from official sources, with checksums recorded in the inventory.
- **Pickles.** Model joblib files are never loaded from the range or from run directories; only `artifacts.load_model` loads them.
- **Legal and ethical.** Attack tooling is used only against the user's own isolated VMs. This is an authorised, self-contained training environment.

## 18. Development roadmap

Summary only; milestones and acceptance criteria are in [phase11_implementation_roadmap.md](phase11_implementation_roadmap.md).

| Group | Milestones |
|---|---|
| Fix and finish what exists | M0 (D-1, D-2, G-1, G-2, precondition notice), M1 (UI refinement U-1 to U-9) |
| Decide and prepare | M2 (virtualisation spike, needs approval), M3 (base images and an isolation proof, needs disk space) |
| Observe benign telemetry | M4 (sensors), M5 (collector, normaliser, store), M6 (status API and Range console) |
| Controlled exercises | M7 (orchestrator and emergency stop), M8 (first supervised run, needs approval) |
| Model boundary | M9 (compatibility layer), M10 (gated, labelled predictions) |
| Separate research track | M11 (a range dataset and a new model with its own validation); not part of Phase 11 delivery |

## 19. Testing strategy

| Level | What | Examples |
|---|---|---|
| Unit (Python) | Normalisers, dedup, watermark, compat checks | **Parity test**: running `normalise.py` on AIT-ADS raw files gives the same `(t, source, alert_type, host_role)` rows as `extract_alerts` (the training-format guarantee). Compat: the AIT-ADS fixtures are `compatible` in-window; a synthetic quiet window is `incompatible` for the right reason |
| Contract | API schemas | Strict request parsing as in `schemas.py`; 503 when disabled; 409 bodies |
| Integrity | Source separation | T-I1: no range file under `data/` or `results/`. T-I2: `Predictor.load()` succeeds and the manifest hashes match. T-I3: no feature code imports range labels. T-I4: simulation events never reach the API. T-I5: range predictions never enter AIT metrics |
| Isolation (automated, needs the VMs) | §8 checks | Egress, LAN and host-port probes from each VM; must pass before any run |
| Safety | Emergency stop | The kill path finishes in under 10 s with the API down; the pf drop is verified |
| Chaos | Failure handling | Sensor killed mid-run (the run is marked degraded, the verdict is `incompatible`); clock skew injected; VM crash; collector restart (no duplicates) |
| Browser (fixture) | Range console with recorded-run fixtures | Same style as `interact.mjs`: stream, pause, select an event, open the raw line, verdict badges; responsive sweep |
| Live (supervised) | M8 | Session-style protocol: record the run list, own run id only |

## 20. Performance considerations

- **Event rates.** AIT-ADS `russellmitchell` averages about 0.1 alerts/s over 4 days, but bursts during scans can reach hundreds per second. Therefore:
  - SSE batches every 250 ms;
  - the server sends aggregate counts when there are more than 500 events per batch, and the full events on demand;
  - the client uses ring buffers and `requestAnimationFrame` application.
- **Backend.** One worker. Ingest is asynchronous and I/O bound. SQLite WAL handles thousands of inserts per second. Prediction stays at about one per request in the worker slot, and live checkpoints are rate-limited (for example one per 30 s).
- **Host.** 6 GB for VMs, plus Suricata and Wazuh CPU during scans, on a fanless M4. Expect throttling, so schedule exercises when nothing else is heavy. VMs are off when idle.
- **Frontend.** Keep the Phase 10.2 budget: 60 fps with no long tasks. The topology draws at most the inventory's nodes plus arcs from the last 60 s. The globe stays capped at 30 fps and recedes on the console.

## 21. Detailed risks and dependencies

| # | Risk or dependency | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| X-1 | **21 GiB free disk** | Certain | Blocks M3 | Free at least 40 GiB or use an external SSD; approval needed |
| X-2 | Installing a hypervisor and images needs approval (CLAUDE.md) | Certain | Blocks M2 | Ask before M2 |
| X-3 | UTM host-only isolation or snapshot scripting falls short | Medium | Delays | M2 spike, with Fusion as fallback |
| X-4 | Zeek ARM64 packages unavailable | Medium | Low (Zeek is optional) | OBS repo or a source build; Zeek deferred |
| X-5 | Wazuh rule IDs, Suricata SIDs or AMiner names differ from AIT-ADS | High | The model stays incompatible (expected) | The compat layer reports it honestly; a range model is a separate track |
| X-6 | The AIT AMiner configuration is not available to reproduce its detector names | Medium | Same as X-5 | Check the AIT-ADS and AIT-LDS repositories in M4 |
| X-7 | The vulnerable plugin version, or WordPress on PHP 8 on ARM64, does not reproduce the CVE chain | Medium | The playbook changes | Pin versions in M3; the playbook is adapted and documented, never claimed equal to AIT-ADS |
| X-8 | Thermal throttling distorts timing | High | Research confounder | Record and report it |
| X-9 | A lab misconfiguration exposes host services | Low (with pf) | High | pf anchor and automated checks before every run |
| X-10 | Scope creep turns the range into the research result | Medium | High | I-1 to I-9; M11 is out of Phase 11 |
| X-11 | The macOS 27 vmnet API is new and DHCP reservations are reported unstable | Medium | Low | Static IPs in guests; not dependent on vmnet DHCP |

---

## Appendix A: evidence index

All scripts are in `/private/tmp/claude-502/s/370332859097/scratchpad/`, not in the repository.

| Evidence | Path |
|---|---|
| Live cut-off check | `p11/live_cutoff.py`, `p11/live_cutoff.json` |
| Dossier end-to-end | `p11/dossier_e2e.mjs`, `p11/dossier_e2e2.mjs` (text diff) |
| D-1 | `p11/dosbk.mjs` |
| Covered-text and edge probes | `p11/probe.mjs` |
| UI inspector reports and screenshots | `p11/inspect/<route>.json`, `p11/inspect/<route>/` |
| Simulation, Presentation and navigation suites | `p102/interact.mjs`, `p102/navtest.mjs`, `p102/repro.mjs`, `p102/sweep.mjs` (results `p102/p11_*`) |

## Appendix B: sources consulted

- UTM network modes (QEMU): <https://docs.getutm.app/settings-qemu/devices/network/network>
- Kali on UTM (official): <https://www.kali.org/docs/virtualization/install-utm-guest-vm>
- Apple Virtualization `VZVmnetNetworkDeviceAttachment` (same-process vmnet networks): <https://developer.apple.com/documentation/virtualization/vzvmnetnetworkdeviceattachment/init(network:).md>; forum report on vmnet DHCP reservations: <https://developer.apple.com/forums/thread/847642>
- VMware Fusion on Apple Silicon (Arm guests only): <https://knowledge.broadcom.com/external/article?articleNumber=315602>; licensing FAQ: <https://www.vmware.com/docs/desktop-hypervisor-faqs>
- Wazuh server requirements and ARM64: <https://documentation.wazuh.com/current/installation-guide/wazuh-server/index.html>; indexer: <https://documentation.wazuh.com/current/installation-guide/wazuh-indexer/index.html>; packages: <https://documentation.wazuh.com/current/installation-guide/packages-list/index.html>
- Zeek installation: <https://docs.zeek.org/en/current/install/install.html>
- AMiner (logdata-anomaly-miner) on Ubuntu 24.04: <https://packages.ubuntu.com/noble/misc/logdata-anomaly-miner>; README: <https://aeciddocs.ait.ac.at/logdata-anomaly-miner/2.6.1/README.html>
