// Phase 7 Judge Mode: content traceability, session-id store, and the view's safety rules. node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import * as J from "../js/model/judge.js";
import { judgeSid, setJudgeSid } from "../js/judgestate.js";
import { parseUtc, span } from "../js/views/judge.js";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const model = JSON.parse(read("./fixtures/model.json"));
const scenarios = JSON.parse(read("./fixtures/scenarios.json")).scenarios.map((s) => s.scenario);

test("Phase 7 research figures: every source names a file that exists, and the headline matches the model card", () => {
  const srcs = [...Object.values(J.SRC), ...J.COMPARISON_50.map((r) => r.src)];
  for (const s of srcs) for (const part of s.split(";")) {
    const file = part.trim().split(" ")[0];
    assert.ok(existsSync(ROOT + file), `${file} (from "${s}")`);
  }
  const card = readFileSync(ROOT + "models/rf_recency_v1/MODEL_CARD.md", "utf8");
  for (const r of J.MACRO_F1_ACTION) assert.ok(card.includes(r.value.toFixed(3)), `model card lacks ${r.value}`);
  const final = J.COMPARISON_50.find((r) => r.selected);
  assert.deepEqual([final.value, final.lo, final.hi], [J.MACRO_F1_ACTION[1].value, J.MACRO_F1_ACTION[1].lo, J.MACRO_F1_ACTION[1].hi]);
  assert.equal(J.COMPARISON_50.filter((r) => r.selected).length, 1);
  for (const r of [...J.MACRO_F1_ACTION, ...J.MACRO_F1_STAGE]) assert.ok(r.lo <= r.value && r.value <= r.hi);
});

test("Phase 7 scenario facts cover every served scenario, action and stage", () => {
  assert.deepEqual(Object.keys(J.SEQUENCES).sort(), [...scenarios].sort());
  for (const seq of Object.values(J.SEQUENCES)) for (const a of seq) assert.ok(J.STAGE_OF[a] && J.ACTION_PLAIN[a], a);
  for (const a of model.classes.next_action) assert.ok(J.ACTION_PLAIN[a], `no plain sentence for ${a}`);
  for (const s of model.classes.next_stage) assert.ok(J.STAGE_NAME[s], `no name for stage ${s}`);
  assert.deepEqual(J.PER_CLASS_50.map((r) => r.cls).sort(), [...model.classes.next_action].sort());
  assert.equal(J.sequenceFor("nope"), null);
  assert.ok(!J.SEQUENCES.wheeler.includes("cracking"));
});

test("Phase 7 vote share is described as agreement, never as a probability of the attack", () => {
  const t = J.voteSentence(0.654);
  assert.match(t, /65 %/);
  assert.match(t, /500 decision trees/);
  assert.match(t, /not the chance/);
  assert.equal(J.voteSentence(null), null);
});

test("Phase 10: the chapters became pages; the Prediction page mounts one chapter body, with no chapter navigation", () => {
  const src = read("../js/views/judge.js");
  assert.match(src, /export function mount\(root\) \{ return mountChapter\(root, "prediction"\); \}/);
  assert.match(src, /\(\{ prediction, scenarios, explain \}\)\[key\]\(body, st\)/);
  assert.ok(!/ch-nav|ch-foot|#\/command/.test(src), "no chapter navigation or Command Center links remain");
});

test("Phase 9 Command Center: answer first, the documented order is reference only, vote share is never a probability", () => {
  const src = read("../js/views/judge.js");
  const pred = src.slice(src.indexOf("function prediction("), src.indexOf("function chooser("));
  // the answer is placed before the Attack Track, and the track before the documented order and the inputs
  const order = ["el.answer,", "el.trackEl, el.actMsg", "el.ladder, el.inputs"].map((t) => pred.indexOf(t));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], String(order));
  // next action and next new stage are separate elements; the stage carries its own class (violet)
  assert.match(pred, /class: "pr-a-main"/); assert.match(pred, /class: "pr-a-stage"/);
  assert.match(src, /Reference only/);
  assert.match(src, /never sent to the model/);
  assert.match(src, /not a calibrated probability and not certainty/);
  assert.ok(!/confidence/i.test(src.replace(/\/\/.*$/gm, "")), "vote share is never called confidence");
  // the background hears only real events: τ moved (observed share) and a prediction received
  assert.deepEqual([...new Set(src.match(/signals\.(?!js")\w+/g))].sort(), ["signals.observed", "signals.observedShare", "signals.predicted"]);
  assert.match(src, /if \(st\.pred\.ok\) signals\.predicted\(\)/);
  // Phase 10: the area tabs are in the page flow: never fixed or sticky over the track
  const css = read("../styles/app.css");
  const rules = [...css.matchAll(/\.subnav[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(" ");
  assert.ok(rules.length && !/position:\s*(fixed|sticky)/.test(rules));
});

test("Phase 7 Judge session id: only a well-formed id is kept; a broken store never throws", () => {
  const m = new Map(), s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const sid = "Fx7Tq2Lm.session-ready_________";
  setJudgeSid(sid, s);
  assert.equal(judgeSid(s), sid);
  setJudgeSid("not-a-sid", s);
  assert.equal(judgeSid(s), null);
  m.set("nsr.judge.sid.v1", "<script>");
  assert.equal(judgeSid(s), null);
  const bad = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
  assert.equal(judgeSid(bad), null);
  assert.doesNotThrow(() => setJudgeSid(sid, bad));
});

test("Phase 7/9 Command Center view: no deletion, no reference overlay, no timeline, one prediction call behind Predict", () => {
  const src = read("../js/views/judge.js");
  assert.ok(!/deleteSession|getReference|startTimeline/.test(src));
  assert.equal(src.match(/api\.predict\(/g)?.length, 1);
  assert.equal(src.match(/api\.createSession\(/g)?.length, 1);
  assert.match(src, /createSession\(\{ scenario: name, model: "held_out", on_error: "raise" \}\)/);
  // predict() runs only from a user action: the Predict button, Enter on the τ handle, or the error frame's Try again
  assert.deepEqual(src.match(/\w+: predict\b/g).sort(), ["click: predict", "onEnter: predict", "run: predict"]);
  assert.ok(!/(?<!function |[.\w])predict\(\)/.test(src), "predict() is never called directly");
  assert.match(src, /observedOnly: true/);
});

test("Phase 7 final: the session span names the end date when it crosses midnight", () => {
  assert.equal(span(1642724400, 1642724520.5), "2022-01-21 00:20 to 00:22 UTC");
  assert.equal(span(1643846401, 1644364215), "2022-02-03 00:00 to 2022-02-08 23:50 UTC");   // live wilson
});

test("Phase 8 τ time field: UTC text parses exactly, anything malformed is refused, and it never predicts", () => {
  assert.equal(parseUtc("2022-02-07 11:34"), Date.UTC(2022, 1, 7, 11, 34) / 1000);
  assert.equal(parseUtc("2022-02-07T11:34:05Z"), Date.UTC(2022, 1, 7, 11, 34, 5) / 1000);
  assert.equal(parseUtc(" 2022-02-07 11:34 UTC "), Date.UTC(2022, 1, 7, 11, 34) / 1000);
  for (const bad of ["", "11:34", "2022-02-30 10:00", "2022-13-01 10:00", "2022-02-07 24:00", "2022-02-07 11:60", "yesterday", null])
    assert.equal(parseUtc(bad), null, String(bad));
  const src = readFileSync(new URL("../js/views/judge.js", import.meta.url), "utf8");
  const goTo = src.slice(src.indexOf("function goTo()"), src.indexOf("async function activity()"));
  assert.ok(goTo.includes("setTau(t)") && !/predict|api\./.test(goTo));
});
