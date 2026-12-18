// Dropdown select (Phase 6 S2): a button that opens a listbox (WAI-ARIA "select-only combobox" pattern, simplified to
// button + listbox). Keyboard: ↓ / ↑ / Enter / Space open it on the selected option; ↑ ↓ Home End and a typed letter
// move; Enter or Space chooses; Escape closes and returns focus to the button; Tab closes. A pointer press outside
// closes it. The list is position: fixed, opened below the button (above when there is no room) and kept 8 px inside
// the viewport, so it is never clipped by a panel. It closes on resize and scroll instead of drifting.
import { h, replace } from "./dom.js";
import { icon } from "./icons.js";

let seq = 0;

// pure key model (tested): the next active index, or an action
export function menuKey(key, active, n) {
  switch (key) {
    case "ArrowDown": return { active: Math.min(n - 1, active + 1) };
    case "ArrowUp": return { active: Math.max(0, active - 1) };
    case "Home": return { active: 0 };
    case "End": return { active: n - 1 };
    case "Enter": case " ": return { action: "choose" };
    case "Escape": return { action: "close" };
    case "Tab": return { action: "tab" };
    default: return null;
  }
}
// next option after `from` whose label starts with ch (wraps); `from` when none does
export function typeahead(labels, from, ch) {
  for (let k = 1; k <= labels.length; k++) {
    const i = (from + k) % labels.length;
    if (labels[i].toLowerCase().startsWith(ch.toLowerCase())) return i;
  }
  return from;
}

export function selectMenu({ label, options, value, onChange, iconOnly = false }) {
  const id = `menu-${++seq}`;
  let cur = value, active = 0;
  const trigger = h("button", { type: "button", class: `btn ${iconOnly ? "ghost icon" : ""} menu-trigger`.trim(),
    "aria-haspopup": "listbox", "aria-expanded": "false", "aria-controls": id,
    on: { click: () => (list.hidden ? show(selected()) : hide(true)), keydown: onTriggerKey } });
  const opts = options.map((o, i) => h("div", { role: "option", id: `${id}-${i}`, class: "menu-opt",
    on: { click: () => choose(i), pointermove: () => activate(i) } },
    o.icon && icon(o.icon), h("span", { text: o.label }), icon("check", "menu-check")));
  const list = h("div", { class: "menu-list", role: "listbox", id, tabindex: "-1", "aria-label": label, hidden: true,
    on: { keydown: onListKey, focusout: (e) => { if (!el.contains(e.relatedTarget)) hide(false); } } }, opts);
  const el = h("div", { class: "menu" }, trigger, list);

  const selected = () => Math.max(0, options.findIndex((o) => o.value === cur));
  function render() {
    const o = options[selected()];
    replace(trigger, o.icon && icon(o.icon), !iconOnly && h("span", { text: o.label }), !iconOnly && icon("chevron-down", "chev"));
    trigger.setAttribute("aria-label", `${label}: ${o.label}`);
    opts.forEach((n, i) => n.setAttribute("aria-selected", String(i === selected())));
  }
  function place() {
    const t = trigger.getBoundingClientRect(), r = list.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const below = t.bottom + 6 + r.height <= vh - 8 || t.top - 6 - r.height < 8;
    const left = Math.min(Math.max(8, t.right - r.width), vw - 8 - r.width);
    list.style.left = `${Math.round(left)}px`;
    list.style.top = `${Math.round(below ? t.bottom + 6 : t.top - 6 - r.height)}px`;
    list.dataset.place = below ? "below" : "above";
  }
  const outside = (e) => { if (!el.contains(e.target)) hide(false); };
  const away = () => hide(false);
  function show(at) {
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    place();
    activate(at);
    list.focus({ preventScroll: true });
    document.addEventListener("pointerdown", outside, true);
    addEventListener("resize", away); addEventListener("scroll", away, true);
  }
  function hide(focus) {
    if (list.hidden) return;
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    removeEventListener("resize", away); removeEventListener("scroll", away, true);
    if (focus) trigger.focus();
  }
  function activate(i) {
    active = i;
    opts.forEach((n, k) => n.classList.toggle("active", k === i));
    list.setAttribute("aria-activedescendant", opts[i].id);
  }
  function choose(i) {
    const changed = options[i].value !== cur;
    cur = options[i].value;
    render();
    hide(true);
    if (changed) onChange(cur);
  }
  function onTriggerKey(e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    show(selected());
  }
  function onListKey(e) {
    const r = menuKey(e.key, active, options.length);
    if (!r) {
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) activate(typeahead(options.map((o) => o.label), active, e.key));
      return;
    }
    if (r.action === "tab") return;                         // focus moves on; focusout closes the list
    e.preventDefault();
    if (r.action === "choose") choose(active);
    else if (r.action === "close") hide(true);
    else activate(r.active);
  }
  render();
  return { el, set(v) { cur = v; render(); } };
}
