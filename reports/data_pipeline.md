# Data Pipeline (Phase 2)

Date: 2026-11-29. No model has been trained. Raw files in `data/raw/ait_ads/` were only read.

## 0. How to run

```
P=/opt/miniconda3/envs/cyberstage/bin/python
$P -m src.preprocessing.extract_alerts   # streaming JSONL -> data/processed/alerts/<scenario>.parquet (~19 s)
$P -m src.pipeline                       # bins + samples for 10 s (primary) and 1/30/60 s (sensitivity) (~4 s)
$P -m pytest -q tests                    # 42 tests, including 32 leakage tests
```

| Stage | Module | Output (git-ignored) |
|---|---|---|
| Config | `configs/pipeline.yaml`, `configs/stage_mapping.yaml`, `configs/server_configs_manifest.csv` | — |
| Labels / cases / stages | `src/data/labels.py` | — |
| Host roles | `src/preprocessing/host_roles.py` | — |
| Alert extraction + dedup | `src/preprocessing/extract_alerts.py` | `data/processed/alerts/*.parquet`, `extraction_stats.json` |
| Bins + labels | `src/sequence/bins.py` | `data/processed/bins/bins_<b>s/<sc>_{bins,tokens}.parquet` |
| Segments, targets, causal features | `src/sequence/samples.py` | `data/sequences/bins_<b>s/{samples,features}.parquet` |
| LOSO folds + fold-fitted transform | `src/training/folds.py` | `data/sequences/bins_<b>s/folds.json` |
| Runner | `src/pipeline.py` | `data/sequences/bins_<b>s/summary.json` |

## 1. Server configurations (Q4)

- **Source:** the 8 YAML files in `server_configs/` of github.com/ait-aecid/alert-data-set, pinned to commit
  `ce927ddaeaa674f6909e1de676fa7dc293e393bd`. Saved unmodified and read-only in `data/raw/server_configs/`.
  - Every file's git blob SHA-1 matches the GitHub API (`configs/server_configs_manifest.csv`).
  - Listing: https://api.github.com/repos/ait-aecid/alert-data-set/contents/server_configs
- **Contents:** 237 host entries (22–36 per scenario) with hostname, groups, IP addresses and the users
  configured on each host. **Every host declares `timezone: UTC`**, which independently confirms the UTC
  assumption from Phase 1.
- **Mapping:** every alert IP (87 in total) maps to exactly one host entry. There are 0 unmapped alerts.
- **Roles derived:** `role = config key`, except hosts in group `ext_mail`, which become `ext_mail`. Their keys
  are person-specific (`davey_mail`, `smith_mail`, …) and would identify the scenario.
  - The 10 roles that raise alerts appear in **all 8** scenarios: `inet_firewall, inet_dns, vpn, webserver,
    cloud_share, mail, ext_mail, monitoring, intranet_server, internal_share`.
- **Features derived:** per-window alert counts by role (`c:w<W>|R:<role>`).
  - IPs are used only for the lookup. They are kept in `alerts/*.parquet` for traceability and never appear in
    a feature.
- **Side finding for the stage mapping:** `attacker_0` is in groups `attacker, internet`. This supports the
  external-Reconnaissance reading of `network_scans`/`service_scans` (`configs/stage_mapping.yaml`).

## 2. Alert extraction and deduplication

Both raw files are streamed line by line, and the output is written in 100 k-row chunks.

| Field | Wazuh / Suricata | AMiner |
|---|---|---|
| `t` | `@timestamp` (validated in Phase 1) | `DetectionTimestamp[-1]` |
| `alert_type` | `W:<rule.id>` / `S:<signature_id>` | `A:<ComponentType>:<ComponentName>` |
| `host_role` | from `agent.ip` | from `AMiner.ID` |
| flags | `is_content_dup`, `is_unpaired_fast` | `is_content_dup`, `aminer_training` |

**Suricata mirror deduplication.**
- Pass 1 collects each Suricata eve alert's key: (agent IP, timestamp in µs, signature ID).
- Pass 2 drops a Wazuh `/var/log/suricata/fast.log` alert **only** if it consumes one matching key (1:1).
- The keys are exact: the fast.log predecoder timestamp carries the same microseconds as the eve timestamp, and
  the signature ID is parsed from `[1:<sid>:<rev>]`.
- Result: **306,635 of 306,635** Suricata alerts paired, with 0 eve alerts left without a mirror.
- 88 fast.log alerts have no Suricata twin (harrison 27, shaw 16, wheeler 45). They are **kept** and flagged.
  These are Wazuh rules 20100–20162 (`IDS event.`, …).
- The Suricata copy is the one kept, because it carries the specific signature rather than the generic
  "IDS event." text.

**Content duplicates:** 1,530 records are flagged, not dropped (`dedup.drop_content_duplicates: false`).

| Scenario | Read | Mirrors dropped | Usable | Wazuh | Suricata | AMiner |
|---|---:|---:|---:|---:|---:|---:|
| fox | 473,104 | 11,084 | 462,020 | 440,355 | 11,084 | 10,581 |
| harrison | 593,948 | 67,384 | 526,564 | 448,986 | 67,384 | 10,194 |
| russellmitchell | 45,544 | 9,186 | 36,358 | 23,116 | 9,186 | 4,056 |
| santos | 130,779 | 44,112 | 86,667 | 38,289 | 44,112 | 4,266 |
| shaw | 70,782 | 16,692 | 54,090 | 35,155 | 16,692 | 2,243 |
| wardbeck | 91,257 | 24,510 | 66,747 | 39,184 | 24,510 | 3,053 |
| wheeler | 616,161 | 68,629 | 547,532 | 466,681 | 68,629 | 12,222 |
| wilson | 634,246 | 65,038 | 569,208 | 495,227 | 65,038 | 8,943 |
| **Total** | **2,655,821** | **306,635** | **2,349,186** | 1,986,993 | 306,635 | 55,558 |

Of the usable alerts, **1,752,199** fall inside case-A intervals, and 96.5 % of those are dirb.

## 3. Bins (Q5)

- **Grid:** `origin = floor(first alert) − b + φ·b`, with φ ~ U[0,1) drawn from a seed (`grid_phase_seed`),
  the scenario name and the bin size. The grid depends only on the first alert time. The function takes no
  labels, which a test checks.
  - No label boundary falls on a bin edge for any of the 4 sizes × 8 scenarios. The minimum distance is checked
    to be > 1 ms.
- **Labels:** a bin takes action *a* if *a* covers ≥ 50 % of the bin. Otherwise it is `UNKNOWN`, never
  `BENIGN`.
  - Bins are tagged `A`, `B` or `U`.
  - `is_boundary` marks bins that are only partly covered or touch two intervals.
- **Missing-observation information:**
  - `is_empty` (no alerts in the bin);
  - counts per source;
  - `obs_<detector>`: the detector has produced at least one alert at or before this bin.
  - A first version also used each detector's *last* alert time. The future-information test caught this, and
    it was removed, because the end of a detector's log is not known in advance.

### 3.1 Bins per scenario (primary, 10 s)

| Scenario | Bins | Case A | Case B | UNKNOWN | Empty | Samples |
|---|---:|---:|---:|---:|---:|---:|
| fox | 43,175 | 455 | 332 | 42,388 | 35,503 | 455 |
| harrison | 43,199 | 555 | 720 | 41,924 | 15,721 | 555 |
| russellmitchell | 34,436 | 584 | 360 | 33,492 | 29,977 | 584 |
| santos | 34,511 | 264 | 360 | 33,887 | 16,647 | 264 |
| shaw | 51,667 | 265 | 360 | 51,042 | 43,544 | 265 |
| wardbeck | 43,197 | 273 | 360 | 42,564 | 34,413 | 273 |
| wheeler | 43,166 | 137 | 360 | 42,669 | 28,921 | 135 |
| wilson | 51,782 | 310 | 360 | 51,112 | 34,371 | 310 |
| **Total** | **345,133** | **2,843** | **3,212** | **339,078** | **239,097** | **2,841** |

`service_stop` (2 s) never reaches 50 % of a bin at ≥ 10 s, so it gets 0 bins. It is case B, so this does not
affect the primary data.

### 3.2 Sensitivity configurations (designed; built, not yet modelled)

| Bin | Bins | Case-A bins | Samples | Distinct features | Case-A step-instances with 0 bins |
|---:|---:|---:|---:|---:|---|
| 1 s | 3,451,271 | 28,433 | 28,411 | 364 | 0 / 63 |
| **10 s** | 345,133 | 2,843 | 2,841 | 292 | **0 / 63** |
| 30 s | 115,051 | 946 | 945 | 288 | 2 / 63 (shaw service_scans, wilson webshell) |
| 60 s | 57,528 | 468 | 468 | 217 | **23 / 63** (e.g. every scenario but santos loses privilege_escalation) |

**Experiment design (for after the baselines are approved):**
1. Train and evaluate the same models with identical LOSO folds at b ∈ {1, 10, 30, 60} s.
2. Compare with **per-step-instance** metrics: one prediction per step-instance at 25/50/75 % elapsed
   (`eval_step_elapsed_frac`), plus macro-F1 over next-action classes. Per-bin accuracy is not comparable
   across sizes, because the sample counts differ by a factor of 60.
3. Report the label-coverage loss in the table above as part of the result. At 60 s, a step that has no bin
   cannot be recognised.
4. Grid-phase robustness: repeat the 10 s configuration with 3 different `grid_phase_seed` values.
5. Fix in advance, at the 10 s primary, everything else (windows in seconds, vocabulary rule, models), so that
   only the bin size varies.

## 4. Case-A sequences and the wheeler gap (Q1, Q3)

- Each scenario's case-A intervals are taken in chronological order. A segment is split wherever an unlabelled
  stretch exceeds `max_gap_s = 300 s`. Every other within-case interval is contiguous (gap 0 s), so any
  threshold between 0 and 35,644 s gives the same result.
- **Wheeler, investigated:**
  - Gap: `webshell` ends at 2022-01-30 07:57:08 UTC and `reverse_shell` starts at 17:51:12, an interval of
    **35,644 s (9.90 h)**.
  - It contains 17,220 alerts: 10,191 Suricata, 7,019 Wazuh, 10 AMiner.
  - The dominant types (Suricata TLS invalid record/handshake, Dovecot logins) run at about 1.8–1.9× the
    scenario's average rate. This is consistent with working-hours user activity.
  - The rate of AMiner `Unusual occurrence frequencies of Apache Access logs` is 12× higher, but that is 1 alert.
  - The paper notes AMiner alerts in this interval (https://arxiv.org/html/2308.12627). The AIT-LDSv2 page gives
    wheeler's attack time as one window, "2022-01-30 07:35 – 2022-01-30 17:53" (https://zenodo.org/records/5789064).
  - Whether the attacker did anything during the gap is **not documented** in the sources read.
- **Decision:**
  - Wheeler = 2 segments: `[network_scans, service_scans, dirb, wpscan, webshell]` and
    `[reverse_shell, privilege_escalation]`.
  - The gap bins stay `UNKNOWN` and produce no targets.
  - The `webshell → reverse_shell` transition is **not** created. The 2 wheeler webshell bins (10 s) are
    therefore censored, meaning they have no primary target and no sample.
  - The config flag `targets.include_cross_gap_targets` exists for a later, explicitly labelled sensitivity
    analysis. It is off.
- **Case B** bins are kept as `label_case = B` in the bin tables and produce no samples.

## 5. Prefix samples and targets (Q2)

- **One sample per case-A bin** that has a primary target.
- **Columns:**
  - `current_action` and `current_stage`: auxiliary;
  - `next_action`: **primary**; the next action within the segment, or `END` after the last action of the
    chain;
  - `next_stage`: **secondary**; the next *different* stage, or `END`;
  - flags `is_boundary` and `label_fraction`;
  - `eval_step_elapsed_frac`: for evaluation only.
- **Original action labels are preserved.** Stages come only from `configs/stage_mapping.yaml`.
- **Causal features**, computed from observations only:
  - for windows of {10, 60, 300, 900} s converted to whole bins, raw counts over bins `(i−k, i]` of each alert
    type, each host role, each source, plus the number of non-empty bins;
  - `secs_since_last_alert`, capped at 3600;
  - `obs:<detector>`.
  - Windows may reach back before the attack. Those bins are real observations labelled UNKNOWN; their labels
    are never used.
- **Inside each fold** (`FoldTransformer`):
  - the vocabulary is fitted on the training scenarios only;
  - an alert-type column is kept only if it occurs in ≥ 2 training scenarios. Otherwise it goes into
    `c:w<W>|UNK`. At 10 s, 9 of the 76 tokens occur in only one scenario's samples;
  - `log1p` is applied to the counts.

### 5.1 Training samples per LOSO fold (10 s)

| Test scenario | Train samples | Test samples | Fold columns | Test samples using UNK |
|---|---:|---:|---:|---:|
| fox | 2,386 | 455 | 257 | 90 |
| harrison | 2,286 | 555 | 252 | 555 |
| russellmitchell | 2,257 | 584 | 256 | 91 |
| santos | 2,577 | 264 | 256 | 44 |
| shaw | 2,576 | 265 | 260 | 117 |
| wardbeck | 2,568 | 273 | 260 | 0 |
| wheeler | 2,706 | 135 | 256 | 135 |
| wilson | 2,531 | 310 | 253 | 91 |

Every harrison and wheeler test sample has a non-zero UNK count. They contain alert types that occur in only
one of the seven training scenarios, so these types are deliberately not given a column of their own.

### 5.2 Next-action transitions and class distribution (10 s)

There are **11 unique next-action transitions**. That is 10 action→action transitions plus
`privilege_escalation → END`; `webshell → reverse_shell` is excluded by the gap rule.

| current → next | samples |
|---|---:|
| cracking → reverse_shell | 1,520 |
| network_scans → service_scans | 601 |
| dirb → webshell | 281 |
| dirb → wpscan | 225 |
| service_scans → wpscan | 82 |
| webshell → cracking | 33 |
| reverse_shell → privilege_escalation | 32 |
| privilege_escalation → END | 27 |
| wpscan → dirb | 15 |
| wpscan → webshell | 13 |
| service_scans → dirb | 12 |

| next_action | n | % | | next_stage | n | % |
|---|---:|---:|---|---|---:|---:|
| reverse_shell | 1,520 | 53.5 | | EXECUTION | 1,520 | 53.5 |
| service_scans | 601 | 21.2 | | INITIAL_ACCESS | 1,229 | 43.3 |
| wpscan | 307 | 10.8 | | CREDENTIAL_ACCESS | 33 | 1.2 |
| webshell | 294 | 10.3 | | PRIV_ESC | 32 | 1.1 |
| cracking | 33 | 1.2 | | END | 27 | 1.0 |
| privilege_escalation | 32 | 1.1 | | | | |
| dirb | 27 | 1.0 | | | | |
| END | 27 | 1.0 | | | | |

The class balance is driven by step **duration**, not attack structure. The cracking windows (27–40 min)
produce 53.5 % of all samples, even though Phase 1 found them mostly background. A majority-class baseline
therefore scores 53.5 % accuracy. Macro-F1 and per-step-instance evaluation (§3.2) are required.

## 6. Leakage tests (`tests/test_leakage.py`, 32 tests, all pass)

| Risk | Test(s) | Result |
|---|---|---|
| Future information | synthetic: future alerts added → prefix features unchanged; real (all 4 bin sizes, 15 random samples each): features recomputed with all later bins removed == stored features | pass (an earlier version **failed** and exposed the `obs_*` flags' use of last-alert time; fixed) |
| Label boundaries | grid takes no labels; moving labels changes neither origin nor features; no label start/end on a bin edge (4 sizes × 8 scenarios); scrambling label columns leaves real features identical | pass |
| Scenario identity / raw IPs / absolute time | no IPv4 pattern, scenario name, person-named host or configured username in any feature name; no time/epoch/bin index/label/eval columns; max \|value\| < 1e7; every role token exists in all 8 server configs | pass |
| Preprocessing outside folds | folds disjoint and complete; vocabulary fitted on train only (test-only token → UNK; train matrix independent of test rows); real folds: every column comes from training scenarios; single-scenario tokens → UNK | pass |
| Unknown ≠ benign | no `BENIGN` label; UNKNOWN bins carry case `U`; every sample comes from an `A` bin with the same action | pass |
| Cross-gap transitions | every sample's current→next transition has gap ≤ 300 s; no wheeler webshell samples; `crosses_gap` never true | pass |
| Case B excluded | no case-B action as current or next | pass |
| Suricata dedup | mirrors dropped == Suricata eve == kept Suricata; remaining mirror-rule alerts are exactly the unpaired ones | pass |

Plus 7 unit tests (bin labelling, short intervals, segment split and censoring, next-different-stage, roles,
windows, counts) and 3 audit tests. **42/42 pass.**

## 7. Unresolved data-quality issues

1. **Time-window labels.** Benign alerts inside a window inherit its label. This affects cracking (53.5 % of
   samples) most of all. There are no event labels without AIT-LDSv2.
2. **Very few samples for short steps at 10 s:** webshell 33, reverse_shell 32, privilege_escalation 27 and
   wpscan 28 samples across 8 scenarios, with 1–9 bins per step-instance. Per-class estimates will be noisy.
3. **Identical dirb footprint** in the 4 basic-scan scenarios (2–3 bins each). This is a near-duplicate test
   pattern.
4. **The semantics of the dnsteal interval** and the wheeler gap activity are undocumented (only case B and
   UNKNOWN bins are affected).
5. **Minute-rounded label boundaries.** 62 samples (2.2 %) are boundary bins and are flagged, not removed.
   Phase 3 must decide whether to evaluate them.
6. **88 unpaired fast.log alerts and 1,530 content duplicates** are kept and flagged. Their effect is negligible
   (< 0.1 %) but has not been tested.
7. **AMiner `TrainingMode`** alerts are kept and flagged (`aminer_training`).
8. **The `secs_since_last_alert` cap (3,600 s)** is a design choice. It has not been tuned and must not be
   tuned on test folds.
