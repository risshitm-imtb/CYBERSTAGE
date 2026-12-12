// Replay screen (design §8, §11, §12, §15–§17): "At this cut time, what does the model expect the attacker to do
// next, and how far can I trust it?" Prediction data flows api -> model/prediction -> panel; reference data flows
// reference.js -> strip lane only. The two never meet.
import * as api from "../api.js";
import { JOB_KEEPALIVE_EVERY, JOB_POLL_MS, JOB_POLL_SLOW_MS, PREDICT_DEBOUNCE_MS, SESSION_POLL_MS, WORKER_WAIT_NOTE_MS, now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { evidence } from "../components/evidence.js";
import { reliability } from "../components/reliability-card.js";
import { errorFrame } from "../components/state.js";
import { strip as makeStrip } from "../components/strip.js";
import { voteShares } from "../components/voteshares.js";
import { binAt, binLabel, lanes, pickBinS } from "../model/activity.js";
import { describe } from "../model/errors.js";
import { MISSING, int, utc } from "../model/format.js";
import { predictionView } from "../model/prediction.js";
import { latestOnly } from "../model/queue.js";
import { ACTIVE, modelLabel, reloadBody, sessionRow } from "../model/sessions.js";
import { clampTau, stageRuns, tauGrid, tauRange } from "../model/timeline.js";
import { loadReference } from "../reference.js";
import { loadRecipes, rememberRecipe } from "../store.js";

const NO_EVIDENCE = "No prediction: no usable alerts before τ (no_evidence)";
const NO_PREDICTION = "No prediction at this τ";
const PHONE = "(max-width: 640px)";               // the app.css phone breakpoint: the τ readout sits under the strip (§18)

export function mount(root, ctx, sid) {
  const st = { alive: true, timers: new Set() };
  const later = (fn, ms) => { const t = setTimeout(() => { st.timers.delete(t); if (st.alive) fn(); }, ms); st.timers.add(t); return t; };
  const unmount = () => { st.alive = false; st.timers.forEach(clearTimeout); st.ro?.disconnect(); st.queue?.cancel(); st.mq?.removeEventListener("change", st.placeTau); };
  if (!sid) { picker(root, st); return { unmount, onStatus() {} }; }
  load();
  return { unmount, onStatus() { if (st.ready) overlay(); } };

  // ---------- session lifecycle ----------
  async function load() {
    if (!st.framed) { frame(null, null, h("div", { class: "skeleton strip-skel", "aria-hidden": "true" }), null); st.framed = true; }
    const r = await api.getSession(sid);
    if (!st.alive) return;
    if (!r.ok) return gone(r);
    const v = r.data;
    if (ACTIVE.includes(v.state)) { waiting(v); later(load, SESSION_POLL_MS); return; }
    if (v.state === "failed") return gone({ code: "session_failed", message: `${v.error?.code}: ${v.error?.message}`, requestId: null }, v.recipe?.scenario);
    rememberRecipe(v);
    st.view = v; st.ready = true;
    build();
  }

  function shell(title, sub, ...body) {
    replace(root, h("div", { class: "title-row" }, h("div", {}, h("h1", { text: title }), sub && h("p", { class: "sub", text: sub }))), body);
  }

  // Phase 5.3 (D-R5): loading and not-ready keep the ready screen's frame (title row, strip panel, both panels), §17.
  // No title: grey bars at the title's size. panelText: null keeps the static skeletons.
  function frame(title, sub, stripBody, panelText) {
    const body = (skel) => panelText ? h("p", { class: "muted", text: panelText }) : skel;
    replace(root,
      h("div", { class: "title-row replay-title" }, h("div", { style: title ? null : "width:100%" },   // grey bars fit the column (a wrapping flex line is as wide as its widest item)
        title ? h("h1", { class: "scenario", text: title }) : [h("h1", { class: "visually-hidden", text: "Replay" }),
          h("div", { class: "skeleton", "aria-hidden": "true", style: "height:34px;width:240px;max-width:100%" })],
        sub ? h("p", { class: "sub", text: sub }) : h("div", { class: "skeleton", "aria-hidden": "true", style: "height:16px;width:420px;max-width:100%;margin-top:8px" }),
        !title && h("p", { class: "visually-hidden", role: "status", text: "Loading session" }))),
      h("section", { "aria-label": "Kill-chain replay strip" },
        h("div", { class: "panel" }, h("div", { class: "chart-head" }, h("h2", { text: "Kill-chain replay" })), stripBody)),
      h("div", { class: "grid replay-grid" },
        h("div", { class: "panel span-8 pred" }, h("h2", { text: "Prediction at τ" }), body([
          h("div", { class: "skeleton", "aria-hidden": "true", style: "height:34px;width:40%;margin-top:16px" }),
          h("div", { class: "skeleton", "aria-hidden": "true", style: "height:160px;margin-top:16px" })])),
        h("div", { class: "panel span-4 evp" }, h("h2", { text: "Evidence and warnings" }),
          body(h("div", { class: "skeleton", "aria-hidden": "true", style: "height:220px;margin-top:16px" })))));
  }

  function waiting(v) {
    const row = sessionRow(v, now());
    frame(row.scenario, row.model, [h("p", { role: "status", text: `Session is ${v.state}: ${row.activeText}` }),
      h("p", { class: "muted small", text: "The strip and the prediction appear when the raw files are verified and read." })],
      "Appears when the session is ready.");
  }

  // 404 / 410 / failed: say what happened and offer the one action that helps (design §17)
  function gone(err, scenario) {
    const recipe = err.details?.recipe ?? loadRecipes().find((x) => x.session_id === sid)?.recipe ?? null;
    const actions = {
      sessions: { label: "Go to Sessions", run: () => { location.hash = "#/sessions"; } },
      retry: { label: "Retry", run: load },
      reload: recipe
        ? { label: recipe.expect ? "Reload" : "Reload (unverified)", run: () => reload(recipe) }
        : { label: "Start again from Sessions", run: () => { location.hash = "#/sessions"; } },
    };
    st.ready = false;                                       // an ended session stops asking for the overlay
    shell(scenario ?? recipe?.scenario ?? st.view?.recipe.scenario ?? "Replay", null, h("div", { class: "panel flush" }, errorFrame(err, actions)),
      h("p", { class: "small", style: "margin-top:12px" }, h("a", { href: "#/sessions", text: "All sessions" })));
  }

  async function reload(recipe) {
    const r = await api.createSession(reloadBody(recipe));
    if (!st.alive) return;
    if (r.ok) { rememberRecipe(r.data); location.hash = `#/replay/${r.data.session_id}`; }
    else gone(r);
  }

  // ---------- the ready screen ----------
  function build() {
    const v = st.view, d = v.data;
    st.range = tauRange(d);
    st.tau = st.range.max;                                   // just after the last alert: the whole session
    st.runs = []; st.progress = null; st.activity = null;
    const el = {
      sub: h("p", { class: "sub" }), finding: h("p", { class: "sub finding", "aria-live": "polite" }),
      tau: h("span", { class: "mono" }), binNote: h("span", { class: "muted small" }),
      predict: h("button", { class: "btn primary", type: "button", text: "Predict at τ", dataset: { key: "predict" }, on: { click: () => submit(true) } }),
      run: h("button", { class: "btn", type: "button", text: "Run timeline", dataset: { key: "run" }, on: { click: runTimeline } }),
      err: h("div", { class: "tau-err" }),
      ckpt: h("label", { class: "ckpt", hidden: true }),
      tl: h("div", { class: "tl-status", "aria-live": "polite" }),
      legend: h("span", { class: "muted small" }), stripEl: h("div", { class: "strip" }),
      pre: h("p", { class: "precondition" }), predPanel: h("div", { class: "panel span-8 pred" }), evPanel: h("div", { class: "panel span-4 evp" }),
      status: h("p", { class: "muted small wait", "aria-live": "polite" }),
    };
    st.el = el;
    // segments never break inside (P2): wrap only at " · " and " to "
    const nw = (text) => h("span", { class: "nw", text });
    replace(el.sub, nw(modelLabel(v.model)), " · ", nw(`${int(d.alerts)} alerts`), " · ", nw(utc(d.t_first)), " to ", nw(utc(d.t_last)));
    el.tauBox = h("div", { class: "tau-box" }, el.tau, el.binNote, el.err);
    el.side = h("div", { class: "side" }, el.tauBox,
      h("div", { class: "actions" }, el.predict, el.run, h("a", { class: "btn ghost", href: "#/sessions", text: "Session details" })));
    replace(root,
      h("div", { class: "title-row replay-title" },
        h("div", {}, h("h1", { class: "scenario", text: v.recipe.scenario }), el.sub, el.finding),
        el.side),
      h("section", { "aria-label": "Kill-chain replay strip" },
        h("div", { class: "panel" },
          h("div", { class: "chart-head" }, h("h2", { text: "Kill-chain replay" }), el.legend),
          el.stripEl, el.tl, el.ckpt, el.pre)),
      h("div", { class: "grid replay-grid" }, el.predPanel, el.evPanel));
    st.strip = makeStrip(el.stripEl, {
      onTau: (t) => setTau(t, false), onCommit: (t) => setTau(t, true),
      onStep: (k) => setTau(k === "home" ? st.range.min : k === "end" ? st.range.max : st.tau + k * (st.activity?.bin_s ?? 60), true),
    });
    // D-R2: on the phone the same τ readout node moves under the strip (no copy, so no duplicate announcements)
    st.mq = matchMedia(PHONE);
    st.placeTau = () => { if (st.mq.matches) el.stripEl.after(el.tauBox); else el.side.prepend(el.tauBox); };
    st.placeTau();
    st.mq.addEventListener("change", st.placeTau);
    st.queue = latestOnly((tau) => api.predict(sid, tau), delivered, { delay: PREDICT_DEBOUNCE_MS });
    renderPrediction();
    redraw();
    activity();
    submit(true);
    overlay();
    st.ro = new ResizeObserver(() => { if (Math.abs(el.stripEl.clientWidth - (st.lastW ?? 0)) > 4) { redraw(); activity(); } });
    st.ro.observe(el.stripEl);
  }

  function redraw() {
    st.lastW = st.el.stripEl.clientWidth;
    st.strip.draw({ range: st.range, activity: st.activity, lanes: lanes(st.activity), runs: st.runs, progress: st.progress,
                    ref: st.ref?.ok ? st.ref.data : null, tau: st.tau, notObserved: st.pred?.notObserved ?? [] });
    tauText();
  }

  function tauText() {
    replace(st.el.tau, `τ ${utc(st.tau)}`);
    // bins are [t, t + bin_s): the bin under τ may hold alerts at or after τ. Say so unless the prediction at this
    // exact τ shows none were ignored.
    const b = binAt(st.activity, st.tau);
    const none = st.pred?.tau === st.tau && st.pred.ignoredFuture === 0;
    replace(st.el.binNote, b?.mixed && !none ? "the bin at τ may hold alerts after τ: they are not used" : "");
    st.el.legend.textContent = [st.activity && `${binLabel(st.activity.bin_s)} bins`, st.ref && !st.ref.ok && st.ref.note].filter(Boolean).join(" · ");
  }

  function setTau(t, commit) {
    st.tau = clampTau(t, st.range);
    st.strip.setTau(st.tau);
    tauText();
    if (commit) submit(false);
  }

  // ---------- activity (bin size from the plot width; a lowered server cap answers with min_bin_s) ----------
  async function activity(minBinS = 0) {
    const d = st.view.data;
    if (!d.alerts) { st.activity = { t0: null, n_bins: 0, bins: [], bin_s: 60 }; return redraw(); }
    const binS = pickBinS(d.t_first, d.t_last, st.el.stripEl.clientWidth, { minBinS });
    const seq = st.actSeq = (st.actSeq ?? 0) + 1;     // bumped even when no request goes out: answers for older widths lose
    if (st.activity?.bin_s === binS) return;
    const r = await api.getActivity(sid, binS);
    if (!st.alive || seq !== st.actSeq) return;
    if (r.ok) { st.activity = r.data; return redraw(); }
    if (r.code === "invalid_request" && r.details?.min_bin_s && !minBinS) return activity(r.details.min_bin_s);
    if (r.status === 410 || r.code === "session_not_found") return gone(r);
    replace(st.el.legend, `Activity unavailable: ${describe(r).title} (${r.code})`);
  }

  // ---------- single predictions: debounced, one in flight, stale answers dropped ----------
  function submit(immediately) {
    st.queue.submit(st.tau, immediately);
    clearTimeout(st.waitTimer);
    st.waitTimer = later(() => { if (st.queue.inflight) st.el.status.textContent = st.timeline?.running
      ? "A timeline is running: this prediction waits for the server's worker" : "Waiting for the server's worker"; },
      (immediately ? 0 : PREDICT_DEBOUNCE_MS) + WORKER_WAIT_NOTE_MS);
  }

  function delivered(r) {
    if (!st.alive) return;
    st.el.status.textContent = "";
    if (r.status === 410 || r.code === "session_not_found") return gone(r);
    if (r.ok) { st.pred = predictionView(r.data); st.predErr = null; }
    else { st.predErr = r; }
    renderPrediction();
    redraw();
  }

  // D-R6: a new answer replaces both panels; focus inside them (a tip, Retry) moves to the replacement, else Predict
  function renderPrediction() { keepFocus([st.el.predPanel, st.el.evPanel, st.el.err], drawPrediction, st.el.predict); }

  function drawPrediction() {
    const vm = st.pred, el = st.el;
    if (vm) {
      el.finding.textContent = vm.finding;
      el.pre.textContent = vm.precondition ?? "";
    }
    // D-R5 (§17): a prediction error sits under the τ readout; the panels keep the last prediction (its heading names
    // its own τ) or say there is none, never an endless skeleton
    replace(el.err, st.predErr && h("div", { class: "frame-inline" }, errorFrame(st.predErr, { retry: { label: "Retry", run: () => submit(true) } })));
    if (!vm) {
      const none = st.predErr ? () => h("p", { class: "muted", text: NO_PREDICTION }) : null;
      replace(el.predPanel, h("h2", { text: "Prediction at τ" }), none?.() ?? [h("div", { class: "skeleton", "aria-hidden": "true", style: "height:34px;width:40%;margin-top:16px" }),
        h("div", { class: "skeleton", "aria-hidden": "true", style: "height:160px;margin-top:16px" })], el.status);
      replace(el.evPanel, h("h2", { text: "Evidence and warnings" }), none?.() ?? h("div", { class: "skeleton", "aria-hidden": "true", style: "height:220px;margin-top:16px" }));
      return;
    }
    const empty = vm.abstained ? NO_EVIDENCE : null;
    replace(el.predPanel,
      h("header", {}, h("h2", { text: `Prediction at ${vm.tauText}` }), vm.inSample && h("span", { class: "pill warn", text: "In-sample model" })),
      el.status,
      h("div", { class: "figures" },
        h("div", {}, h("div", { class: "kpi-label", text: "Next action" }), h("div", { class: "kpi-value next-action", text: vm.nextAction ?? "No prediction" })),
        h("div", {}, h("div", { class: "kpi-label", text: "Next stage" }), h("div", { class: "next-stage", text: vm.nextStage ?? MISSING }))),
      vm.abstained && h("p", { class: "muted", text: NO_EVIDENCE }),
      voteShares(vm, empty),
      reliability(vm.reliability, empty),
      vm.consistency && h("p", { class: "muted small consistency", text: vm.consistency }));
    replace(el.evPanel, h("h2", { text: "Evidence and warnings" }), evidence(vm));
  }

  // ---------- timelines ----------
  async function runTimeline() {
    const ck = st.useCheckpoints && st.ref?.ok;
    const taus = ck ? [...new Set(st.ref.data.checkpoints.map((c) => c.tau))].sort((a, b) => a - b) : tauGrid(st.view.data);
    st.timeline = { running: true, taus, polls: 0, started: Date.now() };
    const had = document.activeElement === st.el.run;    // a disabled button drops focus: hand it to Stop waiting (D-R6)
    st.el.run.disabled = true;
    st.progress = { done: 0, total: taus.length };
    status(`Timeline: ${int(taus.length)} cut times${ck ? " (reference checkpoints, cut times only)" : ""}…`, stopButton());
    if (had) st.el.tl.querySelector('[data-key="stop"]')?.focus();
    redraw();
    const r = await api.startTimeline(sid, taus);
    if (!st.alive || st.timeline?.taus !== taus) return;
    if (!r.ok) return timelineFailed(r);
    st.timeline.jid = r.data.job_id;
    poll();
  }

  async function poll() {
    const tl = st.timeline;
    if (!tl?.running || !st.alive) return;
    if (document.hidden) { later(poll, JOB_POLL_MS); return; }
    tl.polls += 1;
    if (tl.polls % JOB_KEEPALIVE_EVERY === 0) api.getSession(sid);       // GET /jobs does not refresh the session
    const r = await api.getJob(tl.jid);
    if (st.timeline !== tl || !tl.running) return;
    if (!r.ok) return timelineFailed(r);
    const j = r.data;
    st.progress = j.progress;
    if (j.state === "done") {
      st.runs = stageRuns(tl.taus, j.result.predictions);
      st.progress = null; tl.running = false; st.el.run.disabled = false;
      status(`Timeline done: ${int(tl.taus.length)} cut times, ${utc(tl.taus[0])} to ${utc(tl.taus.at(-1))}.`);
      return redraw();
    }
    if (j.state === "failed" || j.state === "cancelled") return timelineFailed({ ...j.error, requestId: null, jobError: true });
    status(`Timeline: ${int(j.progress?.done)} / ${int(j.progress?.total)} cut times`, stopButton());
    redraw();
    later(poll, Date.now() - tl.started > 30_000 ? JOB_POLL_SLOW_MS : JOB_POLL_MS);
  }

  function timelineFailed(err) {
    const tl = st.timeline;
    if (tl) tl.running = false;
    st.progress = null; st.el.run.disabled = false;
    if (err.status === 410 && err.code !== "job_expired") return gone(err);
    const i = err.details?.index ?? err.index;
    const where = Number.isInteger(i) && tl ? ` Cut time #${i + 1} (${utc(tl.taus[i])}) was rejected.` : "";
    const retry = err.code === "job_expired" ? "Run again" : (err.retryable || describe(err).action === "retry") ? "Retry" : null;
    status(h("span", { role: "alert" }, `${describe(err).title}: ${err.message ?? ""}${where} `, h("span", { class: "mono xs", text: err.code })),
      retry && h("button", { class: "btn small", type: "button", text: retry, dataset: { key: "tl-retry" }, on: { click: runTimeline } }));
    redraw();
  }

  function stopButton() {
    return h("button", { class: "btn small ghost", type: "button", text: "Stop waiting", dataset: { key: "stop" }, on: { click: () => {
      st.timeline.running = false; st.progress = null; st.el.run.disabled = false;
      status("Stopped waiting. The server finishes the job anyway (there is no cancel endpoint); deleting the session is the only server-side cancel.");
      redraw();
    } } });
  }

  // D-R6: polls replace the status line every second; focus on Stop waiting stays on its replacement. When the focused
  // control goes, focus moves to Run timeline, or to Stop waiting while Run timeline is disabled (a timeline just started)
  function status(...nodes) { keepFocus([st.el.tl], () => replace(st.el.tl, nodes), st.el.run.disabled ? "stop" : st.el.run); }

  // ---------- reference overlay: requested only once the server is ready; drawn only in its own lane ----------
  async function overlay() {
    if (!st.ready || st.ref?.ok || st.refLoading || !ctx.status?.ready) return;
    st.refLoading = true;
    st.ref = await loadReference(st.view.recipe.scenario);
    st.refLoading = false;
    if (!st.alive) return;
    if (st.ref.ok && st.ref.data.checkpoints?.length) {
      const box = h("input", { type: "checkbox", class: "switch", on: { change: (e) => { st.useCheckpoints = e.target.checked; } } });
      replace(st.el.ckpt, box, ` Run the timeline at the ${st.ref.data.checkpoints.length} reference checkpoints (cut times only; reference data is never a model input)`);
      st.el.ckpt.hidden = false;
    }
    redraw();
  }
}

// #/replay without a session: choose a ready one
async function picker(root, st) {
  replace(root, h("div", { class: "title-row" }, h("div", {}, h("h1", { text: "Replay" }),
    h("p", { class: "sub", text: "Choose a ready session to replay, or start one in Sessions." }))));
  const r = await api.listSessions();
  if (!st.alive) return;
  const ready = r.ok ? r.data.sessions.filter((s) => s.state === "ready") : [];
  root.append(h("div", { class: "panel flush" }, !r.ok ? errorFrame(r, { retry: { label: "Retry", run: () => picker(root, st) } })
    : ready.length ? h("table", { class: "stack" }, h("thead", {}, h("tr", {}, h("th", { text: "Scenario" }), h("th", { text: "Model" }),
        h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Action" })))),
        h("tbody", {}, ready.map((s) => h("tr", {}, h("td", { class: "lead", "data-label": "Scenario", text: s.recipe.scenario }),
          h("td", { "data-label": "Model", text: modelLabel(s.model) }),
          h("td", { class: "n" }, h("a", { class: "btn small", href: `#/replay/${s.session_id}`, text: "Open replay" }))))))
    : h("p", { class: "frame-error muted" }, "No ready session. ", h("a", { href: "#/sessions", text: "Start one in Sessions" }), ".")));
}
