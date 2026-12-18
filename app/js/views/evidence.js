// Phase 10: the Evidence Explorer (#/evidence, #/evidence/sim:<template>, #/evidence/<session id>). Every record of one
// source, filterable, with a detail panel that shows each record's fields and the records it is linked to by the data itself
// (a rule match cites its evidence events; a count bin lies before a prediction's τ). Records come from js/evidence.js:
// generated events and rule matches for a simulation; for a recorded AIT-ADS session, what the API serves (alert counts per
// detector and time bin, the documented reference steps, the predictions the analyst kept). Individual recorded alerts are
// not exposed by the API (plan §2 D1), and the page says so. Bookmarks, important marks and findings go to the source's
// investigation (js/investigations.js, this browser only).
import * as api from "../api.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { radioGroup } from "../components/choice.js";
import { icon } from "../components/icons.js";
import { selectMenu } from "../components/menu.js";
import { techDetails } from "../components/tech.js";
import { titleRow } from "../components/title.js";
import { int, utc } from "../model/format.js";
import { pickBinS } from "../model/activity.js";
import { EMPTY_FILTER, applyFilter, facets, recordedRecords, recordedRelations, refOf, simRecords, simRelations } from "../evidence.js";
import { createInvestigation, latestFor, ops, sameRef, updateInvestigation } from "../investigations.js";
import { lastPrediction } from "../lastprediction.js";
import { judgeSid } from "../judgestate.js";
import { simClock } from "../sim/monitor.js";
import { loadSim, run, shortTitle } from "../sim/state.js";

const SEV = { suspicious: "Suspicious", critical: "Critical" };

export function mount(root, ctx, arg) {
  const st = { alive: true, src: null, rows: [], f: { ...EMPTY_FILTER }, sel: null, scope: "all", limit: 200 };
  const el = {};
  if (!arg) chooser(); else if (arg.startsWith("sim:")) openSim(arg.slice(4)); else openRecorded(arg);
  return { unmount() { st.alive = false; } };

  // ---------- no source: choose one ----------
  async function chooser() {
    replace(root, h("div", { class: "evx" }, head(null, "Choose what to inspect"), h("div", { class: "skeleton", style: "height:200px;border-radius:16px" })));
    const [doc, l] = await Promise.all([loadSim(), api.listSessions()]);
    if (!st.alive) return;
    const ready = l.ok ? l.data.sessions.filter((s) => s.state === "ready") : [];
    replace(root, h("div", { class: "evx" }, head(null, "Choose what to inspect"),
      h("section", { class: "ev-pick", "aria-labelledby": "ev-pick-sim" },
        h("h2", { id: "ev-pick-sim", text: "Simulated exercises" }),
        h("p", { class: "muted", text: "Generated events and the rule matches they raise, in a fictitious lab." }),
        h("div", { class: "row-actions" }, (doc?.templates ?? []).map((t) => h("a", { class: "btn", href: `#/evidence/sim:${t.key}` }, icon("radar"), shortTitle(t))))),
      h("section", { class: "ev-pick", "aria-labelledby": "ev-pick-rec" },
        h("h2", { id: "ev-pick-rec", text: "Recorded AIT-ADS sessions" }),
        h("p", { class: "muted", text: l.ok ? (ready.length ? "Sessions loaded on the server from the verified raw data." : "No session is loaded. Start one from Investigations → Library.") : "The server could not be reached, so recorded sessions cannot be listed." }),
        ready.length ? h("ul", { class: "ev-sessions" }, ready.map((s) => h("li", {},
          h("a", { href: `#/evidence/${s.session_id}`, class: "btn ghost" }, icon("sessions"), h("span", { class: "ev-sc", text: s.recipe?.scenario ?? "session" }),
            h("span", { class: "mono xs", text: s.session_id }))))) : h("a", { class: "btn", href: "#/investigations" }, "Open the library"))));
  }

  function head(kind, title, extra) {
    return h("header", { class: "sim-head ev-head" },
      h("div", { class: "sim-head-t" },
        titleRow(h("h1", { text: "Evidence Explorer" }), kind && h("span", { class: "sim-tag", text: kind === "sim" ? "Simulated exercise" : "Recorded AIT-ADS session" }),
          kind && (kind === "sim" ? "Generated events · transparent rule matches · never sent to the research model" : "Served by the CyberStage API from the verified raw data")),
        h("p", { class: "sim-lead", text: title })),
      extra);
  }

  // ---------- simulation source ----------
  async function openSim(key) {
    replace(root, h("div", { class: "evx" }, head("sim", "Loading the simulation…")));
    const doc = await loadSim();
    if (!st.alive) return;
    const tpl = doc && doc.templates.find((t) => t.key === key);
    if (!tpl) return replace(root, h("div", { class: "evx" }, head(null, "This exercise does not exist."), h("a", { class: "btn", href: "#/evidence" }, "Choose a source")));
    const played = run.key === key && run.t > 0 && run.t < tpl.duration_s;
    st.scope = played ? "played" : "all";
    st.src = { kind: "sim", key: `sim:${key}`, tpl, doc, title: shortTitle(tpl), source: { template: key, title: tpl.title }, played };
    load();
  }
  function load() {
    const s = st.src;
    st.rows = s.kind === "sim" ? simRecords(s.doc, s.tpl, st.scope === "played" ? run.t : Infinity) : recordedRecords(s.data);
    st.sel = st.sel && st.rows.find((r) => r.id === st.sel.id && r.kind === st.sel.kind) || null;
    build();
  }

  // ---------- recorded source ----------
  async function openRecorded(sid) {
    replace(root, h("div", { class: "evx" }, head("rec", "Loading the session…"), h("div", { class: "skeleton", style: "height:300px;border-radius:16px" })));
    const s = await api.getSession(sid);
    if (!st.alive) return;
    if (!s.ok) return replace(root, h("div", { class: "evx" }, head("rec", "This session could not be read."),
      h("div", { class: "frame-error", role: "alert" }, h("strong", { text: s.message ?? "The server did not return the session." }),
        h("p", { text: "Sessions end after a period of inactivity or when the server restarts. Start a new one from the library." })),
      h("a", { class: "btn", href: "#/investigations" }, "Open the library")));
    const d = s.data.data ?? {}, scen = s.data.recipe?.scenario;
    let act = null;
    if (d.alerts) {
      let r = await api.getActivity(sid, pickBinS(d.t_first, d.t_last, 600));
      if (!r.ok && r.code === "invalid_request" && r.details?.min_bin_s) r = await api.getActivity(sid, r.details.min_bin_s);
      act = r.ok ? r.data : null;
    }
    const ref = scen ? await api.getReference(scen) : null;
    if (!st.alive) return;
    const key = sid, inv = latestFor(key);
    const lp = lastPrediction(), kept = (inv?.predictions ?? []).map((p) => p.env);
    const preds = [...kept, ...(lp && lp.env.session_id === sid && !kept.some((e) => e.request_id === lp.env.request_id) ? [lp.env] : [])];
    st.src = { kind: "rec", key, sid, title: scen ?? sid, source: { session_id: sid, scenario: scen ?? null }, session: s.data,
      data: { session: s.data, activity: act, reference: ref?.ok ? ref.data : null, predictions: preds },
      notes: [!act && d.alerts ? "The alert counts could not be loaded." : null, ref && !ref.ok ? "The documented reference steps could not be loaded." : null].filter(Boolean),
      unkept: lp && lp.env.session_id === sid && !kept.some((e) => e.request_id === lp.env.request_id) ? lp.env : null };
    load();
  }

  // ---------- the explorer ----------
  function build() {
    const s = st.src;
    el.list = h("div", { class: "ev-list" }); el.detail = h("aside", { class: "ev-detail", "aria-label": "Selected record", "aria-live": "polite" });
    el.filters = h("div", { class: "ev-filters", role: "group", "aria-label": "Filters" }); el.count = h("p", { class: "muted small ev-count", role: "status" });
    el.say = h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
    const scope = s.kind === "sim" && s.played ? radioGroup({ label: "Which records", value: st.scope, onChange: (v) => { st.scope = v; load(); },
      options: [{ value: "played", label: `Played so far (${simClock(run.t)})` }, { value: "all", label: "Whole exercise" }] }) : null;
    const inv = latestFor(s.key);
    replace(root, h("div", { class: "evx" },
      head(s.kind, s.kind === "sim" ? `Every generated event and rule match of “${s.title}”. Select a record to see its fields and what it is linked to.`
        : `Every record the API serves for the recorded session of scenario ${s.title}. Select a record to see its fields and what it is linked to.`,
        h("div", { class: "sim-head-ctl" },
          inv ? h("a", { class: "btn", href: `#/workspace/${inv.id}`, dataset: { key: "ev-ws" } }, icon("note"), "Open the workspace")
            : h("button", { type: "button", class: "btn", dataset: { key: "ev-ws" }, on: { click: () => { const r = investigation(); if (r.ok) location.hash = `#/workspace/${r.item.id}`; else say(r.reason); } } }, icon("note"), "Start an investigation"),
          s.kind === "sim" && h("a", { class: "btn ghost", href: "#/simulation" }, icon("radar"), "Back to the simulation"))),
      s.kind === "rec" && h("div", { class: "ev-note" }, icon("pulse"),
        h("div", {}, h("p", { class: "ev-note-h", text: "What a recorded session can show here" }),
          h("p", { text: "The API serves alert counts per detector and time bin, not individual alerts, so this page lists those counts. Documented reference steps come from the dataset's labels and are shown for comparison only; the model never sees them. Predictions appear when you kept one in this investigation or made one in this tab." }),
          ...s.notes.map((n) => h("p", { class: "small", text: n })),
          s.unkept && h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn small", dataset: { key: "ev-keep" }, on: { click: () => keep(ops.keepPrediction(s.unkept), "The latest prediction is kept in this investigation.") } }, icon("plus"), "Keep the latest prediction in this investigation")))),
      scope && h("div", { class: "ev-scope" }, h("span", { class: "sim-pick-k", text: "Records" }), scope.el),
      el.filters, el.count, el.say,
      h("div", { class: "ev-main" }, el.list, el.detail)));
    drawFilters(); drawList(); drawDetail();
  }
  function say(t) { if (el.say) el.say.textContent = t; }

  function drawFilters() {
    const fc = facets(st.rows);
    const menu = (k, label, values, fmt = (v) => v) => values.length > 1 || st.f[k] ? h("div", { class: "ev-f" }, h("span", { class: "sim-pick-k", text: label }),
      selectMenu({ label, value: st.f[k], onChange: (v) => { st.f[k] = v; st.limit = 200; drawList(); drawFilters(); },
        options: [{ value: "", label: "All" }, ...values.map((v) => ({ value: v, label: fmt(v) }))] }).el) : null;
    const num = (k, label) => h("label", { class: "ev-f" }, h("span", { class: "sim-pick-k", text: label }),
      h("input", { type: "number", min: "0", step: "1", inputmode: "numeric", class: "input ev-num", value: st.f[k], placeholder: k === "from" ? "0" : "end",
        on: { change: (e) => { st.f[k] = e.target.value === "" ? "" : String(Math.max(0, +e.target.value)); drawList(); } } }));
    keepFocus([el.filters], () => replace(el.filters,
      h("label", { class: "ev-f ev-q" }, h("span", { class: "sim-pick-k", text: "Search" }),
        h("input", { type: "search", class: "input", value: st.f.q, placeholder: "Words, an event id, a path…", on: { input: (e) => { st.f.q = e.target.value; drawList(); } } })),
      menu("stage", st.src.kind === "sim" ? "Scripted stage" : "Documented stage", fc.stage),
      menu("host", "Host", fc.host), menu("detector", "Recorded by", fc.detector),
      st.src.kind === "sim" ? menu("severity", "Severity", fc.severity.length ? ["flagged", ...fc.severity] : [], (v) => (v === "flagged" ? "Any rule match" : SEV[v])) : null,
      menu("type", "Type", fc.type), num("from", "From minute"), num("to", "To minute"),
      Object.values(st.f).some(Boolean) && h("button", { type: "button", class: "btn ghost small ev-clear", on: { click: () => { st.f = { ...EMPTY_FILTER }; drawFilters(); drawList(); } } }, "Clear filters")));
  }

  function drawList() {
    const rows = applyFilter(st.rows, st.f), shown = rows.slice(0, st.limit);
    el.count.textContent = `${int(rows.length)} of ${int(st.rows.length)} records${rows.length > shown.length ? ` · showing the first ${int(shown.length)}` : ""}`;
    const inv = latestFor(st.src.key), marked = (r, list) => (inv?.[list] ?? []).some((b) => sameRef(list === "bookmarks" ? b.ref : b, refOf(r)));
    keepFocus([el.list], () => replace(el.list, rows.length ? h("ol", { class: "ev-rows" }, shown.map((r) =>
      h("li", {}, h("button", { type: "button", class: `ev-row ${r.kind}${r.severity !== "none" ? ` ${r.severity}` : ""}`, "aria-pressed": String(st.sel === r), dataset: { key: `ev:${r.kind}:${r.id}` },
        on: { click: () => { st.sel = r; drawList(); drawDetail(); if (matchMedia("(max-width: 1000px)").matches) el.detail.scrollIntoView({ block: "start" }); } } },
        h("span", { class: "mono xs ev-t", text: r.at }),
        h("span", { class: "ev-w" }, h("span", { class: "ev-title", text: r.title }),
          h("span", { class: "ev-meta" }, h("span", { class: `ev-kind k-${r.kind}`, text: r.origin }), r.detector && h("span", { text: r.detector }),
            r.hostNames.length ? h("span", { text: r.hostNames.join(" → ") }) : null, r.stageName && h("span", { text: r.stageName }))),
        h("span", { class: "ev-flags" }, r.severity !== "none" && h("span", { class: `sev ${r.severity}`, text: SEV[r.severity] }),
          marked(r, "bookmarks") && h("span", { class: "ev-flag", title: "Bookmarked" }, icon("bookmark")), marked(r, "important") && h("span", { class: "ev-flag", title: "Important" }, icon("star"))))))
      ,
      rows.length > shown.length && h("button", { type: "button", class: "btn ev-more", on: { click: () => { st.limit += 200; drawList(); } } }, `Show ${int(Math.min(200, rows.length - shown.length))} more`))
      : h("p", { class: "muted ev-empty", text: st.rows.length ? "No record matches these filters." : "This source has no records yet." })));
  }

  function drawDetail() {
    const r = st.sel;
    if (!r) return replace(el.detail, h("p", { class: "muted ev-hint", text: "Select a record to see what it is, where it came from and what it is linked to." }));
    const inv = latestFor(st.src.key), R = refOf(r);
    const isMarked = (list) => (inv?.[list] ?? []).some((b) => sameRef(list === "bookmarks" ? b.ref : b, R));
    const jump = (x) => h("button", { type: "button", class: "linkish", on: { click: () => { st.sel = x; drawList(); drawDetail(); } } }, `${x.at} · ${x.title}`);
    const rel = st.src.kind === "sim" ? simRelations(st.rows, r) : recordedRelations(st.rows, r);
    const relBlock = st.src.kind === "sim"
      ? [r.kind === "match" && h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: "Evidence this rule match cites" }),
            h("ul", {}, rel.cites.map((x) => h("li", {}, jump(x)))), rel.hosts.length ? h("p", { class: "small muted", text: `Hosts in that evidence: ${rel.hosts.join(", ")}` }) : null),
         r.kind === "event" && h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: "Rule matches citing this event" }),
            rel.citedBy.length ? h("ul", {}, rel.citedBy.map((x) => h("li", {}, jump(x)))) : h("p", { class: "small muted", text: "None. No rule cites this event." })),
         r.kind === "event" && rel.samePair.length ? h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: `Other events between ${r.hostNames.join(" and ")}` }),
            h("p", { class: "small" }, `${int(rel.samePair.length)} in these records. `, h("button", { type: "button", class: "linkish", on: { click: () => { st.f = { ...EMPTY_FILTER, host: r.hostNames[0] }; drawFilters(); drawList(); } } }, `Filter by ${r.hostNames[0]}`))) : null,
         h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: "Scripted step at this time" }),
           h("p", { class: "small", text: r.step ? `${r.step} (${r.stageName}), from the simulation's own script.` : "None: between or outside the scripted steps." }))]
      : [r.kind === "count" && h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: "Predictions this bin was available to" }),
            rel.before.length ? h("ul", {}, rel.before.map((x) => h("li", {}, jump(x)))) : h("p", { class: "small muted", text: "None of the predictions here has its τ after this bin." })),
         r.kind === "prediction" && h("div", { class: "ev-rel" }, h("h3", { class: "jr-k", text: "Alert counts before τ in these records" }),
            h("p", { class: "small", text: `${int(rel.inputs.length)} count records lie wholly before τ. The server reports ${int(r.raw.result?.evidence?.alerts_before_tau)} alerts before τ in total.` }))];
    replace(el.detail,
      h("p", { class: "sim-eyebrow" }, h("span", { class: `ev-kind k-${r.kind}`, text: r.origin }), h("span", { class: "mono xs", text: r.at })),
      h("h2", { class: "ev-d-h", text: r.title }),
      h("p", { text: r.detail }),
      r.kind === "match" && h("p", { class: "small" }, h("strong", { text: "Why it matched: " }), r.why),
      r.kind === "prediction" && h("p", { class: "small" }, "Full answer, reliability and warnings: ", h("a", { href: "#/predict", text: "the Prediction page" }), judgeSid() === st.src.sid ? "" : " (open this session there first)."),
      h("dl", { class: "kv" }, [["Kind", r.origin], ["Time", r.kind === "count" || r.kind === "reference" || r.kind === "prediction" ? utc(r.t) : `${r.at} simulated time`],
        r.detector && ["Recorded by", r.detector], r.hostNames.length && ["Hosts", r.hostNames.join(" → ")], r.severity !== "none" && ["Severity", SEV[r.severity]],
        r.stageName && [st.src.kind === "sim" ? "Scripted stage" : "Documented stage", r.stageName], ["Record id", r.id]]
        .filter(Boolean).map(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])),
      ...relBlock.filter(Boolean),
      techDetails("Technical details: the record as stored", h("pre", { class: "ev-raw" }, h("code", { text: JSON.stringify(r.raw, null, 1) }))),
      h("div", { class: "row-actions ev-actions" },
        h("button", { type: "button", class: "btn small", "aria-pressed": String(isMarked("bookmarks")), dataset: { key: "ev-mark" }, on: { click: () => keep(ops.toggleBookmark(R), isMarked("bookmarks") ? "Bookmark removed." : "Bookmarked in this investigation.") } }, icon("bookmark"), isMarked("bookmarks") ? "Bookmarked" : "Bookmark"),
        h("button", { type: "button", class: "btn small", "aria-pressed": String(isMarked("important")), dataset: { key: "ev-imp" }, on: { click: () => keep(ops.toggleImportant(R), isMarked("important") ? "No longer marked important." : "Marked important.") } }, icon("star"), isMarked("important") ? "Important" : "Mark important")),
      findingForm(inv, R));
  }

  function findingForm(inv, R) {
    const fs = inv?.findings ?? [];
    const text = h("textarea", { class: "input ev-ta", rows: "2", placeholder: "What does this record show? (a new finding, linked to this record)" });
    return h("div", { class: "ev-finding" },
      h("h3", { class: "jr-k", text: "Use as evidence for a finding" }),
      fs.length ? h("ul", { class: "ev-fs" }, fs.map((f) => { const has = (f.evidence ?? []).some((e) => sameRef(e, R));
        return h("li", {}, h("span", { class: "small", text: f.text }), has ? h("span", { class: "muted xs", text: "linked" })
          : h("button", { type: "button", class: "btn small ghost", on: { click: () => keep(ops.linkEvidence(f.id, R), "Linked to the finding.") } }, icon("plus"), "Link")); })) : null,
      text, h("button", { type: "button", class: "btn small", dataset: { key: "ev-add-f" }, on: { click: () => { const t = text.value.trim(); if (!t) return say("Write the finding first."); keep(ops.addFinding(t, [R]), "Finding added with this record as its evidence."); } } }, icon("plus"), "Add finding"));
  }

  function investigation() {
    const s = st.src, have = latestFor(s.key);
    if (have) return { ok: true, item: have };
    return createInvestigation({ kind: s.kind === "sim" ? "simulation" : "recorded", source: s.source,
      title: s.kind === "sim" ? `Simulation exercise · ${s.title}` : `Recorded session · ${s.title}` });
  }
  function keep(fn, done) {
    const inv = investigation(), r = inv.ok ? updateInvestigation(inv.item.id, fn) : inv;
    say(r.ok ? done : r.reason);
    // the kept prediction is already among the records (it was the latest of this tab); only the offer goes away
    if (r.ok && st.src.unkept && r.item.predictions.some((p) => p.env.request_id === st.src.unkept.request_id)) { st.src.unkept = null; build(); return; }
    drawList(); drawDetail();
  }
}
