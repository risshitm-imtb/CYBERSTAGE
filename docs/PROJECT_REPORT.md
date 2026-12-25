# CyberStage: Predicting the Next Stage of an Ongoing Cyberattack

**Project report: from the first dataset audit to the Live Attack Version (29 Nov – 19 Dec 2026)**

Engineering mini project: *Machine Learning-Based Prediction of the Next Stage of an Ongoing Cyberattack from Partial
Network Behaviour.* Repository: https://github.com/risshitm-imtb/CYBERSTAGE (MIT licence).

---

## Contents

1. [Summary](#1-summary)
2. [Problem and research question](#2-problem-and-research-question)
3. [Dataset: AIT-ADS](#3-dataset-ait-ads)
4. [Method](#4-method)
5. [Experiments and results](#5-experiments-and-results)
6. [The deployed model: rf_recency_v1](#6-the-deployed-model-rf_recency_v1)
7. [System architecture](#7-system-architecture)
8. [The CyberStage application](#8-the-cyberstage-application)
9. [Live cyber-range integration (Phase 12)](#9-live-cyber-range-integration-phase-12)
10. [Three data sources, kept apart](#10-three-data-sources-kept-apart)
11. [Testing and verification](#11-testing-and-verification)
12. [How to run it](#12-how-to-run-it)
13. [Project timeline](#13-project-timeline)
14. [Limitations and honest notes](#14-limitations-and-honest-notes)
15. [Future work](#15-future-work)
16. [Repository map and references](#16-repository-map-and-references)

---

## 1. Summary

An intrusion-detection system tells a defender that something is happening. CyberStage tries to answer the next
question: **given the alerts seen so far during an attack, what will the attacker do next?**

- **Data:** the public AIT Alert Data Set (AIT-ADS): 2,655,821 Wazuh, Suricata and AMiner alerts from 8 simulated
  enterprise networks, each attacked by the same multi-step intrusion, with labelled attack-step times.
- **Model:** a Random Forest (500 trees) on 315 causal features. These are alert counts over 10 s to 15 min windows,
  plus "how recently was each alert type seen" over 2 h. There are two targets: the **next attack action** (8 classes)
  and the **next attack stage** (5 classes).
- **Validation:** leave-one-scenario-out (LOSO). Every result comes from a network the model never trained on. The
  model choice itself was made by **nested** LOSO, so the reported estimate is unbiased.
- **Result:** next-action macro-F1 is **0.623 / 0.757 / 0.769** at 25 / 50 / 75 % of an attack step. A
  majority-class baseline scores 0.025, and a label-permuted control scores at chance. Next-stage macro-F1 is
  **0.800 / 0.824 / 0.862**.
- **Product:** a local web application (backend API + dashboard). Its landing page, **Live Attack**, injects one step
  of a real recorded intrusion. The held-out model then predicts the attacker's next move live, and the call is
  scored against what the attacker actually did.
- **Honesty by design:**
  - The model is valid only *during* an attack, so the API refuses predictions unless that is declared.
  - Simulated and live-lab data never reach the model.
  - Every number shown in the app traces back to a file in the repository.

---

## 2. Problem and research question

Multi-step attacks follow a chain: reconnaissance → initial access → credential access → execution → privilege
escalation. If a defender can anticipate the next link while the attack is still under way, they can act before it
happens: patch, block or isolate.

**Research question.** From the partial, time-ordered sequence of IDS alerts observed *before* a cut time τ, can a
model predict:
1. the **next attack action** (primary target; 8 classes including END), and
2. the **next attack stage** (secondary target; 5 classes)?

**Constraints fixed at the start (CLAUDE.md):**
- Scientific validity comes before speed.
- Validation is leave-one-scenario-out.
- Vocabularies, filters and class weights are fitted inside each training fold.
- Raw IP addresses, absolute timestamps and anything after τ are never model inputs.
- The original attack labels are preserved; the stage taxonomy is an extra, documented column.
- No label-derived filtering.

---

## 3. Dataset: AIT-ADS

**Source:** AIT Alert Data Set, Zenodo record 8263181 (v1, 18 Aug 2023). Landauer, Skopik and Wurzenberger (2024),
*Introducing a New Alert Data Set for Multi-Step Attack Analysis*, CSET '24.

### 3.1 Contents (verified by a streaming audit, Phase 1)

| Scenario | Wazuh-file records | of which Suricata | AMiner records | Total |
|---|---:|---:|---:|---:|
| fox | 462,523 | 11,084 | 10,581 | 473,104 |
| harrison | 583,754 | 67,384 | 10,194 | 593,948 |
| russellmitchell | 41,488 | 9,186 | 4,056 | 45,544 |
| santos | 126,513 | 44,112 | 4,266 | 130,779 |
| shaw | 68,539 | 16,692 | 2,243 | 70,782 |
| wardbeck | 88,204 | 24,510 | 3,053 | 91,257 |
| wheeler | 603,939 | 68,629 | 12,222 | 616,161 |
| wilson | 625,303 | 65,038 | 8,943 | 634,246 |
| **Total** | **2,600,263** | **306,635** | **55,558** | **2,655,821** |

- Every count matches the publication exactly.
- There were 0 parse errors and 0 unparsable timestamps.
- Files were processed line by line and never loaded whole.
- Suricata alerts live *inside* the Wazuh files (Wazuh forwarded them).

**Detectors:**
- **Wazuh:** host rules from logs, such as SSH, PAM, Apache and mail.
- **Suricata:** network intrusion-detection signatures.
- **AMiner:** log-anomaly detection.

### 3.2 Ground truth

`labels.csv` has 79 rows, `scenario, attack, start, end`, in epoch seconds with half-open intervals `[start, end)`.
The row order is **not** chronological, so rows are sorted by `start`.

There are two independent attack cases:
- **Case A, the multi-step intrusion**: network_scans → service_scans → wpscan / dirb → webshell → cracking →
  reverse_shell → privilege_escalation. wheeler has no cracking step.
- **Case B, exfiltration**: service_stop, dnsteal. It is kept out of the case-A chain, so there are no meaningless
  transitions such as `dnsteal → network_scans`.

### 3.3 Stage taxonomy (an extra column; original labels kept)

| Action | Stage | MITRE ATT&CK |
|---|---|---|
| network_scans | RECON | T1595 Active Scanning (alt. T1046) |
| service_scans | RECON | T1046 Network Service Discovery |
| wpscan | RECON | T1595.002 Vulnerability Scanning |
| dirb | RECON | T1595.003 Wordlist Scanning |
| webshell | INITIAL_ACCESS | T1190 Exploit Public-Facing Application; T1505.003 Web Shell |
| cracking | CREDENTIAL_ACCESS | T1110.002 Password Cracking |
| reverse_shell | EXECUTION | T1059.004 Unix Shell |
| privilege_escalation | PRIV_ESC | T1078 Valid Accounts |

The next-stage target is the next *different* stage, so it never names RECON. Mapping and evidence:
`reports/attack_label_mapping.md`, `configs/stage_mapping.yaml`.

---

## 4. Method

### 4.1 Pipeline (Phase 2)

1. **Streaming extraction** (`src/preprocessing/`). Each alert becomes a row `(t, source, alert_type, host_role)`.
   - **Alert time:** Wazuh `@timestamp`; AMiner `LogData.DetectionTimestamp[-1]`.
   - **Alert type:** `W:<Wazuh rule id>`, `S:<Suricata signature id>` or `A:<AMiner detector>:<message>`.
   - **Duplicates:** Wazuh's `fast.log` copies of Suricata alerts are paired one-to-one with the original and
     dropped.
   - **Host role:** IP addresses are mapped to scenario-independent roles (webserver, mail, intranet_server, …) and
     never used as features.
2. **Binning** (`src/sequence/bins.py`). 10 s bins on a per-scenario grid that never sees labels; boundary bins are
   flagged.
3. **Samples and targets** (`src/sequence/samples.py`). 2,841 ten-second samples inside case-A steps. The target is
   the next action and the next stage.
4. **Causal features** (`src/features/window_features.py`), computed at the exact cut time τ from alerts with
   `t < τ` only:
   - counts per alert type, host role and detector over windows of 10, 60, 300 and 900 s;
   - the number of non-empty sub-windows;
   - seconds since the last alert (capped at 3,600 s);
   - "detector observing" flags;
   - from Phase 3C, **recency**: per alert type, `max(0, 7200 − seconds since that type was last seen)`.

### 4.2 Evaluation protocol

- **Leave-one-scenario-out (LOSO), 8 folds.** Vocabularies, UNK buckets and class weights are fitted inside each
  training fold. An alert type gets its own column only if it appears in at least 2 training scenarios.
- **Checkpoints.** One prediction at 25, 50 and 75 % of every eligible step: 62 steps × 3 = 186 checkpoints. This
  measures how prediction improves as more of the step is seen.
- **Metric.** Macro-F1, pooled over test folds, with 95 % confidence intervals from 2,000 bootstrap resamples of the 8
  test scenarios.
- **Controls:** a majority-class baseline, a transition-probability baseline, and a label-permutation negative
  control.
- **No hyper-parameter tuning on test folds.** Settings are fixed in `configs/*.yaml` before each run, with seed
  20261129.

---

## 5. Experiments and results

### 5.1 Phase 3: baselines and first models

Next-action macro-F1 at 25 / 50 / 75 % of a step:

| Model | 25 % | 50 % | 75 % |
|---|---:|---:|---:|
| Majority class | 0.025 | 0.025 | 0.025 |
| Transition probabilities | 0.096–0.133 (range over the three checkpoints) | | |
| Hidden Markov Model | 0.167–0.247 (range over the three checkpoints) | | |
| **Random Forest** | **0.388** [0.33, 0.42] | **0.525** [0.44, 0.59] | **0.633** [0.52, 0.73] |
| RF on permuted labels (control) | 0.053 | 0.044 | 0.082 |

- The Random Forest was the only model with substantial skill, and it improved as more of the step was observed.
- The permutation control fell to chance, which is evidence against leakage.
- Next-stage macro-F1 for the RF: 0.605 / 0.619 / 0.795.

### 5.2 Phase 3B: robustness, sensitivity and errors

1. **Background noise was not driving the model.** Removing ClamAV and periodic background alerts changed macro-F1 by
   −0.03 to +0.05, and every confidence interval included 0.
2. **10 s bins stay.** 60 s bins were clearly worse. 1 s bins were statistically the same as 10 s and cost 2.3× the
   memory.
3. **Errors come from missing evidence.** Accuracy was 0.54–0.71 when step-indicative alerts were present, and
   0.15–0.25 with only background alerts.
4. **History helps.** "Time since each alert type was last seen" (≤ 2 h) added +0.24 / +0.23 / +0.14 macro-F1.
5. **Recommendation: no LSTM/GRU.** With 8 attack sequences (55 transitions), a recurrent model has very little to
   learn from, and the history signal is already captured by a cheap, explainable feature.

### 5.3 Phase 3C: nested validation (model selection without bias)

There were two pre-registered candidates: **A** (the Phase 3 features) and **B** (A plus recency). Nested LOSO
selected B by an inner loop that never saw the outer test scenario. **B was chosen in 8 of 8 outer folds.**

| Next action | 25 % | 50 % | 75 % |
|---|---:|---:|---:|
| Original RF (A) | 0.388 | 0.525 | 0.633 |
| **Nested selection (B)** | **0.623** [0.540, 0.700] | **0.757** [0.677, 0.812] | **0.769** [0.684, 0.831] |

- B beat A in 8 of 8 scenarios at 25 % (sign test p = 0.008) and in 7 of 8 at 50 % (p = 0.016).
- At 75 % the gain was not consistent (5 of 8).

### 5.4 Phase 3D: robustness to imperfect telemetry

25 pre-registered perturbations were tested on the 186 checkpoints, 14 of them with 20 seeds each. The table shows mean
next-action macro-F1 over the checkpoints (clean: 0.716):

| Perturbation | Mean macro-F1 | Reading |
|---|---:|---|
| 10 % of alerts dropped | 0.696 | Mild |
| 50 % dropped | 0.588 | Degrades gradually |
| Without Suricata | 0.719 | Suricata adds almost nothing |
| Without AMiner | 0.434 | AMiner is essential |
| Without Wazuh | 0.336 | Wazuh is essential |
| All alerts delayed 60 s | 0.239 | **Timing is critical** |
| Timestamp jitter σ = 10 s | 0.604 | Sensitive |
| 10 % of alert types corrupted | 0.162 | **Alert identity is critical** |
| 10 % spurious alerts added | 0.352 | Sensitive to injected noise |

**Lesson:** the model depends on the exact sensor set, the exact alert vocabulary and accurate timing. This shaped
everything later: the strict input checks, the precondition gate, and the decision not to feed live-lab data into
it (§9).

---

## 6. The deployed model: rf_recency_v1

**What it is:**
- Phase 3C candidate B, frozen. Random Forest, 500 trees, `max_features = sqrt`, `class_weight = balanced`, seed
  20261129.
- One forest per target. There are 315 features: 256 window counts, 55 recency values, the time since the last alert
  and 3 detector flags.

**Nine models:**
- **one final model**, trained on all 8 scenarios;
- **8 fold models**, each trained without one scenario. Demonstrations always use the fold model that **never saw the
  scenario being shown**.

**Integrity:**
- `models/rf_recency_v1/manifest.json` pins the SHA-256 of every model file.
- It also pins the hashes of 7 inference source files and the configs.
- Loading fails closed if anything differs. Model files are pickles, so they are loaded only through
  `src.predict.artifacts.load_model`.

**Confidence:**
- Each prediction reports the trees' **vote share**, which is not a calibrated probability.
- It also reports a **held-out reliability band**: how often predictions in the same vote-share band were correct on
  other scenarios. The bands are low < 0.6, mid 0.6–0.8 and high ≥ 0.8, with scenario-bootstrap intervals.

**Precondition (R-1):**
- The model was trained and evaluated only *inside* attack steps. It is **not an attack detector**.
- The API therefore refuses any prediction unless the caller declares "an attack step is in progress" (by an analyst
  or an orchestrator).
- It also refuses if there is less than the 2-hour recency window of history before τ.

Model card: `models/rf_recency_v1/MODEL_CARD.md`.

---

## 7. System architecture

```
 raw AIT-ADS files ─▶ trusted SHA-256 manifest ─▶ raw-alert adapter ─▶ Predictor ─▶ backend API ─▶ CyberStage app
 (data/raw, read-only)  (configs/raw_data_manifest.json)  (cuts at τ)     (rf_recency_v1)  (127.0.0.1:8000)  (127.0.0.1:5173)
                                                                              ▲
                                                     held-out reliability bands ┘
```

### 7.1 Backend (`src/backend/`, Starlette)

**Loopback-only, by construction:**
- the settings refuse any non-loopback host;
- a guard checks the exact Host and Origin headers;
- only JSON bodies up to 64 KiB are accepted.

**Sessions:**
- Loading a recorded scenario verifies its files against the manifest. Sessions live in memory with an idle timeout.
- A single worker slot runs model work, because the forest already uses every core.

**Routes:**

| Route | Purpose |
|---|---|
| `GET /health`, `/status`, `/model`, `/scenarios` | Health, readiness, model card and reliability, recorded scenarios |
| `POST/GET/DELETE /sessions…` | Load a recorded intrusion (final or held-out model) |
| `POST /sessions/{sid}/predictions` | One prediction at cut time τ (precondition required) |
| `POST /sessions/{sid}/timelines`, `GET /jobs/{jid}` | Predictions at many cut times |
| `GET /sessions/{sid}/activity` | Alert counts per time bin and detector |
| `GET /sessions/{sid}/alerts` | Top alert types and host roles before τ (Live Attack) |
| `GET /reference/{scenario}` | Ground-truth steps and checkpoints, for comparison only; off by default |
| `GET /range/status`, `/range/events` | Live cyber-range telemetry feed, read-only; off by default |

The **audit log** (`logs/backend_audit.jsonl`) records every session, prediction and precondition declaration. Full
reference: `docs/api.md`.

### 7.2 Frontend (`app/`)

- Vanilla HTML, CSS and ES modules, with no build step and no framework. It is served by
  `python -m http.server … -b 127.0.0.1`.
- **Design tokens** in `app/styles/theme.css`, with dark and light themes. A soft ice-blue accent is used for the
  system and violet only for model output. Text contrast is checked by tests.
- **Fixture mode** (`?fixtures=1`) renders recorded API responses for screenshots and tests, and labels itself as
  such.

---

## 8. The CyberStage application

Five destinations in the sidebar. Every other page is a tab of one of them.

| Area | Pages | Purpose |
|---|---|---|
| **Live Attack** (landing) | Inject and predict · Lab telemetry | Inject a real recorded intrusion and watch the model call the next move; the live-lab sensor feed |
| **Attack Simulation** | Environment · Attack story · Exercises | A scripted, fictional attack on a fictional network, explained step by step; never sent to the model |
| **Investigations** | Library · Attack replay · Evidence Explorer · Workspace · Dossiers | Recorded attacks: replay with a movable cut time, inspect evidence, write incident dossiers |
| **AI Model** | Prediction · How the model works · Performance | What the model predicts, how it works, and its validated performance |
| **System** | Overview · Data integrity · Settings | Health, dataset fingerprints, preferences |

### 8.1 Live Attack (the expo feature)

Press **Inject attack**. CyberStage:
1. picks one step of one of the 8 real recorded intrusions at random (about 60 different steps, without recent
   repeats);
2. loads the **fold model that never trained on that intrusion**;
3. asks it **live** at 25, 50 and 75 % of the step. These are the research checkpoints, and the model sees only alerts
   before each cut time;
4. reveals the attacker's **recorded** next move and scores the call: correct or missed, with a running total.

**What the page shows:**
- **Attack in progress:**
  - the step, its stage and plain description, its MITRE technique;
  - when it was recorded, the step length and the current cut time;
  - the attack chain stage by stage, marked **NOW**, **PREDICTED** and **ACTUAL NEXT**.
- **CyberStage prediction:** the predicted next move and stage, a confidence ring and top-3 vote shares, and the calls
  at each checkpoint, with the number of alerts read.
- **What the sensors saw:** the most frequent real alert types in the 15 minutes before the cut, each with its sensor,
  description, rule ID and count, plus the hosts involved and a 2-hour activity chart.
- **Why this call:**
  - alerts in the last 10 s, 1 min, 5 min and 15 min;
  - time since the last alert;
  - which detectors were observing;
  - the share of unknown alert types;
  - the 7 intrusions the model trained on;
  - a suggested defender response, labelled as an analyst playbook, not model output.

Every call is a real API prediction, and the page says so.

**Typical behaviour:** many calls are correct with high agreement, for example 92 % for "Service scan" after a network
scan. Some are hard, for example 30 % agreement on "Privilege escalation" after a reverse shell. Misses do occur,
consistent with the measured 0.76 macro-F1. These are failure modes the research reports explain (wpscan vs dirb
order, missing in-step evidence).

**How it works:**
- The cut times come from the reference endpoint, so the expo uses `configs/backend_expo.yaml`, which turns that
  endpoint on and allows 8 sessions.
- The page declares the precondition as the **orchestrator**, because it injected the step and knows it is running.

### 8.2 Attack Simulation

`sim/attack.py` generates deterministic, clearly labelled **synthetic** events:
- they use only documentation IP ranges (RFC 5737);
- no packet, socket or process is ever created;
- there are three exercises that follow the documented attack orders.

Rule matches are computed in the browser. The simulation is **never** an input to the model: synthetic events would
have to copy the alert types of each action, which would make any prediction circular.

### 8.3 Investigations and Replay

- Load a recorded scenario and drag the cut time τ along an activity strip.
- Declare the precondition and predict, or run a 200-point timeline.
- Each prediction shows the vote shares, the held-out reliability band, and the evidence used: alert counts, unknown
  alert types, unmapped hosts and ignored future alerts.
- Evidence Explorer, Workspace and Dossiers let an analyst collect evidence and export a JSON incident report.

---

## 9. Live cyber-range integration (Phase 12)

**Goal:** connect a real isolated lab to the app. The lab is an Ubuntu 24.04 VM on a Windows laptop, with Suricata,
Wazuh and optionally Zeek.

**Built (Mac side, `src/range/`, off by default):**
- **Event schema** `cyberstage.range.event.v1`:
  - fields: timestamp, sensor, kind (detection / observation / health), event type, the sensor's own severity,
    source and destination, description, and a reference to the raw record;
  - unknown fields and control characters are rejected;
  - a Zeek event can never be a "detection".
- **Ingest listener** (`python -m src.range.ingest`). A separate process, never the main API. It:
  - binds one explicit private IP (never 0.0.0.0);
  - accepts only allow-listed source addresses (/24 at most);
  - requires an **HMAC-SHA256 signature** with a 5-minute expiry;
  - caps size, requests per second and events per minute;
  - drops duplicate events;
  - writes accepted events to an append-only spool.
- **Read-only feed** on the main API and the **Lab telemetry** page, labelled "LIVE CYBER-RANGE TELEMETRY". Sensor
  detections are kept apart from CyberStage's own counts. Connection states: not running, waiting, live, stale.
- **Sender** for the lab side: Python standard library only. It converts Suricata eve.json, Wazuh alerts.json and Zeek
  JSON into the schema.
- 56 tests, including mutation checks: removing the allow-list or the signature check makes tests fail.

**Pre-integration audit finding: the model must not be fed live-lab events.**
- 20 of its 49 windowed alert types and 5 of its 10 most important features come from AIT's AMiner configuration, and
  the lab has no AMiner. Without AMiner, held-out macro-F1 already fell from 0.716 to 0.434 in Phase 3D.
- Training scenarios had 23k–495k Wazuh alerts of realistic background traffic; a quiet single-VM lab has almost
  none.
- The 10 host roles are AIT's testbed roles.
- Phase 3D showed that a changed sensor set, vocabulary or timing collapses performance.

Live-lab telemetry is therefore **displayed, never predicted on**. Every range response states `ml.used: false`. The
honest path to live prediction is a new, labelled lab dataset and a separately validated model.

Setup and protocol: `docs/range.md`.

---

## 10. Three data sources, kept apart

| Source | What it is | Model use | Where |
|---|---|---|---|
| **AIT-ADS recorded data** | Real alerts from 8 recorded intrusions | **Yes**, validated with LOSO; demos use held-out fold models | Live Attack, Investigations, AI Model |
| **Attack Simulation** | Scripted, fictional events | **Never** | Attack Simulation |
| **Live cyber-range** | What the lab's own sensors report | **Never** (`ml.used: false`) | Live Attack → Lab telemetry |

Tests enforce the separation. For example, `src/range` may not import the model, features, training or scikit-learn.

---

## 11. Testing and verification

| Suite | Size | Covers |
|---|---|---|
| `python -m pytest -q tests` | 28 test files; 1,022 tests at the last full run (18 Dec), plus the expo additions | Pipeline, leakage, features, models, artifacts, raw adapter, backend (sessions, predictions, hardening, docs-match-code), fixtures, Phase 3D, range ingest, `/alerts` |
| `node --test app/test/*.test.mjs` | 150 tests | Routes and navigation, view models, theme contrast and token parity, simulation safety, Live Attack logic and honesty checks |
| `python -m pytest -q sim` | — | Simulation generator: no network or process access, determinism |
| Opt-in full checks | — | All 186 checkpoints through the raw adapter and the backend reproduce the research predictions exactly (`RAW_ADAPTER_FULL=1 BACKEND_FULL=1`, about 1 h) |

**Other verification:**
- **Reproducibility:** the frozen fold models reproduce the Phase 3C held-out predictions exactly (3,027 rows,
  tolerance 1e-12), and refitting is deterministic.
- **Leakage guards:** features are computed only from `t < τ`, the bin grid is label-free, inner selection never sees
  the outer test scenario, and a permutation control falls to chance.
- **UI checks:** automated browser checks at desktop and phone widths in both themes (no overflow, no console
  errors), plus an automated click sweep of every page.

---

## 12. How to run it

**Requirements:** Python 3.12 environment `cyberstage` (`requirements.txt`), the AIT-ADS files in `data/raw/ait_ads/`,
and the frozen models in `models/rf_recency_v1/`. The binaries are not in git; see `docs/reproduce.md`.

```
# Terminal 1: API (expo settings: reference overlay on, 8 sessions; loopback only)
/opt/miniconda3/envs/cyberstage/bin/python -m src.backend --config configs/backend_expo.yaml

# Terminal 2: the app
/opt/miniconda3/envs/cyberstage/bin/python -m http.server 5173 -d app -b 127.0.0.1 --protocol HTTP/1.1
```

1. Open **http://127.0.0.1:5173** (exactly this address; the API allows only this origin).
2. Live Attack loads the 8 recorded intrusions once, about 2 minutes, until it shows "8 intrusions armed · ready".
3. Press **Inject attack**.

For everyday use without the reference overlay, run `python -m src.backend`.

---

## 13. Project timeline

| Date (2026) | Phase | Delivered |
|---|---|---|
| 29 Nov | 1–3C | Dataset audit; streaming pipeline; LOSO baselines, RF and HMM; robustness and error analysis; nested validation selecting RF + recency |
| 29 Nov – 10 Dec | 4 | Frozen `rf_recency_v1` (9 models), predictor, raw-alert adapter, trusted raw-data manifest, localhost API, reliability bands, first dashboard |
| 9 Dec | 3D | Robustness to missing, delayed, jittered, corrupted and spurious alerts |
| 10–13 Dec | 5 | Theme and design foundation, shared components, Sessions, Replay and Model screens, release QA |
| to 18 Dec | 6–10 | Redesign and design system, guided judge experience, attack simulation, attack track, five-area product (investigations, evidence, dossiers, presentation mode), UI refinement |
| 18 Dec | 11 | Architecture audit and roadmap; precondition gate (R-1); dossier backup; lab virtualisation research |
| 18–19 Dec | 12 | Live cyber-range ingestion (Mac side), pre-integration audit of the Ubuntu lab |
| 19 Dec | Expo | **Live Attack Version**: inject-and-predict landing page, `/alerts` route, five-item navigation, calmer visual system |

---

## 14. Limitations and honest notes

- **Small data.** There are 8 scenarios from one testbed and 62 evaluable steps. Confidence intervals are about ±0.05
  to ±0.11, and per-scenario results vary.
- **One environment.** The alert vocabulary is specific to AIT's Wazuh, Suricata and AMiner configuration. Other
  networks will mostly produce unknown alert types.
- **Not a detector.** The model assumes an attack step is in progress. Outside attacks its output is meaningless,
  which is why the API requires the declaration.
- **Vote share is not a probability.** Reliability bands are historical accuracy on other scenarios, and their edges
  were chosen after inspecting results.
- **Hard cases:** wpscan vs dirb (the scenarios split 4 : 4 on their order) and steps with no step-specific alerts.
- **Final model has no held-out score.** Reported performance belongs to the training *procedure* (nested LOSO). The
  demos therefore use fold models.
- **Live Attack replays recorded data.** It is real data and real live predictions, but not a live network.
- **Live lab:** the listener has been tested on loopback only, not yet over the LAN to the Ubuntu VM. Transport is
  signed but not encrypted.

---

## 15. Future work

1. **A labelled lab dataset.** Run scripted, non-destructive attack chains in the isolated Ubuntu lab with Suricata
   and Wazuh, record ground-truth step times, and train and validate a separate `range_*` model (leave-one-run-out).
2. **Compatibility gate.** Report, for live telemetry, the vocabulary coverage, detector set, history length and
   distribution shift, and refuse prediction unless it is compatible.
3. **Pull-based transport** over SSH (no listening port on the Mac) as the default lab link.
4. **More scenarios and testbeds** before considering sequence models (GRU/LSTM). With 8 sequences they are not
   justified yet.

---

## 16. Repository map and references

| Path | Contents |
|---|---|
| `src/data/`, `src/preprocessing/`, `src/sequence/`, `src/features/` | Audit, extraction, bins, samples, causal features |
| `src/training/`, `src/models/`, `src/experiments/` | LOSO folds, models, Phase 3B/3C/3D experiments |
| `src/predict/` | Final training, artifacts, Predictor, raw adapter, reliability |
| `src/backend/` | Localhost API |
| `src/range/` | Live cyber-range ingestion (Phase 12) |
| `app/` | The CyberStage application (`js/views/live.js` is Live Attack) |
| `sim/` | Synthetic attack-simulation generator |
| `configs/` | Pipeline, models, stage mapping, backend (default and expo), range ingest |
| `models/rf_recency_v1/` | Manifest, model card, reliability bands |
| `reports/` | Every phase's design and results report |
| `docs/` | `api.md`, `reproduce.md`, `range.md`, this report |
| `tests/`, `app/test/` | Python and JavaScript tests |

**Key reports:**
- `reports/dataset_audit.md`
- `reports/attack_label_mapping.md`
- `reports/phase3_experiments.md`
- `reports/phase3b_robustness.md`
- `reports/phase3c_nested_validation.md`
- `reports/phase3d_robustness.md`
- `reports/phase4_summary.md`
- `reports/phase11_architecture_audit.md`

**References:**
- Landauer, M., Skopik, F., Wurzenberger, M. (2024). *Introducing a New Alert Data Set for Multi-Step Attack
  Analysis.* CSET '24. Data: https://zenodo.org/records/8263181
- MITRE ATT&CK, https://attack.mitre.org/ (technique IDs in §3.3).
- Breiman, L. (2001). Random Forests. *Machine Learning* 45, 5–32.
