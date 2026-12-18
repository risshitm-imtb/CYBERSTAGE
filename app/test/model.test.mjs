// Model screen view model (design §10, §15, §23.4): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bandPoints, bandRange, coverage, foldPoints, methodCaption, modelFamily, modelScreen, modelSet, notServed, reliabilityTable,
  selectorNote, tableLabel } from "../js/model/modelscreen.js";

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const index = fx("index.json");
const model = fx(index["GET /model"].file);            // /model is not wrapped in { data }
const rel = model.reliability;
const clone = (o) => JSON.parse(JSON.stringify(o));
// the model's own vote-share note says "not a calibrated probability"; every other "probability" must be negated too
const unnegated = (s) => s.replaceAll("not a calibrated probability", "").replaceAll("not a probability", "").includes("probability");

test("header: model id, status, short commit, 9 models, classes from the response", () => {
  const v = modelScreen(model);
  assert.equal(v.title, "rf_recency_v1");
  assert.equal(v.sub, `verified · training commit ${model.training_commit.slice(0, 7)} · 9 models (final + 8 held-out folds)`);
  assert.equal(v.precondition, model.precondition);
  assert.equal(v.voteShareNote, model.vote_share_note);
  assert.deepEqual(v.classes.map((c) => [c.target, c.list.length]), [["next_action", 8], ["next_stage", 5]]);
  assert.equal(v.modelCard, "models/rf_recency_v1/MODEL_CARD.md");
});

test("tables equal GET /model reliability, cell for cell (contract)", () => {
  const v = modelScreen(model);
  assert.deepEqual(v.reliability.keys, model.models);
  assert.equal(v.reliability.keys.length, 9);
  assert.equal(v.reliability.keys[0], "final");
  for (const key of v.reliability.keys) {
    const t = reliabilityTable(rel, key), src = rel.tables[key];
    assert.equal(t.targets.length, 2);
    for (const tg of t.targets) {
      assert.deepEqual(tg.rows.map((r) => r.band.split(" ")[0].toLowerCase()), rel.method.bands.map((b) => b.name));
      let n = 0;
      tg.rows.forEach((r, i) => {
        const x = src.targets[tg.target][rel.method.bands[i].name];
        n += x.n;
        assert.equal(r.n, String(x.n));
        assert.equal(r.correct, String(x.correct));
        assert.equal(r.accuracy, x.accuracy.toFixed(3));
        assert.equal(r.interval, `${x.ci95[0].toFixed(3)}–${x.ci95[1].toFixed(3)}`);
        assert.equal(r.scenarios, `${x.scenarios_with_data} of ${src.scenarios.length}`);
        assert.equal(r.warn, x.small_sample);
      });
      const excluded = src.excluded_scenario ? rel.source.rows_per_scenario[src.excluded_scenario] : 0;
      assert.equal(n, rel.source.rows_used - excluded);              // the three bands partition the rows
    }
  }
  // the committed artifact's russellmitchell high band (design §15): 52 of 62, 0.839, 0.773–0.940
  const rm = reliabilityTable(rel, "fold:russellmitchell").targets[0].rows[2];
  assert.deepEqual([rm.band, rm.n, rm.correct, rm.accuracy, rm.interval], ["High (≥ 0.8)", "62", "52", "0.839", "0.773–0.940"]);
});

test("final table is procedure-level and never called held-out; fold tables name the excluded scenario", () => {
  const fin = reliabilityTable(rel, "final");
  assert.ok(fin.final);
  assert.equal(tableLabel("final"), "Final (procedure, all 8)");
  assert.ok(!/held[- ]out/i.test(fin.kind), fin.kind);
  assert.match(fin.kind, /^Procedure-level, all 8 scenarios/);
  const fold = reliabilityTable(rel, "fold:fox");
  assert.equal(fold.label, "fox");
  assert.match(fold.kind, /^Procedure-level, the 7 scenarios other than fox/);
  assert.ok(!fold.scenarios.includes("fox"));
});

test("no text says probability except negated; the caption discloses method and band choice", () => {
  const v = modelScreen(model);
  const texts = [v.sub, v.precondition, v.voteShareNote, v.reliability.caption, v.reliability.source,
    ...v.reliability.keys.flatMap((k) => { const t = reliabilityTable(rel, k); return [t.kind, t.label,
      ...t.targets.flatMap((x) => x.rows.flatMap((r) => [r.band, ...r.flags.map((f) => f.text)]))]; })];
  for (const s of texts) assert.equal(unnegated(s), false, s);
  const c = methodCaption(rel.method);
  assert.match(c, /scenario-cluster bootstrap/);
  assert.match(c, /2,000 replicates, seed 20261129/);
  assert.match(c, /chosen after inspecting/);
  assert.match(c, /low < 0\.6, mid 0\.6–0\.8, high ≥ 0\.8/);
  assert.equal(bandRange({ lower: 0.6, upper: 0.8, upper_inclusive: false }), "0.6–0.8");
});

test("small sample, missing interval and an empty band keep their numbers or show dashes, never zeros", () => {
  const r = clone(rel);
  const fin = r.tables.final.targets.next_stage;
  fin.low = { ...fin.low, small_sample: true, ci95: null, ci_note: "too few non-empty bootstrap replicates" };
  fin.mid = { n: 0, correct: 0, accuracy: null, ci95: null, ci_note: null, scenarios_with_data: 0, small_sample: false };
  const [low, mid] = reliabilityTable(r, "final").targets[1].rows;
  assert.equal(low.n, String(fin.low.n));
  assert.equal(low.interval, "—");
  assert.deepEqual(low.flags.map((f) => f.text), [`Small sample (n = ${fin.low.n}, ${fin.low.scenarios_with_data} scenarios)`,
    "Interval not computed (too few non-empty bootstrap replicates)"]);
  assert.deepEqual(low.flags.map((f) => f.short), ["Small sample", "No interval"]);
  assert.deepEqual([mid.n, mid.correct, mid.accuracy, mid.interval, mid.scenarios], ["0", "—", "—", "—", "—"]);
  assert.deepEqual(mid.flags.map((f) => f.text), ["No checkpoints in this band"]);
});

test("no reliability artifact: the screen says so and draws no tables", () => {
  const m = clone(model);
  m.reliability = { available: false, reason: "no_reliability_artifact" };      // reliability.summary(None)
  const v = modelScreen(m);
  assert.deepEqual(v.reliability, { available: false,
    text: "No reliability artifact for this model set: predictions carry no reliability band." });
  assert.equal(v.title, "rf_recency_v1");
});

test("selector note: fold count from the response; one training procedure, no probability or algorithm wording", () => {
  const v = modelScreen(model);
  assert.equal(v.reliability.nFolds, 8);
  assert.equal(v.reliability.nFolds, v.reliability.keys.filter((k) => k.startsWith("fold:")).length);
  const s = selectorNote(v.reliability.nFolds);
  assert.match(s, /^Final is the model trained on all 8 scenarios\. Each of the other 8 buttons is a fold model /);
  assert.match(s, /leave-one-scenario-out evaluation: the same training procedure, run without the scenario it is named after\.$/);
  assert.equal(unnegated(s), false);
  assert.ok(!/algorithm|confidence|held-out final/i.test(s), s);
  const m = clone(model);                                   // fewer folds served -> the note follows the data
  m.models = ["final", "fold:fox", "fold:shaw", "fold:wilson"];
  assert.equal(modelScreen(m).reliability.nFolds, 3);
  assert.match(selectorNote(3), /all 3 scenarios\. Each of the other 3 buttons/);
});

test("caption states the Small sample rule from GET /model -> method, follows changed values, omits it when absent", () => {
  const m = rel.method;
  const rule = (n, k) => `A band is flagged Small sample when n < ${n} or when fewer than ${k} scenarios have checkpoints in it.`;
  const c = methodCaption(m);
  assert.ok(c.includes(rule(m.small_sample_n, m.small_sample_min_scenarios)), c);
  assert.ok(c.includes(rule(30, 4)), c);                                  // the committed artifact's values
  assert.match(c, /checkpoints in it\. Historical accuracy, not a probability\.$/);
  assert.equal(unnegated(c), false);
  assert.ok(!/confidence/i.test(c), c);
  assert.ok(methodCaption({ ...m, small_sample_n: 20, small_sample_min_scenarios: 3 }).includes(rule(20, 3)));
  const without = { ...m }; delete without.small_sample_n;
  const plain = "Accuracy = correct / n within each vote-share band (low < 0.6, mid 0.6–0.8, high ≥ 0.8); 95 % interval: " +
    `${m.interval}, 2,000 replicates, seed 20261129. The band edges were chosen after inspecting these results. ` +
    "Historical accuracy, not a probability.";
  assert.equal(methodCaption(without), plain);                            // the pre-5.4 caption, unchanged
  assert.equal(methodCaption({ ...m, small_sample_min_scenarios: undefined }), plain);
  // every flagged band in the artifact satisfies the stated rule, and every unflagged non-empty band does not
  for (const t of Object.values(rel.tables)) for (const tg of Object.values(t.targets)) for (const x of Object.values(tg))
    if (x.n) assert.equal(x.small_sample, x.n < m.small_sample_n || x.scenarios_with_data < m.small_sample_min_scenarios);
});

test("provenance: two evaluation hashes shown, the model files listed apart, same 11 rows in the same order", () => {
  const r = modelScreen(model).reliability;
  assert.deepEqual(r.provenance.map((p) => p.label), ["Reliability artifact", `Source predictions (${rel.source.path})`]);
  assert.deepEqual(r.modelFiles.map((p) => p.label), Object.keys(rel.model_files_sha256).map((m) => `Model file ${m}`));
  assert.equal(r.modelFiles.length, 9);
  const all = [...r.provenance, ...r.modelFiles];
  assert.deepEqual(all.map((p) => p.value), [rel.reliability_sha256, rel.source.sha256, ...Object.values(rel.model_files_sha256)]);
  for (const p of all) assert.equal(p.short, p.value.slice(0, 12) + "…");
});

test("artifact note: verbatim from GET /model, every 'probability' in it negated, absent when not served", () => {
  const r = modelScreen(model).reliability;
  assert.equal(r.note, rel.note);
  assert.ok(r.note.startsWith("Descriptive only:"), r.note);
  for (const m of r.note.matchAll(/probability/g))                // the artifact's own wording: "Not a calibrated probability and not the probability …"
    assert.match(r.note.slice(0, m.index), /(not a calibrated|not the) $/i, r.note.slice(Math.max(0, m.index - 30), m.index + 11));
  const m = clone(model); delete m.reliability.note;
  assert.equal(modelScreen(m).reliability.note, null);
});

// ---------- Phase 6 S6: the figures' values ----------
test("S6 model set: nine models; fold:X trained on every scenario but X, final on all; loaded from GET /status", () => {
  const status = fx(index["GET /status"].file);
  const s = modelSet(model, status.data ?? status);
  assert.deepEqual(s.scenarios, ["fox", "harrison", "russellmitchell", "santos", "shaw", "wardbeck", "wheeler", "wilson"]);
  assert.deepEqual(s.rows.map((r) => r.key), model.models);
  assert.ok(s.rows[0].cells.every((c) => c === "trained") && s.rows[0].excluded === null);
  for (const r of s.rows.slice(1)) {
    assert.deepEqual(r.cells.map((c, i) => (c === "held_out" ? s.scenarios[i] : null)).filter(Boolean), [r.excluded]);
    assert.equal(r.loaded, true);
  }
  assert.ok(modelSet(model, null).rows.every((r) => r.loaded === null), "no status: loaded is unknown, never assumed");
  assert.equal(modelSet(model, { models: { loaded: ["final"] } }).rows[1].loaded, false);
  assert.equal(modelFamily("rf_recency_v1"), "Random Forest + recency features");
  assert.equal(modelFamily("other_model"), "other_model");
});

test("S6 coverage: checkpoints per scenario as served; the sum equals rows_used; verification flags read, not assumed", () => {
  const c = coverage(rel);
  assert.deepEqual(c.rows, Object.entries(rel.source.rows_per_scenario).map(([scenario, n]) => ({ scenario, n })));
  assert.equal(c.sum, rel.source.rows_used);
  assert.equal(c.total, 186);
  assert.deepEqual(c.fractions, ["25 %", "50 %", "75 %"]);
  assert.deepEqual(c.verified, { folds: true, labels: true });
  const r2 = clone(rel); delete r2.source.verified_against_labels;
  assert.equal(coverage(r2).verified.labels, false);
});

test("S6 interval points equal the served cells; empty band has no point, missing interval no whisker", () => {
  for (const key of model.models) for (const tg of ["next_action", "next_stage"]) {
    const pts = bandPoints(rel, key, tg);
    assert.deepEqual(pts.map((p) => p.id), ["low", "mid", "high"]);
    for (const p of pts) {
      const x = rel.tables[key].targets[tg][p.id];
      assert.deepEqual([p.acc, p.lo, p.hi, p.n, p.correct, p.small], [x.accuracy, x.ci95[0], x.ci95[1], x.n, x.correct, x.small_sample]);
    }
  }
  const r2 = clone(rel);
  r2.tables.final.targets.next_action.low = { n: 0 };
  r2.tables.final.targets.next_action.mid.ci95 = null;
  const [low, mid] = bandPoints(r2, "final", "next_action");
  assert.deepEqual(low, { empty: true, n: 0, id: "low", label: "Low", range: "< 0.6" });
  assert.equal(mid.lo, null); assert.equal(mid.hi, null); assert.equal(mid.acc, 0.671642);
});

test("S6 fold comparison: one row per table for the chosen band; labels say which scenario is left out", () => {
  const pts = foldPoints(rel, model.models, "next_stage", "high");
  assert.deepEqual(pts.map((p) => p.label), ["All 8", ...model.models.slice(1).map((k) => `Without ${k.slice(5)}`)]);
  pts.forEach((p, i) => assert.equal(p.acc, rel.tables[model.models[i]].targets.next_stage.high.accuracy));
  assert.equal(pts[0].n, 133);
});

test("S6 not-served panel: names each research metric and where it is documented, and carries no metric value", () => {
  const ns = notServed(model);
  assert.deepEqual(ns.map((x) => x.metric), ["Macro-F1", "Balanced accuracy", "Stage-level macro-F1", "Per-class results", "Per-scenario results", "Robustness"]);
  const text = JSON.stringify(ns).replace(/§\d+(\.\d+)?/g, "§");   // section numbers are not values
  assert.ok(!/\d\.\d/.test(text), "no decimal value");
  assert.ok(ns[0].docs[0][0] === model.model_card);
  assert.ok(!/confiden|certain|calibrated/i.test(text));
});
