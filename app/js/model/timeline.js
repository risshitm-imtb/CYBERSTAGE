// Cut times and the predicted-stage lane (design §11, §12). Pure: no DOM.
import { TIMELINE_CUTS } from "../config.js";

// τ snaps to whole seconds, from just at/before the first alert (abstains: nothing before it) to just after the last
export const tauRange = (data) => ({ min: Math.floor(data.t_first), max: Math.floor(data.t_last) + 1 });
export const clampTau = (tau, r) => Math.min(r.max, Math.max(r.min, Math.round(tau)));

// N evenly spaced cut times, whole seconds, ascending, de-duplicated; the first is t_first + 1 s so it never abstains
// by construction. (tests/test_frontend_fixtures.py builds the same grid to record the timeline fixture.)
export function tauGrid(data, n = TIMELINE_CUTS) {
  const lo = Math.floor(data.t_first) + 1, hi = Math.floor(data.t_last) + 1;
  if (hi <= lo || n < 2) return [hi];
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = Math.round(lo + (i * (hi - lo)) / (n - 1));
    if (t !== out.at(-1)) out.push(t);
  }
  return out;
}

export const STAGE_CODE = { RECON: "RECON", INITIAL_ACCESS: "IA", CREDENTIAL_ACCESS: "CA", EXECUTION: "EXE",
                            PRIV_ESC: "PE", END: "END" };

// Runs of equal next_stage between consecutive cut times. A cut's output holds until the next cut (no interpolation);
// the last cut holds for one grid step. Abstained cuts are gaps (stage null).
export function stageRuns(taus, envelopes) {
  const runs = [];
  taus.forEach((t, i) => {
    const r = envelopes[i]?.result;
    const stage = r?.status === "ok" ? r.prediction.next_stage : null;
    const end = taus[i + 1] ?? t + (i > 0 ? t - taus[i - 1] : 1);
    const last = runs.at(-1);
    if (last && last.stage === stage && last.end === t) { last.end = end; last.cuts += 1; }
    else runs.push({ start: t, end, stage, code: stage ? STAGE_CODE[stage] ?? stage : null, cuts: 1 });
  });
  return runs;
}

export const runAt = (runs, tau) => runs.find((r) => tau >= r.start && tau < r.end) ?? null;
