// Phase 9/10: the Attack Simulation's lab scene. Pure: no DOM, no network. Every node is a host of the FICTITIOUS lab in the
// simulation file (documentation-only addresses); every arc is a simulated event that has already played; every pin is
// a rule match placed on the lab host its evidence events touch. Positions are a schematic layout (servers in a row,
// workstations below, the attacker outside the boundary): they mean nothing geographic.
export const VIEW = { w: 1200, h: 560 };
// Phase 10: a staged scene with depth. Outside the perimeter on the left (the attacker); inside, the server tier on an
// arc at the back and the workstation tier in two rows at the front. The perimeter is a boundary between documentation
// address ranges (external vs lab), not a device: the simulation has no gateway or firewall host.
export const ZONES = {
  outside: { x: 24, y: 40, w: 236, h: 480 },
  perimeterX: 292,
  servers: { x: 330, y: 52, w: 846, h: 214 },
  workstations: { x: 330, y: 300, w: 846, h: 220 },
};

// scene positions in VIEW units; `z` (0 back … 1 front) scales nodes a little for depth
export function layoutLab(hosts) {
  const ext = hosts.filter((x) => x.zone !== "lab"), servers = hosts.filter((x) => x.zone === "lab" && !/^Employee/.test(x.role));
  const ws = hosts.filter((x) => x.zone === "lab" && /^Employee/.test(x.role));
  const nodes = [];
  ext.forEach((x, i) => nodes.push({ ...x, kind: "external", x: 142, y: 280 + (i - (ext.length - 1) / 2) * 90, z: 0.6 }));
  const x0 = 420, x1 = 1086, n = servers.length;
  servers.forEach((x, i) => {
    const u = n > 1 ? i / (n - 1) : 0.5;
    nodes.push({ ...x, kind: "server", x: x0 + u * (x1 - x0), y: 150 - Math.sin(u * Math.PI) * 28, z: 0.35 });
  });
  const cols = Math.min(4, Math.max(1, Math.ceil(ws.length / 2)));
  ws.forEach((x, i) => {
    const row = Math.floor(i / cols), c = i % cols;
    nodes.push({ ...x, kind: "workstation", x: 470 + (c + 0.5) * (566 / cols) + (row ? 40 : 0), y: 372 + row * 82, z: 0.7 + row * 0.2 });
  });
  return nodes;
}

// the lab host a rule match belongs to: the lab host its evidence events touch most (destination first, then source).
// Returns an ip, or null when no evidence event touches a lab host.
export function hostOf(alert, eventsById, labIps) {
  const n = new Map();
  for (const id of alert.evidence ?? []) {
    const e = eventsById.get(id);
    if (!e) continue;
    const ip = labIps.has(e.dst) ? e.dst : labIps.has(e.src) ? e.src : null;
    if (ip) n.set(ip, (n.get(ip) ?? 0) + 1);
  }
  let best = null;
  for (const [ip, c] of n) if (!best || c > n.get(best)) best = ip;
  return best;
}

// the events that played in the last `windowS` simulated seconds, as arcs between known hosts (newest last, at most `max`)
export function recentArcs(events, played, t, windowS = 90, max = 40) {
  const out = [];
  for (let i = played - 1; i >= 0 && out.length < max; i--) {
    const e = events[i];
    if (t - e.t > windowS) break;
    if (e.src && e.dst && e.src !== e.dst) out.push(e);
  }
  return out.reverse();
}

// a quadratic arc from a to b, bowed upward so arcs between the same pair stay readable
export function arcPath(a, b, bow = 0.18) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y);
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${(my - d * bow).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

// Phase 11 M1: the recent arcs as FLOWS, one per directed host pair: how many events, the worst rule-match severity among
// them and the age of the newest (0 = now … 1 = 90 s ago). Order: oldest newest-event first, so the freshest draws on top.
const SEV = { suspicious: 1, critical: 2 };
export function flows(arcs) {
  const m = new Map();
  for (const { e, sev, age } of arcs) {
    const k = `${e.src}>${e.dst}`, f = m.get(k) ?? { src: e.src, dst: e.dst, n: 0, sev: null, age: 1 };
    f.n++; f.age = Math.min(f.age, age);
    if ((SEV[sev] ?? 0) > (SEV[f.sev] ?? 0)) f.sev = sev;
    m.set(k, f);
  }
  return [...m.values()].sort((a, b) => b.age - a.age);
}

// Phase 11 M1: the lab hosts the attacker's address has contacted so far (events that have PLAYED, attacker → lab host),
// with the simulated time of first contact, in order of first contact. Contact is not compromise.
export function reachOf(events, played, att, lab) {
  const first = new Map();
  for (let i = 0; i < played; i++) { const e = events[i]; if (att.has(e.src) && lab.has(e.dst) && !first.has(e.dst)) first.set(e.dst, e.t); }
  return first;
}
