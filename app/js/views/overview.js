// Overview (Phase 6 S3): the command-centre summary. Reads GET /status (the shell's poll, ctx.status), /scenarios,
// /model and /sessions, and the last prediction this tab received (memory only). It never names a session in a
// request (so no idle timer is extended), never asks for a prediction, never reads the reference overlay, and shows no
// evaluation metric: the API serves none.
import * as api from "../api.js";
import { LIST_POLL_MS, now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { errorFrame } from "../components/state.js";
import { tip } from "../components/tip.js";
import { voteShares } from "../components/voteshares.js";
import { lastPrediction } from "../lastprediction.js";
import { MISSING, int, shortHash, utc } from "../model/format.js";
import { bytes, integrity, kpis, sessionRows, telemetry } from "../model/overview.js";
import { modelPhrase, predictionView, voteShare } from "../model/prediction.js";
import { TARGET_NAME } from "../model/reliability.js";
import { isTechnical } from "../components/tech.js";
import { listInvestigations } from "../investigations.js";
import { listDossiers } from "../dossiers.js";

const hhmm = (ms) => (ms ? utc(ms / 1000).slice(11, 19) : MISSING);
const bar = (w) => h("span", { class: "skeleton skel-line", "aria-hidden": "true", style: `width:${w}` });
const bars = (...ws) => h("div", { class: "ov-skel", "aria-hidden": "true" }, ws.map(bar));

function panel(id, title, meta, ...body) {
  return h("section", { class: "panel ov-panel", "aria-labelledby": id },
    h("header", {}, h("h2", { id, text: title }), meta && h("span", { class: "meta", text: meta })), ...body);
}
const link = (href, text) => h("a", { class: "card-link", href, text });

export function mount(root, ctx) {
  const st = { scen: null, scenErr: null, model: null, modelErr: null, list: null, listErr: null, at: null, alive: true, timer: 0 };
  const stamp = h("span", { class: "stamp", "aria-live": "polite" });
  const posture = h("p", { class: "ov-posture", "aria-live": "polite" });
  const refresh = h("button", { type: "button", class: "btn small", on: { click: () => loadAll() } }, "Refresh");
  const body = h("div", { class: "ov" });
  const tipEl = h("div", { class: "ov-tip", role: "tooltip", id: "ov-tip", hidden: true });
  // Phase 10: the plain answer first (is it running, is the data and the model ready, what have I got, what next), the
  // full operational detail below under Technical details. The detail polls exactly as before.
  const glance = h("section", { class: "glance", "aria-label": "At a glance", "aria-live": "polite" });
  replace(root,
    h("header", { class: "sim-head" },
      h("div", { class: "sim-head-t" }, h("h1", { text: "System overview" }),
        h("p", { class: "sim-lead", text: "The health and readiness of CyberStage itself: its server, its recorded data, its trained model and its investigation sessions. This page does not report attacks or detections." })),
      h("div", { class: "sim-head-ctl" }, posture, stamp, refresh)),
    glance,
    h("details", { class: "tech ov-tech", open: isTechnical() },
      h("summary", {}, icon("layers"), h("span", { text: "Technical details: server, data, model and sessions" })),
      h("div", { class: "tech-b" }, h("p", { class: "sub", text: "Server, data and model state as the API reports it." }), body)),
    tipEl);

  function drawGlance() {
    const s = ctx.status, files = st.scen ? telemetry(st.scen) : null, invs = listInvestigations(), dos = listDossiers();
    const latest = [...invs].sort((a, b) => b.updated - a.updated)[0];
    const tile = (k, state, title, text) => h("div", { class: `gl-i ${state}` }, h("p", { class: "gl-k" }, h("span", { class: "gl-dot", "aria-hidden": "true" }), k),
      h("p", { class: "gl-v", text: title }), text && h("p", { class: "gl-s", text }));
    // Phase 10.2: the five categories of the brief, and one overall status first
    const list = st.list?.sessions ?? null, active = list ? list.filter((x) => ["queued", "loading", "verifying"].includes(x.state)).length : 0, ready = list ? list.filter((x) => x.state === "ready").length : 0;
    const okServer = !!s?.ready, okData = !!(s?.raw_data_manifest?.ok && (!files || files.present === files.files)), okModel = !!s?.models?.ready;
    const overall = !s ? (ctx.statusErr ? ["bad", "CyberStage's server is not reachable", "Simulated exercises still work in this browser; recorded investigations and predictions need the server."] : ["wait", "Checking CyberStage…", null])
      : okServer && okData && okModel ? ["ok", "CyberStage is ready", "Server, recorded data and model are all ready: every feature can be used."]
      : ["warn", "CyberStage is partly ready", `Not ready: ${[!okServer && "server", !okData && "recorded data", !okModel && "model"].filter(Boolean).join(", ")}. Simulated exercises still work.`];
    // Phase 11 M1 (U-6): the overall status and the first action share one card; the four checks are one divided card
    // (no tile stretches to a neighbour's height, no orphan card)
    const actions = h("div", { class: "gl-act" }, h("p", { class: "gl-k", text: "Available actions" }),
      latest ? h("a", { class: "btn primary", href: `#/workspace/${latest.id}` }, "Continue: ", latest.title) : h("a", { class: "btn primary", href: "#/simulation" }, icon("radar"), "Run a simulated attack"),
      okServer && okData && okModel ? h("a", { class: "btn ghost", href: "#/investigations" }, icon("sessions"), "Investigate a recorded attack") : h("p", { class: "gl-s", text: "Recorded investigations need the server, data and model to be ready." }),
      h("p", { class: "gl-s gl-local", text: `In this browser: ${int(invs.length)} investigation${invs.length === 1 ? "" : "s"} · ${int(dos.length)} dossier${dos.length === 1 ? "" : "s"}` }));
    replace(glance,
      h("div", { class: `gl-all ${overall[0]}` },
        h("div", { class: "gl-all-t" }, h("p", { class: "gl-k" }, h("span", { class: "gl-dot", "aria-hidden": "true" }), "Overall status"),
          h("p", { class: "gl-v", text: overall[1] }), overall[2] && h("p", { class: "gl-s", text: overall[2] })),
        actions),
      h("div", { class: "gl-tiles" },
        tile("Server health", s ? (s.ready ? "ok" : "warn") : ctx.statusErr ? "bad" : "wait",
          s ? (s.ready ? "Responding" : "Starting") : ctx.statusErr ? "Not reachable" : "Checking…",
          s ? `The backend answers. Up since ${utc(s.started_utc).slice(0, 16)} UTC` : ctx.statusErr ? "The CyberStage API did not answer." : null),
        tile("Dataset readiness", !s ? "wait" : okData ? "ok" : "bad",
          !s ? "Checking…" : s.raw_data_manifest?.ok ? (files ? (files.present === files.files ? "Available" : "Files missing") : "Manifest loaded") : "Not available",
          files ? `${int(files.rows.length)} recorded attacks · ${int(files.present)} of ${int(files.files)} files present, each checked against its fingerprint when a session loads it.` : s?.raw_data_manifest?.ok ? "Checking the files…" : s?.raw_data_manifest?.error ?? null),
        tile("Model readiness", !s ? "wait" : okModel ? "ok" : "bad", !s ? "Checking…" : okModel ? "Loaded" : "Not loaded",
          okModel ? `${int(s.models.loaded?.length)} trained models: one per held-out scenario, and the final model.` : s?.models?.error ?? null),
        tile("Investigation sessions", !list ? (st.listErr ? "bad" : "wait") : active || ready ? "ok" : "idle",
          !list ? (st.listErr ? "Not available" : "Checking…") : `${int(active)} loading · ${int(ready)} ready`,
          list ? "Server sessions for recorded investigations. Simulations need none." : null)));
  }

  const src = () => ({ status: ctx.status, statusErr: ctx.statusErr, scen: st.scen, scenErr: st.scenErr,
                       model: st.model, modelErr: st.modelErr, sessions: st.list });

  // ---------- §A operational overview ----------
  function kpiStrip() {
    return h("section", { "aria-label": "Operational overview" }, h("div", { class: "kpis ov-kpis" }, kpis(src()).map((k) =>
      h("div", { class: "kpi", dataset: { kpi: k.key } },
        h("p", { class: "kpi-label", text: k.label }),
        k.pending ? [bar("60%"), bar("80%")]
          : [h("p", { class: `kpi-value${k.mono ? " mono-value" : ""}` }, k.value, k.unit && h("small", { text: ` ${k.unit}` })),
             h("p", { class: "kpi-sub", text: k.sub })]))));
  }

  // ---------- §B raw telemetry by scenario: one bar column per detector, each on its own linear scale ----------
  function telemetryPanel() {
    const meta = "Lines recorded in the raw-data manifest";
    if (!st.scen) return panel("h-tele", "Raw telemetry by scenario", meta,
      st.scenErr ? errorFrame(st.scenErr, { retry: { label: "Retry", run: loadScenarios } }) : bars("94%", "88%", "92%", "84%", "90%", "86%", "92%", "80%"));
    const t = telemetry(st.scen);
    if (!t.rows.length) return panel("h-tele", "Raw telemetry by scenario", meta, h("div", { class: "empty", text: "The server lists no scenarios." }));
    const cell = (v, max, cls, label) => h("td", { class: `ov-bar ${cls}`, "data-label": label },
      h("span", { class: "ov-track" }, v ? h("span", { class: "ov-fill", style: `width:${Math.max(0.4, (v / max) * 100).toFixed(2)}%` }) : null),
      h("span", { class: "ov-val num", text: int(v) }));
    const head = (cls, name) => h("th", { scope: "col", class: `ov-bar ${cls}` }, h("span", { class: "ov-key", "aria-hidden": "true" }), `${name} · raw lines`);
    const table = h("table", { class: "ov-tele" },
      h("caption", { class: "visually-hidden", text: "Raw log lines per scenario, Wazuh and AMiner. Each column is scaled to its own largest scenario." }),
      h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Scenario" }), head("wz", "Wazuh"), head("am", "AMiner"), h("th", { scope: "col", class: "n", text: "Files" }))),
      h("tbody", {}, t.rows.map((r, i) => h("tr", { tabindex: "0", dataset: { i, key: `tele:${r.scenario}` } },
        h("th", { scope: "row", class: "lead", text: r.scenario }),
        cell(r.wazuhLines, t.maxWazuh, "wz", "Wazuh"), cell(r.aminerLines, t.maxAminer, "am", "AMiner"),
        h("td", { class: `n num${r.present === r.total ? "" : " neg-ink"}`, "data-label": "Files", text: `${r.present}/${r.total}` })))),
      // totals: sums of the same manifest records, without bars (a sum is not on either column's scale)
      h("tfoot", {}, h("tr", {},
        h("th", { scope: "row", class: "lead", text: `All ${int(t.rows.length)}` }),
        h("td", { class: "ov-sum num", "data-label": "Wazuh" }, h("span", { class: "ov-val", text: int(t.wazuhLines) })),
        h("td", { class: "ov-sum num", "data-label": "AMiner" }, h("span", { class: "ov-val", text: int(t.aminerLines) })),
        h("td", { class: `n num${t.present === t.files ? "" : " neg-ink"}`, "data-label": "Files", text: `${t.present}/${t.files}` }))));
    wireTip(table, t.rows);
    return panel("h-tele", "Raw telemetry by scenario", meta, table,
      h("p", { class: "muted small ov-note", text: `Each column has its own scale: Wazuh up to ${int(t.maxWazuh)} lines, AMiner up to ${int(t.maxAminer)}. ` +
        "Compare scenarios down a column. These are raw log lines, before the deduplication that turns them into alerts." }),
      h("div", { class: "ov-foot" }, link("#/investigations", "Load a scenario in Sessions")));
  }

  // one tooltip for the table: hover or keyboard focus on a row; Escape, scroll or leaving hides it (WCAG 1.4.13)
  function wireTip(table, rows) {
    const hide = () => { tipEl.hidden = true; table.querySelector("[aria-describedby]")?.removeAttribute("aria-describedby"); };
    const show = (tr) => {
      const r = rows[tr.dataset.i];
      if (!r) return;
      replace(tipEl, h("strong", { text: r.scenario }),
        h("dl", {},
          h("dt", { text: "Wazuh" }), h("dd", { text: `${int(r.wazuhLines)} lines · ${bytes(r.wazuhBytes)}` }),
          h("dt", { text: "AMiner" }), h("dd", { text: `${int(r.aminerLines)} lines · ${bytes(r.aminerBytes)}` }),
          h("dt", { text: "Scenario YAML" }), h("dd", { text: bytes(r.yamlBytes) }),
          h("dt", { text: "On disk" }), h("dd", { text: `${r.present} of ${r.total} files` })));
      hide(); tipEl.hidden = false; tr.setAttribute("aria-describedby", "ov-tip");
      const a = tr.getBoundingClientRect(), b = tipEl.getBoundingClientRect(), vw = document.documentElement.clientWidth;
      const left = Math.min(Math.max(8, a.left + Math.min(a.width * 0.35, 220)), vw - b.width - 8);
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(a.top - b.height - 6 < 8 ? a.bottom + 6 : a.top - b.height - 6)}px`;
    };
    for (const tr of table.tBodies[0].rows) {
      tr.addEventListener("mouseenter", () => show(tr));
      tr.addEventListener("focus", () => show(tr));
      tr.addEventListener("mouseleave", () => { if (document.activeElement !== tr) hide(); });
      tr.addEventListener("blur", hide);
      tr.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
    }
  }

  // ---------- §E system integrity ----------
  function integrityPanel() {
    const rows = integrity(src());
    return panel("h-int", "System integrity", "From live API answers",
      h("ul", { class: "rows ov-int" }, rows.map((r) => h("li", { class: "row", dataset: { int: r.key, state: r.state } },
        h("span", { class: `dot ${r.state === "ok" ? "ok" : r.state === "bad" ? "bad" : ""}`, "aria-hidden": "true" }),
        h("div", { class: "ov-int-text" }, h("p", { class: "ov-int-label", text: r.label }), h("p", { class: "muted small", text: r.detail })),
        h("span", { class: `pill ${r.state === "ok" ? "pos" : r.state === "bad" ? "neg" : ""}`, text: r.word })))),
      h("p", { class: "muted small ov-note", text: "Green needs a served field that supports it; a check without an answer stays grey." }));
  }

  // ---------- §D last prediction in this tab ----------
  function predictionPanel() {
    const last = lastPrediction(), meta = "Kept in this tab until it reloads";
    if (!last) return panel("h-pred", "Last prediction in this tab", meta,
      h("div", { class: "ov-empty" }, icon("replay", "ov-empty-i"),
        h("p", { class: "ov-empty-h", text: "No prediction yet" }),
        h("p", { class: "muted small", text: "Predictions run only when you ask for one in Attack Replay. The Overview never starts one, and this tab has not received one yet." }),
        h("a", { class: "btn primary", href: "#/replay" }, icon("replay"), "Open Attack Replay")));
    const env = last.env, vm = predictionView(env), conf = env.result?.confidence ?? {};
    const target = (t, value) => h("div", { class: "ov-target" },
      h("p", { class: "kpi-label", text: TARGET_NAME[t] }),
      h("p", { class: "ov-target-v", text: value }),
      h("p", { class: "muted small num", text: typeof conf[t]?.top_vote_share !== "number" ? "" :
        `vote share ${voteShare(conf[t].top_vote_share)}${typeof conf[t].margin_to_second === "number" ? ` · margin to 2nd ${voteShare(conf[t].margin_to_second)}` : ""}` }));
    return panel("h-pred", "Last prediction in this tab", `Received ${hhmm(last.atMs)} UTC`,
      h("p", { class: "ov-pred-ctx" }, h("strong", { text: env.scenario ?? MISSING }), ` · ${modelPhrase(env.model_selection)} · τ ${vm.tauText}`),
      vm.ok ? h("div", { class: "ov-targets" }, target("next_action", vm.nextAction), target("next_stage", vm.nextStage)) : null,
      h("p", { class: "ov-finding", text: vm.finding }),
      vm.ok ? voteShares(vm) : null,
      h("div", { class: "ov-foot" },
        env.session_id && h("a", { class: "btn", href: `#/replay/${env.session_id}` }, icon("replay"), "Open in Attack Replay"),
        h("span", { class: "muted small", text: "Opening the session counts as using it and restarts its idle timer." })));
  }

  // ---------- §C model output classes (what the model can answer; never observed stages) ----------
  function classesPanel() {
    const meta = "What the model can predict";
    if (!st.model) return panel("h-cls", "Model output classes", meta,
      st.modelErr ? errorFrame(st.modelErr, { retry: { label: "Retry", run: loadModel } }) : bars("70%", "96%", "88%", "60%", "92%", "84%"));
    const last = lastPrediction(), pv = last ? predictionView(last.env) : null;
    const group = (t) => {
      const list = st.model.classes?.[t] ?? [], picked = pv?.ok ? (t === "next_stage" ? pv.nextStage : pv.nextAction) : null;
      return h("div", { class: "ov-cls" },
        h("h3", {}, `${TARGET_NAME[t]} `, h("span", { class: "muted", text: `· ${list.length} classes` })),
        h("ul", { class: "ov-chips" }, list.map((c) => h("li", { class: `ov-chip${c === picked ? " picked" : ""}` },
          h("span", { class: "ov-chip-t mono", text: c }), c === picked ? h("span", { class: "ov-chip-tag", text: "last prediction" }) : null))));
    };
    return panel("h-cls", "Model output classes", meta,
      h("p", { class: "muted small", text: st.model.precondition }),
      group("next_stage"), group("next_action"),
      h("p", { class: "muted small ov-note", text: "Listed in the order GET /model serves them; the order is not a sequence an attack follows, and no class here has been observed." }),
      h("div", { class: "ov-foot" }, link("#/model", "Model Intelligence")));
  }

  // ---------- §B sessions on the server (GET /sessions only: deduplicated alerts per loaded session) ----------
  function sessionsPanel() {
    const meta = `Deduplicated alerts per loaded session · checked every ${LIST_POLL_MS / 1000} s`;
    const note = h("p", { class: "muted small ov-note", text: "Alert activity over time is shown only in Attack Replay. Reading a session's activity counts as using it and restarts its idle timer, so the Overview does not request it." });
    if (!st.list) return panel("h-sess", "Sessions on the server", meta,
      st.listErr ? errorFrame(st.listErr, { retry: { label: "Retry", run: loadList } }) : bars("100%", "92%", "92%"), note);
    const rows = sessionRows(st.list, now());
    const err = st.listErr && errorFrame(st.listErr, { retry: { label: "Retry", run: loadList } }, st.listAt);
    if (!rows.length) return panel("h-sess", "Sessions on the server", meta, err,
      h("div", { class: "ov-empty row-empty" }, h("p", { class: "ov-empty-h", text: "No session is loaded" }),
        h("p", { class: "muted small", text: "Deduplicated alert counts exist only for a loaded session. Start one from Sessions." }),
        h("a", { class: "btn", href: "#/investigations" }, icon("sessions"), "Open Sessions")), note);
    // tablet and phone: the model and the per-detector counts move into sublines (.ov-narrow) instead of columns (.ov-wide)
    const COLS = [["Session"], ["State"], ["Model", "ov-wide"], ["Alerts", "n"], ["Wazuh", "n ov-wide"], ["Suricata", "n ov-wide"], ["AMiner", "n ov-wide"], ["Expires"], ["", "n"]];
    const bySource = (r) => (r.total === null ? null : `${int(r.wazuh)} Wazuh · ${int(r.suricata)} Suricata · ${int(r.aminer)} AMiner`);
    return panel("h-sess", "Sessions on the server", meta, err,
      h("div", { class: "ov-table" }, h("table", { class: "stack ov-sess" },
        h("caption", { class: "visually-hidden", text: "Sessions held by the server, with deduplicated alerts by detector" }),
        h("thead", {}, h("tr", {}, COLS.map(([c, cls]) => h("th", { scope: "col", class: cls }, c || h("span", { class: "visually-hidden", text: "Action" }))))),
        h("tbody", {}, rows.map((r) => h("tr", {},
          h("td", { class: "lead" }, r.scenario, h("span", { class: "sub mono", title: r.id, text: shortHash(r.id, 14) }), h("span", { class: "sub ov-narrow", text: r.model })),
          h("td", { "data-label": "State" }, h("span", { class: `pill ${r.pill}`, text: r.state })),
          h("td", { class: "ov-wide", "data-label": "Model", text: r.model }),
          h("td", { class: "n num", "data-label": "Alerts (deduplicated)" }, int(r.total), bySource(r) && h("span", { class: "sub ov-narrow", text: bySource(r) })),
          h("td", { class: "n num ov-wide", "data-label": "Wazuh", text: int(r.wazuh) }),
          h("td", { class: "n num ov-wide", "data-label": "Suricata", text: int(r.suricata) }),
          h("td", { class: "n num ov-wide", "data-label": "AMiner", text: int(r.aminer) }),
          h("td", { "data-label": "Expires", class: "nw", title: r.expires, text: r.expires === MISSING ? MISSING : r.expires.slice(11) }),
          h("td", { class: "n" }, r.canOpen
            ? h("a", { class: "btn small", href: `#/replay/${r.id}`, "aria-label": `Open ${r.scenario} in Attack Replay` }, "Open")
            : h("a", { class: "btn small ghost", href: "#/investigations", "aria-label": `${r.scenario} in Sessions` }, "Details"))))))),
      h("p", { class: "muted small ov-note", text: "Alerts are counted after the server's adapter deduplicates the raw log lines. Suricata alerts are lines inside the Wazuh files." }),
      note);
  }

  // ---------- model & evaluation: served facts, and where the unserved research metrics are documented ----------
  function modelPanel() {
    if (!st.model) return panel("h-eval", "Model & evaluation", null,
      st.modelErr ? errorFrame(st.modelErr, { retry: { label: "Retry", run: loadModel } }) : bars("60%", "80%", "70%", "90%", "50%"));
    const m = st.model, rel = m.reliability, folds = (m.models ?? []).filter((k) => k.startsWith("fold:")).length;
    return panel("h-eval", "Model & evaluation", "From GET /model",
      h("dl", { class: "kv" },
        h("dt", { text: "Model" }), h("dd", { class: "mono", text: m.model_id }),
        h("dt", { text: "Status" }), h("dd", { text: m.status }),
        h("dt", { text: "Training commit" }), h("dd", { class: "mono", title: m.training_commit, text: shortHash(m.training_commit) }),
        h("dt", { text: "Models" }), h("dd", { text: `${int(m.models?.length)}: the final model and ${int(folds)} held-out fold models` }),
        h("dt", { text: "Targets" }), h("dd", { text: (m.targets ?? []).map((t) => TARGET_NAME[t] ?? t).join(", ") }),
        rel?.available && [h("dt", { text: "Reliability tables" }), h("dd", { text: `Built from ${int(rel.source?.rows_used)} held-out checkpoint rows` })]),
      h("div", { class: "ov-callout" },
        h("p", { class: "ov-callout-h", text: "Evaluation scores are not served by the API" }),
        h("p", { class: "small", text: "Macro-F1 and balanced accuracy are research results, so this page does not show or copy them. They are documented in the repository:" }),
        h("ul", { class: "ov-docs" },
          h("li", {}, h("span", { class: "mono", text: m.model_card ?? MISSING }), h("span", { class: "muted small", text: " model card, from GET /model" })),
          h("li", {}, h("span", { class: "mono", text: "reports/phase3c_nested_validation.md" }), h("span", { class: "muted small", text: " nested leave-one-scenario-out validation" })))),
      h("p", { class: "small ov-vote" }, tip("About vote share", m.vote_share_note, { cls: "muted small" })),
      h("div", { class: "ov-foot" }, link("#/model", "Reliability by vote-share band")));
  }

  // ---------- data availability: every scenario file the manifest lists ----------
  function availabilityPanel() {
    const meta = "Presence checked by the server per request";
    if (!st.scen) return panel("h-avail", "Data availability", meta,
      st.scenErr ? errorFrame(st.scenErr, { retry: { label: "Retry", run: loadScenarios } }) : bars("100%", "90%", "90%", "90%", "90%"));
    const t = telemetry(st.scen), FILES = ["YAML", "Wazuh log", "AMiner log"];
    return panel("h-avail", "Data availability", meta,
      h("div", { class: "ov-table" }, h("table", { class: "ov-avail" },
        h("caption", { class: "visually-hidden", text: "Files per scenario: present on disk, and size from the manifest" }),
        h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Scenario" }), FILES.map((f) => h("th", { scope: "col", class: "n", text: f })))),
        h("tbody", {}, t.rows.map((r) => h("tr", {},
          h("th", { scope: "row", class: "lead", text: r.scenario }),
          r.files.map((f) => h("td", { class: "n num", "data-label": f.label }, f.present
            ? h("span", { class: "ov-ok" }, icon("check"), h("span", { class: "visually-hidden", text: "Present, " }), bytes(f.bytes))
            : h("span", { class: "pill neg", text: "Missing" })))))))),
      h("p", { class: "muted small ov-note", text: `Sizes are the manifest's records (manifest ${shortHash(t.manifestSha, 8)}); a session re-hashes its files when it loads.` }));
  }

  // the header's one-line posture: counts of the integrity rows below, nothing else
  function drawPosture() {
    const rows = integrity(src()), n = (s) => rows.filter((r) => r.state === s).length, bad = n("bad"), ok = n("ok"), wait = n("unknown");
    posture.dataset.state = bad ? "bad" : wait ? "unknown" : "ok";
    replace(posture, h("span", { class: `dot ${bad ? "bad" : wait ? "" : "ok"}`, "aria-hidden": "true" }),
      bad ? `${bad} integrity ${bad === 1 ? "check" : "checks"} failing`
        : !ok ? "Integrity checks waiting for API answers"
        : `${ok} of ${rows.length} integrity checks pass${wait ? ` · ${wait} without an answer` : ""}`);
  }

  function draw() {
    drawGlance();
    stamp.textContent = st.at ? `Updated ${hhmm(st.at)} UTC` : "";
    drawPosture();
    replace(body,
      kpiStrip(),
      h("div", { class: "ov-grid ov-a" }, telemetryPanel(), integrityPanel()),
      h("div", { class: "ov-grid ov-b" }, predictionPanel(), classesPanel()),
      sessionsPanel(),
      h("div", { class: "ov-grid ov-c" }, modelPanel(), availabilityPanel()));
  }
  function render() { if (st.alive) { tipEl.hidden = true; keepFocus([body], draw); } }

  // ---------- loading ----------
  async function loadScenarios() { const r = await api.getScenarios(); if (!st.alive) return;
    if (r.ok) { st.scen = r.data; st.scenErr = null; st.at = now(); } else { st.scenErr = r; st.scen = null; } render(); }
  async function loadModel() { const r = await api.getModel(); if (!st.alive) return;
    if (r.ok) { st.model = r.data; st.modelErr = null; st.at = now(); } else { st.modelErr = r; st.model = null; } render(); }
  async function loadList() {
    const r = await api.listSessions();          // the list names no session: no idle timer is extended
    if (!st.alive) return;
    if (r.ok) { st.list = r.data; st.listErr = null; st.listAt = st.at = now(); } else st.listErr = r;   // the last good list stays, marked
    render(); schedule();
  }
  function schedule() {
    clearTimeout(st.timer);
    if (st.alive && !document.hidden) st.timer = setTimeout(loadList, LIST_POLL_MS);
  }
  function loadAll() { loadScenarios(); loadModel(); loadList(); }
  const onVisible = () => { if (!document.hidden) loadList(); };
  const onScroll = () => { tipEl.hidden = true; };
  document.addEventListener("visibilitychange", onVisible);
  addEventListener("scroll", onScroll, true);

  render();
  loadAll();
  return {
    onStatus() { render(); if (st.scenErr) loadScenarios(); if (st.modelErr) loadModel(); },
    unmount() { st.alive = false; clearTimeout(st.timer); document.removeEventListener("visibilitychange", onVisible); removeEventListener("scroll", onScroll, true); },
  };
}
