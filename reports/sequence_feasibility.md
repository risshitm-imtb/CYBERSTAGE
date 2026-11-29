# Sequence Feasibility (Phase 1C)

Inputs: `reports/dataset_audit.md`, `reports/attack_label_mapping.md`, `reports/dataset_statistics.csv`.
No model has been trained. Everything below is a proposal for Phase 2, backed by the audited numbers.

## 1. Reconstructing attack sequences

- **Ground-truth sequence** for each scenario: sort the `labels.csv` rows by `start` (*not* by row order; see the
  audit §2.2). Split them into case A (8 actions, 7 in wheeler) and case B (`service_stop`, `dnsteal`).
- **Observation sequence** for each scenario: merge `<scenario>_wazuh.json` and `<scenario>_aminer.json`, then
  sort by time:
  - Wazuh: `@timestamp`. It is validated as equal to the official time for 100 % of records (audit §3.2).
  - AMiner: `DetectionTimestamp[-1]`.
  - Ties: stable sort by (source, original line number).
- **Deduplication** before sequencing:
  - Drop the Wazuh `fast.log` mirror rules (20100/20101/20151/20152/20162) and keep the Suricata eve twin.
    This removes 306,723 records.
  - Flag, but keep, the ≤ 0.1 % content duplicates.
- **Episodes.** Case A per scenario is the primary episode (8 episodes in total). The unlabelled 9.9 h gap
  in wheeler stays inside the episode and is labelled `NONE`.

## 2. Aligning alerts with ground-truth steps

- Assign each alert the step whose half-open interval `[start, end)` contains its time, matching the official
  `get_phase`; otherwise `NONE`. There are no overlaps, so the assignment is unique.
- These are **time-based (window) labels, not event labels.** Benign alerts inside a window inherit the attack
  label. Estimated background share: dnsteal up to 100 %, cracking 38–72 %, several network_scans, webshell and
  reverse_shell windows 40–100 % (audit §4.2). This is label noise and must be reported. Event-level labels would
  require AIT-LDSv2 and are out of scope unless you approve the download.
- **Do not reuse the official `filter.py` as a preprocessing step.** It "removes false positives by only
  selecting alerts that occur during attack phases", which means it selects using the labels. Applied to a test
  scenario, that is direct label leakage. Any noise filter has to be learned on the training scenarios only, for
  example by excluding alert types whose background rate is high outside the attack windows.
  Source: https://raw.githubusercontent.com/ait-aecid/alert-data-set/main/README.md

## 3. Representing chronological observations

Raw per-alert tokens are unusable as-is: `dirb` alone produces up to 428,885 alerts in 20 minutes.

**Recommended: fixed time bins of bags of alert types.**

| Element | Choice | Reason |
|---|---|---|
| Time grid | Fixed bins anchored at the scenario's first record. Never aligned to label boundaries | Aligning bins to label boundaries would leak the labels |
| Bin size | 10 s primary; 5 s and 30 s for sensitivity | At 10 s, 8 of 79 step-instances fit in a single bin (`service_stop` is 2 s long); at 30 s it is 25 and at 60 s it is 48 |
| Alert type vocabulary | Wazuh `rule.id`; Suricata signature; AMiner `AnalysisComponentType` + `Name`. Vocabulary fitted on the training folds, with an `UNK` bucket | 36 rule/component ids occur inside attack windows; 25 of them occur in all 8 scenarios, so the vocabulary is stable |
| Bin features | `log1p(count)` per type, plus counts per source (Wazuh/Suricata/AMiner), plus the number of distinct hosts | Compresses dirb bursts. Keeps the complementary detector coverage (audit §4.1) |
| Host | No raw IPs (87 distinct; none shared by all scenarios). Optional role mapping from the official `server_configs/` (not downloaded) | Raw IPs would identify the scenario |
| Time features | Only relative and causal ones: seconds since the previous non-empty bin, seconds since the first non-empty bin of the prefix | Absolute dates and times of day differ per scenario, so they would identify it |
| Bin label | The step covering the bin start, with a flag on bins that straddle a boundary, so they can be excluded or weighted | Boundaries are partly minute-rounded |

For the HMM, use the same bins. Hidden state = attack step (or `NONE`), emission = the bin's alert-type vector
(multinomial or categorical over the dominant type), with a supervised initialisation from the training folds.

## 4. Partial prefixes and targets

For an episode with bins `b_1 … b_T` and a prefix ending at bin `t`:

- **Input:** bins `b_1 … b_t` only. Either the full prefix (for the HMM, filtered forward probabilities) or a
  causal sliding window of the last *W* bins plus cumulative counts (for the RF).
- **Targets** (computed from the ground truth only, never fed back as input):
  1. `current_action(t)`: the step containing `b_t`. This is an auxiliary task, the recognition problem.
  2. `next_action(t)`: the next *different* action after `current_action(t)` in the chronological case-A
     sequence. `END` after `privilege_escalation`.
  3. `next_stage(t)`: the next *different* stage after `stage(current_action(t))`, using the mapping table.
     `END` after `PRIV_ESC`.
- Bins in `NONE` before the first step, and in the wheeler gap: the target is `next_action` = the next
  upcoming step, so for example the wheeler gap predicts `reverse_shell`. This must be decided explicitly (open
  question Q3).
- **Prefix fractions for evaluation:** in addition to per-bin metrics, evaluate one prediction per
  step-instance after 25 %, 50 % and 75 % of the step has elapsed. This weights each step equally, rather than
  letting long steps such as cracking (up to 244 bins at 10 s) dominate.

### 4.1 How informative is the next-step target? (numbers from `labels.csv`)

| Level | Episodes | Transition instances | Distinct transitions | Next target from the *true* current label |
|---|---:|---:|---:|---|
| Action (case A) | 8 | 55 | 11 | Deterministic, except `service_scans → {wpscan 4, dirb 4}`, `wpscan → {dirb 4, webshell 4}`, `dirb → {wpscan 4, webshell 4}`, `webshell → {cracking 7, reverse_shell 1}` |
| Stage (case A) | 8 | 31 | 5 | Deterministic, except `INITIAL_ACCESS → EXECUTION` (wheeler only) |

The transition baseline therefore has a high ceiling whenever it is given the true current label. It must be
given the **predicted** current label (or the observed alerts), not the ground truth.

## 5. Is there enough data?

- **Bins (10 s, case A only):** 2,870 labelled bins across 8 episodes. That is enough samples for an RF and a
  small supervised HMM.
- **Independent units:** only **8 episodes**, with 55 action transitions and 31 stage transitions. Bins within
  an episode are strongly autocorrelated, so the effective sample size is close to the number of
  step-instances (63 in case A: 8 × 8 minus wheeler's missing cracking).
- **Rare steps:** `webshell` (1–41 alerts), `reverse_shell` (1–25) and `service_stop` (2–6) give very few bins
  with evidence. Expect high variance in per-class recall.
- **Verdict:** meaningful experiments are feasible for *alert-based current/next step recognition*, provided
  the results are reported per scenario with variance (for example a bootstrap over the 8 folds), and the
  conclusions are framed as a small-sample study. Learning transition structure from step sequences alone is
  **not** meaningful: there are 55 transitions and the sequences are nearly deterministic.

## 6. Leave-one-scenario-out (LOSO) validation

**Feasible:** 8 folds; train on 7 scenarios, test on 1. Every action occurs in ≥ 7 scenarios, so no fold has an
unseen class, with these caveats:

- When wheeler is held out, `webshell → reverse_shell` never occurs in training.
- When any other scenario is held out, wheeler is the only training example of a missing `cracking` step.
- The four basic-scanning scenarios (russellmitchell, santos, shaw, wardbeck) have identical dirb footprints
  (4,522 alerts each). Holding out one of them still leaves three near-copies in training, which inflates dirb
  recognition. Report extensive-scan and basic-scan folds separately as well.
- Fit everything inside the fold: vocabulary, scaling, noise filter, HMM parameters, transition counts and
  class priors.

## 7. Leakage risks and mitigations

| Risk | Evidence | Mitigation |
|---|---|---|
| Scenario identity from IPs and hosts | 0 of 87 IPs shared by all scenarios | Drop raw IPs; use roles or counts instead |
| Absolute time / date | Each scenario has unique dates and attack start hours | Relative, causal time features only |
| Label-derived filtering | Official `filter.py` keeps only in-phase alerts | Never apply it to test data; learn filters inside the fold |
| Label-aligned bins | Bins that start at `start` timestamps reveal where the steps begin | Fixed grid anchored at the first record |
| "Time since attack start" feature | Defined from the labels | Forbidden. Use "time since first non-empty bin of the prefix" |
| Future information in prefixes | Centered windows, whole-episode normalisation, HMM smoothing (forward-backward) | Causal windows; HMM *filtering* only (forward algorithm) |
| Random bin-level CV | Neighbouring bins are near-identical | LOSO only |
| Case B mixed into case A | Spurious `dnsteal → network_scans` transitions in 6 scenarios | Separate episodes |
| Suricata double-counting | 306,635 mirrored pairs | Keep one copy |
| Majority-class trivially high | `NONE` dominates the timeline; dirb dominates the alerts | Macro-F1 and balanced accuracy; evaluate per step-instance |

## 8. Open questions for you (to decide before Phase 2)

- **Q1.** Case A only as the primary experiment, with case B (exfiltration) excluded or handled as a separate
  episode? *Recommended: case A only.*
- **Q2.** Primary target: `next_action` (the 8 case-A actions plus END), with `next_stage` secondary?
  *Recommended: yes*, because the stage level is deterministic.
- **Q3.** Should `NONE` bins inside an episode (before the first step, the wheeler gap) be included as inputs
  with the "next upcoming step" target, or excluded?
- **Q4.** Download the official `server_configs/` (small YAML files from GitHub) for a host-role mapping?
  Should AIT-LDSv2 event labels (large) be considered later?
- **Q5.** Bin size: 10 s primary, with 5 s and 30 s for sensitivity?
