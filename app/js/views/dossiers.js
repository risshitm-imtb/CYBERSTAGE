// Phase 10: Incident Dossiers (#/dossiers, #/dossiers/new:<investigation id>[:executive|technical], #/dossiers/<dossier id>).
// List, create (choose an investigation and a style, preview), save, reopen, edit the notes and conclusion, delete, and
// print or save as PDF through the browser's own print dialog (print CSS shows only the document). The dossier content is
// built by js/dossier/build.js from the investigation and its source's records; for a recorded session the page reads the
// same API endpoints the other pages use (session, activity, reference) and nothing else. Saved in this browser only.
import * as api from "../api.js";
import { h, replace } from "../components/dom.js";
import { radioGroup } from "../components/choice.js";
import { confirmDialog } from "../components/dialog.js";
import { icon } from "../components/icons.js";
import { pickBinS } from "../model/activity.js";
import { KIND_TITLE, STYLES, buildRecordedDossier, buildSimulationDossier, visibleBlocks } from "../dossier/build.js";
import { deleteDossier, exportDossiers, getDossier, importDossiers, listDossiers, newDossierId, saveDossier, updateDossier } from "../dossiers.js";
import { getInvestigation, listInvestigations } from "../investigations.js";
import { loadSim } from "../sim/state.js";
import { download, sourceLabel, when } from "./workspace.js";

const STATUS = { unavailable: "Unavailable", "not-applicable": "Not applicable" };

export function mount(root, ctx, arg) {
  const st = { alive: true };
  if (!arg) list();
  else if (arg.startsWith("new:")) { const [, inv, style] = arg.split(":"); create(inv, STYLES[style] ? style : "executive"); }
  else open(arg);
  return { unmount() { st.alive = false; } };

  // ---------- list ----------
  function list() {
    const invs = listInvestigations().sort((a, b) => b.updated - a.updated), saved = listDossiers().sort((a, b) => b.updated - a.updated);
    const say = h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
    const file = h("input", { type: "file", accept: "application/json,.json", hidden: true, "aria-label": "Dossier backup file", dataset: { key: "dos-file" },
      on: { change: async () => {
        const f = file.files?.[0]; if (!f) return;
        const r = importDossiers(await f.text()); file.value = "";
        if (r.ok && r.added) list();                       // redraw with the restored dossiers, then report
        root.querySelector('[data-key="dos-say"]').textContent = r.ok
          ? `${r.added} dossier${r.added === 1 ? "" : "s"} added from the backup${r.skipped ? `; ${r.skipped} already here, left unchanged` : ""}. Existing dossiers are never overwritten.`
          : r.reason;
      } } });
    say.dataset.key = "dos-say";
    replace(root, h("div", { class: "dos" },
      h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
        h("h1", { text: "Incident Dossiers" }),
        h("p", { class: "sim-lead", text: "The final write-up of an investigation: what happened, the evidence, what the model said and what it cannot say. Every dossier states whether it describes recorded research data or a simulated exercise." }))),
      h("section", { class: "inv-sec", "aria-labelledby": "dos-saved-h" },
        h("div", { class: "sim-sec-h" }, h("h2", { id: "dos-saved-h", text: "Saved dossiers" }),
          h("div", { class: "row-actions" },
            h("button", { type: "button", class: "btn small ghost", dataset: { key: "dos-export" }, disabled: !saved.length,
              on: { click: () => download(exportDossiers(), "cyberstage-dossiers.json") } }, icon("download"), "Export backup"),
            h("button", { type: "button", class: "btn small ghost", dataset: { key: "dos-import" }, on: { click: () => file.click() } }, "Import backup"), file)),
        say,
        saved.length ? h("ul", { class: "inv-list" }, saved.map((d) => h("li", { class: "inv-row" },
          h("a", { class: "inv-a", href: `#/dossiers/${d.id}` },
            h("span", { class: `sim-tag${d.doc.kind === "recorded" ? " rec" : ""}`, text: KIND_TITLE[d.doc.kind] }),
            h("span", { class: "inv-t", text: d.doc.title }),
            h("span", { class: "inv-m muted small", text: `${STYLES[d.doc.style]} · generated ${when(d.doc.at)}${d.updated !== d.created ? ` · edited ${when(d.updated)}` : ""}` })))))
          : h("p", { class: "muted", text: "No dossier saved in this browser yet." })),
      h("section", { class: "inv-sec", "aria-labelledby": "dos-new-h" },
        h("h2", { id: "dos-new-h", text: "Create a dossier" }),
        invs.length ? h("ul", { class: "inv-list" }, invs.map((x) => h("li", { class: "inv-row dos-new" },
          h("div", { class: "inv-a" }, h("span", { class: `sim-tag${x.kind === "recorded" ? " rec" : ""}`, text: sourceLabel(x) }), h("span", { class: "inv-t", text: x.title }),
            h("span", { class: "inv-m muted small", text: `${x.findings.length} finding${x.findings.length === 1 ? "" : "s"} · updated ${when(x.updated)}` })),
          h("div", { class: "row-actions" },
            h("a", { class: "btn small", href: `#/dossiers/new:${x.id}:executive`, dataset: { key: `dos-exec:${x.id}` } }, icon("dossier"), STYLES.executive),
            h("a", { class: "btn small ghost", href: `#/dossiers/new:${x.id}:technical` }, STYLES.technical)))))
          : h("div", { class: "inv-empty" }, h("p", { text: "A dossier is made from an investigation. Start one by bookmarking or writing a finding in a simulation or a recorded session." }),
            h("div", { class: "row-actions" }, h("a", { class: "btn", href: "#/simulation" }, icon("radar"), "Run a simulated exercise"), h("a", { class: "btn ghost", href: "#/investigations" }, "Open the library"))))));
  }

  // ---------- create: build, preview, save ----------
  async function create(invId, style) {
    const inv = getInvestigation(invId);
    if (!inv) return missing("This investigation is not in this browser.");
    replace(root, h("div", { class: "dos" }, h("h1", { text: "Preparing the dossier…" }), h("div", { class: "skeleton", style: "height:420px;border-radius:16px" })));
    const id = newDossierId(), build = await builder(inv);
    if (!st.alive) return;
    let doc = build(style, id);
    const say = h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
    const page = h("div", { class: "dos-page" });
    const styleSel = radioGroup({ label: "Style", value: style, options: Object.entries(STYLES).map(([value, label]) => ({ value, label })),
      onChange: (v) => { doc = build(v, id); replace(page, render(doc)); history.replaceState(null, "", `#/dossiers/new:${inv.id}:${v}`); } });
    replace(root, h("div", { class: "dos" },
      h("div", { class: "dos-bar no-print" },
        h("div", {}, h("p", { class: "sim-eyebrow" }, h("span", { class: "sim-tag", text: "Preview · not saved" }), h("span", { text: inv.title })),
          h("h1", { class: "dos-bar-h", text: "New dossier" })),
        h("div", { class: "row-actions" }, styleSel.el,
          h("button", { type: "button", class: "btn primary", dataset: { key: "dos-save" }, on: { click: () => {
            const r = saveDossier({ id, doc, investigationId: inv.id });
            if (r.ok) location.hash = `#/dossiers/${r.item.id}`; else say.textContent = r.reason;
          } } }, "Save dossier"),
          h("button", { type: "button", class: "btn", on: { click: () => print() } }, icon("download"), "Print or save as PDF"),
          h("a", { class: "btn ghost", href: `#/workspace/${inv.id}` }, "Back to the workspace"))),
      say, page));
    replace(page, render(doc));
  }

  // the dossier builder for an investigation: a simulation needs the simulation file; a recorded session needs the records
  async function builder(inv) {
    if (inv.kind === "simulation") {
      const doc = await loadSim(), tpl = doc?.templates.find((t) => t.key === inv.source.template);
      if (!tpl) return () => missingDoc(inv, "the simulation file could not be read");
      return (style, id) => buildSimulationDossier({ inv, doc, tpl, style, id });
    }
    const sid = inv.source.session_id, s = await api.getSession(sid);
    let activity = null, reference = null;
    if (s.ok && s.data.data?.alerts) {
      const d = s.data.data;
      let a = await api.getActivity(sid, pickBinS(d.t_first, d.t_last, 600));
      if (!a.ok && a.code === "invalid_request" && a.details?.min_bin_s) a = await api.getActivity(sid, a.details.min_bin_s);
      activity = a.ok ? a.data : null;
    }
    const scen = s.ok ? s.data.recipe?.scenario : inv.source.scenario;
    if (scen) { const r = await api.getReference(scen); reference = r.ok ? r.data : null; }
    const session = s.ok ? s.data : null, predictions = inv.predictions.map((p) => p.env);
    return (style, id) => buildRecordedDossier({ inv, session, activity, reference, predictions, style, id });
  }
  function missingDoc(inv, why) { return { kind: inv.kind, style: "executive", title: inv.title, subtitle: `Unavailable: ${why}.`, at: Date.now(), sections: [], banner: null }; }

  // ---------- open a saved dossier ----------
  function open(id) {
    const d = getDossier(id);
    if (!d) return missing("This dossier is not in this browser.");
    const say = h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
    const notes = h("textarea", { class: "input ws-ta", rows: "3", "aria-label": "Dossier notes", text: d.notes });
    const conclusion = h("textarea", { class: "input ws-ta", rows: "4", "aria-label": "Dossier conclusion", text: d.conclusion || d.doc.sections.find((s) => s.key === "conclusion" && s.status === "ok")?.blocks[0]?.text || "" });
    const page = h("div", { class: "dos-page" }, render(d.doc, d));
    replace(root, h("div", { class: "dos" },
      h("div", { class: "dos-bar no-print" },
        h("div", {}, h("p", { class: "sim-eyebrow" }, h("span", { class: `sim-tag${d.doc.kind === "recorded" ? " rec" : ""}`, text: KIND_TITLE[d.doc.kind] }),
          h("span", { text: `${STYLES[d.doc.style]} · saved ${when(d.created)}` })), h("h1", { class: "dos-bar-h", text: d.doc.title })),
        h("div", { class: "row-actions" },
          h("button", { type: "button", class: "btn primary", dataset: { key: "dos-print" }, on: { click: () => print() } }, icon("download"), "Print or save as PDF"),
          h("a", { class: "btn ghost", href: "#/dossiers" }, "All dossiers"))),
      h("details", { class: "dos-editor no-print" },
        h("summary", {}, icon("note"), h("span", { text: "Edit the notes and conclusion" })),
        h("div", { class: "dos-ed-b" },
          h("p", { class: "small muted", text: "Everything else is the snapshot generated from the investigation and its records, and is not editable." }),
          h("label", { class: "ev-f" }, h("span", { class: "sim-pick-k", text: "Notes added to the dossier" }), notes),
          h("label", { class: "ev-f" }, h("span", { class: "sim-pick-k", text: "Conclusion" }), conclusion),
          h("div", { class: "row-actions" },
            h("button", { type: "button", class: "btn small primary", dataset: { key: "dos-upd" }, on: { click: () => {
              const r = updateDossier(d.id, { notes: notes.value.trim(), conclusion: conclusion.value.trim() });
              say.textContent = r.ok ? "Saved." : r.reason;
              if (r.ok) { Object.assign(d, r.item); replace(page, render(d.doc, d)); }
            } } }, "Save changes"),
            h("button", { type: "button", class: "btn small danger", on: { click: async () => {
              if (!(await confirmDialog({ title: "Delete this dossier?", text: `“${d.doc.title}” is removed from this browser. The investigation is kept.`, confirmLabel: "Delete", danger: true }))) return;
              const r = deleteDossier(d.id); if (r.ok) location.hash = "#/dossiers"; else say.textContent = r.reason;
            } } }, "Delete dossier")))),
      say, page));
  }

  function missing(text) {
    replace(root, h("div", { class: "dos" }, h("h1", { text: "Incident Dossiers" }),
      h("div", { class: "frame-error", role: "alert" }, h("strong", { text }), h("p", { text: "Dossiers and investigations are kept in the browser that created them." })),
      h("a", { class: "btn", href: "#/dossiers" }, "All dossiers")));
  }
}

// ---------- the document ----------
// Phase 10.1: the simulation timeline as a bar of numbered steps, drawn only from the section's own table rows (Start, End);
// nothing is drawn when any row does not parse. Decorative for assistive technology: the table carries the same facts.
const clockS = (t) => { const m = /^(\d+):(\d\d):(\d\d)$/.exec(t ?? ""); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null; };
// pure: [{n, left, width}] in percent of the last step's end, or null when any row is not a clean Start ≤ End pair
export function timelineSpans(rows) {
  const spans = rows.map((r) => [clockS(r[0]), clockS(r[1])]);
  if (!spans.length || spans.some(([a, b]) => a === null || b === null || b < a)) return null;
  const end = Math.max(...spans.map((x) => x[1])) || 1, pc = (v) => +((100 * v) / end).toFixed(2);
  return spans.map(([a, b], i) => ({ n: i + 1, left: pc(a), width: pc(Math.max(b - a, end * 0.012)) }));
}
export function timelineFigure(rows) {
  const spans = timelineSpans(rows);
  if (!spans) return null;
  return h("figure", { class: "dos-tlg", "aria-hidden": "true" },
    h("div", { class: "dos-tlg-track" }, spans.map((x) => h("span", { class: "dos-tlg-s", style: `left:${x.left}%;width:${x.width}%`, text: String(x.n) }))),
    h("figcaption", { class: "dos-tlg-c" }, h("span", { text: "00:00:00" }), h("span", { text: "Scripted steps across simulated time, numbered as in the table below" }), h("span", { text: rows.at(-1)[1] })));
}

// edits: a saved dossier's {notes, conclusion}; they replace the conclusion and add to the notes, and say so
export function render(doc, edits = null) {
  const style = doc.style, secs = doc.sections.map((s) => {
    if (!edits) return s;
    if (s.key === "conclusion" && edits.conclusion) return { ...s, status: "ok", blocks: [{ t: "p", text: edits.conclusion }, { t: "p", text: "Edited after the dossier was generated.", tech: true }] };
    if (s.key === "notes" && edits.notes) return { ...s, status: "ok", blocks: [...(s.status === "ok" ? s.blocks : []), { t: "p", text: `Added to the dossier: ${edits.notes}` }] };
    return s;
  });
  const block = (b) => b.t === "p" ? h("p", { text: b.text })
    : b.t === "banner" ? h("p", { class: "dos-banner", role: "note", text: b.text })
    : b.t === "list" ? (b.items.length ? h("ul", {}, b.items.map((x) => h("li", { text: x }))) : null)
    : b.t === "kv" ? h("dl", { class: "dos-kv" }, b.rows.map(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })]))
    : b.t === "table" ? (b.rows.length ? h("div", { class: "dos-tw" }, h("table", { class: "dos-t" }, b.caption && h("caption", { text: b.caption }),
        h("thead", {}, h("tr", {}, b.head.map((x) => h("th", { scope: "col", text: x })))), h("tbody", {}, b.rows.map((r) => h("tr", {}, r.map((c) => h("td", { text: c }))))))) : null)
    : null;
  const cover = secs[0];
  return h("article", { class: `dossier-doc ${doc.kind} ${style}`, "aria-label": `${KIND_TITLE[doc.kind]}: ${doc.title}` },
    h("header", { class: "dos-cover" },
      h("p", { class: "dos-kind", text: `${KIND_TITLE[doc.kind]} · ${STYLES[style]}` }),
      h("h1", { class: "dos-title", text: doc.title }),
      doc.subtitle && h("p", { class: "dos-sub", text: doc.subtitle }),
      ...(cover ? visibleBlocks(cover, style).map(block) : []),
      h("nav", { class: "dos-toc", "aria-label": "Contents" }, h("p", { class: "dos-toc-h", text: "Contents" }),
        h("ol", {}, secs.slice(1).map((s) => h("li", {}, s.title, s.status !== "ok" && h("span", { class: "dos-chip", text: STATUS[s.status] })))))),
    secs.slice(1).map((s, i) => h("section", { class: `dos-sec ${s.status}`, "aria-labelledby": `dos-${s.key}` },
      h("h2", { id: `dos-${s.key}` }, h("span", { class: "dos-n", text: `${i + 1}.` }), ` ${s.title}`, s.status !== "ok" && h("span", { class: "dos-chip", text: STATUS[s.status] })),
      s.key === "timeline" && doc.kind === "simulation" ? timelineFigure(s.blocks.find((b) => b.t === "table")?.rows ?? []) : null,
      visibleBlocks(s, style).map(block))),
    h("footer", { class: "dos-foot" }, `${KIND_TITLE[doc.kind]} · ${doc.title} · generated ${new Date(doc.at).toISOString()} by CyberStage${doc.kind === "simulation" ? " · SIMULATED EXERCISE, NOT A REAL INCIDENT" : ""}`));
}
