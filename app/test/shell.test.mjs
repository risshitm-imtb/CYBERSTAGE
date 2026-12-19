// Phase 6 S2 shell and design-system foundations (reports/phase6_s1_redesign_plan.md §13): node --test "app/test/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

import * as config from "../js/config.js";
import { MOTION_KEY, SID_RE } from "../js/config.js";
import { menuKey, typeahead } from "../js/components/menu.js";
import * as prefs from "../js/prefs.js";
import { background, motion, readPref, writePref } from "../js/prefs.js";
import { AREAS, DEFAULT_ROUTE, NAV, PAGES, TITLES, areaOf, navKeyOf, pageOf, pagesOf, parseRoute } from "../js/routes.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const jsFiles = (dir) => readdirSync(dir).flatMap((f) => { const p = `${dir}/${f}`; return statSync(p).isDirectory() ? jsFiles(p) : p.endsWith(".js") ? [p] : []; });
const JS = jsFiles(new URL("../js", import.meta.url).pathname);
const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test("S2 routes: earlier hashes keep working; unknown routes and malformed session ids fall back to the default", () => {
  const sid = "Fx7Tq2Lm.session-ready_________";
  const home = { name: DEFAULT_ROUTE, arg: null };
  assert.equal(DEFAULT_ROUTE, "live");   // expo: Live Attack is the landing page
  assert.deepEqual(parseRoute("", SID_RE), home);
  assert.deepEqual(parseRoute("#/", SID_RE), home);
  assert.deepEqual(parseRoute("#/model", SID_RE), { name: "model", arg: null });
  assert.deepEqual(parseRoute("#/settings", SID_RE), { name: "settings", arg: null });
  assert.deepEqual(parseRoute("#/replay", SID_RE), { name: "replay", arg: null });
  assert.deepEqual(parseRoute(`#/replay/${sid}`, SID_RE), { name: "replay", arg: sid });
  assert.deepEqual(parseRoute("#/replay/not-a-session", SID_RE), { name: "overview", bad: true });   // unchanged by Phase 7
  assert.deepEqual(parseRoute("#/overview", SID_RE), { name: "overview", arg: null });
  assert.deepEqual(parseRoute("#/nope", SID_RE), home);
  assert.deepEqual(parseRoute("#/constructor", SID_RE), home);   // no prototype keys
  for (const r of ["overview", "investigations", "replay", "model", "settings", "predict", "simulation", "evaluation", "integrity", "evidence", "workspace", "dossiers", "present", "range", "live"]) assert.ok(TITLES[r], r);
});

test("Expo routes: five areas in story order; every earlier link redirects to the page that now holds it", () => {
  assert.deepEqual(AREAS.map((a) => a.title), ["Live Attack", "Attack Simulation", "Investigations", "AI Model", "System"]);
  assert.deepEqual(pagesOf("live").map((p) => p.title), ["Inject and predict", "Lab telemetry"]);
  assert.deepEqual(pagesOf("investigations").map((p) => p.title), ["Library", "Attack replay", "Evidence Explorer", "Workspace", "Dossiers"]);
  assert.deepEqual(pagesOf("system").map((p) => p.title), ["Overview", "Data integrity", "Settings"]);
  for (const p of PAGES) assert.ok(AREAS.some((a) => a.key === p.area), p.title);
  assert.deepEqual(pagesOf("intelligence").map((p) => p.title), ["Prediction", "How the model works", "Performance"]);
  // Phase 9 chapters, Phase 7 stages and Phase 8 stage keys
  for (const [old, now] of [["prediction", "predict"], ["intro", "predict"], ["replay", "predict"], ["scenarios", "investigations"], ["scenario", "investigations"], ["explain", "model"], ["results", "evaluation"], ["nope", "predict"], ["constructor", "predict"]]) {
    assert.deepEqual(parseRoute(`#/command/${old}`, SID_RE), { name: now, arg: null, redirect: `#/${now}` }, old);
    assert.deepEqual(parseRoute(`#/judge/${old}`, SID_RE), { name: now, arg: null, redirect: `#/${now}` }, `judge ${old}`);
  }
  assert.deepEqual(parseRoute("#/command", SID_RE), { name: "predict", arg: null, redirect: "#/predict" });
  assert.deepEqual(parseRoute("#/sessions", SID_RE), { name: "investigations", arg: null, redirect: "#/investigations" });
  // the simulation's views are tabs of one route; other ids pass through only when they look like ids
  assert.deepEqual(parseRoute("#/simulation/story", SID_RE), { name: "simulation", arg: "story" });
  assert.deepEqual(parseRoute("#/simulation/nope", SID_RE), { name: "simulation", arg: null });
  assert.deepEqual(parseRoute("#/evidence/sim:order-a", SID_RE), { name: "evidence", arg: "sim:order-a" });
  assert.deepEqual(parseRoute("#/dossiers/<x>", SID_RE), { name: "dossiers", arg: null });
  assert.equal(areaOf("replay"), "investigations"); assert.equal(areaOf("present"), null);
  assert.equal(pageOf("simulation", "story").title, "Attack story"); assert.equal(pageOf("simulation", null).title, "Environment");
  assert.ok(!Object.values(TITLES).some((t) => /judge|command center/i.test(t)));
});

test("Phase 10.2 shell: the rail is built from NAV (three groups, five destinations with descriptions since the expo); sheet and tabs from the same lists", () => {
  const html = read("../index.html"), shell = read("../js/shell.js");
  const rail = html.slice(html.indexOf('<nav id="rail"'), html.indexOf("</nav>", html.indexOf('<nav id="rail"')));
  assert.match(rail, /<div id="rail-groups" class="rail-groups"><\/div>/);                       // built by js/shell.js from NAV
  assert.match(rail, /id="rail-toggle"[^>]*aria-controls="rail-groups" aria-expanded="true" aria-label="Collapse navigation"/);
  assert.match(rail, /href="#\/present"/);
  for (const a of rail.match(/<a [^>]*class="rbtn[^>]*>/g)) assert.match(a, /aria-label="[^"]+"/, a);
  assert.match(html, /id="view-btn"[^>]*aria-pressed="false"/);
  assert.match(html, /id="more-btn"[^>]*aria-expanded="false" aria-controls="sheet"[^>]*>.*<span>Menu<\/span>/);   // a word, not only an icon
  assert.match(html, /<div id="sheet" class="sheet" hidden><\/div>/);
  assert.match(shell, /NAV\.map\(\(g\) => h\("section", \{ class: "rail-g"/); assert.match(shell, /pagesOf\(a\.key\)/); assert.match(shell, /#\/present/);
  assert.match(shell, /h\("span", \{ class: "rdesc", text: i\.blurb \}\)/);                        // the description is visible text of the link
  assert.match(html, /<nav id="subnav" class="subnav" aria-label="Pages in this area">/);
  assert.match(html, /<div class="scope">/);
  assert.ok(!/<a[^>]*class="[^"]*scope/.test(html), "the title line is text, not navigation");
  // the collapsed flyout hides with opacity only, so the link text stays its accessible name
  const css = read("../styles/app.css");
  const fly = css.match(/\[data-rail="collapsed"\] \.rtext \{[^}]+\}/)[0];
  assert.match(fly, /opacity: 0/); assert.ok(!/visibility|display: none/.test(fly));
  for (const f of JS) assert.ok(!/SIDEBAR_KEY|nsr\.sidebar|data-sidebar|dataset\.sidebar/.test(readFileSync(f, "utf8")), f);   // Phase 9's sidebar stays gone
});

test("Expo navigation: five destinations, one per area, groups and descriptions; every other page is a tab that marks its parent", () => {
  assert.deepEqual(NAV.map((g) => g.group), ["Operations", "Intelligence", "System"]);
  assert.deepEqual(NAV.map((g) => g.items.map((i) => i.title)), [
    ["Live Attack", "Attack Simulation", "Investigations"], ["AI Model"], ["System"]]);
  const items = NAV.flatMap((g) => g.items);
  assert.deepEqual(items.map((i) => i.blurb), ["Inject an attack and watch the model call the next move.", "A scripted, fictional attack, explained step by step.",
    "Recorded attacks, evidence and reports.", "How the model predicts, and how well.", "Health, data integrity and settings."]);
  for (const i of items) { const r = parseRoute(i.href, SID_RE); assert.equal(r.name, i.route, i.href); assert.equal(r.arg ?? null, i.arg ?? null); assert.equal(navKeyOf(r.name, r.arg), i.key); }
  // every page belongs to one rail entry; Presentation Mode to none
  for (const p of PAGES) assert.ok(items.some((i) => i.key === navKeyOf(p.route, p.arg ?? null)), p.href);
  assert.equal(navKeyOf("replay"), "investigations"); assert.equal(navKeyOf("workspace"), "investigations");
  assert.equal(navKeyOf("model"), "intelligence"); assert.equal(navKeyOf("evaluation"), "intelligence");
  assert.equal(navKeyOf("simulation", "exercises"), "simulation"); assert.equal(navKeyOf("simulation", "story"), "simulation"); assert.equal(navKeyOf("present"), null);
  assert.equal(navKeyOf("range"), "live"); assert.equal(navKeyOf("evidence"), "investigations"); assert.equal(navKeyOf("dossiers"), "investigations");
  assert.equal(navKeyOf("integrity"), "overview"); assert.equal(navKeyOf("settings"), "overview");
});

test("Phase 10.2 rail preference: remembered; theme-init applies the same rule as prefs.js before the first paint", () => {
  assert.equal(config.NAV_KEY, "nsr.nav.v1");
  assert.deepEqual(prefs.nav.allowed, ["auto", "expanded", "collapsed"]);
  const s = memory();
  assert.equal(prefs.nav.get(s), "auto");
  for (const v of prefs.nav.allowed) { writePref(config.NAV_KEY, v, s); assert.equal(prefs.nav.get(s), v); }
  s.m.set(config.NAV_KEY, "wide"); assert.equal(prefs.nav.get(s), "auto");
  const src = read("../js/theme-init.js");
  for (const stored of [null, "auto", "expanded", "collapsed", "junk"]) for (const narrow of [false, true]) {
    const attrs = {};
    vm.runInNewContext(src, { URLSearchParams, location: { search: "" }, matchMedia: (q) => ({ matches: /max-width: 1100px/.test(q) ? narrow : false }),
      localStorage: { getItem: (k) => (k === config.NAV_KEY ? stored : null) }, document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } } });
    const want = prefs.railCollapsed(prefs.nav.allowed.includes(stored) ? stored : "auto", narrow);
    assert.equal(attrs["data-rail"] === "collapsed", want, `${stored}/${narrow}`);
  }
  // first-time users on a wide screen get the expanded rail
  assert.equal(prefs.railCollapsed("auto", false), false);
});

test("Phase 10 views: Simple and Technical render the same records; the switch is a stored preference applied before paint", () => {
  assert.deepEqual(prefs.view.allowed, ["simple", "technical"]);
  assert.match(read("../js/theme-init.js"), /nsr\.view\.v1/);
  assert.equal(config.VIEW_KEY, "nsr.view.v1");
  const tech = read("../js/components/tech.js");
  assert.match(tech, /details", \{ class: "tech", open: isTechnical\(\) \}/);
  assert.match(read("../styles/app.css"), /\[data-view="technical"\] \.term \.tech-name \{ display: inline; \}/);
});

test("S2 prefs: values round-trip, anything else reads as the default, blocked storage never throws", () => {
  const s = memory();
  for (const [p, key] of [[motion, MOTION_KEY], [background, config.BACKGROUND_KEY]]) {
    assert.equal(p.get(s), p.allowed[0]);
    for (const v of p.allowed) { p.set(v, s); assert.equal(s.m.get(key), v); assert.equal(p.get(s), v); }
    s.m.set(key, "sideways"); assert.equal(p.get(s), p.allowed[0]);
  }
  const bad = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceededError"); } };
  assert.equal(readPref(MOTION_KEY, motion.allowed, bad), "system");
  assert.equal(writePref(MOTION_KEY, "reduce", bad), false);
  assert.equal(readPref(config.BACKGROUND_KEY, background.allowed, null), "globe");
});

test("S2 theme-init.js sets data-motion and data-background before the first paint exactly when prefs.js reads non-defaults", () => {
  const src = read("../js/theme-init.js");
  const run = (store, throws = false) => {
    const attrs = {};
    vm.runInNewContext(src, {
      URLSearchParams, location: { search: "" }, matchMedia: () => ({ matches: false }),
      localStorage: { getItem: (k) => { if (throws) throw new Error("SecurityError"); return store[k] ?? null; } },
      document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
    });
    return attrs;
  };
  for (const m of [null, "system", "reduce", "fast"]) for (const bg of [null, "globe", "static", "off", "wide"]) {
    const store = { [MOTION_KEY]: m, [config.BACKGROUND_KEY]: bg, "nsr.sidebar.v1": "collapsed" }, mem = memory();
    Object.entries(store).forEach(([k, v]) => v !== null && mem.setItem(k, v));
    const a = run(store);
    assert.equal(a["data-motion"], motion.get(mem) === "reduce" ? "reduce" : undefined, `motion ${m}`);
    assert.equal(a["data-background"], background.get(mem) === "globe" ? undefined : background.get(mem), `background ${bg}`);
    assert.equal(a["data-sidebar"], undefined, "a stored Phase 6 collapse value is ignored");
  }
  assert.deepEqual(Object.keys(run({}, true)), ["data-theme"]);   // storage blocked: defaults, no throw
});

test("S2 dropdown key model: arrows clamp, Home/End jump, Enter/Space choose, Escape closes, typeahead wraps", () => {
  assert.deepEqual(menuKey("ArrowDown", 0, 3), { active: 1 });
  assert.deepEqual(menuKey("ArrowDown", 2, 3), { active: 2 });
  assert.deepEqual(menuKey("ArrowUp", 0, 3), { active: 0 });
  assert.deepEqual(menuKey("Home", 2, 3), { active: 0 });
  assert.deepEqual(menuKey("End", 0, 3), { active: 2 });
  assert.deepEqual(menuKey("Enter", 1, 3), { action: "choose" });
  assert.deepEqual(menuKey(" ", 1, 3), { action: "choose" });
  assert.deepEqual(menuKey("Escape", 1, 3), { action: "close" });
  assert.deepEqual(menuKey("Tab", 1, 3), { action: "tab" });
  assert.equal(menuKey("x", 1, 3), null);
  const labels = ["System", "Light", "Dark"];
  assert.equal(typeahead(labels, 0, "d"), 2);
  assert.equal(typeahead(labels, 2, "S"), 0);
  assert.equal(typeahead(labels, 1, "q"), 1);
});

test("S2 icons: every icon the page or a module uses has a symbol in the index.html sprite", () => {
  const html = read("../index.html");
  const symbols = new Set([...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map((m) => m[1]));
  const used = new Set([...html.matchAll(/<use href="#i-([\w-]+)"/g)].map((m) => m[1]));
  for (const f of JS) for (const m of readFileSync(f, "utf8").matchAll(/\bicon(?:\(|: )"([\w-]+)"/g)) used.add(m[1]);
  assert.ok(used.size >= 10);
  for (const n of used) assert.ok(symbols.has(n), `icon ${n} has no <symbol id="i-${n}">`);
});

test("S2 DOM safety: no module writes markup from strings (innerHTML, outerHTML, insertAdjacentHTML, document.write)", () => {
  for (const f of JS) assert.ok(!/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(readFileSync(f, "utf8")), f);
});
