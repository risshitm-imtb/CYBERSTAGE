// Phase 8/9: the background globe's geometry, its data-reactive state and its contract with the shell (js/globe.js, js/signals.js, index.html).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { applySignal, fibonacciSphere, lattice, layout, litAt, recedeFor, rotate, terminatorX } from "../js/globe.js";
import * as signals from "../js/signals.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const len = (p) => Math.hypot(...p);

test("the lattice is n unit vectors spread over the whole sphere", () => {
  const pts = fibonacciSphere(1100);
  assert.equal(pts.length, 1100);
  for (const p of pts) assert.ok(Math.abs(len(p) - 1) < 1e-9);
  const north = pts.filter((p) => p[1] > 0).length;
  assert.ok(Math.abs(north - 550) <= 1);          // half in each hemisphere
});

test("rotation keeps length, and a quarter turn moves the front point to the side", () => {
  for (const p of fibonacciSphere(50)) assert.ok(Math.abs(len(rotate(p, 1.3, 0.4)) - 1) < 1e-9);
  const q = rotate([0, 0, 1], Math.PI / 2, 0);
  assert.ok(Math.abs(q[0] - 1) < 1e-9 && Math.abs(q[2]) < 1e-9);
});

test("Phase 9: the lit share follows the observed share; no attack on screen means an even, neutral light", () => {
  assert.equal(terminatorX(0), -1); assert.equal(terminatorX(1), 1); assert.equal(terminatorX(0.5), 0);
  assert.equal(litAt(0.9, 0, false), 0); assert.ok(litAt(-0.5, 0, false) < 0.5);   // nothing observed: dark
  assert.equal(litAt(0.9, 1, false), 1);           // everything observed: the whole disc is lit
  assert.equal(litAt(-0.5, 0.5, false), 1); assert.equal(litAt(0.5, 0.5, false), 0);
  assert.equal(litAt(0.3, 0.2, true), 0.5); assert.equal(litAt(0.3, null, false), 0.5);
  assert.equal(signals.observedShare(150, 100, 200), 0.5);
  assert.equal(signals.observedShare(50, 100, 200), 0); assert.equal(signals.observedShare(250, 100, 200), 1);
  assert.equal(signals.observedShare(150, 200, 200), null); assert.equal(signals.observedShare(NaN, 0, 1), null);
});

test("Phase 9: only real events change the globe; pulses and flares are skipped when motion is still", () => {
  const S = () => ({ animate: true, share: null, simulating: false, pulses: [], flares: [], count: {} });
  const s = S();
  applySignal(s, { kind: "observed", share: 0.25 }, 1); assert.equal(s.share, 0.25);
  applySignal(s, { kind: "predicted" }, 2); assert.deepEqual(s.pulses, [2]);
  applySignal(s, { kind: "matched", severity: "critical" }, 3); assert.deepEqual(s.flares, [{ t: 3, sev: "critical" }]);
  applySignal(s, { kind: "simulating", on: true }, 4); assert.equal(s.simulating, true);
  applySignal(s, { kind: "reset" }, 5);
  assert.equal(s.share, null); assert.equal(s.simulating, false); assert.equal(s.pulses.length + s.flares.length, 0);
  assert.deepEqual(s.count, { observed: 1, predicted: 1, matched: 1, simulating: 1, reset: 1 });
  const still = { ...S(), animate: false };
  applySignal(still, { kind: "predicted" }, 1); applySignal(still, { kind: "matched", severity: "suspicious" }, 1);
  assert.equal(still.pulses.length + still.flares.length, 0);
});

test("Phase 9: signals travel as window events with a fixed shape", () => {
  const got = [], win = new EventTarget();
  win.addEventListener(signals.SIGNAL, (e) => got.push(e.detail));
  signals.observed(1.7, win); signals.observed(null, win); signals.predicted(win); signals.matched("weird", win); signals.simulating(1, win); signals.reset(win);
  assert.deepEqual(got, [{ kind: "observed", share: 1 }, { kind: "observed", share: null }, { kind: "predicted" }, { kind: "matched", severity: "suspicious" },
    { kind: "simulating", on: true }, { kind: "reset" }]);
});

test("Phase 10 layout: a whole globe right of the reading column on wide screens, a horizon on phones; receding moves it aside", () => {
  for (const [w, hh] of [[1440, 900], [1024, 768], [768, 1024]]) {
    const L = layout(w, hh), F = layout(w, hh, 1);
    assert.ok(L.cx >= w * 0.75 && L.r > 0 && L.cy > 0 && L.cy < hh, `${w}: centre right of the content`);
    assert.ok(F.cx > L.cx && F.r < L.r, `${w}: receding moves it aside and shrinks it`);
  }
  const P = layout(390, 844);
  assert.ok(P.cy >= 844 * 0.95 && P.cx === 195, "phones: a horizon at the lower edge, under the content");
  assert.ok(layout(390, 844, 1).cy > P.cy);
  // the area decides how far it steps aside; a playing simulation pushes it further
  assert.ok(recedeFor("dossiers", false) > recedeFor("intelligence", false));
  assert.ok(recedeFor("intelligence", true) >= 0.55);
});

test("Phase 10 lattice: a decorative surface texture joining near neighbours only", () => {
  const P = fibonacciSphere(200), E = lattice(P, 3);
  assert.ok(E.length >= 300 && E.length <= 600);
  const d = ([a, b]) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]);
  assert.ok(Math.max(...E.map(d)) < 0.5, "no long chords: nothing reads as a route or a connection between places");
});

test("one canvas in the shell, decorative and hidden from assistive tech; started once, never by a view", () => {
  const html = read("../index.html"), main = read("../js/main.js");
  assert.equal((html.match(/<canvas/g) ?? []).length, 1);
  assert.match(html, /<canvas id="globe" class="globe" aria-hidden="true"><\/canvas>/);
  assert.equal((main.match(/startGlobe\(/g) ?? []).length, 1);
  for (const v of ["judge", "overview", "sessions", "replay", "model", "settings", "simulation", "evaluation", "integrity", "investigations", "evidence", "workspace", "dossiers", "present"])
    assert.ok(!/globe/i.test(read(`../js/views/${v}.js`).replace(/\/\/.*$/gm, "").replace(/"[^"]*globe[^"]*"/gi, "")), v);
  const src = read("../js/globe.js");
  for (const need of ["visibilitychange", "prefers-reduced-motion", "cancelAnimationFrame", "devicePixelRatio", "perf"]) assert.ok(src.includes(need), need);
  assert.ok(!/fetch\(|XMLHttpRequest|api\./.test(src));    // never asks the API: it only hears signals.js
  assert.ok(!/arcPoint|nodes|orbit|particle/i.test(src.replace(/\/\/.*$/gm, "")), "no decorative arcs, nodes, orbit or particles");
  assert.ok(!/globe|signals/i.test(read("../js/signals.js").replace(/\/\/.*$/gm, "").replace(/"cs:signal"/, "")), "signals.js names no listener");
});
