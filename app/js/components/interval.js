// Interval plot and bar list (Phase 6 S6). Plain HTML on a fixed scale, so it is crisp at every width and needs no
// resize handling. Each row draws only served values: a dot for the accuracy and a whisker for the 95 % interval. An
// empty band has no dot (it says "No checkpoints"); a row without an interval has no whisker. A Small sample row has a
// hollow dot plus a labelled pill, so colour is never the only signal. Each row carries one sentence for screen readers
// and the visual marks are hidden from them.
import { h } from "./dom.js";

const f3 = (v) => v.toFixed(3);
const pct = (v) => `${(Math.min(1, Math.max(0, v)) * 100).toFixed(2)}%`;
const TICKS = [0, 0.25, 0.5, 0.75, 1];

export function sentence(r) {
  if (r.empty) return `${r.label}${r.range ? ` (${r.range})` : ""}: no checkpoints.`;
  return `${r.label}${r.range ? ` (${r.range})` : ""}: accuracy ${f3(r.acc)}, ${r.correct} of ${r.n} correct, ` +
    (r.lo !== null && r.hi !== null ? `95 % interval ${f3(r.lo)} to ${f3(r.hi)}` : "no interval") +
    (r.small ? ", small sample." : ".");
}

// rows: [{ id, label, range?, empty, acc, lo, hi, n, correct, small }]; ref: { value } drawn as a dashed line (the caller
// names it in a legend line); selected: the id to mark (the table chosen in the selector)
export function intervalPlot({ label, rows, ref = null, selected = null, cls = "" }) {
  const grid = TICKS.map((t) => h("span", { class: "ip-grid", style: `left:${pct(t)}` }));
  return h("div", { class: `ip ${cls}`.trim(), role: "group", "aria-label": label },
    h("ul", { class: "ip-rows" }, rows.map((r) => {
      const sel = selected !== null && r.id === selected;
      return h("li", { class: `ip-row${sel ? " is-sel" : ""}${r.empty ? " is-empty" : ""}`, title: sentence(r) },
        h("span", { class: "visually-hidden", text: sentence(r) + (sel ? " Selected table." : "") }),
        h("span", { class: "ip-l", "aria-hidden": "true" }, h("span", { class: "ip-name", text: r.label }),
          r.range && h("span", { class: "ip-range", text: r.range })),
        h("span", { class: "ip-track", "aria-hidden": "true" }, grid.map((g) => g.cloneNode()),
          ref && h("span", { class: "ip-ref", style: `left:${pct(ref.value)}` }),
          r.empty ? h("span", { class: "ip-none", text: "No checkpoints" }) : [
            r.lo !== null && r.hi !== null && h("span", { class: "ip-ci", style: `left:${pct(r.lo)};width:calc(${pct(r.hi)} - ${pct(r.lo)})` }),
            h("span", { class: `ip-dot${r.small ? " hollow" : ""}`, style: `left:${pct(r.acc)}` })]),
        h("span", { class: "ip-v", "aria-hidden": "true" }, r.empty
          ? h("span", { class: "muted", text: "—" })
          : [h("span", { class: "num strong", text: f3(r.acc) }), h("span", { class: "num muted", text: `${r.correct}/${r.n}` }),
             r.small && h("span", { class: "pill warn ip-flag", text: "Small sample" }),
             r.lo === null && h("span", { class: "muted ip-flag", text: "no interval" })]));
    })),
    h("div", { class: "ip-axis", "aria-hidden": "true" }, h("span"),
      h("span", { class: "ip-ticks" }, TICKS.map((t) => h("span", { style: `left:${pct(t)}`, text: t === 0 || t === 1 ? String(t) : t.toFixed(2) }))),
      h("span")));
}

// a bar per row from zero, labelled with its value (checkpoint coverage); max sets the scale
export function barList({ label, rows, max, unit = "" }) {
  return h("ul", { class: "bars", "aria-label": label }, rows.map((r) =>
    h("li", { class: "bar-row" },
      h("span", { class: "bar-l", text: r.label }),
      h("span", { class: "bar-track", "aria-hidden": "true" }, h("span", { class: "bar", style: `width:${pct(max ? r.value / max : 0)}` })),
      h("span", { class: "bar-v num", text: String(r.value) }, unit && h("span", { class: "visually-hidden", text: ` ${unit}` })))));
}
