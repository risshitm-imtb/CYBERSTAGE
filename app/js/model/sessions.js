// Sessions screen view models (no DOM). Inputs are API responses exactly as docs/api.md documents them.
import { MISSING, elapsed, int, shortHash, utc } from "./format.js";

export const ACTIVE = ["queued", "loading", "verifying"];
const PILL = { ready: "pos", failed: "neg" };
const STATE_TEXT = {
  queued: "Waiting for the server's worker",
  loading: "Verifying hashes and reading raw files",
  verifying: "Checking what was read against the manifest",
};

export function scenarioRows(resp) {
  return (resp?.scenarios ?? []).map(({ scenario, files }) => {
    const w = files?.[`${scenario}_wazuh.json`] ?? {};
    const a = files?.[`${scenario}_aminer.json`] ?? {};
    const all = Object.values(files ?? {});
    const present = all.filter((f) => f.present).length;
    return { scenario, wazuhLines: int(w.lines), aminerLines: int(a.lines), present, total: all.length,
             wazuhSha: w.sha256 ?? null, wazuhShaShort: shortHash(w.sha256),
             // phone subline (5.2, D-S2): every column of the desktop row, in one line
             summary: `Wazuh ${int(w.lines)} · AMiner ${int(a.lines)} lines · ${present} of ${all.length} files · SHA ${shortHash(w.sha256, 8)}` };
  });
}

export function modelLabel(model) {
  if (!model) return MISSING;
  return model.in_sample ? `final model (in-sample)` : `held-out ${model.key}`;
}

export function sessionRow(v, nowMs = Date.now()) {
  const active = ACTIVE.includes(v.state);
  const files = Object.entries(v.integrity?.files ?? {}).map(([name, f]) => ({
    name, sha256: f.sha256, shaShort: shortHash(f.sha256), bytes: int(f.bytes), lines: int(f.lines),
    before: f.verified_before_read === true, during: f.verified_during_read === true, afterParse: f.verified_after_parse === true,
  }));
  const report = v.ingestion?.report ?? null;
  return {
    id: v.session_id, scenario: v.recipe?.scenario ?? MISSING, model: modelLabel(v.model), inSample: !!v.model?.in_sample,
    state: v.state, pill: PILL[v.state] ?? "", active, activeText: active ? `${STATE_TEXT[v.state]} · ${elapsed(v.created_utc, nowMs)}` : null,
    created: utc(v.created_utc), expires: utc(v.expires_utc), canOpen: v.state === "ready",
    error: v.error ? { code: v.error.code, message: v.error.message, retryable: !!v.error.retryable } : null,
    alerts: v.data ? int(v.data.alerts) : MISSING, files, manifest: shortHash(v.integrity?.manifest_sha256), manifestSha: v.integrity?.manifest_sha256 ?? null,
    report: report && {
      rejected: int(report.rejected_total),
      dropped: int(report.stats?.dropped_fast_mirror ?? 0), unpaired: int(report.stats?.unpaired_fast ?? 0),
      dups: int(report.stats?.content_dups ?? 0),
    },
    recipe: v.recipe ?? null,
  };
}

export function tombstoneRow(t) {
  return { id: t.session_id, scenario: t.recipe?.scenario ?? MISSING, state: t.state, reason: t.reason ?? MISSING,
           ended: utc(t.ended_utc), recipe: t.recipe ?? null, verified: !!t.recipe?.expect };
}

// Sessions this browser saw that belonged to an earlier server instance: recoverable only from stored recipes.
export function lostRows(recipes, instanceId, knownIds) {
  if (!instanceId) return [];
  const seen = new Set();                     // identical recipes (a session and its reload) are listed once, newest first
  return recipes
    .filter((r) => !r.session_id.startsWith(`${instanceId}.`) && !knownIds.has(r.session_id))
    .reverse()
    .filter((r) => { const k = JSON.stringify(r.recipe); return !seen.has(k) && seen.add(k); })
    .map((r) => ({ id: r.session_id, scenario: r.recipe.scenario, recipe: r.recipe, verified: !!r.recipe.expect }));
}

// Sessions lost to a restart that can still be reloaded: recipes from an earlier instance with no identical recipe
// already reloaded on this one. The shell's "Restarted" warning stays while this is non-empty.
export function pendingReloads(recipes, instanceId) {
  if (!instanceId) return [];
  const here = (r) => r.session_id.startsWith(`${instanceId}.`);
  // expect is left out: the server adds it after ingestion, so a session lost while queued reloads with it
  const key = (r) => { const b = reloadBody(r.recipe); return `${b.scenario}|${b.model}|${b.on_error}`; };
  const reloaded = new Set(recipes.filter(here).map(key));
  return recipes.filter((r) => !here(r) && !reloaded.has(key(r)));
}

// A recipe to POST: unknown keys are rejected by the server, so send exactly what it documents.
export function reloadBody(recipe) {
  const b = { scenario: recipe.scenario, model: recipe.model ?? "held_out", on_error: recipe.on_error ?? "raise" };
  if (recipe.expect) b.expect = recipe.expect;
  return b;
}

export function liveCount(statusSessions) {
  return Object.values(statusSessions ?? {}).reduce((a, b) => a + b, 0);
}
