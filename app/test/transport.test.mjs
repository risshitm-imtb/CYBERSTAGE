// Phase 10.2: the playback transport (js/sim/transport.js), the one source of playback state for the Attack Simulation
// and Presentation Mode. Fixture-free: it runs on the real simulation file. These tests drive whole sequences and check
// the effect on state (time, event position, rule matches, current step), not on buttons.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as X from "../js/sim/transport.js";
import { BASE_RATE, createPlayer, lastStarted, seek, stepAt } from "../js/sim/player.js";

const SIM = JSON.parse(readFileSync(new URL("../sim/attack_simulation.v1.json", import.meta.url), "utf8"));
const tpl = (k) => SIM.templates.find((t) => t.key === k);
const A = tpl("order-a");
// the state a fresh player would show at time t: what every position must equal (no drift, no extra matches)
const truth = (t, T = A) => { const P = createPlayer(T); seek(P, t); return { i: P.i, n: P.mon.alerts.length }; };
const same = (T, tp = A) => { const w = truth(T.P.t, tp); assert.equal(T.P.i, w.i, `events at ${T.P.t}`); assert.equal(T.P.mon.alerts.length, w.n, `matches at ${T.P.t}`); };

test("Start → Pause → time frozen → Resume → Next event → Previous step → Reset → Start again", () => {
  const T = X.createTransport(A);
  assert.equal(T.playing, false); assert.equal(T.P.t, 0);
  X.play(T); assert.equal(T.playing, true);
  X.tick(T, 1000); X.tick(T, 1000);
  assert.equal(T.P.t, 2 * BASE_RATE); same(T);
  X.pause(T); const t = T.P.t, i = T.P.i;
  for (let k = 0; k < 20; k++) assert.deepEqual(X.tick(T, 500), []);           // paused: ticks move nothing
  assert.equal(T.P.t, t); assert.equal(T.P.i, i);
  X.play(T); assert.equal(T.P.t, t);                                            // Resume continues from the same place
  X.tick(T, 100); assert.ok(Math.abs(T.P.t - (t + BASE_RATE * 0.1)) < 1e-9);
  const before = T.P.i, ne = A.events[T.P.i].t;
  assert.ok(X.nextEvent(T).ok); assert.equal(T.P.t, ne); assert.ok(T.P.i > before); same(T);
  X.pause(T); X.seekTo(T, 1700);                                                 // inside the web shell step (1585–1705)
  assert.ok(X.prevStep(T).ok); assert.equal(T.P.t, 1585); same(T);              // Previous = start of the current step …
  assert.ok(X.prevStep(T).ok); assert.equal(T.P.t, A.script.find((s) => s.step === "dirb").t0);   // … then the one before
  X.reset(T); assert.equal(T.P.t, 0); assert.equal(T.P.i, 0); assert.equal(T.P.mon.alerts.length, 0); assert.equal(T.playing, false);
  X.play(T); X.tick(T, 1000); assert.equal(T.P.t, BASE_RATE); same(T);
});

test("Next step / Previous step move exactly one scripted step; Step back / forward move the defined 10 s", () => {
  const T = X.createTransport(A);
  const starts = A.script.map((s) => s.t0);
  for (const s0 of starts) { assert.ok(X.nextStep(T).ok); assert.equal(T.P.t, s0); same(T); }
  const r = X.nextStep(T); assert.equal(r.ok, false); assert.match(r.msg, /No scripted step starts after/);   // a message, not silence
  for (let k = starts.length - 2; k >= 0; k--) { assert.ok(X.prevStep(T).ok); assert.equal(T.P.t, starts[k]); }
  X.prevStep(T); assert.equal(T.P.t, 0);
  assert.equal(X.prevStep(T).ok, false);
  X.seekTo(T, 500); X.stepBy(T, X.STEP_S); assert.equal(T.P.t, 510); X.stepBy(T, -X.STEP_S); X.stepBy(T, -X.STEP_S); assert.equal(T.P.t, 490); same(T);
  X.seekTo(T, 0); assert.equal(X.stepBy(T, -X.STEP_S).ok, false);
  X.seekTo(T, A.duration_s); assert.equal(X.stepBy(T, X.STEP_S).ok, false);
});

test("Next stage lands on a step of a different stage; Next detection lands on a real rule match; none left gives a message", () => {
  const T = X.createTransport(A);
  let cur = null, guard = 0;
  while (X.nextStage(T).ok && guard++ < 20) {
    const s = lastStarted(A, T.P.t); assert.equal(s.t0, T.P.t); assert.notEqual(s.stage, cur); cur = s.stage;
  }
  assert.match(T.msg, /No new attack stage starts after/);
  X.reset(T);
  const all = createPlayer(A).all, times = [...new Set(all.map((a) => a.t))];
  for (const t of times) { assert.ok(X.nextMatch(T).ok); assert.equal(T.P.t, t); assert.ok(T.P.mon.alerts.some((a) => a.t === t)); same(T); }
  const r = X.nextMatch(T); assert.equal(r.ok, false); assert.match(r.msg, /No rule match remains after/);
  X.seekTo(T, A.duration_s); assert.equal(X.nextEvent(T).ok, false); assert.match(T.msg, /No simulated event remains/);
});

test("end of the run: playing stops by itself with a message; Play again starts from 0; a long stall skips at most 1 s of real time", () => {
  const T = X.createTransport(A, { speed: 2 });
  X.seekTo(T, A.duration_s - 100); X.play(T);
  X.tick(T, 60_000);                                                               // a throttled tab: capped at 1 s
  assert.equal(T.P.t, A.duration_s - 100 + BASE_RATE * 2); assert.equal(T.playing, true);
  for (let k = 0; k < 10 && T.playing; k++) X.tick(T, 1000);
  assert.equal(T.playing, false); assert.equal(T.P.t, A.duration_s); assert.match(T.msg, /End of the run/);
  assert.deepEqual(X.tick(T, 1000), []);
  X.play(T); assert.equal(T.P.t, 0); assert.equal(T.playing, true);
});

test("Replay step restarts the current scripted step and plays; Restart replays the exercise", () => {
  const T = X.createTransport(A);
  assert.equal(X.replayStep(T).ok, false);                                         // nothing has started yet
  X.seekTo(T, 1000); assert.ok(X.replayStep(T).ok);
  assert.equal(T.P.t, A.script.find((s) => s.step === "wpscan").t0); assert.equal(T.playing, true); same(T);
  X.seekTo(T, 2000); X.restart(T); assert.equal(T.P.t, 0); assert.equal(T.playing, true);
});

test("rapid repeated actions: the state always equals a fresh seek to the same time (no drift, no double counting)", () => {
  for (const k of ["order-a", "order-b", "order-c"]) {
    const t = tpl(k), T = X.createTransport(t);
    const acts = [X.play, (x) => X.tick(x, 100), X.pause, X.nextEvent, X.nextMatch, X.prevStep, (x) => X.stepBy(x, 10), (x) => X.stepBy(x, -10), X.nextStage, X.toggle, X.toggle, X.replayStep, X.nextStep, (x) => X.tick(x, 700)];
    let seed = 7;
    for (let n = 0; n < 600; n++) { seed = (seed * 1103515245 + 12345) % 2 ** 31; acts[seed % acts.length](T); same(T, t); }
    X.reset(T); assert.equal(T.P.t, 0); assert.equal(T.P.i, 0); assert.equal(T.playing, false);
  }
});

test("speed: only 0.5, 1, 2 and 4 are accepted, and each advances time at that multiple", () => {
  for (const s of [0.5, 1, 2, 4]) { const T = X.createTransport(A); assert.ok(X.setSpeed(T, s).ok); X.play(T); X.tick(T, 1000); assert.equal(T.P.t, BASE_RATE * s); }
  const T = X.createTransport(A); assert.equal(X.setSpeed(T, 3).ok, false); assert.equal(T.speed, 1);
  assert.equal(X.createTransport(A, { speed: 8 }).speed, 1);
});

test("Presentation slides: an intro, one per scripted step, a summary; each step's replay window starts at the step", () => {
  for (const t of SIM.templates) {
    assert.equal(X.slideCount(t), t.script.length + 2);
    assert.equal(X.clampSlide(t, -3), 0); assert.equal(X.clampSlide(t, 99), t.script.length + 1);
    assert.equal(X.stepOfSlide(t, 0), null); assert.equal(X.stepOfSlide(t, t.script.length + 1), null);
    t.script.forEach((s, i) => {
      const w = X.slideWindow(t, i + 1);
      assert.equal(X.stepOfSlide(t, i + 1), s);
      assert.equal(w.t0, s.t0); assert.ok(w.t1 > s.t0 && w.t1 <= t.duration_s);
      assert.ok(stepAt(t, w.t0) === s);
      assert.ok(X.slideRate(w) >= BASE_RATE && (w.t1 - w.t0) / X.slideRate(w) <= 14 + 1e-9);
    });
  }
});
