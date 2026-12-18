// Phase 10: evidence records, one shape for the Evidence Explorer, the investigation workspace and the dossiers. Pure (no
// DOM, no network): views fetch, this module only reshapes what they fetched. Nothing here invents a record or a link:
//   simulation source  every event of the generated run and every rule match the monitor raises on it
//   recorded source    what the API serves for a session: per-detector alert counts per time bin (individual alerts are
//                      not exposed, plan §2 D1), the documented reference steps (labels, kept apart), and the prediction
//                      envelopes the analyst kept, exactly as the server sent them
// A row: {kind, id, t, title, detail, hosts, detector, severity, type, stage, stageName, step, origin, ...}.
// "origin" names the kind of information: simulated · rule match · recorded telemetry · documented reference · model output.
import { SOURCES, SOURCE_NAME } from "./model/activity.js";
import { STAGE_NAME, STAGE_OF } from "./model/judge.js";
import { RULE, monitorAll, simClock } from "./sim/monitor.js";
import { ACTION_STORY, RULE_PLAIN, SENSOR, explainEvent } from "./sim/narrative.js";
import { hostOf } from "./sim/topology.js";

export const ORIGIN = {
  sim: "Simulated event", match: "Rule match", telemetry: "Recorded telemetry", reference: "Documented reference", model: "Model output",
};

// ---------- simulation ----------
export function simRecords(doc, tpl, upToT = Infinity) {
  const name = new Map(doc.lab.hosts.map((x) => [x.ip, x.name])), nm = (ip) => name.get(ip) ?? ip;
  const lab = new Set(doc.lab.hosts.filter((x) => x.zone === "lab").map((x) => x.ip));
  const byId = new Map(tpl.events.map((e) => [e.id, e]));
  const { alerts, flagged } = monitorAll(tpl.events);
  const during = (t) => tpl.script.find((s) => t >= s.t0 && t <= s.t1) ?? null;
  const stepOf = (t) => { const s = during(t); return s ? { step: s.step, stage: s.stage, stageName: STAGE_NAME[s.stage] ?? s.stage } : { step: null, stage: null, stageName: null }; };
  const rows = [];
  for (const e of tpl.events) {
    if (e.t > upToT) break;
    const r = flagged.get(e.id);
    rows.push({ kind: "event", id: e.id, t: e.t, at: simClock(e.t), title: explainEvent(e, nm), detail: e.summary,
      hosts: [e.src, e.dst].filter(Boolean), hostNames: [e.src, e.dst].filter(Boolean).map(nm), detector: SENSOR(e.kind),
      severity: r ? RULE[r].severity : "none", type: e.kind, ...stepOf(e.t), origin: ORIGIN.sim, raw: e });
  }
  for (const a of alerts) {
    if (a.t > upToT) continue;
    const ip = hostOf(a, byId, lab);
    rows.push({ kind: "match", id: a.id, t: a.t, at: simClock(a.t), title: RULE[a.rule].name, detail: RULE_PLAIN[a.rule],
      hosts: ip ? [ip] : [], hostNames: ip ? [nm(ip)] : [], detector: "Rule monitor", severity: a.severity, type: "rule match",
      ...stepOf(a.t), origin: ORIGIN.match, rule: a.rule, why: a.why, evidence: a.evidence, raw: a });
  }
  return rows.sort((x, y) => x.t - y.t || (x.kind === "event" ? -1 : 1));
}

// what a simulation record is linked to, by the records themselves (never by inference)
export function simRelations(rows, rec) {
  const events = rows.filter((r) => r.kind === "event"), matches = rows.filter((r) => r.kind === "match");
  if (rec.kind === "match") {
    const ev = rec.evidence.map((id) => events.find((r) => r.id === id)).filter(Boolean);
    return { cites: ev, citedBy: [], samePair: [], hosts: [...new Set(ev.flatMap((r) => r.hostNames))] };
  }
  const key = [...rec.hosts].sort().join("|");
  return { cites: [], citedBy: matches.filter((m) => m.evidence.includes(rec.id)),
    samePair: rec.hosts.length === 2 ? events.filter((r) => r.id !== rec.id && [...r.hosts].sort().join("|") === key) : [], hosts: rec.hostNames };
}

// ---------- recorded ----------
const hhmmss = (epoch) => new Date(epoch * 1000).toISOString().slice(11, 19);
// recorded sessions span several days, so every label carries the UTC date
const stamp = (epoch) => `${new Date(epoch * 1000).toISOString().slice(0, 10)} ${hhmmss(epoch)} UTC`;
export function recordedRecords({ session = null, activity = null, reference = null, predictions = [] } = {}) {
  const rows = [], t0 = activity?.t0 ?? session?.data?.t_first ?? 0;
  for (const b of activity?.bins ?? []) for (const src of SOURCES) {
    const n = b[src] ?? 0;
    if (!n) continue;
    rows.push({ kind: "count", id: `${src}@${b.t_start}`, t: b.t_start, rel: b.t_start - t0, at: stamp(b.t_start),
      title: `${n} ${SOURCE_NAME[src]} alert${n === 1 ? "" : "s"} between ${stamp(b.t_start).slice(0, -4)} and ${hhmmss(b.t_start + activity.bin_s)} UTC`,
      detail: `Alert count served by the API for one ${activity.bin_s} s bin, after the server's deduplication.`, count: n,
      hosts: [], hostNames: [], detector: SOURCE_NAME[src], severity: "none", type: "alert count", stage: null, stageName: null, step: null,
      origin: ORIGIN.telemetry, raw: { t_start: b.t_start, bin_s: activity.bin_s, source: src, count: n } });
  }
  // one row per documented step: the reference lists several checkpoints inside each step
  const steps = new Map();
  for (const c of reference?.checkpoints ?? []) if (!steps.has(c.step_start)) steps.set(c.step_start, c);
  for (const c of steps.values()) rows.push({ kind: "reference", id: `step@${c.step_start}`, t: c.step_start, rel: c.step_start - t0, at: stamp(c.step_start),
    title: `Documented step: ${c.current_action}`, detail: `From the dataset's labels (reference only, never a model input). Stage ${STAGE_NAME[c.current_stage] ?? c.current_stage}; the documented next step is ${c.next_action}.`,
    hosts: [], hostNames: [], detector: "Dataset labels", severity: "none", type: "documented step", stage: c.current_stage, stageName: STAGE_NAME[c.current_stage] ?? c.current_stage,
    step: c.current_action, origin: ORIGIN.reference, raw: c });
  for (const env of predictions) {
    const p = env?.result?.prediction, tau = env?.result?.tau_epoch;
    if (!p || typeof tau !== "number") continue;
    rows.push({ kind: "prediction", id: env.request_id, t: tau, rel: tau - t0, at: stamp(tau),
      title: `Model prediction at τ: next action ${p.next_action}, next stage ${STAGE_NAME[p.next_stage] ?? p.next_stage}`,
      detail: `Exactly as the server returned it (request ${env.request_id}).`,
      hosts: [], hostNames: [], detector: "Research model", severity: "none", type: "prediction", stage: null, stageName: null, step: null,
      origin: ORIGIN.model, raw: env });
  }
  return rows.sort((x, y) => x.t - y.t);
}

// a count bin and a prediction are related only by time: bins wholly before τ were available to the model
export function recordedRelations(rows, rec) {
  if (rec.kind === "count") return { before: rows.filter((r) => r.kind === "prediction" && rec.raw.t_start + rec.raw.bin_s <= r.t) };
  if (rec.kind === "prediction") return { inputs: rows.filter((r) => r.kind === "count" && r.raw.t_start + r.raw.bin_s <= rec.t) };
  return {};
}

// ---------- filters ----------
export const EMPTY_FILTER = { stage: "", host: "", detector: "", severity: "", type: "", from: "", to: "", q: "" };
export function facets(rows) {
  const u = (f) => [...new Set(rows.map(f).flat().filter(Boolean))].sort();
  return { stage: u((r) => r.stageName), host: u((r) => r.hostNames), detector: u((r) => r.detector), severity: u((r) => r.severity).filter((s) => s !== "none"), type: u((r) => r.type) };
}
// from / to are minutes since the start of the source (simulated time, or the first recorded bin)
export function applyFilter(rows, f) {
  const from = f.from === "" ? -Infinity : +f.from * 60, to = f.to === "" ? Infinity : +f.to * 60, q = (f.q ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    const rel = r.rel ?? r.t;
    return (!f.stage || r.stageName === f.stage) && (!f.host || r.hostNames.includes(f.host)) && (!f.detector || r.detector === f.detector)
      && (!f.severity || (f.severity === "flagged" ? r.severity !== "none" : r.severity === f.severity)) && (!f.type || r.type === f.type)
      && rel >= from && rel <= to && (!q || `${r.title} ${r.detail} ${r.id}`.toLowerCase().includes(q));
  });
}

// an evidence reference for the investigation store, from a row
export const refOf = (row) => ({ type: row.kind, id: row.id, label: `${row.at} · ${row.title}`, t: row.t });
export const actionTitle = (k) => ACTION_STORY[k]?.title ?? k;
export { STAGE_OF };
