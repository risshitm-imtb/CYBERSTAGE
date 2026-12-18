// Phase 10: the Attack Simulation's guided journey and Attack story. Pure: plain-language text for what has actually
// played, built only from
//   · the simulation script (the generator's ground truth: which documented step ran when) — labelled "scripted",
//   · the synthetic events that have played (their observable fields), and
//   · the rule matches the monitor actually raised.
// It never says a step succeeded or a host was compromised unless a rule's own condition says so, never describes a
// step that has not started as having happened (the next step is "planned in the script, not a prediction"), and never
// mentions the research model's output: the model does not run on synthetic events.
import { ACTION_PLAIN, STAGE_NAME } from "../model/judge.js";
import { RULE, simClock } from "./monitor.js";
import { lastStarted, nextPlanned, stepAt } from "./player.js";

// what each documented action is, in plain words (the "what" and "why"), and what an analyst may conclude from it
export const ACTION_STORY = {
  network_scans: { title: "Host discovery",
    goal: "To find out which machines in the lab exist and answer.",
    what: "The simulated attacker is checking which machines in the lab are switched on and reachable.",
    why: "A list of live machines tells an attacker where to look next.",
    takeaway: "Reconnaissance-like behaviour. On its own it does not mean any machine was broken into." },
  service_scans: { title: "Port and service scan",
    goal: "To learn which services the target server offers, and which software runs them.",
    what: "The simulated attacker is checking which network services (web, mail, file sharing…) are open on a target machine.",
    why: "Every open service is a possible way in, especially if its software is out of date.",
    takeaway: "The attacker is mapping entry points. Scanning alone does not prove access." },
  wpscan: { title: "WordPress vulnerability scan",
    goal: "To find a WordPress plugin with a known weakness.",
    what: "The attacker runs a scanner that looks for outdated or vulnerable WordPress plugins on the intranet web server.",
    why: "A vulnerable plugin can let an attacker upload files or run code on the server.",
    takeaway: "This shows interest in the web server, not that it was compromised." },
  dirb: { title: "Hidden web page search",
    goal: "To find hidden pages and upload folders on the web server.",
    what: "The attacker guesses many web addresses to find pages and folders that are not linked anywhere.",
    why: "Forgotten admin pages, upload folders or backups can expose a way in.",
    takeaway: "Many 'page not found' answers are typical of guessing. Check which guesses succeeded." },
  webshell: { title: "Web shell upload",
    goal: "To make the web server run the attacker's own commands.",
    what: "The attacker uploads a script through a vulnerable plugin and asks the web server to run it.",
    why: "If the server runs an uploaded script, the attacker can execute commands on it.",
    takeaway: "If the 'script run from an upload folder' rule matched, the server executed an uploaded script: in this exercise, treat the web server as compromised." },
  cracking: { title: "Password cracking (offline)",
    goal: "To turn password data taken earlier into a working password.",
    what: "The attacker tries to recover passwords from data taken earlier, on their own machine outside the lab.",
    why: "A cracked password lets the attacker log in as a real user.",
    takeaway: "Offline cracking leaves no trace in the lab's logs, so no rule here can see it. Silence is expected, not reassuring." },
  reverse_shell: { title: "Reverse shell",
    goal: "To control the web server from outside through a command line.",
    what: "The web server opens a connection back out to the attacker, giving them an interactive command line.",
    why: "The attacker now has hands-on control of the server from outside the network.",
    takeaway: "An outbound connection right after the web account starts a shell is a strong sign of remote control." },
  privilege_escalation: { title: "Privilege escalation",
    goal: "To become the administrator (root) of the web server.",
    what: "The attacker switches to another user account and then to the administrator (root) account.",
    why: "Root access means full control of the machine.",
    takeaway: "If the escalation rule matched, the web server's service account reached root: the most serious point of this exercise." },
};

// each rule in plain words (the rule's own name and condition stay in Technical details)
export const RULE_PLAIN = {
  "SIM-R1": "One address contacted many machines within a minute.",
  "SIM-R2": "One address tried many ports on one machine within a minute.",
  "SIM-R3": "A web request identified itself as a WordPress vulnerability scanner.",
  "SIM-R4": "One address asked for many web pages that do not exist.",
  "SIM-R5": "The web server ran a script from its upload folder.",
  "SIM-R6": "The web server's account started a shell and the server connected out of the lab.",
  "SIM-R7": "The web server's account switched user and then became root.",
};

// each event type in plain words, and the sensor that would record it (by event type; the simulation has no sensors)
export const KIND_PLAIN = {
  "net.conn": "a network connection", "net.probe": "a service probe", "http.request": "a web request", "dns.query": "a name lookup (DNS)",
  "auth.login": "a login", "auth.su": "a switch to another user account", "auth.sudo": "a command run as administrator (sudo)", "proc.exec": "a program start",
};
export const SENSOR = (kind) => (kind.startsWith("net.") ? "Network sensor" : kind === "http.request" ? "Web server log"
  : kind === "dns.query" ? "DNS server log" : "Host log");

// Phase 10.2: a short human title for one simulated event, from its type and observable fields only (never from the
// script: an event is "the attacker's" only when the attacker's address is on it)
export function eventTitle(e, attackerIps = new Set()) {
  const f = e.fields ?? {}, fromAtt = attackerIps.has(e.src), toAtt = attackerIps.has(e.dst);
  switch (e.kind) {
    case "net.conn": return toAtt ? "Connection out to the attacker" : fromAtt ? "Connection attempt from the attacker" : "Connection inside the lab";
    case "net.probe": return fromAtt ? "Service probe by the attacker" : "Service probe";
    case "http.request":
      if (/\.php/.test(f.path ?? "") && /uploads/.test(f.path ?? "")) return "Request for a script in the upload folder";
      if (/wpscan/i.test(f.ua ?? "")) return "WordPress scanner request";
      return f.status === 404 ? `Web request for a missing page${fromAtt ? " (attacker)" : ""}` : `Web page request${fromAtt ? " (attacker)" : ""}`;
    case "dns.query": return "Name lookup";
    case "proc.exec": return `Program started${f.user ? ` by ${f.user}` : ""}`;
    case "auth.login": return f.result === "success" ? "Successful login" : "Failed login";
    case "auth.su": return "Switch to another user account";
    case "auth.sudo": return "Command run as administrator";
    default: return KIND_PLAIN[e.kind] ?? e.kind;
  }
}

// one event in a sentence, with host names (fictitious) instead of addresses where the lab knows them
export function explainEvent(e, nameOf = (ip) => ip) {
  const who = nameOf(e.src), to = e.dst ? nameOf(e.dst) : null;
  return `${who} · ${KIND_PLAIN[e.kind] ?? e.kind}${to ? ` to ${to}` : ""}: ${e.summary}`;
}

// one scripted step as seen at time t: what the lab recorded during it (up to t), the rule matches raised during it (a
// match may land up to 60 s after the step, the rules' window), and what it means
export function narrateStep(step, t, played, alerts, attackerIps = new Set()) {
  const from = step.t0, to = Math.min(t, step.t1 + 60);
  const during = played.filter((e) => e.t >= from && e.t <= to);
  const fromAttacker = during.filter((e) => attackerIps.has(e.src) || attackerIps.has(e.dst));
  const detected = alerts.filter((a) => a.t >= from && a.t <= to);
  const story = ACTION_STORY[step.step];
  return {
    step: { key: step.step, title: story?.title ?? step.step, stage: step.stage, stageName: STAGE_NAME[step.stage] ?? step.stage,
      what: story?.what ?? ACTION_PLAIN[step.step], why: story?.why ?? null, note: step.note, t0: step.t0, t1: step.t1, inProgress: t >= step.t0 && t <= step.t1 },
    observed: { count: during.length, fromAttacker: fromAttacker.length, latest: (fromAttacker.length ? fromAttacker : during).at(-1) ?? null },
    detections: detected.map((a) => ({ id: a.id, rule: a.rule, name: RULE[a.rule].name, plain: RULE_PLAIN[a.rule], why: a.why, severity: a.severity, t: a.t, evidence: a.evidence })),
    takeaway: story?.takeaway ?? null,
  };
}

// the moment at time t: the scripted step in progress (or the last one started), what the lab recorded during it so far,
// the rule matches raised during it, and the next scripted step (planned, never presented as having happened)
export function narrate(tpl, t, played, alerts, attackerIps = new Set()) {
  const cur = stepAt(tpl, t), last = lastStarted(tpl, t), next = nextPlanned(tpl, t), first = tpl.script[0];
  const phase = t <= 0 ? "ready" : t < first.t0 ? "before" : cur ? "step" : t >= tpl.duration_s ? "after" : "between";
  const step = cur ?? (phase === "between" || phase === "after" ? last : null);
  const quiet = played.filter((e) => e.t <= t);
  const base = step ? narrateStep(step, t, played, alerts, attackerIps)
    : { step: null, observed: { count: quiet.length, fromAttacker: quiet.filter((e) => attackerIps.has(e.src) || attackerIps.has(e.dst)).length, latest: quiet.at(-1) ?? null },
      detections: [], takeaway: phase === "before" || phase === "ready" ? "Ordinary lab activity: nothing suspicious has happened yet." : null };
  return {
    phase, ...base,
    previous: tpl.script.filter((s) => s.t1 < (step ? step.t0 : t)).map((s) => ACTION_STORY[s.step]?.title ?? s.step).at(-1) ?? null,
    next: next && { key: next.step, title: ACTION_STORY[next.step]?.title ?? next.step, stage: next.stage, stageName: STAGE_NAME[next.stage] ?? next.stage, at: next.t0, inS: next.t0 - t, planned: true },
    headline: headline(phase, step, base.detections),
  };
}

function headline(phase, step, detections) {
  if (phase === "ready") return "Ready to start: a quiet lab before the simulated attack";
  if (phase === "before") return "Ordinary activity in the lab";
  if (phase === "after") return "Simulation complete";
  const title = ACTION_STORY[step?.step]?.title ?? step?.step;
  const crit = detections.some((a) => a.severity === "critical");
  if (phase === "between") return `${title} has ended; the next scripted step has not started`;
  return detections.length ? `${title}: ${crit ? "critical rule match" : "suspicious activity detected"}` : `${title} in progress`;
}

// every scripted step as a story line: done, current, or planned (never "happened" before it starts)
export function storyline(tpl, t) {
  return tpl.script.map((s) => ({ key: s.step, title: ACTION_STORY[s.step]?.title ?? s.step, stage: s.stage, stageName: STAGE_NAME[s.stage] ?? s.stage,
    t0: s.t0, t1: s.t1, state: t > s.t1 ? "done" : t >= s.t0 ? "current" : "planned", at: simClock(s.t0) }));
}
