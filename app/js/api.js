// The ONLY module that talks to the backend (design §14). Every call resolves to
//   { ok: true, status, data }  or  { ok: false, status, code, message, requestId, details }.
// Response headers are not readable cross-origin (the backend exposes none), so request ids come from bodies.
import { API_BASE, FIXTURES, FIXTURE_STATE, TIMEOUT_GET_MS, TIMEOUT_POST_MS } from "./config.js";

let fixtureIndex = null, stateIndex = null;
const stateCalls = {};

// What the page sees when no response arrives (also served by the client fixture states).
export function clientError(code) {
  return code === "timeout"
    ? { ok: false, status: 0, code, message: "The server did not answer in time.", requestId: null, details: null }
    : { ok: false, status: 0, code: "unreachable", message: "Cannot reach the backend at 127.0.0.1:8000.",
        requestId: null, details: null };
}

// The §17 state overlay for this request, or null for the main fixture. A "sequence" answers call by call (the last
// entry repeats); "main" inside one means "the main fixture this time".
async function stateEntry(key) {
  stateIndex ??= await (await fetch("test/fixtures/states.json")).json();
  const st = stateIndex[FIXTURE_STATE];
  if (!st) return { client: "unreachable" };
  let e = st.entries[key] ?? st.entries["*"] ?? null;
  if (e?.sequence) {
    stateCalls[key] = (stateCalls[key] ?? -1) + 1;
    e = e.sequence[Math.min(stateCalls[key], e.sequence.length - 1)];
  }
  return e === "main" ? null : e;
}

async function fromFixtures(method, path, body) {
  if (FIXTURE_STATE) {
    const e = await stateEntry(body === undefined ? `${method} ${path}` : `${method} ${path} ${JSON.stringify(body)}`);
    if (e?.client === "pending") return new Promise(() => {});           // loading state: never answers
    if (e?.client) return clientError(e.client);
    if (e?.file) return fromEntry(e, "test/fixtures/states/");
  }
  fixtureIndex ??= await (await fetch("test/fixtures/index.json")).json();
  // recorded POSTs replay only for the exact recorded body (e.g. the default cut time and the recorded timeline grid)
  const posted = body !== undefined && fixtureIndex[`${method} ${path} ${JSON.stringify(body)}`];
  if (posted) return fromEntry(posted);
  if (method !== "GET") {
    return { ok: false, status: 0, code: "fixture_read_only", message: "This page shows recorded fixture data: only the recorded requests replay. Start the backend for live predictions and session changes.", requestId: null, details: null };
  }
  const entry = fixtureIndex[`GET ${path}`];
  if (!entry) return { ok: false, status: 404, code: "not_found", message: `No fixture for GET ${path}`, requestId: null, details: null };
  return fromEntry(entry);
}

async function fromEntry(entry, dir = "test/fixtures/") {
  const data = await (await fetch(`${dir}${entry.file}`)).json();
  return entry.status < 400 ? { ok: true, status: entry.status, data } : normaliseError(entry.status, data);
}

export function normaliseError(status, body) {
  const e = body && typeof body === "object" ? body.error : null;
  return {
    ok: false, status,
    code: e?.code ?? `http_${status}`,
    message: e?.message ?? `HTTP ${status}`,
    requestId: e?.request_id ?? null,
    details: e?.details ?? null,
  };
}

export async function request(method, path, body) {
  if (FIXTURES) return fromFixtures(method, path, body);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), method === "GET" ? TIMEOUT_GET_MS : TIMEOUT_POST_MS);
  try {
    const res = await fetch(API_BASE + path, {
      method, mode: "cors", credentials: "omit", cache: "no-store", signal: ctl.signal,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },  // the only header CORS allows
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty or non-JSON body */ }
    return res.ok ? { ok: true, status: res.status, data } : normaliseError(res.status, data);
  } catch (err) {
    // A refused connection, a CORS rejection (wrong page origin) and a guard error without CORS headers all look
    // the same to the page: the browser hides the response.
    return clientError(err?.name === "AbortError" ? "timeout" : "unreachable");
  } finally {
    clearTimeout(timer);
  }
}

export const getStatus = () => request("GET", "/status");
export const getModel = () => request("GET", "/model");
export const getScenarios = () => request("GET", "/scenarios");
export const listSessions = () => request("GET", "/sessions");
export const getSession = (sid) => request("GET", `/sessions/${encodeURIComponent(sid)}`);
export const createSession = (recipe) => request("POST", "/sessions", recipe);
export const deleteSession = (sid) => request("DELETE", `/sessions/${encodeURIComponent(sid)}`);
export const getJob = (jid) => request("GET", `/jobs/${encodeURIComponent(jid)}`);
export const getActivity = (sid, binS) => request("GET", `/sessions/${encodeURIComponent(sid)}/activity?bin_s=${binS}`);
// Phase 11 R-1: the analyst's declaration that an attack step is in progress (components/declare.js); the server refuses
// a prediction without it. Call these only after the analyst has ticked the declaration on screen.
export const DECLARATION = Object.freeze({ attack_step_in_progress: true, declared_by: "analyst" });
export const predict = (sid, tau) => request("POST", `/sessions/${encodeURIComponent(sid)}/predictions`, { tau, precondition: DECLARATION });
// Live Attack: the page that injects a recorded intrusion knows the step is running, so it declares as the orchestrator
export const ORCHESTRATOR = Object.freeze({ attack_step_in_progress: true, declared_by: "orchestrator" });
export const predictInjected = (sid, tau) => request("POST", `/sessions/${encodeURIComponent(sid)}/predictions`, { tau, precondition: ORCHESTRATOR });
export const startTimeline = (sid, taus) => request("POST", `/sessions/${encodeURIComponent(sid)}/timelines`, { taus, precondition: DECLARATION });
export const getAlerts = (sid, tau, windowS) => request("GET", `/sessions/${encodeURIComponent(sid)}/alerts?tau=${tau}&window_s=${windowS}`);
export const getReference = (scenario) => request("GET", `/reference/${encodeURIComponent(scenario)}`);
// Phase 12: live cyber-range telemetry (read-only; 503 range_disabled unless configs/range_ingest.yaml enables it)
export const getRangeStatus = () => request("GET", "/range/status");
export const getRangeEvents = (after, limit = 200) => request("GET", `/range/events?after=${after}&limit=${limit}`);
