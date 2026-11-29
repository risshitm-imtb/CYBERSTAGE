# Attack-Action Labels → Higher-Level Stages (Phase 1B research question)

**Answer (2026-11-29).** A defensible mapping exists for the eight case-A actions into five coarse stages, based on
MITRE ATT&CK tactics, and it is recorded below *alongside* the original labels (never instead of them). But two
things limit what it can be used for. (1) The labels are tool-level **attack actions**, not stages, and four of the
eight (`network_scans`, `service_scans`, `wpscan`, `dirb`) collapse into a single stage. (2) After the mapping,
the case-A stage order is **identical in all eight scenarios**, except that wheeler skips one stage. So "next stage
given the current stage" is deterministic, and the real ML problem is recognising the current stage from noisy,
partial alerts. `service_stop` and `dnsteal` belong to a separate exfiltration case and are kept outside the
case-A stage chain.

## 1. Sources of evidence

| Evidence | What it says | Source |
|---|---|---|
| AIT-LDSv2 attack list | Scans (nmap, WPScan, dirb), webshell upload (CVE-2020-24186), password cracking (John the Ripper), privilege escalation, remote command execution, data exfiltration (DNSteal); "attack parameters and their execution orders vary in each dataset" | https://zenodo.org/records/5789064 |
| AIT-ADS paper | Two attack cases: (A) multi-step attack, (B) DNSteal exfiltration that is already active at the start and is stopped later; the paper itself notes "there may be arbitrary many steps from the same kill chain stage" and cites the Action-Intent Framework as a way to map alerts to stages | https://arxiv.org/html/2308.12627 |
| CVE-2020-24186 | wpDiscuz 7.0–7.0.4 lets unauthenticated users upload any file type, including PHP, via `wmuUploadFiles` (i.e. remote code execution) | https://cveawg.mitre.org/api/cve/CVE-2020-24186 |
| AIT-LDSv2 label example | Privilege escalation lines are labelled `attacker_change_user, escalate` (`su` to an existing user) | https://zenodo.org/records/5789064 |
| Wazuh alerts in the window | `User successfully changed UID` (5304), `Successful sudo to ROOT executed` (5402) and `First time user executed sudo` (5403) occur **only** in `privilege_escalation` windows (8/8, 8/8, 6/6 scenarios) | this audit, `results/alert_types_by_step.csv` |
| MITRE ATT&CK pages (tactic per technique) | listed in §2 | attack.mitre.org (URLs in §2) |

## 2. Proposed mapping (original label preserved)

| Original action (`attack`) | Tool / mechanism (source) | ATT&CK technique → tactic | Proposed stage | Confidence |
|---|---|---|---|---|
| `network_scans` | nmap host/port scan (LDSv2) | T1595 Active Scanning → **Reconnaissance** ([T1595](https://attack.mitre.org/techniques/T1595/)); if the scan is run from inside the network, T1046 Network Service Discovery → **Discovery** ([T1046](https://attack.mitre.org/techniques/T1046/)) | `RECON` | High for the stage, medium for the tactic (attacker location relative to the network is **unverified**) |
| `service_scans` | nmap service scan (LDSv2) | same as above | `RECON` | High / medium |
| `wpscan` | WPScan (WordPress vulnerability scanner) | T1595.002 Vulnerability Scanning → Reconnaissance ([T1595](https://attack.mitre.org/techniques/T1595/)) | `RECON` | High |
| `dirb` | dirb (web content brute-forcing) | T1595.003 Wordlist Scanning → Reconnaissance ([T1595](https://attack.mitre.org/techniques/T1595/)) | `RECON` | High |
| `webshell` | Upload of a PHP webshell via CVE-2020-24186 | T1190 Exploit Public-Facing Application → **Initial Access** ([T1190](https://attack.mitre.org/techniques/T1190/)); T1505.003 Web Shell → Persistence ([T1505.003](https://attack.mitre.org/techniques/T1505/003/)) | `INITIAL_ACCESS` | High |
| `cracking` | John the Ripper on obtained password hashes | T1110.002 Password Cracking → **Credential Access** ([T1110.002](https://attack.mitre.org/techniques/T1110/002/)) | `CREDENTIAL_ACCESS` | High (but few victim-side traces; see the audit, §4.2) |
| `reverse_shell` | Reverse shell for remote command execution | T1059.004 Unix Shell → **Execution** ([T1059.004](https://attack.mitre.org/techniques/T1059/004/)); a Command-and-Control reading is also plausible (**unverified**: the ATT&CK C2 technique was not checked) | `EXECUTION` | Medium |
| `privilege_escalation` | `su` with a cracked password, then `sudo` to root (LDSv2 label example, Wazuh 5304/5402/5403) | T1078 Valid Accounts, whose tactics include **Privilege Escalation** ([T1078](https://attack.mitre.org/techniques/T1078/): "Stealth, Persistence, Privilege Escalation, Initial Access") | `PRIV_ESC` | High for the stage; the technique choice is an inference |
| `service_stop` | Attacker stops the running DNSteal exfiltration service (paper: detected by AMiner as anomalous) | No clean fit. ATT&CK T1489 Service Stop is an **Impact** technique for stopping *victim* services ([T1489](https://attack.mitre.org/techniques/T1489/)), which is not what happens here | `EXFIL` (case B) — lifecycle event, **not** a case-A stage | Low |
| `dnsteal` | DNSteal (DNS-tunnel exfiltration) | T1048.003 Exfiltration Over Unencrypted Non-C2 Protocol → **Exfiltration** ([T1048.003](https://attack.mitre.org/techniques/T1048/003/)) | `EXFIL` (case B) | High for the tactic; the meaning of the labelled interval is unresolved (audit §7.1) |

### 2.1 Resulting stage sequences (case A, chronological)

| Scenario | Action sequence | Stage sequence |
|---|---|---|
| fox, harrison, shaw, wardbeck | ns → ss → wpscan → dirb → webshell → cracking → rs → pe | RECON → INITIAL_ACCESS → CREDENTIAL_ACCESS → EXECUTION → PRIV_ESC |
| russellmitchell, santos, wilson | ns → ss → dirb → wpscan → webshell → cracking → rs → pe | RECON → INITIAL_ACCESS → CREDENTIAL_ACCESS → EXECUTION → PRIV_ESC |
| wheeler | ns → ss → dirb → wpscan → webshell → rs → pe | RECON → INITIAL_ACCESS → EXECUTION → PRIV_ESC |

**Implication.** At the stage level there are 5 distinct stage transitions in 31 transition instances, and the
transition from the true current stage is deterministic, apart from wheeler's `INITIAL_ACCESS → EXECUTION`
(seen once; it never appears in training when wheeler is the held-out scenario).
A transition-probability baseline fed the *true* current stage would be almost perfect, so that is not a
meaningful experiment. It becomes meaningful only when the current stage has to be inferred from partial alerts.

At the action level there is slightly more variation: 11 distinct transitions in 55 instances, a 4:4 split at
`service_scans → {wpscan | dirb}`, and the missing `cracking` in wheeler.

## 3. Why Wazuh's built-in ATT&CK tags cannot replace this mapping

Wazuh tags 403,026 records (15.5 %) with `rule.mitre`. Counting tactics by window:

- `dirb` and `wpscan` are the only steps with a step-specific tactic (**Reconnaissance**: 119,843 and 1,942 tags).
- Every other window, *and* the time outside all intervals (270,062 tags), is dominated by the same four tactics
  (Privilege Escalation, Defense Evasion, Persistence, Initial Access). These come from T1078 Valid Accounts on
  benign `Dovecot Authentication Success` logins.
- So the built-in tags mostly describe background activity, not the attack step.

## 4. Recommendations

1. **Store both labels.** Keep `attack_action` (the original, 10 values) and `attack_stage` (derived: RECON,
   INITIAL_ACCESS, CREDENTIAL_ACCESS, EXECUTION, PRIV_ESC, EXFIL) as separate columns. The mapping lives in one
   versioned table (`configs/`), with the confidence column above.
2. **Primary target: action level.** The project title says "next stage". Report results at both levels, and
   state explicitly that the stage level is deterministic given the true current stage.
3. **Keep case B out of the case-A chain.** No `privilege_escalation → service_stop` or `dnsteal → network_scans`
   transitions. If case B is used at all, treat it as a separate episode.
4. **Sensitivity check.** Re-run the analyses with `network_scans`/`service_scans` mapped to DISCOVERY instead of
   RECON. This splits RECON into two stages, which makes stage prediction less trivial.

## 5. Unverified / open

- Whether the attacker scans from outside or inside the network (affects RECON vs DISCOVERY): not stated in the
  sources read.
- Whether `reverse_shell` is better classified as Execution or Command and Control: the C2 technique page was not
  read.
- What the `dnsteal` interval represents (audit §7.1).
- Why `cracking` comes *before* `reverse_shell` in every scenario. The hashes would presumably be obtained
  through the webshell, but this is not documented in the sources read.
