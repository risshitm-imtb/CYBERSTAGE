// Vote shares (design §8): Charts.barList, thin; the top class in ink, the rest grey; at most 8 rows per target.
// Labelled "vote share", never probability; the predictor's note is the label's tooltip (tip.js: keyboard, touch, hover).
import { voteShare } from "../model/prediction.js";
import { TARGET_NAME } from "../model/reliability.js";
import { h } from "./dom.js";
import { tip } from "./tip.js";

export function voteShares(vm, emptyText) {
  return h("div", { class: "votes" }, ["next_action", "next_stage"].map((t) => {
    const list = h("div", { class: "chart" });
    if (vm?.votes) window.Charts.barList(list, vm.votes[t], { format: voteShare, thin: true });
    else list.append(h("div", { class: "empty", text: emptyText }));
    return h("div", {}, h("div", { class: "chart-head" }, h("h3", { text: `${TARGET_NAME[t]} · vote share` },
      ), vm?.voteNote ? tip("not a probability", vm.voteNote, { cls: "muted small" }) : null), list);
  }));
}
