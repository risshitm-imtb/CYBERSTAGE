// Reference-only ground truth (design §16). The one place overlay data is held. Only views/replay.js imports this
// module, and only to draw the reference lane and offer reference checkpoints as cut times; an import-graph test
// checks that nothing on the prediction side (model/prediction.js, model/reliability.js, the panel components) can
// reach it. The dashboard never compares a prediction with the reference.
import * as api from "./api.js";

export const reference = new Map();             // scenario -> { ok: true, data } | { ok: false, code, note }

const NOTE = {
  overlay_disabled: "Reference overlay off (server setting)",
  overlay_integrity_mismatch: "Reference data failed verification: not shown",
};

export async function loadReference(scenario) {
  if (reference.has(scenario)) return reference.get(scenario);
  const r = await api.getReference(scenario);
  const v = r.ok ? { ok: true, data: r.data }
                 : { ok: false, code: r.code, note: NOTE[r.code] ?? `Reference unavailable (${r.code})` };
  if (r.ok || NOTE[r.code]) reference.set(scenario, v);          // transient failures are retried on the next status
  return v;
}
