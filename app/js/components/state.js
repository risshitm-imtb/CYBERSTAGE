// Shared block states (design §17): an error keeps the block's frame, says what failed, shows the code and request
// id, and offers one action; loading is flat grey bars at the real size (no shimmer); empty keeps the frame.
import { describe } from "../model/errors.js";
import { MISSING, utc } from "../model/format.js";
import { h } from "./dom.js";

// lastOkMs: when the data still shown below was fetched (§17: "the last good data stays visible with last updated")
export function lastUpdated(ms) {
  const t = ms ? utc(ms / 1000) : MISSING;
  return t === MISSING ? null : `Last updated ${t.slice(11, 16)} UTC; the data below is from then.`;
}

export function errorFrame(err, actions = {}, lastOkMs = null) {
  const d = describe(err);
  const act = d.action && actions[d.action];
  return h("div", { class: "frame-error", role: "alert" },
    h("strong", { text: d.title }),
    lastOkMs && h("p", { class: "small", text: lastUpdated(lastOkMs) }),
    d.text && h("p", { text: d.text }),
    d.detail && h("p", { class: "muted small", text: d.detail }),
    h("p", { class: "code", text: [d.code, d.requestId && `request ${d.requestId}`].filter(Boolean).join(" · ") }),
    act && h("button", { class: "btn small", type: "button", on: { click: act.run } }, act.label));
}

export function loadingRows(cols, rows = 3) {
  return Array.from({ length: rows }, () => h("tr", { "aria-hidden": "true" },
    Array.from({ length: cols }, () => h("td", {}, h("div", { class: "skeleton", style: "height:14px;width:70%" })))));
}

export function emptyRow(cols, text) {
  return h("tr", {}, h("td", { colspan: cols, class: "muted", text }));
}
