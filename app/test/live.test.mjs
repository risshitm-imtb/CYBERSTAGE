// Live Attack (expo): step grouping, random choice without repeats, and the page's honesty contract.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pick, stepsOf, titleOf } from "../js/views/live.js";

const cp = (action, start, f, next) => ({ current_action: action, current_stage: "RECON", checkpoint: f, tau: start + f * 100, step_start: start, next_action: next, next_stage: "INITIAL_ACCESS" });

test("stepsOf groups the reference checkpoints into injectable steps, each sorted 25 → 50 → 75 %", () => {
  const ref = { checkpoints: [cp("dirb", 200, 0.75, "webshell"), cp("wpscan", 100, 0.25, "dirb"), cp("dirb", 200, 0.25, "webshell"), cp("dirb", 200, 0.5, "webshell")] };
  const s = stepsOf("fox", ref);
  assert.deepEqual(s.map((x) => [x.key, x.action, x.cps.map((c) => c.checkpoint)]), [["fox:200", "dirb", [0.25, 0.5, 0.75]], ["fox:100", "wpscan", [0.25]]]);
});

test("pick avoids recently injected steps while others remain, and never returns a step outside the pool", () => {
  const steps = [{ key: "a" }, { key: "b" }, { key: "c" }];
  for (let i = 0; i < 50; i++) assert.equal(pick(steps, ["a", "b"]).key, "c");
  assert.ok(["a", "b", "c"].includes(pick(steps, ["a", "b", "c"], () => 0.99).key));   // all recent: any step
  assert.equal(pick([], []), null);
  assert.equal(titleOf("dirb"), "Hidden-page brute force"); assert.equal(titleOf("unknown_x"), "unknown_x");
});

test("Live Attack is honest on screen: real recorded intrusions, the held-out model, live calls, scored against the record", () => {
  const src = readFileSync(new URL("../js/views/live.js", import.meta.url), "utf8");
  assert.match(src, /api\.predictInjected\(/);                       // every call goes to the API's model, nothing computed here
  assert.match(src, /model: "held_out"/);                           // the fold model that never saw the scenario
  assert.match(src, /never trained on this intrusion/);
  assert.match(src, /recorded in the AIT-ADS dataset/);
  assert.ok(!/Math\.random\(\)\s*[<>]|fake|simulate.*prediction/i.test(src.replace(/rnd = Math\.random/, "")));   // no invented outcomes
  const api = readFileSync(new URL("../js/api.js", import.meta.url), "utf8");
  assert.match(api, /declared_by: "orchestrator"/);
});

test("every view hands the router an object with unmount() (a bare cleanup function broke every navigation away from Live Attack)", () => {
  for (const f of ["live", "range", "simulation", "overview", "investigations", "judge"]) {
    const src = readFileSync(new URL(`../js/views/${f}.js`, import.meta.url), "utf8");
    assert.ok(!/^\s*(if \([^)]*\) \{[^}]*)?return \(\) => \{ alive = false/m.test(src), f);
  }
  assert.match(readFileSync(new URL("../js/views/live.js", import.meta.url), "utf8"), /return \{ unmount\(\) \{ alive = false; \} \};/);
});
