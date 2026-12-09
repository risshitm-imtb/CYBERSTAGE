// Evidence and warnings (design §8, §17): key-value rows (missing values as a grey dash), then the warnings, each
// with its code; in-sample, skipped-records, unknown-type and unmapped-host warnings first (ordered in the model).
import { h } from "./dom.js";

export function evidence(vm) {
  return [
    h("dl", { class: "kv ev" }, vm.evidence.map((e) => [h("dt", { text: e.label }), h("dd", { class: "num", text: e.value })])),
    h("h3", { class: "wh", text: `Warnings (${vm.warnings.length})` }),
    vm.warnings.length
      ? h("ul", { class: "warns" }, vm.warnings.map((w) => h("li", {}, h("span", { class: "mono xs", text: w.code }), h("p", { text: w.message }))))
      : h("p", { class: "muted small", text: "None" }),
    h("h3", { class: "wh inputs-h", text: "Inputs" }),
    h("dl", { class: "kv ev" }, vm.inputs.map((e) => [h("dt", { text: e.label }), h("dd", { class: e.mono ? "mono xs" : "", text: e.value })])),
  ];
}
