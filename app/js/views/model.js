// Model screen (design §10): "What model is this, and how reliable has its training procedure been on held-out
// scenarios?" Metadata, the nine reliability tables from GET /model -> reliability, and provenance.
import * as api from "../api.js";
import { now } from "../config.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { errorFrame } from "../components/state.js";
import { tip } from "../components/tip.js";
import { modelScreen, reliabilityTable, selectorNote, tableLabel } from "../model/modelscreen.js";

const COLS = ["Band", "n", "Correct", "Accuracy", "95 % interval", "Scenarios", "Flag"];

export function mount(root) {
  const st = { data: null, err: null, key: "final", alive: true, filesOpen: false };   // filesOpen survives re-renders
  const title = h("h1", {}, "Model");
  const sub = h("p", { class: "sub" });
  const body = h("div");
  const notice = h("p", { class: "visually-hidden", "aria-live": "polite" });
  replace(root, h("div", { class: "title-row" }, h("div", {}, title, sub)), body, notice);

  function bandTable(t) {
    return h("div", { class: "panel flush" },
      h("table", { class: "stack bands" },
        h("caption", { class: "visually-hidden", text: `${t.name}: accuracy per vote-share band` }),
        h("thead", {}, h("tr", {}, COLS.map((c, i) => h("th", { class: i && i < 6 ? "n" : null, text: c })))),
        h("tbody", {}, t.rows.map((r) => h("tr", {},
          h("td", { class: "lead", text: r.band }),
          h("td", { class: "n num c-n", "data-label": "n", text: r.n }),
          h("td", { class: "n num c-correct", "data-label": "Correct", text: r.correct }),
          h("td", { class: "n num c-acc", "data-label": "Accuracy", text: r.accuracy }),
          h("td", { class: "n num c-ci", "data-label": "95 % interval", text: r.interval }),
          h("td", { class: "n num c-scen", "data-label": "Scenarios", text: r.scenarios }),
          h("td", { class: "c-flag", "data-label": "Flag" }, r.flags.length
            ? r.flags.map((f) => tip(f.short, f.text, { cls: `pill ${r.warn ? "warn" : ""}` }))
            : h("span", { class: "muted", text: "—" })))))));
  }

  function reliabilitySection(v) {
    const head = h("div", { class: "section-head" }, h("h2", { id: "h-rel", text: "Reliability by vote-share band" }));
    if (!v.reliability.available)
      return h("section", { "aria-labelledby": "h-rel" }, head, h("div", { class: "panel" }, h("p", { text: v.reliability.text })));
    const t = reliabilityTable(st.data.reliability, st.key);
    const note = h("p", { class: "muted small seg-note", id: "seg-note", text: selectorNote(v.reliability.nFolds) });
    const seg = h("div", { class: "segmented wrap", role: "group", "aria-label": "Reliability table", "aria-describedby": "seg-note" },
      v.reliability.keys.map((k) => h("button", {
        type: "button", "aria-pressed": String(k === st.key), dataset: { key: k },
        on: { click: () => { st.key = k; render(); body.querySelector(`.segmented button[data-key="${CSS.escape(k)}"]`)?.focus(); } },
      }, tableLabel(k))));
    return h("section", { "aria-labelledby": "h-rel" }, head, note, seg,
      h("p", { class: "kind" }, h("strong", { text: t.final ? "Final model table. " : `Table fold:${t.key.slice(5)}. ` }), t.kind),
      h("div", { class: "band-grid" },               // §18: targets side by side at desktop, stacked below
        t.targets.map((x) => h("div", { class: "band-block" }, h("h3", { text: x.name }), bandTable(x)))),
      h("p", { class: "muted small caption-line", text: v.reliability.caption }));
  }

  function copy(label, value) {
    const done = (ok) => { notice.textContent = ok ? `Copied ${label}` : `Copy failed for ${label}`; };
    navigator.clipboard?.writeText(value).then(() => done(true), () => done(false)) ?? done(false);
  }

  // quiet: the header row is kept for screen readers but takes no space (the model-file table under the summary)
  function hashTable(rows, quiet) {
    const th = (text, cls) => h("th", { class: cls }, h("span", { class: quiet || !text ? "visually-hidden" : null, text: text || "Action" }));
    return h("table", { class: `stack prov${quiet ? " quiet" : ""}` },
      h("thead", {}, h("tr", {}, th("File"), th("SHA-256"), th(null, "n"))),
      h("tbody", {}, rows.map((p) => h("tr", {},
            h("td", { class: "lead", text: p.label }),
            h("td", { "data-label": "SHA-256" }, h("span", { class: "mono", title: p.value, text: p.short })),
            h("td", { class: "n" }, h("button", { type: "button", class: "btn small", "aria-label": `Copy SHA-256 of ${p.label}`, dataset: { key: `copy:${p.label}` },
              on: { click: () => copy(p.label, p.value) } }, "Copy"))))));
  }

  function provenanceSection(v) {
    const rel = v.reliability.available ? v.reliability : null;
    return h("section", { "aria-labelledby": "h-prov" },
      h("div", { class: "section-head" }, h("h2", { id: "h-prov", text: "Provenance" }),
        h("span", { class: "muted small", text: "SHA-256, first 12 hex characters" })),
      h("div", { class: "panel flush" },
        rel && hashTable(rel.provenance),
        // D-M1: the nine model-file hashes behind a native disclosure (keyboard, screen-reader expanded state); same rows
        rel?.modelFiles.length > 0 && h("details", { class: "model-files", open: st.filesOpen, on: { toggle: (e) => { st.filesOpen = e.target.open; } } },
          h("summary", { dataset: { key: "files" }, text: `Model files (${rel.modelFiles.length})` }),
          hashTable(rel.modelFiles, true)),
        h("dl", { class: "kv prov-kv" },
          rel && [h("dt", { text: "Evaluation rows" }), h("dd", { text: rel.source })],
          rel && [h("dt", { text: "Built with" }), h("dd", { text: rel.environment })],
          rel?.note && [h("dt", { text: "Artifact note" }), h("dd", { class: "note", text: rel.note })],     // D-M3: verbatim
          h("dt", { text: "Model card" }), h("dd", {}, h("span", { class: "mono" }, v.modelCard.split(/(?<=\/)/).map((s, i) => [i ? h("wbr") : null, s])),   // breaks only after "/"
            h("span", { class: "muted", text: " (in the repository; not served by the API)" })))));
  }

  // D-M4: the loading placeholder keeps the loaded screen's frames (headings, panels, the selector track, two band
  // tables) at their loaded sizes, so little moves when the data arrives. Static bars only (D3); hidden from assistive
  // technology, which gets aria-busy on the body instead.
  function skeleton() {
    const bars = (...ws) => ws.map((w) => h("span", { class: "skeleton skel-line", style: `width:${w}` }));
    const head = (text, extra) => h("div", { class: "section-head" }, h("h2", { text }), extra);
    const table = (cls) => h("div", { class: "band-block" }, h("h3", {}, h("span", { class: "skeleton skel-line", style: "width:96px" })),
      h("div", { class: `panel flush skel skel-table ${cls}` }, bars("100%", "92%", "92%", "92%")));
    return h("div", { "aria-hidden": "true" },
      h("section", {}, head("What it predicts"), h("div", { class: "panel scope skel skel-scope" },   // one bar per text line; CSS shows 5 / 6 / 14
        bars("72%", "94%", "58%", "40%", "34%", "62%", "88%", "66%", "90%", "52%", "80%", "70%", "44%", "60%"))),
      h("section", {}, head("Reliability by vote-share band"),
        h("div", { class: "seg-note skel skel-segnote" }, bars("88%", "52%", "84%", "40%")), h("div", { class: "skel-seg" }),
        h("div", { class: "kind skel skel-kind" }, bars("96%", "90%", "30%", "86%", "44%")),
        h("div", { class: "band-grid" }, table("t1"), table("t2")),
        h("div", { class: "caption-line skel skel-cap" }, bars("98%", "96%", "94%", "40%", "92%", "88%", "95%", "36%"))),
      h("section", {}, head("Provenance", h("span", { class: "muted small", text: "SHA-256, first 12 hex characters" })),
        h("div", { class: "panel flush skel skel-prov" }, bars("60%", "60%", "24%", "70%", "50%", "84%"))));
  }

  // a re-render replaces the controls: Retry keeps focus while still failing; after a successful retry focus goes to
  // the pressed table button (keepFocus, Phase 5.2/5.3)
  function render() { keepFocus([body], draw, st.data?.reliability?.available ? st.key : null); }

  function draw() {
    body.setAttribute("aria-busy", String(!st.data && !st.err));
    if (!st.data) {
      replace(sub, st.err ? "" : [h("span", { class: "skeleton skel-line skel-sub", "aria-hidden": "true" }),
        h("span", { class: "skeleton skel-line skel-sub2", "aria-hidden": "true" })]);
      return replace(body, st.err ? errorFrame(st.err, { retry: { label: "Retry", run: load } }) : skeleton());
    }
    const v = modelScreen(st.data);
    replace(title, `Model ${v.title}`);
    replace(sub, v.sub);
    replace(body,
      st.err && errorFrame(st.err, { retry: { label: "Retry", run: load } }, st.at),
      h("section", { "aria-labelledby": "h-scope" },
        h("div", { class: "section-head" }, h("h2", { id: "h-scope", text: "What it predicts" })),
        h("div", { class: "panel scope" },
          h("p", { class: "precondition", text: v.precondition }),
          h("p", { class: "muted", text: v.voteShareNote }),
          h("dl", { class: "kv classes" }, v.classes.map((c) => [
            h("dt", { text: `${c.name} (${c.list.length} classes)` }), h("dd", { text: c.list.join(" · ") })])))),
      reliabilitySection(v),
      provenanceSection(v));
  }

  async function load() {
    const r = await api.getModel();
    if (!st.alive) return;
    if (r.ok) { st.data = r.data; st.err = null; st.at = now(); } else st.err = r;   // the last good data stays visible
    render();
  }

  render();
  load();
  return { unmount() { st.alive = false; }, onStatus() { if (st.err) load(); } };   // retry a failed load on the next status poll
}
