// The Attack Track (Phase 9; evolved from the Phase 6 S5 telemetry strip, which it replaces). One SVG on one UTC x-axis,
// in labelled groups that are never mixed:
//   Observed telemetry - alerts per bin per detector, as served by GET /activity (own linear scale per lane, topped at
//                        the lane's p95 under a burst: Phase 5.3 D-R1, model/activity.js laneCap). Before τ: the model's
//                        input. After τ: hatched and labelled "Hidden after τ · not used": the request sends only τ, and
//                        the server uses only alerts before it.
//   Model output       - the prediction actually received, drawn from the τ it was made at (violet; it draws on once per
//                        new prediction and is marked stale when τ has moved), and in the Workspace the predicted next
//                        stage at each cut of a timeline run (no interpolation between cuts).
//   Ground truth       - reference-only steps, drawn only when the server's overlay is on; never a model input.
// τ is drawn in the text ink (not a series hue): a line, a flag with its time, and a glass handle on the axis. Hovering a
// bin (or focusing / dragging τ) shows a tooltip with the bin's exact span and served counts and its side of τ; the same
// counts are in a hidden table. Moving τ never sends a request: the view's Predict action is the only path to a prediction.
// Lane order is Suricata, Wazuh, AMiner so the neutral Suricata ink sits only beside blue (dataviz adjacency check).
import { SOURCE_NAME, binIndex, binInfo, binLabel, timeTicks } from "../model/activity.js";
import { runAt } from "../model/timeline.js";
import { int, utc } from "../model/format.js";
import { h } from "./dom.js";

const NS = "http://www.w3.org/2000/svg";
const ORDER = ["suricata", "wazuh", "aminer"];
const FLAG = 24, HEAD = 20, AXIS = 26, GROUP_GAP = 14;
const REL = { before: "Before τ · observed, available to the model", contains: "Contains τ · only its alerts before τ are used",
              after: "After τ · hidden from the model, not used" };
function s(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  parent?.append(n);
  return n;
}
const replaceKids = (el, ...kids) => el.replaceChildren(...kids.filter(Boolean));
const fits = (text, w, px = 6.6) => text.length * px + 8 <= w;
const hm = (t) => utc(t).slice(11, 19);

// observedOnly (the Command Center): the observed lanes, τ and the prediction; no timeline runs or ground-truth group.
// The model passed to draw(): range, activity (null while loading), activityError (a message when it failed), lanes, runs,
// progress, ref, tau, notObserved, resultTau, and projection ({ tau, label, stale, draw }: the received prediction).
export function track(el, { onTau, onCommit, onStep, onEnter, observedOnly = false }) {
  let m = null, svg = null, refs = null, runEls = [], dragging = false, hoverI = null;
  const handle = h("div", { class: "handle tk-handle", role: "slider", tabindex: "0", "aria-label": "Cut time τ" }, h("span", { class: "tk-handle-grip", "aria-hidden": "true" }));
  const tipEl = h("div", { class: "tl-tip", "aria-hidden": "true", hidden: true });   // sighted aid; the same counts are in the hidden table
  const hidden = h("div", { class: "visually-hidden" });
  const clippedBox = h("details", { class: "clipped" });

  // the bin holding τ (the last bin when τ is just past the data: τ max is t_last + 1 s)
  const tauBin = () => (m?.activity?.bins?.length ? Math.min(binIndex(m.activity, m.tau), m.activity.bins.length - 1) : -1);
  const xOf = (t) => m.g + ((t - m.d0) / (m.d1 - m.d0)) * m.pw;
  const tOf = (x) => m.d0 + ((Math.min(m.w, Math.max(m.g, x)) - m.g) / m.pw) * (m.d1 - m.d0);

  function draw(model) {
    m = model;
    const w = Math.max(240, el.clientWidth), phone = w < 560;
    const g = phone ? 0 : 132, pw = w - g, laneH = phone ? 22 : 38, bandH = phone ? 22 : 26;
    const { activity, lanes, runs, ref, progress, notObserved } = m;
    Object.assign(m, { w, g, pw, phone });
    m.d0 = Math.min(m.range.min, activity?.t0 ?? m.range.min);
    m.d1 = Math.max(m.range.max, activity?.t0 != null ? activity.t0 + activity.n_bins * activity.bin_s : m.range.max);
    svg = s("svg", { width: w, role: "img", class: `strip-svg${phone ? " phone" : ""}` });
    const defs = s("defs", {}, svg);
    const pat = s("pattern", { id: "tl-hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
    s("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "hatch" }, pat);
    const gridG = s("g", { class: "grid" }, svg);
    let y = FLAG;

    // group label: in the gutter on wide plots, a line of its own on the phone
    const group = (name, sub) => {
      if (phone) { s("text", { x: 0, y: y + 11, class: "grp" }, svg, name); y += 16; }
      else { s("text", { x: 0, y: y + 11, class: "grp" }, svg, name); if (sub) s("text", { x: 0, y: y + 25, class: "grp-sub" }, svg, sub); }
    };
    const laneLabel = (name, sub, src, dim) => {      // gutter: dot, name, scale; phone: one line above the lane
      const lg = s("g", { class: `ll${dim ? " dim" : ""}` }, svg);
      if (phone) {
        if (src) s("circle", { cx: 4, cy: y + 8, r: 3.5, class: `dot s-${src}` }, lg);
        s("text", { x: src ? 12 : 0, y: y + 12, class: "lt" }, lg, sub ? `${name} · ${sub}` : name);
        y += 16;
        return;
      }
      if (src) s("circle", { cx: 4, cy: y + 10, r: 3.5, class: `dot s-${src}` }, lg);
      s("text", { x: src ? 12 : 0, y: y + 14, class: "ln" }, lg, name);
      if (sub) s("text", { x: src ? 12 : 0, y: y + 28, class: "lt" }, lg, sub);
    };

    // ---- observed telemetry ----
    const obsTop = y;
    // phones: no group line here; the band below names both sides of τ ("Observed · model input" / "Hidden")
    const headY = y;                                    // the band that names each side of τ (and, wide, the group)
    if (!phone) s("text", { x: 0, y: y + 13, class: "grp" }, svg, "OBSERVED");
    y += HEAD;
    const empty = !activity?.bins?.length;
    const per = empty ? "" : binLabel(activity.bin_s);
    const clippedRows = [];
    const byName = Object.fromEntries(lanes.map((l) => [l.src, l]));
    const lanesTop = y;
    for (const src of ORDER) {
      const ln = byName[src];
      if (!ln) continue;
      const none = notObserved?.includes(src), capped = ln.clipped > 0;
      const sub = empty ? (activity ? "0 alerts" : m.activityError ? "unavailable" : "loading") : capped ? `0–${int(ln.cap)} / ${per} · ${int(ln.clipped)} clipped` : `max ${int(ln.max)} / ${per}`;
      laneLabel(ln.name, none ? `${sub} · none before τ` : sub, src, none);
      const gg = s("g", { class: `act s-${src}${none ? " dim" : ""}` }, svg);
      if (!empty) activity.bins.forEach((b, i) => {
        const v = ln.values[i];
        if (!v) return;
        const x0 = xOf(b.t_start), bw = Math.max(1, xOf(b.t_start + activity.bin_s) - x0 - (activity.n_bins < 200 ? 1 : 0));
        if (v > ln.cap) {                                 // clipped (D-R1): full height, a 2 px break near the top
          s("rect", { x: x0, y, width: bw, height: 2 }, gg);
          s("rect", { x: x0, y: y + 4, width: bw, height: laneH - 4, class: "clip" }, gg);
          clippedRows.push([ln.name, b.t_start, v]);
          return;
        }
        const hh = Math.max(1, (v / ln.cap) * laneH);
        s("rect", { x: x0, y: y + laneH - hh, width: bw, height: hh }, gg);
      });
      s("line", { x1: g, x2: w, y1: y + laneH + 0.5, y2: y + laneH + 0.5, class: "base" }, svg);
      y += laneH + (phone ? 6 : 10);
    }
    const obsBottom = y - (phone ? 6 : 10) + 1;
    if (empty && (m.activityError || !activity)) {           // loading or unavailable: say so across the lanes, never draw zeros as data
      s("text", { x: g + pw / 2, y: (lanesTop + obsBottom) / 2 + 4, class: `note tk-state${m.activityError ? " err" : ""}`, "text-anchor": "middle" }, svg,
        m.activityError ? `Telemetry unavailable: ${m.activityError}` : "Loading telemetry…");
    }

    // ---- model output: the prediction received at its τ ----
    let projY = null;
    if (m.projection) {
      y += GROUP_GAP;
      group(phone ? "MODEL OUTPUT · PREDICTION AT τ" : "MODEL OUTPUT", phone ? null : "prediction at τ");
      projY = y + bandH / 2;
      y += bandH;
    }

    // ---- model output (timeline runs) ----
    runEls = [];
    if (!observedOnly) {
    y += GROUP_GAP;
    group(phone ? "MODEL OUTPUT" : "MODEL OUTPUT", phone ? null : "Run timeline");
    if (phone) laneLabel("Predicted next stage at each cut", null, null, false);
    runEls = [];
    if (runs?.length) {
      const first = xOf(runs[0].start), last = xOf(runs.at(-1).end);
      for (const [a, b] of [[g, first], [last, w]]) if (b - a > 96) s("text", { x: (a + b) / 2, y: y + bandH / 2 + 4, class: "note", "text-anchor": "middle" }, svg, "not computed");
      for (const r of runs) {
        const x0 = xOf(r.start), x1 = xOf(r.end);
        if (!r.stage) { s("line", { x1: x0, x2: x1, y1: y + bandH - 0.5, y2: y + bandH - 0.5, class: "gap" }, svg); continue; }
        const rg = s("g", { class: "run" }, svg);
        s("rect", { x: x0, y, width: Math.max(1, x1 - x0 - 1), height: bandH, rx: 2 }, rg);
        s("title", {}, rg, `Predicted next stage ${r.stage} from ${utc(r.start)} (${r.cuts} cut${r.cuts > 1 ? "s" : ""})`);
        if (fits(r.code, x1 - x0)) s("text", { x: x0 + 5, y: y + bandH / 2 + 4, class: "runt" }, rg, r.code);
        runEls.push({ g: rg, r });
      }
    } else if (progress) {
      s("rect", { x: g, y: y + bandH / 2 - 1, width: pw * (progress.done / Math.max(1, progress.total)), height: 2, class: "prog" }, svg);
      s("text", { x: g + pw / 2, y: y + bandH / 2 - 5, class: "note", "text-anchor": "middle" }, svg, `Computing ${int(progress.done)} / ${int(progress.total)} cut times`);
    } else {
      s("rect", { x: g, y, width: pw, height: bandH, rx: 2, class: "empty-band" }, svg);
      s("text", { x: g + pw / 2, y: y + bandH / 2 + 4, class: "note", "text-anchor": "middle" }, svg,
        phone ? "Run timeline for the model's output at each cut" : "Run timeline to see the model's predicted next stage at cut times across the span");
    }
    y += bandH;
    }

    // ---- ground truth (reference only; overlay on) ----
    if (ref?.steps && !observedOnly) {
      y += GROUP_GAP;
      group("GROUND TRUTH", "reference only");
      if (phone) laneLabel("Reference steps · never a model input", null, null, false);
      for (const st of ref.steps) {
        const x0 = Math.max(g, xOf(st.start)), x1 = Math.min(w, xOf(st.end));
        if (x1 <= x0) continue;
        const rg = s("g", {}, svg);
        s("rect", { x: x0, y, width: Math.max(1, x1 - x0), height: bandH, class: "ref" }, rg);
        s("title", {}, rg, `Ground truth (reference only): ${st.attack} (${st.stage}) ${utc(st.start)} to ${utc(st.end)}`);
        if (fits(st.attack, x1 - x0)) s("text", { x: x0 + 5, y: y + bandH / 2 + 4, class: "reft" }, rg, st.attack);
      }
      y += bandH;
    }
    y += 10;

    // ---- time axis: UTC ticks on one round step, never rotated; a label that would touch its neighbour is dropped ----
    const axisY = y;
    s("line", { x1: g, x2: w, y1: axisY + 0.5, y2: axisY + 0.5, class: "axis" }, svg);
    const ticks = timeTicks(m.d0, m.d1, Math.max(2, Math.min(8, Math.floor(pw / 110))));
    let lastRight = -Infinity;
    for (const tk of ticks) {
      const x = xOf(tk.t), tw = tk.label.length * 6.8;
      s("line", { x1: x, x2: x, y1: FLAG + 2, y2: axisY, class: "gl" }, gridG);
      s("line", { x1: x, x2: x, y1: axisY, y2: axisY + 4, class: "base" }, svg);
      const anchor = x - tw / 2 < g ? "start" : x + tw / 2 > w ? "end" : "middle";
      const left = anchor === "start" ? x : anchor === "end" ? x - tw : x - tw / 2;
      if (left < lastRight + 12) continue;
      s("text", { x, y: axisY + 18, class: "lt", "text-anchor": anchor }, svg, tk.label);
      lastRight = left + tw;
    }
    y += AXIS;
    svg.setAttribute("height", y);
    svg.setAttribute("viewBox", `0 0 ${w} ${y}`);

    // ---- τ: the after-τ region over the observed lanes, the side labels, the hover column, the line and the flag ----
    refs = {
      hov: s("rect", { y: lanesTop - 2, height: obsBottom - lanesTop + 4, class: "hov", visibility: "hidden" }, svg),
      shade: s("rect", { y: headY, height: obsBottom - headY, class: "after" }, svg),
      hatch: s("rect", { y: headY, height: obsBottom - headY, class: "after-hatch", fill: "url(#tl-hatch)" }, svg),
      inL: s("text", { y: headY + 13, class: "side-l", "text-anchor": "end" }, svg),
      proj: s("g", { class: "tk-proj-g" }, svg),
      outL: s("text", { y: headY + 13, class: "side-r" }, svg),
      res: s("line", { y1: headY, y2: axisY, class: "res", visibility: "hidden" }, svg),
      line: s("line", { y1: FLAG - 2, y2: axisY, class: "tau" }, svg),
      flag: s("g", { class: "flag" }, svg),
    };
    if (phone) svg.querySelectorAll(".ll").forEach((n) => svg.insertBefore(n, refs.line));   // phone labels sit in the plot: keep them above the after-τ shade
    refs.flagBox = s("rect", { y: 2, height: FLAG - 6, rx: 4 }, refs.flag);
    refs.flagText = s("text", { y: FLAG - 9, "text-anchor": "middle" }, refs.flag);
    m.axisY = axisY; m.obsTop = obsTop;
    if (m.projection && projY !== null) drawProjection(m.projection, projY);

    svg.addEventListener("pointerdown", drag);
    svg.addEventListener("pointermove", hover);
    svg.addEventListener("pointerleave", () => { hoverI = null; if (!dragging && document.activeElement !== handle) showTip(null); });

    // screen readers: what the timeline shows, as tables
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
    el.replaceChildren(svg, handle, tipEl, hidden, clippedBox);
    if (focused) handle.focus({ preventScroll: true });   // a redraw must not drop keyboard focus from τ
    setTau(m.tau);
    if (focused || dragging) showTip(tauBin(), true);
  }

  function setTau(tau) {
    if (!m) return;
    m.tau = tau;
    const x = Math.round(xOf(tau)) + 0.5, w = m.w;
    refs.line.setAttribute("x1", x); refs.line.setAttribute("x2", x);
    refs.shade.setAttribute("x", x); refs.shade.setAttribute("width", Math.max(0, w - x));
    refs.hatch.setAttribute("x", x); refs.hatch.setAttribute("width", Math.max(0, w - x));
    // side labels: "Model input" left of τ, "Not used for prediction" right of it, each only where it fits
    const left = x - m.g, right = w - x;
    refs.inL.setAttribute("x", x - 8);
    refs.inL.textContent = left > 170 ? "Observed · model input" : left > 80 ? "Observed" : "";
    refs.outL.setAttribute("x", x + 8);
    refs.outL.textContent = right > 190 ? "Hidden after τ · not used" : right > 70 ? "Hidden" : "";
    const label = `τ ${hm(tau)}`, fw = label.length * 6.9 + 14;
    const fx = Math.min(w - fw / 2, Math.max(m.g + fw / 2, x));
    refs.flagBox.setAttribute("x", fx - fw / 2); refs.flagBox.setAttribute("width", fw);
    refs.flagText.setAttribute("x", fx); refs.flagText.textContent = label;
    const rt = m.resultTau;                              // the τ of a result that no longer matches the handle
    if (rt != null && rt !== tau && rt >= m.d0 && rt <= m.d1) {
      const rx = Math.round(xOf(rt)) + 0.5;
      refs.res.setAttribute("x1", rx); refs.res.setAttribute("x2", rx); refs.res.setAttribute("visibility", "visible");
    } else refs.res.setAttribute("visibility", "hidden");
    handle.style.left = `${x}px`; handle.style.top = `${m.axisY}px`;
    const now = runAt(m.runs ?? [], tau);
    for (const { g, r } of runEls) g.classList.toggle("now", r === now);
    handle.setAttribute("aria-valuemin", m.range.min); handle.setAttribute("aria-valuemax", m.range.max);
    handle.setAttribute("aria-valuenow", tau);
    handle.setAttribute("aria-valuetext", new Date(tau * 1000).toLocaleString("en-GB",
      { timeZone: "UTC", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " UTC");
    svg.setAttribute("aria-label", `Telemetry timeline from ${utc(m.d0)} to ${utc(m.d1)}: alerts per detector`
      + `${m.activity ? ` in ${binLabel(m.activity.bin_s)} bins` : ""}${m.runs?.length ? `, predicted next stage at ${m.runs.reduce((a, r) => a + r.cuts, 0)} cut times` : ""}`
      + `${m.ref?.steps ? ", reference-only ground-truth steps" : ""}. Cut time τ ${utc(tau)}; alerts at or after τ are hidden from the model`
      + `${m.projection ? `; prediction received at ${utc(m.projection.tau)}: ${m.projection.label}${m.projection.stale ? " (for an earlier τ)" : ""}` : ""}`
      + `${now?.stage ? `; predicted stage there ${now.stage}` : ""}.`);
    if (dragging || document.activeElement === handle) showTip(tauBin(), true);
  }

  // the prediction actually received: a violet line from its τ into the hidden side, ending in the answer. It shows that
  // the model speaks about what comes after τ; its length is not a time and carries no meaning. Drawn on once per new
  // prediction (.draw, theme.css L1); marked stale (dashed, faded) when τ has moved since.
  function drawProjection(p, py) {
    const x = Math.round(xOf(p.tau)) + 0.5, label = p.label, tw = label.length * 7 + 20;
    const room = m.w - x, right = room >= Math.min(160, tw + 40);
    const len = right ? Math.max(28, Math.min(120, room - tw - 6)) : -Math.max(28, Math.min(120, x - m.g - tw - 6));
    const g = refs.proj;
    g.setAttribute("class", `tk-proj-g${p.stale ? " stale" : ""}`);
    s("circle", { cx: x, cy: py, r: 3.5, class: "tk-proj-dot" }, g);
    s("line", { x1: x, x2: x + len, y1: py, y2: py, pathLength: 1, class: `tk-proj${p.draw && !p.stale ? " draw" : ""}` }, g);
    const lx = x + len + (right ? 8 : -8);
    s("text", { x: lx, y: py + 4, class: "tk-proj-t", "text-anchor": right ? "start" : "end" }, g, label);
  }

  // tooltip for bin i: exact span, served counts per detector, total, and its side of τ. Anchored at the pointer's bin
  // (hover) or at τ (keyboard focus, dragging). Kept inside the strip.
  function showTip(i, atTau = false) {
    const info = i == null || i < 0 ? null : binInfo(m?.activity, i, m.tau);
    if (!info) { tipEl.hidden = true; refs?.hov.setAttribute("visibility", "hidden"); return; }
    const x0 = xOf(info.start), x1 = xOf(info.end);
    refs.hov.setAttribute("x", x0); refs.hov.setAttribute("width", Math.max(1, x1 - x0)); refs.hov.setAttribute("visibility", "visible");
    replaceKids(tipEl,
      h("p", { class: "tl-tip-h" }, h("span", { class: "mono", text: `${hm(info.start)}–${hm(info.end)} UTC` }), h("span", { class: "muted", text: ` · ${binLabel(m.activity.bin_s)} bin` })),
      h("p", { class: "muted xs", text: utc(info.start).slice(0, 10) }),
      h("dl", {}, ORDER.map((src) => [h("dt", {}, h("span", { class: `dot s-${src}` }), SOURCE_NAME[src]), h("dd", { text: int(info.counts[src]) })]),
        h("dt", { class: "tot", text: "Total" }), h("dd", { class: "tot", text: int(info.total) })),
      h("p", { class: `tl-tip-rel ${info.rel}`, text: REL[info.rel] }));
    tipEl.hidden = false;
    const tw = tipEl.offsetWidth, cx = atTau ? xOf(m.tau) : (x0 + x1) / 2;
    tipEl.style.left = `${Math.min(m.w - tw, Math.max(0, cx - tw / 2))}px`;
    tipEl.style.top = `${Math.max(0, m.obsTop - 4)}px`;
    tipEl.style.transform = "translateY(-100%)";
  }

  function hover(e) {
    if (dragging || !m?.activity?.bins?.length || e.pointerType === "touch") return;
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, yy = e.clientY - r.top;
    if (x < m.g || yy > m.axisY) { hoverI = null; return showTip(document.activeElement === handle ? tauBin() : null, true); }
    const i = binIndex(m.activity, tOf(x));
    if (i === hoverI) return;
    hoverI = i;
    showTip(i);
  }

  // D-R3: a drag works from the SVG and from the handle (which covers the SVG where it sits); one path, one commit on
  // release. Moving τ never sends a request (S5: predictions are explicit).
  function drag(e) {
    if (!m || e.button > 0) return;
    const t = e.currentTarget;
    t.setPointerCapture(e.pointerId);
    dragging = true;
    const at = (ev) => tOf(ev.clientX - svg.getBoundingClientRect().left);
    let last = at(e);
    onTau(last);
    const move = (ev) => onTau(last = at(ev));
    const up = (ev) => {                                    // a cancelled pointer has no usable position: commit the last one
      t.removeEventListener("pointermove", move); t.removeEventListener("pointerup", up); t.removeEventListener("pointercancel", up);
      dragging = false;
      onCommit(ev.type === "pointerup" ? at(ev) : last);
      if (ev.pointerType === "touch" || document.activeElement !== handle) showTip(null);
    };
    t.addEventListener("pointermove", move);
    t.addEventListener("pointerup", up);
    t.addEventListener("pointercancel", up);
  }
  handle.addEventListener("pointerdown", drag);
  handle.addEventListener("focus", () => showTip(tauBin(), true));
  handle.addEventListener("blur", () => { if (!dragging) showTip(null); });

  handle.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    if (step) onStep(step * (e.shiftKey ? 10 : 1));
    else if (e.key === "Home") onStep("home");
    else if (e.key === "End") onStep("end");
    else if (e.key === "Enter") onEnter?.();
    else if (e.key === "Escape") { showTip(null); return; }
    else return;
    e.preventDefault();
  });
  return { draw, setTau, get width() { return el.clientWidth; } };
}
