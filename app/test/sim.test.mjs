// Phase 8: the attack simulation's data and its transparent monitor (app/js/sim/monitor.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { RULE, RULES, createMonitor, monitorAll } from "../js/sim/monitor.js";
import { atEnd, createPlayer, lastStarted, nextEventTime, nextMatchTime, nextStageTime, seek, stats } from "../js/sim/player.js";
import { ACTION_STORY, RULE_PLAIN, narrate, storyline } from "../js/sim/narrative.js";
import { STAGE_OF } from "../js/model/judge.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const SIM = JSON.parse(read("../sim/attack_simulation.v1.json"));
const SLACK_S = 60;
const during = (t, w) => w.find((s) => t >= s.t0 && t <= s.t1 + SLACK_S);

test("the simulation file is labelled synthetic, uses documentation addresses only, and carries no ground truth on events", () => {
  assert.equal(SIM.schema, "cyberstage.sim.v1");
  assert.equal(SIM.synthetic, true);
  assert.match(SIM.notice, /^SIMULATED DATA/);
  for (const t of SIM.templates)
    for (const e of t.events) {
      assert.equal(e.origin, "simulation");
      for (const ip of [e.src, e.dst]) if (ip) assert.match(ip, /^(198\.51\.100|203\.0\.113)\.\d+$/);
      for (const k of ["step", "stage", "label", "truth"]) assert.ok(!(k in e) && !(k in e.fields), k);
    }
});

test("every rule is readable: a condition, an analyst next step, a severity, and a documented action with a documented stage", () => {
  assert.equal(RULES.length, 7);
  for (const r of RULES) {
    assert.ok(r.condition.length > 20 && r.investigate.length > 20, r.id);
    assert.ok(["suspicious", "critical"].includes(r.severity));
    assert.ok(STAGE_OF[r.indicates], r.indicates);
  }
});

for (const tpl of SIM.templates) {
  test(`${tpl.key}: each observable attack step is flagged by its own rule, first inside that step`, () => {
    const m = monitorAll(tpl.events);
    for (const s of tpl.script) {
      const hits = m.alerts.filter((a) => RULE[a.rule].indicates === s.step);
      if (s.step === "cracking") { assert.equal(hits.length, 0); continue; }     // offline: no lab trace, nothing to flag
      assert.ok(hits.length >= 1, `${s.step}: no alert`);
      // the first alert falls inside the step; a later one may repeat it (the web shell is requested again to open the reverse shell)
      assert.ok(hits[0].t >= s.t0 && hits[0].t <= s.t1 + SLACK_S, `${s.step} first alert at ${hits[0].t} outside [${s.t0}, ${s.t1}]`);
    }
  });

  test(`${tpl.key}: no alert outside the attack, and the benign day alone (with an admin's legitimate sudo) raises nothing`, () => {
    const m = monitorAll(tpl.events);
    for (const a of m.alerts) assert.ok(during(a.t, tpl.script), `${a.rule} at ${a.t} is outside every attack step`);
    // the attack's own events: to or from the attacker, or by the accounts it used (www-data, alice, root via its sudo)
    const attackEvent = (e) => [e.src, e.dst].includes("203.0.113.66") || ["www-data", "alice"].includes(e.fields.user) || (e.fields.user === "root" && e.fields.parent === "sudo");
    const benign = tpl.events.filter((e) => !attackEvent(e));
    assert.ok(benign.some((e) => e.kind === "auth.sudo" && e.fields.user === "admin"));
    assert.equal(monitorAll(benign).alerts.length, 0);
  });
}

test("each alert explains itself with the observed numbers, names its evidence, and stays quiet for 10 min per rule and key", () => {
  const m = monitorAll(SIM.templates[0].events);
  const ids = new Set(SIM.templates[0].events.map((e) => e.id));
  for (const a of m.alerts) {
    assert.ok(a.why.length > 20 && a.evidence.length >= 1 && a.evidence.every((id) => ids.has(id)));
    assert.equal(m.alerts.filter((b) => b.rule === a.rule && b.key === a.key && Math.abs(b.t - a.t) < 600).length, 1);
  }
  // streaming equals batch
  const s = createMonitor(), streamed = SIM.templates[0].events.flatMap((e) => s.push(e));
  assert.deepEqual(streamed.map((a) => a.rule), m.alerts.map((a) => a.rule));
});

test("the monitor never reads the simulation script: removing it from the input changes nothing", () => {
  const tpl = SIM.templates[1];
  const bare = tpl.events.map((e) => structuredClone(e));
  assert.deepEqual(monitorAll(bare).alerts, monitorAll(tpl.events).alerts);
  assert.ok(!/\.(script|step|t0|t1)\b/.test(read("../js/sim/monitor.js")));
});

test("the simulation screen talks to no API, reads only its static file, and keeps the kinds of information apart", () => {
  const src = read("../js/views/simulation.js"), state = read("../js/sim/state.js");
  assert.ok(!/from "\.\.\/api\.js"|api\.|fetch\(/.test(src));
  assert.deepEqual([...state.matchAll(/fetchFn\(([^)]*)\)/g)].map((m) => m[1]), ["SIM_FILE"]);
  assert.match(state, /synthetic === true/);
  for (const label of ["Simulated event", "Rule match · suspicious", "Rule match · critical", "Scripted step (done / now)", "Scripted step, planned",
    "Planned in the script · not a prediction", "Not on this timeline: recorded AIT-ADS telemetry, documented reference steps and ML predictions"])
    assert.ok(src.includes(label), label);
});

test("regression: playback state is never stuck (Phase 10.2: one guarded clock; the end stops it; the play button names its state)", () => {
  const src = read("../js/views/simulation.js");
  assert.match(src, /function startClock\(\) \{ if \(st\.timer\) return;/);                       // never two intervals
  assert.equal(src.match(/setInterval\(/g).length, 1);
  assert.match(src, /if \(st\.T\.playing\) return draw\(\);\s*stopClock\(\); say\(st\.T\.msg\); draw\(true\);/);   // the end stops the clock and says so
  assert.match(src, /end \? \["play", "Play again from the start", "Play again"\]\s*: P\.t > 0 \? \["play", "Resume", "Resume"\] : \["play", "Start the simulation", "Start"\]/);
  assert.match(src, /unmount\(\) \{ st\.alive = false; stopClock\(\); \}/);
  // the controls are built once and updated in place (Phase 10 rebuilt them every tick, so presses were lost)
  assert.ok(!/replace\(el\.ctl/.test(src));
});

test("Phase 9 lab map: every node is a lab host, every arc a played event, every pin on the host its evidence touches", async () => {
  const { layoutLab, hostOf, recentArcs, arcPath, VIEW } = await import("../js/sim/topology.js");
  const nodes = layoutLab(SIM.lab.hosts);
  assert.deepEqual(nodes.map((n) => n.ip).sort(), SIM.lab.hosts.map((x) => x.ip).sort());     // nothing invented
  for (const n of nodes) assert.ok(n.x > 0 && n.x < VIEW.w && n.y > 0 && n.y < VIEW.h, n.name);
  assert.ok(nodes.filter((n) => n.kind === "external").every((n) => n.x < 220));                // outside the lab boundary
  const labIps = new Set(SIM.lab.hosts.filter((x) => x.zone === "lab").map((x) => x.ip));
  for (const tpl of SIM.templates) {
    const m = monitorAll(tpl.events), byId = new Map(tpl.events.map((e) => [e.id, e]));
    for (const a of m.alerts) {
      const ip = hostOf(a, byId, labIps);
      assert.ok(ip && labIps.has(ip), `${a.rule} has a lab host`);
      assert.ok(a.evidence.some((id) => [byId.get(id).src, byId.get(id).dst].includes(ip)), `${a.rule}: the pinned host is in its evidence`);
    }
    const arcs = recentArcs(tpl.events, 200, tpl.events[199].t, 90);
    assert.ok(arcs.every((e) => tpl.events.indexOf(e) < 200 && tpl.events[199].t - e.t <= 90 && e.src !== e.dst));
  }
  assert.equal(hostOf({ evidence: ["x"] }, new Map(), labIps), null);
  assert.match(arcPath({ x: 0, y: 10 }, { x: 100, y: 10 }), /^M0\.0 10\.0 Q50\.0 -8\.0 100\.0 10\.0$/);
});

test("Phase 10: the simulation never reaches the API or the research model; it only tells the background about rule matches", () => {
  const src = read("../js/views/simulation.js");
  for (const f of ["views/simulation.js", "sim/topology.js", "sim/monitor.js", "sim/player.js", "sim/narrative.js", "sim/scene.js", "sim/state.js", "sim/transport.js"])
    assert.ok(!/api\.js|api\.|predict\(|createSession|fetchJson/.test(read(`../js/${f}`).replace(/\/\/.*$/gm, "")), f);
  assert.deepEqual([...new Set(src.replace(/\/\/.*$/gm, "").match(/signals\.(?!js")\w+/g))].sort(), ["signals.matched", "signals.simulating"]);
  // one flare per new match, live play only: the only call is in the clock's tick (X.tick returns the matches raised by
  // live play); every jump goes through act(), which flares nothing
  assert.equal(src.match(/signals\.matched\(/g).length, 1);
  assert.match(src, /raised = X\.tick\(st\.T, now - st\.last\);[^\n]*\n[^\n]*\n\s*for \(const a of raised\) signals\.matched\(a\.severity\)/);
});

test("Phase 10: the player raises exactly the monitor's matches, in any step size, and a backward seek replays from the start", () => {
  for (const tpl of SIM.templates) {
    const all = monitorAll(tpl.events).alerts, P = createPlayer(tpl), seen = [];
    for (let t = 0; !atEnd(P); t += 7.3) seen.push(...seek(P, t));
    seen.push(...seek(P, tpl.duration_s));
    assert.deepEqual(seen.map((a) => [a.rule, a.t, a.evidence.join()]), all.map((a) => [a.rule, a.t, a.evidence.join()]));
    assert.deepEqual(seek(P, 1000), []);                                                       // backward: nothing is "raised" again
    assert.deepEqual(P.mon.alerts.map((a) => a.id), all.filter((a) => a.t <= 1000).map((a) => a.id));
    assert.equal(P.i, tpl.events.filter((e) => e.t <= 1000).length);
    assert.equal(nextEventTime(P), tpl.events[P.i].t);
    assert.ok(nextEventTime(P) > P.t);
    assert.equal(nextMatchTime(P), all.find((a) => a.t > 1000)?.t ?? null);
    const ns = nextStageTime(P);
    if (ns !== null) assert.notEqual(tpl.script.find((s) => s.t0 === ns).stage, (lastStarted(tpl, P.t) ?? {}).stage);
    seek(P, -50); assert.equal(P.t, 0); seek(P, 1e9); assert.equal(P.t, tpl.duration_s);
    const s = stats(P, () => "x");
    assert.equal(s.events, tpl.events.length); assert.equal(s.matches, all.length); assert.equal(s.progress, 1);
  }
});

test("Phase 10: the narrative never shows a planned step as done, never calls the script a prediction, and cites real matches only", () => {
  const tpl = SIM.templates[0], att = new Set(SIM.lab.hosts.filter((x) => x.zone !== "lab").map((x) => x.ip));
  for (const t of [0, 100, 400, 1650, 2000, tpl.duration_s]) {
    const P = createPlayer(tpl); seek(P, t);
    const played = tpl.events.slice(0, P.i), n = narrate(tpl, t, played, P.mon.alerts, att);
    for (const l of storyline(tpl, t)) assert.equal(l.state, l.t0 > t ? "planned" : l.t1 < t ? "done" : "current", `${t} ${l.key}`);
    if (n.next) { assert.equal(n.next.planned, true); assert.ok(n.next.at > t); }
    for (const d of n.detections) assert.ok(P.mon.alerts.some((a) => a.id === d.id && a.t <= t), d.id);
    assert.ok(n.observed.count <= played.length && n.observed.fromAttacker <= n.observed.count);
    assert.ok(!/predict|probab|incident|prevent/i.test(JSON.stringify(n)), `${t}: ${n.headline}`);
  }
  const text = JSON.stringify({ ACTION_STORY, RULE_PLAIN });
  assert.ok(!/probab|calibrat|prevent/i.test(text));
  const view = read("../js/views/simulation.js");
  assert.match(view, /Planned in the script · not a prediction/);
  assert.ok(!/confidence|probability/i.test(view.replace(/\/\/.*$/gm, "")));
});
