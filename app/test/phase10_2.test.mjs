// Phase 10.2: content that must stay true to the data — exercise descriptions against their templates, event titles
// from observable fields only, and the plain-language pages' boundaries (recorded vs simulated, vote share, re-verify).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ACTION_STORY, eventTitle } from "../js/sim/narrative.js";
import { createPlayer } from "../js/sim/player.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const SIM = JSON.parse(read("../sim/attack_simulation.v1.json"));
const tpl = (k) => SIM.templates.find((t) => t.key === k);
const view = read("../js/views/simulation.js");

test("exercise texts match their templates: the scan order, cracking present or omitted, and the rule counts", () => {
  const A = tpl("order-a"), B = tpl("order-b"), C = tpl("order-c");
  const before = (t, x, y) => t.order.indexOf(x) < t.order.indexOf(y);
  assert.ok(before(A, "wpscan", "dirb"), "A: WordPress scan first");
  assert.ok(before(B, "dirb", "wpscan") && before(C, "dirb", "wpscan"), "B and C: hidden page search first");
  assert.ok(A.order.includes("cracking") && B.order.includes("cracking") && !C.order.includes("cracking"), "only C omits cracking");
  // apart from the swapped scans, A and B are the same order
  assert.deepEqual(A.order.filter((k) => k !== "wpscan" && k !== "dirb"), B.order.filter((k) => k !== "wpscan" && k !== "dirb"));
  assert.deepEqual(C.order, B.order.filter((k) => k !== "cracking"));
  assert.ok(C.duration_s < A.duration_s && C.duration_s < B.duration_s, "C is the shortest run");
  // "the same seven rules still match" in all three
  for (const t of [A, B, C]) assert.equal(new Set(createPlayer(t).all.map((a) => a.rule)).size, 7, t.key);
  // the omitted-step text quotes the script's own privilege-escalation note truthfully
  assert.match(C.script.find((s) => s.step === "privilege_escalation").note, /cracked password/);
  assert.match(view, /"order-c": \{ letter: "C",[\s\S]*?still says the user switch uses a cracked password/);
  assert.match(view, /"order-a": \{ letter: "A",[\s\S]*?WordPress vulnerability scan comes before the hidden page search/);
  assert.match(view, /"order-b": \{ letter: "B",[\s\S]*?hidden page search comes before the WordPress vulnerability scan/);
});

test("event titles come from the event's type and observable fields; 'the attacker' only when the attacker's address is on it", () => {
  const att = new Set(SIM.lab.hosts.filter((x) => x.zone !== "lab").map((x) => x.ip));
  for (const t of SIM.templates) for (const e of t.events) {
    const title = eventTitle(e, att), onAtt = att.has(e.src) || att.has(e.dst);
    assert.ok(title && title.length < 60, e.id);
    if (/attacker/i.test(title)) assert.ok(onAtt, `${e.id}: ${title}`);
  }
  const ws = SIM.templates[0].events.find((e) => /wpscan/i.test(e.fields?.ua ?? ""));
  assert.equal(eventTitle(ws, att), "WordPress scanner request");
  for (const k of Object.keys(ACTION_STORY)) assert.ok(ACTION_STORY[k].goal, `${k} has a plain goal`);
});

test("the guide answers the brief's seven questions, for the moment and for a selected event", () => {
  for (const q of ["What is happening?", "What is the attacker trying to achieve?", "Which system is involved?", "What did the monitoring system observe?", "Was it detected?", "Why does it matter?", "What happens next in the script?"])
    assert.ok(view.includes(`"${q}"`), q);
  assert.match(view, /"Attack Journey"/); assert.ok(!/"Attack progression"/.test(view));
  assert.match(view, /Planned in the script/);
});

test("plain-language pages keep their boundaries: recorded vs simulated, vote share, no fresh verification claimed", () => {
  const inv = read("../js/views/investigations.js"), model = read("../js/views/model.js"), integ = read("../js/views/integrity.js"), ov = read("../js/views/overview.js");
  assert.match(inv, /These are previously recorded cyberattack scenarios\. CyberStage loads their security logs so you can investigate what happened and test what the AI predicts next\./);
  assert.equal((inv.match(/^\s+\["[^"]+", "[^"]+"\],?$/gm) ?? []).length, 10, "ten workflow steps");
  assert.match(inv, /counts of alerts per detector \(Wazuh, Suricata, AMiner\) in each time bin, not every individual original alert/);
  assert.match(model, /The model is trained on seven attack scenarios and tested on the eighth\. This process is repeated until every scenario has been held out once\./);
  assert.match(model, /n_estimators 500/);
  for (const m of model.match(/vote share[^"]*/gi) ?? []) assert.ok(!/is (a|the) (calibrated )?probability/i.test(m), m);
  assert.match(integ, /CyberStage maintains a trusted record of its expected dataset files\. Before a scenario is loaded, the server checks that the files match the recorded fingerprints and sizes\./);
  assert.match(integ, /Opening this page does not check any file again/);
  assert.match(ov, /This page does not report attacks or detections/);
  for (const k of ["Server health", "Dataset readiness", "Model readiness", "Investigation sessions", "Available actions", "Overall status"]) assert.ok(ov.includes(k), k);
});
