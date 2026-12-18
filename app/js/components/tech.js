// Phase 10: Simple and Technical views over the same records. A page renders every record once; the view only decides
// what is unfolded. `techDetails` is the one "Technical details" disclosure (open in Technical view, folded in Simple
// view, always openable); `term` shows a plain name and, in Technical view, the original identifier beside it.
import { h } from "./dom.js";
import { icon } from "./icons.js";

export const isTechnical = () => globalThis.document?.documentElement.dataset.view === "technical";

export function techDetails(summary, ...kids) {
  return h("details", { class: "tech", open: isTechnical() },
    h("summary", {}, icon("layers"), h("span", { text: summary ?? "Technical details" })),
    h("div", { class: "tech-b" }, ...kids));
}

export function term(plain, technical) {
  return h("span", { class: "term" }, plain,
    technical && technical !== plain ? h("code", { class: "tech-name", text: technical }) : null);
}

// the view switched: unfold or fold every Technical details section on the page
export function syncTechDetails(root = globalThis.document) {
  const on = isTechnical();
  for (const d of root?.querySelectorAll?.("details.tech") ?? []) d.open = on;
}
