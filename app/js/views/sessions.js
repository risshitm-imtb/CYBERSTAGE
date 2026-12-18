// Sessions screen (design §9; Phase 6 S4): "Which verified scenario do I start, and what is running?"
// Blocks: summary strip · live sessions (state, alerts, expiry, integrity) · verified scenarios (cards; Start opens the
// start dialog, G9) · ended and lost sessions (reload from the recipe). Operations are exactly the backend's: create
// (POST /sessions), read, delete, and reload = create from a saved recipe. Each block renders on its own, and a re-render
// puts focus back on the replacement of the control that had it (keepFocus), so polling never loses keyboard focus.
import * as api from "../api.js";
import { LIST_POLL_MS, SESSION_POLL_MS, now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { confirmDialog, modal } from "../components/dialog.js";
import { icon } from "../components/icons.js";
import { selectMenu } from "../components/menu.js";
import { emptyRow, errorFrame, loadingRows } from "../components/state.js";
import { tip } from "../components/tip.js";
import { MISSING, int, shortHash, utc } from "../model/format.js";
import { stateBreakdown } from "../model/overview.js";
import { ACTIVE, lostRows, reloadBody, scenarioRows, sessionRow, summary, tombstoneRow } from "../model/sessions.js";
import { forgetRecipe, loadRecipes, rememberRecipe } from "../store.js";

const ENDED_CAP = 8;
const END_PILL = { expired: "warn", lost: "warn" };    // ended by the server or a restart; closed / cancelled were asked for
const bar = (w) => h("span", { class: "skeleton skel-line", "aria-hidden": "true", style: `width:${w}` });

export function mount(root, ctx, arg, { heading = "h1" } = {}) {
  const st = { scenarios: null, scenErr: null, list: null, listErr: null, listAt: null, expanded: new Set(), details: new Map(),
               actionErr: null, timer: null, alive: true, endedOpen: true, endedAll: false, dlg: null };

  const live = h("tbody"), ended = h("tbody"), cards = h("div", { class: "scen-grid" });
  const liveFrame = h("div"), endedFrame = h("div"), scenFrame = h("div"), notice = h("div", { "aria-live": "polite" });
  const copied = h("p", { class: "visually-hidden", "aria-live": "polite" });   // Copy is announced, not shown
  const sub = h("p", { class: "sub" });
  const stamp = h("span", { class: "stamp" });
  const kpiEl = h("div", { class: "kpis ov-kpis ss-kpis" });
  const ttlNote = h("span", { class: "muted small" });
  const endedHead = h("div", { class: "section-head" });
  const endedBody = h("div", { id: "ended-body", class: "panel flush" }, endedFrame,
    h("table", { class: "stack ended" },
      h("thead", {}, h("tr", {}, h("th", { text: "Scenario" }), h("th", { text: "Ended" }), h("th", { text: "Reason" }),
        h("th", { text: "Recipe" }), h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Action" })))),
      ended));

  replace(root, h("div", { class: "ss" },
    h("div", { class: "title-row" },
      h("div", {}, h(heading, { class: heading === "h1" ? null : "ss-h", text: "Session Management" }), sub),
      h("div", { class: "side" }, stamp,
        h("button", { type: "button", class: "btn small ghost", dataset: { key: "refresh" }, on: { click: () => { loadScenarios(); loadList(); } } }, "Refresh"),
        h("button", { type: "button", class: "btn primary", dataset: { key: "start-new" }, on: { click: () => openStart(null) } }, icon("sessions"), "Start session"))),
    notice, copied,
    h("section", { "aria-label": "Summary" }, kpiEl),
    h("section", { "aria-labelledby": "h-live" },
      h("div", { class: "section-head" }, h("h2", { id: "h-live", tabindex: "-1", text: "Live sessions" }), ttlNote),
      h("div", { class: "panel flush" }, liveFrame,
        h("table", { class: "stack live" },
          h("caption", { class: "visually-hidden", text: "Live sessions: state, deduplicated alerts, expiry and actions" }),
          h("thead", {}, h("tr", {}, h("th", { text: "Session" }), h("th", { class: "ss-wide", text: "Model" }), h("th", { class: "ss-state", text: "State" }),
            h("th", { class: "n" }, tip("Alerts", "Alerts after the server's adapter deduplicated the raw log lines it read; the subline gives those raw lines.", { cls: "muted" })),
            h("th", { text: "Expires" }), h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Actions" })))),
          live))),
    h("section", { "aria-labelledby": "h-scen" },
      h("div", { class: "section-head" }, h("h2", { id: "h-scen", text: "Verified scenarios" }),
        h("span", { class: "muted small", text: "Line counts are the raw-data manifest's records; files are re-hashed before every read" })),
      scenFrame, cards),
    h("section", { "aria-labelledby": "h-ended" }, endedHead, endedBody)));

  // ---------- header and summary ----------
  function renderHeader() {
    const s = ctx.status;
    replace(sub, !s ? "Server status unknown"
      : s.raw_data_manifest?.ok
        ? ["Instance ", h("span", { class: "mono", text: s.instance_id }), " · raw-data manifest ",
           h("span", { class: "mono", title: s.raw_data_manifest.manifest_sha256, text: shortHash(s.raw_data_manifest.manifest_sha256, 8) }), " loaded at server start"]
        : "Raw-data manifest not loaded: data endpoints are unavailable");
    stamp.textContent = st.listAt ? `Updated ${utc(st.listAt / 1000).slice(11, 19)} UTC` : "";
    const lost = st.list ? lostRows(loadRecipes(), ctx.status?.instance_id, knownIds()) : [];
    const v = summary(st.list, st.scenarios, lost);
    const tile = (key, label, ready, value, unit, subText) => h("div", { class: "kpi", dataset: { kpi: key } },
      h("p", { class: "kpi-label", text: label }),
      ready ? [h("p", { class: `kpi-value${value === MISSING ? " is-missing" : ""}` }, value, unit && h("small", { text: ` ${unit}` })), h("p", { class: "kpi-sub", text: subText })]
        : (st.listErr && key !== "scenarios") || (st.scenErr && key === "scenarios") ? [h("p", { class: "kpi-value is-missing", text: MISSING }), h("p", { class: "kpi-sub", text: "Unavailable" })]
        : [bar("50%"), bar("80%")]);
    const ends = Object.entries(v.byEnd).map(([k, n]) => `${n} ${k}`);
    replace(kpiEl,
      tile("live", "Live sessions", v.live !== null, int(v.live), null, stateBreakdown(v.byState).replace("None held", "None running")),
      tile("ended", "Ended", v.ended !== null, int(v.ended + v.lost), null,
        [...ends, v.lost && `${v.lost} lost on restart`].filter(Boolean).join(" · ") || "None the server still lists"),
      tile("scenarios", "Scenarios ready to start", v.scenarios !== null, int(v.startable), `of ${int(v.scenarios)}`,
        v.startable === v.scenarios ? "Every file present on disk" : `${v.scenarios - v.startable} with a missing file`),
      tile("ttl", "Idle expiry", v.live !== null, v.ttl ?? MISSING, null,
        v.ttl ? "After the last request naming a session" : "Read from a live session's times"));
    ttlNote.textContent = v.ttl ? `A ready or failed session ends ${v.ttl} after the last request naming it` : "A ready or failed session ends after a period without requests naming it";
  }

  function say(text) { replace(notice, text ? h("p", { class: "notice info", role: "status", text }) : null); }
  const knownIds = () => new Set([...(st.list?.sessions ?? []).map((s) => s.session_id), ...(st.list?.tombstones ?? []).map((t) => t.session_id)]);

  // ---------- verified scenarios (cards) ----------
  function renderScenarios(fallback) { keepFocus([scenFrame, cards], drawScenarios, fallback); }

  function drawScenarios() {
    replace(scenFrame, st.scenErr && h("div", { class: "panel flush" }, errorFrame(st.scenErr, { retry: { label: "Retry", run: loadScenarios } })));
    if (!st.scenarios) return replace(cards, st.scenErr ? [] : Array.from({ length: 8 }, () =>
      h("div", { class: "scen-card skel", "aria-hidden": "true" }, bar("45%"), bar("80%"), bar("70%"), bar("35%"))));
    const rows = scenarioRows(st.scenarios);
    if (!rows.length) return replace(cards, h("div", { class: "empty", text: "No scenarios in the trusted manifest." }));
    const liveBy = new Map();
    for (const v of st.list?.sessions ?? []) liveBy.set(v.recipe?.scenario, [...(liveBy.get(v.recipe?.scenario) ?? []), v.state]);
    replace(cards, rows.map((r) => {
      const ok = r.present === r.total, running = liveBy.get(r.scenario);
      return h("article", { class: "scen-card", "aria-labelledby": `sc-${r.scenario}` },
        h("div", { class: "scen-top" }, h("h3", { id: `sc-${r.scenario}`, text: r.scenario }),
          ok ? h("span", { class: "scen-files" }, icon("check"), `${r.present}/${r.total} files`)
            : h("span", { class: "pill neg", text: `${r.present} of ${r.total} present` })),
        h("dl", { class: "scen-lines" },
          h("div", {}, h("dt", { text: "Wazuh raw lines" }), h("dd", { class: "num", text: r.wazuhLines })),
          h("div", {}, h("dt", { text: "AMiner raw lines" }), h("dd", { class: "num", text: r.aminerLines }))),
        h("div", { class: "scen-hash" }, h("span", { class: "muted small", text: "Wazuh SHA-256" }),
          h("span", { class: "mono xs", title: r.wazuhSha ?? "", text: r.wazuhShaShort }),
          r.wazuhSha && h("button", { type: "button", class: "btn small ghost", "aria-label": `Copy Wazuh SHA-256 of ${r.scenario}`, dataset: { key: `copy:${r.scenario}` },
                                      on: { click: () => copy(`${r.scenario} Wazuh SHA-256`, r.wazuhSha) } }, "Copy")),
        h("div", { class: "scen-foot" },
          h("span", { class: "muted small", text: running ? `${running.length} live · ${running.join(", ")}` : "No live session" }),
          h("button", { class: "btn small", type: "button", "aria-haspopup": "dialog", dataset: { key: `start:${r.scenario}` },
                        "aria-label": `Start a ${r.scenario} session`, on: { click: () => openStart(r.scenario) } }, "Start")));
    }));
  }

  function copy(label, value) {
    const done = (ok) => { copied.textContent = ok ? `Copied ${label}` : `Copy failed for ${label}`; };
    navigator.clipboard?.writeText(value).then(() => done(true), () => done(false)) ?? done(false);
  }

  // ---------- start dialog (G9): same choices, warnings and error frame as the inline form it replaces ----------
  function openStart(scenario) {
    const rows = scenarioRows(st.scenarios);
    const form = { scenario: scenario ?? rows[0]?.scenario ?? null, model: "held_out", on_error: "raise", err: null, busy: false };
    const m = modal({ title: "Start a session", cls: "start-dialog",
      intro: "The server re-hashes the scenario's three files against the trusted manifest, reads them while hashing every byte, and checks them again. The session becomes ready only if every hash, size and line count matches.",
      returnTo: () => cards.querySelector(`[data-key="start:${CSS.escape(form.scenario ?? "")}"]`) ?? root.querySelector('[data-key="start-new"]'),
      onClose: () => { st.dlg = null; } });
    const pick = rows.length ? selectMenu({ label: "Scenario", value: form.scenario,
      options: rows.map((r) => ({ value: r.scenario, label: r.scenario })), onChange: (v) => { form.scenario = v; draw(); } }) : null;
    const fields = h("div");
    const submit = h("button", { class: "btn primary", type: "button", dataset: { key: "submit" }, on: { click: () => start() } }, "Start session");
    const wrap = h("div", { class: "start-form" },
      h("div", { class: "sd-field" }, h("span", { class: "sd-label", text: "Scenario" }), pick ? pick.el : h("p", { class: "muted", text: "Scenarios have not loaded." })),
      fields,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "btn", on: { click: () => m.close() } }, "Cancel"), submit));
    m.body.append(wrap);
    st.dlg = { draw: () => draw() };

    function seg(label, key, options, help) {
      return h("div", { class: "sd-field" }, h("span", { class: "sd-label", id: `sd-${key}`, text: label }),
        h("div", { class: "segmented", role: "group", "aria-labelledby": `sd-${key}` },
          options.map(([value, text]) => h("button", { type: "button", "aria-pressed": String(form[key] === value), dataset: { key: `${key}:${value}` },
            on: { click: () => { form[key] = value; draw(); } } }, text))),
        h("p", { class: `sd-help${help.warn ? " warn" : ""}`, text: help.text }));
    }
    function draw() {
      keepFocus([fields], () => {
        const r = rows.find((x) => x.scenario === form.scenario);
        replace(fields,
          r && h("p", { class: "sd-facts num", text: `${r.wazuhLines} Wazuh · ${r.aminerLines} AMiner raw lines · ${r.present} of ${r.total} files present` }),
          seg("Model", "model", [["held_out", "Held-out (default)"], ["final", "Final: in-sample"]],
            form.model === "final"
              ? { warn: true, text: "The final model was trained on all eight scenarios, including this one: every prediction will be in-sample and flagged as such." }
              : { text: "The leave-one-scenario-out model that never saw this scenario." }),
          seg("Malformed raw lines", "on_error", [["raise", "Stop (default)"], ["skip", "Skip and report"]],
            form.on_error === "skip"
              ? { warn: true, text: "Skipped records are reported; skipping a Suricata alert can leave its fast.log mirror unpaired." }
              : { text: "A malformed line fails ingestion; nothing is kept." }),
          form.err && errorFrame(form.err));
      });
      submit.disabled = !form.scenario;
      submit.setAttribute("aria-busy", String(form.busy));
    }
    async function start() {
      if (form.busy || !form.scenario) return;
      form.busy = true; form.err = null; draw();
      const r = await api.createSession({ scenario: form.scenario, model: form.model, on_error: form.on_error });
      form.busy = false;
      if (!st.alive) return;
      if (!r.ok) {                                   // shown in the dialog; if it was closed meanwhile, above the live table
        if (m.dlg.open) { form.err = r; draw(); } else { st.actionErr = r; renderSessions(); }
        return;
      }
      rememberRecipe(r.data);
      m.close();
      say(`Session started for ${form.scenario}: the server is verifying and reading the raw files.`);
      await loadList();
    }
    draw();
    m.open();
  }

  // ---------- live, ended and lost sessions ----------
  function renderSessions() { keepFocus([liveFrame, live, endedHead, ended], drawSessions); }

  function drawSessions() {
    renderHeader();
    if (st.scenarios) renderScenarios();             // the cards name the live sessions of their scenario
    replace(liveFrame, st.listErr && errorFrame(st.listErr, { retry: { label: "Retry", run: loadList } }, st.list && st.listAt),
                       st.actionErr && errorFrame(st.actionErr));
    drawEndedHead();
    if (!st.list) {
      replace(live, st.listErr ? emptyRow(6, "Unavailable until the session list loads.") : loadingRows(6, 2));
      replace(ended, st.listErr ? emptyRow(5, "Unavailable until the session list loads.") : loadingRows(5, 1));
      return;
    }
    const rows = st.list.sessions.map((v) => sessionRow(st.details.get(v.session_id) ?? v, now()));
    replace(live, rows.length ? rows.flatMap(liveRow)
      : h("tr", { class: "empty-row" }, h("td", { colspan: 6 }, h("div", { class: "ss-empty" },
          h("p", { text: "No live sessions." }),
          h("p", { class: "muted small", text: "Start one from a verified scenario: it appears here while the server verifies and reads its files." })))));
    const all = endedRows();
    const shown = st.endedAll ? all : all.slice(0, ENDED_CAP);
    replace(ended, all.length ? [...shown.map(endedRow),
      all.length > ENDED_CAP && h("tr", { class: "more-row" }, h("td", { colspan: 5 },
        h("button", { type: "button", class: "btn small ghost", dataset: { key: "ended-more" }, on: { click: () => { st.endedAll = !st.endedAll; renderSessions(); } } },
          st.endedAll ? `Show the latest ${ENDED_CAP}` : `Show all ${all.length}`)))]
      : emptyRow(5, "No ended sessions in this server instance."));
  }

  function endedRows() {
    if (!st.list) return [];
    const tombs = st.list.tombstones.map(tombstoneRow).reverse();
    const lost = lostRows(loadRecipes(), ctx.status?.instance_id, knownIds());
    return [...lost.map((l) => ({ ...l, state: "lost", ended: "Earlier server instance", reason: "Lost on restart (recipe saved in this browser)", lost: true })), ...tombs];
  }

  function drawEndedHead() {
    const n = endedRows().length;
    replace(endedHead,
      h("h2", { id: "h-ended" }, h("button", { type: "button", class: "ss-disclose", "aria-expanded": String(st.endedOpen), "aria-controls": "ended-body", dataset: { key: "ended-toggle" },
        on: { click: () => { st.endedOpen = !st.endedOpen; renderSessions(); } } }, icon("chevron-down", "ss-chev"), "Ended and lost sessions",
        st.list && h("span", { class: "ss-count", text: int(n) }))),
      h("span", { class: "muted small", text: "The server keeps recently ended sessions for a limited time, not a full history. Reload replays the same verified bytes with the same model." }));
    endedBody.hidden = !st.endedOpen;
  }

  function endedRow(t) {
    return h("tr", {},
      h("td", { class: "lead" }, t.scenario, h("span", { class: "sub mono id", title: t.id, text: shortHash(t.id, 14) })),
      h("td", { "data-label": "Ended" }, h("span", { class: `pill ${END_PILL[t.state] ?? ""}`, text: t.lost ? "lost" : t.state }),
        h("span", { class: "sub num", text: t.ended })),
      h("td", { "data-label": "Reason", text: t.reason }),
      h("td", { "data-label": "Recipe" }, t.recipe ? (t.verified ? h("span", { class: "ss-ok" }, icon("check"), "Hashes saved") : "No saved hashes") : MISSING),
      h("td", { class: "n" }, h("div", { class: "actions" },
        t.recipe && reloadButton(t.recipe, t.verified, t.id),
        t.lost && h("button", { class: "btn small ghost", type: "button", dataset: { key: `forget:${t.id}` }, on: { click: () => { forgetRecipe(t.id); renderSessions(); } } }, "Forget"))));
  }

  function reloadButton(recipe, verified, id) {
    return h("button", { class: "btn small", type: "button", dataset: { key: `reload:${id}` }, title: verified ? "Checks the same file hashes, manifest and model" : "No saved hashes: reloads unverified",
                         on: { click: () => reload(recipe) } }, verified ? "Reload" : "Reload (unverified)");
  }

  function liveRow(r) {
    const open = st.expanded.has(r.id);
    return [
      h("tr", { class: open ? "is-open" : null },
        h("td", { class: "lead" }, r.scenario, h("span", { class: "sub mono id", title: r.id, text: r.id }),
          h("span", { class: "sub ss-narrow", text: r.model })),
        h("td", { class: "ss-wide", "data-label": "Model" }, h("span", { class: "nw", text: r.model }), r.inSample && h("span", { class: "sub", text: "every prediction flagged in-sample" })),
        h("td", { class: "ss-state", "data-label": "State" },
          h("span", { class: `pill ${r.pill}`, text: r.state }),
          r.activeText && h("span", { class: "sub", text: r.activeText }),
          r.error && h("span", { class: "sub", text: `${r.error.code}: ${r.error.message}` })),
        h("td", { class: "n num", "data-label": "Alerts" }, r.alertsN === null ? MISSING : int(r.alertsN),
          r.rawLines !== null && r.alertsN !== null && h("span", { class: "sub", text: `from ${int(r.rawLines)} raw lines` })),
        h("td", { class: "num", "data-label": "Expires" }, r.expiry.at,
          h("span", { class: `sub${r.expiry.soon ? " warn-ink" : ""}`, text: r.expiry.left })),
        h("td", { class: "n" }, h("div", { class: "actions" },
          r.canOpen && h("a", { class: "btn small", href: `#/replay/${r.id}`, dataset: { key: `open:${r.id}` } }, "Open replay"),
          r.state === "ready" && h("button", { class: "btn small ghost ss-int", type: "button", "aria-expanded": String(open), "aria-controls": `int-${r.id}`,
                                              dataset: { key: `integrity:${r.id}` }, on: { click: () => toggleDetail(r.id) } }, "Integrity", icon("chevron-down", "ss-chev")),
          r.state === "failed" && r.recipe && h("button", { class: "btn small", type: "button", dataset: { key: `retry:${r.id}` }, on: { click: () => reload(r.recipe) } },
            r.error?.retryable ? "Retry" : "Start again"),
          h("button", { class: "btn small ghost", type: "button", dataset: { del: r.id, key: `del:${r.id}` }, "aria-label": `Delete the ${r.scenario} session`, on: { click: () => remove(r) } }, "Delete")))),
      open && h("tr", { class: "detail-row" }, h("td", { colspan: 6, id: `int-${r.id}` }, detail(r))),
    ];
  }

  function detail(r) {
    const full = st.details.get(r.id);
    const rep = full?.ingestion ? sessionRow(full).report : null;
    const src = r.bySource;
    const tick = (on, label) => (on ? h("span", { class: "ss-ok" }, icon("check"), h("span", { class: "visually-hidden", text: `${label}: yes` }))
      : h("span", { class: "muted", title: "not applicable to this file", text: MISSING }));
    return h("div", { class: "ss-detail" },
      h("div", { class: "ss-detail-head" },
        h("p", { class: "ss-verdict" }, icon("check"), `${r.verifiedFiles} of ${r.files.length} files verified`),
        h("p", { class: "muted small", text: "Each file was re-hashed against the manifest before the read and checked again while (logs) or after (YAML) it was read." })),
      h("div", { class: "ss-detail-grid" },
        h("dl", { class: "kv" },
          h("dt", { text: "Raw log lines read" }), h("dd", { class: "num", text: int(r.rawLines) }),
          h("dt", { text: "Alerts after de-duplication" }), h("dd", { class: "num", text: r.alerts }),
          h("dt", { text: "By detector" }), h("dd", { class: "num", text: src ? `${int(src.wazuh)} Wazuh · ${int(src.suricata)} Suricata · ${int(src.aminer)} AMiner` : MISSING }),
          h("dt", { text: "Manifest" }), h("dd", { class: "mono", title: r.manifestSha ?? "", text: r.manifest })),
        h("dl", { class: "kv" },
          rep ? [h("dt", { text: "Rejected raw records" }), h("dd", { class: "num", text: rep.rejected }),
                 h("dt", { text: "fast.log mirrors removed / kept unpaired" }), h("dd", { class: "num", text: `${rep.dropped} / ${rep.unpaired}` }),
                 h("dt", { text: "Content duplicates kept" }), h("dd", { class: "num", text: rep.dups })]
            : [h("dt", { text: "Ingestion report" }), h("dd", { class: "muted", text: "Reading the session…" })])),
      h("p", { class: "muted small ss-note", text: "Opening this detail reads the session (GET), which restarts its idle timer." }),
      h("table", { class: "files stack" },
        h("caption", { class: "visually-hidden", text: `Integrity checks of the ${r.scenario} session's files` }),
        h("thead", {}, h("tr", {}, h("th", { text: "File" }), h("th", { text: "SHA-256" }), h("th", { class: "n", text: "Bytes" }),
          h("th", { class: "n", text: "Lines" }), h("th", { class: "c", text: "Before read" }), h("th", { class: "c", text: "While read" }), h("th", { class: "c", text: "After parse" }))),
        h("tbody", {}, r.files.map((f) => h("tr", {},
          h("td", { "data-label": "File", class: "mono", text: f.name }),
          h("td", { class: "mono", "data-label": "SHA-256", title: f.sha256, text: f.shaShort }),
          h("td", { class: "n num", "data-label": "Bytes", text: f.bytes }), h("td", { class: "n num", "data-label": "Lines", text: f.lines }),
          h("td", { class: "c", "data-label": "Before read" }, tick(f.before, "Before read")),
          h("td", { class: "c", "data-label": "While read" }, tick(f.during, "While read")),
          h("td", { class: "c", "data-label": "After parse" }, tick(f.afterParse, "After parse")))))));
  }

  async function toggleDetail(id) {
    if (st.expanded.has(id)) st.expanded.delete(id); else st.expanded.add(id);
    renderSessions();
    if (st.expanded.has(id) && !st.details.get(id)?.ingestion) {
      const r = await api.getSession(id);
      if (r.ok) { st.details.set(id, r.data); rememberRecipe(r.data); }
      renderSessions();
    }
  }

  async function reload(recipe) {
    const r = await api.createSession(reloadBody(recipe));
    st.actionErr = r.ok ? null : r;
    if (r.ok) { rememberRecipe(r.data); say(`Reloading ${recipe.scenario} from its recipe.`); }
    await loadList();
  }

  async function remove(row) {
    const ok = await confirmDialog({ title: `Delete the ${row.scenario} session?`,
      text: `Session ${shortHash(row.id, 14)} ends now and its alerts are released. Its recipe stays, so you can reload it from Ended and lost sessions.`,
      confirmLabel: "Delete session", danger: true,
      returnTo: () => document.querySelector(`[data-del="${CSS.escape(row.id)}"]`) });   // polling may have re-rendered the row
    if (!ok) return;
    const at = [...live.querySelectorAll("[data-del]")].findIndex((b) => b.dataset.del === row.id);
    const r = await api.deleteSession(row.id);
    st.actionErr = r.ok ? null : r;
    if (r.ok) say(`Session for ${row.scenario} ${r.data.state}.`);
    await loadList();
    // the re-render replaced the button: failed → the same row's Delete; deleted → the next row's, else the previous, else the heading.
    // Only when focus was lost with it: never take focus the user moved elsewhere during the request.
    if (document.activeElement !== document.body) return;
    const dels = [...live.querySelectorAll("[data-del]")];
    const same = dels.find((b) => b.dataset.del === row.id);
    (same ?? dels[at] ?? dels[at - 1] ?? dels.at(-1) ?? document.getElementById("h-live")).focus();
  }

  // ---------- loading and polling ----------
  async function loadScenarios() {
    st.scenErr = null; renderScenarios();
    const r = await api.getScenarios();
    if (!st.alive) return;
    if (r.ok) st.scenarios = r.data; else st.scenErr = r;
    renderScenarios(); renderHeader();
  }

  async function loadList() {
    const r = await api.listSessions();
    if (!st.alive) return;
    if (r.ok) {
      st.list = r.data; st.listErr = null; st.listAt = now();
      for (const v of r.data.sessions) rememberRecipe(v);
      for (const t of r.data.tombstones) if (t.recipe) rememberRecipe({ session_id: t.session_id, recipe: t.recipe });
    } else st.listErr = r;
    renderSessions();
    schedule();
  }

  async function pollActive() {
    const active = (st.list?.sessions ?? []).filter((v) => ACTIVE.includes((st.details.get(v.session_id) ?? v).state));
    for (const v of active) {
      const r = await api.getSession(v.session_id);
      if (!st.alive) return;
      if (r.ok) { st.details.set(v.session_id, r.data); rememberRecipe(r.data); }
      else return loadList();                 // server gone or session ended: the list shows the error or the tombstone
    }
    const anyActive = active.length > 0;
    if (anyActive) {
      const done = active.filter((v) => !ACTIVE.includes(st.details.get(v.session_id)?.state));
      if (done.length) return loadList();
      renderSessions();
    }
    return anyActive;
  }

  function schedule() {
    clearTimeout(st.timer);
    if (!st.alive || document.hidden) return;
    const busy = !st.listErr && (st.list?.sessions ?? []).some((v) => ACTIVE.includes((st.details.get(v.session_id) ?? v).state));
    st.timer = setTimeout(async () => { if (busy) { await pollActive(); schedule(); } else loadList(); },
                          busy ? SESSION_POLL_MS : LIST_POLL_MS);
  }

  const onVisible = () => { if (!document.hidden) loadList(); };
  document.addEventListener("visibilitychange", onVisible);
  renderScenarios(); renderSessions();
  loadScenarios(); loadList();

  return {
    onStatus() { renderHeader(); renderSessions(); },
    unmount() { st.alive = false; clearTimeout(st.timer); document.removeEventListener("visibilitychange", onVisible); document.querySelector("dialog.start-dialog")?.close(); },
  };
}
