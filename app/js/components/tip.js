// Tooltip (5.1 plan §3.9, D-P5). The tip hangs off a real <button>, so keyboard and touch reach it, not only a mouse.
// WCAG 1.4.13: shown on hover, on focus and on tap; the bubble itself is hoverable; Escape dismisses it; a tap elsewhere
// closes a tapped-open tip. The text is a role="tooltip" node linked by aria-describedby (the button keeps its own name).
import { h } from "./dom.js";

let seq = 0;
let wired = false;

function wire() {               // one pair of document listeners, added on first use
  if (wired) return;
  wired = true;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    for (const t of document.querySelectorAll(".tip:hover, .tip:focus-within, .tip[data-open]")) { t.dataset.dismissed = ""; delete t.dataset.open; }
  });
  document.addEventListener("pointerdown", (e) => {
    for (const t of document.querySelectorAll(".tip[data-open]")) if (!t.contains(e.target)) delete t.dataset.open;
  });
}

// above the trigger unless there is no room; shifted sideways to stay 8px inside the viewport. The bubble is measured
// out of flow (fixed): one layout of an unclamped bubble near the edge would permanently widen a phone's layout viewport.
function place(tip) {
  const b = tip.querySelector(".tip-b");
  b.style.position = "fixed";
  const t = tip.getBoundingClientRect(), r = b.getBoundingClientRect();
  b.style.position = "";
  tip.dataset.place = t.top - r.height - 8 < 0 ? "below" : "above";
  const left = t.left + t.width / 2 - r.width / 2, vw = document.documentElement.clientWidth;   // not innerWidth (see above)
  // Phase 6 S6: stay inside the content column too, so a bubble never slides under the fixed sidebar
  const col = tip.closest("main")?.getBoundingClientRect();
  const lo = Math.max(8, (col?.left ?? 0) + 8), hi = Math.min(vw - 8, (col?.right ?? vw) - 8);
  const dx = Math.max(lo - left, 0) + Math.min(hi - (left + r.width), 0);
  b.style.setProperty("--tip-dx", `${Math.round(dx)}px`);
}

// trigger: visible text; text: the explanation; cls: classes for the trigger (e.g. "pill warn")
export function tip(trigger, text, { cls = "" } = {}) {
  wire();
  const id = `tip-${++seq}`;
  const el = h("span", { class: "tip", on: {
      mouseenter: () => place(el), focusin: () => place(el),
      mouseleave: () => delete el.dataset.dismissed,
      focusout: (e) => { if (!el.contains(e.relatedTarget)) { delete el.dataset.dismissed; delete el.dataset.open; } } } },
    h("button", { type: "button", class: `tip-t ${cls}`.trim(), "aria-describedby": id,
      on: { click: () => { delete el.dataset.dismissed; if ("open" in el.dataset) delete el.dataset.open; else { el.dataset.open = ""; place(el); } } } }, trigger),
    h("span", { class: "tip-b", role: "tooltip", id, text }));
  return el;
}
