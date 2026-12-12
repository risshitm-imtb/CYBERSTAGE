// Kill-chain replay strip (design §11): one SVG, one UTC x-axis, lanes top to bottom: reference steps (overlay on
// only), predicted next stage (timeline output), Wazuh / Suricata / AMiner activity (own linear scale each, topped at
// the lane's p95 under a burst: Phase 5.3 D-R1, model/activity.js laneCap), time axis.
// The one data hue marks only the τ line, its handle and the stage run containing τ. Built on vendor/charts.js
// conventions (Charts.fmt, --grid / --chart-* tokens); it adds lane composition and never compares with the reference.
import { binAt, binLabel, timeTicks } from "../model/activity.js";
import { runAt } from "../model/timeline.js";
import { int, utc } from "../model/format.js";
import { h } from "./dom.js";

const NS = "http://www.w3.org/2000/svg";
const TITLE = 18, AXIS = 24;
function s(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  parent?.append(n);
  return n;
}
const replaceKids = (el, ...kids) => el.replaceChildren(...kids.filter(Boolean));
const fits = (text, w, px = 6.6) => text.length * px + 8 <= w;

export function strip(el, { onTau, onCommit, onStep }) {
  let m = null, svg = null, tauLine = null, runEls = [];
  const handle = h("div", { class: "handle", role: "slider", tabindex: "0", "aria-label": "Cut time τ" });
  const hidden = h("div", { class: "visually-hidden" });
  const clippedBox = h("details", { class: "clipped" });

  function xOf(t) { return ((t - m.d0) / (m.d1 - m.d0)) * m.w; }
  function tOf(x) { return m.d0 + (Math.min(m.w, Math.max(0, x)) / m.w) * (m.d1 - m.d0); }

  function draw(model) {
    m = model;
    const w = Math.max(240, el.clientWidth), phone = w < 500, laneH = phone ? 32 : 48, bandH = 28;
    const { activity, lanes, runs, ref, tau, progress, notObserved } = m;
    m.w = w;
    m.d0 = Math.min(m.range.min, activity?.t0 ?? m.range.min);
    m.d1 = Math.max(m.range.max, activity?.t0 != null ? activity.t0 + activity.n_bins * activity.bin_s : m.range.max);
    svg = s("svg", { width: w, role: "img", class: "strip-svg" });
    let y = 0;
    const title = (text, dim) => { s("text", { x: 0, y: y + 13, class: `lt${dim ? " dim" : ""}` }, svg, text); y += TITLE; };

    // reference lane: grey bands, labelled; never the hue, never a correct/incorrect mark
    if (ref?.steps) {
      title("Reference only (ground truth)");
      for (const st of ref.steps) {
        const x0 = Math.max(0, xOf(st.start)), x1 = Math.min(w, xOf(st.end));
        if (x1 <= x0) continue;
        const g = s("g", {}, svg);
        s("rect", { x: x0, y, width: Math.max(1, x1 - x0), height: bandH, class: "ref" }, g);
        s("title", {}, g, `${st.attack} (${st.stage}) ${utc(st.start)} to ${utc(st.end)}`);
        if (fits(st.attack, x1 - x0)) s("text", { x: x0 + 4, y: y + 18, class: "reft" }, g, st.attack);
      }
      y += bandH + 8;
    }

    // predicted next stage: runs between consecutive cuts; abstentions are gaps on a grey baseline
    title("Predicted next stage (model output at each cut)");
    runEls = [];
    if (runs?.length) {
      const first = xOf(runs[0].start), last = xOf(runs.at(-1).end);
      for (const [a, b] of [[0, first], [last, w]]) if (b - a > 96) s("text", { x: (a + b) / 2, y: y + 18, class: "note", "text-anchor": "middle" }, svg, "not computed");
      for (const r of runs) {
        const x0 = xOf(r.start), x1 = xOf(r.end);
        if (!r.stage) { s("line", { x1: x0, x2: x1, y1: y + bandH - 0.5, y2: y + bandH - 0.5, class: "gap" }, svg); continue; }
        const g = s("g", { class: "run" }, svg);
        s("rect", { x: x0, y, width: Math.max(1, x1 - x0 - 1), height: bandH }, g);
        s("title", {}, g, `${r.stage} from ${utc(r.start)} (${r.cuts} cut${r.cuts > 1 ? "s" : ""})`);
        if (fits(r.code, x1 - x0)) s("text", { x: x0 + 4, y: y + 18, class: "runt" }, g, r.code);
        runEls.push({ g, r });
      }
    } else if (progress) {
      s("rect", { x: 0, y: y + bandH / 2 - 1, width: w * (progress.done / Math.max(1, progress.total)), height: 2, class: "prog" }, svg);
      s("text", { x: w / 2, y: y + 12, class: "note", "text-anchor": "middle" }, svg, `Computing ${int(progress.done)} / ${int(progress.total)} cut times`);
    } else {
      s("line", { x1: 0, x2: w, y1: y + bandH - 0.5, y2: y + bandH - 0.5, class: "base" }, svg);
      s("text", { x: w / 2, y: y + 18, class: "note", "text-anchor": "middle" }, svg, "Run timeline to see the model's output across the span");
    }
    y += bandH + 8;

    // activity: one lane per detector, own linear scale, max labelled; zero bins draw nothing. Under a burst the scale
    // tops out at ln.cap (D-R1): the title says so, a clipped bin is drawn full height with a 2 px break near its top,
    // and its exact count is in its tooltip, the "Clipped bins" list and the hidden table. Counts are never altered.
    const laneTop = y;
    const empty = !activity?.bins?.length;
    const clippedRows = [];
    for (const ln of lanes) {
      const none = notObserved?.includes(ln.src), per = empty ? "" : binLabel(activity.bin_s), capped = ln.clipped > 0;
      const tail = none ? " · no alerts before τ" : "";
      const long = capped ? `${ln.name} · scale 0–${int(ln.cap)} per ${per} · max ${int(ln.max)} · ${int(ln.clipped)} bin${ln.clipped > 1 ? "s" : ""} clipped${tail}` : null;
      title(empty ? `${ln.name} · 0 alerts in this scenario${tail}`
        : capped ? (fits(long, w) ? long : `${ln.name} · 0–${int(ln.cap)} per ${per} · max ${int(ln.max)} · ${int(ln.clipped)} clipped${tail}`)
        : `${ln.name} · max ${int(ln.max)} per ${per}${tail}`, none);
      const g = s("g", { class: `act${none ? " dim" : ""}` }, svg);
      if (!empty) activity.bins.forEach((b, i) => {
        const v = ln.values[i];
        if (!v) return;
        const x0 = xOf(b.t_start), bw = Math.max(1, xOf(b.t_start + activity.bin_s) - x0 - (activity.n_bins < 200 ? 1 : 0));
        if (v > ln.cap) {
          const c = s("g", { class: "clip" }, g);
          s("rect", { x: x0, y, width: bw, height: 2 }, c);
          s("rect", { x: x0, y: y + 4, width: bw, height: laneH - 4 }, c);
          s("title", {}, c, `${ln.name}: ${int(v)} alerts in the ${per} bin from ${utc(b.t_start)}, above the lane scale (0–${int(ln.cap)})`);
          clippedRows.push([ln.name, b.t_start, v]);
          return;
        }
        const hh = Math.max(1, (v / ln.cap) * laneH);
        s("rect", { x: x0, y: y + laneH - hh, width: bw, height: hh }, g);
      });
      s("line", { x1: 0, x2: w, y1: y + laneH + 0.5, y2: y + laneH + 0.5, class: "base" }, svg);
      y += laneH + 6;
    }

    // time axis: UTC ticks on one step, never rotated
    // labels sized to the width (about 7 px per character at 12 px); a label that would touch its neighbour is dropped
    const axisY = y;
    const ticks = timeTicks(m.d0, m.d1, Math.max(2, Math.min(8, Math.floor(w / 110))));
    let lastRight = -Infinity;
    for (const tk of ticks) {
      const x = xOf(tk.t), tw = tk.label.length * 7;
      const anchor = x - tw / 2 < 0 ? "start" : x + tw / 2 > w ? "end" : "middle";
      const left = anchor === "start" ? x : anchor === "end" ? x - tw : x - tw / 2;
      s("line", { x1: x, x2: x, y1: axisY, y2: axisY + 4, class: "base" }, svg);
      if (left < lastRight + 12) continue;
      s("text", { x, y: axisY + 17, class: "lt", "text-anchor": anchor }, svg, tk.label);
      lastRight = left + tw;
    }
    y += AXIS;
    svg.setAttribute("height", y);
    svg.setAttribute("viewBox", `0 0 ${w} ${y}`);
    tauLine = s("line", { y1: 0, y2: axisY, class: "tau" }, svg);
    m.axisY = axisY; m.laneTop = laneTop;

    svg.addEventListener("pointerdown", drag);

    // screen readers: what the strip shows, as tables
    const nz = (activity?.bins ?? []).filter((b) => b.wazuh + b.suricata + b.aminer > 0);
    replaceKids(hidden,
      h("table", {}, h("caption", { text: `Alerts per ${activity ? binLabel(activity.bin_s) : ""} bin (non-empty bins)` }),
        h("tr", {}, ["Bin start (UTC)", "Wazuh", "Suricata", "AMiner"].map((t) => h("th", { text: t }))),
        nz.map((b) => h("tr", {}, h("td", { text: utc(b.t_start) }), h("td", { class: "n", text: b.wazuh }), h("td", { class: "n", text: b.suricata }), h("td", { class: "n", text: b.aminer })))),
      runs?.length ? h("table", {}, h("caption", { text: "Predicted next stage per run of cut times" }),
        h("tr", {}, ["From (UTC)", "To (UTC)", "Predicted next stage"].map((t) => h("th", { text: t }))),
        runs.map((r) => h("tr", {}, h("td", { text: utc(r.start) }), h("td", { text: utc(r.end) }), h("td", { text: r.stage ?? "no prediction" })))) : null);
    // clipped bins as text: exact counts reachable by keyboard and touch, not only by hover
    clippedRows.sort((a, b) => a[1] - b[1]);
    replaceKids(clippedBox, ...(clippedRows.length ? [h("summary", { text: `Clipped bins (${int(clippedRows.length)}): exact counts` }),
      h("table", { class: "clip-list" }, h("thead", {}, h("tr", {}, ["Detector", "Bin start (UTC)", `Alerts per ${binLabel(activity.bin_s)}`].map((t, i) => h("th", { class: i === 2 ? "n" : null, text: t })))),
        h("tbody", {}, clippedRows.map(([n, t, v]) => h("tr", {}, h("td", { text: n }), h("td", { class: "mono", text: utc(t) }), h("td", { class: "n", text: int(v) })))))] : []));
    clippedBox.hidden = !clippedRows.length;
    const focused = document.activeElement === handle;
    el.replaceChildren(svg, handle, hidden, clippedBox);
    if (focused) handle.focus({ preventScroll: true });   // a redraw must not drop keyboard focus from τ
    setTau(tau);
  }

  function setTau(tau) {
    if (!m) return;
    m.tau = tau;
    const x = Math.round(xOf(tau)) + 0.5;
    tauLine.setAttribute("x1", x); tauLine.setAttribute("x2", x);
    handle.style.left = `${x}px`; handle.style.top = `${m.axisY - 5}px`;
    const now = runAt(m.runs ?? [], tau);
    for (const { g, r } of runEls) g.classList.toggle("now", r === now);
    handle.setAttribute("aria-valuemin", m.range.min); handle.setAttribute("aria-valuemax", m.range.max);
    handle.setAttribute("aria-valuenow", tau);
    handle.setAttribute("aria-valuetext", new Date(tau * 1000).toLocaleString("en-GB",
      { timeZone: "UTC", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " UTC");
    const bin = binAt(m.activity, tau);
    svg.setAttribute("aria-label", `Kill-chain replay strip from ${utc(m.d0)} to ${utc(m.d1)}: alerts per detector`
      + `${m.activity ? ` in ${binLabel(m.activity.bin_s)} bins` : ""}${m.runs?.length ? `, predicted next stage at ${m.runs.reduce((a, r) => a + r.cuts, 0)} cut times` : ""}`
      + `${m.ref?.steps ? ", reference-only ground-truth steps" : ""}. Cut time τ ${utc(tau)}${now?.stage ? `, predicted stage there ${now.stage}` : ""}.`);
    return bin;
  }

  // D-R3: a drag works from the SVG and from the handle (which covers the SVG where it sits); one path, one commit on
  // release, so the debounced latest-only queue sees exactly what it saw before
  function drag(e) {
    if (!m || e.button > 0) return;
    const t = e.currentTarget;
    t.setPointerCapture(e.pointerId);
    const at = (ev) => tOf(ev.clientX - svg.getBoundingClientRect().left);
    let last = at(e);
    onTau(last);
    const move = (ev) => onTau(last = at(ev));
    const up = (ev) => {                                    // a cancelled pointer has no usable position: commit the last one
      t.removeEventListener("pointermove", move); t.removeEventListener("pointerup", up); t.removeEventListener("pointercancel", up);
      onCommit(ev.type === "pointerup" ? at(ev) : last);
    };
    t.addEventListener("pointermove", move);
    t.addEventListener("pointerup", up);
    t.addEventListener("pointercancel", up);
  }
  handle.addEventListener("pointerdown", drag);

  handle.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    if (step) onStep(step * (e.shiftKey ? 10 : 1));
    else if (e.key === "Home") onStep("home");
    else if (e.key === "End") onStep("end");
    else return;
    e.preventDefault();
  });
  return { draw, setTau, get width() { return el.clientWidth; } };
}
