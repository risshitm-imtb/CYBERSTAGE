// Phase 12: the Live Cyber-Range page (js/views/range.js). Labels, severity text, the read-only API calls, and the
// separation from the model, checked on the source and on the recorded fixtures (tests/test_frontend_fixtures.py).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const fixture = (f) => JSON.parse(read(`./fixtures/${f}`));

globalThis.location ??= { search: "", origin: "http://127.0.0.1:5173", hash: "" };
const { severityOf, LABEL } = await import("../js/views/range.js");

test("severity is the sensor's own number on its named scale, never a made-up level", () => {
  assert.deepEqual(severityOf({ severity: 1, severity_scale: "suricata_priority" }), { text: "Priority 1", tone: "neg" });
  assert.deepEqual(severityOf({ severity: 2, severity_scale: "suricata_priority" }), { text: "Priority 2", tone: "warn" });
  assert.deepEqual(severityOf({ severity: 3, severity_scale: "suricata_priority" }), { text: "Priority 3", tone: "" });
  assert.deepEqual(severityOf({ severity: 12, severity_scale: "wazuh_level" }), { text: "Level 12", tone: "neg" });
  assert.deepEqual(severityOf({ severity: 5, severity_scale: "wazuh_level" }), { text: "Level 5", tone: "" });
  assert.deepEqual(severityOf({ severity: null, severity_scale: null }), { text: "none given", tone: "" });
});

test("the page is read-only and never reaches the model: no prediction, timeline or POST call", () => {
  const src = read("../js/views/range.js");
  assert.equal(LABEL, "LIVE CYBER-RANGE TELEMETRY");
  assert.match(src, /api\.getRangeStatus\(\)/); assert.match(src, /api\.getRangeEvents\(after\)/);
  for (const bad of [/api\.predict/, /startTimeline/, /DECLARATION/, /declareBox/, /createSession/, /"POST"/]) assert.doesNotMatch(src, bad);
  assert.match(src, /never analysed by the ML model/);
  assert.match(src, /Computed · not a sensor detection/);
  const apiSrc = read("../js/api.js");
  assert.match(apiSrc, /getRangeStatus = \(\) => request\("GET", "\/range\/status"\)/);
  assert.match(apiSrc, /getRangeEvents = \(after, limit = 200\) => request\("GET", `\/range\/events\?after=\$\{after\}&limit=\$\{limit\}`\)/);
});

test("the recorded feed carries the live label, the no-ML note and a summary marked as CyberStage's own", () => {
  const index = fixture("index.json"), states = fixture("states.json");
  const ev = fixture(index["GET /range/events?after=0&limit=200"].file), st = fixture(index["GET /range/status"].file);
  for (const r of [ev, st]) { assert.equal(r.label, "LIVE CYBER-RANGE TELEMETRY"); assert.equal(r.origin, "range"); assert.equal(r.ml.used, false); }
  assert.equal(ev.summary.kind, "cyberstage_summary"); assert.match(ev.summary.note, /not a sensor detection and not an ML prediction/);
  assert.ok(ev.events.length > 0 && ev.events.every((e) => e.event.description.startsWith("FIXTURE ·")));   // never passes for lab data
  assert.ok(ev.events.every((e) => !(e.event.sensor === "zeek" && e.event.kind === "detection")));
  assert.equal(st.connection.state, "live");
  assert.equal(states.range_disabled.route, "#/range");
  for (const k of Object.keys(states.range_disabled.entries)) assert.equal(states.range_disabled.entries[k].status, 503);
});
