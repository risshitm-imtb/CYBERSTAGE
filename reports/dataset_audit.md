# AIT Alert Data Set — Deep Audit (Phase 1B)

Audit date: 2026-11-29. Data: `data/raw/ait_ads/` (Zenodo record 8263181, v1, 18 Aug 2023), unmodified.
Method: single streaming pass per file (`src/data/audit_ait_ads.py`, line-by-line JSONL, 4 worker processes,
~21 s wall time, aggregate counters only). Reproduce with:

```
/opt/miniconda3/envs/cyberstage/bin/python -I src/data/audit_ait_ads.py data/raw/ait_ads reports results
```

Machine-readable outputs: `reports/dataset_statistics.csv` (per scenario × attack step),
`results/audit_raw_summary.json` (per file), `results/alert_types_by_step.csv` (alert type × step),
`results/step_background_excess.csv` (background-rate estimate per step).

---

## 1. Inventory and integrity

| Scenario | Wazuh file (MB) | Wazuh-file records | of which Suricata | AMiner file (MB) | AMiner records | Total | Paper total¹ |
|---|---:|---:|---:|---:|---:|---:|---:|
| fox | 491.4 | 462,523 | 11,084 | 8.9 | 10,581 | 473,104 | 473,104 |
| harrison | 632.9 | 583,754 | 67,384 | 8.7 | 10,194 | 593,948 | 593,948 |
| russellmitchell | 45.3 | 41,488 | 9,186 | 3.4 | 4,056 | 45,544 | 45,544 |
| santos | 145.4 | 126,513 | 44,112 | 3.6 | 4,266 | 130,779 | 130,779 |
| shaw | 74.8 | 68,539 | 16,692 | 1.9 | 2,243 | 70,782 | 70,782 |
| wardbeck | 96.6 | 88,204 | 24,510 | 2.6 | 3,053 | 91,257 | 91,257 |
| wheeler | 650.7 | 603,939 | 68,629 | 10.2 | 12,222 | 616,161 | 616,161 |
| wilson | 673.7 | 625,303 | 65,038 | 7.6 | 8,943 | 634,246 | 634,246 |
| **Total** | | **2,600,263** | **306,635** | | **55,558** | **2,655,821** | 2,655,821 |

¹ Landauer et al., *Introducing a New Alert Data Set for Multi-Step Attack Analysis*, Table "Alerts in scenarios" — https://arxiv.org/html/2308.12627

- Every count matches the publication exactly (Wazuh-native 2,293,628 / Suricata 306,635 / AMiner 55,558).
- 0 JSON parse errors, 0 blank lines, 0 unparsable timestamps in 2,655,821 records.
- Each file is JSONL (one object per line), which the official `analyze.py` also assumes.
- Suricata alerts are **inside the `*_wazuh.json` files** (Wazuh forwarded them); they are identifiable by
  `rule.description` starting with `"Suricata: "` and by the absence of `full_log`.
  Source: https://raw.githubusercontent.com/ait-aecid/alert-data-set/main/README.md
- `ait_ads.zip` lists the same 16 files with identical byte sizes as the extracted copies.
- No `"The average number"` alerts exist (the official script skips such lines; count here = 0).

## 2. Ground truth: `labels.csv`

- Columns `scenario, attack, start, end`; 79 rows (not 78: the file has no trailing newline).
- 10 attack actions; 8 scenarios × 10 rows, except **wheeler has 9 (no `cracking`)**, confirmed by the
  AIT-LDSv2 description: "No password cracking in attack chain" — https://zenodo.org/records/5789064
- `start`/`end` are Unix epoch seconds (float, all integral). They equal the UTC datetimes hard-coded in the
  official `attacktimes.py` (e.g. fox `network_scans` 1642507140 = 2022-01-18T11:59:00Z) —
  https://raw.githubusercontent.com/ait-aecid/alert-data-set/main/attacktimes.py
- Official phase assignment is half-open: `start <= t < end` (`attacktimes.get_phase`). This audit uses the same rule.
- `attacktimes.py` additionally defines `false_positive_test` and `false_positive_same_day` windows that are
  **not** in `labels.csv`. They are not used here.

### 2.1 Two independent attack cases, not one chain

The paper describes two attack cases: (A) a multi-step intrusion (scans → webshell upload → password cracking →
reverse shell → privilege escalation) and (B) DNSteal data exfiltration that "was designed to be already active
at the beginning of the data set and stop at a specific point in time" — https://arxiv.org/html/2308.12627

| Case | Actions |
|---|---|
| A — multi-step intrusion | network_scans, service_scans, wpscan, dirb, webshell, cracking, reverse_shell, privilege_escalation |
| B — exfiltration | service_stop (2 s), dnsteal (3,312–7,200 s) |

Chronological position of case B relative to case A (from `labels.csv`):

| Scenario | Case B relative to case A | Gap |
|---|---|---:|
| fox | before | 93,540 s (26.0 h) |
| santos | before | 97,121 s (27.0 h) |
| shaw | before | 59,338 s (16.5 h) |
| wardbeck | before | 219,451 s (61.0 h) |
| wheeler | before | 90,467 s (25.1 h) |
| wilson | before | 83,400 s (23.2 h) |
| harrison | after | 2,253 s (37.5 min) |
| russellmitchell | after | 33,145 s (9.2 h) |

**Consequence:** the `labels.csv` row order is *not* chronological and case B is not a continuation of case A.
Treating the 10 rows as one sequence would create transitions such as `dnsteal → network_scans` that have no
causal meaning.

### 2.2 Row order vs. chronology inside case A

- In **wheeler and wilson**, `dirb` (csv row 4) starts *before* `wpscan` (csv row 3).
- Chronological case-A orders observed:
  - O1 `ns → ss → wpscan → dirb → webshell → cracking → rs → pe`: fox, harrison, shaw, wardbeck
  - O2 `ns → ss → dirb → wpscan → webshell → cracking → rs → pe`: russellmitchell, santos, wilson
  - O3 `ns → ss → dirb → wpscan → webshell → rs → pe` (no cracking): wheeler

### 2.3 Overlaps, gaps, ambiguity

- **No overlapping intervals** in any scenario; 0 alerts fall in more than one interval.
- Inside each case, intervals are contiguous (`end_i == start_{i+1}`), with one exception:
  wheeler `webshell → reverse_shell` has a **35,644 s (9.9 h) unlabelled gap**.
- Interval boundaries are partly minute-rounded (e.g. fox `network_scans` 11:59:00–12:17:00), so the true
  start/end of short steps is uncertain by up to tens of seconds. Long steps (`network_scans` up to 3,346 s,
  `cracking` 1,621–2,432 s, `dnsteal` 3,600 s) are coarse windows, not event-level labels.

## 3. Timestamps and timezone

### 3.1 Formats found

| Field / branch (official precedence) | Format | TZ info | Records |
|---|---|---|---:|
| Wazuh `data.timestamp` (Suricata) | `2022-01-21T00:17:54.308261+0000` | explicit +0000 | 306,635 |
| Wazuh `predecoder.timestamp` (fast.log) | `01/21/2022-00:17:54.308214` | none | 306,723 |
| Wazuh `predecoder.timestamp` (syslog) | `Jan 21 01:03:08` | none, **no year** | 287,911 |
| Wazuh `full_log` Apache access | `[18/Jan/2022:12:18:30 +0000]` | explicit, **all +0000** | 1,696,191 |
| Wazuh `full_log` Apache error | `[Tue Jan 18 …2022]` | none | 2,691 |
| Wazuh `full_log` audit | `audit(1642204801.159:657)` | epoch (UTC) | 112 |
| Wazuh `@timestamp` (all records) | `2022-01-15T02:32:32.000000Z` | explicit Z | 2,600,263 |
| AMiner `LogData.DetectionTimestamp[-1]` | epoch float | epoch (UTC) | 55,558 |

(Branch counts are pooled over the 8 files; per-file counts are in `results/audit_raw_summary.json`.
Apache access counts include 168 `other_vhosts_access.log` records. The fast.log row is Wazuh's own rules on
Suricata's `fast.log` — see §5 for why it mirrors the Suricata row.)

### 3.2 Can the ISO `@timestamp` reliably match ground-truth intervals?

**Yes.** For every one of the 2,600,263 Wazuh-file records, `@timestamp` equals the time derived by the official
parsing chain within < 1 s, and assigning phases with `@timestamp` instead of the official time changes the
phase of **0** records. For all 55,558 AMiner records, `Timestamps[-1]` equals `DetectionTimestamp[-1]` within
< 1 s and no record has more than one detection timestamp.

Evidence that everything is UTC: Apache access logs carry explicit `+0000` offsets in all 1,696,191 cases,
audit/AMiner times are epoch seconds, and these agree with `@timestamp` (Z) to < 1 s. Labels are UTC epochs.

**Assumptions (inherited from the official parser, cannot be verified further from the alerts alone):**
syslog and fast.log timestamps have no timezone and are taken as UTC; syslog has no year and 2022 is assumed
(safe: all data are 2022-01-14 … 2022-02-08, no year boundary). The Wazuh top-level `id` (e.g. `1686147193.86593`)
encodes the 2023 *replay* time and must not be used as an event time.

### 3.3 Data time spans

| Scenario | First alert (UTC) | Last alert (UTC) | Case A window | Case B window |
|---|---|---|---|---|
| fox | 01-15 00:00 | 01-19 23:55 | 01-18 11:59–13:14 | 01-17 09:04–10:00 |
| harrison | 02-04 00:00 | 02-08 23:59 | 02-08 07:05–08:37 | 02-08 09:14–11:15 |
| russellmitchell | 01-21 00:00 | 01-24 23:39 | 01-24 03:01–04:38 | 01-24 13:50–14:50 |
| santos | 01-14 00:00 | 01-17 23:51 | 01-17 11:15–11:59 | 01-16 07:16–08:16 |
| shaw | 01-25 00:00 | 01-30 23:31 | 01-29 14:37–15:21 | 01-28 21:08–22:08 |
| wardbeck | 01-19 00:00 | 01-23 23:59 | 01-23 12:10–12:55 | 01-20 22:12–23:12 |
| wheeler | 01-26 00:00 | 01-30 23:54 | 01-30 07:35–17:52 | 01-29 05:27–06:27 |
| wilson | 02-03 00:00 | 02-08 23:50 | 02-07 10:57–11:48 | 02-06 10:47–11:47 |

All labelled intervals lie inside the data span of both detectors.

## 4. Alert distribution across attack steps

Full table: `reports/dataset_statistics.csv`. Summary of totals (Wazuh-native + Suricata + AMiner):

| Step | fox | harrison | russellm. | santos | shaw | wardbeck | wheeler | wilson |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| network_scans | 323 | 296 | 8 | 104 | 12 | 3 | 643 | 190 |
| service_scans | 270 | 829 | 367 | 123 | 3 | 163 | 270 | 329 |
| wpscan | 9,527 | 9,709 | 6,359 | 6,567 | 1,478 | 1,509 | 13,323 | 6,459 |
| dirb | 410,564 | 416,011 | 4,522 | 4,522 | 4,522 | 4,522 | 417,542 | 428,885 |
| webshell | 2 | 32 | 5 | 15 | 1 | 15 | 10 | 41 |
| cracking | 559 | 1,256 | 14 | 777 | 753 | 756 | — | 1,287 |
| reverse_shell | 1 | 20 | 3 | 4 | 5 | 6 | 25 | 18 |
| privilege_escalation | 17 | 94 | 24 | 57 | 54 | 41 | 53 | 31 |
| service_stop | 2 | 6 | 2 | 3 | 2 | 2 | 2 | 2 |
| dnsteal | 388 | 3,239 | 711 | 832 | 105 | 23 | 466 | 2,866 |
| *outside all intervals* | 51,451 | 162,456 | 33,529 | 117,775 | 63,847 | 84,217 | 183,827 | 194,138 |

Observations:

1. **Extreme imbalance.** `dirb` holds 95.8 % of all in-interval alerts (1,691,090 of 1,764,581). In the four
   "extensive scanning" scenarios (fox, harrison, wheeler, wilson) it produces ~410–429 k alerts in 17–26 min,
   mostly `Web server 400 error code`. Any per-alert representation is dominated by this one step.
2. **Many alerts per step.** Most steps produce bursts (median 105 alerts per step-instance over the 79
   instances; maximum 428,885). One attack step ≠ one alert.
3. **No attack step is completely silent** — every one of the 79 labelled step-instances has ≥ 1 alert when the
   three detectors are combined. But several are near-silent: fox `reverse_shell` (1), fox `webshell` (2),
   shaw `webshell` (1), shaw `service_scans` (3), wardbeck `network_scans` (3), russellmitchell `reverse_shell` (3),
   every `service_stop` (2–6).
4. **Identical dirb footprint in the four "basic scanning" scenarios:** russellmitchell, santos, shaw and wardbeck
   each have exactly 4,459 Wazuh + 63 AMiner = 4,522 dirb alerts with the same 8 alert types (deterministic
   wordlist). These test folds are near-copies of each other for this step.

### 4.1 Per-detector coverage gaps (steps with 0 alerts from a detector)

- **AMiner sees no `network_scans`** in 7/8 scenarios (shaw: 9); none for dnsteal in russellmitchell and shaw;
  none for wardbeck `reverse_shell`.
- **Wazuh/Suricata see no `service_stop`** in 7/8 scenarios (harrison: 4) — it is essentially AMiner-only
  (`New service_start/stop parameter combination in Audit`), as the paper states.
- **Wazuh/Suricata see nothing** for fox `webshell`, fox `reverse_shell`, shaw `webshell`,
  russellmitchell `reverse_shell` (AMiner only).

So Wazuh and AMiner are complementary; neither alone covers all steps.

### 4.2 Background noise inside attack windows (time-based labels are noisy)

Labels are time windows, so every benign alert that happens during a window inherits the attack label.
For each step we estimated the background expectation as (rate of the same alert type outside all labelled
intervals in that scenario) × (step duration), then the clipped excess (`results/step_background_excess.csv`).
This is a crude estimate (no diurnal adjustment; clipping biases excess upward):

- **Clean (≥ 95 % excess):** `wpscan`, `dirb` (all scenarios), `service_scans` (7/8; harrison 66 %),
  `service_stop`; `privilege_escalation` is 85–100 %.
- **Heavily contaminated:** `dnsteal` (0–53 % excess; shaw 0 %, wheeler 0.9 %, wardbeck 21 %), `cracking`
  (28–62 %), `network_scans` in four scenarios (wardbeck 0 %, russellmitchell 6 %, harrison 13 %, santos 19 %),
  `reverse_shell` (25–56 % in six scenarios), `webshell` (41–56 % in five scenarios).
- The dominant contaminating types are benign: `Dovecot Authentication Success`, `IDS event.`,
  `ClamAV database update`.
- The AIT-LDSv2 page states that for shaw "Data exfiltration is not visible in DNS logs", consistent with the
  0 % excess measured — https://zenodo.org/records/5789064

Password cracking (John the Ripper) presumably runs on the attacker's host, so the 27–40 min cracking window
may contain few or no victim-side traces. **Unverified** — the alerts in the window are mostly background types.

Event-level labels (`event_label`) exist only if the AIT-LDSv2 raw logs and AIT-NDS are joined (official
`analyze.py`, `do_event_labeling`); they are **not** part of the AIT-ADS download and were not used.

## 5. Duplicates and missing fields

**Duplicates**

| Kind | Wazuh files (sum) | AMiner files (sum) |
|---|---:|---:|
| Byte-identical lines | 0 | 585 (shaw 211, wardbeck 267, …) |
| Content duplicates¹ | 1,341 | 1,144 |
| Duplicate Wazuh `id` | 0 | n/a |
| **Suricata mirrored by Wazuh `fast.log` rules** | **306,635 pairs** | n/a |

**Systematic double-counting of Suricata detections.** Every Suricata alert (`data.timestamp`, signature text)
has a Wazuh twin produced by Wazuh rules 20100/20101/20151/20152/20162 (`IDS event.`, `Multiple IDS alerts
for same id.`, …) on `/var/log/suricata/fast.log` in the same second. Verified exactly in shaw
(16,692 Suricata vs 16,708 fast.log alerts; 16,692 matched by second) and russellmitchell (9,186 vs 9,186;
all matched). Pooled: 306,635 Suricata vs 306,723 fast.log-derived Wazuh alerts. The twins carry less information
(generic "IDS event." instead of the signature), so Phase 2 should keep one copy (recommended: Suricata eve).

¹ Wazuh: identical record ignoring `id` and `rule.firedtimes`. AMiner: same integer second, component,
host and raw log lines. These are ≤ 0.1 % of records; they are probably repeated detections of the same log line
and will be kept but flagged (decision for Phase 2).

**Field presence**

- Wazuh-file records: `@timestamp`, `id`, `location`, `rule.id`, `rule.description`, `rule.level`,
  `rule.groups`, `agent.ip/name/id` present in 100 %.
  `full_log` is missing exactly in the 306,635 Suricata records. `rule.mitre` is present only in
  403,026 (15.5 %) records and is dominated by T1078 *Valid Accounts* on benign Dovecot logins (see
  `attack_label_mapping.md` §3), so it is not a usable label.
- AMiner records: all checked fields (`AnalysisComponentName/Type/Identifier`, `TrainingMode`,
  `LogData.Timestamps/DetectionTimestamp/RawLogData/LogResources`, `AMiner.ID`) present in 100 %.
- AMiner `TrainingMode: true` in 4,739 records (8.5 %); only 13 of them fall inside attack steps
  (cracking ×5, wardbeck service_stop ×2, wardbeck dnsteal ×6).

## 6. Wazuh vs. AMiner

| Aspect | Wazuh (+ Suricata) | AMiner |
|---|---|---|
| Detection type | Signature/rule-based (Suricata: network signatures) | Anomaly-based, trained on the scenario's own logs |
| Volume | 2,600,263 (97.9 %) | 55,558 (2.1 %) |
| Alert identity | `rule.id` + `rule.description` (Suricata: signature text) | `AnalysisComponentType` + `AnalysisComponentName` |
| Host field | `agent.ip` | `AMiner.ID` (IP) |
| Time field | `@timestamp` (ISO Z) | `DetectionTimestamp` (epoch) |
| Context | `full_log`, `location`, rule level/groups | `RawLogData`, `LogResources`, affected log paths |
| Strengths | scans, dirb, wpscan, privilege escalation (sudo/su rules), DNS (Suricata .biz queries) | service_stop, webshell/reverse shell (high-entropy / new Apache patterns), audit anomalies |
| Weakness | silent on webshell/reverse shell in some scenarios | blind to network_scans |

## 7. Unresolved issues

1. **Semantics of the `dnsteal` interval.** The paper says exfiltration is active *from the start* and stops at
   a point in time, but `labels.csv` places `dnsteal` in a 1–2 h window *after* `service_stop`. What this window
   represents (e.g. trailing DNS traces) is not documented in the sources read. **Unverified.**
2. **Host roles.** Raw IPs are scenario-specific (87 distinct IPs, 0 shared by all scenarios, 7 shared by ≥ 2).
   A role mapping (e.g. intranet_server, mail) is in the official repo's `server_configs/`, which has not been
   downloaded.
3. **Cracking-window content** (§4.2) — whether any victim-side alert is truly caused by cracking.
4. **Event-level ground truth** is unavailable without AIT-LDSv2 (~14–39 GB per scenario unpacked).
5. Minute-rounded boundaries (§2.3) make boundary bins ambiguous.
