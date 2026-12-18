// Phase 9 prototype data for the research views (Command Center, Attack Replay).
//
// REAL (copied from the app, app/js/model/judge.js, which cites the reports):
//   the action and stage vocabulary, the plain-language action notes, the documented action orders per scenario,
//   the next-new-stage rule, and the published research results with their report sources.
// ILLUSTRATIVE (invented for the prototype, labelled on screen, never shown as a recorded scenario):
//   the attack's timing, its alert counts, and every prediction and vote share. The prototype never contacts the API.
(function () {
  const STAGE_OF = { network_scans: "RECON", service_scans: "RECON", wpscan: "RECON", dirb: "RECON",
    webshell: "INITIAL_ACCESS", cracking: "CREDENTIAL_ACCESS", reverse_shell: "EXECUTION", privilege_escalation: "PRIV_ESC", END: "END" };
  const STAGE_NAME = { RECON: "Reconnaissance", INITIAL_ACCESS: "Initial access", CREDENTIAL_ACCESS: "Credential access",
    EXECUTION: "Execution", PRIV_ESC: "Privilege escalation", END: "End of the attack" };
  const STAGES = ["RECON", "INITIAL_ACCESS", "CREDENTIAL_ACCESS", "EXECUTION", "PRIV_ESC"];
  const ACTION_PLAIN = {
    network_scans: "scanning the network for hosts and open ports (nmap)",
    service_scans: "probing the services on those ports (nmap)",
    wpscan: "scanning the WordPress site for vulnerabilities (WPScan)",
    dirb: "guessing hidden web pages with a wordlist (dirb)",
    webshell: "uploading a web shell through a vulnerable plugin (CVE-2020-24186)",
    cracking: "cracking stolen password hashes (John the Ripper)",
    reverse_shell: "opening a reverse shell to run commands on the server",
    privilege_escalation: "becoming root with a cracked password (su, sudo)",
    END: "the attack's last step: nothing further follows" };
  const ACTION_NAME = { network_scans: "Network scans", service_scans: "Service scans", wpscan: "WordPress scan", dirb: "Directory brute force",
    webshell: "Web shell", cracking: "Password cracking", reverse_shell: "Reverse shell", privilege_escalation: "Privilege escalation", END: "End of attack" };
  const BASIC = ["network_scans", "service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell", "privilege_escalation"];
  const DIRB_FIRST = ["network_scans", "service_scans", "dirb", "wpscan", "webshell", "cracking", "reverse_shell", "privilege_escalation"];
  const SEQUENCES = { fox: BASIC, harrison: BASIC, shaw: BASIC, wardbeck: BASIC, russellmitchell: DIRB_FIRST, santos: DIRB_FIRST, wilson: DIRB_FIRST,
    wheeler: DIRB_FIRST.filter((a) => a !== "cracking") };
  // the served next_stage target: the next *different* stage; a scan's next stage is the first stage after the scans
  const nextNewStage = (nextAction) => (STAGE_OF[nextAction] === "RECON" ? "INITIAL_ACCESS" : STAGE_OF[nextAction]);

  const RESULTS = {  // research results, reports/phase3c_nested_validation.md and reports/phase3_experiments.md (as cited in the app)
    action50: { value: 0.757, lo: 0.677, hi: 0.812, src: "reports/phase3c_nested_validation.md §4.1" },
    stage50: { value: 0.824, lo: 0.727, hi: 0.922, src: "reports/phase3c_nested_validation.md §4.4" },
    balanced50: { value: 0.781, src: "reports/phase3c_nested_validation.md §4.2" },
    baseline50: { value: 0.025, label: "Always the most common action", src: "reports/phase3_experiments.md §5.1" },
    transition50: { value: 0.096, label: "Transition-probability baseline", src: "reports/phase3_experiments.md §5.2" },
    byCheckpoint: [{ cp: "25 %", a: 0.623, s: 0.800 }, { cp: "50 %", a: 0.757, s: 0.824 }, { cp: "75 %", a: 0.769, s: 0.862 }],
    perScenario: { fox: 0.54, harrison: 0.83, russellmitchell: 0.67, santos: 0.67, shaw: 0.83, wardbeck: 0.83, wheeler: 0.56, wilson: 0.67 },
  };

  // ---------- illustrative attack (timing, alerts, predictions) ----------
  const T0 = Date.UTC(2022, 0, 21, 9, 0, 0) / 1000;           // illustrative clock start
  const DUR = 240 * 60;                                       // 4 h
  const WINDOWS = [                                            // minutes after T0, in the documented BASIC order
    ["network_scans", 12, 19], ["service_scans", 21, 34], ["wpscan", 41, 49], ["dirb", 55, 78],
    ["webshell", 92, 96], ["cracking", 101, 146], ["reverse_shell", 158, 163], ["privilege_escalation", 170, 181]];
  const steps = WINDOWS.map(([action, a, b]) => ({ action, stage: STAGE_OF[action], t0: T0 + a * 60, t1: T0 + b * 60 }));
  // deterministic pseudo-random alert counts per minute per detector
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const INTENSITY = { network_scans: [4, 6, 1], service_scans: [3, 8, 1], wpscan: [5, 2, 3], dirb: [7, 3, 5], webshell: [3, 1, 2],
    cracking: [0.2, 0, 0.1], reverse_shell: [3, 2, 1], privilege_escalation: [4, 0, 2] };   // [Wazuh, Suricata, AMiner] per minute
  const DET = ["Wazuh", "Suricata", "AMiner"];
  const bins = [];
  for (let m = 0; m < 240; m++) {
    const t = T0 + m * 60, s = steps.find((x) => t >= x.t0 && t < x.t1);
    const base = s ? INTENSITY[s.action] : [0.15, 0.1, 0.05];
    bins.push({ t, n: base.map((k) => { const v = k * (0.55 + rnd() * 0.9); return v < 0.35 ? (rnd() < v ? 1 : 0) : Math.round(v); }) });
  }
  // illustrative predictions: one per documented step (the model is assumed to be inside a step at τ)
  const shares = [0.62, 0.71, 0.48, 0.66, 0.74, 0.58, 0.69, 0.81];
  const VOCAB = ["service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell", "privilege_escalation", "END"];
  const predictionAt = (tau) => {
    const i = steps.findIndex((x) => tau >= x.t0 && tau < x.t1);
    const inStep = i >= 0;
    const k = inStep ? i : Math.max(0, steps.findIndex((x) => x.t0 > tau) - 1);
    const next = k + 1 < steps.length ? steps[k + 1].action : "END";
    const top = shares[k];
    // the rest of the vote goes to the other classes in fixed proportions (sums to 1; illustrative)
    const SPLIT = [0.40, 0.24, 0.15, 0.09, 0.06, 0.04, 0.02];
    const rest = VOCAB.filter((a) => a !== next).sort((a, b) => Math.abs(VOCAB.indexOf(a) - VOCAB.indexOf(next)) - Math.abs(VOCAB.indexOf(b) - VOCAB.indexOf(next)));
    const others = rest.map((a, j) => ({ action: a, share: (1 - top) * SPLIT[j] }));
    const votes = [{ action: next, share: top }, ...others].slice(0, 5);
    console.assert(Math.abs(top + others.reduce((s, o) => s + o.share, 0) - 1) < 1e-9, "vote shares sum to 1");
    const before = bins.filter((b) => b.t + 60 <= tau);
    const inputs = DET.map((d, j) => ({ detector: d, alerts: before.reduce((s, b) => s + b.n[j], 0) }));
    return { tau, next_action: next, next_stage: nextNewStage(next), votes, inStep, inputs, historyS: tau - T0 };
  };

  window.RESEARCH = { STAGE_OF, STAGE_NAME, STAGES, ACTION_PLAIN, ACTION_NAME, SEQUENCES, RESULTS, nextNewStage,
    illustrative: { label: "Illustrative attack · modelled on the documented action order of fox, harrison, shaw and wardbeck", T0, DUR, steps, bins, DET, predictionAt,
      defaultTau: T0 + 27 * 60 } };
})();
