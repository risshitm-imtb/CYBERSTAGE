// Phase 10.2: the one source of playback state for the Attack Simulation and Presentation Mode. Pure: no DOM, no timers,
// no network. A view owns a single clock and calls tick() with the real time that passed; every control calls one action
// here and redraws from the transport, so the clock, the scene, the journey, the feed and the controls cannot disagree.
// Every action returns { ok, msg }: when there is nothing to do (no further event, stage or rule match; already at the
// start) ok is false and msg says why, so no control is ever silently dead.
import { simClock } from "./monitor.js";
import { BASE_RATE, SPEEDS, atEnd, createPlayer, lastStarted, nextEventTime, nextMatchTime, nextStageTime, nextStepTime, prevEventTime, prevStageTime, prevStepTime, seek } from "./player.js";

export const STEP_S = 10;   // the defined step of Step back / Step forward: ten simulated seconds

export function createTransport(tpl, { t = 0, speed = 1 } = {}) {
  const T = { P: createPlayer(tpl), playing: false, speed: SPEEDS.includes(speed) ? speed : 1, msg: "" };
  seek(T.P, t);
  return T;
}

const done = (T, msg = "") => { T.msg = msg; return { ok: true, msg }; };
const nothing = (T, msg) => { T.msg = msg; return { ok: false, msg }; };
// move to t; the rule matches raised on the way are returned to the caller only for live play (jumps flare nothing)
function to(T, t) { seek(T.P, t); if (atEnd(T.P)) T.playing = false; }

export function play(T) {
  if (atEnd(T.P)) seek(T.P, 0);           // Play at the end starts the run again
  T.playing = true;
  return done(T);
}
export function pause(T) { T.playing = false; return done(T); }
export const toggle = (T) => (T.playing ? pause(T) : play(T));

// advance by real elapsed time; returns the rule matches raised (for the background's flares)
export function tick(T, dtMs) {
  if (!T.playing || !(dtMs > 0)) return [];
  const raised = seek(T.P, T.P.t + (BASE_RATE * T.speed * Math.min(dtMs, 1000)) / 1000);   // a long stall never skips more than a second's worth
  if (atEnd(T.P)) { T.playing = false; T.msg = `End of the run at ${simClock(T.P.t)}. Press Play to watch it again.`; }
  return raised;
}

export function setSpeed(T, v) {
  if (!SPEEDS.includes(+v)) return nothing(T, `Speed ${v} is not offered.`);
  T.speed = +v;
  return done(T);
}

export function seekTo(T, t) { to(T, t); return done(T); }
export function stepBy(T, ds) {
  if (ds < 0 && T.P.t <= 0) return nothing(T, "Already at the start of the run.");
  if (ds > 0 && atEnd(T.P)) return nothing(T, "Already at the end of the run.");
  to(T, T.P.t + ds);
  return done(T);
}
function jump(T, t, none) { if (t === null || t === undefined) return nothing(T, none(simClock(T.P.t))); to(T, t); return done(T); }
export const nextEvent = (T) => jump(T, nextEventTime(T.P), (c) => `No simulated event remains after ${c}.`);
export const prevEvent = (T) => jump(T, prevEventTime(T.P), () => "No earlier event: this is the start of the run.");
export const nextStep = (T) => jump(T, nextStepTime(T.P), (c) => `No scripted step starts after ${c}.`);
export const prevStep = (T) => jump(T, prevStepTime(T.P), () => "Already at the start of the run.");
export const nextStage = (T) => jump(T, nextStageTime(T.P), (c) => `No new attack stage starts after ${c}.`);
export const prevStage = (T) => jump(T, prevStageTime(T.P), () => "No earlier attack stage: this is the start of the run.");
export const nextMatch = (T) => jump(T, nextMatchTime(T.P), (c) => `No rule match remains after ${c}.`);

// replay the scripted step in progress (or the last one started) from its start, playing
export function replayStep(T) {
  const s = lastStarted(T.P.tpl, T.P.t);
  if (!s) return nothing(T, "No scripted step has started yet: press Play to begin.");
  seek(T.P, s.t0); T.playing = true;
  return done(T);
}
export function reset(T) { T.playing = false; seek(T.P, 0); return done(T); }
export function restart(T) { reset(T); return play(T); }

// ---------- Presentation Mode: an intro slide, one slide per scripted step, a summary ----------
export const slideCount = (tpl) => tpl.script.length + 2;
export const clampSlide = (tpl, i) => Math.max(0, Math.min(slideCount(tpl) - 1, i | 0));
export const stepOfSlide = (tpl, i) => (i >= 1 && i <= tpl.script.length ? tpl.script[i - 1] : null);
// the part of the run a step's slide replays: from its start to the next step's start (at most one minute past its end)
export function slideWindow(tpl, i) {
  const s = stepOfSlide(tpl, i);
  if (!s) return null;
  const nx = tpl.script.find((x) => x.t0 > s.t0);
  return { t0: s.t0, t1: Math.min(nx ? nx.t0 : tpl.duration_s, s.t1 + 60) };
}
// a slide replay runs at a rate that shows any step in about 14 seconds of real time (never slower than 1×)
export const slideRate = (w) => Math.max(BASE_RATE, (w.t1 - w.t0) / 14);
