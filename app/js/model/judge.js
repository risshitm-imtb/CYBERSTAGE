// Judge Mode content (Phase 7). Pure data and helpers: no DOM, no network.
//
// Two kinds of fact live here, and the screens never mix them up:
//  - DOCUMENTED research results, copied from the project's reports. Every number carries its source (report and
//    section) and is shown as "Research result · <source>", never as something the API served. The API serves no
//    evaluation metric (Phase 6 S6).
//  - DOCUMENTED scenario facts: the case-A action order per scenario (reports/attack_label_mapping.md §2.1) and the
//    action → stage mapping (§2). They are reference knowledge about the dataset, shown on the scenario cards to
//    explain what happens in each scenario. They are never sent to the model and never drawn on the replay timeline
//    as if observed.
// Anything live (scenario files, raw line counts, sessions, alerts, predictions, vote shares) comes from the API.

export const SRC = {
  f1: "reports/phase3c_nested_validation.md §4.1",
  bacc: "reports/phase3c_nested_validation.md §4.2",
  perClass: "reports/phase3c_nested_validation.md §4.3",
  stage: "reports/phase3c_nested_validation.md §4.4",
  perScenario: "reports/phase3c_nested_validation.md §3",
  limits: "reports/phase3c_nested_validation.md §7; models/rf_recency_v1/MODEL_CARD.md",
  baselines: "reports/phase3_experiments.md §5; reports/phase3c_nested_validation.md §4.1",
  sequences: "reports/attack_label_mapping.md §2.1",
  mapping: "reports/attack_label_mapping.md §2",
  card: "models/rf_recency_v1/MODEL_CARD.md",
};

export const CHECKPOINTS = ["25 %", "50 %", "75 %"];

// Next-action macro-F1 of the selected procedure (nested LOSO, 62 checkpoint steps per checkpoint), 95 % scenario-
// bootstrap CI. Equal to the model card's "Expected performance" table.
export const MACRO_F1_ACTION = [
  { cp: "25 %", value: 0.623, lo: 0.540, hi: 0.700 },
  { cp: "50 %", value: 0.757, lo: 0.677, hi: 0.812 },
  { cp: "75 %", value: 0.769, lo: 0.684, hi: 0.831 },
];
export const MACRO_F1_STAGE = [
  { cp: "25 %", value: 0.800, lo: 0.669, hi: 0.906 },
  { cp: "50 %", value: 0.824, lo: 0.727, hi: 0.922 },
  { cp: "75 %", value: 0.862, lo: 0.778, hi: 0.949 },
];
export const BALANCED_ACC_ACTION = [
  { cp: "25 %", value: 0.654 }, { cp: "50 %", value: 0.781 }, { cp: "75 %", value: 0.797 },
];
export const CHECKPOINT_STEPS = 62;
export const N_SCENARIOS = 8;
export const N_ACTIONS = 8;

// Next-action macro-F1 at the 50 % checkpoint, the same 62 steps, for the comparison chart
export const COMPARISON_50 = [
  { key: "majority", label: "Always the most common action", value: 0.025, src: "reports/phase3_experiments.md §5.1" },
  { key: "transition", label: "Transition-probability baseline", value: 0.096, src: "reports/phase3_experiments.md §5.2" },
  { key: "rf", label: "Random Forest, window counts only", value: 0.525, lo: 0.438, hi: 0.594, src: "reports/phase3c_nested_validation.md §4.1 (A original)" },
  { key: "final", label: "Random Forest + recency (CyberStage)", value: 0.757, lo: 0.677, hi: 0.812, src: "reports/phase3c_nested_validation.md §4.1", selected: true },
];

// Per-class F1 at the 50 % checkpoint (support 7–8 steps per class) and recall where the text needs it
export const PER_CLASS_50 = [
  { cls: "service_scans", f1: 0.89, recall: 1.00 },
  { cls: "wpscan", f1: 0.31, recall: 0.25 },
  { cls: "dirb", f1: 0.75, recall: 0.75 },
  { cls: "webshell", f1: 0.82, recall: 0.88 },
  { cls: "cracking", f1: 1.00, recall: 1.00 },
  { cls: "reverse_shell", f1: 0.74, recall: 1.00 },
  { cls: "privilege_escalation", f1: 0.55, recall: 0.38 },
  { cls: "END", f1: 1.00, recall: 1.00 },
];

// Next-action macro-F1 per held-out scenario at the 50 % checkpoint (each from 7–8 predictions)
export const PER_SCENARIO_50 = { fox: 0.54, harrison: 0.83, russellmitchell: 0.67, santos: 0.67, shaw: 0.83, wardbeck: 0.83, wheeler: 0.56, wilson: 0.67 };

// sources: STRENGTHS and WEAKNESSES restate SRC.perClass, SRC.f1, SRC.perScenario, reports/attack_label_mapping.md §2.1
// and reports/phase3c_nested_validation.md §7.6; nothing here is an inference of this screen
export const STRENGTHS = [
  "service_scans, cracking and END as the next action are recognised in almost every step (F1 0.89–1.00 at 50 %).",
  "It beats every baseline at every checkpoint, by a wide margin at 25 % and 50 % of a step.",
  "It improves as more of the current step is observed: macro-F1 rises from 0.623 at 25 % to 0.769 at 75 %.",
];
export const WEAKNESSES = [
  "wpscan as the next action is rarely predicted (recall 0.25 at 50 %). After service_scans the scenarios split 4 : 4 between wpscan and dirb, and the reports trace the errors to missing in-step evidence.",
  "After a reverse shell, privilege escalation is often missed (recall 0.38 at 50 %), for the same documented reason: missing in-step evidence and time-window labels.",
  "Scores vary by scenario, from 0.54 (fox) to 0.83 (harrison, shaw, wardbeck) at 50 %.",
];
export const LIMITATIONS = [
  "Only 8 simulated scenarios from one testbed; each scenario score rests on 7–8 predictions, so intervals are wide.",
  "It assumes an attack step is already in progress. It is not an attack detector and says nothing about benign periods.",
  "Alert types are specific to this testbed's Wazuh, Suricata and AMiner set-up; other networks would mostly produce unknown types.",
  "The scenarios share the testbed design and attack tooling, so they are not fully independent.",
  "Vote share is not a calibrated probability; the reliability bands are historical accuracy on 186 held-out checkpoints.",
];

// The case-A action order per scenario (documented; reference knowledge, never a model input)
const BASIC = ["network_scans", "service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell", "privilege_escalation"];
const DIRB_FIRST = ["network_scans", "service_scans", "dirb", "wpscan", "webshell", "cracking", "reverse_shell", "privilege_escalation"];
export const SEQUENCES = {
  fox: BASIC, harrison: BASIC, shaw: BASIC, wardbeck: BASIC,
  russellmitchell: DIRB_FIRST, santos: DIRB_FIRST, wilson: DIRB_FIRST,
  wheeler: DIRB_FIRST.filter((a) => a !== "cracking"),
};
export const sequenceFor = (scenario) => SEQUENCES[scenario] ?? null;

// action → stage (reports/attack_label_mapping.md §2). The served next_stage target is different: the next *different*
// stage (src/predict/predictor.py implied_next_stage), so it never names RECON; STAGE_TARGET_NOTE says so on screen.
export const STAGE_OF = {
  network_scans: "RECON", service_scans: "RECON", wpscan: "RECON", dirb: "RECON",
  webshell: "INITIAL_ACCESS", cracking: "CREDENTIAL_ACCESS", reverse_shell: "EXECUTION", privilege_escalation: "PRIV_ESC", END: "END",
};
export const STAGE_NAME = {
  RECON: "Reconnaissance", INITIAL_ACCESS: "Initial access", CREDENTIAL_ACCESS: "Credential access",
  EXECUTION: "Execution", PRIV_ESC: "Privilege escalation", END: "End of the attack",
};
// one plain sentence per action, from the tools named in reports/attack_label_mapping.md §2
export const ACTION_PLAIN = {
  network_scans: "scanning the network for hosts and open ports (nmap)",
  service_scans: "probing the services on those ports (nmap)",
  wpscan: "scanning the WordPress site for vulnerabilities (WPScan)",
  dirb: "guessing hidden web pages with a wordlist (dirb)",
  webshell: "uploading a web shell through a vulnerable plugin (CVE-2020-24186)",
  cracking: "cracking stolen password hashes (John the Ripper)",
  reverse_shell: "opening a reverse shell to run commands on the server",
  privilege_escalation: "becoming root with a cracked password (su, sudo)",
  END: "the attack's last step: nothing further follows",
};
export const STAGE_TARGET_NOTE = "The stage of the next action; when that action is a scan (reconnaissance), the first stage after the scans.";
export const stageFor = (action) => STAGE_OF[action] ?? null;
export const stageName = (stage) => STAGE_NAME[stage] ?? stage ?? null;

// The vote share in plain words. Exact: the mean over the forest's 500 trees of each tree's class probability.
export function voteSentence(share) {
  if (typeof share !== "number") return null;
  return `On average, the 500 decision trees put ${Math.round(share * 100)} % of their weight on this answer. ` +
    "That is agreement among the trees, not the chance that the attacker will do it.";
}

// the next step in Judge Mode, for the stage footer
export function nextStage(stages, key) {
  const i = stages.findIndex((s) => s.key === key);
  return i >= 0 && i < stages.length - 1 ? stages[i + 1] : null;
}
export function prevStage(stages, key) {
  const i = stages.findIndex((s) => s.key === key);
  return i > 0 ? stages[i - 1] : null;
}
