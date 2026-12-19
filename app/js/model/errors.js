// Error code -> what the screen says and which action it offers (design §17). Covers every HTTP and job code in
// docs/api.md (a unit test checks that) plus the client-side codes of api.js.
//   action: "retry" | "reload" | "sessions" | "delete" | null
const T = {
  // client-side (api.js)
  unreachable: ["Server unreachable", "Cannot reach the backend at 127.0.0.1:8000. Start it with `python -m src.backend`, and open this page at exactly http://127.0.0.1:5173 (the only origin the backend allows).", "retry"],
  timeout: ["Server did not answer in time", "The request timed out; the server may be busy with an ingestion.", "retry"],
  fixture_read_only: ["Fixture data", "This page shows recorded fixture data: only the recorded requests replay. Start the backend for live predictions and session changes.", null],
  // HTTP
  invalid_json: ["Request rejected", "The server could not read the request.", null],
  invalid_request: ["Request rejected", null, null],
  invalid_host: ["Setup error", "The backend rejected the Host header. Call it as http://127.0.0.1:8000.", null],
  origin_forbidden: ["Setup error", "The backend does not allow this page's origin. Add http://127.0.0.1:5173 to cors_origins in configs/backend.yaml (see README.md, section Dashboard).", null],
  not_found: ["Not found", null, null],
  unknown_scenario: ["Unknown scenario", null, "sessions"],
  session_not_found: ["No such session", "This session does not exist in this server instance.", "sessions"],
  job_not_found: ["No such job", null, "sessions"],
  method_not_allowed: ["Request rejected", null, null],
  session_not_ready: ["Session is still loading", null, null],
  session_failed: ["Session ingestion failed", null, "sessions"],
  session_expired: ["Session expired", "It was idle for over an hour. Reload it from its recipe.", "reload"],
  session_closed: ["Session closed", "It was deleted or cancelled. Reload it from its recipe.", "reload"],
  session_lost_on_restart: ["The server restarted", "Sessions live in memory and were lost. Reload from the saved recipe.", "reload"],
  job_expired: ["Job results expired", null, "retry"],
  job_lost_on_restart: ["The server restarted", "This job belonged to the previous server instance.", "reload"],
  body_too_large: ["Request rejected", null, null],
  unsupported_media_type: ["Request rejected", null, null],
  invalid_input: ["Invalid input", null, null],
  precondition_not_declared: ["Prediction refused", "The model is only valid inside an attack step: tick the declaration that an attack step is in progress at τ, then predict.", null],
  precondition_not_met: ["Prediction refused", "No attack step is declared in progress; the model is not an attack detector and does not predict outside attack steps.", null],
  session_limit: ["Server limit reached", "Delete a session before starting another.", "delete"],
  job_queue_full: ["Server busy", "Too many queued jobs; try again shortly.", "retry"],
  not_ready: ["Server not ready", null, "retry"],
  overlay_disabled: ["Reference overlay off", "The ground-truth overlay is disabled in the server settings.", null],
  range_disabled: ["Live cyber-range off", "Live cyber-range telemetry is disabled in configs/range_ingest.yaml (or that file is invalid).", null],
  overlay_integrity_mismatch: ["Reference data failed verification", "labels.csv does not match the trusted manifest; it is not shown.", null],
  internal_error: ["Server error", null, "retry"],
  // job error codes (GET /jobs/{jid} -> error, a failed session's error)
  raw_file_missing: ["Raw file missing", null, null],
  integrity_mismatch: ["Raw file failed verification", "A raw file differs from the trusted manifest; nothing was loaded.", null],
  server_config_mismatch: ["Server config failed verification", null, null],
  read_changed_during_ingestion: ["Raw file changed while being read", "Nothing was loaded.", null],
  line_count_mismatch: ["Line counts differ from the manifest", null, null],
  adapter_input_error: ["Malformed raw record", null, null],
  reload_mismatch: ["Reload does not match its recipe", "The data or model differ from when the session was created.", null],
  cancelled_by_shutdown: ["Cancelled by server shutdown", null, "retry"],
};

export const KNOWN_CODES = Object.freeze(Object.keys(T));

export function describe(err) {
  const [title, text, action] = T[err?.code] ?? ["Unexpected error", null, "retry"];
  const msg = err?.message ?? "";
  // the server's own message adds detail only when it says something the description does not
  const detail = text && msg && !text.includes(msg) ? msg : "";
  return { title, text: text ?? msg, detail, code: err?.code ?? "unknown",
           requestId: err?.requestId ?? err?.request_id ?? null, action };
}
