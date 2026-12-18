// Phase 8: the Attack Simulation's event monitor. Transparent, rule-based flagging of SIMULATED events. Pure: no DOM,
// no network.
//
// What it is: seven readable rules over the observable fields of an event (kind, source, destination, port, HTTP path,
// status and user agent, account names). Each alert names its rule, the exact condition, the numbers that met it and
// the events that are its evidence.
// What it is not: it never reads the simulation's ground truth (the script windows), and it is not the research model.
// The rules were written for this simulation and are not validated detection: no rates or accuracy are claimed.
// `indicates` maps a rule to the documented action it is designed to surface; the stage comes from the documented
// action → stage table (reports/attack_label_mapping.md §2), shown as "rule mapping", never as a model output.

const LAB_PREFIX = "198.51.100.";
const WINDOW_S = 60;
const QUIET_S = 600;                 // after an alert, the same rule and key stay quiet for 10 min (no alert floods)

export const RULES = [
  { id: "SIM-R1", name: "Host sweep", severity: "suspicious", indicates: "network_scans",
    condition: "One source sends connection attempts to 10 or more different hosts within 60 s.",
    investigate: "Identify the source, confirm whether it is an authorised scanner, and list which hosts answered." },
  { id: "SIM-R2", name: "Port and service scan", severity: "suspicious", indicates: "service_scans",
    condition: "One source tries 15 or more different ports on one host within 60 s.",
    investigate: "Review which ports were open on that host and whether their exposed versions are patched." },
  { id: "SIM-R3", name: "WordPress scanner", severity: "suspicious", indicates: "wpscan",
    condition: "An HTTP request's User-Agent names a WordPress vulnerability scanner (WPScan).",
    investigate: "Check the plugins and versions the scanner could read; patch or remove vulnerable plugins." },
  { id: "SIM-R4", name: "Web path enumeration", severity: "suspicious", indicates: "dirb",
    condition: "One source receives 20 or more HTTP 404 responses within 60 s.",
    investigate: "See which guessed paths returned 200: they show what the scanner found." },
  { id: "SIM-R5", name: "Script run from an upload folder", severity: "critical", indicates: "webshell",
    condition: "A request for a .php file under /wp-content/uploads/ returns 200: the server executed an uploaded script.",
    investigate: "Preserve and inspect the uploaded file, find the upload request, and treat the web server as compromised." },
  { id: "SIM-R6", name: "Outbound shell from the web server", severity: "critical", indicates: "reverse_shell",
    condition: "The web-server account (www-data) starts a shell, and the same host opens an outbound connection to an address outside the lab within 60 s.",
    investigate: "Isolate the web server from the network, capture the connection's destination, and review commands run by www-data." },
  { id: "SIM-R7", name: "Service account escalates to root", severity: "critical", indicates: "privilege_escalation",
    condition: "su from the web-server account (www-data) to a user, then sudo to root by that user within 15 min.",
    investigate: "Lock the account used, rotate its password (it was likely cracked), and review root activity on the host." },
];
export const RULE = Object.fromEntries(RULES.map((r) => [r.id, r]));

const inLab = (ip) => typeof ip === "string" && ip.startsWith(LAB_PREFIX);
const clock = (t) => { const s = Math.max(0, Math.round(t)); return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
export const simClock = clock;

// A streaming monitor: push() one event at a time, in time order; it returns the alerts that event raised.
export function createMonitor() {
  const recent = [];                          // events of the last WINDOW_S (sliding window)
  const quietUntil = new Map();               // `${rule}|${key}` → sim time
  const suByTarget = new Map();               // user → the su event that switched www-data to it
  const shellAt = new Map();                  // host → last www-data shell start
  const alerts = [], flagged = new Map();     // event id → highest severity rule id

  function raise(ruleId, key, t, evidence, why) {
    const k = `${ruleId}|${key}`;
    if ((quietUntil.get(k) ?? -1) > t) return null;
    quietUntil.set(k, t + QUIET_S);
    const a = { id: `A${alerts.length + 1}`, rule: ruleId, severity: RULE[ruleId].severity, t, key, why, evidence: evidence.map((e) => e.id) };
    alerts.push(a);
    for (const e of evidence) if (!flagged.has(e.id) || RULE[ruleId].severity === "critical") flagged.set(e.id, ruleId);
    return a;
  }

  function push(e) {
    const out = [];
    const add = (a) => { if (a) out.push(a); };
    while (recent.length && recent[0].t < e.t - WINDOW_S) recent.shift();
    recent.push(e);
    const f = e.fields ?? {};

    if (e.kind === "net.conn" && f.direction !== "outbound") {
      const mine = recent.filter((x) => x.kind === "net.conn" && x.src === e.src && x.fields?.direction !== "outbound");
      const hosts = new Set(mine.map((x) => x.dst));
      if (hosts.size >= 10)
        add(raise("SIM-R1", e.src, e.t, mine, `${e.src} sent connection attempts to ${hosts.size} hosts between ${clock(mine[0].t)} and ${clock(e.t)}.`));
      const onDst = mine.filter((x) => x.dst === e.dst), ports = new Set(onDst.map((x) => x.dport));
      if (ports.size >= 15)
        add(raise("SIM-R2", `${e.src}>${e.dst}`, e.t, onDst, `${e.src} tried ${ports.size} ports on ${e.dst} between ${clock(onDst[0].t)} and ${clock(e.t)}.`));
    }
    if (e.kind === "http.request") {
      if (/wpscan/i.test(f.ua ?? ""))
        add(raise("SIM-R3", e.src, e.t, [e], `${e.src} sent "${f.method} ${f.path}" with User-Agent "${f.ua}".`));
      if (f.status === 404) {
        const nf = recent.filter((x) => x.kind === "http.request" && x.src === e.src && x.fields?.status === 404);
        if (nf.length >= 20)
          add(raise("SIM-R4", e.src, e.t, nf, `${e.src} received ${nf.length} HTTP 404 responses between ${clock(nf[0].t)} and ${clock(e.t)}.`));
      }
      if (f.status === 200 && /^\/wp-content\/uploads\/.*\.php$/i.test(f.path ?? ""))
        add(raise("SIM-R5", `${e.dst}${f.path}`, e.t, [e], `${e.dst} returned 200 for ${f.path}, requested by ${e.src}.`));
    }
    if (e.kind === "proc.exec" && f.user === "www-data" && /(^|\/)(ba)?sh\b/.test(f.cmd ?? "")) shellAt.set(e.src, e);
    if (e.kind === "net.conn" && f.direction === "outbound" && inLab(e.src) && !inLab(e.dst)) {
      const sh = shellAt.get(e.src);
      if (sh && e.t - sh.t <= WINDOW_S)
        add(raise("SIM-R6", e.src, e.t, [sh, e], `www-data started ${sh.fields.cmd} on ${e.src} at ${clock(sh.t)}; at ${clock(e.t)} the host connected out to ${e.dst}:${e.dport}.`));
    }
    if (e.kind === "auth.su" && f.user === "www-data" && f.result === "success") suByTarget.set(f.target, e);
    if (e.kind === "auth.sudo" && f.target === "root" && f.result === "success") {
      const su = suByTarget.get(f.user);
      if (su && e.t - su.t <= 900)
        add(raise("SIM-R7", `${e.src}:${f.user}`, e.t, [su, e], `www-data switched to ${f.user} at ${clock(su.t)}; ${f.user} ran sudo to root at ${clock(e.t)}.`));
    }
    return out;
  }
  return { push, alerts, flagged };
}

// Run a whole event list (tests, and jumping to the end of a run).
export function monitorAll(events) {
  const m = createMonitor();
  for (const e of events) m.push(e);
  return m;
}
