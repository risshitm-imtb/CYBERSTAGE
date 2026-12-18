# Phase 11: implementation roadmap

**Companion to [phase11_architecture_audit.md](phase11_architecture_audit.md).** References such as D-1, U-3, §8 and
I-4 point into that report.

## Rules for every milestone

- Each milestone can be tested alone and ends with a short report and your approval, per CLAUDE.md ("stop and wait for user approval at the end of each phase").
- **Approval gates** (marked **⛔**) need your explicit yes before any work starts: installing software, downloading images, packages or wordlists, creating VMs, writing or running an attack playbook, and creating a new model artifact.
- **Unchanged throughout:**
  - `src/predict`, `src/features`, `src/sequence`, `src/preprocessing`, `src/data`, `configs/{pipeline,models,phase3c,final_model,stage_mapping}.yaml`;
  - `models/`, `data/raw/`, `results/`, `tests/` (existing tests may only be added to).
- No commit, push, reset or clean unless you ask.
- A milestone is "done" only when its acceptance tests pass **and** every earlier suite still passes:
  - `node --test app/test/*.test.mjs`;
  - `pytest -q tests`, run on an idle API;
  - the browser interaction, navigation and sweep suites.
- Live checks follow the session protocol: record the list, act only on your own IDs, and confirm the list is restored.

## Overview

| # | Milestone | Depends on | Gate | Size |
|---|---|---|---|---|
| M0 | Defects and Phase 10.2 carry-overs | none | none | S |
| M1 | UI refinement, batch 1 | M0 | U-1 decision | M |
| M2 | Virtualisation spike | none | ⛔ install a hypervisor | S |
| M3 | Base images and isolation proof | M2, disk space | ⛔ images, VMs | M |
| M4 | Sensors on benign traffic | M3 | ⛔ packages | M |
| M5 | Collector, normaliser and run store | M4 (fixtures first) | none | M |
| M6 | Range status API and Range console (benign) | M5 | none | M |
| M7 | Orchestrator, playbooks and emergency stop | M6 | ⛔ playbook content | M |
| M8 | First supervised exercise run | M7 | ⛔ run it | S |
| M9 | Compatibility layer (no predictions) | M5 (M8 for real data) | ⛔ `compat_stats` artifact location | M |
| M10 | Gated, labelled predictions on range runs | M9 | none | S |
| M11 | Range dataset and new model (separate research track) | M8, M9 | ⛔ a new research protocol | L, **not Phase 11** |

M0, M1 and M2 can start in parallel. M5 and M9 can be built against **fixtures** (AIT-ADS raw files and recorded range JSON) before any VM exists.

---

## M0: Defects and Phase 10.2 carry-overs

**Scope:**
- **D-1:** make the Settings claim true by adding the feature.
- **D-2:** portable dossier JSON export and import (`kind: "cyberstage.dossiers"`, versioned; import never overwrites an existing id; size cap as in the store).
- **G-1:** a **Previous event** control (binds `transport.prevEvent`).
- **G-2:** **Previous stage**: `prevStageTime` in `player.js` and `transport.prevStage`, with a message when none.
- **R-1 notice:** on Replay and Prediction, the model's precondition is shown beside every result ("Valid only while an attack step is in progress; not an attack detector"). This is display only; the API is unchanged.

**Acceptance:**
- **Dossier backup:**
  - A browser e2e exports a dossier backup, clears storage, imports it and reopens the dossier; the full text equals the pre-export text.
  - A second import adds 0 items.
  - A corrupt file gives a clear refusal and changes nothing.
- **Settings:** the text matches the real location of the controls; a test asserts that the Dossiers page has the controls Settings names.
- **New controls:**
  - *Previous event* moves to the latest event strictly before the current time.
  - *Previous stage* moves to the start of the stage before the current one.
  - Both work while playing: 10 real presses, 0 ignored.
  - Both show a message at the start of the run.
  - A transport unit test checks that a random action sequence still equals a fresh seek.
- **Precondition notice:** a test asserts the precondition text appears next to every prediction result (fixture).
- **Regression:** all existing suites pass.

## M1: UI refinement, batch 1 (no new data sources)

**Start with your decision on U-1:** keep the ambient gradient, glass and glow effects everywhere; keep them only on Presentation and Simulation; or retire them on work screens. The recommendation is the middle option.

**Scope:**

| Item | Change |
|---|---|
| U-8 | Title scale 28 px desktop, 22 px phone; the source badge moves into the title row (no pill above the `h1`); two radii (12 px panels, 8 px controls) |
| U-2 | Simulation first screen: topology, transport bar and current-step guide all visible at 1440×900; feed and detections beside the scene at ≥1280 px |
| U-3 | Investigations: the scenario chooser first; the 10 steps folded into a collapsible `<ol>` |
| U-4 | Prediction: session prediction history and the scenario list on the first screen |
| U-5 | Model pipeline icons without tinted squares |
| U-6 | Overview cards without blank bands |
| U-9 | Phone tab row: scroll affordance, active tab scrolled into view |

**Acceptance:**
- **Inspector:** `taste inspect --app` at 1440/768/390 on the six audited screens shows no FAIL except those you allow under U-1. WARNs fall to `heavy-borders` only, or each is justified in the milestone report.
- **First screens at 1440×900:** Simulation shows the scene, transport and guide; Investigations shows the scenario chooser header and its first row.
- **Before/after:** screenshots at 1440/768/390, dark and light.
- **Behaviour unchanged:**
  - interaction suite 56/56 at 1440 and 390 touch;
  - navtest;
  - sweep 100/100 in both themes;
  - accessibility checks (names, IDs, headings, focus, 24 px targets) unchanged or better;
  - performance at 60 fps with no long tasks during playback.

## M2: Virtualisation spike ⛔

**Scope:** install UTM (and, only if UTM fails, VMware Fusion) **after approval**. Build one throwaway Ubuntu ARM64 VM per candidate network mode. No attack tools.

**Acceptance.** A written spike report answering each question pass or fail, with the command output:
1. Host-only: the VM reaches the host bridge IP and a second VM, but not 1.1.1.1, the LAN gateway or a LAN host.
2. Snapshot then revert: the time taken, and whether it is scriptable (the CLI command is recorded).
3. Scriptable start, stop and hard-kill: commands recorded; a hard-kill takes under 5 s.
4. Measured idle and loaded RAM and disk per VM.

**Decision recorded:** UTM or Fusion, with reasons.

## M3: Base images and isolation proof ⛔

**Prerequisite:** at least 40 GiB free, or an external SSD (X-1).

**Scope:**
- Three VMs as in audit §7: `range-mgr`, `range-web` (WordPress and MariaDB, **plugin pinned but not yet exercised**) and `range-att` (tools installed, not run).
- Static IPs in the lab subnet.
- The host pf anchor.
- The attacker's nftables egress fence.
- `range-controller` CLI: status, start, stop, kill, snapshot and revert, on a fixed allow-list.
- `isolation_check`.
- `configs/range.yaml` inventory.

**Acceptance:**
- **`isolation_check` passes for every VM.** It probes public IPs, public DNS, the LAN gateway, a LAN host and every host TCP port on the bridge address; every probe fails except the allowed SSH pull.
- **The check is shown to fail** when the pf anchor is unloaded on purpose, and passes again when it is reloaded. This is a negative test.
- **Snapshots:** a "clean" snapshot exists for each VM; revert takes under N minutes (measured, recorded).
- **Emergency kill** (controller only): all VMs off in under 10 s.
- **Resources:** RAM under 6.5 GB for the three VMs running; disk use recorded.

## M4: Sensors on benign traffic ⛔

**Scope:**
- Wazuh manager on `range-mgr`, with no indexer or dashboard; agent on `range-web`.
- Suricata on `range-web`, with eve.json read by the agent.
- AMiner on `range-web`, with its own JSON output.
- chrony everywhere.
- Optional Zeek.
- Record the ruleset versions and configuration hashes in the inventory.
- Try to obtain the AIT AMiner configuration (X-6).

**Acceptance:**
- **Benign traffic** (a scripted `curl` of normal pages from `range-att`, at most 1 request per second) produces Wazuh, Suricata (if any rule fires) and AMiner records on disk.
- **Sensor health** shows `up` for each sensor; stopping Suricata shows `stale`, then `down`, within the configured intervals.
- **Skew:** measured clock skew under 250 ms between each VM and the host, recorded.
- **Record format:** the alert JSON matches the shapes `alert_records.wazuh_row` and `aminer_row` read. Tested by running those functions over sample lines, unmodified.

## M5: Collector, normaliser and run store

Build it first against fixtures; no VM is needed.

**Scope:** `src/range/{collector,normalise,store}.py`, the event schema `cyberstage.range.event.v1` (audit §10), the watermark and dedup.

**Acceptance:**
- **Parity:** normalising each AIT-ADS scenario's raw files (streamed, read-only) gives exactly the `(t, source, alert_type, host_role)` rows of the training extraction, with the same mirror-pair drops and content-duplicate flags. Checked on at least 2 scenarios, including the smallest.
- **Idempotence:** ingesting the same raw file twice adds 0 rows; a collector restart mid-file adds no duplicates and loses no line.
- **Watermark:** with a sensor lagging by 60 s, the watermark trails it. An event arriving after the watermark passed its time is flagged `late`.
- **Severity:** null for AMiner and Zeek, never imputed. Endpoints null when the source has none.
- **Integrity tests T-I1 to T-I3** pass (audit §19).
- `Predictor.load()` still succeeds; the manifest hashes are unchanged.

## M6: Range status API and Range console (benign telemetry)

**Scope:**
- `/api/v1/range/status`, `/runs`, `/runs/{id}`, `/runs/{id}/events`, `/runs/{id}/events/{eid}/raw`, `/runs/{id}/stream` (SSE).
- `range.enabled` flag, off by default.
- Frontend `#/range` console:
  - topology from the inventory;
  - health dots;
  - observed arcs only;
  - live feed with an event drawer and correlation links;
  - run list and replay using the generalised transport.

**Acceptance:**
- **Disabled flag:** with `range.enabled: false`, every `/range` route returns 503 `range_disabled` and the rail entry is hidden.
- **Guard:** wrong Host or Origin is rejected exactly as on the existing routes (tests copied from the backend suite).
- **Arcs:** every arc drawn corresponds to an event in the store with both endpoints. A test fails if the scene draws an arc without one.
- **Planned steps:** drawn dashed and labelled "planned"; never drawn as observed.
- **Browser suite on recorded-run fixtures:**
  - stream, pause and resume;
  - select an event and see the raw line;
  - Next and Previous event;
  - rapid clicks (0 ignored);
  - navigate away and back (one stream connection);
  - responsive sweep at 320–1440;
  - accessibility checks.
- **Burst load:** 1,000 events per second injected for 30 s keeps 60 fps, no long tasks over 50 ms, and DOM rows capped.

## M7: Orchestrator, playbooks and emergency stop ⛔

**Scope:**
- `orchestrator.py`; playbooks under `range/playbooks/`, each with a recorded hash.
- First playbook: a staged chain against `range-web` only, mirroring the documented case-A order:

  network scan → service scan → wpscan → dirb → web shell → (cracking) → reverse shell → privilege escalation

  Each step's command, target and expected duration are written out for your review.
- Dry-run mode.
- Labels written as half-open `[start, end)` intervals.
- `POST /range/runs`, `/stop`, `/emergency-stop`.
- The standalone `range-kill` script.

**Acceptance:**
- **Target refusal:** the orchestrator refuses any target outside the inventory (unit test) and any run without a passing isolation check from the last 10 min.
- **Dry run:** prints every command and writes labels, but executes nothing (tested).
- **Emergency stop:** from the UI, from the API and from `range-kill` with the API down, all lab VMs are off and the bridge is dropped in under 10 s (measured).
- **Labels:**
  - Never appear in `/events` or in any feature path (T-I3).
  - Are served only by `/runs/{id}/labels` with `range.evaluation_overlay: true`.

## M8: First supervised exercise run ⛔

**Scope:** one run of the approved playbook, with you present.

**Acceptance:**
- **Protocol:**
  1. Record the run list, the snapshot state and the isolation check before starting.
  2. Run.
  3. Revert to the clean snapshot.
  4. Confirm the run list holds exactly one new run, the one this test created.
- **Record:** raw files and their hashes; normalised events; labels; sensor health history; skew; host CPU and thermal notes (I-8).
- **Replay:** the run replays in the Range console, and every step label lines up with the observed telemetry or is reported as "no telemetry observed".

## M9: Compatibility layer (no predictions yet) ⛔ (artifact location)

**Scope:**
- `src/range/compat.py`.
- `configs/range_compat.yaml`: pre-registered thresholds, hashed into every run record.
- A training-statistics artifact, computed read-only from existing training samples and stored where you approve (audit §11.3).
- `GET /range/runs/{id}/compatibility?tau=`.

**Acceptance:**
- **On AIT-ADS fixtures** (a τ inside an annotated step, all detectors present), the verdict is `compatible`.
- **Each hard check has a unit test** that turns the verdict to `incompatible` with the right reason:
  - a detector removed;
  - a vocabulary of mostly unknown types;
  - an unknown role;
  - an unpinned ruleset profile;
  - an out-of-range `secs_since_last_alert`;
  - history under 7,200 s;
  - τ past the watermark;
  - a late event;
  - no orchestrator step covering τ.
- **Real data:** the M8 run is reported per τ with the reasons listed. The expected outcome is mostly `incompatible`; that is an accepted, honest result, not a failure.
- **No coupling:** nothing in `src/predict` imports `src/range` (T-I2).

## M10: Gated, labelled predictions on range runs

**Scope:** `POST /range/runs/{id}/predictions`. Predictions are stored in `range/runs/<run>/predictions.jsonl`. The UI's prediction intelligence panel has five rows: observed evidence, detected behaviour, next action, next new stage, observed outcome after the run.

**Acceptance:**
- **Incompatible:** τ returns 409 with the report; no model call is made (asserted by counting predictor calls).
- **Compatible:** τ returns an envelope with `origin: range`, `validated_for_source: false`, the vote-share note and the precondition. The UI shows "unvalidated on range telemetry".
- **Separation:** no range prediction appears in `results/`, in the AIT-ADS sessions, or in any metric table (T-I5).
- **Observed outcome:** shown only after the run, only with the evaluation overlay on, and labelled as orchestrator ground truth.

## M11: Range dataset and new model (separate research track, not Phase 11)

**Preconditions:**
- At least several labelled runs, with varied playbook orders like AIT-ADS's case-A variants.
- A written protocol, pre-registered before any training: features, folds (leave-one-run-out), metrics, thresholds.
- A **new model id**; `rf_recency_v1` is untouched.

**Acceptance is defined by that protocol, not here.**

---

## Requirement traceability (brief → milestone)

| Brief part | Covered by |
|---|---|
| B: controls, Presentation, cut-off and prediction, dossiers | Audit §2–§3; M0 |
| C: cyber-range architecture, isolation, lifecycle, snapshots, resources, emergency stop | Audit §5–§8; M2, M3, M7 |
| D: Suricata, Zeek and Wazuh; schema; adapters; timestamps; dedup; correlation; storage; streaming; health | Audit §9, §10, §16, §20; M4, M5, M6 |
| E: model contract, compatibility layer, source separation | Audit §11, §12; M9, M10, M11 |
| F: UI evolution per screen | Audit §4, §13; M1, M6, M10 |
| G: deliverables | This file and the audit |
| H: execution boundary | Gates ⛔; nothing built in this audit |
