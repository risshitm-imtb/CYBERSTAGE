// Phase 10: one Attack Simulation position per browser tab, shared by the Environment, the Attack story, Presentation
// Mode and the Evidence Explorer, so moving between them keeps the place in the run (memory only: a reload starts again).
// The simulation file is a static asset of the app (sim/attack.py's output), read once; nothing here talks to the API.
export const SIM_FILE = "sim/attack_simulation.v1.json";
let cache = null, pending = null;

export const run = { key: null, t: 0, speed: 1, host: null };

export function loadSim(fetchFn = globalThis.fetch) {
  if (cache) return Promise.resolve(cache);
  pending ??= Promise.resolve().then(() => fetchFn(SIM_FILE)).then((r) => r.json())
    .then((d) => (cache = d?.synthetic === true && Array.isArray(d.templates) && d.templates.length ? d : null))
    .catch(() => null).finally(() => { pending = null; });
  return pending;
}

export const templateOf = (doc, key) => doc.templates.find((t) => t.key === key) ?? doc.templates[0];
export const labIps = (doc) => new Set(doc.lab.hosts.filter((x) => x.zone === "lab").map((x) => x.ip));
export const attackerIps = (doc) => new Set(doc.lab.hosts.filter((x) => x.zone !== "lab").map((x) => x.ip));
export const nameOf = (doc) => { const m = new Map(doc.lab.hosts.map((x) => [x.ip, x.name])); return (ip) => m.get(ip) ?? ip; };
// "Web intrusion, WordPress scan first" → "WordPress scan first"
export const shortTitle = (t) => ((x) => x[0].toUpperCase() + x.slice(1))(t.title.replace(/^Web intrusion,? /, ""));
