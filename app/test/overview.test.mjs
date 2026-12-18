// Phase 6 S3 Overview: view models, the last-prediction store, and what the Overview may ask the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { clientError } from "../js/api.js";
import { forgetPrediction, lastPrediction, rememberPrediction } from "../js/lastprediction.js";
import { bytes, integrity, kpis, sessionRows, sessionVerified, stateBreakdown, telemetry } from "../js/model/overview.js";

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const index = fx("index.json");
const at = (key) => fx(index[key].file);
const status = fx("status.json"), scen = at("GET /scenarios"), model = at("GET /model"), list = at("GET /sessions");

test("S3 bytes: decimal units, one decimal under 10", () => {
  assert.deepEqual([0, 114, 17420, 8693273, 632912134, 1.2e12, null].map(bytes), ["0 B", "114 B", "17 kB", "8.7 MB", "633 MB", "1.2 TB", "—"]);
});

test("S3 telemetry: per-scenario raw lines from the manifest records, totals and per-column maxima", () => {
  const t = telemetry(scen);
  assert.equal(t.rows.length, scen.scenarios.length);
  const sum = (k) => scen.scenarios.reduce((s, { scenario, files }) => s + files[`${scenario}_${k}.json`].lines, 0);
  assert.equal(t.wazuhLines, sum("wazuh"));
  assert.equal(t.aminerLines, sum("aminer"));
  assert.equal(t.files, scen.scenarios.length * 3);
  assert.equal(t.maxWazuh, Math.max(...t.rows.map((r) => r.wazuhLines)));
  assert.equal(t.manifestSha, scen.raw_data_manifest_sha256);
  // a missing file is counted and named, never hidden
  const gone = structuredClone(scen);
  gone.scenarios[0].files[`${gone.scenarios[0].scenario}_aminer.json`].present = false;
  const g = telemetry(gone);
  assert.equal(g.present, g.files - 1);
  assert.equal(g.complete, t.complete - 1);
  assert.deepEqual(g.rows[0].missing, [`${gone.scenarios[0].scenario}_aminer.json`]);
});

test("S3 KPIs: pending until answered, a dash and the error title on failure, raw lines labelled as lines", () => {
  const pending = kpis({});
  assert.ok(pending.every((k) => k.pending));
  const err = clientError("unreachable");
  const failed = kpis({ statusErr: err, scenErr: err, modelErr: err });
  assert.ok(failed.every((k) => k.value === "—" && k.sub === "Server unreachable"));
  const k = Object.fromEntries(kpis({ status, scen, model }).map((x) => [x.key, x]));
  assert.equal(k.sessions.value, "4");
  assert.equal(k.sessions.sub, "2 ready · 1 queued · 1 failed");
  assert.match(k.wazuh.label, /raw log lines/);
  assert.match(k.wazuh.sub, /not alerts/);
  assert.equal(k.model.value, model.model_id);
  assert.equal(k.manifest.value, String(status.raw_data_manifest.files));
  for (const x of Object.values(k)) assert.ok(!/%|trend|↑|↓/.test(`${x.value} ${x.sub}`), x.key);   // no trends or percentages
  assert.equal(stateBreakdown({}), "None held");
});

test("S3 integrity: green only with a supporting answer; no answer is unknown; failures are red with the reason", () => {
  const none = integrity({});
  assert.ok(none.every((r) => r.state === "unknown"), JSON.stringify(none));
  const ok = integrity({ status, scen, model, sessions: list });
  assert.deepEqual(ok.map((r) => [r.key, r.state]), [["api", "ok"], ["ready", "ok"], ["manifest", "ok"], ["files", "ok"], ["models", "ok"], ["sessions", "ok"]]);
  for (const r of ok) assert.ok(r.detail.length > 10, r.key);   // every green row carries its evidence
  const down = integrity({ statusErr: clientError("unreachable"), status, scen, model });
  assert.equal(down[0].state, "bad");
  assert.ok(down.slice(1, 3).every((r) => r.state === "unknown"));          // a stale /status is not evidence
  const notReady = integrity({ status: fx("states/state_not_ready__status.json") });
  assert.equal(notReady.find((r) => r.key === "ready").state, "bad");
  assert.equal(notReady.find((r) => r.key === "models").state, "bad");
  const other = structuredClone(scen); other.raw_data_manifest_sha256 = "0".repeat(64);
  assert.equal(integrity({ status, scen: other }).find((r) => r.key === "files").word, "Mismatch");
  const noReady = { sessions: list.sessions.filter((v) => v.state !== "ready"), tombstones: [] };
  assert.equal(integrity({ status, sessions: noReady }).find((r) => r.key === "sessions").state, "unknown");
  const unverified = structuredClone(list);
  Object.values(unverified.sessions[0].integrity.files)[0].verified_before_read = false;
  assert.equal(sessionVerified(unverified.sessions[0]), false);
  assert.equal(integrity({ status, sessions: unverified }).find((r) => r.key === "sessions").state, "bad");
});

test("S3 session rows: deduplicated alerts by detector exactly as listed; no data stays missing", () => {
  const rows = sessionRows(list, Date.parse("2026-12-08T13:00:30Z"));
  const ready = list.sessions.find((v) => v.state === "ready");
  const r = rows.find((x) => x.id === ready.session_id);
  assert.equal(r.total, ready.data.alerts);
  assert.deepEqual([r.wazuh, r.suricata, r.aminer], [ready.data.alerts_by_source.wazuh, ready.data.alerts_by_source.suricata, ready.data.alerts_by_source.aminer]);
  const q = rows.find((x) => x.state === "queued");
  assert.deepEqual([q.total, q.wazuh, q.verified], [null, null, null]);
});

test("S3 last prediction: memory only, the envelope as received", () => {
  forgetPrediction();
  assert.equal(lastPrediction(), null);
  const env = { session_id: "x", result: { status: "abstained" } };
  rememberPrediction(env, 5);
  assert.deepEqual(lastPrediction(), { env, atMs: 5 });
  forgetPrediction();
  assert.equal(lastPrediction(), null);
});

test("S3 Overview requests: lists only, never a session by id, a prediction, activity or the reference overlay", () => {
  const src = readFileSync(new URL("../js/views/overview.js", import.meta.url), "utf8");
  const calls = [...src.matchAll(/api\.(\w+)\(/g)].map(([, f]) => f).sort();
  assert.deepEqual([...new Set(calls)], ["getModel", "getScenarios", "listSessions"]);
  assert.ok(!/reference\.js|getReference|predict\(|getActivity|getSession\(/.test(src));
  // no evaluation score is written into the page: the not-served callout names documents, not numbers
  assert.ok(!/macro[- ]?f1[^"]*\d\.\d|balanced accuracy[^"]*\d\.\d/i.test(src));
});
