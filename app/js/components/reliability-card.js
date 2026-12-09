// Reliability card (design §15): one sentence per target, n / correct / accuracy / interval always shown.
import { reliabilityCard } from "../model/reliability.js";
import { h } from "./dom.js";

export function reliability(hr, emptyText) {
  const card = reliabilityCard(hr);
  return h("div", { class: "rel" }, h("h3", { text: card.final ? "Reliability band (procedure-level)" : "Held-out reliability band" }),
    !card.available ? h("p", { class: "muted", text: emptyText ?? card.text })
      : card.rows.map((r) => h("p", {}, h("span", { class: "tgt", text: `${r.target}: ` }),
          r.head && h("strong", { text: `${r.head} ` }), r.text, r.pill && h("span", { class: "pill warn", text: r.pill }))));
}
