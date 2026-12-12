// Phase 5.1 shared components (reports/phase5_1_implementation_plan.md §8.2, C1–C3): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const comp = read("../styles/components.css");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");      // rules, not their comments
const body = strip(comp);

test("C1 components.css holds no gradient, blur, shadow, keyframes, !important or literal colour", () => {
  for (const [name, re] of [["gradient", /gradient\(/], ["backdrop-filter", /backdrop-filter/], ["box-shadow", /box-shadow/],
    ["@keyframes", /@keyframes/], ["!important", /!important/], ["hex colour", /#[0-9a-f]{3,8}\b/i],
    ["rgb()/hsl() literal", /\b(rgba?|hsla?)\(/i]])
    assert.ok(!re.test(body), `${name} in components.css`);
});

test("C3 every token components.css uses is defined in theme.css or the vendor base", () => {
  const defined = new Set([...read("../styles/theme.css").matchAll(/(--[\w-]+)\s*:/g), ...read("../vendor/app.css").matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...body.matchAll(/var\((--[\w-]+)\s*\)/g)].map((m) => m[1]));   // var(--x, fallback) is set at run time (e.g. --tip-dx)
  assert.ok(used.size >= 3);
  for (const n of used) assert.ok(defined.has(n), `${n} is not defined`);
});

test("C2 each rule moved into components.css is defined there once, and nowhere else in the project's stylesheets", () => {
  const app = strip(read("../styles/app.css"));
  const starts = (css, sel) => css.split("\n").filter((l) => l.trimStart().startsWith(`${sel} {`)).length;
  for (const sel of [".notice", ".frame-error", ".frame-error .code", ".frame-error .btn", ".btn.small", ".switch::after", ".skeleton", ".panel"]) {
    assert.equal(starts(body, sel), 1, `${sel} in components.css`);
    assert.equal(starts(app, sel), 0, `${sel} still in app.css`);
  }
});
