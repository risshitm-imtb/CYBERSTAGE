// Phase 10: evidence records, dossiers and the browser stores. Pure modules, fixture data, no DOM.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EMPTY_FILTER, applyFilter, facets, recordedRecords, recordedRelations, refOf, simRecords, simRelations } from "../js/evidence.js";
import { SECTIONS, SIM_BANNER, buildRecordedDossier, buildSimulationDossier, visibleBlocks } from "../js/dossier/build.js";
import { createInvestigation, deleteInvestigation, getInvestigation, importBackup, exportBackup, listInvestigations, ops, updateInvestigation } from "../js/investigations.js";
import { deleteDossier, getDossier, listDossiers, saveDossier, updateDossier } from "../js/dossiers.js";
import { monitorAll } from "../js/sim/monitor.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const fx = (n) => JSON.parse(read(`./fixtures/${n}`));
const SIM = JSON.parse(read("../sim/attack_simulation.v1.json"));
const SESSION = fx("sessions_Fx7Tq2Lm_session-ready_________.json"), ACT = fx("sessions_Fx7Tq2Lm_session-ready__________activity_bin_s_60.json");
const REF = fx("reference_fox.json"), PRED = fx("post_sessions_Fx7Tq2Lm_session-ready__________predictions_79802ffd.json");
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
const text = (doc) => JSON.stringify(doc.sections);

test("evidence: a simulation's records are exactly its events and the monitor's matches, linked only through cited evidence", () => {
  for (const tpl of SIM.templates) {
    const rows = simRecords(SIM, tpl), all = monitorAll(tpl.events).alerts;
    assert.equal(rows.filter((r) => r.kind === "event").length, tpl.events.length);
    assert.deepEqual(rows.filter((r) => r.kind === "match").map((r) => r.id), all.map((a) => a.id));
    for (const m of rows.filter((r) => r.kind === "match")) {
      const rel = simRelations(rows, m);
      assert.deepEqual(rel.cites.map((r) => r.id).sort(), [...m.evidence].sort());
      for (const e of rel.cites) assert.ok(simRelations(rows, e).citedBy.some((x) => x.id === m.id));
    }
    const half = simRecords(SIM, tpl, 1000);
    assert.ok(half.every((r) => r.t <= 1000) && half.length < rows.length);
    assert.ok(rows.every((r) => r.origin === "Simulated event" || r.origin === "Rule match"));
  }
});

test("evidence: filters narrow by stage, host, detector, severity, type, time and text", () => {
  const rows = simRecords(SIM, SIM.templates[0]), f = facets(rows);
  assert.ok(f.stage.length >= 4 && f.detector.includes("Rule monitor") && f.severity.includes("critical"));
  const crit = applyFilter(rows, { ...EMPTY_FILTER, severity: "critical" });
  assert.ok(crit.length && crit.every((r) => r.severity === "critical"));
  assert.ok(applyFilter(rows, { ...EMPTY_FILTER, severity: "flagged" }).every((r) => r.severity !== "none"));
  const win = applyFilter(rows, { ...EMPTY_FILTER, from: "10", to: "20" });
  assert.ok(win.length && win.every((r) => r.t >= 600 && r.t <= 1200));
  assert.ok(applyFilter(rows, { ...EMPTY_FILTER, host: "sim-web-01" }).every((r) => r.hostNames.includes("sim-web-01")));
  assert.equal(applyFilter(rows, { ...EMPTY_FILTER, q: "zzz-no-such-text" }).length, 0);
  assert.deepEqual(applyFilter(rows, EMPTY_FILTER), rows);
});

test("evidence: a recorded session shows served counts, labelled reference steps and kept predictions, never invented alerts", () => {
  const rows = recordedRecords({ session: SESSION, activity: ACT, reference: REF, predictions: [PRED] });
  const counts = rows.filter((r) => r.kind === "count");
  const served = ACT.bins.reduce((n, b) => n + ["wazuh", "suricata", "aminer"].reduce((a, s) => a + (b[s] ?? 0), 0), 0);
  assert.equal(counts.reduce((n, r) => n + r.count, 0), served);
  assert.ok(counts.every((r) => r.origin === "Recorded telemetry" && r.hosts.length === 0));
  // sessions span several days: every label carries its UTC date, so identical clock times stay distinguishable
  assert.ok(rows.every((r) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/.test(r.at)));
  const refs = rows.filter((r) => r.kind === "reference");
  assert.equal(refs.length, new Set(REF.checkpoints.map((c) => c.step_start)).size);
  assert.ok(refs.every((r) => r.origin === "Documented reference" && /never a model input/.test(r.detail)));
  const p = rows.find((r) => r.kind === "prediction");
  assert.equal(p.raw, PRED);
  assert.ok(!/probab/i.test(p.title + p.detail));
  assert.ok(recordedRelations(rows, p).inputs.every((r) => r.raw.t_start + r.raw.bin_s <= PRED.result.tau_epoch));
  assert.deepEqual(recordedRecords(), []);
  assert.deepEqual(refOf(p), { type: "prediction", id: PRED.request_id, label: `${p.at} · ${p.title}`, t: PRED.result.tau_epoch });
});

const inv = (over = {}) => ({ id: "inv-x", kind: "simulation", source: { template: "order-a" }, title: "Exercise", created: 1, updated: 1, notes: [], bookmarks: [],
  important: [], findings: [], questions: [], conclusion: "", predictions: [], ...over });

test("dossier (simulation): 18 sections in order, says it is simulated, never claims the model analysed it, flags unsupported findings", () => {
  const tpl = SIM.templates[0], rows = simRecords(SIM, tpl), m = rows.find((r) => r.kind === "match");
  const x = inv({ findings: [{ id: "f1", text: "Swept first", evidence: [refOf(m)] }, { id: "f2", text: "No evidence", evidence: [] }, { id: "f3", text: "Bad ref", evidence: [{ type: "event", id: "nope", label: "x", t: 1 }] }] });
  for (const style of ["executive", "technical"]) {
    const d = buildSimulationDossier({ inv: x, doc: SIM, tpl, style, at: 0 });
    assert.deepEqual(d.sections.map((s) => s.key), SECTIONS.map(([k]) => k));
    assert.equal(d.sections.length, 18);
    assert.equal(d.sections[0].blocks[0].text, SIM_BANNER);
    const ml = d.sections.find((s) => s.key === "predictions");
    assert.equal(ml.status, "not-applicable");
    assert.match(ml.blocks[0].text, /was not run/);
    assert.ok(!/model (predicted|expects|analysed the)/i.test(text(d)));
    assert.ok(!/\bincident\b(?! in your)/i.test(JSON.stringify(d.sections.find((s) => s.key === "classification"))) || /No\. Nothing/.test(text(d)));
    const f = d.sections.find((s) => s.key === "findings");
    assert.match(JSON.stringify(f), /No evidence \[unsupported/);
    assert.match(JSON.stringify(f), /Bad ref \[unsupported/);
    assert.ok(!/Swept first \[unsupported/.test(JSON.stringify(f)));
    for (const s of d.sections) assert.ok(visibleBlocks(s, style).length, `${style} ${s.key} has content`);
    for (const s of d.sections.filter((s) => s.status !== "ok")) assert.match(s.blocks[0].text, /^(Unavailable|Not applicable): /);
  }
  const exec = buildSimulationDossier({ inv: x, doc: SIM, tpl, style: "executive", at: 0 }).sections.find((s) => s.key === "matches");
  assert.ok(!visibleBlocks(exec, "executive").some((b) => b.head?.includes("Evidence")));
  assert.ok(visibleBlocks(exec, "technical").some((b) => b.head?.includes("Evidence")));
});

test("dossier (recorded): quotes kept predictions, calls vote share not a probability, and labels what the API does not serve", () => {
  const x = inv({ kind: "recorded", source: { session_id: SESSION.session_id, scenario: "fox" }, conclusion: "Done." });
  const d = buildRecordedDossier({ inv: x, session: SESSION, activity: ACT, reference: REF, predictions: [PRED], style: "technical", at: 0 });
  assert.equal(d.sections.length, 18);
  const ml = d.sections.find((s) => s.key === "predictions");
  assert.equal(ml.status, "ok");
  assert.match(ml.blocks[0].text, /not a calibrated probability/);
  assert.match(JSON.stringify(ml), new RegExp(PRED.result.prediction.next_action));
  assert.equal(d.sections.find((s) => s.key === "systems").status, "unavailable");
  assert.equal(d.sections.find((s) => s.key === "matches").status, "not-applicable");
  assert.match(text(d), /not an attack detection or prevention system/);
  assert.ok(!/SIMULATED/.test(text(d)));
  const gone = buildRecordedDossier({ inv: x, predictions: [], at: 0 });
  for (const k of ["scope", "events", "predictions", "reference"]) assert.equal(gone.sections.find((s) => s.key === k).status, "unavailable", k);
});

test("stores: investigations and dossiers survive bad data, report refused writes, and never delete without a request", () => {
  const s = mem();
  assert.deepEqual(listInvestigations(s), []);
  const a = createInvestigation({ kind: "simulation", source: { template: "order-a" }, title: "A" }, s);
  assert.ok(a.ok);
  assert.ok(updateInvestigation(a.item.id, ops.addFinding("f", []), s).ok);
  assert.equal(getInvestigation(a.item.id, s).findings.length, 1);
  assert.equal(createInvestigation({ kind: "other", source: {} }, s).ok, false);
  s.setItem("nsr.investigations.v1", JSON.stringify({ v: 1, items: [{ id: "x", source: { template: "t" } }] }));   // partial item
  const [y] = listInvestigations(s);
  assert.deepEqual([y.notes, y.findings, y.conclusion, y.kind], [[], [], "", "simulation"]);
  s.setItem("nsr.investigations.v1", "{not json");
  assert.deepEqual(listInvestigations(s), []);
  assert.equal(createInvestigation({ kind: "simulation", source: { template: "t" } }, null).ok, false);
  const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.match(createInvestigation({ kind: "simulation", source: { template: "t" } }, full).reason, /refused/);
  const b = mem(), c = createInvestigation({ kind: "simulation", source: { template: "t" }, title: "T" }, b);
  assert.equal(importBackup(exportBackup(b), b).added, 0);                         // restore never duplicates or overwrites
  assert.equal(importBackup("{}", b).ok, false);
  assert.ok(deleteInvestigation(c.item.id, b).ok && !getInvestigation(c.item.id, b));
  const ds = mem(), doc = buildSimulationDossier({ inv: inv(), doc: SIM, tpl: SIM.templates[0], at: 0 });
  const sv = saveDossier({ id: "dos-1", doc, investigationId: "inv-x" }, ds);
  assert.ok(sv.ok && getDossier("dos-1", ds).doc.id === "dos-1");
  assert.ok(updateDossier("dos-1", { conclusion: "c" }, ds).ok && getDossier("dos-1", ds).conclusion === "c");
  assert.equal(getDossier("dos-1", ds).doc.sections.length, 18);                    // the snapshot is unchanged by an edit
  assert.ok(deleteDossier("dos-1", ds).ok && listDossiers(ds).length === 0);
});

test("Phase 10 views: no innerHTML, the simulation-side views never call the API, and recorded views use only existing endpoints", () => {
  const v = (n) => read(`../js/views/${n}.js`).replace(/\/\/.*$/gm, "");
  for (const n of ["simulation", "present", "workspace", "investigations"]) assert.ok(!/api\.\w+\(/.test(v(n)), n);
  for (const n of ["evidence", "dossiers"]) {
    const calls = new Set([...v(n).matchAll(/api\.(\w+)\(/g)].map((m) => m[1]));
    for (const c of calls) assert.ok(["getSession", "getActivity", "getReference", "listSessions"].includes(c), `${n}: ${c}`);
  }
  for (const f of ["evidence", "dossiers", "workspace", "investigations", "present", "simulation", "overview", "model", "integrity", "evaluation"])
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(v(f)), f);
  assert.ok(!/predict\(/.test(v("present") + v("simulation") + v("dossiers") + v("evidence")));
});

// Phase 10.1: the dossier timeline figure is derived only from the section's own Start/End rows, and draws nothing otherwise
test("P10.1 dossier timeline spans come from the table rows and refuse unclean rows", async () => {
  const { timelineSpans } = await import("../js/views/dossiers.js");
  const s = timelineSpans([["0:05:00", "0:07:30", "x"], ["0:08:41", "0:12:11", "y"], ["0:46:32", "0:50:32", "z"]]);
  assert.deepEqual(s.map((x) => x.n), [1, 2, 3]);
  assert.equal(s[2].left + s[2].width, 100);                 // the last step ends at the right edge
  assert.equal(s[0].left, +((100 * 300) / 3032).toFixed(2));  // 5:00 of 50:32
  assert.equal(timelineSpans([["0:05:00", "—"]]), null);
  assert.equal(timelineSpans([["0:09:00", "0:05:00"]]), null);
  assert.equal(timelineSpans([]), null);
});
