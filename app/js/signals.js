// Phase 9: application events the background may react to. Views announce what really happened (the cut time moved,
// a prediction arrived, a simulated rule matched); they never know who listens. Window CustomEvents, no state here.
export const SIGNAL = "cs:signal";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
function emit(kind, detail = {}, win = globalThis) {
  if (typeof win.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
  win.dispatchEvent(new CustomEvent(SIGNAL, { detail: { kind, ...detail } }));
}

// share of the attack window that lies before τ: 0 = nothing observed, 1 = everything; null = no attack on screen
export function observedShare(tau, first, last) {
  if (![tau, first, last].every(Number.isFinite) || last <= first) return null;
  return clamp01((tau - first) / (last - first));
}
export const observed = (share, win) => emit("observed", { share: Number.isFinite(share) ? clamp01(share) : null }, win);
export const predicted = (win) => emit("predicted", {}, win);                          // an actual prediction was received
export const matched = (severity, win) => emit("matched", { severity: severity === "critical" ? "critical" : "suspicious" }, win);
export const simulating = (on, win) => emit("simulating", { on: !!on }, win);            // the synthetic lab is on screen
export const reset = (win) => emit("reset", {}, win);                                   // route change: back to neutral
