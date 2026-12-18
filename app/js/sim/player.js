// Phase 10: Attack Simulation playback. Pure (no DOM, no network, no timers): the view owns the clock.
// A player is a position t in one template's synthetic run. Moving forward pushes the events up to t through the rule
// monitor (js/sim/monitor.js); moving backward rebuilds the monitor from the start, so every position shows exactly the
// rule matches a forward run to that time raised — no more, no fewer. Navigation may look ahead (next event, next scripted
// step, next rule match) to know where to jump; what is *shown* is only what has played up to t.
import { createMonitor, monitorAll } from "./monitor.js";

export const SPEEDS = [0.5, 1, 2, 4];
export const BASE_RATE = 30;          // simulated seconds per real second at 1× (a whole run plays in about two minutes)

export function createPlayer(tpl) {
  return { tpl, t: 0, i: 0, mon: createMonitor(), all: monitorAll(tpl.events).alerts };
}

// move to time t; returns the rule matches raised on the way (forward moves only)
export function seek(P, t) {
  const to = Math.max(0, Math.min(t, P.tpl.duration_s)), forward = to >= P.t;
  if (!forward) { P.mon = createMonitor(); P.i = 0; }
  const had = P.mon.alerts.length, ev = P.tpl.events;
  while (P.i < ev.length && ev[P.i].t <= to) P.mon.push(ev[P.i++]);
  P.t = to;
  return forward ? P.mon.alerts.slice(had) : [];
}

export const atEnd = (P) => P.t >= P.tpl.duration_s;
export const atStart = (P) => P.t <= 0;

// one event forward: play every event at the next event's time
export function nextEventTime(P) { return P.tpl.events[P.i]?.t ?? null; }
// one event back: un-play the last played event (and any at the same time)
export function prevEventTime(P) {
  const ev = P.tpl.events;
  if (P.i === 0) return null;
  const tl = ev[P.i - 1].t;
  for (let j = P.i - 2; j >= 0; j--) if (ev[j].t < tl) return ev[j].t;
  return 0;
}
// scripted steps (the generator's ground truth): the next start after t, and the start at or before t (or the one before)
export function nextStepTime(P) { return P.tpl.script.find((s) => s.t0 > P.t + 1e-9)?.t0 ?? null; }
export function prevStepTime(P) {
  const starts = P.tpl.script.map((s) => s.t0).filter((t0) => t0 < P.t - 1);
  return starts.length ? starts[starts.length - 1] : (P.t > 0 ? 0 : null);
}
// the next attack stage: the next scripted step whose documented stage differs from the stage now under way
export function nextStageTime(P) {
  const cur = lastStarted(P.tpl, P.t)?.stage ?? null;
  return P.tpl.script.find((s) => s.t0 > P.t + 1e-9 && s.stage !== cur)?.t0 ?? null;
}
// Phase 11 M0 (G-2): the previous attack stage. A stage starts where a scripted step's stage differs from the step before
// it; go to the start of the stage under way (when more than a second into it) or else of the stage before it.
export function prevStageTime(P) {
  const script = [...P.tpl.script].sort((a, b) => a.t0 - b.t0);
  const starts = script.filter((s, i) => i === 0 || s.stage !== script[i - 1].stage).map((s) => s.t0).filter((t0) => t0 < P.t - 1);
  return starts.length ? starts[starts.length - 1] : (P.t > 0 ? 0 : null);
}
export function nextMatchTime(P) { return P.all.find((a) => a.t > P.t + 1e-9)?.t ?? null; }

// the scripted step in progress at t, the last one started, and the next one planned
export function stepAt(tpl, t) { return tpl.script.find((s) => t >= s.t0 && t <= s.t1) ?? null; }
export function lastStarted(tpl, t) { return [...tpl.script].reverse().find((s) => s.t0 <= t) ?? null; }
export function nextPlanned(tpl, t) { return tpl.script.find((s) => s.t0 > t) ?? null; }

// the readout: what has played so far
export function stats(P, hostOfAlert) {
  const hosts = new Set();
  for (const a of P.mon.alerts) { const ip = hostOfAlert(a); if (ip) hosts.add(ip); }
  return { t: P.t, total: P.tpl.duration_s, events: P.i, matches: P.mon.alerts.length, hosts: hosts.size,
    progress: P.tpl.duration_s ? P.t / P.tpl.duration_s : 0 };
}
