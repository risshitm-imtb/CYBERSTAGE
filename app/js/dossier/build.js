// Phase 10: incident dossiers, built as data (pure: no DOM, no network). The view renders them; the store saves the built
// snapshot, so a reopened dossier shows exactly what was generated, with only the notes and conclusion editable.
//
// Two kinds, never mixed:
//   simulation  "Simulation Exercise Dossier": generated events in a fictitious lab and the transparent rule monitor. It
//               says it is a simulated exercise on its cover and in its classification, and it never claims the research
//               model analysed synthetic data (the ML section states the model was not run, by design).
//   recorded    "Recorded Investigation Dossier": what the API serves for one recorded AIT-ADS session, the documented
//               reference steps (labels, kept apart and never called observations), and the predictions the analyst kept,
//               quoted exactly; vote share is never called a probability.
// Every section is always present (18, in a fixed order). Data that does not exist is labelled unavailable or not
// applicable with the reason; nothing is filled in. Each block may be marked tech: the Executive style omits those blocks
// but keeps every section heading and its plain-language lead.
import { SOURCES, SOURCE_NAME } from "../model/activity.js";
import { int, shortHash, utc } from "../model/format.js";
import { STAGE_NAME } from "../model/judge.js";
import { RULE, RULES, simClock } from "../sim/monitor.js";
import { ACTION_STORY } from "../sim/narrative.js";
import { ROLE_SHORT } from "../sim/scene.js";
import { recordedRecords, simRecords } from "../evidence.js";

export const SCHEMA = "cyberstage.dossier.v1";
export const SECTIONS = [
  ["cover", "Cover"], ["identification", "Identification"], ["summary", "Executive summary"], ["classification", "Classification"],
  ["scope", "Scope"], ["timeline", "Timeline"], ["events", "Events"], ["matches", "Rule matches"], ["systems", "Affected systems"],
  ["predictions", "ML predictions"], ["limitations", "Model limitations"], ["reference", "Reference steps"], ["evidence", "Evidence references"],
  ["notes", "Notes"], ["findings", "Findings"], ["conclusion", "Conclusion"], ["provenance", "Provenance"], ["generated", "Generation timestamp"],
];
export const STYLES = { executive: "Executive Report", technical: "Technical Dossier" };
export const KIND_TITLE = { simulation: "Simulation Exercise Dossier", recorded: "Recorded Investigation Dossier" };
export const SIM_BANNER = "Simulated exercise. Every event in this dossier was generated for a fictitious lab by the CyberStage simulator. It describes no real incident, network or person, and the research model did not analyse it.";

const p = (text, tech = false) => ({ t: "p", text, tech });
const kv = (rows, tech = false) => ({ t: "kv", rows: rows.filter(Boolean), tech });
const table = (head, rows, tech = false, caption = null) => ({ t: "table", head, rows, tech, caption });
const list = (items, tech = false) => ({ t: "list", items, tech });
const sec = (key, status, blocks, reason = null) => ({ key, title: SECTIONS.find(([k]) => k === key)[1], status, reason, blocks: blocks.filter(Boolean) });
const unavailable = (key, reason, ...blocks) => sec(key, "unavailable", [p(`Unavailable: ${reason}`), ...blocks], reason);
const notApplicable = (key, reason, ...blocks) => sec(key, "not-applicable", [p(`Not applicable: ${reason}`), ...blocks], reason);
const plural = (n, w) => `${int(n)} ${w}${n === 1 ? "" : "s"}`;

// resolve the investigation's evidence references against the source's records: a reference to a record that does not
// exist is reported, never silently dropped or repaired
function resolveRefs(inv, rows) {
  const byKey = new Map(rows.map((r) => [`${r.kind}|${r.id}`, r]));
  const all = [...inv.findings.flatMap((f) => (f.evidence ?? []).map((r) => ({ r, why: "finding" }))), ...inv.important.map((r) => ({ r, why: "important" })),
    ...inv.bookmarks.map((b) => ({ r: b.ref, why: "bookmark" }))];
  const seen = new Map();
  for (const { r, why } of all) {
    const k = `${r.type}|${r.id}`, row = byKey.get(k), cur = seen.get(k);
    if (cur) { cur.why.add(why); continue; }
    seen.set(k, { ref: r, row: r.type === "moment" ? { kind: "moment" } : row ?? null, why: new Set([why]) });
  }
  return [...seen.values()].map((x) => ({ ...x, why: [...x.why] }));
}
const refRow = (x) => [x.ref.label, x.ref.type, x.row ? "Found in the source records" : "Not found in the source records", x.why.join(", ")];

function common(inv, rows, at, style) {
  const refs = resolveRefs(inv, rows), refKey = (r) => `${r.type}|${r.id}`, found = new Set(refs.filter((x) => x.row).map((x) => refKey(x.ref)));
  const findings = inv.findings.map((f, i) => {
    const ev = f.evidence ?? [], ok = ev.filter((r) => found.has(refKey(r)));
    return { n: i + 1, text: f.text, evidence: ev.map((r) => `${r.label}${found.has(refKey(r)) ? "" : " (not found in the source records)"}`), supported: ok.length > 0 };
  });
  return {
    evidence: refs.length ? sec("evidence", "ok", [p(`${plural(refs.length, "record")} referenced by findings, important marks and bookmarks. Each reference was checked against the source's records when this dossier was generated.`),
      table(["Record", "Kind", "Check", "Referenced by"], refs.map(refRow))]) : unavailable("evidence", "no record was referenced in this investigation."),
    notes: inv.notes.length ? sec("notes", "ok", [list(inv.notes.map((n) => n.text))]) : unavailable("notes", "no observations were recorded."),
    findings: findings.length ? sec("findings", "ok", [list(findings.map((f) => `${f.text}${f.supported ? "" : " [unsupported: no linked evidence was found in the source records]"}`)),
      table(["#", "Finding", "Evidence"], findings.map((f) => [String(f.n), f.text, f.evidence.join("; ") || "none"]), true)]) : unavailable("findings", "no findings were recorded."),
    conclusion: sec("conclusion", inv.conclusion ? "ok" : "unavailable", [p(inv.conclusion || "Unavailable: no conclusion was written yet.")], inv.conclusion ? null : "no conclusion was written yet."),
    generated: sec("generated", "ok", [kv([["Generated", `${new Date(at).toISOString()} (${utc(at / 1000)})`], ["Style", STYLES[style]], ["Generated by", "CyberStage, in this browser"]])]),
    refs, findingsList: findings,
  };
}

// ---------- simulation ----------
export function buildSimulationDossier({ inv, doc, tpl, style = "executive", at = Date.now(), id = null }) {
  const rows = simRecords(doc, tpl), events = rows.filter((r) => r.kind === "event"), matches = rows.filter((r) => r.kind === "match");
  const c = common(inv, rows, at, style), name = new Map(doc.lab.hosts.map((x) => [x.ip, x])), crit = matches.filter((m) => m.severity === "critical");
  const flaggedHosts = [...new Set(matches.flatMap((m) => m.hosts))];
  const steps = tpl.script.map((s) => ({ ...s, title: ACTION_STORY[s.step]?.title ?? s.step, first: matches.find((m) => m.t >= s.t0 && m.t <= s.t1 + 60) }));
  const silent = steps.filter((s) => !s.first);
  const byType = Object.entries(events.reduce((a, e) => ((a[e.type] = (a[e.type] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
  const cited = new Set([...matches.flatMap((m) => m.evidence), ...c.refs.filter((x) => x.ref.type === "event").map((x) => x.ref.id)]);
  const title = inv.title || `Simulation exercise · ${tpl.title}`;
  const sections = [
    sec("cover", "ok", [{ t: "banner", text: SIM_BANNER }, kv([["Dossier", KIND_TITLE.simulation], ["Investigation", title], ["Exercise", tpl.title], ["Style", STYLES[style]]])]),
    sec("identification", "ok", [kv([["Dossier id", id ?? "not saved yet"], ["Investigation id", inv.id], ["Exercise template", tpl.key], ["Simulation file", `${doc.schema} · seed ${doc.seed}`]])]),
    sec("summary", "ok", [
      p(`In this simulated exercise a scripted attacker from outside a fictitious lab carried out ${plural(steps.length, "step")}: ${steps.map((s) => s.title.toLowerCase()).join(", ")}. The simulator generated ${plural(events.length, "event")} over ${simClock(tpl.duration_s)} of simulated time.`),
      p(`The transparent rule monitor raised ${plural(matches.length, "rule match")}${crit.length ? `, ${int(crit.length)} critical,` : ""} on ${plural(flaggedHosts.length, "host")}. ${silent.length ? `${silent.map((s) => s.title).join(" and ")} raised no rule match${silent.some((s) => s.step === "cracking") ? " (offline cracking leaves no trace in the lab)" : ""}.` : "Every scripted step raised at least one rule match."}`),
      p(`The analyst recorded ${plural(c.findingsList.length, "finding")}${c.findingsList.some((f) => !f.supported) ? `, ${int(c.findingsList.filter((f) => !f.supported).length)} without supporting evidence` : ""}.${inv.conclusion ? " Conclusion: " + inv.conclusion : ""}`)]),
    sec("classification", "ok", [kv([["Type", "Simulated exercise (synthetic data)"], ["Incident", "No. Nothing in this dossier happened on a real system."],
      ["Highest rule-match severity", crit.length ? "Critical (simulated)" : matches.length ? "Suspicious (simulated)" : "None"], ["Data origin", "Generated by sim/attack.py; documentation-only addresses"]])]),
    sec("scope", "ok", [p(`A fictitious lab of ${plural(doc.lab.hosts.length - 1, "host")} on ${doc.lab.subnet} and one external attacker, observed for ${simClock(tpl.duration_s)} of simulated time. The research ML model was not run on this data.`),
      table(["Host", "Role", "Address", "Zone"], doc.lab.hosts.map((x) => [x.name, x.role, x.ip, x.zone]), true)]),
    sec("timeline", "ok", [p("The simulator's script: which documented step ran when. The first rule match inside each step is shown; a dash means none."),
      table(["Start", "End", "Step", "Stage", "First rule match"], steps.map((s) => [simClock(s.t0), simClock(s.t1), s.title, STAGE_NAME[s.stage] ?? s.stage, s.first ? `${s.first.at} · ${s.first.title}` : "—"]))]),
    sec("events", "ok", [p(`${plural(events.length, "generated event")} by type. ${style === "technical" ? "The events cited by a rule match or referenced by the analyst are listed; the complete set is in the simulation file." : ""}`),
      table(["Event type", "Count"], byType.map(([k, n]) => [k, int(n)])),
      table(["Time", "Event", "Description", "Hosts"], events.filter((e) => cited.has(e.id)).map((e) => [e.at, e.id, e.detail, e.hostNames.join(" → ")]), true, "Events cited as evidence")]),
    matches.length ? sec("matches", "ok", [p(`${plural(matches.length, "rule match")} by the simulation's transparent rules. These rules were written for the simulation and are not validated detection.`),
      { ...table(["Time", "Rule", "Severity", "Host"], matches.map((m) => [m.at, m.title, m.severity, m.hostNames.join(", ") || "—"])), exec: true },
      table(["Time", "Rule", "Severity", "Host", "Evidence"], matches.map((m) => [m.at, `${m.title} (${m.rule})`, m.severity, m.hostNames.join(", ") || "—", m.evidence.join(", ")]), true),
      list(RULES.map((r) => `${r.id} ${r.name}: ${r.condition}`), true)]) : unavailable("matches", "no rule matched in this exercise."),
    flaggedHosts.length ? sec("systems", "ok", [p("Hosts of the fictitious lab with at least one rule match. They are simulated and do not exist."),
      table(["Host", "Role", "Rule matches", "Highest severity"], flaggedHosts.map((ip) => { const ms = matches.filter((m) => m.hosts.includes(ip));
        return [name.get(ip)?.name ?? ip, ROLE_SHORT(name.get(ip)?.role ?? ""), int(ms.length), ms.some((m) => m.severity === "critical") ? "critical" : "suspicious"]; }))])
      : unavailable("systems", "no host had a rule match."),
    notApplicable("predictions", "the research model was not run on this simulated exercise, by design. Its inputs are counts of real AIT-ADS alert types; synthetic events would only show the generator's own design. Model predictions exist only for recorded sessions."),
    sec("limitations", "ok", [p("This exercise was evaluated by the simulation's transparent rule monitor only."), list([
      "The seven rules were written for this simulator; they are teaching aids, not validated detection, and say nothing about real-world detection rates.",
      "The generated events follow a documented attack order but are not recorded data; timings, volumes and background traffic are the generator's choices.",
      "The research model's documented limitations do not apply here because it was not run."])]),
    sec("reference", "ok", [p(`The exercise follows the documented action order of the AIT-ADS scenarios ${tpl.modelled_on.join(", ")} (${tpl.source}). This is the simulator's script, not an observation.`),
      list(tpl.order.map((k) => `${ACTION_STORY[k]?.title ?? k} (${k})`))]),
    c.evidence, c.notes, c.findings, c.conclusion,
    sec("provenance", "ok", [kv([["Source", "Simulated exercise"], ["File", "app/sim/attack_simulation.v1.json"], ["Schema", doc.schema], ["Generator", `${doc.generator} (seed ${doc.seed})`],
      ["Template", `${tpl.key} · ${tpl.title}`], ["Rule monitor", `${RULES.length} rules (js/sim/monitor.js), deterministic`], ["Investigation", `${inv.id}, kept in this browser`]])]),
    c.generated,
  ];
  return { schema: SCHEMA, kind: "simulation", style, title, subtitle: tpl.title, at, sections, banner: SIM_BANNER };
}

// ---------- recorded ----------
export function buildRecordedDossier({ inv, session = null, activity = null, reference = null, predictions = [], style = "executive", at = Date.now(), id = null }) {
  const rows = recordedRecords({ session, activity, reference, predictions }), c = common(inv, rows, at, style);
  const d = session?.data ?? null, scen = session?.recipe?.scenario ?? inv.source?.scenario ?? null, sid = inv.source?.session_id;
  const steps = rows.filter((r) => r.kind === "reference"), preds = predictions.filter((e) => e?.result);
  const busiest = activity?.bins?.length ? [...activity.bins].map((b) => ({ b, n: SOURCES.reduce((a, s) => a + (b[s] ?? 0), 0) })).sort((x, y) => y.n - x.n).slice(0, 5) : [];
  const title = inv.title || `Recorded session · ${scen ?? sid}`;
  const pv = (e) => { const r = e.result, ok = r.status === "ok";
    return [utc(r.tau_epoch), ok ? r.prediction.next_action : `no prediction (${r.status})`, ok ? (STAGE_NAME[r.prediction.next_stage] ?? r.prediction.next_stage) : "—",
      ok && r.confidence?.next_action?.top_vote_share != null ? r.confidence.next_action.top_vote_share.toFixed(3) : "—",
      r.confidence?.heldout_reliability?.next_action?.band ?? "—", e.model_selection?.key ?? "—", e.request_id ?? "—"]; };
  const sessionGone = !session ? "the session could not be read from the server when this dossier was generated (sessions end after inactivity or a restart)." : null;
  const sections = [
    sec("cover", "ok", [kv([["Dossier", KIND_TITLE.recorded], ["Investigation", title], ["Scenario", scen ?? "unavailable"], ["Style", STYLES[style]]]),
      p("A replay of a recorded attack from the AIT-ADS research dataset (a lab dataset), not a live incident in your environment.")]),
    sec("identification", "ok", [kv([["Dossier id", id ?? "not saved yet"], ["Investigation id", inv.id], ["Session id", sid ?? "unavailable"], ["Scenario", scen ?? "unavailable"],
      ["Server instance", session?.instance_id ?? "unavailable"]])]),
    sec("summary", "ok", [
      d ? p(`Scenario ${scen}: ${plural(d.alerts, "alert")} (${SOURCES.map((s) => `${SOURCE_NAME[s]} ${int(d.alerts_by_source?.[s] ?? 0)}`).join(", ")}) between ${utc(d.t_first)} and ${utc(d.t_last)}, after the server's deduplication.`)
        : p("Unavailable: the session's alert summary could not be read when this dossier was generated."),
      p(preds.length ? `${plural(preds.length, "model prediction")} kept: ${preds.map((e) => e.result.status === "ok" ? `at ${utc(e.result.tau_epoch)} the model expected ${e.result.prediction.next_action} next` : `at ${utc(e.result.tau_epoch)} no prediction`).join("; ")}. Predictions describe the likely next documented step; the model does not detect or prevent attacks.`
        : "No model prediction was kept in this investigation."),
      p(`The analyst recorded ${plural(c.findingsList.length, "finding")}.${inv.conclusion ? " Conclusion: " + inv.conclusion : ""}`)]),
    sec("classification", "ok", [kv([["Type", "Recorded research data (AIT-ADS)"], ["Incident", "A documented attack in the dataset's lab network, replayed; not an incident in your environment."],
      ["Data origin", "Detector alerts (Wazuh, Suricata, AMiner) served by the CyberStage API from verified raw files"]])]),
    d ? sec("scope", "ok", [kv([["Alerts", int(d.alerts)], ...SOURCES.map((s) => [SOURCE_NAME[s], int(d.alerts_by_source?.[s] ?? 0)]), ["First alert", utc(d.t_first)], ["Last alert", utc(d.t_last)]]),
      table(["File", "SHA-256", "Verified"], Object.entries(session.integrity?.files ?? {}).map(([f, x]) => [f, x.sha256 ?? "—", x.verified_before_read ? "before read" : "—"]), true, "Files read for this session")])
      : unavailable("scope", sessionGone),
    steps.length || preds.length ? sec("timeline", "ok", [p("Documented reference steps (from the dataset's labels, for comparison only) and the moments τ at which predictions were made."),
      table(["Time", "Kind", "What"], [...steps.map((r) => [utc(r.t), "Documented step", `${r.step} (${r.stageName})`]), ...preds.map((e) => [utc(e.result.tau_epoch), "Prediction τ", pv(e)[1]])].sort((a, b) => (a[0] < b[0] ? -1 : 1)))])
      : unavailable("timeline", "neither the documented reference steps nor any prediction were available."),
    activity ? sec("events", "ok", [p("Individual alerts are not served by the CyberStage API, so this section reports alert counts per detector and time bin."),
      table(["Bin start", ...SOURCES.map((s) => SOURCE_NAME[s]), "Total"], busiest.map(({ b, n }) => [utc(b.t_start), ...SOURCES.map((s) => int(b[s] ?? 0)), int(n)]), false, `Busiest ${busiest.length} bins of ${activity.bin_s} s`)])
      : unavailable("events", session ? "the alert counts could not be loaded." : sessionGone),
    notApplicable("matches", "the CyberStage simulation rules run only on simulated exercises. The recorded detectors' own rule identifiers are not served by the API; their alerts are counted under Events."),
    unavailable("systems", "the API does not serve per-alert hosts for recorded sessions, so affected systems cannot be listed without inventing them."),
    preds.length ? sec("predictions", "ok", [p("Exactly as returned by the API. Vote share is the share of the model's trees that agree; it is not a calibrated probability. The reliability band describes how often comparable held-out predictions were right."),
      table(["τ", "Next action", "Next stage", "Vote share", "Reliability band", "Model", "Request"], preds.map(pv)),
      list(preds.flatMap((e) => (e.result.warnings ?? []).map((w) => `${utc(e.result.tau_epoch)}: ${w.message}`)), true)])
      : unavailable("predictions", "no prediction was kept in this investigation."),
    sec("limitations", "ok", [list([
      "Evaluated leave-one-scenario-out on the eight AIT-ADS scenarios; results describe this dataset and lab network, not other environments.",
      "Vote share is not a calibrated probability; the reliability band is descriptive.",
      "The model predicts the next documented step from alert counts before τ. It is not an attack detection or prevention system.",
      "Alerts of types the model never saw in training are mapped to unknown; the prediction's warnings report how many."]),
      ...preds.flatMap((e) => (e.result.warnings ?? []).length ? [p(`Warnings at ${utc(e.result.tau_epoch)}: ${(e.result.warnings ?? []).map((w) => w.code).join(", ")}.`, true)] : [])]),
    steps.length ? sec("reference", "ok", [p("From the dataset's labels. For comparison only: they are never a model input and are not observations."),
      table(["Began", "Documented step", "Stage"], steps.map((r) => [utc(r.t), r.step, r.stageName]))])
      : unavailable("reference", "the documented reference steps could not be loaded."),
    c.evidence, c.notes, c.findings, c.conclusion,
    sec("provenance", "ok", [kv([["Source", "Recorded AIT-ADS session, via the CyberStage API"], ["Session", sid ?? "unavailable"],
      ["Raw-data manifest", session?.recipe?.expect?.raw_data_manifest_sha256 ?? preds[0]?.inputs?.manifest_sha256 ?? "unavailable"],
      ["Model", session?.recipe?.expect?.model_id ? `${session.recipe.expect.model_id} (${session.recipe.model})` : "unavailable"],
      ["Training commit", session?.recipe?.expect?.training_commit ? shortHash(session.recipe.expect.training_commit, 12) : "unavailable"],
      ["Prediction requests", preds.map((e) => e.request_id).join(", ") || "none"], ["Investigation", `${inv.id}, kept in this browser`]])]),
    c.generated,
  ];
  return { schema: SCHEMA, kind: "recorded", style, title, subtitle: scen ? `Scenario ${scen}` : sid, at, sections, banner: null };
}

// what the Executive style shows of a section: every heading, the non-technical blocks
// (exec blocks are the Executive style's plain version of a technical block, so the Technical style skips them)
export const visibleBlocks = (s, style) => s.blocks.filter((b) => (style === "technical" ? !b.exec : !b.tech));
