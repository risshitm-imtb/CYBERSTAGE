// Sessions screen (design §9): "Which verified scenario am I investigating, and is it ready?"
// Blocks, in this order (Phase 5.2, D-S1): live sessions (state, integrity) · scenarios (manifest-verified files, start
// form) · ended and lost sessions (reload from the recipe). Each block renders on its own, and a re-render puts focus
// back on the replacement of the control that had it (keepFocus), so neither polling nor an action loses keyboard focus.
import * as api from "../api.js";
import { LIST_POLL_MS, SESSION_POLL_MS, now } from "../config.js";
import { h, replace } from "../components/dom.js";
import { confirmDialog } from "../components/dialog.js";
import { emptyRow, errorFrame, loadingRows } from "../components/state.js";
import { MISSING, shortHash } from "../model/format.js";
import { ACTIVE, lostRows, reloadBody, scenarioRows, sessionRow, tombstoneRow } from "../model/sessions.js";
import { forgetRecipe, loadRecipes, rememberRecipe } from "../store.js";

export function mount(root, ctx) {
  const st = { scenarios: null, scenErr: null, list: null, listErr: null, form: null, formErr: null,
               expanded: new Set(), details: new Map(), actionErr: null, timer: null, alive: true };

  const live = h("tbody"), ended = h("tbody"), scen = h("tbody");
  const liveFrame = h("div"), endedFrame = h("div"), scenFrame = h("div"), notice = h("div", { "aria-live": "polite" });
  const copied = h("p", { class: "visually-hidden", "aria-live": "polite" });   // as on the Model screen: Copy is announced, not shown
  const sub = h("p", { class: "sub" });
  const side = h("div", { class: "side" });

  replace(root,
    h("div", { class: "title-row" },
      h("div", {}, h("h1", { text: "Sessions" }), sub),
      side),
    notice, copied,
    h("section", { "aria-labelledby": "h-live" },
      h("div", { class: "section-head" }, h("h2", { id: "h-live", tabindex: "-1", text: "Live sessions" }),
        h("span", { class: "muted small", text: "Expire after 1 h without use" })),
      h("div", { class: "panel flush" }, liveFrame,
        h("table", { class: "stack live" },
          h("thead", {}, h("tr", {}, h("th", { text: "Scenario" }), h("th", { text: "Model" }), h("th", { text: "State" }),
            h("th", { class: "hide-tablet", text: "Created · expires" }),
            h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Actions" })))),
          live))),
    h("section", { "aria-labelledby": "h-scen" },
      h("div", { class: "section-head" }, h("h2", { id: "h-scen", text: "Verified scenarios" }),
        h("span", { class: "muted small", text: "Raw files are re-hashed against the trusted manifest before every read" })),
      h("div", { class: "panel flush" }, scenFrame,
        h("table", { class: "stack scen" },
          h("thead", {}, h("tr", {}, h("th", { text: "Scenario" }), h("th", { class: "n", text: "Wazuh lines" }),
            h("th", { class: "n", text: "AMiner lines" }), h("th", { text: "Files" }),
            h("th", { class: "hide-tablet", text: "Wazuh SHA-256" }), h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Action" })))),
          scen))),
    h("section", { "aria-labelledby": "h-ended" },
      h("div", { class: "section-head" }, h("h2", { id: "h-ended", text: "Ended and lost sessions" }),
        h("span", { class: "muted small", text: "Reload replays the same verified bytes with the same model" })),
      h("div", { class: "panel flush" }, endedFrame,
        h("table", { class: "stack" },
          h("thead", {}, h("tr", {}, h("th", { text: "Scenario" }), h("th", { text: "Ended" }), h("th", { text: "Reason" }),
            h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Action" })))),
          ended))));

  // ---------- header ----------
  function renderHeader() {
    const s = ctx.status;
    replace(sub, !s ? "Server status unknown"
      : s.raw_data_manifest?.ok
        ? ["Raw-data manifest ", h("span", { class: "mono", text: shortHash(s.raw_data_manifest.manifest_sha256) }),
           " verified at server start"]
        : "Raw-data manifest not verified: data endpoints are unavailable");
    const n = st.list?.sessions?.length;
    replace(side, s ? h("span", {}, "Instance ", h("span", { class: "mono", text: s.instance_id }), n === undefined ? "" : ` · ${n} live`) : "");   // one text run: the flex gap no longer spaces the dot
  }

  function say(text) { replace(notice, text ? h("p", { class: "notice", text }) : null); }

  // A re-render replaces a block's buttons. If one of them had focus, focus its replacement (same data-key), else
  // `fallback`. Focus the user has moved outside these blocks is never taken.
  function keepFocus(blocks, draw, fallback) {
    const a = document.activeElement, k = blocks.some((b) => b.contains(a)) ? a.dataset.key : null;
    draw();
    if (!k || document.activeElement !== document.body) return;
    const find = (key) => key && blocks.map((b) => b.querySelector(`[data-key="${CSS.escape(key)}"]`)).find(Boolean);
    (find(k) ?? find(fallback))?.focus();
  }

  // ---------- scenarios ----------
  function renderScenarios(fallback) { keepFocus([scenFrame, scen], drawScenarios, fallback); }

  function drawScenarios() {
    replace(scenFrame, st.scenErr && errorFrame(st.scenErr, { retry: { label: "Retry", run: loadScenarios } }));
    if (!st.scenarios) return replace(scen, st.scenErr ? [] : loadingRows(6, 4));
    const rows = scenarioRows(st.scenarios);
    if (!rows.length) return replace(scen, emptyRow(6, "No scenarios in the trusted manifest."));
    replace(scen, rows.flatMap((r) => [
      h("tr", { class: "scen-row" },
        h("td", { class: "lead" }, r.scenario,
          r.present !== r.total && h("span", { class: "pill neg phone-only", text: `${r.present} of ${r.total} present` }),
          h("span", { class: "sub compact mono", title: r.wazuhSha ?? "", text: `Wazuh SHA-256 ${r.wazuhShaShort}` }),
          h("span", { class: "sub num phone-only", title: r.wazuhSha ?? "", text: r.summary })),
        h("td", { class: "n num", "data-label": "Wazuh lines", text: r.wazuhLines }),
        h("td", { class: "n num", "data-label": "AMiner lines", text: r.aminerLines }),
        h("td", { "data-label": "Files" }, r.present === r.total ? `${r.present} of ${r.total} present`
          : h("span", { class: "pill neg", text: `${r.present} of ${r.total} present` })),
        h("td", { class: "hide-tablet" }, h("span", { class: "hash" }, h("span", { class: "mono", title: r.wazuhSha ?? "", text: r.wazuhShaShort }),
          r.wazuhSha && h("button", { type: "button", class: "btn small", "aria-label": `Copy Wazuh SHA-256 of ${r.scenario}`,
                                      on: { click: () => copy(`${r.scenario} Wazuh SHA-256`, r.wazuhSha) } }, "Copy"))),
        h("td", { class: "n" }, h("div", { class: "actions" },
          h("button", { class: "btn small", type: "button", "aria-expanded": String(st.form?.scenario === r.scenario), dataset: { key: `start:${r.scenario}` },
                        on: { click: () => toggleForm(r.scenario) } }, st.form?.scenario === r.scenario ? "Cancel" : "Start")))),
      st.form?.scenario === r.scenario && formRow(r.scenario),
    ]));
  }

  // the Model screen's Copy pattern (D-S3): clipboard write, then a polite announcement of success or failure
  function copy(label, value) {
    const done = (ok) => { copied.textContent = ok ? `Copied ${label}` : `Copy failed for ${label}`; };
    navigator.clipboard?.writeText(value).then(() => done(true), () => done(false)) ?? done(false);
  }

  function seg(label, key, options) {
    return h("div", { class: "field" }, h("span", { class: "muted small", text: label }),
      h("div", { class: "segmented", role: "group", "aria-label": label },
        options.map(([value, text]) => h("button", { type: "button", "aria-pressed": String(st.form[key] === value), dataset: { key: `${key}:${value}` },
          on: { click: () => { st.form[key] = value; renderScenarios(); } } }, text))));
  }

  function formRow(scenario) {
    return h("tr", { class: "form-row" }, h("td", { colspan: 6 },
      h("div", { class: "start-form" },
        seg("Model", "model", [["held_out", "Held-out (default)"], ["final", "Final: in-sample"]]),
        seg("Malformed raw lines", "on_error", [["raise", "Stop (default)"], ["skip", "Skip and report"]]),
        h("button", { class: "btn primary", type: "button", dataset: { key: "submit" }, on: { click: () => start(scenario) } }, "Start session"),
        st.form.model === "final" && h("p", { class: "warn", text: "The final model was trained on all eight scenarios, including this one: every prediction will be in-sample and flagged as such." }),
        st.form.on_error === "skip" && h("p", { class: "warn", text: "Skipped records are reported; skipping a Suricata alert can leave its fast.log mirror unpaired." }),
        st.formErr && errorFrame(st.formErr))));
  }

  function toggleForm(scenario) {
    st.form = st.form?.scenario === scenario ? null : { scenario, model: "held_out", on_error: "raise" };
    st.formErr = null;
    renderScenarios();
  }

  async function start(scenario) {
    const r = await api.createSession({ scenario, model: st.form.model, on_error: st.form.on_error });
    if (!r.ok) { st.formErr = r; return renderScenarios(); }
    rememberRecipe(r.data);
    st.form = null; st.formErr = null;
    say(`Session started for ${scenario}: verifying and reading the raw files.`);
    renderScenarios(`start:${scenario}`);   // the form and its button are gone: focus the row's Start
    await loadList();
  }

  // ---------- live, ended and lost sessions ----------
  function renderSessions() { keepFocus([liveFrame, live, ended], drawSessions); }

  function drawSessions() {
    renderHeader();
    replace(liveFrame, st.listErr && errorFrame(st.listErr, { retry: { label: "Retry", run: loadList } }, st.list && st.listAt),
                       st.actionErr && errorFrame(st.actionErr));
    if (!st.list) {
      replace(live, st.listErr ? [] : loadingRows(5, 2));
      replace(ended, st.listErr ? emptyRow(4, "Unavailable until the session list loads (see above).") : loadingRows(4, 1));
      return;
    }
    const rows = st.list.sessions.map((v) => sessionRow(st.details.get(v.session_id) ?? v, now()));
    replace(live, rows.length ? rows.flatMap(liveRow) : emptyRow(5, "No live sessions. Start one from a verified scenario below."));
    const tombs = st.list.tombstones.map(tombstoneRow).reverse();
    const known = new Set([...st.list.sessions.map((s) => s.session_id), ...tombs.map((t) => t.id)]);
    const lost = lostRows(loadRecipes(), ctx.status?.instance_id, known);
    const endedRows = [
      ...lost.map((l) => h("tr", {}, h("td", { class: "lead", text: l.scenario }),
        h("td", { "data-label": "Ended", text: "Earlier server instance" }),
        h("td", { "data-label": "Reason", text: "Lost on restart (recipe saved in this browser)" }),
        h("td", { class: "n" }, h("div", { class: "actions" },
          reloadButton(l.recipe, l.verified, l.id),
          h("button", { class: "btn small ghost", type: "button", dataset: { key: `forget:${l.id}` }, on: { click: () => { forgetRecipe(l.id); renderSessions(); } } }, "Forget"))))),
      ...tombs.slice(0, 50).map((t) => h("tr", {}, h("td", { class: "lead", text: t.scenario }),
        h("td", { class: "num", "data-label": "Ended", text: `${t.state} · ${t.ended}` }),
        h("td", { "data-label": "Reason", text: t.reason }),
        h("td", { class: "n" }, h("div", { class: "actions" }, t.recipe && reloadButton(t.recipe, t.verified, t.id))))),
    ];
    replace(ended, endedRows.length ? endedRows : emptyRow(4, "No ended sessions."));
  }

  function reloadButton(recipe, verified, id) {
    return h("button", { class: "btn small", type: "button", dataset: { key: `reload:${id}` }, title: verified ? "Checks the same file hashes, manifest and model" : "No saved hashes: reloads unverified",
                         on: { click: () => reload(recipe) } }, verified ? "Reload" : "Reload (unverified)");
  }

  function liveRow(r) {
    const open = st.expanded.has(r.id);
    const stateCell = h("td", { "data-label": "State" },
      h("span", { class: `pill ${r.pill}`, text: r.state }),
      r.activeText && h("span", { class: "sub", text: r.activeText }),
      r.error && h("span", { class: "sub", text: `${r.error.code}: ${r.error.message}` }),
      h("span", { class: "sub compact num" }, h("span", { class: "nw", text: `Created ${r.created}` }), " · ",   // breaks only at the dot
        h("span", { class: "nw", text: `expires ${r.expires}` })));
    return [
      h("tr", {},
        h("td", { class: "lead" }, r.scenario, h("span", { class: "sub mono id", title: r.id, text: r.id })),
        h("td", { "data-label": "Model" }, h("span", { class: "nw", text: r.model }), r.inSample && h("span", { class: "sub", text: "every prediction flagged in-sample" })),
        stateCell,
        h("td", { class: "hide-tablet num dates" }, h("span", { text: r.created }), h("span", { class: "sub", text: `expires ${r.expires}` })),
        h("td", { class: "n" }, h("div", { class: "actions" },
          r.canOpen && h("a", { class: "btn small primary", href: `#/replay/${r.id}`, dataset: { key: `open:${r.id}` } }, "Open replay"),
          r.state === "ready" && h("button", { class: "btn small", type: "button", "aria-expanded": String(open), dataset: { key: `integrity:${r.id}` },
                                              on: { click: () => toggleDetail(r.id) } }, open ? "Hide integrity" : "Integrity"),
          r.state === "failed" && r.recipe && h("button", { class: "btn small", type: "button", dataset: { key: `retry:${r.id}` }, on: { click: () => reload(r.recipe) } },
            r.error?.retryable ? "Retry" : "Start again"),
          h("button", { class: "btn small ghost", type: "button", dataset: { del: r.id, key: `del:${r.id}` }, on: { click: () => remove(r) } }, "Delete")))),
      open && h("tr", { class: "detail-row" }, h("td", { colspan: 5 }, detail(r))),
    ];
  }

  function detail(r) {
    const full = st.details.get(r.id);
    const rep = full ? sessionRow(full).report : null;
    return h("div", {},
      h("dl", { class: "kv" },
        h("dt", { text: "Alerts after de-duplication" }), h("dd", { class: "num", text: r.alerts }),
        h("dt", { text: "Manifest" }), h("dd", { class: "mono", title: r.manifestSha ?? "", text: r.manifest }),
        rep ? [h("dt", { text: "Rejected raw records" }), h("dd", { class: "num", text: rep.rejected }),
               h("dt", { text: "fast.log mirrors removed / kept unpaired" }), h("dd", { class: "num", text: `${rep.dropped} / ${rep.unpaired}` }),
               h("dt", { text: "Content duplicates kept" }), h("dd", { class: "num", text: rep.dups })]
            : [h("dt", { text: "Ingestion report" }), h("dd", { class: "muted", text: "loading…" })]),
      h("table", { class: "files stack" },   // on phones each file reads as a labelled group (5.2, P5)
        h("thead", {}, h("tr", {}, h("th", { text: "File" }), h("th", { text: "SHA-256" }), h("th", { class: "n", text: "Bytes" }),
          h("th", { class: "n", text: "Lines" }), h("th", { text: "Verified" }))),
        h("tbody", {}, r.files.map((f) => h("tr", {},
          h("td", { "data-label": "File", text: f.name }), h("td", { class: "mono", "data-label": "SHA-256", title: f.sha256, text: f.shaShort }),
          h("td", { class: "n num", "data-label": "Bytes", text: f.bytes }), h("td", { class: "n num", "data-label": "Lines", text: f.lines }),
          h("td", { "data-label": "Verified", text: [f.before && "before read", f.during && "during read", f.afterParse && "after parse"].filter(Boolean).join(", ") || MISSING }))))));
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
    const ok = await confirmDialog({ title: `Delete the ${row.scenario} session?`, text: "Its alerts are released; you can reload it from its recipe.",
      confirmLabel: "Delete session", danger: true,
      returnTo: () => document.querySelector(`[data-del="${CSS.escape(row.id)}"]`) });   // polling may have re-rendered the row
    if (!ok) return;
    const at = [...live.querySelectorAll("[data-del]")].findIndex((b) => b.dataset.del === row.id);
    const r = await api.deleteSession(row.id);
    st.actionErr = r.ok ? null : r;
    if (r.ok) say(`Session for ${row.scenario} ${r.data.state}.`);
    await loadList();
    // the re-render replaced the button: failed → the same row's Delete; deleted → the next row's, else the previous, else the heading.
    // Only when focus was lost with it: never take focus the user moved elsewhere (e.g. into a start form) during the request.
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
    renderScenarios();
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
    unmount() { st.alive = false; clearTimeout(st.timer); document.removeEventListener("visibilitychange", onVisible); },
  };
}
