// Phase 10: the Attack Simulation's network environment, drawn as SVG (crisp, accessible, cheap). Shared by the
// Environment page and Presentation Mode. Every node is a host of the FICTITIOUS lab in the simulation file; every arc is
// a simulated event that has already played (last 90 simulated seconds; Phase 11: drawn as one directed flow per host
// pair, with its event count); every travelling pulse is one of the newest
// events; every badge counts the rule matches pinned on that host. The perimeter is the boundary between the external
// and lab documentation address ranges (there is no firewall device in the simulation). Positions mean nothing
// geographic. Static layers are built once; update() changes only classes, arcs, pulses and badges.
import { VIEW, ZONES, arcPath, flows, layoutLab } from "./topology.js";

const NS = "http://www.w3.org/2000/svg";
let seq = 0;
export function sv(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? "" : v);
  if (text !== undefined) n.textContent = text;
  parent?.append(n);
  return n;
}

export const ROLE_SHORT = (role) => (/WordPress/.test(role) ? "Web server" : /^Administrator/.test(role) ? "Admin workstation"
  : /attacker/i.test(role) ? "Attacker" : /^Employee/.test(role) ? "Workstation" : role);

// a point at u (0..1) along the arc arcPath(a, b) draws
// Phase 11 M1: the same arc, ending at the rim of the destination node (r away from its centre) so an arrowhead shows
// the direction of the flow instead of disappearing under the node
export function arcTo(a, b, r, bow = 0.18) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y), qx = mx, qy = my - d * bow;
  const ux = b.x - qx, uy = b.y - qy, L = Math.hypot(ux, uy) || 1, ex = b.x - (ux / L) * r, ey = b.y - (uy / L) * r;
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

export function arcPoint(a, b, u, bow = 0.18) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y), qx = mx, qy = my - d * bow;
  const v = 1 - u;
  return { x: v * v * a.x + 2 * v * u * qx + u * u * b.x, y: v * v * a.y + 2 * v * u * qy + u * u * b.y };
}

function glyph(kind, g, x, y) {
  if (kind === "server") { for (const dy of [-4, 0, 4]) sv("line", { x1: x - 5, y1: y + dy, x2: x + 5, y2: y + dy, class: "lab-glyph" }, g); }
  else if (kind === "workstation") { sv("rect", { x: x - 5, y: y - 4, width: 10, height: 6.5, rx: 1, class: "lab-glyph" }, g); sv("line", { x1: x - 3, y1: y + 5, x2: x + 3, y2: y + 5, class: "lab-glyph" }, g); }
  else { sv("circle", { cx: x, cy: y, r: 4.5, class: "lab-glyph" }, g); sv("path", { d: `M${x - 7} ${y}h3M${x + 4} ${y}h3M${x} ${y - 7}v3M${x} ${y + 4}v3`, class: "lab-glyph" }, g); }
}

export function createScene(container, doc, { onHost = null, compact = false } = {}) {
  const id = `sc${++seq}`, nodes = layoutLab(doc.lab.hosts), at = new Map(nodes.map((n) => [n.ip, n]));
  const svg = sv("svg", { viewBox: `0 0 ${VIEW.w} ${VIEW.h}`, class: `lab-svg${compact ? " compact" : ""}`, role: "group", "aria-label": "Network environment of the fictitious lab" });
  const defs = sv("defs", {}, svg);
  for (const [k, c] of [["n", "lab-g-n"], ["s", "lab-g-s"], ["c", "lab-g-c"]]) {
    const g = sv("radialGradient", { id: `${id}-${k}` }, defs);
    sv("stop", { offset: "0", class: `${c} a` }, g); sv("stop", { offset: "1", class: `${c} b` }, g);
  }
  const fl = sv("linearGradient", { id: `${id}-floor`, x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
  sv("stop", { offset: "0", class: "lab-floor-a" }, fl); sv("stop", { offset: "1", class: "lab-floor-b" }, fl);
  // Phase 10.1: a soft face light on every node (depth) and a horizontal band for the perimeter (a boundary, not a device)
  const face = sv("radialGradient", { id: `${id}-face`, cx: "0.35", cy: "0.3", r: "0.85" }, defs);
  sv("stop", { offset: "0", class: "lab-face-a" }, face); sv("stop", { offset: "1", class: "lab-face-b" }, face);
  const band = sv("linearGradient", { id: `${id}-band`, x1: "0", y1: "0", x2: "1", y2: "0" }, defs);
  for (const [o, c] of [["0", "lab-band-0"], ["0.5", "lab-band-1"], ["1", "lab-band-0"]]) sv("stop", { offset: o, class: c }, band);
  // Phase 11 M1: arrowheads, one per flow colour (direction of the attacker's traffic)
  for (const k of ["n", "s", "c"]) {
    const m = sv("marker", { id: `${id}-m-${k}`, viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" }, defs);
    sv("path", { d: "M0 1L9 5L0 9z", class: `lab-arrow ${k}` }, m);
  }

  // zones: outside, the perimeter, the server tier and the workstation tier
  const Z = ZONES;
  sv("rect", { x: Z.outside.x, y: Z.outside.y, width: Z.outside.w, height: Z.outside.h, rx: 22, class: "lab-out" }, svg);
  sv("text", { x: Z.outside.x + Z.outside.w / 2, y: Z.outside.y + 30, class: "lab-zone-t", "text-anchor": "middle" }, svg, "Outside the lab");
  sv("text", { x: Z.outside.x + Z.outside.w / 2, y: Z.outside.y + 54, class: "lab-zone-s", "text-anchor": "middle" }, svg, doc.lab.external ?? "");
  sv("rect", { x: Z.perimeterX - 16, y: 40, width: 32, height: VIEW.h - 80, class: "lab-band", fill: `url(#${id}-band)` }, svg);
  sv("line", { x1: Z.perimeterX, y1: 40, x2: Z.perimeterX, y2: VIEW.h - 40, class: "lab-perim" }, svg);
  sv("text", { x: Z.perimeterX, y: 26, class: "lab-perim-t", "text-anchor": "middle" }, svg, "Network perimeter");
  for (const [z, label] of [[Z.servers, "Servers"], [Z.workstations, "Employee workstations"]]) {
    sv("rect", { x: z.x, y: z.y, width: z.w, height: z.h, rx: 22, class: "lab-floor", fill: `url(#${id}-floor)` }, svg);
    sv("text", { x: z.x + 22, y: z.y + 30, class: "lab-zone-t" }, svg, label);
  }
  sv("text", { x: Z.servers.x + Z.servers.w - 22, y: Z.servers.y + 30, class: "lab-zone-s", "text-anchor": "end" }, svg, `Fictitious lab · ${doc.lab.subnet} · simulated`);

  const reachG = sv("g", { class: "lab-reach", "aria-hidden": "true" }, svg);
  const arcs = sv("g", { class: "lab-arcs" }, svg), counts = sv("g", { class: "lab-counts", "aria-hidden": "true" }, svg);
  const pulses = sv("g", { class: "lab-pulses", "aria-hidden": "true" }, svg);
  const hosts = new Map();
  for (const n of nodes) {
    const big = n.kind !== "workstation", s = 0.85 + n.z * 0.3, R = (n.kind === "external" ? 24 : big ? 20 : 13) * s;
    const g = sv("g", { class: `lab-host ${n.kind}${/WordPress/.test(n.role) ? " web-target" : ""}`, tabindex: onHost ? "0" : null, role: onHost ? "button" : null,
      "aria-label": `${n.name}, ${ROLE_SHORT(n.role)}, ${n.ip}` }, svg);
    g.dataset.ip = n.ip;
    const halo = sv("circle", { cx: n.x, cy: n.y, r: R * 2.6, class: "lab-halo", fill: `url(#${id}-n)` }, g);
    if (n.kind === "external") sv("circle", { cx: n.x, cy: n.y, r: R + 11, class: "lab-actor-ring" }, g);
    sv("circle", { cx: n.x, cy: n.y, r: R + 6, class: "lab-pin-ring" }, g);
    const reached = n.kind === "external" ? null : sv("circle", { cx: n.x, cy: n.y, r: R + 3, class: "lab-reached", "aria-hidden": "true" }, g);
    sv("circle", { cx: n.x, cy: n.y, r: R, class: "lab-node", fill: `url(#${id}-face)` }, g);
    glyph(n.kind, g, n.x, n.y);
    const ny = n.y + R + (n.kind === "external" ? 34 : 22);
    if (n.kind !== "workstation" || !compact) sv("text", { x: n.x, y: ny, class: "lab-name", "text-anchor": "middle" }, g, n.name);
    if (big) sv("text", { x: n.x, y: ny + 19, class: "lab-role", "text-anchor": "middle" }, g, n.kind === "external" ? "Attacker · simulated" : /WordPress/.test(n.role) ? "Web server · the target" : ROLE_SHORT(n.role));
    // Phase 10.2 activity marks, drawn only from events that have played (see update): a probe ring (host discovery),
    // one lit dot per distinct port the attacker probed (service scan), a page mark with the count of attacker web requests
    const probe = sv("circle", { cx: n.x, cy: n.y, r: R + 15, class: "lab-probe", "aria-hidden": "true" }, g);
    const ports = sv("g", { class: "lab-ports", "aria-hidden": "true" }, g);
    const insp = sv("g", { class: "lab-insp", transform: `translate(${n.x - R * 0.8 - 30} ${n.y - R * 1.15})`, "aria-hidden": "true" }, g);
    sv("rect", { x: -2, y: -13, width: 30, height: 22, rx: 6, class: "lab-insp-r" }, insp);
    const inspT = sv("text", { x: 13, y: 3.5, class: "lab-insp-t", "text-anchor": "middle" }, insp, "");
    const badge = sv("g", { class: "lab-badge-g", transform: `translate(${n.x + R * 0.8} ${n.y - R * 1.15})` }, g);
    const br = sv("rect", { x: -2, y: -13, width: 22, height: 22, rx: 11, class: "lab-badge" }, badge);
    const bt = sv("text", { x: 9, y: 3.5, class: "lab-badge-t", "text-anchor": "middle" }, badge, "");
    if (onHost) {
      g.addEventListener("click", () => onHost(n.ip));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onHost(n.ip); } });
    }
    hosts.set(n.ip, { g, halo, badge, br, bt, R, n, probe, ports, insp, inspT, reached, nPorts: -1 });
  }
  const calloutG = sv("g", { class: "lab-callout", "aria-hidden": "true" }, svg);
  const origin = nodes.find((x) => x.kind === "external");
  container.replaceChildren(svg);

  // Phase 10.2: a ripple lives exactly as long as its animation (removed on animationend, so a paused scene keeps it
  // frozen mid-way instead of a timer removing it); at most one per host; clear() removes them all (Reset).
  function ripple(H, sev) {
    H.g.querySelector(".lab-ripple")?.remove();
    const c = sv("circle", { cx: H.n.x, cy: H.n.y, r: H.R + 6, class: `lab-ripple ${sev}`, "aria-hidden": "true" }, H.g);
    c.addEventListener("animationend", () => c.remove());
  }
  const clear = () => { for (const c of svg.querySelectorAll(".lab-ripple")) c.remove(); };
  // info: { arcs: [{e, sev, age}], pulses: [{e, u, sev}], pins: Map ip → {n, sev}, active: Set ip, selected: ip | null, label,
  //         live: playing now (ripples only then; when false every running animation in the scene is paused),
  //         focus: the selected event (its connection and hosts are highlighted) | null,
//         activity: Map ip → { probe, ports, web } from the attacker's played events (optional) }
  function update(info) {
    svg.classList.toggle("paused", !info.live);
    // Phase 11 M1: one directed flow per host pair (count, worst severity, freshness) instead of one arc per event
    arcs.replaceChildren(); counts.replaceChildren();
    for (const fl of flows(info.arcs)) {
      const a = at.get(fl.src), b = at.get(fl.dst), H = hosts.get(fl.dst);
      if (!a || !b) continue;
      const d = arcTo(a, b, (H?.R ?? 14) + 5), k = fl.sev === "critical" ? "c" : fl.sev ? "s" : "n";
      const w = (fl.sev ? 1.8 : 1.2) + Math.min(3.4, Math.log2(fl.n) * 0.85), o = `opacity:${(1 - fl.age * 0.75).toFixed(2)}`;
      if (fl.sev) sv("path", { d, class: `lab-arc-glow ${fl.sev}`, style: o }, arcs);   // a wide, faint underlay: rule-match flows carry light
      sv("path", { d, class: `lab-arc${fl.sev ? ` ${fl.sev}` : ""}`, style: `${o};stroke-width:${w.toFixed(2)}`, "marker-end": `url(#${id}-m-${k})` }, arcs);
      if (fl.n > 1) {
        const p = arcPoint(a, b, 0.5);
        sv("text", { x: p.x.toFixed(1), y: (p.y - 6).toFixed(1), class: `lab-flow-n${fl.sev ? ` ${fl.sev}` : ""}`, "text-anchor": "middle", style: o }, counts, `${fl.n}×`);
      }
    }
    // Phase 11 M1: the attacker's reach so far (lab hosts its address has contacted; contact is not compromise)
    reachG.replaceChildren();
    if (origin && info.reach) for (const ip of info.reach.keys()) { const b = at.get(ip); if (b) sv("path", { d: arcPath(origin, b, 0.1), class: "lab-reach-l" }, reachG); }
    // Phase 11 M1: the current scripted step, pinned to the system it is acting on
    calloutG.replaceChildren();
    const co = info.callout, cn = co && at.get(co.ip);
    if (cn) {
      const H = hosts.get(co.ip), w = Math.max(120, co.text.length * 9.6 + 28), x = Math.min(Math.max(cn.x - w / 2, 8), VIEW.w - w - 8);
      const y = Math.max(6, cn.y - (H?.R ?? 14) - 62);
      sv("line", { x1: cn.x, y1: y + 32, x2: cn.x, y2: cn.y - (H?.R ?? 14) - 6, class: "lab-co-stem" }, calloutG);
      sv("rect", { x: x.toFixed(1), y, width: w.toFixed(1), height: 32, rx: 8, class: "lab-co-r" }, calloutG);
      sv("text", { x: (x + w / 2).toFixed(1), y: y + 22, class: "lab-co-t", "text-anchor": "middle" }, calloutG, co.text);
    }
    const f = info.focus, fa = f && at.get(f.src), fb = f && at.get(f.dst);
    if (fa && fb && f.src !== f.dst) sv("path", { d: arcPath(fa, fb), class: "lab-arc focus" }, arcs);
    pulses.replaceChildren();
    for (const { e, u, sev } of info.pulses) {
      const a = at.get(e.src), b = at.get(e.dst);
      if (!a || !b) continue;
      const p = arcPoint(a, b, u);
      sv("circle", { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: sev ? 4.5 : 3.2, class: `lab-pulse${sev ? ` ${sev}` : ""}` }, pulses);
    }
    for (const [ip, H] of hosts) {
      const p = info.pins.get(ip);
      H.g.setAttribute("class", `lab-host ${H.n.kind}${/WordPress/.test(H.n.role) ? " web-target" : ""}${p ? ` ${p.sev}` : ""}${info.active.has(ip) ? " active" : ""}${info.selected === ip ? " selected" : ""}${f && (f.src === ip || f.dst === ip) ? " focus" : ""}${info.reach?.has(ip) ? " reached" : ""}`);
      H.halo.setAttribute("fill", `url(#${id}-${p ? (p.sev === "critical" ? "c" : "s") : "n"})`);
      H.badge.style.display = p ? "" : "none";
      if (p) { H.bt.textContent = String(p.n); H.br.setAttribute("width", String(String(p.n).length * 8 + 14)); H.bt.setAttribute("x", String((String(p.n).length * 8 + 10) / 2)); }
      // Phase 10.1: one ripple when this host's rule-match count rises (a match the monitor actually raised; never on first draw)
      const n = p ? p.n : 0;
      if (H.seen && n > H.n0 && info.live) ripple(H, p.sev);
      H.n0 = n; H.seen = true;
      // activity marks: info.activity: Map ip → { probe: 0..1 recency, ports: distinct ports probed, web: attacker web requests }
      const act = info.activity?.get(ip);
      H.probe.style.opacity = act?.probe ? (0.25 + 0.75 * act.probe).toFixed(2) : "0";
      const np = Math.min(12, act?.ports ?? 0);
      if (np !== H.nPorts) {
        H.nPorts = np; H.ports.replaceChildren();
        for (let k = 0; k < np; k++) { const a = -Math.PI / 2 + (k / 12) * 2 * Math.PI; sv("circle", { cx: (H.n.x + Math.cos(a) * (H.R + 9)).toFixed(1), cy: (H.n.y + Math.sin(a) * (H.R + 9)).toFixed(1), r: 2.6, class: "lab-port" }, H.ports); }
      }
      H.insp.style.display = act?.web ? "" : "none";
      if (act?.web) H.inspT.textContent = act.web > 99 ? "99+" : String(act.web);
      H.g.setAttribute("aria-label", `${H.n.name}, ${ROLE_SHORT(H.n.role)}, ${H.n.ip}${info.reach?.has(ip) ? ", contacted by the attacker" : ""}${p ? `, ${p.n} rule match${p.n === 1 ? "" : "es"} (${p.sev})` : ""}`);
    }
    if (info.label) svg.setAttribute("aria-label", info.label);
  }
  return { svg, update, clear, nodes };
}
