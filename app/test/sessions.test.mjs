// node --test app/test   (Node's built-in runner; no packages)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { clientError, normaliseError } from "../js/api.js";
import { lastUpdated } from "../js/components/state.js";
import { describe, KNOWN_CODES } from "../js/model/errors.js";
import { elapsed, int, shortHash, utc } from "../js/model/format.js";
import { expiry, idleTtl, liveCount, lostRows, pendingReloads, modelLabel, reloadBody, scenarioRows, sessionRow, summary, tombstoneRow } from "../js/model/sessions.js";
import { forgetRecipe, loadRecipes, rememberRecipe } from "../js/store.js";

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const index = fx("index.json");
const byPath = (p) => fx(index[`GET ${p}`].file);

test("formatting: separators, dashes for missing values, UTC only", () => {
  assert.equal(int(36358), "36,358");
  assert.equal(int(0), "0");
  assert.equal(int(null), "—");
  assert.equal(shortHash("da4b882de7df765d4fbedd772a5bf892"), "da4b882de7df…");
  assert.equal(shortHash(null), "—");
  assert.equal(utc("2026-12-08T13:07:12.224+00:00"), "2026-12-08 13:07:12 UTC");
  assert.equal(utc(1642996000), "2022-01-24 03:46:40 UTC");
  assert.equal(utc(null), "—");
  assert.equal(elapsed("2026-12-08T13:00:00.000+00:00", Date.parse("2026-12-08T13:01:05Z")), "1 min 5 s");
});

test("every error code documented in docs/api.md has a screen description", () => {
  const doc = readFileSync(new URL("../../docs/api.md", import.meta.url), "utf8");
  const section = (title) => doc.split("\n## ").find((s) => s.startsWith(title)) ?? "";
  const codes = [...`${section("Error codes (HTTP)")}\n${section("Error codes (jobs)")}`.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
  assert.ok(codes.length >= 30, `parsed ${codes.length} codes`);
  for (const c of codes) assert.ok(KNOWN_CODES.includes(c), `no description for ${c}`);
  for (const c of ["unreachable", "timeout", "fixture_read_only"]) assert.ok(KNOWN_CODES.includes(c));
});

test("error descriptions keep the code and request id and choose one action", () => {
  const d = describe({ code: "session_expired", message: "session expired at …", requestId: "0f1c7e5a9b3d2c48" });
  assert.deepEqual([d.code, d.requestId, d.action], ["session_expired", "0f1c7e5a9b3d2c48", "reload"]);
  assert.equal(describe({ code: "something_new", message: "x" }).title, "Unexpected error");
  assert.equal(describe({ code: "unreachable" }).action, "retry");
  assert.match(describe({ code: "unreachable" }).text, /127\.0\.0\.1:5173/);
  // a message the description already says is not repeated; a new one is kept as detail
  assert.equal(describe({ code: "unreachable", message: "Cannot reach the backend at 127.0.0.1:8000." }).detail, "");
  assert.equal(describe({ code: "session_limit", message: "at most 4 live sessions" }).detail, "at most 4 live sessions");
  assert.equal(describe({ code: "invalid_input", message: "tau: naive time" }).text, "tau: naive time");
});

test("api error bodies are normalised; missing bodies still give a code", () => {
  const gone = byPath("/sessions/Fx7Tq2Lm.session-deleted_______");
  const e = normaliseError(410, gone);
  assert.equal(e.code, "session_closed");
  assert.ok(e.details.recipe.scenario && e.requestId);
  assert.deepEqual(normaliseError(502, null), { ok: false, status: 502, code: "http_502", message: "HTTP 502", requestId: null, details: null });
});

test("scenario rows come from the manifest entries", () => {
  const rows = scenarioRows(byPath("/scenarios"));
  assert.equal(rows.length, 8);
  for (const r of rows) {
    assert.equal(r.total, 3);
    assert.ok(r.present <= r.total);
    assert.match(r.wazuhShaShort, /^[0-9a-f]{12}…$/);
    assert.match(r.summary, /^Wazuh [\d,]+ · AMiner [\d,]+ lines · \d of 3 files · SHA [0-9a-f]{8}…$/);
  }
  const gone = scenarioRows({ scenarios: [{ scenario: "x", files: { "x.yaml": { present: false } } }] })[0];
  assert.equal(gone.summary, "Wazuh — · AMiner — lines · 0 of 1 files · SHA —");
});

test("session rows show every state honestly", () => {
  const listing = byPath("/sessions");
  const rows = listing.sessions.map((v) => sessionRow(v, Date.parse("2026-12-08T13:00:30Z")));
  const st = Object.fromEntries(rows.map((r) => [r.state, r]));
  assert.ok(st.ready.canOpen && !st.failed.canOpen && !st.queued.canOpen);
  assert.equal(st.ready.pill, "pos");
  assert.equal(st.failed.pill, "neg");
  assert.equal(st.failed.error.code, "adapter_input_error");
  assert.equal(st.failed.error.retryable, false);
  assert.match(st.queued.activeText, /Waiting for the server's worker · 30 s/);
  assert.ok(rows.some((r) => r.inSample && r.model === "final model (in-sample)"));
  const full = sessionRow(byPath("/sessions/Fx7Tq2Lm.session-ready_________"));
  assert.equal(full.files.length, 3);
  assert.ok(full.files.every((f) => f.before));
  assert.ok(full.files.filter((f) => f.during).length === 2 && full.files.filter((f) => f.afterParse).length === 1);
  assert.ok(full.report && full.report.rejected === "0");
  assert.equal(modelLabel(null), "—");
});

test("tombstones keep their recipe; reload bodies carry only documented keys", () => {
  const t = tombstoneRow(byPath("/sessions").tombstones[0]);
  assert.equal(t.state, "closed");
  assert.ok(t.verified);
  const body = reloadBody(t.recipe);
  assert.deepEqual(Object.keys(body).sort(), ["expect", "model", "on_error", "scenario"]);
  assert.deepEqual(Object.keys(reloadBody({ scenario: "fox" })).sort(), ["model", "on_error", "scenario"]);
});

function memoryStorage(fail = false) {
  const m = new Map();
  return { getItem: (k) => { if (fail) throw new Error("blocked"); return m.get(k) ?? null; },
           setItem: (k, v) => { if (fail) throw new Error("blocked"); m.set(k, v); } };
}

test("recipes: remembered, capped at 20, safe without storage, and drive the lost-on-restart list", () => {
  const s = memoryStorage();
  for (let i = 0; i < 25; i++)    // distinct recipes (identical ones are listed once, tested below)
    rememberRecipe({ session_id: `OldInst1.${String(i).padStart(22, "x")}`, recipe: { scenario: "fox", expect: { n: i } } }, s);
  assert.equal(loadRecipes(s).length, 20);
  rememberRecipe({ session_id: "NewInst1.aaaaaaaaaaaaaaaaaaaaaa", recipe: { scenario: "shaw", expect: {} } }, s);
  assert.equal(loadRecipes(s).length, 20);                       // the 21st dropped the oldest
  const lost = lostRows(loadRecipes(s), "NewInst1", new Set());
  assert.equal(lost.length, 19);
  assert.ok(lost.every((r) => r.id.startsWith("OldInst1.")));
  assert.equal(lostRows(loadRecipes(s), "OldInst1", new Set()).length, 1);
  assert.equal(forgetRecipe("NewInst1.aaaaaaaaaaaaaaaaaaaaaa", s).length, 19);
  const broken = memoryStorage(true);
  assert.deepEqual(loadRecipes(broken), []);
  assert.doesNotThrow(() => rememberRecipe({ session_id: "x.y", recipe: { scenario: "fox" } }, broken));
  assert.deepEqual(loadRecipes(undefined), []);
});

test("lost sessions with an identical recipe are listed once, newest first", () => {
  const recipe = { scenario: "shaw", model: "held_out", on_error: "raise", expect: { model_id: "m" } };
  const rows = lostRows([
    { session_id: "OldInst1.first_____________________", recipe },
    { session_id: "OldInst1.reloaded__________________", recipe },
    { session_id: "OldInst1.other____________________x", recipe: { scenario: "fox" } },
  ], "NewInst1", new Set());
  assert.deepEqual(rows.map((r) => r.id), ["OldInst1.other____________________x", "OldInst1.reloaded__________________"]);
});

test("live count sums the server's session states", () => {
  assert.equal(liveCount(byPath("/status").sessions), byPath("/sessions").sessions.length);
  assert.equal(liveCount(undefined), 0);
});

test("stale data says when it was fetched; unknown times say nothing", () => {
  assert.equal(lastUpdated(Date.UTC(2026, 11, 8, 13, 5) ), "Last updated 13:05 UTC; the data below is from then.");
  assert.equal(lastUpdated(null), null);
});

test("client errors (no response) have the API error shape and a known code", () => {
  for (const c of ["unreachable", "timeout"]) {
    const e = clientError(c);
    assert.deepEqual(Object.keys(e).sort(), ["code", "details", "message", "ok", "requestId", "status"]);
    assert.equal(e.ok, false); assert.equal(e.status, 0); assert.equal(e.code, c);
    assert.ok(KNOWN_CODES.includes(e.code), c);
  }
});

test("every state fixture serves a code the page can describe", () => {
  const states = fx("states.json");
  for (const [name, st] of Object.entries(states)) {
    for (const e of Object.values(st.entries)) {
      for (const x of e.sequence ?? [e]) {
        if (x === "main" || x.client === "pending" || x.status < 400) continue;
        const r = x.client ? clientError(x.client) : normaliseError(x.status, fx(`states/${x.file}`));
        assert.ok(KNOWN_CODES.includes(r.code), `${name}: ${r.code}`);
      }
    }
  }
});

test("a restart stays flagged until every session lost to it is reloaded or forgotten", () => {
  const r = (id, scenario, extra = {}) => ({ session_id: id, scenario, recipe: { scenario, model: "held_out", on_error: "raise", ...extra } });
  const old = [r("OLD.a", "fox"), r("OLD.b", "shaw", { expect: { x: 1 } })];
  assert.deepEqual(pendingReloads(old, "NEW").map((x) => x.session_id), ["OLD.a", "OLD.b"]);
  const afterOne = [...old, r("NEW.c", "fox", { expect: { x: 2 } })];          // reload gained expect after ingestion
  assert.deepEqual(pendingReloads(afterOne, "NEW").map((x) => x.session_id), ["OLD.b"]);
  assert.deepEqual(pendingReloads([...afterOne, r("NEW.d", "shaw", { expect: { x: 1 } })], "NEW"), []);
  assert.deepEqual(pendingReloads([r("OLD.a", "fox", { model: "final" }), r("NEW.c", "fox")], "NEW").length, 1);  // other model: still lost
  assert.deepEqual(pendingReloads(old, null), []);
});

test("S4: alerts are the server's deduplicated count, kept apart from the raw lines read", () => {
  const NOW = Date.parse("2026-12-08T13:00:30Z");
  const rows = byPath("/sessions").sessions.map((v) => sessionRow(v, NOW));
  const ready = rows.find((r) => r.id === "Fx7Tq2Lm.session-ready_________");
  assert.equal(ready.alertsN, 6);                         // data.alerts, after de-duplication
  assert.equal(ready.rawLines, 7);                        // sum of integrity.files[*].lines (YAML has none)
  assert.deepEqual(ready.bySource, { wazuh: 3, suricata: 1, aminer: 2 });
  assert.equal(ready.verifiedFiles, 3);
  const queued = rows.find((r) => r.state === "queued");
  assert.equal(queued.alertsN, null);
  assert.equal(queued.rawLines, null);                    // nothing read yet: no invented zero
});

test("S4: expiry follows the documented idle rule, never invented", () => {
  const NOW = Date.parse("2026-12-08T13:00:30Z");
  const at = (iso, state = "ready") => expiry({ state, expires_utc: iso }, NOW);
  assert.deepEqual(at("2026-12-08T14:00:05Z"), { at: "14:00:05 UTC", left: "in 59 min", soon: false });
  assert.equal(at("2026-12-08T13:05:30Z").soon, true);
  assert.equal(at("2026-12-08T13:01:00Z").left, "in under a minute");
  assert.equal(at("2026-12-08T13:00:00Z").left, "due now");
  assert.equal(at("2026-12-08T15:30:30Z").left, "in 2 h 30 min");
  assert.deepEqual(at(null, "loading"), { at: "—", left: "set when ingestion ends", soon: false });
  assert.equal(at(null).left, "not while a timeline runs");            // ready with expires_utc null
});

test("S4: summary counts states and derives the idle TTL from server times", () => {
  const list = byPath("/sessions"), scen = byPath("/scenarios");
  const v = summary(list, scen, [{ session_id: "x" }]);
  assert.equal(v.live, list.sessions.length);
  assert.deepEqual(v.byState, { ready: 2, failed: 1, queued: 1 });
  assert.equal(v.ended, 1); assert.deepEqual(v.byEnd, { closed: 1 }); assert.equal(v.lost, 1);
  assert.equal(v.scenarios, 8); assert.equal(v.startable, 8);
  assert.equal(v.ttl, "1 h");
  assert.deepEqual(summary(null, null), { live: null, byState: {}, ended: null, byEnd: {}, lost: 0, scenarios: null, startable: 0, ttl: null });
  assert.equal(idleTtl([{ state: "loading", expires_utc: null, last_used_utc: "2026-12-08T13:00:00Z" }]), null);
});
