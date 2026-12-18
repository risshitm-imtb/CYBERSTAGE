// Phase 5.0 theme foundation (reports/phase5_implementation_plan.md §10.1, T1–T5): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

import { THEME_KEY } from "../js/config.js";
import { contrast, over, parse } from "../js/model/contrast.js";
import { CHOICES, readChoice, resolveTheme, writeChoice } from "../js/theme.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const css = read("../styles/theme.css");
const block = (head) => {
  const i = css.indexOf(head);
  assert.ok(i >= 0, `missing block ${head}`);
  return css.slice(i + head.length, css.indexOf("}", i));
};
const decls = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const PRIM = decls(block(":root {"));
const THEMES = { light: decls(block(':root, :root[data-theme="light"] {')), dark: decls(block(':root[data-theme="dark"] {')) };
const FALLBACK = block(":root:not([data-theme]) {");

// resolve var(--x) against the theme, then the primitives (as the cascade does on <html>)
function value(theme, name) {
  const raw = THEMES[theme][name] ?? PRIM[name];
  assert.ok(raw !== undefined, `${name} undefined in ${theme}`);
  return raw.replace(/var\((--[\w-]+)\)/g, (_, n) => value(theme, n));
}
const col = (theme, name) => parse(value(theme, name));

// ---------- T1, T2: resolution and guarded storage ----------
test("T1 resolveTheme: stored choice x system preference; missing or invalid values follow the system", () => {
  for (const sys of [false, true]) {
    assert.equal(resolveTheme("light", sys), "light");
    assert.equal(resolveTheme("dark", sys), "dark");
    assert.equal(resolveTheme("system", sys), sys ? "dark" : "light");
    for (const bad of [null, undefined, "", "blue", "DARK"]) assert.equal(resolveTheme(bad, sys), sys ? "dark" : "light");
  }
});

test("T1 theme-init.js (the blocking start-up script) agrees with resolveTheme, and honours &theme= only in fixture mode", () => {
  const src = read("../js/theme-init.js");
  const run = ({ stored, sys, search = "", throws = false }) => {
    let theme = null;
    vm.runInNewContext(src, {
      URLSearchParams, location: { search },
      localStorage: { getItem: (k) => { if (throws) throw new Error("SecurityError"); return k === THEME_KEY ? stored : null; } },
      matchMedia: () => ({ matches: sys }),
      // Phase 10.2: the rail state (data-rail) is the only other attribute set when only the theme is stored
      document: { documentElement: { setAttribute: (k, v) => { if (k === "data-rail") return; assert.equal(k, "data-theme"); theme = v; } } },
    });
    return theme;
  };
  for (const sys of [false, true]) {
    for (const stored of [...CHOICES, null, "blue"]) assert.equal(run({ stored, sys }), resolveTheme(stored, sys), `${stored}/${sys}`);
    assert.equal(run({ stored: "dark", sys, throws: true }), resolveTheme("system", sys));
    assert.equal(run({ stored: "dark", sys, search: "?fixtures=1&theme=light" }), "light");
    assert.equal(run({ stored: "light", sys, search: "?fixtures=1&theme=dark" }), "dark");
    assert.equal(run({ stored: "light", sys, search: "?theme=dark" }), "light");          // not in fixture mode: ignored
    assert.equal(run({ stored: "light", sys, search: "?fixtures=1&theme=red" }), "light");
  }
});

test("T2 storage: valid values round-trip; invalid, missing or throwing storage reads as system and never throws", () => {
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  for (const c of CHOICES) { assert.equal(writeChoice(c, ok), true); assert.equal(readChoice(ok), c); }
  assert.equal(mem.has(THEME_KEY), true);
  mem.set(THEME_KEY, "neon"); assert.equal(readChoice(ok), "system");
  mem.clear(); assert.equal(readChoice(ok), "system");
  const bad = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceededError"); } };
  assert.equal(readChoice(bad), "system");
  assert.equal(writeChoice("dark", bad), false);
  assert.equal(readChoice(null), "system");
  assert.equal(writeChoice("dark", null), true);         // no storage at all: nothing to write, nothing thrown
});

// ---------- T3: contrast on the worst-case composite ----------
// What sits behind text: the ground with any combination of the three ambient fields at full strength (DOM order),
// the chrome glass and the phone sheet over each of those, and the solid surfaces.
function backdrops(t) {
  const ground = col(t, "--ground"), fields = ["--amb-1", "--amb-2", "--amb-3"].map((n) => col(t, n));
  const bare = [];
  for (let m = 0; m < 8; m++) bare.push(fields.reduce((acc, f, i) => (m & (1 << i) ? over(f, acc) : acc), ground));
  return {
    bare,
    glass: bare.flatMap((b) => [over(col(t, "--glass-tint"), b), over(col(t, "--glass-panel-tint"), b)]),
    solid: ["--surface", "--raised"].map((n) => col(t, n)),
  };
}
const worst = (fg, bgs) => Math.min(...bgs.map((b) => contrast(fg, b)));

for (const t of ["light", "dark"]) {
  test(`T3 ${t}: text, marks and pills hold WCAG contrast on the worst composite behind them`, () => {
    const B = backdrops(t), all = [...B.bare, ...B.glass, ...B.solid], fails = [];
    const need = (label, fg, bgs, min) => { const c = worst(fg, bgs); if (c < min) fails.push(`${label} ${c.toFixed(2)} < ${min}`); };
    for (const n of ["--text", "--muted", "--faint"]) need(n, col(t, n), all, 4.5);
    need("--hue as text on glass and solid", col(t, "--hue"), [...B.glass, ...B.solid], 4.5);
    need("--hue / --accent as a mark or focus ring", col(t, "--accent"), all, 3);
    for (const n of ["--positive", "--negative"]) need(`${n} status dot on the bar`, col(t, n), B.glass, 3);
    for (const n of ["--chart-1", "--chart-2", "--hue"]) need(`${n} mark on a panel`, col(t, n), [col(t, "--surface")], 3);
    need("--on-ink label on a run bar", col(t, "--on-ink"), [col(t, "--chart-1"), col(t, "--hue")], 4.5);
    for (const p of ["positive", "negative", "warning", "neutral"])
      need(`pill ${p}`, col(t, `--pill-${p}-ink`), [col(t, `--pill-${p}-bg`)], 4.5);
    need("theme control: unselected text on its track", col(t, "--muted"), [col(t, "--active")], 4.5);
    need("theme control: selected text on its pill", col(t, "--text"), [col(t, "--surface")], 4.5);
    need("primary button", col(t, "--primary-ink"), [col(t, "--primary")], 4.5);
    // Phase 5.1 components (5.1 plan §3, §8.2): the panel tier is the panel tint over the worst ambient composite
    const panel = B.bare.map((b) => over(col(t, "--glass-panel-tint"), b));
    for (const n of ["--text", "--muted"]) need(`${n} on the panel tier`, col(t, n), panel, 4.5);
    need("--hue as text on the panel tier", col(t, "--hue"), panel, 4.5);
    for (const n of ["--chart-1", "--chart-2", "--hue", "--accent"]) need(`${n} mark or focus ring on the panel tier`, col(t, n), panel, 3);
    for (const p of ["positive", "negative", "warning", "neutral"])
      need(`pill ${p} background on the panel tier keeps its ink`, col(t, `--pill-${p}-ink`), [col(t, `--pill-${p}-bg`)], 4.5);
    for (const n of ["--accent", "--accent-hover"]) need(`primary button text on ${n}`, col(t, "--accent-ink"), [col(t, n)], 4.5);
    need("switch track on (accent) against the panel", col(t, "--accent"), panel, 3);
    need("switch track off (--control-strong) against the panel", col(t, "--control-strong"), panel, 3);
    for (const n of ["--accent", "--control-strong"]) need(`switch knob on its ${n} track`, col(t, "--surface"), [col(t, n)], 3);
    need("danger label (--negative ink) on a dialog button", col(t, "--negative"), [col(t, "--surface")], 4.5);
    need("--cyan (Phase 6 technical emphasis) as text on solid surfaces", col(t, "--cyan"), B.solid, 4.5);
    need("loading skeleton visible on the panel tier and on solid surfaces", col(t, "--skeleton"), [...panel, col(t, "--surface")], 1.25);
    assert.deepEqual(fails, []);
  });
}

// ---------- T4: both themes define the same tokens; the no-JS copy equals the dark block ----------
test("T4 every semantic token is defined in both themes, and the no-JS prefers-color-scheme copy equals the dark block", () => {
  assert.deepEqual(Object.keys(THEMES.light).sort(), Object.keys(THEMES.dark).sort());
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  assert.equal(norm(FALLBACK), norm(block(':root[data-theme="dark"] {')));
  assert.equal(THEMES.light["color-scheme"], "light");
  assert.equal(THEMES.dark["color-scheme"], "dark");
  for (const n of ["--ground", "--surface", "--text", "--muted", "--hue", "--accent", "--chart-1", "--grid", "--glass-tint", "--amb-1"])
    assert.ok(n in THEMES.dark, n);
});

// ---------- T5: animation stays on the compositor ----------
test("T5 keyframes animate transform and opacity only, and live in theme.css only", () => {
  const frames = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)];
  assert.ok(frames.length >= 2);                       // Phase 6 G8: the three ambient drift loops are gone; enter + spin remain
  for (const [, body] of frames)
    for (const [, prop] of body.matchAll(/([\w-]+)\s*:/g)) assert.ok(["transform", "opacity"].includes(prop), prop);
  assert.ok(!/@keyframes/.test(read("../styles/app.css")));
});

test("D1/G6: each gradient, backdrop-filter, shadow and looping animation in theme.css carries an approval note", () => {
  const lines = css.split("\n").filter((l) => !l.startsWith("@supports") && /gradient\(|backdrop-filter\s*:|box-shadow\s*:\s*(?!none)|infinite/.test(l));
  assert.ok(lines.length >= 9);
  for (const l of lines) assert.match(l, /taste-skill-ignore: Phase (5 approved \(D1\)|6 approved \(G6\)|7 approved \(J1\)|8 approved \(K1\)|9 approved \(L1\)|10 approved \(P10\)|10\.1 approved \(P101\)|11 approved \(M1\))/, l);   // J1, K1, L1, P10, P101: the Phase 7, 8, 9, 10 and 10.1 briefs' approvals (glass, motion)
  for (const f of ["../styles/app.css", "../index.html"])
    assert.ok(!/gradient\(|backdrop-filter|box-shadow|infinite/.test(read(f)), f);
});
