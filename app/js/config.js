// Constants mirrored from the backend contract (docs/api.md) and the Stage 4.8 design (§12, §14, §21).
const loc = typeof location === "undefined" ? null : location;

export const API_BASE = "http://127.0.0.1:8000/api/v1";
// The one browser origin the backend allows (configs/backend.yaml cors_origins). Opening the page anywhere else
// (e.g. http://localhost:5173) makes every request fail CORS, so the shell warns about it up front.
export const EXPECTED_ORIGIN = "http://127.0.0.1:5173";
export const TIMEOUT_GET_MS = 10_000;
export const TIMEOUT_POST_MS = 30_000;          // a prediction may wait for an ingestion holding the worker slot
export const STATUS_POLL_MS = 30_000;
export const SESSION_POLL_MS = 1_000;           // while a session is queued / loading / verifying
export const LIST_POLL_MS = 15_000;
export const RECIPES_KEY = "nsr.recipes.v1";
export const MAX_RECIPES = 20;
export const THEME_KEY = "nsr.theme.v1";          // "system" | "light" | "dark" (Phase 5 plan §3); js/theme-init.js repeats it
export const MOTION_KEY = "nsr.motion.v1";        // "system" | "reduce" (Phase 6 S2); js/theme-init.js repeats it
export const BACKGROUND_KEY = "nsr.background.v1"; // "globe" | "static" | "off" (Phase 8); js/theme-init.js repeats it
export const NAV_KEY = "nsr.nav.v1";                // "auto" | "expanded" | "collapsed" (Phase 10.2); js/theme-init.js repeats it
export const VIEW_KEY = "nsr.view.v1";              // "simple" | "technical" (Phase 10); js/theme-init.js repeats it
export const INVESTIGATIONS_KEY = "nsr.investigations.v1";   // analyst workspaces (Phase 10), this browser only
export const DOSSIERS_KEY = "nsr.dossiers.v1";               // incident dossiers (Phase 10), this browser only
export const SID_RE = /^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{22}$/;
// ?fixtures=1 reads recorded API responses from app/test/fixtures instead of the network (deterministic screenshots)
export const FIXTURES = !!loc && new URLSearchParams(loc.search).has("fixtures");
// &state=<name> (fixture mode only) overlays one recorded §17 state from app/test/fixtures/states.json
export const FIXTURE_STATE = FIXTURES ? new URLSearchParams(loc.search).get("state") : null;
// &theme=light|dark (fixture mode only) forces a theme for screenshots; it is never stored
export const FIXTURE_THEME = FIXTURES ? new URLSearchParams(loc.search).get("theme") : null;
// fixture mode freezes the clock just after the recorded times, so elapsed and expiry text reads true to the fixtures
export const FIXTURE_NOW_MS = Date.parse("2026-12-08T13:00:30Z");
export const now = () => (FIXTURES ? FIXTURE_NOW_MS : Date.now());
export const pageOrigin = () => (loc ? loc.origin : EXPECTED_ORIGIN);
// Replay (design §11, §12). Server limits are config-only (not in any response), so they are mirrored here; a lowered
// max_activity_bins is still handled, from the 400's details.min_bin_s.
export const MAX_ACTIVITY_BINS = 2000;
export const MAX_TAUS_PER_TIMELINE = 500;
export const TIMELINE_CUTS = Math.min(200, MAX_TAUS_PER_TIMELINE);
export const BIN_LADDER = [60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400];
export const PREDICT_DEBOUNCE_MS = 250;
export const WORKER_WAIT_NOTE_MS = 1_000;       // after this, an unanswered prediction says it waits for the worker
export const JOB_POLL_MS = 1_000;
export const JOB_POLL_SLOW_MS = 2_000;          // after 30 s
export const JOB_KEEPALIVE_EVERY = 10;          // every 10th job poll also GETs the session (GET /jobs does not refresh it)
export const N_SCENARIOS = 8;                   // AIT-ADS: a fold model's bands come from the other N - 1
