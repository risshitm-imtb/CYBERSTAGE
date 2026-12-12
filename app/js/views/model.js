// Model screen (design §10): "What model is this, and how reliable has its training procedure been on held-out
// scenarios?" Metadata, the nine reliability tables from GET /model -> reliability, and provenance.
import * as api from "../api.js";
import { now } from "../config.js";
import { h, replace } from "../components/dom.js";
import { errorFrame, loadingRows } from "../components/state.js";
import { tip } from "../components/tip.js";
import { modelScreen, reliabilityTable, tableLabel } from "../model/modelscreen.js";

const COLS = ["Band", "n", "Correct", "Accuracy", "95 % interval", "Scenarios", "Flag"];

export function mount(root) {
  const st = { data: null, err: null, key: "final", alive: true };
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
    const seg = h("div", { class: "segmented wrap", role: "group", "aria-label": "Reliability table" },
      v.reliability.keys.map((k) => h("button", {
        type: "button", "aria-pressed": String(k === st.key), dataset: { key: k },
        on: { click: () => { st.key = k; render(); body.querySelector(`.segmented button[data-key="${CSS.escape(k)}"]`)?.focus(); } },
      }, tableLabel(k))));
    return h("section", { "aria-labelledby": "h-rel" }, head, seg,
      h("p", { class: "kind" }, h("strong", { text: t.final ? "Final model table. " : `Table fold:${t.key.slice(5)}. ` }), t.kind),
      h("div", { class: "band-grid" },               // §18: targets side by side at desktop, stacked below
        t.targets.map((x) => h("div", { class: "band-block" }, h("h3", { text: x.name }), bandTable(x)))),
      h("p", { class: "muted small caption-line", text: v.reliability.caption }));
  }

  function copy(label, value) {
    const done = (ok) => { notice.textContent = ok ? `Copied ${label}` : `Copy failed for ${label}`; };
    navigator.clipboard?.writeText(value).then(() => done(true), () => done(false)) ?? done(false);
  }

  function provenanceSection(v) {
    const rows = v.reliability.available ? v.reliability.provenance : [];
    return h("section", { "aria-labelledby": "h-prov" },
      h("div", { class: "section-head" }, h("h2", { id: "h-prov", text: "Provenance" }),
        h("span", { class: "muted small", text: "SHA-256, first 12 hex characters" })),
      h("div", { class: "panel flush" },
        rows.length ? h("table", { class: "stack prov" },
          h("thead", {}, h("tr", {}, h("th", { text: "File" }), h("th", { text: "SHA-256" }),
            h("th", { class: "n" }, h("span", { class: "visually-hidden", text: "Action" })))),
          h("tbody", {}, rows.map((p) => h("tr", {},
            h("td", { class: "lead", text: p.label }),
            h("td", { "data-label": "SHA-256" }, h("span", { class: "mono", title: p.value, text: p.short })),
            h("td", { class: "n" }, h("button", { type: "button", class: "btn small", "aria-label": `Copy SHA-256 of ${p.label}`,
              on: { click: () => copy(p.label, p.value) } }, "Copy")))))) : null,
        h("dl", { class: "kv prov-kv" },
          v.reliability.available && [h("dt", { text: "Evaluation rows" }), h("dd", { text: v.reliability.source })],
          v.reliability.available && [h("dt", { text: "Built with" }), h("dd", { text: v.reliability.environment })],
          h("dt", { text: "Model card" }), h("dd", {}, h("span", { class: "mono", text: v.modelCard }),
            h("span", { class: "muted", text: " (in the repository; not served by the API)" })))));
  }

  function render() {
    if (!st.data) {
      replace(sub, st.err ? "" : h("span", { class: "skeleton", style: "display:inline-block;height:14px;width:320px" }));
      return replace(body, st.err ? errorFrame(st.err, { retry: { label: "Retry", run: load } })
        : h("div", { class: "panel flush" }, h("table", {}, h("tbody", {}, loadingRows(7, 6)))));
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
