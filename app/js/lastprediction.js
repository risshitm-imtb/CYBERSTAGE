// The last prediction this browser tab received (Phase 6 S3, Overview §D). Memory only: it survives route changes inside
// the tab and is gone on reload, so the Overview never shows a prediction this tab did not ask for. Replay records the
// envelope exactly as the server sent it; nothing here can reach the network or the reference overlay (import-graph test).
let last = null;

export function rememberPrediction(env, atMs) { last = { env, atMs }; }
export const lastPrediction = () => last;
export function forgetPrediction() { last = null; }
