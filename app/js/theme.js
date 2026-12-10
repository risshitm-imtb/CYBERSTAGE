// Theme (Phase 5 plan §2.4, §3): the stored choice ("system" | "light" | "dark") resolves against the OS preference and
// is applied as <html data-theme>. Every colour is a CSS variable, so nothing redraws: charts and the strip read
// var(--…) through the cascade. The control is a radio group: arrow keys move and select, as for native radios.
import { FIXTURE_THEME, THEME_KEY } from "./config.js";

export const CHOICES = ["system", "light", "dark"];
export const resolveTheme = (stored, systemDark) => (stored === "dark" || (stored !== "light" && !!systemDark) ? "dark" : "light");

const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
export function readChoice(s = storage()) {
  try { const v = s?.getItem(THEME_KEY); return CHOICES.includes(v) ? v : "system"; } catch { return "system"; }
}
export function writeChoice(v, s = storage()) {
  try { s?.setItem(THEME_KEY, v); return true; } catch { return false; }
}

export function initTheme(ctl) {
  const root = document.documentElement;
  const mq = matchMedia("(prefers-color-scheme: dark)");
  const meta = document.querySelector('meta[name="theme-color"]');
  const radios = [...ctl.querySelectorAll('[role="radio"]')];
  const forced = CHOICES.includes(FIXTURE_THEME) ? FIXTURE_THEME : null;
  let choice = forced ?? readChoice();

  function apply(c) {
    choice = c;
    radios.forEach((b, i) => {
      const on = b.dataset.choice === c;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) ctl.style.setProperty("--i", i);
    });
    const t = resolveTheme(c, mq.matches);
    if (root.dataset.theme !== t) {
      root.classList.add("theme-switching");          // no transition while the colours change (plan §4)
      root.dataset.theme = t;
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
    }
    meta.content = getComputedStyle(root).getPropertyValue("--ground").trim();
  }
  function choose(c, focus) {
    if (!forced) writeChoice(c);
    apply(c);
    if (focus) radios.find((b) => b.dataset.choice === c).focus();
  }

  ctl.addEventListener("click", (e) => { const b = e.target.closest('[role="radio"]'); if (b) choose(b.dataset.choice, false); });
  ctl.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const i = CHOICES.indexOf(choice);
    const next = e.key === "Home" ? 0 : e.key === "End" ? 2 : step ? (i + step + 3) % 3 : null;
    if (next === null) return;
    e.preventDefault();
    choose(CHOICES[next], true);
  });
  mq.addEventListener("change", () => { if (choice === "system") apply(choice); });
  addEventListener("storage", (e) => { if (e.key === THEME_KEY && !forced) apply(readChoice()); });   // other tabs
  apply(choice);
}
