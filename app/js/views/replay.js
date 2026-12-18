// Replay screen (design §8, §11, §12, §15–§17): "At this cut time, what does the model expect the attacker to do
// next, and how far can I trust it?" Prediction data flows api -> model/prediction -> panel; reference data flows
// reference.js -> the Attack Track's ground-truth lane only. The two never meet. Phase 9: the Attack Track (components/
// track.js) replaces the strip; the view tells the background (signals.js) where τ is and when a prediction arrived.
import * as api from "../api.js";
import { JOB_KEEPALIVE_EVERY, JOB_POLL_MS, JOB_POLL_SLOW_MS, SESSION_POLL_MS, WORKER_WAIT_NOTE_MS, now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { evidence } from "../components/evidence.js";
import { declareBox } from "../components/declare.js";
import { icon } from "../components/icons.js";
import { selectMenu } from "../components/menu.js";
import { reliability } from "../components/reliability-card.js";
import { errorFrame } from "../components/state.js";
import { track as makeTrack } from "../components/track.js";
import { tip } from "../components/tip.js";
import { voteShares } from "../components/voteshares.js";
import { SOURCE_NAME, binAt, binLabel, lanes, pickBinS } from "../model/activity.js";
import { describe } from "../model/errors.js";
import { MISSING, int, shortHash, utc } from "../model/format.js";
import { dur, predictionView, resultState, voteShare } from "../model/prediction.js";
import { latestOnly } from "../model/queue.js";
import { ACTIVE, modelLabel, reloadBody, sessionRow } from "../model/sessions.js";
import { clampTau, stageRuns, tauGrid, tauRange } from "../model/timeline.js";
import { rememberPrediction } from "../lastprediction.js";
import * as signals from "../signals.js";
import { loadReference } from "../reference.js";
import { loadRecipes, rememberRecipe } from "../store.js";

const NO_EVIDENCE = "No prediction: no usable alerts before τ (no_evidence)";
const NO_PREDICTION = "No prediction at this τ";

export function mount(root, ctx, sid) {
  const st = { alive: true, timers: new Set() };
  const later = (fn, ms) => { const t = setTimeout(() => { st.timers.delete(t); if (st.alive) fn(); }, ms); st.timers.add(t); return t; };
  const unmount = () => { st.alive = false; st.timers.forEach(clearTimeout); st.ro?.disconnect(); st.queue?.cancel(); };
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

    // Phase 5.3 (D-R5), S5: loading and not-ready keep the ready screen's frame (header, timeline, both panels), §17.
  // No title: grey bars at the title's size. panelText: null keeps the static skeletons.
  function frame(title, sub, stripBody, panelText) {
    const body = (skel) => panelText ? h("p", { class: "muted", text: panelText }) : skel;
    const bar = (wd, ht, mt = 0) => h("div", { class: "skeleton", "aria-hidden": "true", style: `height:${ht}px;width:${wd};max-width:100%${mt ? `;margin-top:${mt}px` : ""}` });
    replace(root,
      h("section", { class: "panel inv", "aria-label": "Investigation" },
        h("div", { class: "inv-top" }, h("div", { style: title ? null : "width:100%" },
          h("p", { class: "eyebrow", text: "Attack replay" }),
          title ? h("h1", { class: "scenario", text: title }) : [h("h1", { class: "visually-hidden", text: "Replay" }), bar("220px", 30, 2)],
          sub ? h("p", { class: "sub", text: sub }) : bar("380px", 14, 8),
          !title && h("p", { class: "visually-hidden", role: "status", text: "Loading session" })))),
      h("section", { class: "panel tl-panel", "aria-label": "Attack Track" },
        h("div", { class: "chart-head" }, h("h2", { text: "Attack Track" })), stripBody),
      h("div", { class: "grid replay-grid" },
        h("div", { class: "panel span-8 pred" }, h("h2", { text: "Prediction at τ" }), body([bar("40%", 34, 16), bar("100%", 160, 16)])),
        h("div", { class: "panel span-4 evp" }, h("h2", { text: "Evidence and warnings" }), body(bar("100%", 220, 16)))));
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
      sessions: { label: "Go to Sessions", run: () => { location.hash = "#/investigations"; } },
      retry: { label: "Retry", run: load },
      reload: recipe
        ? { label: recipe.expect ? "Reload" : "Reload (unverified)", run: () => reload(recipe) }
        : { label: "Start again from Sessions", run: () => { location.hash = "#/investigations"; } },
    };
    st.ready = false;                                       // an ended session stops asking for the overlay
    shell(scenario ?? recipe?.scenario ?? st.view?.recipe.scenario ?? "Replay", null, h("div", { class: "panel flush" }, errorFrame(err, actions)),
      h("p", { class: "small", style: "margin-top:12px" }, h("a", { href: "#/investigations", text: "All sessions" })));
  }

  async function reload(recipe) {
    const r = await api.createSession(reloadBody(recipe));
    if (!st.alive) return;
    if (r.ok) { rememberRecipe(r.data); location.hash = `#/replay/${r.data.session_id}`; }
    else gone(r);
  }

  // ---------- the ready screen ----------
  function build() {
    const v = st.view, d = v.data, row = sessionRow(v, now());
    st.range = tauRange(d);
    st.tau = st.range.max;                                   // just after the last alert: the whole session
    st.runs = []; st.progress = null; st.activity = null; st.pred = null; st.predErr = null; st.busy = false;
    const el = {
      announce: h("p", { class: "visually-hidden", "aria-live": "polite" }),
      tau: h("span", { class: "mono tau-v" }), binNote: h("span", { class: "bin-note" }),
      predict: h("button", { class: "btn primary predict", type: "button", dataset: { key: "predict" }, on: { click: predictNow } }, "Predict at τ"),
      run: h("button", { class: "btn", type: "button", text: "Run timeline", dataset: { key: "run" }, on: { click: runTimeline } }),
      err: h("div", { class: "tau-err" }),
      ckpt: h("label", { class: "ckpt", hidden: true }),
      tl: h("div", { class: "tl-status", "aria-live": "polite" }),
      legend: h("span", { class: "muted small tl-legend" }), stripEl: h("div", { class: "strip" }),
      pre: h("p", { class: "precondition" }), predPanel: h("section", { class: "panel span-8 pred", "aria-labelledby": "h-pred" }),
      evPanel: h("section", { class: "panel span-4 evp", "aria-labelledby": "h-ev" }),
      status: h("p", { class: "muted small wait", "aria-live": "polite" }),
      overlay: h("dd", { text: "Checking…" }), switcher: h("div", { class: "inv-switch" }),
    };
    st.el = el;
    st.decl = declareBox();                                  // R-1: Predict at τ and Run timeline send nothing without it
    const step = (dir, label) => h("button", { type: "button", class: `btn ghost icon tau-step ${dir < 0 ? "back" : "fwd"}`, "aria-label": label,
      dataset: { key: dir < 0 ? "tau-back" : "tau-fwd" }, on: { click: () => setTau(st.tau + dir * (st.activity?.bin_s ?? 60), true) } }, icon("chevron-down"));
    el.tauBox = h("div", { class: "tau-box", id: "tau-box" }, h("span", { class: "tau-k", text: "Cut time τ" }), el.tau, el.binNote);
    const src = row.bySource ?? {};
    const span = (d.t_last ?? 0) - (d.t_first ?? 0);
    replace(root,
      // ---- investigation header: what is being investigated, with which model, on which verified data ----
      h("section", { class: "panel inv", "aria-label": "Investigation" },
        h("div", { class: "inv-top" },
          h("div", { class: "inv-id" },
            h("p", { class: "eyebrow", text: "Attack replay" }),
            h("div", { class: "inv-title" }, h("h1", { class: "scenario", text: v.recipe.scenario }),
              h("span", { class: `pill ${row.pill}`, text: v.state }),
              row.inSample ? h("span", { class: "pill warn", text: "In-sample model" }) : null),
            h("p", { class: "sub" }, h("span", { class: "nw", text: modelLabel(v.model) }), " · ", h("span", { class: "mono nw", title: v.session_id, text: shortHash(v.session_id, 14) }))),
          el.switcher),
        h("dl", { class: "inv-facts" },
          fact("Telemetry", [h("span", { class: "num strong", text: int(d.alerts) }), " alerts after de-duplication"],
            h("span", { class: "inv-src" }, ["suricata", "wazuh", "aminer"].map((k) => h("span", { class: "nw" }, h("span", { class: `dot s-${k}` }), `${int(src[k])} ${SOURCE_NAME[k]}`)))),
          fact("Span", [h("span", { class: "mono", text: utc(d.t_first) })], h("span", {}, "to ", h("span", { class: "mono", text: utc(d.t_last) }), ` · ${dur(span)}`)),
          fact("Integrity", [h("span", { class: "ss-ok" }, icon("check"), `${row.verifiedFiles} of ${row.files.length} files verified`)],
            h("span", {}, "manifest ", h("span", { class: "mono", title: row.manifestSha ?? "", text: row.manifest }))),
          h("div", { class: "fact" }, h("dt", { text: "Ground truth" }), el.overlay))),
      // ---- the timeline: the centrepiece ----
      h("section", { class: "panel tl-panel", "aria-labelledby": "h-tl" },
        h("div", { class: "chart-head" }, h("div", {}, h("h2", { id: "h-tl", text: "Attack Track" }),
          h("p", { class: "muted small", text: "Observed alerts per detector before τ, hidden after τ; the model's output; reference-only ground truth. One UTC axis" })), el.legend),
        h("div", { class: "tau-bar" },
          h("div", { class: "tau-ctl" }, step(-1, "Move τ back one bin"), el.tauBox, step(1, "Move τ forward one bin")),
          h("div", { class: "actions" }, el.predict, el.run)),
        st.decl.el,
        el.err,
        el.stripEl,
        h("p", { class: "muted xs tl-keys", id: "tl-keys" },
          h("span", { class: "k-fine", text: "Drag τ or click the track; ← → move one bin, Shift ten, Home / End the ends; Enter predicts at τ. " }),
          h("span", { class: "k-coarse", text: "Drag τ or tap the timeline; ‹ › move one bin. " }), "Moving τ never sends a request."),
        el.tl, el.ckpt, el.pre),
      h("div", { class: "grid replay-grid" }, el.predPanel, el.evPanel),
      el.announce);
    st.strip = makeTrack(el.stripEl, {
      onTau: (t) => setTau(t, false), onCommit: (t) => setTau(t, true), onEnter: predictNow,
      onStep: (k) => setTau(k === "home" ? st.range.min : k === "end" ? st.range.max : st.tau + k * (st.activity?.bin_s ?? 60), true),
    });
    st.queue = latestOnly((tau) => api.predict(sid, tau), delivered, { delay: 0 });
    renderPrediction();
    redraw();
    el.stripEl.querySelector(".handle")?.setAttribute("aria-describedby", "tau-box tl-keys");
    activity();
    overlay();
    switcher();
    st.ro = new ResizeObserver(() => { if (Math.abs(el.stripEl.clientWidth - (st.lastW ?? 0)) > 4) { redraw(); activity(); } });
    st.ro.observe(el.stripEl);
    signals.observed(signals.observedShare(st.tau, d.t_first, d.t_last));
  }

  function fact(label, value, sub) {
    return h("div", { class: "fact" }, h("dt", { text: label }), h("dd", {}, h("span", { class: "fact-v" }, value), sub && h("span", { class: "fact-s" }, sub)));
  }

  // other ready sessions (GET /sessions: a list read, which does not restart any idle timer). The model is fixed per
  // session, so changing the model means opening the session started with the other model.
  async function switcher() {
    const r = await api.listSessions();
    if (!st.alive || !r.ok) return;
    const ready = r.data.sessions.filter((x) => x.state === "ready");
    if (!ready.some((x) => x.session_id === sid)) ready.unshift(st.view);
    const menu = selectMenu({ label: "Ready sessions", value: sid,
      options: ready.map((x) => ({ value: x.session_id, label: `${x.recipe.scenario} · ${modelLabel(x.model)}` })),
      onChange: (to) => { if (to !== sid) location.hash = `#/replay/${to}`; } });
    replace(st.el.switcher, h("span", { class: "sd-label", text: "Session and model" }), menu.el,
      h("a", { class: "small", href: "#/investigations", text: ready.length > 1 ? "All sessions" : "Start another in Sessions" }));
  }

  function redraw() {
    st.lastW = st.el.stripEl.clientWidth;
    st.strip.draw({ range: st.range, activity: st.activity, lanes: lanes(st.activity), runs: st.runs, progress: st.progress,
                    ref: st.ref?.ok ? st.ref.data : null, tau: st.tau, notObserved: st.pred?.notObserved ?? [], resultTau: st.pred?.tau ?? null,
                    activityError: st.actErr ?? null,
                    projection: st.pred?.ok ? { tau: st.pred.tau, label: `next: ${st.pred.nextAction}`, stale: st.pred.tau !== st.tau, draw: st.drawOn } : null });
    st.drawOn = false;                                       // the prediction line draws on once, when the answer arrives
    tauText();
  }

  function tauText() {
    replace(st.el.tau, utc(st.tau));
    // bins are [t, t + bin_s): the bin under τ may hold alerts at or after τ. Say so unless the prediction at this
    // exact τ shows none were ignored.
    const b = binAt(st.activity, st.tau);
    const none = st.pred?.tau === st.tau && st.pred.ignoredFuture === 0;
    replace(st.el.binNote, !st.activity ? "" : b?.mixed && !none ? "the bin at τ may hold alerts after τ: they are not used"
      : `${binLabel(st.activity.bin_s)} bins · only alerts before τ are used`);
    st.el.legend.textContent = [st.activity && `${binLabel(st.activity.bin_s)} bins`, st.ref && !st.ref.ok && st.ref.note].filter(Boolean).join(" · ");
    predictState();
  }

  function setTau(t, commit) {
    st.tau = clampTau(t, st.range);
    st.strip.setTau(st.tau);
    signals.observed(signals.observedShare(st.tau, st.view.data.t_first, st.view.data.t_last));
    tauText();
    if (commit) { renderPrediction(); if (st.pred?.ok) redraw(); }   // the received prediction's line turns stale or fresh                          // S5: no request; a result for another τ is marked out of date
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
    if (r.ok) { st.activity = r.data; st.actErr = null; return redraw(); }
    if (r.code === "invalid_request" && r.details?.min_bin_s && !minBinS) return activity(r.details.min_bin_s);
    if (r.status === 410 || r.code === "session_not_found") return gone(r);
    st.actErr = `${describe(r).title} (${r.code})`;
    redraw();
    replace(st.el.legend, `Activity unavailable: ${st.actErr} · `, h("button", { type: "button", class: "btn ghost", dataset: { key: "act-retry" }, on: { click: () => { st.actErr = null; redraw(); activity(minBinS); } } }, "Retry"));
  }

  // ---------- single predictions (S5): only on request, one in flight, never for a τ that already has a fresh result ----------
  function predictState() {
    const state = resultState({ pred: st.pred, err: st.predErr, busy: st.busy, tau: st.tau });
    const p = st.el.predict;
    const blocked = state === "loading" || state === "fresh";
    p.setAttribute("aria-disabled", String(blocked));        // aria-disabled, not disabled: keyboard focus stays on it
    p.setAttribute("aria-busy", String(state === "loading"));
    p.title = state === "fresh" ? "The result below is for this τ" : state === "loading" ? "A prediction is in progress" : "";
    replace(p, state === "loading" ? "Predicting…" : "Predict at τ");
    return state;
  }

  function predictNow() {
    const state = resultState({ pred: st.pred, err: st.predErr, busy: st.busy, tau: st.tau });
    if (state === "loading" || state === "fresh") return;    // no accidental duplicates
    if (!st.decl.ok()) return;
    st.busy = true; st.asked = st.tau;
    st.queue.submit(st.tau, true);
    renderPrediction();
    clearTimeout(st.waitTimer);
    st.waitTimer = later(() => { if (st.queue.inflight) st.el.status.textContent = st.timeline?.running
      ? "A timeline is running: this prediction waits for the server's worker" : "Waiting for the server's worker"; }, WORKER_WAIT_NOTE_MS);
  }

  function delivered(r) {
    if (!st.alive) return;
    st.busy = false;
    st.el.status.textContent = "";
    if (r.status === 410 || r.code === "session_not_found") return gone(r);
    if (r.ok) { st.pred = predictionView(r.data); st.predErr = null; rememberPrediction(r.data, now()); st.fresh = true; st.drawOn = true; if (st.pred.ok) signals.predicted(); }   // for the Overview (S3)
    else { st.predErr = r; }
    st.el.announce.textContent = r.ok ? st.pred.finding : `Prediction at ${utc(st.asked)} failed: ${describe(r).title}`;
    renderPrediction();
    redraw();
  }

  // D-R6: a new answer replaces both panels; focus inside them (a tip, Retry) moves to the replacement, else Predict
  function renderPrediction() { keepFocus([st.el.predPanel, st.el.evPanel, st.el.err], drawPrediction, st.el.predict); }

  function drawPrediction() {
    const vm = st.pred, el = st.el, state = predictState();
    el.pre.textContent = vm?.precondition ?? "";
    // a failed request: the error with Retry under the τ bar; an older result stays, marked as not refreshed
    replace(el.err, st.predErr && h("div", { class: "frame-inline" }, errorFrame(st.predErr, { retry: { label: "Retry", run: () => { st.predErr = null; predictNow(); } } })));
    const shown = vm && state !== "loading" ? vm : null;
    const head = h("header", { class: "pred-head" },
      h("h2", { id: "h-pred", text: shown ? `Prediction at ${vm.tauText}` : "Prediction at τ" }),
      h("span", { class: "pred-chips" },
        shown?.inSample ? h("span", { class: "pill warn", text: "In-sample model" }) : null,
        { empty: h("span", { class: "pill", text: "Not requested" }), loading: h("span", { class: "pill", text: "Predicting…" }),
          stale: h("span", { class: "pill warn", text: "Out of date" }), error: h("span", { class: "pill neg", text: "Request failed" }) }[state] ?? null));
    const ribbon = state === "stale" ? `τ is now ${utc(st.tau)}. This result is for ${vm.tauText}; Predict at τ to update it.`
      : state === "error" && vm ? `The request for ${utc(st.asked)} failed. The result below is the earlier one, for ${vm.tauText}; it was not refreshed.` : null;
    const tile = (key, label, value, share, cls) => h("div", { class: `hero-tile ${key}` },
      h("p", { class: "kpi-label", text: label }),
      value === null ? h("p", { class: "hero-v is-missing", text: state === "loading" ? "" : "Awaiting prediction" })
        : h("p", { class: `hero-v ${cls}`, text: value }),
      state === "loading" ? h("div", { class: "skeleton", "aria-hidden": "true", style: "height:12px;width:55%;margin-top:10px" })
        : share !== undefined && share !== null ? h("p", { class: "hero-s" }, h("span", { class: "muted", text: "vote share " }), h("span", { class: "num strong", text: voteShare(share) }), " ",
            vm?.voteNote ? tip("not a probability", vm.voteNote, { cls: "muted small" }) : null)
        : h("p", { class: "hero-s muted", text: value === null ? (state === "error" ? "No result at this τ" : "Set τ on the timeline, then Predict at τ") : "" }));
    const action = shown ? (shown.ok ? shown.nextAction : shown.refused ? "Refused" : "No prediction") : null;
    const stage = shown ? (shown.ok ? shown.nextStage : MISSING) : null;
    replace(el.predPanel, head, el.status,
      ribbon && h("p", { class: `notice ${state === "error" ? "neg" : "warn"} pred-ribbon`, role: "status", text: ribbon }),
      h("div", { class: `hero${state === "stale" || (state === "error" && vm) ? " is-stale" : ""}${st.fresh ? " is-new" : ""}`, "aria-busy": String(state === "loading") },
        state === "loading" ? [tile("next-a", "Next action", null), tile("next-s", "Next new stage", null)]
          : [tile("next-a", "Next action", action, shown?.actionShare, "next-action"), tile("next-s", "Next new stage", stage, shown?.stageShare, "next-stage")]),
      shown?.abstained && h("p", { class: "muted", text: NO_EVIDENCE }),
      shown?.refused && h("p", { class: "notice warn", dataset: { key: "refused" }, text: shown.refusal }),
      shown ? h("dl", { class: "pred-meta" },
          meta("Model", shown.modelKey, shown.inSample ? "final, in-sample" : "held-out"),
          meta("τ (cut time)", shown.tauText),
          meta("Alerts before τ", int(shown.alertsBefore), "used as input"),
          meta("At or after τ", int(shown.ignoredFuture), "ignored"),
          meta("Request id", shown.requestId ?? MISSING))
        : state === "empty" ? h("ol", { class: "pred-steps" },
            h("li", {}, h("strong", { text: "Choose τ. " }), "Drag the handle, click the timeline, or use the arrow keys. The shaded part after τ is not sent to the model."),
            h("li", {}, h("strong", { text: "Predict at τ. " }), "The server reads only alerts before τ and returns the next action and the next new stage, each with its vote share."),
            h("li", {}, h("strong", { text: "Compare separately. " }), "Ground truth, when the server allows it, stays in its own timeline lane and never enters the model's input."))
        : null,
      shown?.ok && h("p", { class: "muted small vote-def", text: "Vote share is how much of the 500 trees' weight went to an answer: agreement among the trees, not a calibrated probability and not certainty." }),
      shown && voteShares(shown, shown.abstained ? NO_EVIDENCE : shown.refusal),
      shown && reliability(shown.reliability, shown.abstained ? NO_EVIDENCE : shown.refusal),
      shown?.consistency && h("p", { class: "muted small consistency", text: shown.consistency }));
    st.fresh = false;
    replace(el.evPanel, h("h2", { id: "h-ev", text: "Evidence and warnings" }),
      shown && h("p", { class: `ev-for${state === "fresh" ? "" : " warn-ink"}`, text: state === "fresh" ? `For τ ${shown.tauText}` : `For the earlier τ ${shown.tauText}, not the τ now selected` }),
      shown ? evidence(shown)
        : state === "loading" ? h("div", { class: "skeleton", "aria-hidden": "true", style: "height:220px;margin-top:8px" })
        : h("p", { class: "muted small", text: "Returned with each prediction: the alerts before τ, recent activity, history length, unknown types, warnings, and the exact inputs (model, commit, manifest, request id)." }));
  }

  function meta(label, value, sub) {
    return h("div", {}, h("dt", { text: label }), h("dd", {}, h("span", { class: "num", text: value }), sub && h("span", { class: "muted", text: ` ${sub}` })));
  }

  // ---------- timelines ----------
  async function runTimeline() {
    if (!st.decl.ok()) return;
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
    replace(st.el.overlay, st.ref.ok ? [h("span", { class: "fact-v", text: `Overlay on · ${int(st.ref.data.steps?.length)} steps` }), h("span", { class: "fact-s", text: "reference only, never a model input" })]
      : [h("span", { class: "fact-v", text: st.ref.note }), h("span", { class: "fact-s", text: "predictions do not depend on it" })]);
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
    : h("p", { class: "frame-error muted" }, "No ready session. ", h("a", { href: "#/investigations", text: "Start one in Sessions" }), ".")));
}
