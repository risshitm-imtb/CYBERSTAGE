// AttackTrack: the signature component. One SVG, three layers on one time axis plus the stage ladder above:
//   1. stage ladder   the project's five stages and "End of the attack", in order (ordinal, not time-aligned);
//                     the predicted next new stage is lit violet; the reference stage at τ is marked only when the
//                     reference overlay is on.
//   2. signal ribbon  alerts per minute, mirrored around a midline; observed (before τ) in the system hue, hidden
//                     (at or after τ) as grey under a hatch.
//   3. step band      the documented action windows, dashed: reference only, never a model input.
//   (replay) lanes    one tick row per detector.
//   τ                 a vertical cut with a glass handle; drag, click, or keyboard (role="slider").
//   projection        from τ, a violet dashed arc to the predicted next action, then up to the predicted stage.
// Modes: "story" (Command Center), "replay" (adds detector lanes), "results" (adds the 25/50/75 % checkpoints).
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const R = () => window.RESEARCH;
  const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
  const txt = (parent, x, y, s, cls, anchor = "start") => { const t = el("text", { x, y, class: cls, "text-anchor": anchor }, parent); t.textContent = s; return t; };
  const hhmm = (t) => new Date(t * 1000).toISOString().slice(11, 16);
  const hms = (t) => new Date(t * 1000).toISOString().slice(11, 19);
  const SHORT = { RECON: "Recon", INITIAL_ACCESS: "Access", CREDENTIAL_ACCESS: "Credentials", EXECUTION: "Execution", PRIV_ESC: "Priv. esc.", END: "End" };

  window.AttackTrack = function (host, opts) {
    let o = { mode: "story", showRef: true, lanes: false, prediction: null, fresh: false, ...opts };
    const wrap = document.createElement("div"); wrap.className = "track-wrap"; host.replaceChildren(wrap);
    const handle = document.createElement("div"); handle.className = "handle glass"; handle.tabIndex = 0; handle.setAttribute("role", "slider");
    handle.setAttribute("aria-label", "Prediction cut-off τ"); wrap.appendChild(handle);
    let svg, geo;

    function render() {
      const D = R().illustrative, W = Math.max(320, wrap.clientWidth), narrow = W < 640;
      const gut = o.lanes ? (narrow ? 64 : 92) : 0;
      const yLad = 40, yRib = narrow ? 150 : 168, ribH = narrow ? 50 : 76, yStep = yRib + ribH / 2 + 30, stepH = 22;
      const yLanes = yStep + stepH + 26, laneH = 18, nL = o.lanes ? D.DET.length : 0;
      const yAxis = yLanes + nL * (laneH + 8) + (o.lanes ? 4 : -10);
      const Hh = yAxis + 26;
      const x = (t) => gut + ((t - D.T0) / D.DUR) * (W - gut);
      geo = { x, gut, W, D };
      svg?.remove();
      svg = el("svg", { class: "track", viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, role: "img",
        "aria-label": "Attack track: stage ladder, alert signal before and after τ, documented steps (reference)" });
      wrap.insertBefore(svg, handle);
      const defs = el("defs", {}, svg);
      const pat = el("pattern", { id: "hatch", width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
      el("line", { x1: 0, y1: 0, x2: 0, y2: 7, stroke: "var(--hidden)", "stroke-width": 1 }, pat);
      const tau = o.tau, tx = x(tau);
      const stepAt = D.steps.find((s) => tau >= s.t0 && tau < s.t1) ?? [...D.steps].reverse().find((s) => s.t1 <= tau);
      const refStage = o.showRef && stepAt && o.mode !== "results" ? stepAt.stage : null;
      const pred = o.prediction && o.prediction.tau === tau ? o.prediction : null;

      // 1. stage ladder
      const order = [...R().STAGES, "END"], lx = (i) => gut + 8 + (i * (W - gut - 16)) / (order.length - 1);
      el("line", { x1: lx(0), x2: lx(order.length - 1), y1: yLad, y2: yLad, class: "ladder-line" }, svg);
      const refIdx = refStage ? order.indexOf(refStage) : -1;
      order.forEach((s, i) => {
        const isPred = pred && pred.next_stage === s, isRef = i === refIdx, passed = refIdx > i;
        if (isPred) el("circle", { cx: lx(i), cy: yLad, r: 13, class: "pred-halo" }, svg);
        const node = el("circle", { cx: lx(i), cy: yLad, r: isPred || isRef ? 6 : passed ? 4 : 4.5, class: `ladder-node${isPred ? " pred" : isRef || passed ? " ref" : ""}` }, svg);
        el("title", {}, node).textContent = R().STAGE_NAME[s];
        // labels start at their node (the last one ends at it), so neighbours never collide
        const last = i === order.length - 1, anchor = last ? "end" : "start", ax = lx(i) + (last ? 6 : -6);
        // narrow: only the two stages that matter are named; every node keeps its full name as a tooltip
        const t = narrow && !isPred && !isRef ? null : txt(svg, ax, yLad - 16, narrow || s === "END" ? SHORT[s] : R().STAGE_NAME[s], `ladder-name${isPred ? " pred" : isRef ? " ref" : ""}`, anchor);
        if (isRef) txt(svg, ax, yLad + 24, narrow ? "now (ref.)" : "reference stage at τ", "zone-label", anchor);
        // the projection arrives at the node from below, so this label sits beside its line, not on it
        if (isPred) txt(svg, lx(i) + (last ? -12 : 12), yLad + (narrow && refIdx >= 0 && Math.abs(refIdx - i) === 1 ? 38 : 24), narrow ? "predicted" : "predicted next new stage", "cp-label", anchor);
        t?.setAttribute("aria-hidden", "true");
      });

      // 2. signal ribbon
      const mid = yRib, maxN = Math.max(...D.bins.map((b) => b.n[0] + b.n[1] + b.n[2])), bw = Math.max(1, (W - gut) / D.bins.length - 1);
      el("rect", { x: tx, y: mid - ribH / 2 - 14, width: Math.max(0, W - tx), height: ribH + 28, class: "hidden-zone" }, svg);
      for (const b of D.bins) {
        const n = b.n[0] + b.n[1] + b.n[2]; if (!n) continue;
        const h = Math.max(2, (n / maxN) * ribH), obs = b.t + 60 <= tau;
        el("rect", { x: x(b.t), y: mid - h / 2, width: bw, height: h, rx: Math.min(1, bw / 2), class: obs ? "sig-obs" : "sig-hid" }, svg);
      }
      if (o.mode !== "results" && tx - gut > 150) txt(svg, gut, mid - ribH / 2 - 22, "Observed · sent to the model", "zone-label obs");
      if (W - tx > 170) txt(svg, W, mid - ribH / 2 - 22, "Hidden from the model", "zone-label", "end");

      // 3. documented steps (reference)
      if (o.showRef) {
        txt(svg, gut, yStep - 8, narrow ? "Documented steps · reference" : "Documented steps · reference only, never a model input", "zone-label");
        D.steps.forEach((s, i) => {
          const a = x(s.t0), b = x(s.t1), before = s.t0 < tau;
          const r = el("rect", { x: a, y: yStep, width: Math.max(2, b - a), height: stepH, rx: 3, class: `step${before ? " before" : ""}` }, svg);
          el("title", {}, r).textContent = `${s.action} (${R().STAGE_NAME[s.stage]}), ${hhmm(s.t0)}–${hhmm(s.t1)} UTC · reference`;
          const label = (b - a) > s.action.length * 6.6 + 10 ? s.action : (b - a) > 14 ? String(i + 1) : "";
          if (label) txt(svg, a + 5, yStep + 15, label, `step-label${before ? " before" : ""}`);
        });
      }
      // results mode: evaluation checkpoints at 25 / 50 / 75 % of each step
      if (o.mode === "results") {
        for (const s of D.steps) for (const f of [0.25, 0.5, 0.75]) { const cx = x(s.t0 + (s.t1 - s.t0) * f); el("line", { x1: cx, x2: cx, y1: mid - ribH / 2, y2: yStep + stepH, class: "cp" }, svg); }
        txt(svg, W, yStep + stepH + 16, "Evaluated at 25, 50 and 75 % through each documented step", "cp-label", "end");
      }

      // replay lanes: one tick row per detector
      if (o.lanes) D.DET.forEach((d, j) => {
        const y = yLanes + j * (laneH + 8);
        txt(svg, 0, y + 13, d, "lane-label");
        el("line", { x1: gut, x2: W, y1: y + laneH, y2: y + laneH, class: "axis", opacity: 0.6 }, svg);
        const mx = Math.max(...D.bins.map((b) => b.n[j])) || 1;
        for (const b of D.bins) { if (!b.n[j]) continue; const h = 3 + (b.n[j] / mx) * (laneH - 3), obs = b.t + 60 <= tau;
          el("rect", { x: x(b.t), y: y + laneH - h, width: Math.max(1, bw), height: h, class: `lane-tick${obs ? "" : " h"}` }, svg); }
      });

      // axis
      el("line", { x1: gut, x2: W, y1: yAxis, y2: yAxis, class: "axis" }, svg);
      const every = narrow ? 60 : 30;
      for (let m = 0; m <= 240; m += every) { const t = D.T0 + m * 60, xx = x(t); el("line", { x1: xx, x2: xx, y1: yAxis, y2: yAxis + 4, class: "axis" }, svg);
        txt(svg, xx, yAxis + 18, hhmm(t), "tick-label", m === 0 ? "start" : m === 240 ? "end" : "middle"); }

      // τ
      if (o.mode !== "results") {
        el("line", { x1: tx, x2: tx, y1: mid - ribH / 2 - 14, y2: yAxis, class: "tau-glow" }, svg);
        el("line", { x1: tx, x2: tx, y1: mid - ribH / 2 - 14, y2: yAxis, class: "tau-line" }, svg);
        // projection to the predicted next action and stage
        if (pred) {
          const px = Math.min(W - 10, tx + (narrow ? 34 : 56)), py = mid, sx = lx(order.indexOf(pred.next_stage));
          const path = `M ${tx} ${mid} C ${tx + 18} ${mid - 26}, ${px - 18} ${mid - 26}, ${px} ${py} S ${sx} ${yLad + 40}, ${sx} ${yLad + 8}`;
          el("path", { d: path, class: `proj${o.fresh ? " draw" : ""}` }, svg);
          el("circle", { cx: px, cy: py, r: 11, class: "proj-ring" }, svg);
          el("circle", { cx: px, cy: py, r: 5, class: "proj-node" }, svg);
          const right = px + 160 < W;
          txt(svg, right ? px + 16 : px - 16, py + ribH / 2 + 2, `next · ${pred.next_action}`, "proj-label t-mono", right ? "start" : "end");
        }
        handle.style.display = "";
        handle.style.left = `${tx}px`; handle.style.top = `${mid - ribH / 2 - 52}px`;
        const sm = document.createElement("small"); sm.textContent = "τ"; handle.replaceChildren(sm, document.createTextNode(narrow ? hhmm(tau) : hms(tau)));
        handle.setAttribute("aria-valuemin", D.T0); handle.setAttribute("aria-valuemax", D.T0 + D.DUR); handle.setAttribute("aria-valuenow", tau);
        handle.setAttribute("aria-valuetext", `${hms(tau)} UTC`);
      } else handle.style.display = "none";
      svg.style.height = `${Hh}px`;
      o.fresh = false;  // the projection draws once per prediction, not on every resize
    }

    // interaction: drag on the ribbon or the handle; keyboard on the handle
    const toTau = (clientX) => { const r = wrap.getBoundingClientRect(), D = geo.D; const f = (clientX - r.left - geo.gut) / (geo.W - geo.gut);
      return Math.round(Math.max(D.T0, Math.min(D.T0 + D.DUR, D.T0 + f * D.DUR))); };
    let dragging = false;
    wrap.addEventListener("pointerdown", (e) => { if (o.mode === "results" || !o.onTau || e.clientY - wrap.getBoundingClientRect().top < 70 /* the ladder is not a scrubber */) return; dragging = true; handle.classList.add("grab"); wrap.setPointerCapture(e.pointerId); o.onTau(toTau(e.clientX)); });
    wrap.addEventListener("pointermove", (e) => { if (dragging) o.onTau(toTau(e.clientX)); });
    const end = () => { dragging = false; handle.classList.remove("grab"); };
    wrap.addEventListener("pointerup", end); wrap.addEventListener("pointercancel", end);
    handle.addEventListener("keydown", (e) => {
      if (!o.onTau) return; const D = geo.D, step = (e.shiftKey ? 10 : 1) * 60;
      const m = { ArrowLeft: o.tau - step, ArrowRight: o.tau + step, Home: D.T0, End: D.T0 + D.DUR }[e.key];
      if (m != null) { e.preventDefault(); o.onTau(Math.max(D.T0, Math.min(D.T0 + D.DUR, m))); handle.focus(); }
      if (e.key === "Enter" && o.onPredict) { e.preventDefault(); o.onPredict(); }
    });
    new ResizeObserver(() => render()).observe(wrap);
    render();
    return { update(next) { o = { ...o, ...next }; render(); }, focus() { handle.focus(); } };
  };
})();
