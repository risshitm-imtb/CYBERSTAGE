// Replay view models (design §11, §12, §15, §16, §22): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { binAt, binIndex, binInfo, laneCap, lanes, nBins, pickBinS, timeTicks } from "../js/model/activity.js";
import { predictionView, resultState } from "../js/model/prediction.js";
import { latestOnly } from "../js/model/queue.js";
import { reliabilityCard } from "../js/model/reliability.js";
import { runAt, stageRuns, tauGrid, tauRange } from "../js/model/timeline.js";
import { reference } from "../js/reference.js";
import { DECLARATION } from "../js/api.js";

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const index = fx("index.json");
const key = (prefix) => Object.keys(index).find((k) => k.startsWith(prefix));
const at = (k) => fx(index[k].file);
const READY = "/sessions/Fx7Tq2Lm.session-ready_________";
const FINAL = "/sessions/Fx7Tq2Lm.session-final_________";
const ready = at(`GET ${READY}`).data;
// the exact body the page sends (api.predict): τ and the analyst's declaration (Phase 11 R-1)
const body = (tau) => JSON.stringify({ tau, precondition: DECLARATION });
const okEnv = at(`POST ${READY}/predictions ${body(Math.floor(ready.t_last) + 1)}`);
const abstEnv = at(`POST ${READY}/predictions ${body(Math.floor(ready.t_first))}`);
const finalEnv = at(key(`POST ${FINAL}/predictions`));

// russellmitchell's full span, as in design §12
const RM = { t_first: 1642982400, t_last: 1642982400 + 344520 };

test("bin size: finest ladder value under the 2,000-bin cap and one bin per CSS pixel", () => {
  assert.equal(pickBinS(RM.t_first, RM.t_last, 1100), 600);          // 1440 px layout
  assert.equal(pickBinS(RM.t_first, RM.t_last, 1200), 300);          // only where the plot is >= ~1,150 px
  assert.equal(pickBinS(RM.t_first, RM.t_last, 5000), 300);          // 2,000-bin cap: 300 is the finest that fits
  assert.ok(nBins(RM.t_first, RM.t_last, 300) <= 2000 && nBins(RM.t_first, RM.t_last, 120) > 2000);
  assert.equal(pickBinS(RM.t_first, RM.t_last, 5000, { maxBins: 500 }), 900);   // a lowered server cap
  assert.equal(pickBinS(RM.t_first, RM.t_last, 5000, { minBinS: 450 }), 600);   // 400's details.min_bin_s
  assert.equal(pickBinS(ready.t_first, ready.t_last, 358), 60);      // the fixture's 2-minute span at every width
  assert.ok(key(`GET ${READY}/activity?bin_s=60`));
});

test("activity lanes: own max per detector; the bin containing τ may hold later alerts", () => {
  const act = at(`GET ${READY}/activity?bin_s=60`);
  const ls = lanes(act);
  assert.deepEqual(ls.map((l) => l.src), ["wazuh", "suricata", "aminer"]);
  for (const l of ls) assert.equal(l.max, Math.max(...act.bins.map((b) => b[l.src])));
  assert.equal(ls.reduce((a, l) => a + l.values.reduce((x, y) => x + y, 0), 0), ready.alerts);
  assert.equal(binAt(act, act.t0).mixed, false);                     // τ on a bin edge: nothing after τ in it
  assert.equal(binAt(act, act.t0 + 30).mixed, true);
  assert.equal(binAt(act, act.t0 - 1), null);
  const empty = lanes({ bins: [] });
  assert.ok(empty.every((l) => l.max === 0 && l.values.length === 0));
});

test("lane scale cap (D-R1): p95 of non-zero bins only under a burst; counts never change", () => {
  assert.deepEqual(laneCap([]), { cap: 0, clipped: 0 });
  assert.deepEqual(laneCap([0, 0, 0]), { cap: 0, clipped: 0 });
  assert.deepEqual(laneCap([0, 3, 5, 9, 0]), { cap: 9, clipped: 0 });            // no burst: the max is the top
  const flat = Array.from({ length: 100 }, (_, i) => i + 1);                       // max 100 = 1.05 x p95: no cap
  assert.deepEqual(laneCap(flat), { cap: 100, clipped: 0 });
  const burst = [...Array.from({ length: 95 }, () => 10), 11, 12, 13, 14, 5000, ...Array(50).fill(0)];
  assert.deepEqual(laneCap(burst), { cap: 11, clipped: 4 });                       // index floor(0.95 * 100) = 95 -> 11
  const values = [...burst], copy = [...values];
  const [ln] = lanes({ bins: values.map((v) => ({ wazuh: v, suricata: 0, aminer: 0 })) });
  assert.deepEqual(values, copy);                                                  // input untouched
  assert.deepEqual(ln.values, copy);                                               // exact counts kept
  assert.equal(ln.max, 5000);
  assert.equal(ln.clipped, ln.values.filter((v) => v > ln.cap).length);
  assert.deepEqual(laneCap([1, 1, 1, 7]), { cap: 7, clipped: 0 });                 // p95 of 4 values is the max itself
});

test("time axis: one round step, 4–8 labels, UTC, dated when the span crosses days", () => {
  const t = timeTicks(RM.t_first, RM.t_last, 8);
  assert.ok(t.length >= 4 && t.length <= 8);
  const steps = new Set(t.slice(1).map((x, i) => x.t - t[i].t));
  assert.equal(steps.size, 1);
  assert.match(t[0].label, /^\d{1,2} Jan \d{2}:\d{2}$/);
  assert.ok(timeTicks(RM.t_first, RM.t_last, 4).length <= 4);
  assert.match(timeTicks(ready.t_first, ready.t_last)[0].label, /^\d{2}:\d{2}$/);
});

test("cut-time grid: 200 whole seconds, ascending, unique, from t_first + 1 s to just after t_last", () => {
  const g = tauGrid(RM);
  assert.equal(g.length, 200);
  assert.equal(g[0], RM.t_first + 1);
  assert.equal(g.at(-1), RM.t_last + 1);
  assert.ok(g.every((t, i) => Number.isInteger(t) && (i === 0 || t > g[i - 1])));
  const r = tauRange(ready);
  assert.deepEqual(r, { min: Math.floor(ready.t_first), max: Math.floor(ready.t_last) + 1 });
});

test("the grid the page sends equals the recorded timeline request (same algorithm as the Python recorder)", () => {
  const body = JSON.parse(key(`POST ${READY}/timelines`).split(" ").slice(2).join(" "));
  assert.deepEqual(body.taus, tauGrid(ready));
  assert.equal(body.taus.length, Math.floor(ready.t_last) + 1 - (Math.floor(ready.t_first) + 1) + 1);  // short span: deduplicated
});

test("stage runs: equal stages merge, abstentions are gaps, runs end exactly at the next cut (no interpolation)", () => {
  const env = (stage) => ({ result: stage ? { status: "ok", prediction: { next_stage: stage } } : { status: "abstained" } });
  const taus = [10, 20, 30, 40, 50, 60];
  const runs = stageRuns(taus, [env(null), env("RECON"), env("RECON"), env("EXECUTION"), env(null), env("END")]);
  assert.deepEqual(runs.map((r) => [r.start, r.end, r.stage, r.code, r.cuts]), [
    [10, 20, null, null, 1], [20, 40, "RECON", "RECON", 2], [40, 50, "EXECUTION", "EXE", 1],
    [50, 60, null, null, 1], [60, 70, "END", "END", 1]]);
  assert.equal(runAt(runs, 39).stage, "RECON");
  assert.equal(runAt(runs, 40).stage, "EXECUTION");                // half-open
  assert.equal(runAt(runs, 5), null);                               // before the first cut: not computed
  // recorded job: every run edge is a cut time
  const job = at(key("GET /jobs/"));
  const tl = JSON.parse(key(`POST ${READY}/timelines`).split(" ").slice(2).join(" ")).taus;
  const rec = stageRuns(tl, job.result.predictions);
  assert.ok(rec.slice(0, -1).every((r) => tl.includes(r.start) && tl.includes(r.end)));
  assert.equal(rec.reduce((a, r) => a + r.cuts, 0), tl.length);
});

test("prediction view model: recorded ok envelope", () => {
  const vm = predictionView(okEnv);
  const r = okEnv.result;
  assert.equal(vm.ok, true);
  assert.equal(vm.nextAction, r.prediction.next_action);
  assert.equal(vm.nextStage, r.prediction.next_stage);
  assert.match(vm.finding, /^At \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC the held-out model expects \S+ next \(vote share 0\.\d{3}, (low|mid|high) band\)$/);
  assert.ok(vm.votes.next_action.length <= 8 && vm.votes.next_action[0].label === r.prediction.next_action);
  assert.ok(vm.consistency.startsWith("Predicted action implies stage "));
  assert.equal(vm.precondition, r.precondition);
  const codes = vm.warnings.map((w) => w.code);
  assert.ok(codes.indexOf("unknown_alert_types") < codes.indexOf("history_shorter_than_recency_horizon"));
});

test("prediction view model: in-sample first, abstention keeps the layout, missing values are dashes", () => {
  const f = predictionView(finalEnv);
  assert.equal(f.inSample, true);
  assert.equal(f.warnings[0].code, "backend.in_sample_model");
  assert.match(f.finding, /the final model \(in-sample\) expects/);
  const a = predictionView(abstEnv);
  assert.equal(a.abstained, true);
  assert.equal(a.nextAction, null);
  assert.equal(a.votes, null);
  assert.equal(a.reliability, null);
  assert.match(a.finding, /makes no prediction: no usable alerts before τ$/);
  assert.equal(a.evidence.find((e) => e.label === "History before τ").value, "—");
  assert.equal(a.evidence.find((e) => e.label === "Alerts before τ").value, "0");          // a real zero is 0
  assert.equal(a.evidence.find((e) => e.label === "Alerts at or after τ, ignored").value, String(ready.alerts));
  assert.equal(a.warnings[0].code, "no_evidence");
  const nob = predictionView({ ...okEnv, result: { ...okEnv.result, warnings: [{ code: "detector_not_observed:aminer", message: "m" }] } });
  assert.deepEqual(nob.notObserved, ["aminer"]);
});

const DESIGN_BAND = { available: true, band: "high", lower: 0.8, upper: 1.0, upper_inclusive: true, accuracy: 0.83871,
  ci95: [0.772727, 0.94], ci_note: null, correct: 52, n: 62, scenarios_with_data: 7, small_sample: false };

test("reliability: the design §15 sentence, with n, correct, accuracy and the interval", () => {
  const c = reliabilityCard({ available: true, kind: "procedure_heldout_other_scenarios", excluded_scenario: "russellmitchell",
                              next_action: DESIGN_BAND, next_stage: DESIGN_BAND });
  assert.equal(c.rows[0].head, "High band (vote share ≥ 0.8).");
  assert.equal(c.rows[0].text, "On the 7 scenarios other than russellmitchell, predictions in this band were correct 52 of 62 "
    + "times (0.839), 95 % scenario-bootstrap interval 0.773–0.940. Historical accuracy, not a probability.");
  assert.equal(c.rows[0].pill, null);
  const mid = reliabilityCard({ available: true, excluded_scenario: "x", next_action: { ...DESIGN_BAND, band: "mid", lower: 0.6, upper: 0.8, upper_inclusive: false },
                                next_stage: { ...DESIGN_BAND, band: "low", lower: 0.0, upper: 0.6, upper_inclusive: false } });
  assert.equal(mid.rows[0].head, "Mid band (vote share 0.6–0.8).");
  assert.equal(mid.rows[1].head, "Low band (vote share < 0.6).");
});

test("reliability: final model, small samples, missing intervals, empty bands, no artifact", () => {
  const all = [];
  const fin = reliabilityCard(finalEnv.result.confidence.heldout_reliability);
  assert.equal(fin.final, true);
  for (const r of fin.rows) { assert.ok(!/held-out/i.test(r.text)); assert.match(r.text, /^Procedure-level, all 8 scenarios/); all.push(r.text); }
  const small = reliabilityCard({ available: true, excluded_scenario: "x", next_action: { ...DESIGN_BAND, n: 21, scenarios_with_data: 4, small_sample: true },
                                  next_stage: { ...DESIGN_BAND, ci95: null, ci_note: "too few non-empty bootstrap replicates" } });
  assert.equal(small.rows[0].pill, "Small sample (n = 21, 4 scenarios)");
  assert.match(small.rows[0].text, /correct 52 of 21 times|correct \d+ of 21 times/);
  assert.match(small.rows[1].text, /interval not computed \(too few non-empty bootstrap replicates\)/);
  const empty = reliabilityCard({ available: true, excluded_scenario: "x", next_action: { available: false, reason: "no_heldout_checkpoints_in_band" }, next_stage: DESIGN_BAND });
  assert.equal(empty.rows[0].text, "No held-out checkpoints in this band");
  const emptyFinal = reliabilityCard({ available: true, kind: "procedure_all_scenarios", next_action: { available: false }, next_stage: DESIGN_BAND });
  assert.ok(!/held-out/i.test(emptyFinal.rows[0].text));
  assert.equal(reliabilityCard({ available: false, reason: "no_reliability_artifact" }).text, "No reliability artifact: predictions carry no band");
  all.push(...[small, empty, reliabilityCard(okEnv.result.confidence.heldout_reliability)].flatMap((c) => c.rows.map((r) => `${r.head} ${r.text} ${r.pill}`)));
  for (const t of all) assert.equal(t.replaceAll("not a probability", "").includes("probability"), false, t);
});

test("single-prediction queue: debounced, at most one in flight, newest τ wins, stale answers dropped", async () => {
  const timers = [];
  const fake = { setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: (id) => { if (id) timers[id - 1] = null; } };
  const flush = () => { const t = timers.splice(0).filter(Boolean); t.forEach((f) => f()); };
  let inflight = 0, maxInflight = 0;
  const resolvers = [], calls = [], got = [];
  const run = (tau) => new Promise((res) => { calls.push(tau); inflight++; maxInflight = Math.max(maxInflight, inflight);
                                              resolvers.push(() => { inflight--; res(`r${tau}`); }); });
  const q = latestOnly(run, (out) => got.push(out), fake);
  q.submit(1); q.submit(2); q.submit(3);                 // a drag: only the last survives the debounce
  flush();
  assert.deepEqual(calls, [3]);
  q.submit(4); flush(); q.submit(5); flush();            // while 3 is in flight: 5 replaces the queued 4
  assert.deepEqual(calls, [3]);
  resolvers.shift()();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(got, []);                             // 3's answer is stale (5 was asked for since)
  assert.deepEqual(calls, [3, 5]);
  resolvers.shift()();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(got, ["r5"]);
  assert.equal(maxInflight, 1);
  q.submit(6, true);                                     // the Predict button: no debounce
  assert.deepEqual(calls, [3, 5, 6]);
});

test("isolation: reference data cannot reach the prediction side (import graph and outcome)", () => {
  const root = new URL("../js/", import.meta.url);
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".js"));
  const imports = Object.fromEntries(files.map((f) => {
    const src = readFileSync(new URL(f, root), "utf8");
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
    const deps = [...src.matchAll(/^import[^"']*["']([^"']+)["']/gm)].map(([, p]) => new URL(p, new URL(dir, root)).href.slice(root.href.length));
    return [f, deps];
  }));
  assert.deepEqual(files.filter((f) => imports[f].includes("reference.js")), ["views/replay.js"]);
  const closure = (f, seen = new Set()) => { for (const d of imports[f] ?? []) if (!seen.has(d)) { seen.add(d); closure(d, seen); } return seen; };
  for (const f of ["model/prediction.js", "model/reliability.js", "components/voteshares.js", "components/reliability-card.js",
                   "components/evidence.js", "components/strip.js", "components/track.js", "lastprediction.js", "model/overview.js",
                   "signals.js", "globe.js"]) {
    assert.ok(imports[f], f);
    assert.ok(!closure(f).has("reference.js"), `${f} can reach reference.js`);
    assert.ok(!closure(f).has("api.js"), `${f} can reach the network`);
  }
  // outcome: the prediction view model is byte-identical with a full reference object in the store
  const before = JSON.stringify([okEnv, abstEnv, finalEnv].map(predictionView));
  reference.set("fox", { ok: true, data: at("GET /reference/fox") });
  assert.equal(JSON.stringify([okEnv, abstEnv, finalEnv].map(predictionView)), before);
  reference.clear();
});

test("durations drop zero parts", async () => {
  const { dur } = await import("../js/model/prediction.js");
  assert.deepEqual([121.5, 900, 7200, 1, 0, null].map(dur), ["2 min 2 s", "15 min", "2 h", "1 s", "0 s", "—"]);
});

test("inputs block: provenance from the envelope, never from the reference", () => {
  const vm = predictionView(okEnv);
  const get = (l) => vm.inputs.find((x) => x.label === l).value;
  assert.equal(get("Model"), okEnv.model_selection.key);
  assert.equal(get("Replay"), "read_once");
  assert.equal(get("Request id"), okEnv.request_id);
  assert.ok(get("Raw-data manifest").startsWith(okEnv.inputs.manifest_sha256.slice(0, 12)));
});

test("S5 timeline tooltip: a bin's span, served counts and its side of τ; nothing interpolated", () => {
  const act = at(`GET ${READY}/activity?bin_s=60`);
  const i = 1, b = act.bins[i], start = act.t0 + 60;
  assert.equal(binIndex(act, start + 59), 1);
  assert.equal(binIndex(act, start), 1);
  const at0 = binInfo(act, i, start);                    // τ on the bin's left edge: nothing in it is before τ
  assert.deepEqual([at0.start, at0.end, at0.rel], [start, start + 60, "after"]);
  assert.deepEqual(at0.counts, { wazuh: b.wazuh, suricata: b.suricata, aminer: b.aminer });
  assert.equal(at0.total, b.wazuh + b.suricata + b.aminer);
  assert.equal(binInfo(act, i, start + 60).rel, "before");  // τ on its right edge: all of it is before τ
  assert.equal(binInfo(act, i, start + 30).rel, "contains");
  assert.equal(binInfo(act, act.bins.length, start), null);
  assert.equal(binInfo(null, 0, start), null);
  assert.equal(binIndex({ bins: [] }, start), -1);
});

test("S5 result state: fresh only for the τ on the handle; failures never look fresh", () => {
  const vm = predictionView(okEnv);
  assert.equal(vm.tau, Math.floor(ready.t_last) + 1);
  assert.deepEqual([vm.actionShare, vm.stageShare, vm.alertsBefore, vm.ignoredFuture],
    [okEnv.result.confidence.next_action.top_vote_share, okEnv.result.confidence.next_stage.top_vote_share,
     okEnv.result.evidence.alerts_before_tau, okEnv.result.evidence.ignored_future_alerts]);
  assert.equal(resultState({ pred: null, err: null, busy: false, tau: vm.tau }), "empty");
  assert.equal(resultState({ pred: vm, err: null, busy: true, tau: vm.tau }), "loading");
  assert.equal(resultState({ pred: vm, err: null, busy: false, tau: vm.tau }), "fresh");
  assert.equal(resultState({ pred: vm, err: null, busy: false, tau: vm.tau - 60 }), "stale");
  assert.equal(resultState({ pred: vm, err: { code: "x" }, busy: false, tau: vm.tau }), "error");
  const ab = predictionView(abstEnv);
  assert.deepEqual([ab.actionShare, ab.stageShare], [null, null]);
});
