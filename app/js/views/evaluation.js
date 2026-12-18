// Performance (Phase 8 "Evaluation and Validation"; Phase 10: plain headline first, per-scenario detail under Technical details): the complete documented research results, every figure
// with its report. The same content as Command Center stage 5 (views/judge.js researchBody), with every detail open,
// plus macro-F1 per held-out scenario. Nothing here comes from the API: the API serves no evaluation metric.
import { h, replace } from "../components/dom.js";
import * as J from "../model/judge.js";
import { researchBody } from "./judge.js";
import { techDetails } from "../components/tech.js";

export function mount(root) {
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  replace(root, h("div", { class: "jg jg-ws" },
    h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
      h("h1", { text: "Performance" }),
      h("p", { class: "sim-lead", text: `How well the model predicts an attacker's next step on recorded attacks it never saw. Each of the ${J.N_SCENARIOS} AIT-ADS attacks was predicted by a model trained only on the other ${J.N_SCENARIOS - 1}. Macro-F1 averages how well each of the ${J.N_ACTIONS} possible actions is predicted: 1 is perfect, and always guessing the most common action is the baseline to beat.` }))),
    h("div", { class: "jg-body" }, ...researchBody(true),
      techDetails("Technical details: results per held-out scenario", h("section", { class: "jg-card", "aria-labelledby": "ev-scen-h" },
        h("h2", { id: "ev-scen-h", text: "Next-action macro-F1 per held-out scenario, at 50 % of a step" }),
        h("p", { class: "muted small", text: "Each value rests on 7–8 predictions, so single scenarios vary widely." }),
        h("ul", { class: "jg-cps" }, Object.entries(J.PER_SCENARIO_50).map(([s, v]) => h("li", {},
          h("span", { class: "jg-cp-k", text: s }), h("span", { class: "num strong", text: v.toFixed(2) }),
          h("span", { class: "jg-cp-t", "aria-hidden": "true" }, h("span", { style: `width:${pct(v)}` }))))),
        h("p", { class: "jg-src" }, h("span", { class: "jg-src-k", text: "Research result" }), ` · ${J.SRC.perScenario}`))))));
  return { unmount() {} };
}
