// Phase 6 S2 preferences kept in this browser: a stored value is one of a fixed list, anything else reads as the
// list's first entry (the default). Every storage access is guarded: the dashboard works without storage.
// Applied as <html data-*> attributes; js/theme-init.js applies the same values before the first paint.
import { BACKGROUND_KEY, MOTION_KEY, NAV_KEY, VIEW_KEY } from "./config.js";

const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function readPref(key, allowed, s = storage()) {
  try { const v = s?.getItem(key); return allowed.includes(v) ? v : allowed[0]; } catch { return allowed[0]; }
}
export function writePref(key, v, s = storage()) {
  try { s?.setItem(key, v); return true; } catch { return false; }
}

function pref(key, allowed, attr) {
  const apply = (v) => { const root = globalThis.document?.documentElement; if (!root) return;
    if (v === allowed[0]) delete root.dataset[attr]; else root.dataset[attr] = v; };
  return {
    allowed,
    get: (s) => readPref(key, allowed, s),
    set(v, s) { writePref(key, v, s); apply(v); globalThis.dispatchEvent?.(new Event("prefs")); },
  };
}

// "reduce" applies the same rules as prefers-reduced-motion (theme.css); "system" follows the OS setting
export const motion = pref(MOTION_KEY, ["system", "reduce"], "motion");
// Phase 8/9: the background globe (data-reactive since Phase 9). "static" draws still frames; "off" hides it (js/globe.js)
export const background = pref(BACKGROUND_KEY, ["globe", "static", "off"], "background");
// Phase 10: Simple view (plain language; technical details folded) or Technical view (identifiers, raw records and every
// Technical details section open). Both render the same records (components/tech.js).
export const view = pref(VIEW_KEY, ["simple", "technical"], "view");

// Phase 10.2: the navigation rail. "auto" (never chosen) shows it expanded, with names and descriptions, on wide screens
// and collapsed to icons up to 1100 px; choosing either state is remembered. <html data-rail="collapsed"> is the effective
// state; js/theme-init.js applies it before the first paint with the same rule.
export const NAV_STATES = ["auto", "expanded", "collapsed"];
export const NARROW_RAIL = "(max-width: 1100px)";
export const railCollapsed = (v, narrow) => v === "collapsed" || (v === "auto" && narrow);
export const nav = {
  allowed: NAV_STATES,
  get: (s) => readPref(NAV_KEY, NAV_STATES, s),
  set(v, s) { writePref(NAV_KEY, v, s); applyNav(); globalThis.dispatchEvent?.(new Event("prefs")); },
};
export function applyNav(v = nav.get()) {
  const root = globalThis.document?.documentElement;
  if (!root) return false;
  const c = railCollapsed(v, globalThis.matchMedia?.(NARROW_RAIL).matches ?? false);
  if (c) root.dataset.rail = "collapsed"; else delete root.dataset.rail;
  return c;
}
