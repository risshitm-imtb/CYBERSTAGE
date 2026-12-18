// Command Center (Phase 7 "Judge Mode", Phase 8 command platform; Phase 9: four chapters, one story on recorded AIT-ADS
// data). It reuses the Investigation Workspace's services (api.js, the Attack Track, the prediction view model) instead of
// reimplementing them.
//   prediction  the answer first: the next action, and separately the next new stage; the Attack Track right under it
//               (observed before τ, hidden after τ, the received prediction drawn from its τ); the documented step order
//               (reference only, dashed, never a model input); the inputs the answer used. One explicit prediction:
//               POST …/predictions with {tau} only, from the Predict button, Enter on the τ handle, or Try again.
//   scenarios   the eight scenarios (GET /scenarios, GET /sessions), a ready held-out session to replay or a new one, and
//               the two workflows kept apart (research replay vs the synthetic Attack Simulation)
//   explain     the last prediction of this tab, in plain words, from the served response only; how the model decides
//   results     documented research results (model/judge.js), each with its report; the API serves no metric
// Nothing here predicts on its own, deletes a session, reads the reference overlay or runs a timeline.
import * as api from "../api.js";
import { SESSION_POLL_MS, now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { declareBox } from "../components/declare.js";
import { icon } from "../components/icons.js";
import { errorFrame } from "../components/state.js";
import { track as makeTrack } from "../components/track.js";
import { binAt, binLabel, lanes, pickBinS } from "../model/activity.js";
import { describe } from "../model/errors.js";
import { MISSING, int, utc } from "../model/format.js";
import * as J from "../model/judge.js";
import { modelFamily } from "../model/modelscreen.js";
import { dur, predictionView, resultState, voteShare } from "../model/prediction.js";
import { ACTIVE } from "../model/sessions.js";
import { clampTau, tauRange } from "../model/timeline.js";
import { judgeSid, setJudgeSid } from "../judgestate.js";
import { lastPrediction, rememberPrediction } from "../lastprediction.js";
import * as signals from "../signals.js";
import { rememberRecipe } from "../store.js";

// Phase 10: the chapters became pages of the Intelligence and Investigations areas
const go = (k) => ({ prediction: "#/predict", scenarios: "#/investigations", explain: "#/model" })[k];
const SLOW_MS = 4000;                                     // after this the loading answer says the server is still working
const source = (text) => h("p", { class: "jg-src" }, h("span", { class: "jg-src-k", text: "Research result" }), ` · ${text}`);
const rawLogLines = (v) => Object.entries(v.integrity?.files ?? {}).filter(([n]) => /_(wazuh|aminer)\.json$/.test(n))
  .reduce((s, [, f]) => (f.lines === null || f.lines === undefined || s === null ? null : s + f.lines), 0);
const VOTE_NOTE = "Vote share is how much of the 500 trees' weight went to this answer: agreement among the trees, not a calibrated probability and not certainty.";

// Phase 10: Prediction is its own page (Intelligence); the scenario chooser lives in the Investigations library and the
// explanation in How the model works. Each mounts one chapter body with the same state and teardown.
export function mount(root) { return mountChapter(root, "prediction"); }

// heading: "h2" when a page embeds the chapter under its own h1 (Investigations → Library, Intelligence → Model). One page is
// mounted at a time, so the module-level level is safe; every later head() of this chapter keeps it.
let H = "h1";
export function mountChapter(root, key, { heading = "h1" } = {}) {
  H = heading;
  const st = { alive: true, timers: new Set(), un: [] };
  st.later = (fn, ms) => { const t = setTimeout(() => { st.timers.delete(t); if (st.alive) fn(); }, ms); st.timers.add(t); return t; };
  const body = h("div", { class: "jg-body" });
  replace(root, h("div", { class: "jg cc", dataset: { stage: key } }, body));
  ({ prediction, scenarios, explain })[key](body, st);
  return {
    unmount() { st.alive = false; st.timers.forEach(clearTimeout); st.un.forEach((f) => f()); },
    onStatus() {},
  };
}

const head = (title, lead, id = "cc-h1") => h("header", { class: "jg-head" },
  h(H, { id, class: "jg-title", text: title }), lead && h("p", { class: "jg-lead", text: lead }));

// ---------- 1. prediction: the answer, the Attack Track, the documented order, the inputs ----------
function prediction(body, st) {
  const sid = judgeSid();
  if (!sid) return chooser(body, st);
  replace(body, h("p", { class: "visually-hidden", role: "status", text: "Loading the replay session…" }),
    h("div", { class: "skeleton pr-skel-a", "aria-hidden": "true" }), h("div", { class: "skeleton jg-strip-skel", "aria-hidden": "true" }));
  load();

  async function load() {
    const r = await api.getSession(sid);
    if (!st.alive) return;
    if (!r.ok) {
      setJudgeSid(null);
      return replace(body, head("Prediction"), h("div", { class: "panel flush" }, errorFrame(r, {
        sessions: { label: "Choose a scenario", run: () => { location.hash = go("scenarios"); } } })));
    }
    if (ACTIVE.includes(r.data.state)) {
      replace(body, head(`Preparing ${r.data.recipe?.scenario ?? "the session"}`), h("p", { role: "status", class: "pr-wait", text: `The session is ${r.data.state}: the server is verifying the files and reading the alerts. The Attack Track opens when it is ready.` }),
        h("div", { class: "jg-prog", "aria-hidden": "true" }));
      st.later(load, SESSION_POLL_MS); return;
    }
    if (r.data.state !== "ready") return replace(body, head("Prediction"), empty("This session cannot be replayed", `It is ${r.data.state}. Choose the scenario again to start a new one.`, go("scenarios"), "Choose a scenario"));
    build(r.data);
  }

  function build(v) {
    const d = v.data, scen = v.recipe.scenario;
    st.v = v; st.data = d; st.seq = J.sequenceFor(scen);
    st.range = tauRange(d);
    st.pred = null; st.err = null; st.busy = false; st.activity = null; st.actErr = null; st.drawOn = false;
    st.tau = clampTau((st.range.min + st.range.max) / 2, st.range);     // halfway: the hidden side is visible from the start
    const last = lastPrediction();                                       // a prediction this tab made for this session stays
    if (last?.env?.session_id === sid) { st.pred = predictionView(last.env); st.tau = clampTau(st.pred.tau, st.range); }
    const el = {
      answer: h("section", { class: "pr-answer", "aria-labelledby": "pr-ans-h", "aria-live": "polite" }),
      predict: h("button", { type: "button", class: "btn primary pr-predict jg-predict", dataset: { key: "predict" }, on: { click: predict } }),
      tau: h("span", { class: "mono jg-tau-v" }), note: h("span", { class: "jg-tau-note" }),
      trackEl: h("div", { class: "strip tk" }), actMsg: h("div", { class: "tk-msg" }),
      ladder: h("section", { class: "pr-ladder", "aria-labelledby": "pr-lad-h" }),
      inputs: h("section", { class: "pr-inputs", "aria-labelledby": "pr-in-h" }),
    };
    st.el = el;
    st.decl = declareBox();                                              // R-1: built once, so the tick survives redraws
    const step = (dir, label, k) => h("button", { type: "button", class: `btn ghost icon tau-step ${dir < 0 ? "back" : "fwd"}`, "aria-label": label, dataset: { key: k },
      on: { click: () => setTau(st.tau + dir * (st.activity?.bin_s ?? 60)) } }, icon("chevron-down"));
    replace(body,
      h("div", { class: "pr-top" },
        h("h1", { id: "cc-h1", class: "pr-title" }, h("span", { class: "pr-scen", text: scen }), h("span", { class: "muted pr-title-s", text: " · recorded attack replay" })),
        h("div", { class: "jg-ctx" },
          h("span", { class: "jg-chip" }, icon("shield"), `Held-out model ${v.model?.key ?? ""}: never trained on ${scen}`),
          h("span", { class: "jg-chip" }, icon("pulse"), `${int(d.alerts)} alerts · ${span(d.t_first, d.t_last)}`),
          v.model?.in_sample && h("span", { class: "pill warn", text: "In-sample model" }),
          h("a", { class: "btn ghost pr-change", href: go("scenarios"), dataset: { key: "pr-change" } }, "Change scenario"))),
      el.answer,
      h("section", { class: "jg-stage panel pr-track", "aria-labelledby": "pr-tl-h" },
        h("div", { class: "pr-track-head" },
          h("h2", { id: "pr-tl-h", class: "jg-h2", text: "Attack Track" }),
          h("ul", { class: "tk-key", "aria-label": "Legend" },
            h("li", {}, h("span", { class: "tk-sw obs", "aria-hidden": "true" }), "Observed before τ · the model's input"),
            h("li", {}, h("span", { class: "tk-sw hid", "aria-hidden": "true" }), "Hidden after τ · not used"),
            h("li", {}, h("span", { class: "tk-sw prd", "aria-hidden": "true" }), "Prediction received"))),
        el.trackEl, el.actMsg,
        h("div", { class: "jg-tau-bar" },
          h("div", { class: "jg-tau" }, step(-1, "Move τ back one bin", "tau-back"),
            h("div", { class: "jg-tau-box", id: "jg-tau-box" }, h("span", { class: "jg-k", text: "Prediction point τ" }), el.tau, el.note),
            step(1, "Move τ forward one bin", "tau-fwd")),
          goTo()),
        h("p", { class: "muted xs", id: "jg-keys", text: "Drag τ, click the track or use ← → (Shift for 10 bins, Home / End for the ends). Moving τ never asks the model; only Predict does (Enter on τ too)." })),
      el.ladder, el.inputs);
    st.track = makeTrack(el.trackEl, { observedOnly: true, onTau: (t) => setTau(t), onCommit: (t) => setTau(t), onEnter: predict,
      onStep: (k) => setTau(k === "home" ? st.range.min : k === "end" ? st.range.max : st.tau + k * (st.activity?.bin_s ?? 60)) });
    redraw(); activity(); drawAll();
    el.trackEl.querySelector(".handle")?.setAttribute("aria-describedby", "jg-tau-box jg-keys");   // the handle exists after the first draw
    signals.observed(signals.observedShare(st.tau, d.t_first, d.t_last));
    const ro = new ResizeObserver(() => { if (Math.abs(el.trackEl.clientWidth - (st.lastW ?? 0)) > 4) { redraw(); activity(); } });
    ro.observe(el.trackEl); st.un.push(() => ro.disconnect());
  }

  // Phase 8: type a UTC time to place τ (a presenter can go straight to a prepared point). Moves τ only: no request.
  function goTo() {
    const input = h("input", { type: "text", class: "input mono jg-goto-in", id: "jg-goto", autocomplete: "off", spellcheck: "false",
      placeholder: "YYYY-MM-DD HH:MM", "aria-describedby": "jg-goto-msg" });
    const msg = h("span", { class: "muted xs", id: "jg-goto-msg", role: "status", text: `UTC, ${utc(st.range.min).slice(0, 16)} to ${utc(st.range.max).slice(0, 16)}` });
    return h("form", { class: "jg-goto", dataset: { key: "goto" }, on: { submit: (e) => {
      e.preventDefault();
      const t = parseUtc(input.value);
      if (t === null) { msg.textContent = "Use the form 2022-02-07 11:34 (UTC)."; return; }
      if (t < st.range.min || t > st.range.max) { msg.textContent = `Outside this session: ${utc(st.range.min).slice(0, 16)} to ${utc(st.range.max).slice(0, 16)} UTC.`; return; }
      setTau(t); msg.textContent = `τ moved to ${utc(st.tau)}.`;
    } } },
      h("label", { for: "jg-goto", class: "jg-k", text: "Go to time (UTC)" }), input,
      h("button", { type: "submit", class: "btn", dataset: { key: "goto-go" }, text: "Move τ" }), msg);
  }

  async function activity() {
    const binS = pickBinS(st.data.t_first, st.data.t_last, st.el.trackEl.clientWidth);
    if (st.activity?.bin_s === binS) return;
    st.actErr = null; drawActMsg();
    const r = await api.getActivity(sid, binS);
    if (!st.alive) return;
    if (r.ok) { st.activity = r.data; st.actErr = null; } else st.actErr = r;
    redraw(); drawActMsg();
  }
  function drawActMsg() {                                  // telemetry failed: say so under the track, with a retry
    replace(st.el.actMsg, st.actErr && !st.activity ? errorFrame(st.actErr, { retry: { label: "Load the telemetry again", run: () => { st.activity = null; activity(); } } }) : null);
  }

  function redraw() {
    st.lastW = st.el.trackEl.clientWidth;
    const vm = st.pred, state = resultState({ pred: vm, err: st.err, busy: st.busy, tau: st.tau });
    st.track.draw({ range: st.range, activity: st.activity, activityError: st.actErr && !st.activity ? describe(st.actErr).title : null,
      lanes: lanes(st.activity), runs: [], progress: null, ref: null, tau: st.tau,
      notObserved: state === "fresh" ? vm.notObserved : [], resultTau: vm?.tau ?? null,
      projection: vm?.ok ? { tau: vm.tau, label: `next: ${vm.nextAction}`, stale: state !== "fresh", draw: st.drawOn } : null });
    st.drawOn = false;                                     // the line draws on once, when the prediction arrives
    tauText();
  }
  function tauText() {
    st.el.tau.textContent = utc(st.tau);
    const b = binAt(st.activity, st.tau);
    st.el.note.textContent = !st.activity ? "" : b?.mixed ? "the bin under τ may hold alerts after τ: those are not used" : `${binLabel(st.activity.bin_s)} bins`;
    const state = resultState({ pred: st.pred, err: st.err, busy: st.busy, tau: st.tau });
    st.el.predict.setAttribute("aria-disabled", String(state === "loading" || state === "fresh"));
    st.el.predict.setAttribute("aria-busy", String(state === "loading"));
    replace(st.el.predict, icon("target"), state === "loading" ? "Predicting…" : state === "fresh" ? "Predicted at this τ" : "Predict the next step");
  }
  function setTau(t) {
    st.tau = clampTau(t, st.range);
    st.track.setTau(st.tau);
    signals.observed(signals.observedShare(st.tau, st.data.t_first, st.data.t_last));
    const was = st.shown;
    tauText();
    if (resultState({ pred: st.pred, err: st.err, busy: st.busy, tau: st.tau }) !== was) { redraw(); drawAll(); }   // no request: an earlier result is marked as for another τ
  }

  async function predict() {
    const state = resultState({ pred: st.pred, err: st.err, busy: st.busy, tau: st.tau });
    if (state === "loading" || state === "fresh") return;
    if (!st.decl.ok()) return;                                           // R-1: nothing is sent without the declaration
    const tau = st.tau;
    st.busy = true; st.err = null; st.t0 = Date.now(); drawAll(); tauText(); slow();
    const r = await api.predict(sid, tau);
    if (!st.alive) return;
    st.busy = false;
    if (r.ok) { st.pred = predictionView(r.data); rememberPrediction(r.data, now()); st.drawOn = true; if (st.pred.ok) signals.predicted(); }
    else st.err = r;
    redraw(); drawAll();
  }
  function slow() {                                        // latency: after SLOW_MS the answer says the request is still running
    if (!st.busy) return;
    if (Date.now() - st.t0 >= SLOW_MS) drawAnswer();
    st.later(slow, 1000);
  }

  function drawAll() { st.shown = resultState({ pred: st.pred, err: st.err, busy: st.busy, tau: st.tau }); drawAnswer(); drawLadder(); drawInputs(); }

  function drawAnswer() {
    const el = st.el, vm = st.pred, state = resultState({ pred: vm, err: st.err, busy: st.busy, tau: st.tau });
    const secs = st.busy ? Math.round((Date.now() - st.t0) / 1000) : 0;
    const k = (t) => h("p", { class: "jg-k", text: t });
    let main;
    if (state === "loading") main = h("div", { class: "pr-a-main" }, k("Next action"),
      h("p", { class: "pr-big pr-pending", text: "Asking the model…" }),
      h("p", { class: "pr-plain", role: "status", text: secs * 1000 >= SLOW_MS ? `Still waiting for the server (${secs} s). The request is running; this answer appears when it returns.` : `Sending τ ${utc(st.tau)} to the server. Only alerts before τ are used.` }));
    else if (state === "error") main = h("div", { class: "pr-a-main jg-err" }, k("Prediction unavailable"), errorFrame(st.err, { retry: { label: "Try again", run: predict } }));
    else if (!vm) main = h("div", { class: "pr-a-main" }, k("Next action"), h("p", { class: "pr-big pr-none", text: "No prediction yet" }),
      h("p", { class: "pr-plain", text: "Place τ on the Attack Track below, then press Predict. The model sees only the alerts before τ. Moving τ never asks the model." }));
    else if (!vm.ok) main = h("div", { class: "pr-a-main" }, k(`At ${vm.tauText}`), h("p", { class: "pr-big pr-none", text: vm.refused ? "Refused" : "No prediction" }),
      h("p", { class: "pr-plain", dataset: { key: vm.refused ? "refused" : "abstained" }, text: vm.refused ? `${vm.refusal} Move τ later in the attack and predict again.`
        : "There are no usable alerts before this τ, so the model abstained. Move τ later in the attack and predict again." }));
    else main = [h("div", { class: "pr-a-main" }, h("p", { class: "jg-k" }, "Next action", h("span", { class: "pr-k-at", text: ` · at ${vm.tauText}` })), h("p", { class: "pr-big pr-act", text: vm.nextAction }),
        h("p", { class: "pr-plain", text: J.ACTION_PLAIN[vm.nextAction] ?? "" })),
      h("div", { class: "pr-a-stage" }, k("Next new stage"), h("p", { class: "pr-stage", text: J.stageName(vm.nextStage) ?? MISSING }),
        h("p", { class: "pr-plain", text: J.STAGE_TARGET_NOTE }))];
    const share = vm?.ok && state !== "loading" && state !== "error";
    keepFocus([el.answer], () => replace(el.answer,
      h("h2", { id: "pr-ans-h", class: "visually-hidden", text: "The model's answer" }),
      state === "stale" && h("p", { class: "notice warn pr-stale", role: "status", text: `τ moved. This answer is for ${vm.tauText}; press Predict for the new τ.` }),
      h("div", { class: `pr-a${state === "stale" ? " is-stale" : ""}` }, main,
        h("div", { class: "pr-a-side" },
          share && h("div", { class: "pr-share" },
            h("p", {}, h("span", { class: "muted", text: "Vote share " }), h("span", { class: "num strong", text: typeof vm.actionShare === "number" ? voteShare(vm.actionShare) : MISSING }),
              h("span", { class: "muted", text: " action · " }), h("span", { class: "num strong", text: typeof vm.stageShare === "number" ? voteShare(vm.stageShare) : MISSING }), h("span", { class: "muted", text: " stage" })),
            h("p", { class: "muted xs pr-long", text: VOTE_NOTE }),
            h("p", { class: "muted xs pr-short", text: "Agreement among 500 trees: not a probability, not certainty." })),
          st.decl.el, el.predict,
          state === "fresh" && vm?.ok && h("a", { class: "btn ghost pr-explain", href: go("explain"), dataset: { key: "jg-explain" } }, "Explain this prediction", icon("arrow-right"))))));
  }

  // the documented order of this scenario's steps: reference only, ordinal (no times), never a model input
  function drawLadder() {
    const seq = st.seq, vm = st.pred, state = resultState({ pred: vm, err: st.err, busy: st.busy, tau: st.tau });
    const said = vm?.ok && state !== "loading" && state !== "error" ? vm.nextAction : null;
    if (!seq) return replace(st.el.ladder);
    replace(st.el.ladder,
      h("div", { class: "pr-lad-head" }, h("h2", { id: "pr-lad-h", class: "jg-h2", text: "Documented attack steps" }), h("span", { class: "ref-tag", text: "Reference only" })),
      h("p", { class: "muted small", text: `The order documented for ${st.v.recipe.scenario} (${J.SRC.sequences}). Order only: these steps are not placed in time, are never sent to the model and do not score this answer.` }),
      h("ol", { class: "pr-steps" }, seq.map((a) => h("li", { class: `pr-step${a === said ? " is-said" : ""}` },
        h("span", { class: "mono pr-step-a", text: a }), h("span", { class: "pr-step-s", text: J.stageName(J.stageFor(a)) }),
        a === said && h("span", { class: "pr-step-said", text: state === "stale" ? "earlier answer" : "the model's answer" })))),
      said && !seq.includes(said) && h("p", { class: "muted small", text: `The model's answer, ${said}, is not one of these documented steps.` }));
  }

  function drawInputs() {
    const vm = st.pred, state = resultState({ pred: vm, err: st.err, busy: st.busy, tau: st.tau });
    const has = vm && state !== "loading" && state !== "error";
    replace(st.el.inputs,
      h("h2", { id: "pr-in-h", class: "jg-h2", text: "What the answer used" }),
      !has ? h("p", { class: "muted small", text: "After a prediction: how many alerts before τ were used, how many after τ were ignored, and the server's own assumption." })
      : [h("dl", { class: "jg-kv" },
          kv("τ of this answer", vm.tauText), kv("Alerts before τ (the input)", int(vm.alertsBefore)), kv("Alerts at or after τ (ignored)", int(vm.ignoredFuture)),
          kv("Model", `${vm.modelKey}${vm.inSample ? " (in-sample)" : " (held out: never trained on this scenario)"}`)),
         vm.precondition && h("p", { class: "jg-pre", dataset: { key: "precondition" } }, icon("flag"), vm.precondition)],   // the server's own assumption, verbatim
      h("p", { class: "small" }, h("a", { href: `#/replay/${sid}`, dataset: { key: "pr-workspace" }, text: "Open this session in Advanced Attack Replay" }),
        h("span", { class: "muted", text: " for detector rows, model inputs and timeline runs." })));
  }
}

// no session chosen yet: offer the ready held-out replays inline, and the full scenario list
// Phase 11 M1 (U-4): the first screen answers "what can I predict, and how?" at a glance: every ready replay as one row
// with its action, the eight scenarios with their state, how a prediction works (with the precondition), and the last
// prediction this tab made. Nothing is predicted from here.
function chooser(body, st) {
  const LEAD = "CyberStage reads the intrusion-detection alerts of an attack already under way and predicts the next attack action and the next new stage. Choose a recorded attack to replay; the held-out model answering has never seen it.";
  replace(body, head("Predict an attacker's next move", LEAD), h("div", { class: "skeleton pr-skel-a", "aria-hidden": "true" }));
  load();
  async function load() {
    const [l, sc] = await Promise.all([api.listSessions(), api.getScenarios()]);
    if (!st.alive) return;
    if (!l.ok) return replace(body, head("Predict an attacker's next move"), h("div", { class: "panel flush" }, errorFrame(l, { retry: { label: "Retry", run: load } })));
    const ready = l.data.sessions.filter((x) => x.state === "ready" && !x.model?.in_sample && x.recipe?.scenario);
    const open = (x) => { setJudgeSid(x.session_id); prediction(body, st); };
    const names = sc.ok ? sc.data.scenarios.map((x) => x.scenario) : [];
    const stateOf = (n) => ready.some((x) => x.recipe.scenario === n) ? ["ok", "Ready"]
      : l.data.sessions.some((x) => x.recipe?.scenario === n && ACTIVE.includes(x.state)) ? ["wait", "Loading"] : ["idle", "Not loaded"];
    const last = lastPrediction(), lv = last?.env ? predictionView(last.env) : null;
    replace(body, head("Predict an attacker's next move", LEAD),
      h("div", { class: "pr-home" },
        h("section", { class: "pr-pick", "aria-labelledby": "pr-pick-h" },
          h("div", { class: "pr-sec-h" }, h("h2", { id: "pr-pick-h", class: "jg-h2", text: "Ready to replay" }),
            h("a", { class: "card-link", href: go("scenarios"), text: "All eight scenarios" })),
          ready.length ? h("ul", { class: "pr-pick-list" }, ready.map((x, i) => h("li", { class: "pr-row" },
            h("span", { class: "pr-row-n", text: x.recipe.scenario }),
            h("span", { class: "pr-row-m" }, h("span", { class: "num", text: int(x.data?.alerts) }), " alerts", h("span", { class: "muted", text: ` · ${x.data?.t_first != null ? dur(x.data.t_last - x.data.t_first) : MISSING} recorded · held-out model ${x.model?.key ?? ""}` })),
            h("button", { type: "button", class: `btn small${i ? "" : " primary"}`, dataset: { key: `pr-pick:${x.recipe.scenario}` }, on: { click: () => open(x) } }, icon("target"), "Open the replay"))))
            : empty("No replay is ready yet", "Start a held-out session for a scenario: the server verifies its files and reads the alerts.", go("scenarios"), "Choose a scenario"),
          names.length ? h("ul", { class: "pr-sclist", "aria-label": "The eight recorded scenarios" }, names.map((n) => { const [k, t] = stateOf(n);
            return h("li", { class: `pr-scen-i ${k}` }, h("span", { class: "gl-dot", "aria-hidden": "true" }), h("span", { class: "pr-scen-n", text: n }), h("span", { class: "muted xs", text: t })); })) : null),
        h("aside", { class: "pr-how", "aria-labelledby": "pr-how-h" },
          h("h2", { id: "pr-how-h", class: "jg-h2", text: "How a prediction works" }),
          h("dl", { class: "pr-how-l" },
            h("dt", { text: "Input" }), h("dd", { text: "Only the alerts recorded before the cut time τ you choose. Everything after τ stays hidden." }),
            h("dt", { text: "Output" }), h("dd", { text: "The next attack action and the next new stage, each with its vote share (agreement among 500 trees, not a probability)." }),
            h("dt", { text: "Precondition" }), h("dd", { text: "Valid only while an attack step is in progress: you declare it before each prediction. The model is not an attack detector." })),
          h("div", { class: "pr-last" }, h("h3", { class: "jr-k", text: "Last prediction in this tab" }),
            lv ? [h("p", { class: "pr-last-v" }, h("strong", { text: lv.ok ? lv.nextAction : lv.refused ? "Refused" : "No prediction" }), lv.ok ? ` · ${J.stageName(lv.nextStage) ?? lv.nextStage}` : ""),
                  h("p", { class: "muted xs", text: `${last.env.scenario} · τ ${lv.tauText}${lv.ok ? ` · vote share ${voteShare(lv.actionShare)}` : ""}` })]
              : h("p", { class: "muted small", text: "None yet. Open a replay, place τ inside the attack and predict." })))));
  }
}

// ---------- 2. scenarios: the eight recorded attacks, a held-out session for one, and the two workflows ----------
function scenarios(body, st) {
  const grid = h("div", { class: "jg-scen-grid", role: "list", "aria-label": "Attack scenarios" });
  const detail = h("section", { class: "jg-detail", "aria-live": "polite", "aria-labelledby": "jg-sel-h" });
  st.sel = null; st.scen = null; st.list = null;
  replace(body, head("Choose an attack scenario", "Each scenario is a recorded attack on a simulated company network. Pick one to replay; the model that answers has never seen it."),
    h("div", { class: "jg-scen" }, grid, detail),
    h("aside", { class: "jg-note", "aria-label": "Raw log lines and alerts" }, icon("pulse"),
      h("div", {}, h("p", { class: "jg-note-h", text: "Raw log lines are not alerts" }),
        h("p", { text: "The detectors write raw log lines. When a session loads, the server verifies every file and turns those lines into alerts, removing duplicate copies of the same Suricata alert. The model only ever sees the alerts." }))),
    ways());
  load();

  async function load() {
    const [s, l] = await Promise.all([api.getScenarios(), api.listSessions()]);
    if (!st.alive) return;
    detail.hidden = !s.ok;                                // no scenarios, nothing to detail: the error takes the full width
    if (!s.ok) return replace(grid, h("div", { class: "panel flush jg-span" }, errorFrame(s, { retry: { label: "Retry", run: load } })));
    st.scen = s.data.scenarios; st.list = l.ok ? l.data.sessions : [];
    const cur = judgeSid() && st.list.find((x) => x.session_id === judgeSid());
    st.sel ??= cur?.recipe?.scenario ?? st.scen.find((x) => heldOut(x.scenario)?.state === "ready")?.scenario ?? null;
    draw();
  }
  const sessionsFor = (name) => (st.list ?? []).filter((x) => x.recipe?.scenario === name && x.state !== "failed");
  const heldOut = (name) => sessionsFor(name).find((x) => x.state === "ready" && !x.model?.in_sample)
    ?? sessionsFor(name).find((x) => ACTIVE.includes(x.state) && x.recipe?.model === "held_out");

  function draw() {
    keepFocus([grid, detail], () => {
      replace(grid, st.scen.map((sc) => {
        const f = sc.files ?? {}, w = f[`${sc.scenario}_wazuh.json`], a = f[`${sc.scenario}_aminer.json`];
        const all = Object.values(f), present = all.filter((x) => x.present).length, ses = heldOut(sc.scenario), seq = J.sequenceFor(sc.scenario);
        const on = st.sel === sc.scenario;
        return h("div", { role: "listitem" }, h("button", { type: "button", class: `jg-scen-card${on ? " is-on" : ""}`, "aria-pressed": String(on), dataset: { key: `jg-scen:${sc.scenario}` },
          on: { click: () => { st.sel = sc.scenario; draw(); reveal(); } } },
          h("span", { class: "jg-sc-top" }, h("span", { class: "jg-sc-name", text: sc.scenario }),
            h("span", { class: `jg-sc-state${ses?.state === "ready" ? " ok" : ""}`, text: ses ? (ses.state === "ready" ? "Ready to replay" : "Loading…") : present === all.length ? "Files verified on disk" : `${present} of ${all.length} files` })),
          h("span", { class: "jg-sc-lines" },
            h("span", {}, h("span", { class: "num", text: int(w?.lines) }), " Wazuh"), h("span", {}, h("span", { class: "num", text: int(a?.lines) }), " AMiner"),
            h("span", { class: "muted", text: "raw log lines" })),
          seq && h("span", { class: "jg-sc-seq" }, h("span", { class: "jg-sc-dots", "aria-hidden": "true" }, seq.map(() => h("span", { class: "jg-dot" }))),
            h("span", { class: "muted", text: `${seq.length} documented attack steps` }))));
      }));
      drawDetail();
    });
  }

  function reveal() {                                   // one column (tablets, phones): the details sit under the cards
    if (!matchMedia("(max-width: 1100px)").matches) return;
    detail.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce" ? "auto" : "smooth" });
  }
  function drawDetail() {
    const name = st.sel;
    if (!name) return replace(detail, h("h2", { id: "jg-sel-h", class: "jg-h2", text: "No scenario selected" }),
      h("p", { class: "muted", text: "Select a scenario card to see its telemetry and start the replay." }));
    const ses = heldOut(name), seq = J.sequenceFor(name);
    const finalOnly = !ses && sessionsFor(name).some((x) => x.state === "ready" && x.model?.in_sample);
    replace(detail,
      h("p", { class: "jg-eyebrow", text: "Selected scenario" }),
      h("h2", { id: "jg-sel-h", class: "jg-sel-name", text: name }),
      seq && h("div", { class: "jg-seq" }, h("p", { class: "jg-k", text: "Documented attack steps (reference only, never shown to the model)" }),
        h("ol", {}, seq.map((x) => h("li", {}, h("span", { class: "mono", text: x }), h("span", { class: "muted", text: J.stageName(J.stageFor(x)) }))))),
      ses?.state === "ready" ? [
        h("dl", { class: "jg-tele" },
          tele("Raw log lines read", int(rawLogLines(ses)), "Wazuh and AMiner files, verified"),
          tele("Alerts after de-duplication", int(ses.data?.alerts), ses.data?.alerts_by_source ? `${int(ses.data.alerts_by_source.wazuh)} Wazuh · ${int(ses.data.alerts_by_source.suricata)} Suricata · ${int(ses.data.alerts_by_source.aminer)} AMiner` : null)),
        h("p", { class: "jg-ok" }, icon("check"), `Session ready · held-out model ${ses.model?.key ?? ""} never saw ${name}`),
        h("a", { class: "btn primary jg-cta", href: go("prediction"), dataset: { key: "jg-use" }, on: { click: () => setJudgeSid(ses.session_id) } }, "Replay this attack", icon("arrow-right"))]
      : ses ? [h("p", { role: "status", text: `A session for ${name} is ${ses.state}: the server is verifying and reading its files.` }), h("div", { class: "jg-prog", "aria-hidden": "true" })]
      : [h("p", { class: "muted", text: finalOnly
            ? `Only a final-model session exists for ${name}. That model was trained on ${name}, so the Command Center starts a held-out one instead.`
            : `No session is loaded for ${name} yet. Starting one makes the server verify the files and read the alerts; it takes a few seconds to a few minutes.` }),
         st.startErr && h("div", { class: "jg-err" }, errorFrame(st.startErr, { retry: { label: "Try again", run: () => start(name) } })),
         h("button", { type: "button", class: "btn primary jg-cta", dataset: { key: "jg-start" }, "aria-busy": String(!!st.starting), on: { click: () => start(name) } },
           st.starting ? "Starting…" : `Start a session for ${name}`)]);
  }
  const tele = (k, v, s) => h("div", {}, h("dt", { text: k }), h("dd", {}, h("span", { class: "num jg-big", text: v }), s && h("span", { class: "muted small", text: s })));

  async function start(name) {
    if (st.starting) return;
    st.starting = true; st.startErr = null; drawDetail();
    const r = await api.createSession({ scenario: name, model: "held_out", on_error: "raise" });
    if (!st.alive) return;
    st.starting = false;
    if (!r.ok) { st.startErr = r; return drawDetail(); }
    rememberRecipe(r.data);
    setJudgeSid(r.data.session_id);
    watch(r.data.session_id);
  }
  async function watch(sid) {                            // this page's own new session: poll it until it is ready
    const r = await api.getSession(sid);
    if (!st.alive) return;
    const l = await api.listSessions();
    if (!st.alive) return;
    if (l.ok) st.list = l.data.sessions;
    if (r.ok && !st.list.some((x) => x.session_id === sid)) st.list.push(r.data);
    draw();
    if (r.ok && ACTIVE.includes(r.data.state)) st.later(() => watch(sid), SESSION_POLL_MS);
    if (r.ok && r.data.state === "failed") { st.startErr = { code: r.data.error?.code ?? "session_failed", message: r.data.error?.message ?? "The session failed", requestId: null }; drawDetail(); }
  }
}

// the two workflows, kept apart: recorded research data vs the synthetic Attack Simulation
function ways() {
  return h("section", { class: "jg-ways", "aria-labelledby": "jg-ways-h" },
    h("h2", { id: "jg-ways-h", class: "jg-h2", text: "Two workflows, kept apart" }),
    h("div", { class: "jg-duo" },
      h("div", { class: "jg-way research" },
        h("span", { class: "jg-way-k" }, icon("shield"), "Research replay · recorded data"),
        h("span", { class: "jg-way-t", text: "Replay a recorded AIT-ADS attack and ask the validated model for the next action" }),
        h("span", { class: "jg-way-s", text: "Real telemetry, the held-out research model, results backed by the project's reports. This page." })),
      h("a", { class: "jg-way sim", href: "#/simulation", dataset: { key: "jg-way-sim" } },
        h("span", { class: "jg-way-k" }, icon("radar"), "Attack simulation · synthetic data"),
        h("span", { class: "jg-way-t", text: "Watch a simulated intrusion in a fictitious lab, flagged by transparent rules" }),
        h("span", { class: "jg-way-s", text: "Generated events only. The research model is never run on them, and no detection accuracy is claimed." }),
        h("span", { class: "jg-way-go" }, "Open the simulation", icon("arrow-right")))));
}

// "2022-02-03 00:00 to 23:50 UTC" on one day; the end date too when the span crosses midnight (live sessions span days)
// "2022-02-07 11:34" or "2022-02-07T11:34:05" (UTC) → epoch seconds; anything else → null
export function parseUtc(text) {
  const m = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*(?:UTC|Z)?\s*$/i.exec(text ?? "");
  if (!m) return null;
  const [y, mo, d, hh, mi, ss = "0"] = m.slice(1).map((x) => x ?? "0");
  const ms = Date.UTC(+y, +mo - 1, +d, +hh, +mi, +ss), back = new Date(ms);
  return back.getUTCMonth() === +mo - 1 && back.getUTCDate() === +d && +hh < 24 && +mi < 60 && +ss < 60 ? ms / 1000 : null;
}

export function span(t0, t1) {
  const a = utc(t0).slice(0, 16), b = utc(t1).slice(0, 16);
  return `${a} to ${a.slice(0, 10) === b.slice(0, 10) ? b.slice(11) : b} UTC`;
}
function answer(k, v, sub, share, cls = "") {
  return h("div", { class: `jg-ans ${cls}`.trim() }, h("p", { class: "jg-k", text: k }), h("p", { class: "jg-ans-v", text: v ?? MISSING }),
    sub && h("p", { class: "jg-ans-s", text: sub }),
    typeof share === "number" && h("p", { class: "jg-ans-share" }, h("span", { class: "muted", text: "vote share " }), h("span", { class: "num strong", text: voteShare(share) }), h("span", { class: "muted", text: " · agreement, not a probability" })));
}
function empty(title, text, href, label) {
  return h("section", { class: "jg-empty" }, h("h2", { text: title }), h("p", { class: "muted", text }), h("a", { class: "btn primary", href }, label, icon("arrow-right")));
}

// ---------- 4. prediction explained ----------
function explain(body, st) {
  const last = lastPrediction();
  if (!last) return replace(body, head("What the prediction means"), empty("No prediction yet",
    "Explanations come only from a real prediction. Make one on the Prediction page: choose τ and press Predict.", go("prediction"), "Go to Prediction"), ...howItWorks(st));
  const env = last.env, vm = predictionView(env), rel = vm.reliability?.next_action;
  if (!vm.ok) return replace(body, head("What the prediction means"), empty("The model made no prediction",
    `At ${vm.tauText} there were no usable alerts before τ, so there is nothing to explain. Move τ later and predict again.`, go("prediction"), "Go to Prediction"), ...howItWorks(st));
  const top = (vm.votes?.next_action ?? []).slice(0, 5);
  replace(body,
    head("What the prediction means", `${env.scenario ?? "This scenario"} at ${vm.tauText}. Everything in the first part of this page comes from that one server response.`),
    h("section", { class: "jg-verdict", "aria-labelledby": "jg-v-h" },
      h("h2", { id: "jg-v-h", class: "visually-hidden", text: "The prediction" }),
      answer("The attacker's next action is predicted to be", vm.nextAction, J.ACTION_PLAIN[vm.nextAction], null),
      h("div", { class: "jg-verdict-side" },
        answer("The next new stage the attack will enter", J.stageName(vm.nextStage), J.STAGE_TARGET_NOTE, null, "stage"),
        vm.consistency && h("p", { class: "muted small", text: vm.consistency }))),
    h("div", { class: "jg-duo" },
      h("section", { class: "jg-card", "aria-labelledby": "jg-vs-h" },
        h("h2", { id: "jg-vs-h", text: "How strongly the trees agree" }),
        h("ul", { class: "jg-votes", "aria-label": "Vote share per next action" }, top.map((x, i) =>
          h("li", { class: i === 0 ? "top" : "" }, h("span", { class: "mono jg-vl", text: x.label }),
            h("span", { class: "jg-vt", "aria-hidden": "true" }, h("span", { style: `width:${(x.value * 100).toFixed(1)}%` })),
            h("span", { class: "num jg-vv", text: voteShare(x.value) })))),
        h("p", { text: J.voteSentence(vm.actionShare) }),
        vm.voteNote && h("details", { class: "jg-more" }, h("summary", { text: "The server's exact definition" }), h("p", { class: "muted small", text: vm.voteNote }))),
      h("section", { class: "jg-card", "aria-labelledby": "jg-saw-h" },
        h("h2", { id: "jg-saw-h", text: "What the model looked at" }),
        vm.precondition && h("p", { class: "jg-pre", dataset: { key: "precondition" } }, icon("flag"), vm.precondition),
        h("dl", { class: "jg-kv" },
          kv("Alerts before τ (the input)", int(vm.alertsBefore)),
          kv("Alerts at or after τ (ignored)", int(vm.ignoredFuture)),
          kv("Detectors seen before τ", (env.result.evidence?.detectors_observed ?? []).join(", ") || MISSING),
          kv("History before τ", dur(env.result.evidence?.history_span_s)),
          kv("Model", `${vm.modelKey}${vm.inSample ? " (in-sample: trained on this scenario)" : " (never trained on this scenario)"}`)))),
    ...howItWorks(st),
    rel?.available && h("section", { class: "jg-card jg-rel", "aria-labelledby": "jg-rel-h" },
      h("h2", { id: "jg-rel-h", text: "How often answers like this were right before" }),
      h("p", { class: "jg-rel-v" }, h("span", { class: "num jg-big", text: `${Math.round(rel.accuracy * 100)} %` }),
        h("span", { text: ` of ${int(rel.n)} held-out predictions with a vote share in the ${rel.band} band (${rel.lower}–${rel.upper}) were correct` })),
      h("p", { class: "muted small", text: `${vm.reliability.basis}. This is historical accuracy, not the chance that this prediction is right.` })));
}
const kv = (k, v) => [h("dt", { text: k }), h("dd", { text: v })];


// how CyberStage works (formerly the overview stage): what it is and is not, observe → analyse → predict, how the model
// decides, and the served model and dataset (GET /model, GET /scenarios)
function howItWorks(st) {
  const model = h("span", { class: "jg-fact-v", text: "Random Forest" }), modelSub = h("span", { class: "jg-fact-s", text: "Loading the served model…" });
  const data = h("span", { class: "jg-fact-s", text: "Loading the scenario list…" });
  const predicts = h("span", { text: "the next attack action and the next new stage the attack will enter" });
  api.getModel().then((r) => {
    if (!st.alive) return;
    if (!r.ok) { modelSub.textContent = `Model details unavailable: ${describe(r).title}`; return; }
    model.textContent = modelFamily(r.data.model_id);
    replace(modelSub, h("span", { class: "mono", text: r.data.model_id }), ` · ${r.data.status}`);
    const n = (t) => r.data.classes?.[t]?.length;
    if (n("next_action") && n("next_stage")) predicts.textContent = `the next attack action (${n("next_action")} possible) and the next new stage the attack will enter (${n("next_stage")} possible)`;
  });
  api.getScenarios().then((r) => {
    if (!st.alive) return;
    data.textContent = r.ok ? `${r.data.scenarios.length} simulated enterprise attack scenarios · Wazuh, Suricata, AMiner` : `Scenario list unavailable: ${describe(r).title}`;
  });
  return [
    h("section", { class: "jg-flow-wrap", "aria-labelledby": "jg-how" },
      h("h2", { id: "jg-how", class: "jg-h2", text: "How CyberStage works" }),
      h("ul", { class: "jg-tags", "aria-label": "What CyberStage is and is not" },
        h("li", { class: "is" }, icon("check"), "Predicts the next step of an attack in progress"),
        h("li", {}, icon("close"), "Not an attack detector"),
        h("li", {}, icon("close"), "Does not block or stop attacks"),
        h("li", {}, icon("check"), "Runs offline on recorded data")),
      h("ol", { class: "jg-flow" },
        flowStep("observe", "eye", "Observe", "Alerts from three detectors — Wazuh, Suricata and AMiner — up to a moment τ that you choose. Nothing after τ."),
        flowStep("analyse", "pulse", "Analyse", "Counts of each alert type over the last 10 s, 1 min, 5 min and 15 min, and how long ago each type last appeared (up to 2 h)."),
        flowStep("predict", "target", "Predict", null, [h("span", { text: "A Random Forest of 500 decision trees votes on " }), predicts, "."]))),
    h("section", { class: "jg-card", "aria-labelledby": "jg-dec-h" },
      h("h2", { id: "jg-dec-h", text: "How the model decides" }),
      h("ol", { class: "jg-decide" },
        h("li", {}, h("strong", { text: "Count. " }), "For every alert type, it counts the alerts in the 10 s, 1 min, 5 min and 15 min before τ."),
        h("li", {}, h("strong", { text: "Remember. " }), "For every alert type, it notes how long ago that type last appeared, looking back up to 2 hours."),
        h("li", {}, h("strong", { text: "Vote. " }), "500 decision trees, each trained on the same kind of counts from other scenarios, vote for the next action; the answer is the action with the most weight.")),
      h("p", { class: "muted small", text: "The server does not explain individual predictions: it returns the answer, the vote shares and the evidence counts. Source of the method: models/rf_recency_v1/MODEL_CARD.md." })),
    h("section", { class: "jg-facts", "aria-label": "Model and data" },
      fact("Model", model, modelSub),
      fact("Dataset", h("span", { class: "jg-fact-v", text: "AIT Alert Data Set" }), data),
      fact("Validation", h("span", { class: "jg-fact-v", text: "Leave one scenario out" }), h("span", { class: "jg-fact-s", text: "Always tested on an attack scenario the model never saw" })))];
}
function flowStep(cls, ico, title, text, kids) {
  return h("li", { class: `jg-flow-step ${cls}` },
    h("span", { class: "jg-flow-i", "aria-hidden": "true" }, icon(ico)),
    h("h3", { text: title }), h("p", {}, text ?? kids));
}
function fact(k, v, s) { return h("div", { class: "jg-fact" }, h("p", { class: "jg-fact-k", text: k }), v, s); }

// ---------- 4. results (documented research results) ----------

// The documented research results. The Command Center shows the essentials and folds the detail away (Phase 7 found
// the results stage dense); the Investigation Workspace's Evaluation screen opens everything (full = true).
export function researchBody(full) {
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const bar = (r, max = 1) => h("li", { class: `jg-cmp${r.selected ? " is-sel" : ""}` },
    h("span", { class: "jg-cmp-l", text: r.label }),
    h("span", { class: "jg-cmp-t", "aria-hidden": "true" }, h("span", { class: "jg-cmp-b", style: `width:${pct(r.value / max)}` }),
      r.lo !== undefined && h("span", { class: "jg-cmp-ci", style: `left:${pct(r.lo / max)};width:${pct((r.hi - r.lo) / max)}` })),
    h("span", { class: "num jg-cmp-v", text: r.value.toFixed(3) }),
    h("span", { class: "visually-hidden", text: `${r.label}: macro-F1 ${r.value.toFixed(3)}${r.lo !== undefined ? `, 95 % interval ${r.lo.toFixed(3)} to ${r.hi.toFixed(3)}` : ""}.` }));
  const final50 = J.MACRO_F1_ACTION[1];
  return [
    h("p", { class: "jg-research", role: "note" }, icon("flag"), "These are research results from the project reports, not live API answers. Each figure names its source."),
    h("section", { class: "jg-headline", "aria-labelledby": "jg-hl" },
      h("div", {}, h("p", { class: "jg-k", text: "Next-action macro-F1, halfway through an attack step" }),
        h("p", { id: "jg-hl", class: "jg-hero-n" }, h("span", { class: "num", text: final50.value.toFixed(3) }), h("span", { class: "jg-hero-of", text: " / 1" })),
        h("p", { class: "muted", text: `95 % interval ${final50.lo.toFixed(2)}–${final50.hi.toFixed(2)} · ${J.CHECKPOINT_STEPS} attack steps · ${J.N_ACTIONS} possible actions` }),
        source(J.SRC.f1)),
      h("div", { class: "jg-hl-side" },
        mini("Balanced accuracy", J.BALANCED_ACC_ACTION[1].value, "at 50 %", J.SRC.bacc),
        mini("Next-stage macro-F1", J.MACRO_F1_STAGE[1].value, "at 50 %", J.SRC.stage),
        mini("Always guessing the most common action", J.COMPARISON_50[0].value, "macro-F1 at 50 %", J.COMPARISON_50[0].src))),
    h("section", { class: "jg-card", "aria-labelledby": "jg-loso-h" },
      h("h2", { id: "jg-loso-h", text: "Leave one scenario out: the exam the model never saw" }),
      h("div", { class: "jg-loso", "aria-hidden": "true" }, Array.from({ length: J.N_SCENARIOS }, (_, r) =>
        h("div", { class: "jg-loso-row" }, Array.from({ length: J.N_SCENARIOS }, (_, c) => h("span", { class: c === r ? "test" : "train" }))))),
      h("p", { class: "jg-loso-key" }, h("span", { class: "train" }), "train on 7 scenarios", h("span", { class: "test" }), "test on the 8th · repeated 8 times"),
      h("p", { text: "Steps inside one scenario share the same network, hosts and attacker, so testing on part of a scenario the model has seen would flatter it. Holding out a whole scenario measures what we care about: an attack on an environment it has never seen. The feature set was also chosen inside each training set only (nested validation)." })),
    h("div", { class: "jg-duo" },
      h("section", { class: "jg-card", "aria-labelledby": "jg-cmp-h" },
        h("h2", { id: "jg-cmp-h", text: "Compared with simpler approaches" }),
        h("p", { class: "muted small", text: "Next-action macro-F1 at 50 % of a step; the line is the 95 % interval." }),
        h("ul", { class: "jg-cmps" }, J.COMPARISON_50.map((r) => bar(r))),
        source(J.SRC.baselines)),
      h("section", { class: "jg-card", "aria-labelledby": "jg-met-h" },
        h("h2", { id: "jg-met-h", text: "What the two scores mean" }),
        h("dl", { class: "jg-defs" },
          h("dt", { text: "Macro-F1" }), h("dd", { text: "F1 balances how often a predicted action is right (precision) and how many real cases are found (recall). Macro-F1 averages it over all 8 actions, so rare actions count as much as common ones. 1 is perfect." }),
          h("dt", { text: "Balanced accuracy" }), h("dd", { text: "The share of each action's real cases that were found, averaged over the 8 actions. Guessing at random scores 0.125." })),
        h("p", { class: "jg-k", text: "As more of the current step is observed" }),
        h("ul", { class: "jg-cps" }, J.MACRO_F1_ACTION.map((r) => h("li", {}, h("span", { class: "jg-cp-k", text: r.cp }), h("span", { class: "num strong", text: r.value.toFixed(3) }),
          h("span", { class: "jg-cp-t", "aria-hidden": "true" }, h("span", { style: `width:${pct(r.value)}` }))))),
        source(J.SRC.f1))),
    full ? h("div", { class: "jg-trio" },
      list("Where it does well", "good", J.STRENGTHS, `${J.SRC.perClass}; ${J.SRC.f1}`),
      list("Where it struggles", "weak", J.WEAKNESSES, `${J.SRC.perClass}; ${J.SRC.perScenario}; ${J.SRC.sequences}`),
      list("Limitations", "limit", J.LIMITATIONS, J.SRC.limits))
    : h("details", { class: "jg-more jg-card", dataset: { key: "jg-swl" } }, h("summary", { text: "Strengths, weaknesses and limitations" }),
      h("div", { class: "jg-trio" },
      list("Where it does well", "good", J.STRENGTHS, `${J.SRC.perClass}; ${J.SRC.f1}`),
      list("Where it struggles", "weak", J.WEAKNESSES, `${J.SRC.perClass}; ${J.SRC.perScenario}; ${J.SRC.sequences}`),
      list("Limitations", "limit", J.LIMITATIONS, J.SRC.limits))),
    h("details", { class: "jg-more jg-card", open: full || null }, h("summary", { text: "Per-action F1 at 50 % (8 actions, 7–8 steps each)" }),
      h("ul", { class: "jg-cps" }, J.PER_CLASS_50.map((r) => h("li", {}, h("span", { class: "mono jg-cp-k", text: r.cls }), h("span", { class: "num strong", text: r.f1.toFixed(2) }),
        h("span", { class: "jg-cp-t", "aria-hidden": "true" }, h("span", { style: `width:${pct(r.f1)}` }))))),
      source(J.SRC.perClass))];
}
function mini(k, v, s, src) {
  return h("div", { class: "jg-mini" }, h("p", { class: "jg-k", text: k }), h("p", { class: "num jg-mini-v", text: v.toFixed(3) }), h("p", { class: "muted xs", text: s }), h("p", { class: "jg-src xs", text: src }));
}
function list(title, cls, items, src) {
  return h("section", { class: `jg-card jg-list ${cls}`, "aria-label": title }, h("h2", { text: title }),
    h("ul", {}, items.map((t) => h("li", { text: t }))), source(src));
}
