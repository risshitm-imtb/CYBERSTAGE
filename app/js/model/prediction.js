// Prediction envelope -> panel view model (design §8, §17). Pure: no DOM, and nothing from the reference overlay
// (an import-graph test enforces that). Values are shown as the API gives them; null is the missing-value dash.
import { MISSING, int, shortHash, utc } from "./format.js";

const ORDER = { "backend.in_sample_model": 0, "backend.adapter_records_skipped": 1, unknown_alert_types: 2, unmapped_hosts: 3 };
// 121.5 -> "2 min 2 s", 900 -> "15 min", 7200 -> "2 h": zero parts are dropped
export function dur(s) {
  if (s === null || s === undefined) return MISSING;
  const t = Math.round(s), parts = [[Math.floor(t / 3600), "h"], [Math.floor((t % 3600) / 60), "min"], [t % 60, "s"]];
  return parts.filter(([v]) => v).map(([v, u]) => `${v} ${u}`).join(" ") || "0 s";
}
const pct = (v) => (v === null || v === undefined ? MISSING : `${Math.round(v * 100)} %`);

export const voteShare = (v) => v.toFixed(3);
export const modelPhrase = (sel) => (sel?.in_sample ? "the final model (in-sample)" : "the held-out model");

export function predictionView(env) {
  const r = env.result;
  const ok = r.status === "ok", refused = r.status === "refused";
  const ev = r.evidence ?? {};
  const warnings = [
    ...(r.warnings ?? []).map((w, i) => ({ ...w, from: "predictor", rank: ORDER[w.code] ?? 4, i })),
    ...(env.backend_warnings ?? []).map((w, i) => ({ ...w, from: "backend", rank: ORDER[w.code] ?? 5, i })),
  ].sort((a, b) => a.rank - b.rank || a.i - b.i).map(({ code, message, from }) => ({ code, message, from }));
  const top = ok && r.confidence?.next_action?.top_vote_share;
  const band = ok && r.confidence?.heldout_reliability?.next_action?.band;
  const c = r.consistency;
  return {
    ok, abstained: r.status === "abstained", refused, tau: r.tau_epoch, tauText: utc(r.tau_epoch),
    // Phase 11 R-1: the server's history gate; the model was not asked
    refusal: refused ? `Refused: only ${dur(ev.history_span_s)} of alerts before τ; the model needs at least ${dur(ev.required_history_s)} of history. The model was not asked.` : null,
    inSample: !!env.model_selection?.in_sample, modelKey: env.model_selection?.key ?? MISSING,
    nextAction: ok ? r.prediction.next_action : null, nextStage: ok ? r.prediction.next_stage : null,
    actionShare: ok ? r.confidence?.next_action?.top_vote_share ?? null : null,
    stageShare: ok ? r.confidence?.next_stage?.top_vote_share ?? null : null,
    alertsBefore: ev.alerts_before_tau ?? null,
    finding: ok
      ? `At ${utc(r.tau_epoch)} ${modelPhrase(env.model_selection)} expects ${r.prediction.next_action} next (vote share ${voteShare(top)}${band ? `, ${band} band` : ""})`
      : refused ? `At ${utc(r.tau_epoch)} the server refused to predict: less than ${dur(ev.required_history_s)} of history before τ`
      : `At ${utc(r.tau_epoch)} the model makes no prediction: no usable alerts before τ`,
    votes: ok ? Object.fromEntries(Object.entries(r.distribution).map(([t, rows]) =>
      [t, rows.slice(0, 8).map((x) => ({ label: x.class, value: x.vote_share }))])) : null,
    voteNote: r.confidence?.note ?? null,
    reliability: ok ? r.confidence?.heldout_reliability ?? null : null,
    consistency: c ? `Predicted action implies stage ${c.implied_next_stage_of_predicted_action}; ${c.agrees
      ? "the stage model agrees" : `the stage model predicts ${r.prediction.next_stage}`}` : null,
    evidence: [
      ["Alerts before τ", int(ev.alerts_before_tau)],
      ["In the last 10 s / 60 s / 300 s / 900 s", ev.alerts_in_last_s
        ? ["10", "60", "300", "900"].map((k) => int(ev.alerts_in_last_s[k])).join(" / ") : MISSING],
      ["History before τ", dur(ev.history_span_s)],
      ["Since the last alert", dur(ev.secs_since_last_alert)],
      [`In the recency horizon (${dur(ev.recency_horizon_s)})`, int(ev.alerts_in_recency_horizon)],
      ["Unknown alert types", ev.unknown_type_alerts === undefined ? MISSING
        : `${int(ev.unknown_type_alerts)} (${pct(ev.unknown_type_fraction)})`],
      [`Unmapped host roles (last ${dur(ev.host_role_horizon_s)})`, int(ev.unmapped_role_alerts)],
      ["Detectors observed", ev.detectors_observed?.length ? ev.detectors_observed.join(", ") : MISSING],
      ["Alerts at or after τ, ignored", int(ev.ignored_future_alerts)],
    ].map(([label, value]) => ({ label, value })),
    warnings,
    notObserved: warnings.filter((w) => w.code.startsWith("detector_not_observed:")).map((w) => w.code.split(":")[1]),
    // what produced this answer, for the audit log (design §13: model_selection, inputs, request_id)
    inputs: [
      ["Model", env.model_selection?.key ?? MISSING, false],
      ["Training commit", shortHash(r.model?.training_commit), true],
      ["Replay", env.inputs?.replay ?? MISSING, false],
      ["Malformed lines", env.inputs ? `${env.inputs.adapter_on_error} (${int(env.inputs.adapter_rejected_total)} skipped)` : MISSING, false],
      ["Raw-data manifest", shortHash(env.inputs?.manifest_sha256), true],
      ["Request id", env.request_id ?? MISSING, true],
    ].map(([label, value, mono]) => ({ label, value, mono })),
    precondition: r.precondition ?? null,
    ignoredFuture: ev.ignored_future_alerts ?? null,
    requestId: env.request_id ?? null,
  };
}

// The result panel's state (Phase 6 S5). A result is "fresh" only for the τ on the handle; moving τ makes it "stale"
// (shown, marked out of date); a failed request never leaves an older result looking fresh ("error").
export function resultState({ pred, err, busy, tau }) {
  if (busy) return "loading";
  if (err) return "error";
  if (!pred) return "empty";
  return pred.tau === tau ? "fresh" : "stale";
}
