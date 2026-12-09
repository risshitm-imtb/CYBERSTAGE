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
export const SID_RE = /^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{22}$/;
// ?fixtures=1 reads recorded API responses from app/test/fixtures instead of the network (deterministic screenshots)
export const FIXTURES = !!loc && new URLSearchParams(loc.search).has("fixtures");
// fixture mode freezes the clock just after the recorded times, so elapsed and expiry text reads true to the fixtures
export const FIXTURE_NOW_MS = Date.parse("2026-12-08T13:00:30Z");
export const now = () => (FIXTURES ? FIXTURE_NOW_MS : Date.now());
export const pageOrigin = () => (loc ? loc.origin : EXPECTED_ORIGIN);
