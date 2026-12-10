// Model screen view model (design §10, §15, §23.4): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bandRange, methodCaption, modelScreen, reliabilityTable, tableLabel } from "../js/model/modelscreen.js";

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
