// Phase 9 prototype shell: rail, router, Command Center chapters, Attack Replay, Attack Simulation.
// Classic script (works from file://). No network: every number comes from data/*.js. DOM is built with h(), never innerHTML.
(function () {
  const R = window.RESEARCH, D = R.illustrative, SIM = window.SIM, G = window.Globe;
  const NS = "http://www.w3.org/2000/svg";
  const qs = new URLSearchParams(location.search);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- tiny DOM helpers ----------
  function h(sel, attrs, ...kids) {
    const [tag, ...cls] = sel.split("."); const n = document.createElement(tag || "div");
    if (cls.length) n.className = cls.join(" ");
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "text") n.textContent = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : String(k));
    return n;
  }
  const clean = (kids) => kids.flat(2).filter((k) => k != null && k !== false);
  const put = (el, ...kids) => el.replaceChildren(...clean(kids));
  const add = (el, ...kids) => el.append(...clean(kids));
  const s = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
  const hms = (t) => new Date(t * 1000).toISOString().slice(11, 19);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const f3 = (x) => x.toFixed(3);

  const ICONS = {
    mark: ["M2.5 15.5h4l2.5-6 4 9 3-6h5.5", "M9 4.5v15"],
    command: ["M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4", "M17 12a5 5 0 1 1-10 0a5 5 0 1 1 10 0", "M13 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0"],
    workspace: ["M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
    overview: ["M3 12h4l3-7 4 14 3-7h4"],
    sessions: ["M9 6h11M9 12h11M9 18h11", "M4.5 6h.01M4.5 12h.01M4.5 18h.01"],
    replay: ["M4 12a8 8 0 1 0 2.4-5.7L4 8.5", "M4 4v4.5h4.5", "M12 8v4l2.5 2"],
    simulation: ["M12 3.5l8 4-8 4-8-4z", "M4 12l8 4 8-4", "M4 16.5l8 4 8-4"],
    model: ["M12 3l8 4.5v9L12 21l-8-4.5v-9z", "M4 7.5l8 4.5 8-4.5M12 12v9"],
    evaluation: ["M5 20v-8M12 20V5M19 20v-5", "M3 20h18"],
    integrity: ["M12 3l7 3v6c0 4.5-3 7.5-7 9c-4-1.5-7-4.5-7-9V6z", "M9 12l2 2 4-4"],
    settings: ["M4 7h9M17 7h3M4 17h3M11 17h9", "M17 7a2 2 0 1 1-4 0a2 2 0 1 1 4 0", "M11 17a2 2 0 1 1-4 0a2 2 0 1 1 4 0"],
    sun: ["M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0", "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"],
    moon: ["M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"],
    play: ["M7.5 5.5l11 6.5-11 6.5z"], pause: ["M8.5 5.5v13M15.5 5.5v13"], reset: ["M4 12a8 8 0 1 0 2.4-5.7L4 8.5", "M4 4v4.5h4.5"],
    back: ["M15 6l-6 6 6 6"], fwd: ["M9 6l6 6-6 6"], more: ["M5.5 12h.01M12 12h.01M18.5 12h.01"],
  };
  const icon = (name) => { const v = s("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": name === "more" ? 3 : 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
    for (const d of ICONS[name]) s("path", { d }, v); return v; };

  // ---------- state ----------
  const minParam = (k) => (qs.has(k) ? D.T0 + Number(qs.get(k)) * 60 : null);
  const st = {
    route: null, chapter: "prediction",
    tau: minParam("tau") ?? D.defaultTau,
    pred: D.predictionAt(minParam("pred") ?? minParam("tau") ?? D.defaultTau),  // the last prediction received
    fresh: false, showRef: qs.get("ref") !== "off", playing: null,
    sim: { t: Number(qs.get("t") || 0), running: false, speed: 60, last: 0, raf: 0 },
  };
  const WS = [  // every Investigation Workspace destination of the current app; two are redesigned here
    ["overview", "Operational Overview"], ["sessions", "Session Management"], ["replay", "Attack Replay", true], ["simulation", "Attack Simulation", true],
    ["model", "Model Intelligence"], ["evaluation", "Evaluation and Validation"], ["integrity", "Data Integrity"]];
  const CHAPTERS = [["prediction", "Prediction"], ["scenarios", "Scenarios"], ["explain", "Explain"], ["results", "Results"]];

  // ---------- toast ----------
  const toastEl = document.getElementById("toast"); let toastT = 0;
  const toast = (msg) => { toastEl.textContent = msg; toastEl.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove("on"), 2800); };
  const notHere = (title) => toast(`${title} exists in the current app; this prototype redesigns Command Center, Replay and Simulation only.`);

  // ---------- theme ----------
  function setTheme(t) { document.documentElement.dataset.theme = document.body.dataset.theme = t; try { localStorage.setItem("p9-theme", t); } catch {} G.theme(); paintRail(); }

  // ---------- the rail ----------
  const rail = document.getElementById("rail"), sheet = document.getElementById("sheet");
  function rbtn(name, label, sub, onclick, extra = {}) {
    return h("button.rbtn", { type: "button", "aria-label": label, onclick, ...extra }, icon(name), h("span.fly.glass", {}, label, sub ? h("small", { text: sub }) : null));
  }
  function buildRail() {
    const modes = h("div.modes", { role: "group", "aria-label": "Experience" }, h("span.slider", { "aria-hidden": "true" }),
      rbtn("command", "Command Center", "The guided prediction story", () => go("#/command/" + st.chapter), { "data-mode": "command" }),
      rbtn("workspace", "Investigation Workspace", "Every operational screen", () => go("#/replay"), { "data-mode": "workspace" }));
    const nav = h("div.rail-nav", { role: "group", "aria-label": "Investigation Workspace" },
      WS.map(([k, label, built]) => rbtn(k, label, built ? null : "In the current app", () => (built ? go("#/" + k) : notHere(label)), { "data-route": k })));
    const mnav = h("div.mnav", { role: "group", "aria-label": "Workspace shortcuts" },
      rbtn("replay", "Attack Replay", null, () => go("#/replay"), { "data-route": "replay" }),
      rbtn("simulation", "Attack Simulation", null, () => go("#/simulation"), { "data-route": "simulation" }),
      rbtn("more", "All destinations", null, () => toggleSheet(), { "aria-expanded": "false", "aria-controls": "sheet", id: "morebtn" }));
    const status = h("div.status", { tabindex: "0", "aria-label": "Prototype status: no backend; data illustrative and simulated" },
      h("i.s-api"), h("i.s-data"), h("span.fly.glass", {}, "Prototype · no backend", h("small", { text: "Research views: illustrative data. Simulation: simulated data." })));
    const theme = h("button.rbtn.theme", { type: "button", id: "themebtn", onclick: () => setTheme(document.body.dataset.theme === "dark" ? "light" : "dark") });
    const set = rbtn("settings", "Settings", "In the current app", () => notHere("Settings"), { class: "rbtn set" });
    put(rail, h("div.mark", { title: "CyberStage" }, icon("mark")), modes, nav, mnav, h("div.rail-foot", {}, status, theme, set));
    put(sheet, 
      h("button", { type: "button", onclick: () => { toggleSheet(false); go("#/command/" + st.chapter); }, "data-route": "command" }, icon("command"), "Command Center"),
      WS.map(([k, label, built]) => h("button", { type: "button", "data-route": k, onclick: () => { toggleSheet(false); built ? go("#/" + k) : notHere(label); } },
        icon(k), label, built ? null : h("small", { text: "current app" }))),
      h("button", { type: "button", onclick: () => { toggleSheet(false); notHere("Settings"); } }, icon("settings"), "Settings", h("small", { text: "current app" })));
  }
  function toggleSheet(on) { const v = on ?? !sheet.classList.contains("on"); sheet.classList.toggle("on", v); document.getElementById("morebtn")?.setAttribute("aria-expanded", String(v)); }
  function paintRail() {
    const r = st.route, dark = document.body.dataset.theme === "dark";
    for (const b of document.querySelectorAll("button[data-route]")) b.toggleAttribute("aria-current", b.dataset.route === r);
    for (const b of rail.querySelectorAll(".modes .rbtn")) b.setAttribute("aria-pressed", String(b.dataset.mode === document.body.dataset.mode));
    const tb = document.getElementById("themebtn"); if (!tb) return;
    const label = dark ? "Switch to light theme" : "Switch to dark theme";
    tb.setAttribute("aria-label", label); put(tb, icon(dark ? "sun" : "moon"), h("span.fly.glass", { text: label }));
  }

  // ---------- router ----------
  function parse() {
    const [, name = "command", arg] = (location.hash || "#/command/prediction").split("/");
    if (name === "command") return { name, arg: CHAPTERS.some(([k]) => k === arg) ? arg : "prediction" };
    if (name === "replay" || name === "simulation") return { name };
    return { name: "command", arg: "prediction" };
  }
  const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(); };
  let first = true;
  function render() {
    const r = parse(), stage = document.getElementById("stage");
    const swap = () => {
      stopPlay(); simStop();
      st.route = r.name === "command" ? "command" : r.name; if (r.arg) st.chapter = r.arg;
      document.body.dataset.route = st.route; document.body.dataset.mode = st.route === "command" ? "command" : "workspace";
      G.recede(st.route === "simulation");
      G.setLit(st.route === "simulation" ? 0.5 : (st.tau - D.T0) / D.DUR);
      document.getElementById("simframe").hidden = st.route !== "simulation";
      const view = st.route === "command" ? commandView() : st.route === "replay" ? replayView() : simulationView();
      put(stage, view);
      paintChapters(); paintRail();
      document.title = `${st.route === "command" ? "Command Center" : st.route === "replay" ? "Attack Replay" : "Attack Simulation"} · CyberStage prototype`;
    };
    if (!first && document.startViewTransition && !reduce.matches) document.startViewTransition(swap); else swap();
    first = false;
  }
  addEventListener("hashchange", render);

  // ---------- chapters (contextual progress inside the Command Center) ----------
  const chaptersEl = document.getElementById("chapters");
  function buildChapters() {
    const idx = () => CHAPTERS.findIndex(([k]) => k === st.chapter);
    const step = (d) => { const i = idx() + d; if (i >= 0 && i < CHAPTERS.length) go("#/command/" + CHAPTERS[i][0]); };
    put(chaptersEl, 
      h("button.arrow", { type: "button", "aria-label": "Previous chapter", onclick: () => step(-1) }, icon("back")),
      h("span.sepv", { "aria-hidden": "true" }), h("span.pill", { "aria-hidden": "true" }),
      CHAPTERS.map(([k, t], i) => h("button.ch", { type: "button", "data-ch": k, onclick: () => go("#/command/" + k) }, h("span.n", { text: String(i + 1).padStart(2, "0") }), h("span.t", { text: t }))),
      h("span.sepv", { "aria-hidden": "true" }),
      h("button.arrow", { type: "button", "aria-label": "Next chapter", onclick: () => step(1) }, icon("fwd")));
  }
  function paintChapters() {
    chaptersEl.hidden = st.route !== "command"; if (chaptersEl.hidden) return;
    const i = CHAPTERS.findIndex(([k]) => k === st.chapter);
    chaptersEl.querySelectorAll(".ch").forEach((b, j) => { b.toggleAttribute("aria-current", j === i); if (j === i) b.setAttribute("aria-current", "step"); b.classList.toggle("done", j < i); });
    requestAnimationFrame(() => { const b = chaptersEl.querySelectorAll(".ch")[i], pill = chaptersEl.querySelector(".pill");
      if (b) { pill.style.width = `${b.offsetWidth}px`; pill.style.transform = `translateX(${b.offsetLeft - 6}px)`; pill.style.left = "6px"; } });
  }

  // ---------- shared research pieces ----------
  const alertsBefore = (tau) => D.predictionAt(tau).inputs.reduce((a, b) => a + b.alerts, 0);
  const current = () => st.pred && st.pred.tau === st.tau;
  const scope = (mode, title, right) => h("div.scope", {}, h("span.crumb-mode", { text: mode }), h("span.sep", { text: "/", "aria-hidden": "true" }), h("b", { text: title }), h("div.right", {}, right));
  const illus = () => h("span.tag-illustr", { title: D.label }, "Illustrative data");

  function answerBlock() {
    const p = st.pred, stale = !current();
    const el = h(`div.answer${stale ? ".stale" : ""}${st.fresh ? ".reveal" : ""}`, { "aria-live": "polite" },
      h("div", {}, h("div.k", { text: "Next action" }), h("div.big", { text: R.ACTION_NAME[p.next_action] }), h("div.id", { text: p.next_action }), h("div.plain", { text: R.ACTION_PLAIN[p.next_action] })),
      h("div", {}, h("div.k", { text: "Next new stage" }), h("div.stage-v", { text: R.STAGE_NAME[p.next_stage] }), h("div.id", { text: p.next_stage }),
        h("div.share", {}, h("b", { text: pct(p.votes[0].share) }), "of the forest's votes")));
    return el;
  }
  const staleNote = () => (current() ? null : h("p.stale-note", { text: `This prediction is for τ ${hms(st.pred.tau)}. τ has moved to ${hms(st.tau)}: press Predict to refresh it.` }));
  function votesList(p) {
    return h("div.votes", { role: "list", "aria-label": "Vote share per next action" }, p.votes.map((v, i) =>
      h(`div.vote${i === 0 ? ".top" : ""}`, { role: "listitem" }, h("span.a", { text: v.action }), h("span.v", { text: pct(v.share) }),
        h("span.bar", { "aria-hidden": "true" }, Object.assign(h("i"), { style: `width:${(v.share * 100).toFixed(1)}%` })))));
  }
  function predictButton(onPredict) {
    const none = alertsBefore(st.tau) === 0;
    return h("button.btn.predict", { type: "button", disabled: none, onclick: onPredict, title: none ? "No alerts before τ yet" : "Predict from the alerts before τ (Enter on the τ handle)" },
      h("span.dot", { "aria-hidden": "true" }), "Predict at τ");
  }
  function doPredict(after) {
    st.pred = D.predictionAt(st.tau); st.fresh = true; G.pulse(); after(); st.fresh = false;
  }
  function onTauFactory(after) {
    return (t) => { if (t === st.tau) return; st.tau = t; G.setLit((t - D.T0) / D.DUR); after(); };
  }
  const gapNote = () => (D.predictionAt(st.tau).inStep ? null
    : h("p.warnline", { text: "τ falls between documented steps. The research scores predictions only inside steps (at 25, 50 and 75 %), so this one has no reference answer." }));
  const refSeg = (after) => h("div.seg", { role: "group", "aria-label": "Documented steps overlay" },
    [["On", true], ["Off", false]].map(([l, v]) => h("button", { type: "button", "aria-pressed": String(st.showRef === v), onclick: () => { st.showRef = v; after(); } }, `Reference ${l.toLowerCase()}`)));

  // ---------- A. Command Center ----------
  function commandView() {
    const root = h("section.cc", { "aria-label": "Command Center" });
    const col = h("div.col"), side = h("aside.side.glass", { "aria-label": "Details" });
    add(root, scope("Command Center", CHAPTERS.find(([k]) => k === st.chapter)[1], illus()), col, side);
    ({ prediction: chPrediction, scenarios: chScenarios, explain: chExplain, results: chResults })[st.chapter](col, side);
    return root;
  }
  function chPrediction(col, side) {
    const lede = h("div.lede"), ans = h("div"), trackHost = h("div"), bar = h("div.tau-bar");
    add(col, lede, ans, trackHost, bar);
    let track;
    const paint = () => {
      const obs = Math.round((st.tau - D.T0) / 60);
      put(lede, h("h1", { text: "Prediction" }), h("p", {}, `From ${alertsBefore(st.tau)} alerts before τ · ${obs} of ${D.DUR / 60} minutes observed`));
      put(ans, answerBlock(), staleNote());
      put(bar, predictButton(predict), h("span.hint", { text: "Drag τ, or focus it and use ← →  (Shift: 10 min)" }), refSeg(paint));
      put(side, h("h2", { text: "At τ" }),
        h("div.row", {}, "τ", h("b.mono", { text: `${hms(st.tau)} UTC` })),
        h("div.row", {}, "Prediction for", h("b.mono", { text: current() ? "this τ" : hms(st.pred.tau) })),
        h("div.row", {}, "Reference stage", h("b", { text: st.showRef ? R.STAGE_NAME[(D.steps.find((x) => st.tau >= x.t0 && st.tau < x.t1) ?? [...D.steps].reverse().find((x) => x.t1 <= st.tau) ?? { stage: "RECON" }).stage] : "hidden" })),
        h("h2", { text: "Forest vote", style: "margin-top:20px" }), votesList(st.pred),
        gapNote(), h("p.fine", { text: "Illustrative prediction and vote shares. In the app, this panel shows the served Random Forest's output." }));
      track.update({ tau: st.tau, prediction: st.pred, fresh: st.fresh, showRef: st.showRef });
    };
    const predict = () => doPredict(paint);
    track = window.AttackTrack(trackHost, { mode: "story", tau: st.tau, prediction: st.pred, showRef: st.showRef, onTau: onTauFactory(paint), onPredict: predict });
    paint();
  }
  const SHORTA = { network_scans: "net", service_scans: "svc", wpscan: "wpscan", dirb: "dirb", webshell: "shell", cracking: "crack", reverse_shell: "rev", privilege_escalation: "priv" };
  function chScenarios(col, side) {
    add(col, h("div.statement", {}, h("h2", {}, "Eight recorded attacks. ", h("em", { text: "Two" }), " documented orders."),
      h("div.facts", {}, h("span", { text: "Scans, then WordPress scan before directory brute force: fox, harrison, shaw, wardbeck" }),
        h("span", { text: "Directory brute force first: russellmitchell, santos, wilson" }), h("span", { text: "wheeler: directory brute force first, no password cracking" }))));
    const list = h("div.scen", { role: "list", "aria-label": "Recorded scenarios" });
    for (const [name, seq] of Object.entries(R.SEQUENCES)) {
      list.append(h("div.scen-row", { role: "listitem" }, h("span.nm", { text: name }),
        // the documented order itself; positions that differ from the BASIC order are lit
        h("span.mini", { "aria-label": seq.join(", ") }, R.SEQUENCES.fox.map((_, i) => seq[i]
          ? h(`span${seq[i] !== R.SEQUENCES.fox[i] ? ".diff" : ""}`, { title: `${i + 1}. ${seq[i]} · ${R.STAGE_NAME[R.STAGE_OF[seq[i]]]}`, text: SHORTA[seq[i]] })
          : h("span.gap", { title: "no further step", text: "—" }))),
        h("span.f1", {}, R.RESULTS.perScenario[name].toFixed(2), h("small", { text: "macro-F1 · 50 %" }))));
    }
    add(col, list);
    add(side, h("h2", { text: "How each is scored" }),
      h("div.row", {}, "Validation", h("b", { text: "Leave one scenario out" })),
      h("div.row", {}, "Predictions per scenario", h("b", { text: "7–8 at 50 %" })),
      h("div.row", {}, "Lowest", h("b", { text: "fox 0.54" })), h("div.row", {}, "Highest", h("b", { text: "0.83 (three)" })),
      h("p.fine", { text: "Real results and documented orders, from reports/phase3c_nested_validation.md §3 and the app's judge model. Each held-out scenario is scored by a model that never saw it." }));
  }
  function chExplain(col, side) {
    const p = st.pred, n = p.inputs.reduce((a, b) => a + b.alerts, 0);
    add(col, h("div.statement", {}, h("h2", {}, "It saw ", h("em", { text: `${n} alerts` }), ". Nothing after τ."),
      h("div.facts", {}, p.inputs.map((x) => h("span", { text: `${x.detector} ${x.alerts}` })), h("span", { text: `${Math.round(p.historyS / 60)} min of history` }),
        h("span.no", { text: "No IP addresses, clock times or labels" }))));
    const host = h("div"); add(col, host);
    window.AttackTrack(host, { mode: "replay", lanes: true, tau: p.tau, prediction: p, showRef: false });
    add(side, h("h2", { text: `Why ${p.next_action}` }), votesList(p),
      h("div.row", {}, "Prediction for τ", h("b.mono", { text: hms(p.tau) })), h("div.row", {}, "Documented steps", h("b", { text: "not shown: never an input" })),
      h("p.fine", { text: "The track above shows exactly the model's view: three detectors' alerts up to τ. Illustrative values." }));
  }
  function chResults(col, side) {
    const X = R.RESULTS;
    add(col, h("div.res", {},
      h("div.hero", {}, X.action50.value.toFixed(3), h("small", { text: "macro-F1" })),
      h("div.sub", { text: `Next-action prediction, 50 % through each documented step. 95 % interval ${X.action50.lo.toFixed(3)}–${X.action50.hi.toFixed(3)}. ${X.baseline50.label}: ${f3(X.baseline50.value)}; ${X.transition50.label.toLowerCase()}: ${f3(X.transition50.value)}.` }),
      h("div.trio", {}, h("div", {}, h("b", { text: f3(X.stage50.value) }), h("span", { text: "Next-stage macro-F1" })),
        h("div", {}, h("b", { text: f3(X.balanced50.value) }), h("span", { text: "Balanced accuracy" })),
        h("div", {}, h("b", { text: `${X.byCheckpoint[0].a.toFixed(2)} → ${X.byCheckpoint[2].a.toFixed(2)}` }), h("span", { text: "Action F1, 25 % → 75 %" }))),
      h("div.bars8", { role: "list", "aria-label": "Action macro-F1 at 50 % per held-out scenario" }, Object.entries(X.perScenario).map(([k, v]) =>
        h("div", { role: "listitem", "aria-label": `${k} ${v}` }, Object.assign(h("i"), { style: `height:${v * 100}%` }), h("b", { text: v.toFixed(2) }), h("span", { text: k })))),
      h("div.src", { text: `Sources: ${X.action50.src}; ${X.stage50.src}; ${X.balanced50.src}; ${X.baseline50.src}; ${X.transition50.src}.` })));
    const host = h("div", { style: "margin-top:34px" }); add(col, host);
    window.AttackTrack(host, { mode: "results", tau: D.T0 + D.DUR, showRef: true });
    add(side, h("h2", { text: "By checkpoint" }),
      ...X.byCheckpoint.map((c) => h("div.row", {}, `${c.cp} through a step`, h("b.mono", { text: `${c.a.toFixed(3)} · ${c.s.toFixed(3)}` }))),
      h("p.fine", { text: "Next action · next new stage, macro-F1. The track marks where each checkpoint falls inside a step (illustrative timing)." }));
  }

  // ---------- B. Attack Replay (workspace) ----------
  function stopPlay() { if (st.playing) { clearInterval(st.playing); st.playing = null; } }
  function replayView() {
    const root = h("section.rp", { "aria-label": "Attack Replay" });
    const col = h("div.col"), side = h("aside.side.glass", { "aria-label": "Prediction at τ" }), trackHost = h("div"), bar = h("div.tau-bar");
    add(root, scope("Investigation Workspace", "Attack Replay", illus()), col, side);
    add(col, h("div.rp-title", {}, h("h1", { text: "Attack replay" }), h("span.meta", { text: `Illustrative attack · ${D.DUR / 3600} h · ${D.DET.join(", ")}` })), trackHost, bar,
      h("div.legend", {}, [["l-obs", "Observed, sent to the model"], ["l-hid", "Hidden after τ"], ["l-ref", "Documented step (reference)"], ["l-tau", "τ"], ["l-model", "Model output"]]
        .map(([c, t]) => h("span", {}, h(`i.${c}`), t))));
    let track;
    const paint = () => {
      const p = st.pred, stale = !current();
      put(bar, 
        h("button.btn", { type: "button", "aria-label": st.playing ? "Pause replay" : "Play replay", onclick: togglePlay }, icon(st.playing ? "pause" : "play"), st.playing ? "Pause" : "Play"),
        h("button.btn", { type: "button", "aria-label": "Back one minute", onclick: () => setTau(st.tau - 60) }, icon("back")),
        h("button.btn", { type: "button", "aria-label": "Forward one minute", onclick: () => setTau(st.tau + 60) }, icon("fwd")),
        predictButton(predict), refSeg(paint));
      put(side, 
        h(`div.answer-mini${stale ? ".stale" : ""}${st.fresh ? ".reveal" : ""}`, { "aria-live": "polite" },
          h("div.k", { text: `Next action · prediction for τ ${hms(p.tau)}` }), h("div.big", { text: R.ACTION_NAME[p.next_action] }), h("div.id", { text: p.next_action }),
          h("div.k", { text: "Next new stage", style: "margin-top:12px" }), h("div.stage-v", { text: R.STAGE_NAME[p.next_stage] }), h("div.id", { text: p.next_stage }),
          stale ? h("p.stale-note", { text: "τ has moved. Predict again to refresh." }) : null),
        h("div.row", {}, "τ", h("b.mono", { text: `${hms(st.tau)} UTC` })),
        ...D.predictionAt(st.tau).inputs.map((x) => h("div.row", {}, `${x.detector} alerts before τ`, h("b.mono", { text: String(x.alerts) }))),
        h("h2", { text: "Forest vote", style: "margin-top:18px" }), votesList(p), gapNote(),
        h("p.fine", { text: "Illustrative. In the app this screen replays a recorded session through the live API." }));
      track.update({ tau: st.tau, prediction: st.pred, fresh: st.fresh, showRef: st.showRef });
    };
    const setTau = (t) => onTauFactory(paint)(Math.max(D.T0, Math.min(D.T0 + D.DUR, t)));
    const predict = () => doPredict(paint);
    function togglePlay() {
      if (st.playing) { stopPlay(); paint(); return; }
      if (st.tau >= D.T0 + D.DUR) setTau(D.T0);
      st.playing = setInterval(() => { if (st.tau >= D.T0 + D.DUR) { stopPlay(); paint(); return; } setTau(st.tau + 60); }, reduce.matches ? 400 : 120);
      paint();
    }
    track = window.AttackTrack(trackHost, { mode: "replay", lanes: true, tau: st.tau, prediction: st.pred, showRef: st.showRef, onTau: onTauFactory(paint), onPredict: predict });
    paint();
    if (qs.get("play") === "1") togglePlay();
    return root;
  }

  // ---------- C. Attack Simulation (workspace; simulated data, kept apart from research) ----------
  const T = SIM.template, ATT = SIM.lab.hosts.find((x) => x.zone === "external").ip, WEB = "198.51.100.20";
  const RULE = Object.fromEntries(SIM.rules.map((r) => [r.id, r]));
  const alertHost = (a) => { const k = a.key; return k.includes(">") ? k.split(">")[1] : k.split(/[/:]/)[0]; };
  function simStop() { st.sim.running = false; cancelAnimationFrame(st.sim.raf); st.sim.raf = 0; }
  function topoLayout(narrow) {
    const hosts = SIM.lab.hosts, P = {};
    const srv = hosts.filter((x) => x.zone === "lab" && !x.name.startsWith("sim-ws")), ws = hosts.filter((x) => x.name.startsWith("sim-ws"));
    if (!narrow) {
      P[ATT] = [100, 215]; srv.forEach((x, i) => (P[x.ip] = [345 + i * 128, 112])); ws.forEach((x, i) => (P[x.ip] = [318 + i * 82, 296]));
      return { W: 920, H: 440, P, ext: [0, 40, 200, 350], lab: [250, 30, 670, 390], nohost: [860, 392], srv, ws };
    }
    P[ATT] = [200, 66]; srv.forEach((x, i) => (P[x.ip] = i < 3 ? [70 + i * 130, 248] : [135 + (i - 3) * 130, 338])); ws.forEach((x, i) => (P[x.ip] = [56 + (i % 4) * 96, i < 4 ? 458 : 544]));
    return { W: 400, H: 660, P, ext: [40, 10, 320, 120], lab: [0, 160, 400, 488], nohost: [340, 624], srv, ws };
  }
  function simulationView() {
    const root = h("section.sm", { "aria-label": "Attack Simulation" });
    const col = h("div.col"), side = h("aside.side.glass", { "aria-label": "Rule matches" });
    const label = h("span.sim-label", { title: SIM.notice }, "Simulated · fictitious lab");
    add(root, scope("Investigation Workspace", "Attack Simulation", label), col, side);
    const clock = h("span.clock"), pipe = h("div.pipe", { "aria-label": "Simulation pipeline" });
    const narrow = (document.getElementById("stage").clientWidth || innerWidth) < 640;
    const L = topoLayout(narrow);
    const svg = s("svg", { class: "topo", viewBox: `0 0 ${L.W} ${L.H}`, role: "img", "aria-label": "Fictitious lab topology with simulated connections" });
    const zone = (r, name, sub) => { s("rect", { x: r[0], y: r[1], width: r[2], height: r[3], rx: 18, class: "zone" }, svg);
      const t = s("text", { x: r[0] + 16, y: r[1] + 24, class: "zone-name" }, svg); t.textContent = name;
      const u = s("text", { x: r[0] + 16, y: r[1] + 41, class: "hip" }, svg); u.textContent = sub; };
    zone(L.ext, "Outside the lab", SIM.lab.external); zone(L.lab, "Lab network", SIM.lab.subnet);
    const arcs = s("g", {}, svg), nodes = s("g", {}, svg), pins = s("g", {}, svg);
    const hostEl = {};
    for (const x of SIM.lab.hosts) {
      const [cx, cy] = L.P[x.ip], ws = x.name.startsWith("sim-ws"), att = x.zone === "external";
      const g = s("g", {}, nodes); s("title", {}, g).textContent = `${x.name} · ${x.ip} · ${x.role} (simulated)`;
      hostEl[x.ip] = s("circle", { cx, cy, r: ws ? 9 : 14, class: `host${att ? " att" : ws ? "" : " srv"}` }, g);
      const n = s("text", { x: cx, y: cy + (ws ? 24 : 32), class: "hname", "text-anchor": "middle" }, g); n.textContent = ws ? x.name.replace("sim-", "") : x.name;
      if (!ws) { const ip = s("text", { x: cx, y: cy + 47, class: "hip", "text-anchor": "middle" }, g); ip.textContent = x.ip; }
      if (att && !narrow) { const ro = s("text", { x: cx, y: cy + 62, class: "host-role", "text-anchor": "middle" }, g); ro.textContent = "simulated attacker"; }
    }
    s("circle", { cx: L.nohost[0], cy: L.nohost[1], r: 6, class: "nohost" }, nodes);
    const nh = s("text", { x: L.nohost[0] - 12, y: L.nohost[1] + 4, class: "host-role", "text-anchor": "end" }, nodes); nh.textContent = "addresses with no host";
    const posOf = (ip) => L.P[ip] ?? L.nohost;
    add(col, h("div.sm-title", {}, h("h1", { text: "Attack simulation" }), clock), pipe, svg);
    const feed = h("div.feed", { "aria-live": "polite" });
    add(side, h("h2", { text: "Rule matches" }), feed,
      h("div.ml-line", {}, h("i", { "aria-hidden": "true" }), h("span", { text: "The research model never sees simulated events. It was trained and evaluated on AIT-ADS recordings only." })));
    // dock: transport + timeline
    const dock = h("div.dock.glass", { role: "group", "aria-label": "Simulation timeline" });
    const tl = s("svg", { class: "tl", role: "slider", tabindex: "0", "aria-label": "Simulation time", "aria-valuemin": 0, "aria-valuemax": Math.round(T.duration_s) });
    const ctl = h("div.ctl");
    dock.append(ctl, tl); add(root, dock);

    const sim = st.sim, live = new Map();
    const lifeS = () => 1.8 * sim.speed;   // an arc stays on screen ~1.8 s of wall time
    function arcPath(a, b) { const [x1, y1] = a, [x2, y2] = b, mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, k = 0.18;
      return `M ${x1} ${y1} Q ${mx - dy * k} ${my + dx * k} ${x2} ${y2}`; }
    function drawArcs() {
      const t = sim.t, life = lifeS(), keep = new Set();
      for (const e of SIM.events) {
        if (e.t > t) break; if (t - e.t > life) continue;
        keep.add(e.id); const age = (t - e.t) / life;
        let el = live.get(e.id);
        if (!el) {
          const cls = e.src === ATT || e.dst === ATT ? (e.src === WEB && e.dst === ATT ? "arc out" : "arc atk") : "arc bg";
          if (e.dst) { el = s("path", { d: arcPath(posOf(e.src), posOf(e.dst)), class: cls }, arcs); el._len = el.getTotalLength(); el.style.strokeDasharray = el._len; }
          else { const [cx, cy] = posOf(e.src); el = s("circle", { cx, cy, r: 14, class: "ring", style: "stroke: var(--ink-2)" }, arcs); }
          live.set(e.id, el);
        }
        if (el.tagName === "path") el.style.strokeDashoffset = el._len * Math.max(0, 1 - age / 0.25);
        else el.setAttribute("r", 14 + age * 22);
        el.style.opacity = String(Math.max(0, 1 - age));
      }
      for (const [id, el] of live) if (!keep.has(id)) { el.remove(); live.delete(id); }
    }
    let shown = -1;
    function drawAlerts(flare) {
      const done = SIM.alerts.filter((a) => a.t <= sim.t);
      if (done.length === shown) return;
      if (flare && done.length > shown && shown >= 0) for (const a of done.slice(shown)) G.flare(a.severity);
      shown = done.length;
      put(pins, ); const per = {};
      for (const x of Object.values(hostEl)) x.classList.remove("hot-sus", "hot-crit");
      for (const a of done) {
        const ip = alertHost(a), [cx, cy] = posOf(ip), k = (per[ip] = (per[ip] ?? 0) + 1) - 1, sev = a.severity;
        hostEl[ip]?.classList.add(sev === "critical" ? "hot-crit" : "hot-sus");
        if (sev === "critical") hostEl[ip]?.classList.remove("hot-sus");
        const px = cx + 22 + k * 24, py = cy - 22, g = s("g", {}, pins);
        s("title", {}, g).textContent = `${a.id} · ${RULE[a.rule].name} (${sev}, simulated rule match)`;
        s("rect", { x: px - 9, y: py - 9, width: 18, height: 18, rx: 4, class: `pin ${sev}`, transform: `rotate(45 ${px} ${py})` }, g);
        const t = s("text", { x: px, y: py + 4, "text-anchor": "middle", class: `pin-t ${sev}` }, g); t.textContent = a.id.slice(1);
      }
      put(feed, ...(done.length ? [...done].reverse().map((a) => { const r = RULE[a.rule];
        return h("div.match", {}, h("div.h", {}, h(`span.sev.${a.severity}`, { "aria-label": a.severity }), h("span.nm", { text: r.name }), h("span.when", { text: hms(a.t) })),
          h("p.why", { text: a.why }), h("p.next", {}, "Indicates ", h("b", { text: r.indicates }), ` · ${a.severity}`)); })
        : [h("p.empty", { text: "No rule has matched yet. Press Play: the monitor checks every simulated event against seven rules." })]));
    }
    let lastPipe = "";
    function drawChrome() {
      const t = sim.t, nEv = SIM.events.filter((e) => e.t <= t).length, nAl = SIM.alerts.filter((a) => a.t <= t).length;
      const status = t >= T.duration_s ? "complete" : sim.running ? "running" : t > 0 ? "paused" : "ready";
      const key = `${nEv}|${nAl}|${status}`;
      put(clock, h("b.mono", { text: hms(t) }), ` of ${hms(T.duration_s)} · ${status}`);
      if (key !== lastPipe) { lastPipe = key;
        put(pipe, h(`span${t > 0 ? ".on" : ""}`, {}, h("i"), `Generator · ${T.title}`), h(`span${nEv ? ".on" : ""}`, {}, h("i"), `${nEv} events`),
          h("span.on", {}, h("i"), `${SIM.rules.length} monitor rules`), h(`span${nAl ? ".on" : ""}`, {}, h("i"), `${nAl} matches`), h("span.ml", {}, h("i"), "Research model · not connected"));
        put(ctl, 
          h("button.btn", { type: "button", onclick: () => (sim.running ? (simStop(), drawAll(false)) : play()), "aria-label": sim.running ? "Pause" : "Play" }, icon(sim.running ? "pause" : "play"), sim.running ? "Pause" : "Play"),
          h("div.seg.speed", { role: "group", "aria-label": "Speed" }, [30, 60, 120].map((v) => h("button", { type: "button", "aria-pressed": String(sim.speed === v), onclick: () => { sim.speed = v; lastPipe = ""; drawAll(false); } }, `${v}×`))),
          h("button.btn", { type: "button", "aria-label": "Reset", onclick: () => seek(0) }, icon("reset")));
      }
      drawTimeline();
    }
    function drawTimeline() {
      const W = Math.max(200, tl.clientWidth || 600), x = (t) => (t / T.duration_s) * W;
      tl.setAttribute("viewBox", `0 0 ${W} 54`); put(tl, );
      const pat = s("pattern", { id: "tlhatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("defs", {}, tl));
      s("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "hatchline" }, pat);
      for (const sc of T.script) { const a = x(sc.t0), b = x(sc.t1), on = sim.t >= sc.t0;
        s("rect", { x: a, y: 2, width: Math.max(2, b - a), height: 14, rx: 3, class: `seg-gt${on ? " on" : ""}` }, tl);
        if (b - a > sc.step.length * 6 + 6) { const t = s("text", { x: a + 4, y: 12 }, tl); t.textContent = sc.step; } }
      for (const e of SIM.events) s("rect", { x: x(e.t), y: e.src === ATT || e.dst === ATT ? 22 : 26, width: 1, height: e.src === ATT || e.dst === ATT ? 10 : 6, class: `ev${e.src === ATT || e.dst === ATT ? " atk" : ""}` }, tl);
      for (const a of SIM.alerts) { const cx = x(a.t); s("rect", { x: cx - 4, y: 40, width: 8, height: 8, class: `al ${a.severity}`, transform: `rotate(45 ${cx} 44)`, opacity: a.t <= sim.t ? 1 : 0.35 }, tl); }
      s("line", { x1: x(sim.t), x2: x(sim.t), y1: 0, y2: 54, class: "cur" }, tl);
      tl.setAttribute("aria-valuenow", Math.round(sim.t)); tl.setAttribute("aria-valuetext", hms(sim.t));
    }
    function drawAll(flare) { drawArcs(); drawAlerts(flare); drawChrome(); }
    function frame(now) {
      if (!sim.running) return;
      const dt = Math.min(0.1, (now - sim.last) / 1000); sim.last = now;
      sim.t = Math.min(T.duration_s, sim.t + dt * sim.speed);
      drawAll(true);
      if (sim.t >= T.duration_s) { simStop(); drawAll(false); return; }
      sim.raf = requestAnimationFrame(frame);
    }
    function play() { if (sim.t >= T.duration_s) sim.t = 0, shown = -1; sim.running = true; sim.last = performance.now(); lastPipe = ""; drawAll(false); sim.raf = requestAnimationFrame(frame); }
    function seek(t) { simStop(); sim.t = Math.max(0, Math.min(T.duration_s, t)); shown = -1; lastPipe = ""; drawAll(false); }
    tl.addEventListener("pointerdown", (e) => { const r = tl.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * T.duration_s); });
    tl.addEventListener("keydown", (e) => { const d = { ArrowLeft: -30, ArrowRight: 30, Home: -1e9, End: 1e9 }[e.key]; if (d != null) { e.preventDefault(); seek(sim.t + d); } if (e.key === " ") { e.preventDefault(); sim.running ? (simStop(), drawAll(false)) : play(); } });
    requestAnimationFrame(() => { drawAll(false); if (qs.get("play") === "1") play(); });
    return root;
  }

  // ---------- boot ----------
  buildRail(); buildChapters();
  addEventListener("resize", () => paintChapters());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleSheet(false); });
  if (qs.get("sheet") === "1") setTimeout(() => toggleSheet(true), 50);
  render();
})();
