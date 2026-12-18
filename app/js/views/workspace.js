// Phase 10: the investigation workspace (#/workspace/<investigation id>). One investigation of one source: findings (each
// linked to evidence records), observations (notes), bookmarks, important evidence, open questions, the conclusion, and,
// for a recorded session, the predictions the analyst kept. Everything is kept in this browser (js/investigations.js);
// nothing is sent anywhere. Evidence links open the Evidence Explorer of the source. Deleting asks first.
import { h, keepFocus, replace } from "../components/dom.js";
import { confirmDialog } from "../components/dialog.js";
import { icon } from "../components/icons.js";
import { techDetails } from "../components/tech.js";
import { titleRow } from "../components/title.js";
import { utc } from "../model/format.js";
import { STAGE_NAME } from "../model/judge.js";
import { deleteInvestigation, exportBackup, getInvestigation, listInvestigations, ops, sourceKey, updateInvestigation } from "../investigations.js";

export const when = (ms) => (ms ? utc(ms / 1000).slice(0, 16) + " UTC" : "—");
export const sourceLabel = (x) => (x.kind === "simulation" ? "Simulated exercise" : "Recorded AIT-ADS session");
export const evidenceHref = (x) => `#/evidence/${sourceKey(x.source)}`;

export function mount(root, ctx, arg) {
  const st = { alive: true };
  const el = {};
  const onChange = () => { if (st.alive) draw(); };
  addEventListener("investigations", onChange);
  if (!arg) chooser(); else draw();
  return { unmount() { st.alive = false; removeEventListener("investigations", onChange); } };

  function chooser() {
    const all = listInvestigations().sort((a, b) => b.updated - a.updated);
    replace(root, h("div", { class: "ws" },
      h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" }, h("h1", { text: "Workspace" }),
        h("p", { class: "sim-lead", text: "Notes, findings, open questions and a conclusion for one investigation. Choose one, or start from a simulation or a recorded session." }))),
      all.length ? h("ul", { class: "inv-list" }, all.map((x) => invRow(x))) : h("div", { class: "ws-empty" },
        h("p", { text: "No investigation yet in this browser." }),
        h("div", { class: "row-actions" }, h("a", { class: "btn primary", href: "#/simulation" }, icon("radar"), "Run a simulated exercise"), h("a", { class: "btn", href: "#/investigations" }, "Open the library")))));
  }

  function draw() {
    if (!arg) return chooser();
    const x = getInvestigation(arg);
    if (!x) return replace(root, h("div", { class: "ws" }, h("h1", { text: "Workspace" }),
      h("div", { class: "frame-error", role: "alert" }, h("strong", { text: "This investigation is not in this browser" }),
        h("p", { text: "Investigations are kept in the browser that created them. It may have been deleted, or created in another browser." })),
      h("a", { class: "btn", href: "#/workspace" }, "All investigations")));
    // a redraw (after any change) keeps what is typed but not yet saved in the other boxes
    const typed = new Map([...root.querySelectorAll("textarea[aria-label]")].map((t) => [t.getAttribute("aria-label"), t.value]));
    el.say ??= h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
    const upd = (fn, done) => { const r = updateInvestigation(x.id, fn); el.say.textContent = r.ok ? done : r.reason; };
    const add = (placeholder, key, fn, done, rows = 2) => {
      const t = h("textarea", { class: "input ws-ta", rows: String(rows), placeholder, "aria-label": placeholder, text: typed.get(placeholder) ?? "" });
      return h("div", { class: "ws-add" }, t, h("button", { type: "button", class: "btn small", dataset: { key }, on: { click: () => { const v = t.value.trim(); if (!v) { el.say.textContent = "Write something first."; t.focus(); return; } t.value = ""; upd(fn(v), done); } } }, icon("plus"), "Add"));
    };
    const del = (list, id, what) => h("button", { type: "button", class: "btn small ghost ws-del", "aria-label": `Remove ${what}`, title: `Remove ${what}`, on: { click: () => upd(ops.remove(list, id), `${what[0].toUpperCase()}${what.slice(1)} removed.`) } }, icon("close"));
    const refLink = (r) => h("a", { class: "ws-ref", href: evidenceHref(x), title: r.label }, h("span", { class: `ev-kind k-${r.type}`, text: r.type }), h("span", { text: r.label }));
    const conclusion = h("textarea", { class: "input ws-ta", rows: "4", placeholder: "What happened, how you know, and what remains uncertain.", "aria-label": "Conclusion", text: typed.get("Conclusion") ?? x.conclusion });
    const title = h("input", { class: "input ws-title-in", value: x.title, "aria-label": "Investigation title" });

    keepFocus([root], () => replace(root, h("div", { class: "ws" },
      h("header", { class: "sim-head" },
        h("div", { class: "sim-head-t" },
          titleRow(h("h1", { text: x.title }), h("span", { class: "sim-tag", text: sourceLabel(x) }), `Kept in this browser · updated ${when(x.updated)}`),
          h("p", { class: "sim-lead", text: x.kind === "simulation"
            ? "An exercise on generated events. Findings here describe a simulation, never a real incident."
            : `Recorded AIT-ADS session ${x.source.session_id}${x.source.scenario ? ` (scenario ${x.source.scenario})` : ""}. Evidence links open the records the API serves.` })),
        h("div", { class: "sim-head-ctl" },
          h("a", { class: "btn", href: evidenceHref(x) }, icon("eye"), "Evidence Explorer"),
          h("a", { class: "btn primary", href: `#/dossiers/new:${x.id}`, dataset: { key: "ws-dossier" } }, icon("dossier"), "Create a dossier"))),
      el.say,
      h("div", { class: "ws-grid" },
        h("section", { class: "ws-sec ws-findings", "aria-labelledby": "ws-f-h" },
          h("h2", { id: "ws-f-h", text: "Findings" }),
          h("p", { class: "muted small", text: "A finding is a statement backed by records. Link evidence from the Evidence Explorer." }),
          x.findings.length ? h("ol", { class: "ws-items" }, x.findings.map((f) => h("li", { class: "ws-item" },
            h("div", { class: "ws-item-b" }, h("p", { text: f.text }),
              (f.evidence ?? []).length ? h("ul", { class: "ws-refs" }, f.evidence.map((r) => h("li", {}, refLink(r))))
                : h("p", { class: "ws-warn small", text: "No evidence linked yet: a dossier marks this finding as unsupported." }),
              h("p", { class: "muted xs", text: when(f.at) })), del("findings", f.id, "finding")))) : h("p", { class: "muted", text: "No findings yet." }),
          add("A new finding (link evidence to it in the Evidence Explorer)", "ws-add-f", (v) => ops.addFinding(v, []), "Finding added.")),
        h("section", { class: "ws-sec", "aria-labelledby": "ws-n-h" },
          h("h2", { id: "ws-n-h", text: "Observations" }),
          x.notes.length ? h("ol", { class: "ws-items" }, x.notes.map((n) => h("li", { class: "ws-item" }, h("div", { class: "ws-item-b" }, h("p", { text: n.text }), h("p", { class: "muted xs", text: when(n.at) })), del("notes", n.id, "observation")))) : h("p", { class: "muted", text: "No observations yet." }),
          add("An observation or note", "ws-add-n", (v) => ops.addNote(v), "Observation added.")),
        h("section", { class: "ws-sec", "aria-labelledby": "ws-q-h" },
          h("h2", { id: "ws-q-h", text: "Open questions" }),
          x.questions.length ? h("ol", { class: "ws-items" }, x.questions.map((q) => h("li", { class: `ws-item${q.resolved ? " done" : ""}` },
            h("label", { class: "ws-q" }, h("input", { type: "checkbox", checked: q.resolved, on: { change: () => upd(ops.toggleQuestion(q.id), q.resolved ? "Question reopened." : "Question resolved.") } }), h("span", { text: q.text })),
            del("questions", q.id, "question")))) : h("p", { class: "muted", text: "No open questions." }),
          add("A question still to answer", "ws-add-q", (v) => ops.addQuestion(v), "Question added.", 1)),
        h("section", { class: "ws-sec", "aria-labelledby": "ws-b-h" },
          h("h2", { id: "ws-b-h", text: "Bookmarks and important evidence" }),
          x.important.length ? [h("h3", { class: "jr-k", text: "Important" }), h("ul", { class: "ws-refs" }, x.important.map((r) => h("li", {}, refLink(r))))] : null,
          x.bookmarks.length ? [h("h3", { class: "jr-k", text: "Bookmarked" }), h("ul", { class: "ws-refs" }, x.bookmarks.map((b) => h("li", {}, refLink(b.ref))))] : null,
          !x.important.length && !x.bookmarks.length ? h("p", { class: "muted", text: x.kind === "simulation" ? "Bookmark moments in the simulation or records in the Evidence Explorer." : "Bookmark records in the Evidence Explorer." }) : null),
        x.kind === "recorded" && h("section", { class: "ws-sec", "aria-labelledby": "ws-p-h" },
          h("h2", { id: "ws-p-h", text: "Predictions kept" }),
          x.predictions.length ? h("ul", { class: "ws-refs" }, x.predictions.map(({ env, at }) => h("li", {},
            h("p", { class: "small" }, h("strong", { text: env.result?.status === "ok" ? `${env.result.prediction.next_action} · ${STAGE_NAME[env.result.prediction.next_stage] ?? env.result.prediction.next_stage}` : `No prediction (${env.result?.status})` }),
              ` at τ ${utc(env.result?.tau_epoch)}`), h("p", { class: "muted xs", text: `Model output, exactly as returned (request ${env.request_id}) · kept ${when(at)}` }))))
            : h("p", { class: "muted", text: "None. Make a prediction on the Prediction page, then keep it from the Evidence Explorer." })),
        h("section", { class: "ws-sec ws-conc", "aria-labelledby": "ws-c-h" },
          h("h2", { id: "ws-c-h", text: "Conclusion" }),
          conclusion,
          h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn small primary", dataset: { key: "ws-conc" }, on: { click: () => upd(ops.conclude(conclusion.value.trim()), "Conclusion saved.") } }, "Save conclusion")))),
      techDetails("Technical details: storage, rename, export, delete",
        h("p", { class: "small", text: "Kept in this browser's local storage under nsr.investigations.v1. Clearing site data deletes it; export a backup to keep a copy." }),
        h("div", { class: "row-actions" }, title,
          h("button", { type: "button", class: "btn small", on: { click: () => { const v = title.value.trim(); if (v) upd((y) => { y.title = v; }, "Renamed."); } } }, "Rename")),
        h("div", { class: "row-actions" },
          h("button", { type: "button", class: "btn small", on: { click: () => download(exportBackup(), "cyberstage-investigations.json") } }, icon("download"), "Export all investigations"),
          h("button", { type: "button", class: "btn small danger", dataset: { key: "ws-delete" }, on: { click: async () => {
            const ok = await confirmDialog({ title: "Delete this investigation?", text: `“${x.title}” and its findings, notes and conclusion are removed from this browser. Dossiers already saved are kept.`, confirmLabel: "Delete", danger: true });
            if (!ok) return;
            const r = deleteInvestigation(x.id); if (r.ok) location.hash = "#/investigations"; else el.say.textContent = r.reason;
          } } }, "Delete investigation")),
        h("dl", { class: "kv" }, [["Id", x.id], ["Created", when(x.created)], ["Source", JSON.stringify(x.source)]].map(([k, v]) => [h("dt", { text: k }), h("dd", { class: "mono xs", text: v })]))))));
  }
}

export function invRow(x) {
  const n = (k) => x[k].length;
  return h("li", { class: "inv-row" },
    h("a", { class: "inv-a", href: `#/workspace/${x.id}` },
      h("span", { class: `sim-tag${x.kind === "recorded" ? " rec" : ""}`, text: sourceLabel(x) }),
      h("span", { class: "inv-t", text: x.title }),
      h("span", { class: "inv-m muted small", text: `${n("findings")} finding${n("findings") === 1 ? "" : "s"} · ${n("notes")} observation${n("notes") === 1 ? "" : "s"} · ${n("bookmarks") + n("important")} marked · updated ${when(x.updated)}` })),
    h("a", { class: "btn small ghost", href: evidenceHref(x) }, icon("eye"), "Evidence"));
}

export function download(text, name, type = "application/json") {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
