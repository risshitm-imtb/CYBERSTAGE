// Radio group as a segmented control (Phase 6 S2; the Phase 5 theme control's pattern): one tab stop, arrow keys move
// and select as native radios do, Home / End jump. The caller owns the state and is told about each choice.
import { h } from "./dom.js";
import { icon } from "./icons.js";

export function radioGroup({ label, options, value, onChange, describedBy = null }) {
  const btns = options.map((o) => h("button", { type: "button", role: "radio", dataset: { value: o.value },
    on: { click: () => pick(o.value, false) } }, o.icon && icon(o.icon), h("span", { text: o.label })));
  const el = h("div", { class: "segmented", role: "radiogroup", "aria-label": label, "aria-describedby": describedBy,
    on: { keydown } }, btns);
  let cur = value;

  function set(v) {
    cur = v;
    for (const b of btns) { const on = b.dataset.value === v; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
  }
  function pick(v, focus) {
    set(v);
    onChange(v);
    if (focus) btns.find((b) => b.dataset.value === v).focus();
  }
  function keydown(e) {
    const n = options.length, i = options.findIndex((o) => o.value === cur);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : step ? (i + step + n) % n : null;
    if (next === null) return;
    e.preventDefault();
    pick(options[next].value, true);
  }
  set(cur);
  return { el, set };
}
