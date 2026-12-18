// Phase 11 M0 (R-1): the analyst's declaration that an attack step is in progress at τ. The model is valid only inside
// attack steps and is not an attack detector, and nothing in the alerts can establish that without labels, so the
// server refuses every prediction that does not carry this declaration (and records it with every one that does).
// Nothing is sent until the box is ticked; it starts unticked on every screen.
import { h } from "./dom.js";

export const DECLARE_TEXT = "An attack step is in progress at τ";
export const DECLARE_NOTE = "Required. The model is only valid inside an attack step and is not an attack detector; your declaration is recorded with each prediction.";
export const DECLARE_NEEDED = "Tick “An attack step is in progress at τ” first. The model only predicts inside an attack step; nothing was sent.";

export function declareBox() {
  const box = h("input", { type: "checkbox", class: "decl-in", dataset: { key: "declare" } });
  const say = h("span", { class: "decl-say", role: "status", "aria-live": "polite" });
  box.addEventListener("change", () => { if (box.checked) say.textContent = ""; });
  const el = h("div", { class: "decl" },
    h("label", { class: "decl-l" }, box, h("span", { class: "decl-t" }, h("strong", { text: DECLARE_TEXT }), h("span", { class: "decl-n", text: DECLARE_NOTE }))),
    say);
  return {
    el,
    // true when declared; otherwise says why nothing was sent and moves focus to the box
    ok() { if (box.checked) return true; say.textContent = DECLARE_NEEDED; box.focus(); return false; },
  };
}
