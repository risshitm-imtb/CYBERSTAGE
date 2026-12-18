// Judge Mode's selected session (Phase 7): which ready session the presentation replays. Kept for this browser tab
// only (sessionStorage, guarded), so a reload keeps the demonstration on the same session and another tab is not
// affected. It holds a session id and nothing else; the session itself always comes from the API. The last prediction
// stays in lastprediction.js (memory only), shared with the Overview.
import { SID_RE } from "./config.js";

const KEY = "nsr.judge.sid.v1";
const store = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

export function judgeSid(s = store()) {
  try { const v = s?.getItem(KEY); return v && SID_RE.test(v) ? v : null; } catch { return null; }
}
export function setJudgeSid(sid, s = store()) {
  try { if (sid && SID_RE.test(sid)) s?.setItem(KEY, sid); else s?.removeItem(KEY); } catch { /* storage blocked */ }
}
