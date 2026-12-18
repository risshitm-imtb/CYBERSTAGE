// Phase 11 M0 regression tests: D-1 (Settings described a dossier backup that did not exist), D-2 (dossier JSON backup
// and restore), G-1 (Previous event had no control), G-2 (Previous stage did not exist) and the browser side of R-1 (the
// declared precondition and the server's refusals). Pure modules and source checks; the real presses and the full
// export → clear → import round trip in a browser are in reports/phase11_m0_m1_implementation.md.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DECLARATION } from "../js/api.js";
import { BACKUP_KIND, MAX_BYTES, exportDossiers, importDossiers, listDossiers, saveDossier, updateDossier } from "../js/dossiers.js";
import { buildSimulationDossier } from "../js/dossier/build.js";
import { KNOWN_CODES, describe } from "../js/model/errors.js";
import { predictionView } from "../js/model/prediction.js";
import { createPlayer, prevEventTime, prevStageTime, seek } from "../js/sim/player.js";
import * as X from "../js/sim/transport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const SIM = JSON.parse(read("../sim/attack_simulation.v1.json"));
const A = SIM.templates.find((t) => t.key === "order-a");
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
const inv = (id = "inv-x") => ({ id, kind: "simulation", source: { template: "order-a" }, title: "Exercise A", created: 0, updated: 0,
  notes: [], findings: [], questions: [], bookmarks: [], important: [], predictions: [], conclusion: "" });
const dossier = (id, s) => saveDossier({ id, doc: buildSimulationDossier({ inv: inv(), doc: SIM, tpl: A, at: 0 }), investigationId: "inv-x" }, s, 1000);

// ---------- D-2: dossier backup and restore ----------
test("D-2: export → clear → import restores every dossier exactly, edits included", () => {
  const s = mem();
  assert.ok(dossier("dos-1", s).ok); assert.ok(dossier("dos-2", s).ok);
  assert.ok(updateDossier("dos-2", { notes: "checked by hand", conclusion: "contained" }, s, 2000).ok);
  const before = listDossiers(s), file = exportDossiers(s);
  const parsed = JSON.parse(file);
  assert.equal(parsed.kind, BACKUP_KIND); assert.equal(parsed.v, 1); assert.equal(parsed.items.length, 2);
  const fresh = mem();                                                 // site data cleared
  assert.deepEqual(listDossiers(fresh), []);
  assert.deepEqual(importDossiers(file, fresh), { ok: true, added: 2, skipped: 0 });
  assert.deepEqual(listDossiers(fresh), before);                       // identical, field for field
  assert.equal(exportDossiers(fresh), file);                           // and the same file again
});

test("D-2: a re-import adds nothing and never overwrites a dossier edited since the backup", () => {
  const s = mem();
  dossier("dos-1", s);
  const file = exportDossiers(s);
  updateDossier("dos-1", { conclusion: "edited after the backup" }, s, 3000);
  const edited = listDossiers(s);
  assert.deepEqual(importDossiers(file, s), { ok: true, added: 0, skipped: 1 });
  assert.deepEqual(listDossiers(s), edited);
  const other = mem(); dossier("dos-9", other);                        // a backup from elsewhere: only the new id is added
  const merged = JSON.parse(exportDossiers(other)); merged.items.push(JSON.parse(file).items[0]);
  assert.deepEqual(importDossiers(JSON.stringify(merged), s), { ok: true, added: 1, skipped: 1 });
  assert.deepEqual(listDossiers(s).map((d) => d.id), ["dos-1", "dos-9"]);
  assert.equal(listDossiers(s)[0].conclusion, "edited after the backup");
});

test("D-2: corrupt, foreign and damaged files are refused and change nothing", () => {
  const s = mem(); dossier("dos-1", s);
  const keep = listDossiers(s), good = JSON.parse(exportDossiers(s));
  const bad = [
    ["{not json", /not JSON/],
    [JSON.stringify({ v: 1, kind: "cyberstage.investigations", items: [] }), /not a CyberStage dossier backup/],   // the other backup
    [JSON.stringify({ ...good, v: 2 }), /version 1/],
    [JSON.stringify({ ...good, items: "x" }), /not a CyberStage dossier backup/],
    [JSON.stringify({ ...good, items: [{ ...good.items[0], id: "dos-new", doc: { ...good.items[0].doc, sections: [] } }] }), /incomplete or damaged/],
    [JSON.stringify({ ...good, items: [{ ...good.items[0], id: "dos-new", doc: { ...good.items[0].doc, kind: "real-incident" } }] }), /incomplete or damaged/],
    [JSON.stringify({ ...good, items: [{ ...good.items[0], id: "" }] }), /incomplete or damaged/],
    [JSON.stringify({ ...good, items: [good.items[0], null] }), /incomplete or damaged/],     // one bad item: nothing imported
  ];
  for (const [text, why] of bad) {
    const r = importDossiers(text, s);
    assert.equal(r.ok, false, text.slice(0, 60)); assert.match(r.reason, why); assert.match(r.reason, /Nothing was imported/);
    assert.deepEqual(listDossiers(s), keep);
  }
});

test("D-2: an import that would pass the 4 MB browser cap is refused whole", () => {
  const s = mem(); dossier("dos-1", s);
  const keep = listDossiers(s), big = JSON.parse(exportDossiers(s)), item = big.items[0];
  big.items = Array.from({ length: Math.ceil(MAX_BYTES / JSON.stringify(item).length) + 1 }, (_, i) => ({ ...item, id: `dos-big-${i}` }));
  const r = importDossiers(JSON.stringify(big), s);
  assert.equal(r.ok, false); assert.match(r.reason, /4 MB/);
  assert.deepEqual(listDossiers(s), keep);
});

test("D-2 and D-1: the Dossiers page has the backup controls Settings now describes", () => {
  const view = read("../js/views/dossiers.js"), settings = read("../js/views/settings.js");
  for (const k of ["dos-export", "dos-import", "dos-file"]) assert.ok(view.includes(`key: "${k}"`), k);
  assert.ok(view.includes("download(exportDossiers(), \"cyberstage-dossiers.json\")"));
  assert.ok(view.includes("importDossiers(await f.text())"));
  assert.match(view, /"Export backup"/); assert.match(view, /"Import backup"/);
  // D-1: the Settings text names exactly the controls that exist, on the page where they are
  assert.match(settings, /saved reports \(Export backup and Import backup on the Dossiers page\)/);
  assert.match(settings, /\(Export backup and Import backup on the Investigations page\)/);
  assert.ok(!/backup and restore on the Dossiers page/.test(settings));
});

// ---------- G-1: Previous event ----------
test("G-1: Previous event walks back one event time at a time to the start, then says why it cannot", () => {
  const T = X.createTransport(A, { t: A.duration_s });
  const times = [...new Set(A.events.map((e) => e.t))].sort((a, b) => a - b);
  let n = 0;
  while (true) {
    const want = prevEventTime(T.P), r = X.prevEvent(T);
    if (!r.ok) break;
    assert.equal(T.P.t, want); n++;
    const fresh = createPlayer(A); seek(fresh, T.P.t);
    assert.equal(T.P.i, fresh.i); assert.equal(T.P.mon.alerts.length, fresh.mon.alerts.length);   // no drift
  }
  assert.equal(n, times.length);                                       // every distinct event time, then the start
  assert.equal(T.P.t, 0);
  const r = X.prevEvent(T); assert.equal(r.ok, false); assert.match(r.msg, /No earlier event/);
  X.nextEvent(T); X.nextEvent(T); const t2 = T.P.t;
  X.prevEvent(T); assert.equal(T.P.t, times[0]); X.nextEvent(T); assert.equal(T.P.t, t2);   // Previous undoes Next
});

test("G-1 and G-2: the Attack Simulation binds Previous event and Previous stage to the transport", () => {
  const v = read("../js/views/simulation.js");
  assert.match(v, /b\("prevEv", "sim-prev-ev", .*act\(X\.prevEvent\)/);
  assert.match(v, /b\("prevStage", "sim-prev-stage", .*act\(X\.prevStage\)/);
  assert.match(v, /prevEv: prevEventTime\(P\) === null/); assert.match(v, /prevStage: prevStageTime\(P\) === null/);   // dimmed, never dead
  assert.match(v, /k === "," \? \(\) => act\(X\.prevEvent\)/); assert.match(v, /k === "N" \? \(\) => act\(X\.prevStage\)/);
});

// ---------- G-2: Previous stage ----------
test("G-2: Previous stage goes to the start of the stage under way, then each earlier stage, then the start", () => {
  const starts = A.script.filter((s, i) => i === 0 || s.stage !== A.script[i - 1].stage).map((s) => s.t0);
  assert.deepEqual(starts, [300, 1585, 1825.4, 2544.8, 2791.9]);       // RECON, IA, CA, EXECUTION, PRIV_ESC
  const T = X.createTransport(A, { t: A.duration_s });
  for (const s0 of [...starts].reverse()) { assert.ok(X.prevStage(T).ok); assert.equal(T.P.t, s0); }
  assert.ok(X.prevStage(T).ok); assert.equal(T.P.t, 0);
  const r = X.prevStage(T); assert.equal(r.ok, false); assert.match(r.msg, /No earlier attack stage/);
  X.seekTo(T, 1000); assert.ok(X.prevStage(T).ok); assert.equal(T.P.t, 300);      // inside RECON (4 steps): its start
  X.seekTo(T, 1585.5); assert.ok(X.prevStage(T).ok); assert.equal(T.P.t, 300);    // within 1 s of a start: the stage before
  X.seekTo(T, 2000); assert.ok(X.prevStage(T).ok); assert.equal(T.P.t, 1825.4);
  for (const k of ["order-b", "order-c"]) {                            // every template walks back to the start
    const U = X.createTransport(SIM.templates.find((t) => t.key === k), { t: 1e9 });
    let n = 0; while (X.prevStage(U).ok) n++;
    assert.equal(U.P.t, 0); assert.ok(n >= 5);
  }
  const P = createPlayer(A); assert.equal(prevStageTime(P), null);
});

test("G-2: Previous stage and Next stage are inverse at every stage start", () => {
  const T = X.createTransport(A);
  const seen = []; while (X.nextStage(T).ok) seen.push(T.P.t);
  for (let i = seen.length - 1; i >= 1; i--) { X.seekTo(T, seen[i]); X.prevStage(T); assert.equal(T.P.t, seen[i - 1]); }
});

// ---------- R-1: the declared precondition and the server's refusals ----------
test("R-1: every prediction and timeline request the page sends carries the analyst's declaration", () => {
  assert.deepEqual(DECLARATION, { attack_step_in_progress: true, declared_by: "analyst" });
  assert.ok(Object.isFrozen(DECLARATION));
  const api = read("../js/api.js");
  assert.match(api, /predictions`, \{ tau, precondition: DECLARATION \}\)/);
  assert.match(api, /timelines`, \{ taus, precondition: DECLARATION \}\)/);
  // both screens that predict send nothing until the analyst ticks the declaration
  const judge = read("../js/views/judge.js"), replay = read("../js/views/replay.js");
  assert.ok(judge.indexOf("if (!st.decl.ok()) return;") < judge.indexOf("await api.predict(sid, tau)"));
  const pn = replay.slice(replay.indexOf("function predictNow()")), rt = replay.slice(replay.indexOf("async function runTimeline()"));
  assert.ok(pn.indexOf("if (!st.decl.ok()) return;") < pn.indexOf("st.queue.submit"));
  assert.ok(rt.indexOf("if (!st.decl.ok()) return;") < rt.indexOf("api.startTimeline"));
  const decl = read("../js/components/declare.js");
  assert.match(decl, /type: "checkbox"/); assert.ok(!/checked: true/.test(decl));     // starts unticked
});

test("R-1: a refused result (recorded from the production history gate) is shown as a refusal, never as a prediction", () => {
  const states = JSON.parse(read("./fixtures/states.json")).insufficient_history;
  const [file] = Object.values(states.entries).map((e) => e.file);
  const env = JSON.parse(read(`./fixtures/states/${file}`));
  assert.equal(env.result.status, "refused"); assert.equal(env.result.prediction, null);
  assert.deepEqual(env.precondition_declaration, DECLARATION);
  const vm = predictionView(env);
  assert.equal(vm.ok, false); assert.equal(vm.refused, true); assert.equal(vm.abstained, false);
  assert.equal(vm.nextAction, null); assert.equal(vm.votes, null); assert.equal(vm.reliability, null);
  assert.match(vm.refusal, /^Refused: only 2 min( \d+ s)? of alerts before τ; the model needs at least 2 h of history\. The model was not asked\.$/);
  assert.match(vm.finding, /the server refused to predict: less than 2 h of history before τ/);
  assert.ok(vm.warnings.some((w) => w.code === "backend.insufficient_history"));
});

test("R-1: the two declaration refusals have screen descriptions", () => {
  for (const c of ["precondition_not_declared", "precondition_not_met"]) {
    assert.ok(KNOWN_CODES.includes(c));
    const d = describe({ code: c, message: "m", requestId: "r" });
    assert.equal(d.title, "Prediction refused");
  }
});
