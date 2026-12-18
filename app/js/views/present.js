// Phase 10: Presentation Mode (#/present). The simulated exercise as a presenter-paced talk: the navigation is hidden (the
// shell sets data-present), the network environment takes most of the screen, and each slide is one scripted step. The
// presenter moves with ← → (or the buttons); entering a step plays that step's window of the run once and stops, so the
// audience sees the events and the rule matches it raised. The last slide is the summary. Nothing is invented: the
// slides show the simulation's own events, the monitor's matches and the script's steps (the next one is "planned").
// The research model is never run on the exercise; the summary quotes a real prediction only if one was made on recorded
// data in this tab, and labels it as such.
// Phase 10.2: one transport (js/sim/transport.js) and one guarded clock. The controls and the slide dots are built once
// and updated in place (Phase 10 rebuilt them on every tick, so presses during a replay were lost). Next / Previous move
// exactly one slide, also from the keyboard (a held key does not repeat). Every action says what it did.
import { h, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { STAGE_NAME } from "../model/judge.js";
import { utc } from "../model/format.js";
import { lastPrediction } from "../lastprediction.js";
import { RULE, simClock } from "../sim/monitor.js";
import { ACTION_STORY, RULE_PLAIN, narrateStep } from "../sim/narrative.js";
import { seek } from "../sim/player.js";
import * as X from "../sim/transport.js";
import { createScene } from "../sim/scene.js";
import { attackerIps, labIps, loadSim, run, shortTitle, templateOf } from "../sim/state.js";
import { hostOf, recentArcs } from "../sim/topology.js";
import * as signals from "../signals.js";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";

export function mount(root) {
  const st = { alive: true, slide: 0, timer: 0, last: 0, key: "" };
  const el = {};
  signals.simulating(true);
  replace(root, h("div", { class: "pm" }, h("div", { class: "skeleton", style: "height:70vh;border-radius:20px" })));
  const onKey = (e) => {
    if (!st.T || e.target.closest?.("input,textarea,[role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); if (!e.repeat) next(); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); if (!e.repeat) prev(); }
    // Space always pauses or resumes here (a presenter clicks a button, then presses Space: it must not press that button
    // again); Enter still presses the focused button
    else if (e.key === " ") { e.preventDefault(); if (!e.repeat) toggle(); }
    else if (e.key === "Home") { e.preventDefault(); restart(); }
    else if (e.key.toLowerCase() === "r" && !e.repeat) replayStep();
    else if (e.key === "Escape") location.hash = "#/simulation";
  };
  addEventListener("keydown", onKey);
  loadSim().then((doc) => { if (st.alive && doc) setup(doc); });
  return { unmount() { st.alive = false; stopClock(); clearTimeout(st.flash); removeEventListener("keydown", onKey); } };

  function setup(doc) {
    st.doc = doc; st.tpl = templateOf(doc, run.key); run.key = st.tpl.key;
    st.T = X.createTransport(st.tpl); st.P = st.T.P; st.byId = new Map(st.tpl.events.map((e) => [e.id, e]));
    st.lab = labIps(doc); st.att = attackerIps(doc);
    st.N = X.slideCount(st.tpl);      // intro, one per step, summary
    el.scene = h("div", { class: "lab-scene pm-scene" });
    el.side = h("section", { class: "pm-side" });
    el.say = h("p", { class: "pm-say", role: "status", "aria-live": "polite" });
    el.dots = h("ol", { class: "pm-dots", "aria-label": "Slides", on: { click: (e) => { const b = e.target.closest(".pm-dot"); if (b) show(+b.dataset.i); } } },
      Array.from({ length: st.N }, (_, i) => h("li", {}, h("button", { type: "button", class: "pm-dot", dataset: { i: String(i) },
        "aria-label": i === 0 ? "Introduction" : i === st.N - 1 ? "Summary" : `Step ${i}: ${ACTION_STORY[X.stepOfSlide(st.tpl, i).step]?.title}` }))));
    const B = (el.btn = {});
    const b = (name, key, ico, text, fn, cls = "btn ghost") => (B[name] = h("button", { type: "button", class: `${cls} pm-c`, dataset: { key, ico }, on: { click: fn } }, icon(ico), h("span", { text })));
    el.clock = h("span", { class: "pm-clock mono" });
    el.ctl = h("div", { class: "pm-ctl", role: "toolbar", "aria-label": "Presentation controls" },
      b("restart", "pm-restart", "reset", "Restart", restart),
      b("prev", "pm-prev", "arrow-right", "Previous", prev, "btn"),
      b("play", "pm-play", "pause", "Pause", toggle),
      b("replay", "pm-replay", "reset", "Replay step", replayStep),
      el.clock,
      b("next", "pm-next", "arrow-right", "Next", next, "btn primary"));
    B.prev.firstChild.classList.add("flip");
    replace(root, h("div", { class: "pm" },
      h("header", { class: "pm-top" },
        h("p", { class: "sim-eyebrow" }, h("span", { class: "sim-tag", text: "Simulated exercise" }), h("span", { text: `${shortTitle(st.tpl)} · fictitious lab · synthetic events` })),
        h("p", { class: "pm-keys muted xs", text: "← → move one slide · Space pause or resume · R replay the step · Home restart · Esc exit · Enter presses the focused button" }),
        h("a", { class: "btn ghost small", href: "#/simulation", dataset: { key: "pm-exit" } }, icon("close"), "Exit (Esc)")),
      h("div", { class: "pm-stage" }, el.scene, el.side),
      h("footer", { class: "pm-foot" }, el.dots, el.say, el.ctl)));
    st.scene = createScene(el.scene, doc);
    show(0, "");
  }

  // ---------- one clock: plays the current step's window once, then stops ----------
  function startClock() { if (st.timer) return; st.last = performance.now(); st.timer = setInterval(onTick, 100); }
  function stopClock() { clearInterval(st.timer); st.timer = 0; }
  function onTick() {
    if (!st.alive) return stopClock();
    const w = X.slideWindow(st.tpl, st.slide), now = performance.now(), dt = Math.min(1000, now - st.last);
    st.last = now;
    if (!w || !st.T.playing) { stopClock(); return draw(); }
    const raised = seek(st.P, Math.min(w.t1, st.P.t + (X.slideRate(w) * dt) / 1000));
    for (const a of raised) signals.matched(a.severity);
    if (st.P.t >= w.t1) { st.T.playing = false; stopClock(); say(`Step ${st.slide} has played. Press Next for step ${st.slide + 1 < st.N - 1 ? st.slide + 1 : "the summary"}, or R to replay it.`); }
    draw();
  }
  // the message briefly lights up (a transition back to rest), so every press visibly did something
  function say(t) { el.say.textContent = t; el.say.classList.add("flash"); clearTimeout(st.flash); st.flash = setTimeout(() => el.say.classList.remove("flash"), 700); }

  // ---------- actions: each does exactly one thing and says what it did ----------
  function title(i) { return i === 0 ? "Introduction" : i === st.N - 1 ? "Summary" : `Step ${i} of ${st.N - 2}: ${ACTION_STORY[X.stepOfSlide(st.tpl, i).step]?.title}`; }
  function show(i, msg) {
    st.slide = X.clampSlide(st.tpl, i);
    stopClock(); st.T.playing = false;
    const w = X.slideWindow(st.tpl, st.slide);
    if (st.slide === 0) seek(st.P, 0);
    else if (!w) seek(st.P, st.tpl.duration_s);
    else { seek(st.P, w.t0); if (reduced()) seek(st.P, w.t1); else { st.T.playing = true; startClock(); } }
    say(msg ?? title(st.slide));
    draw();
  }
  function next() { if (st.slide >= st.N - 1) return say("This is the last slide: the summary. Press Restart to begin again."); show(st.slide + 1); }
  function prev() { if (st.slide <= 0) return say("This is the first slide."); show(st.slide - 1); }
  function restart() { show(0, "Restarted the presentation from the introduction."); }
  function toggle() {
    const w = X.slideWindow(st.tpl, st.slide);
    if (!w) return say(st.slide === 0 ? "Nothing plays on the introduction. Press Next to start step 1." : "Nothing plays on the summary.");
    if (st.T.playing) { st.T.playing = false; stopClock(); say(`Paused at ${simClock(st.P.t)}.`); return draw(); }
    if (st.P.t >= w.t1) return replayStep();
    st.T.playing = true; startClock(); say(`Resumed at ${simClock(st.P.t)}.`); draw();
  }
  function replayStep() {
    const w = X.slideWindow(st.tpl, st.slide);
    if (!w) return say("Replay works on a step slide. Press Next to reach a step.");
    seek(st.P, w.t0); st.T.playing = true; stopClock(); startClock();
    say(`Replaying step ${st.slide} from ${simClock(w.t0)}.`); draw();
  }

  function draw() {
    const P = st.P, t = P.t, tpl = st.tpl, flagged = P.mon.flagged, playing = st.T.playing, w = X.slideWindow(tpl, st.slide);
    const sev = (e) => (flagged.has(e.id) ? RULE[flagged.get(e.id)].severity : null);
    const arcs = recentArcs(tpl.events, P.i, t, 120, 50).map((e) => ({ e, sev: sev(e), age: Math.min(1, (t - e.t) / 120) }));
    const pins = new Map();
    for (const a of P.mon.alerts) { const ip = hostOf(a, st.byId, st.lab); if (!ip) continue; const p = pins.get(ip) ?? { n: 0, sev: "suspicious" }; p.n++; if (a.severity === "critical") p.sev = "critical"; pins.set(ip, p); }
    const active = new Set(); for (let i = P.i - 1; i >= 0 && t - tpl.events[i].t < 30; i--) { active.add(tpl.events[i].src); if (tpl.events[i].dst) active.add(tpl.events[i].dst); }
    st.scene.update({ arcs, pulses: [], pins, active, selected: null, live: playing, label: `Fictitious lab at ${simClock(t)}: ${P.mon.alerts.length} rule matches so far.` });
    const key = `${st.slide}|${P.mon.alerts.length}|${playing}`;
    if (key !== st.key) { st.key = key; replace(el.side, ...slideBody(t)); }
    [...el.dots.querySelectorAll(".pm-dot")].forEach((d, i) => {
      d.className = `pm-dot${i === st.slide ? " on" : i < st.slide ? " done" : ""}`;
      if (i === st.slide) d.setAttribute("aria-current", "step"); else d.removeAttribute("aria-current");
    });
    const B = el.btn, atEndW = w && t >= w.t1;
    const [ico, text] = playing ? ["pause", "Pause"] : w && !atEndW && t > w.t0 ? ["play", "Resume"] : ["play", "Play step"];
    if (B.play.dataset.ico !== ico) { B.play.dataset.ico = ico; B.play.firstChild.replaceWith(icon(ico)); }
    B.play.lastChild.textContent = text; B.play.setAttribute("aria-label", text);
    B.play.classList.toggle("is-none", !w); B.replay.classList.toggle("is-none", !w);
    B.prev.classList.toggle("is-none", st.slide === 0); B.next.classList.toggle("is-none", st.slide === st.N - 1);
    B.next.lastChild.textContent = st.slide === st.N - 2 ? "Summary" : "Next";
    el.clock.textContent = simClock(t);
  }

  function slideBody(t) {
    const tpl = st.tpl, P = st.P;
    if (st.slide === 0) return [
      h("p", { class: "pm-k", text: "Simulated exercise" }),
      h("h1", { class: "pm-h", text: shortTitle(tpl) }),
      h("p", { class: "pm-p", text: `A scripted attacker from outside a fictitious company lab tries ${tpl.script.length} steps over ${Math.round(tpl.duration_s / 60)} minutes of simulated time. Simple, transparent rules watch the lab and flag what they can see.` }),
      h("ol", { class: "pm-steps" }, tpl.script.map((s) => h("li", {}, ACTION_STORY[s.step]?.title ?? s.step, h("span", { class: "pm-st", text: ` · ${STAGE_NAME[s.stage] ?? s.stage}` })))),
      h("p", { class: "pm-note", text: "Every event is generated; nothing here happened on a real network. The research model is not run on simulated events." })];
    if (st.slide === st.N - 1) {
      const all = P.all, crit = all.filter((a) => a.severity === "critical").length, hosts = new Set(all.map((a) => hostOf(a, st.byId, st.lab)).filter(Boolean));
      const silent = tpl.script.filter((s) => !all.some((a) => a.t >= s.t0 && a.t <= s.t1 + 60));
      const lp = lastPrediction()?.env, ok = lp?.result?.status === "ok";
      return [
        h("p", { class: "pm-k", text: "Summary" }),
        h("h1", { class: "pm-h", text: "What the rules saw, and what they missed" }),
        h("dl", { class: "pm-sum" }, [["Scripted steps", String(tpl.script.length)], ["Rule matches", String(all.length)], ["Critical", String(crit)], ["Hosts flagged", String(hosts.size)]]
          .map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v })))),
        h("p", { class: "pm-p", text: silent.length ? `Not detected: ${silent.map((s) => ACTION_STORY[s.step]?.title ?? s.step).join(", ")}. ${silent.some((s) => s.step === "cracking") ? "Offline password cracking happens on the attacker's machine and leaves no trace in the lab." : ""}` : "Every scripted step raised at least one rule match." }),
        h("p", { class: "pm-p", text: "Detection is only half of the story. On recorded AIT-ADS attacks, CyberStage's research model reads the alerts so far and predicts the attacker's next documented step." }),
        ok ? h("div", { class: "pm-real" }, h("p", { class: "pm-k", text: "A real prediction from this session · recorded data, not this exercise" }),
          h("p", { class: "pm-p", text: `Scenario ${lp.scenario}, at ${utc(lp.result.tau_epoch)}: next action ${lp.result.prediction.next_action}, next stage ${STAGE_NAME[lp.result.prediction.next_stage] ?? lp.result.prediction.next_stage}. Vote share is not a calibrated probability.` }))
          : h("p", { class: "pm-note", text: "No prediction on recorded data was made in this tab, so none is shown here." }),
        h("div", { class: "row-actions" }, h("a", { class: "btn primary", href: "#/predict" }, "See a prediction on recorded data"), h("a", { class: "btn", href: "#/dossiers" }, "Write it up as a dossier"))];
    }
    const s = X.stepOfSlide(st.tpl, st.slide), n = narrateStep(s, t, st.tpl.events.slice(0, P.i), P.mon.alerts, st.att);
    const nx = st.tpl.script[st.slide];
    return [
      h("p", { class: "pm-k", text: `Step ${st.slide} of ${tpl.script.length} · ${n.step.stageName}` }),
      h("h1", { class: "pm-h", text: n.step.title }),
      h("p", { class: "pm-p", text: n.step.what }),
      n.step.why && h("p", { class: "pm-p muted", text: n.step.why }),
      h("div", { class: "pm-det" }, h("p", { class: "pm-k", text: "Detected?" }),
        n.detections.length ? h("ul", {}, n.detections.map((d) => h("li", { class: d.severity }, h("span", { class: `sev ${d.severity}`, text: d.severity === "critical" ? "Critical" : "Suspicious" }), h("span", { text: d.plain }))))
          : h("p", { class: "pm-p", text: st.T.playing ? "Watching…" : s.step === "cracking" ? "No. Offline cracking leaves no trace in the lab." : "No rule matched." })),
      nx && h("p", { class: "pm-next" }, h("span", { class: "plan-tag", text: "Next in the script · not a prediction" }), ` ${ACTION_STORY[nx.step]?.title ?? nx.step}`)];
  }
}
