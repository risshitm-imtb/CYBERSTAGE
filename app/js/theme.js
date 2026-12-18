// Theme (Phase 5 plan §2.4, §3; Phase 6 S2): the stored choice ("system" | "light" | "dark") resolves against the OS
// preference and is applied as <html data-theme>. Every colour is a CSS variable, so nothing redraws: charts and the
// strip read var(--…) through the cascade. Controls (Settings radio group, header menu) call setTheme and listen with
// onTheme; this module owns the state.
import { FIXTURE_THEME, THEME_KEY } from "./config.js";
import { readPref, writePref } from "./prefs.js";

export const CHOICES = ["system", "light", "dark"];
export const resolveTheme = (stored, systemDark) => (stored === "dark" || (stored !== "light" && !!systemDark) ? "dark" : "light");
export const readChoice = (s) => readPref(THEME_KEY, CHOICES, s);
export const writeChoice = (v, s) => writePref(THEME_KEY, v, s);

const listeners = new Set();
let choice = "system", forced = null, mq = null;

function apply(c) {
  choice = c;
  const root = document.documentElement, t = resolveTheme(c, mq.matches);
  if (root.dataset.theme !== t) {
    root.classList.add("theme-switching");          // no transition while the colours change (plan §4)
    root.dataset.theme = t;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
  }
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--ground").trim();
  listeners.forEach((fn) => fn(c));
}

export function initTheme() {
  mq = matchMedia("(prefers-color-scheme: dark)");
  forced = CHOICES.includes(FIXTURE_THEME) ? FIXTURE_THEME : null;
  mq.addEventListener("change", () => { if (choice === "system") apply(choice); });
  addEventListener("storage", (e) => { if (e.key === THEME_KEY && !forced) apply(readChoice()); });   // other tabs
  apply(forced ?? readChoice());
}
export const themeChoice = () => choice;
export function setTheme(c) { if (!forced) writeChoice(c); apply(c); }
export function onTheme(fn) { listeners.add(fn); return () => listeners.delete(fn); }
