// Model Intelligence (design §10; Phase 6 S6): "What model is this, how was it evaluated, how reliable has its training
// procedure been on held-out scenarios, and which exact files is the server running?" Every number on this screen comes
// from GET /model (and GET /status for which models the server loaded). Research metrics the API does not serve
// (macro-F1, balanced accuracy, per-class and per-scenario results, robustness) are named with the document that reports
// them, never shown. Terms kept apart: model output (tree-vote share), evaluation results (accuracy per band on
// held-out checkpoints), ground truth (the labels those checkpoints were scored against).
import * as api from "../api.js";
import { now } from "../config.js";
import { radioGroup } from "../components/choice.js";
import { h, keepFocus, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { barList, intervalPlot } from "../components/interval.js";
import { errorFrame } from "../components/state.js";
import { tip } from "../components/tip.js";
import { MISSING, shortHash } from "../model/format.js";
import { bandPoints, coverage, foldPoints, modelFamily, modelScreen, modelSet, notServed, reliabilityTable, selectorNote,
  tableLabel } from "../model/modelscreen.js";
import { TARGET_NAME } from "../model/reliability.js";
import { isTechnical, techDetails } from "../components/tech.js";
import { mountChapter } from "./judge.js";

const COLS = ["Band", "n", "Correct", "Accuracy", "95 % interval", "Scenarios", "Flag"];
const COPIED_MS = 1600;

export function mount(root, ctx = {}) {
  // filesOpen / methodOpen survive re-renders; band is the fold comparison's band
  const st = { data: null, err: null, key: "final", band: "high", alive: true, filesOpen: false, methodOpen: false, loadedSig: null };
  const body = h("div", { class: "mi" });
  const notice = h("p", { class: "visually-hidden", "aria-live": "polite" });
  // Phase 10: plain language and a diagram first, then what the latest prediction means (the explain chapter, unchanged),
  // then the complete model intelligence below under Technical details (unchanged; it loads and polls as before).
  const explain = h("div", { class: "mw-explain" });
  // Phase 10.2: the research contribution as a pipeline, each stage in plain words with its technical detail one click
  // away. Facts from src/features/window_features.py, configs/pipeline.yaml, phase3c.yaml, models.yaml (500 trees),
  // src/sequence/samples.py (targets). Nothing here changes or recomputes a result.
  const flow = [
    ["Recorded security activity", "The alerts of a recorded AIT-ADS attack (Wazuh, with Suricata network alerts, and AMiner) up to the moment τ you choose. Nothing after τ is read.",
      "Alerts with a time strictly before τ only (src/features/window_features.py: \"everything is computed from alerts with t < tau only\"). Raw IPs and absolute timestamps are never inputs."],
    ["Feature extraction", "The alerts are counted, not read: how many of each alert type, on which kind of host and from which detector arrived in the last 10 seconds, 1, 5 and 15 minutes, and how recently each type was last seen.",
      "c:w<window>|<alert type>, c:w<window>|R:<host role>, c:w<window>|src:<detector>, c:w<window>|nonempty_bins, secs_since_last_alert (capped at 3600 s), obs:<detector>, and the recency features c:rec|<alert type> = max(0, 7200 − seconds since that type's last alert). Windows 10, 60, 300, 900 s on 10 s bins (configs/pipeline.yaml)."],
    ["Random Forest model", "A random forest of 500 decision trees, trained on recorded attacks. Each tree looks at the counts and votes for what comes next.",
      "Model rf_recency_v1: candidate B_recency (recency_cap_s 7200), selected by nested leave-one-scenario-out validation (configs/phase3c.yaml); n_estimators 500 (configs/models.yaml)."],
    ["Next-action prediction", "The most-voted next documented attack action, for example a web shell upload after a WordPress scan.",
      "Target next_action: the next action of the annotated case-A chain, or END after the last one (src/sequence/samples.py)."],
    ["Next-new-stage prediction", "The next attack stage that differs from the current one, for example from Reconnaissance to Initial access.",
      "Target next_stage: the stage of the first later documented step whose stage differs from the current step's, or END."],
  ];
  const qa = [
    ["What information does the model receive?", "Only counts and timings of the alerts recorded before the moment you choose, for the scenario being replayed."],
    ["How are alert counts used?", "For each alert type the model knows how many arrived in the last 10 seconds, 1 minute, 5 minutes and 15 minutes. A sudden burst and a slow trickle look different."],
    ["How are alert types represented?", "Each alert type is its own column of counts. A type seen in fewer than two of the training attacks is grouped as unknown, so the model does not learn from one-off names."],
    ["How is detector information used?", "Counts are also kept per detector (Wazuh or AMiner) and per kind of host (for example the web server), and the model knows whether each detector has reported anything yet."],
    ["What do recency features mean?", "For each alert type: how recently it was last seen, up to two hours back. They let the model remember earlier steps of the attack that have gone quiet."],
    ["Why does the prediction cutoff matter?", "The model only sees alerts before τ, as an analyst would at that moment. Using later alerts would leak the answer."],
    ["What does next action mean?", "The attacker's next documented step in the dataset's annotations, such as a reverse shell after a web shell upload."],
    ["What does next new stage mean?", "The next phase of the attack that is different from the current phase. It skips over further steps of the same stage."],
    ["What does vote share mean?", "The share of the 500 trees that voted for the answer. It shows agreement between trees. It is not a calibrated probability and not a measure of certainty."],
    ["What can the model not do?", "It does not detect, block or prevent attacks. It knows only the eight recorded attacks of one lab dataset, and it never analyses the simulated exercises."],
  ];
  replace(root, h("div", { class: "mw" },
    h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
      h("h1", { text: "How the model works" }),
      h("p", { class: "sim-lead", text: "CyberStage's research model reads the security alerts of a recorded attack up to a moment you choose and predicts the attacker's next documented step. It does not detect, block or prevent attacks." }))),
    h("ol", { class: "mw-flow mw-flow5", "aria-label": "From recorded security activity to a prediction" }, flow.map(([k, t, tech], i) => h("li", {},
      h("span", { class: "mw-n", "aria-hidden": "true", text: String(i + 1) }), h("p", { class: "mw-k", text: k }), h("p", { class: "mw-t", text: t }),
      techDetails("Technical details", h("p", { class: "small mono-ish", text: tech }))))),
    h("section", { class: "mw-qa", "aria-labelledby": "mw-qa-h" },
      h("h2", { id: "mw-qa-h", text: "The model in ten questions" }),
      h("dl", { class: "mw-qa-l" }, qa.map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))))),
    h("section", { class: "mw-loso", "aria-labelledby": "mw-loso-h" },
      h("h2", { id: "mw-loso-h", text: "How it was evaluated: leave one scenario out" }),
      h("p", { text: "The model is trained on seven attack scenarios and tested on the eighth. This process is repeated until every scenario has been held out once." }),
      h("p", { class: "muted", text: "Why it matters: every score comes from an attack the model had never seen, so it measures how well the model carries over to a new attack instead of how well it remembers a known one. Vocabularies, filters and counts are fitted inside each fold, never on the held-out attack. See Performance for the results; they are reported, not recomputed here." })),
    explain,
    h("details", { class: "tech mw-tech", open: isTechnical() },
      h("summary", {}, icon("layers"), h("span", { text: "Technical details: the model set, validation, reliability and provenance" })),
      h("div", { class: "tech-b" }, body)), notice));
  const chapter = mountChapter(explain, "explain", { heading: "h2" });

  const fact = (label, value, sub) =>
    h("div", { class: "fact" }, h("dt", { text: label }), h("dd", {}, h("span", { class: "fact-v" }, value), sub && h("span", { class: "fact-s" }, sub)));
  const panelHead = (id, title, sub, extra) => h("div", { class: "chart-head mi-head" },
    h("div", {}, h("h2", { id, text: title }), sub && h("p", { class: "muted small", text: sub })), extra);
  const pathText = (p) => p.split(/(?<=\/)/).map((x, i) => [i ? h("wbr") : null, x]);   // a path breaks only after "/"
  const docRef = (path, section) => h("span", { class: "doc-ref" }, h("span", { class: "mono" }, pathText(path)), section && h("span", { class: "muted", text: ` · ${section}` }));

  // ---------- header: identity, the model set, evaluation scope, integrity ----------
  function header(v, d) {
    const rel = d.reliability, cov = rel?.available ? coverage(rel) : null;
    const set = modelSet(d, ctx.status);
    const nLoaded = set.rows.filter((r) => r.loaded).length, known = set.rows.some((r) => r.loaded !== null);
    const nHashes = rel?.available ? Object.keys(rel.model_files_sha256).length + 2 : 0;
    return h("section", { class: "panel inv mi-id", "aria-labelledby": "h-model" },
      h("div", { class: "inv-top" },
        h("div", { class: "inv-id" },
          h("p", { class: "eyebrow", text: "Model intelligence" }),
          h("div", { class: "inv-title" }, h("h2", { id: "h-model", class: "mi-h", text: modelFamily(d.model_id) }),
            h("span", { class: `pill ${d.status === "verified" ? "pos" : "warn"}`, text: d.status })),
          h("p", { class: "sub" }, h("span", { class: "mono", text: d.model_id }), " · training commit ",
            h("span", { class: "mono", title: d.training_commit ?? "", text: v.commit }))),
        h("p", { class: "mi-pre" }, h("strong", { text: "Precondition" }), h("span", { text: v.precondition }))),
      h("dl", { class: "inv-facts" },
        fact("Model set", [h("span", { class: "num strong", text: String(d.models.length) }), " models"],
          `final + ${set.scenarios.length} leave-one-scenario-out folds`),
        fact("Targets", v.classes.map((c, i) => [i ? " · " : "", c.name]),
          v.classes.map((c) => `${c.list.length}`).join(" and ") + " classes, one forest each"),
        fact("Evaluation", cov ? [h("span", { class: "num strong", text: String(cov.total) }), " held-out checkpoints"] : "No reliability artifact",
          cov ? `${cov.rows.length} scenarios · ${cov.fractions.join(", ")} of each step` : null),
        fact("Integrity", nHashes ? [h("span", { class: "num strong", text: String(nHashes) }), " SHA-256 recorded"] : MISSING,
          known ? h("span", { class: nLoaded === set.rows.length ? "ss-ok" : "" }, nLoaded === set.rows.length && icon("check"),
            `${nLoaded} of ${set.rows.length} loaded and hash-checked by the server`) : "Waiting for server status")));
  }

  // ---------- how a prediction is made (the model card's architecture; class counts from the response) ----------
  function architecture(v) {
    const node = (k, t, s, cls = "") => h("li", { class: `arch-n ${cls}`.trim() }, h("span", { class: "arch-k", text: k }),
      h("span", { class: "arch-t", text: t }), s && h("span", { class: "arch-s", text: s }));
    return h("section", { class: "panel span-6 mi-arch", "aria-labelledby": "h-arch" },
      panelHead("h-arch", "How a prediction is made", "One request carries only the cut time τ"),
      h("ol", { class: "arch" },
        node("Input", "IDS alerts before τ", "Only alerts stamped strictly before τ; nothing at or after it"),
        node("Features", "Causal window counts and per-alert-type recency", "No raw IPs, absolute timestamps or future alerts"),
        h("li", { class: "arch-n arch-fork" }, h("span", { class: "arch-k", text: "Random Forest, one per target" }),
          h("span", { class: "arch-two" }, v.classes.map((c) => h("span", { class: "arch-f" },
            h("span", { class: "arch-t", text: c.name }), h("span", { class: "arch-s", text: `${c.list.length} classes` }))))),
        h("li", { class: "arch-n arch-out" }, h("span", { class: "arch-k", text: "Model output" }),
          h("span", { class: "arch-t", text: "Tree-vote share per class" }), h("span", { class: "arch-s" }, tip("Not a probability", v.voteShareNote)))),
      h("p", { class: "muted small mi-vote", text: "The output is a model prediction. It is not ground truth and not an evaluation result: those come from scoring held-out predictions against the annotated attack steps (below)." }),
      h("p", { class: "xs muted mi-src" }, "Configuration: ", docRef(v.modelCard, "Model")));
  }

  // ---------- nested leave-one-scenario-out (reports/phase3c_nested_validation.md §1.2); counts from the response ----------
  function methodology(d, set) {
    const n = set.scenarios.length, rel = d.reliability;
    const step = (i, t, s, inner) => h("li", { class: `nest-s${inner ? " inner" : ""}` }, h("span", { class: "nest-i", text: String(i) }),
      h("span", { class: "nest-b" }, h("span", { class: "nest-t", text: t }), h("span", { class: "nest-d", text: s })));
    return h("section", { class: "panel span-6 mi-nest", "aria-labelledby": "h-nest" },
      panelHead("h-nest", "Nested leave-one-scenario-out validation", "How the feature set was chosen and the held-out predictions made"),
      h("ol", { class: "nest" },
        step(1, "Outer loop", `Each of the ${n} scenarios is locked away once as the test scenario.`),
        step(2, "Inner loop", `On the other ${n - 1}, leave one scenario out again (fit on ${n - 2}, score the left-out one) to choose between two feature sets fixed in advance. Nothing is tuned.`, true),
        step(3, "Outer fit", `The chosen feature set is fit on all ${n - 1} and predicts the locked-away scenario once. These are the ${n} fold models.`),
        step(4, "Evaluation", rel?.available
          ? `Their held-out predictions at ${rel.source.rows_used} checkpoints, scored against the annotated attack steps, are what the reliability tables pool.`
          : "Their held-out predictions are what reliability tables would pool; this model set has none.")),
      h("p", { class: "xs muted mi-src" }, "Method and selection: ", docRef("reports/phase3c_nested_validation.md", "§1.2, §2")));
  }

  // ---------- which data each model saw; which model answers a session ----------
  function modelMatrix(set) {
    const mark = { trained: ["mm-t", "Trained on"], held_out: ["mm-h", "Held out"] };
    return h("section", { class: "panel span-8 mi-set", "aria-labelledby": "h-set" },
      panelHead("h-set", "Model set: training data per model", "Final model versus the fold models; the row of the table selected below is marked"),
      h("div", { class: "mm-scroll", tabindex: "0", role: "region", "aria-label": "Training data per model (scrolls sideways)" },
        h("table", { class: "mm" },
          h("caption", { class: "visually-hidden", text: "For each model, the scenarios it was trained on and the one it never saw" }),
          h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Model" }),
            set.scenarios.map((s) => h("th", { scope: "col", class: "mm-c" }, h("span", { text: s }))),
            h("th", { scope: "col", class: "mm-c", text: "Loaded" }))),
          h("tbody", {}, set.rows.map((r) => h("tr", { class: r.key === st.key ? "is-sel" : null },
            h("th", { scope: "row" }, h("span", { class: "mono", text: r.key }), r.key === st.key && h("span", { class: "visually-hidden", text: " (selected table)" })),
            r.cells.map((c) => h("td", { class: "mm-c" }, h("span", { class: `mm-m ${mark[c][0]}`, "aria-hidden": "true" }),
              h("span", { class: "visually-hidden", text: mark[c][1] }))),
            h("td", { class: "mm-c" }, r.loaded === null ? h("span", { class: "muted", text: "—" })
              : r.loaded ? h("span", { class: "ss-ok" }, icon("check"), h("span", { class: "visually-hidden", text: "Loaded" }))
                : h("span", { class: "pill neg", text: "Not loaded" }))))))),
      h("div", { class: "mm-key muted xs", "aria-hidden": "true" },
        h("span", {}, h("span", { class: "mm-m mm-t" }), "trained on"), h("span", {}, h("span", { class: "mm-m mm-h" }), "held out: never seen")),
      h("dl", { class: "mm-use" },
        h("dt", { text: "Held-out session" }), h("dd", { text: "Replaying scenario X uses fold:X, which never saw X. The default." }),
        h("dt", { text: "Final session" }), h("dd", { text: "Uses the final model, trained on every scenario: each prediction on a dataset scenario is in-sample and flagged." })));
  }

  // ---------- evaluation coverage: checkpoints per scenario ----------
  function coveragePanel(rel) {
    const c = coverage(rel);
    return h("section", { class: "panel span-4 mi-cov", "aria-labelledby": "h-cov" },
      panelHead("h-cov", "Evaluation coverage", `${c.total} held-out checkpoints at ${c.fractions.join(", ")} of each attack step`),
      barList({ label: "Checkpoints per scenario", rows: c.rows.map((r) => ({ label: r.scenario, value: r.n })), max: c.max, unit: "checkpoints" }),
      h("ul", { class: "mi-checks small" },
        h("li", { class: c.verified.folds ? "ss-ok" : "" }, c.verified.folds ? icon("check") : null, c.verified.folds ? "Re-checked against the fold models" : "Not re-checked against the fold models"),
        h("li", { class: c.verified.labels ? "ss-ok" : "" }, c.verified.labels ? icon("check") : null, c.verified.labels ? "Re-checked against the labels" : "Not re-checked against the labels")),
      h("p", { class: "xs muted mi-src" }, "Source: ", docRef(rel.source.path)));
  }

  // ---------- reliability by vote-share band (the selector's table) ----------
  function bandTable(t) {
    return h("div", { class: "mi-tbl" },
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
    const head = panelHead("h-rel", "Reliability by vote-share band", "Evaluation results: how often held-out predictions in each band were correct");
    if (!v.reliability.available)
      return h("section", { class: "panel mi-rel", "aria-labelledby": "h-rel" }, head, h("p", { text: v.reliability.text }));
    const rel = st.data.reliability, t = reliabilityTable(rel, st.key);
    const note = h("p", { class: "muted small seg-note", id: "seg-note", text: selectorNote(v.reliability.nFolds) });
    const seg = h("div", { class: "segmented wrap", role: "group", "aria-label": "Reliability table", "aria-describedby": "seg-note" },
      v.reliability.keys.map((k) => h("button", {
        type: "button", "aria-pressed": String(k === st.key), dataset: { key: k },
        on: { click: () => { st.key = k; render(); body.querySelector(`.segmented button[data-key="${CSS.escape(k)}"]`)?.focus(); } },
      }, tableLabel(k))));
    return h("section", { class: "panel mi-rel", "aria-labelledby": "h-rel" }, head, note, seg,
      h("p", { class: "kind" }, h("strong", { text: t.final ? "Final model table. " : `Table fold:${t.key.slice(5)}. ` }), t.kind),
      h("div", { class: "band-grid" }, t.targets.map((x) => h("div", { class: "band-block" },
        h("h3", { text: x.name }),
        intervalPlot({ label: `${x.name}: accuracy with 95 % interval per vote-share band, table ${t.label}`, rows: bandPoints(rel, t.key, x.target) }),
        bandTable(x)))),
      h("p", { class: "muted small caption-line", text: v.reliability.caption }));
  }

  // ---------- fold comparison: the chosen band across the nine tables ----------
  function foldSection(v) {
    if (!v.reliability.available) return null;
    const rel = st.data.reliability, keys = v.reliability.keys, b = rel.method.bands.find((x) => x.name === st.band) ?? rel.method.bands.at(-1);
    const band = radioGroup({ label: "Vote-share band", describedBy: "fold-note",
      options: rel.method.bands.map((x) => ({ value: x.name, label: `${x.name[0].toUpperCase()}${x.name.slice(1)}` })),
      value: b.name, onChange: (x) => { st.band = x; render(); body.querySelector(`.mi-fold [role=radio][data-value="${CSS.escape(x)}"]`)?.focus(); } });
    return h("section", { class: "panel mi-fold", "aria-labelledby": "h-fold" },
      panelHead("h-fold", "Fold comparison: leaving one scenario out", null, band.el),
      h("p", { class: "muted small mi-lede", id: "fold-note",
        text: `The ${b.name} band in each of the ${keys.length} tables. "All ${rel.tables.final.scenarios.length}" pools every scenario's held-out checkpoints; ` +
          "each other row pools them without one scenario, which shows how much that scenario moves the result. A row is not that fold model's own test score." }),
      h("div", { class: "band-grid" }, rel.method.targets.map((tg) => {
        const pts = foldPoints(rel, keys, tg, b.name), all = pts[0];
        return h("div", { class: "band-block" },
          h("h3", { text: TARGET_NAME[tg] ?? tg }),
          intervalPlot({ label: `${TARGET_NAME[tg] ?? tg}, ${b.name} band: accuracy with 95 % interval in each table`, rows: pts,
            ref: all.empty ? null : { value: all.acc }, selected: st.key, cls: "ip-folds" }),
          !all.empty && h("p", { class: "xs muted ip-legend" }, h("span", { class: "ip-ref-k", "aria-hidden": "true" }),
            `Dashed line: All ${rel.tables.final.scenarios.length}, ${all.acc.toFixed(3)}`));
      })));
  }

  // ---------- research metrics not served by the API; documented limitations ----------
  function researchPanel(d) {
    return h("section", { class: "panel span-7 mi-ns", "aria-labelledby": "h-ns" },
      panelHead("h-ns", "Research results not served by the API", null, h("span", { class: "pill", text: "Not served" })),
      h("p", { class: "small", text: "These evaluation results are reported in the repository. GET /model does not serve them, so this screen does not show or copy any of their values." }),
      h("ul", { class: "ns-list" }, notServed(d).map((x) => h("li", {},
        h("span", { class: "ns-m", text: x.metric }), h("span", { class: "ns-w muted small", text: x.what }),
        h("span", { class: "ns-d" }, x.docs.map(([p, s]) => docRef(p, s)))))));
  }

  function limitsPanel(v, d) {
    const rel = d.reliability, n = modelSet(d, null).scenarios.length;
    const items = [
      `Evaluated only on the ${n} simulated scenarios of one testbed (the AIT Alert Data Set). Its alert types are specific to that testbed's detector configuration, so other environments would mostly produce unknown (UNK) alert-type features.`,
      "The final model has no held-out data: its table describes the training procedure, not the final model.",
      v.voteShareNote,
      rel?.available && rel.method.bands_chosen_after_inspection && "The vote-share band edges were chosen after inspecting the results; they were not pre-registered.",
      rel?.available && `With ${n - 1}–${n} scenario clusters per table, the bootstrap intervals are approximate and can under-cover.`,
      "Not an attack detector: see the precondition at the top of this page.",
    ].filter(Boolean);
    return h("section", { class: "panel span-5 mi-lim", "aria-labelledby": "h-lim" },
      panelHead("h-lim", "Limitations"),
      h("ul", { class: "lim" }, items.map((t) => h("li", { text: t }))),
      h("p", { class: "xs muted mi-src" }, "All limitations: ", docRef(v.modelCard, "Limitations")));
  }

  // ---------- artifact integrity and provenance ----------
  function copyBtn(label, value) {
    const b = h("button", { type: "button", class: "btn small", "aria-label": `Copy SHA-256 of ${label}`, dataset: { key: `copy:${label}` },
      on: { click: () => copy(label, value, b) } }, h("span", { text: "Copy" }));
    return b;
  }

  function copy(label, value, btn) {
    const done = (ok) => {
      notice.textContent = ok ? `Copied ${label}` : `Copy failed for ${label}`;
      if (!btn) return;
      replace(btn, ok && icon("check"), h("span", { text: ok ? "Copied" : "Failed" }));
      btn.classList.toggle("is-done", ok);
      clearTimeout(btn._t);
      btn._t = setTimeout(() => { replace(btn, h("span", { text: "Copy" })); btn.classList.remove("is-done"); }, COPIED_MS);
    };
    navigator.clipboard?.writeText(value).then(() => done(true), () => done(false)) ?? done(false);
  }

  // quiet: the header row is kept for screen readers but takes no space (the model-file table under the summary)
  function hashTable(rows, quiet) {
    const th = (text, cls) => h("th", { class: cls }, h("span", { class: quiet || !text ? "visually-hidden" : null, text: text || "Action" }));
    return h("table", { class: `stack prov${quiet ? " quiet" : ""}` },
      h("thead", {}, h("tr", {}, th("File"), th("SHA-256"), th(null, "n"))),
      h("tbody", {}, rows.map((p) => h("tr", {},
            h("td", { class: "lead" }, p.label, p.sub && h("span", { class: "prov-sub muted xs", text: p.sub })),
            h("td", { "data-label": "SHA-256" }, h("span", { class: "mono", title: p.value, text: p.short })),
            h("td", { class: "n" }, copyBtn(p.label, p.value))))));
  }

  function provenanceSection(v, d) {
    const rel = v.reliability.available ? v.reliability : null, m = d.reliability?.method, src = d.reliability?.source;
    const kv = (rows) => h("dl", { class: "kv prov-kv" }, rows.filter(Boolean).map(([k, val, cls]) => [h("dt", { text: k }), h("dd", { class: cls ?? null, text: val })]));
    return h("section", { class: "panel flush mi-prov", "aria-labelledby": "h-prov" },
      h("div", { class: "mi-prov-h" }, panelHead("h-prov", "Artifact integrity and provenance", "The evaluation artifacts first, then the nine model files",
        h("span", { class: "muted small", text: "SHA-256, first 12 hex characters" }))),
      rel && hashTable(rel.provenance),
      // D-M1: the nine model-file hashes behind a native disclosure (keyboard, screen-reader expanded state); same rows
      rel?.modelFiles.length > 0 && h("details", { class: "model-files", open: st.filesOpen, on: { toggle: (e) => { st.filesOpen = e.target.open; } } },
        h("summary", { dataset: { key: "files" } }, h("span", { text: `Model files (${rel.modelFiles.length})` }),
          h("span", { class: "muted small", text: " final and fold models, each checked against its hash when the server loads it" })),
        hashTable(rel.modelFiles, true)),
      m && h("details", { class: "model-files method-d", open: st.methodOpen, on: { toggle: (e) => { st.methodOpen = e.target.open; } } },
        h("summary", { dataset: { key: "method" } }, h("span", { text: "Evaluation method details" }),
          h("span", { class: "muted small", text: " as recorded in the reliability artifact" })),
        kv([["Statistic", m.statistic], ["Band value", m.band_value], ["Interval", m.interval],
          ["Resampling", m.resampling, "note"], ["Replicates", `${m.replicates.toLocaleString("en")} (at least ${m.min_valid_replicates.toLocaleString("en")} valid)`],
          ["Seed", String(m.seed)], ["Rounding", `${m.rounding_decimals} decimals`],
          src && ["Evaluation kind", src.eval_kind]])),
      kv([
        rel && ["Evaluation rows", rel.source],
        rel && ["Built with", rel.environment],
        rel?.note && ["Artifact note", rel.note, "note"],     // D-M3: verbatim
      ]),
      h("dl", { class: "kv prov-kv prov-card" }, h("dt", { text: "Model card" }),
        h("dd", {}, h("span", { class: "mono" }, pathText(v.modelCard)),
          h("span", { class: "muted", text: " (in the repository; not served by the API)" }))));
  }

  // D-M4: the loading placeholder keeps the loaded screen's frames at about their loaded sizes, so little moves when the
  // data arrives. Static bars only (D3); hidden from assistive technology, which gets aria-busy on the body instead.
  function skeleton() {
    const bars = (...ws) => ws.map((w) => h("span", { class: "skeleton skel-line", style: `width:${w}` }));
    const p = (cls, title, ...ws) => h("div", { class: `panel skel mi-skel ${cls}` }, title && h("h2", { class: "skel-h", text: title }), bars(...ws));
    return h("div", { "aria-hidden": "true", class: "mi-skel-wrap" },
      h("div", { class: "panel inv mi-id skel-id" }, h("p", { class: "eyebrow", text: "Model intelligence" }), bars("38%", "24%"), h("div", { class: "skel-facts" })),
      h("div", { class: "grid mi-grid" }, p("span-6 sk-arch", "How a prediction is made", "90%", "80%", "86%", "70%"),
        p("span-6 sk-nest", "Nested leave-one-scenario-out validation", "92%", "84%", "88%", "76%")),
      h("div", { class: "grid mi-grid" }, p("span-8 sk-set", "Model set: training data per model", "100%", "96%", "96%", "96%"),
        p("span-4 sk-cov", "Evaluation coverage", "90%", "80%", "86%", "70%")),
      p("sk-rel", "Reliability by vote-share band", "88%", "52%", "96%", "90%"));
  }

  // a re-render replaces the controls: Retry keeps focus while still failing; after a successful retry focus goes to
  // the pressed table button (keepFocus, Phase 5.2/5.3)
  function render() { keepFocus([body], draw, st.data?.reliability?.available ? st.key : null); }

  function draw() {
    body.setAttribute("aria-busy", String(!st.data && !st.err));
    if (!st.data) return replace(body, st.err ? [h("h2", { class: "mi-h1-err", text: "Model intelligence" }), errorFrame(st.err, { retry: { label: "Retry", run: load } })] : skeleton());
    const d = st.data, v = modelScreen(d), set = modelSet(d, ctx.status);
    st.loadedSig = JSON.stringify(ctx.status?.models?.loaded ?? null);
    replace(body,
      st.err && errorFrame(st.err, { retry: { label: "Retry", run: load } }, st.at),
      header(v, d),
      h("div", { class: "grid mi-grid" }, architecture(v), methodology(d, set)),
      h("div", { class: "grid mi-grid" }, modelMatrix(set), d.reliability?.available && coveragePanel(d.reliability)),
      reliabilitySection(v),
      foldSection(v),
      h("div", { class: "grid mi-grid" }, researchPanel(d), limitsPanel(v, d)),
      provenanceSection(v, d));
  }

  async function load() {
    const r = await api.getModel();
    if (!st.alive) return;
    if (r.ok) { st.data = r.data; st.err = null; st.at = now(); } else st.err = r;   // the last good data stays visible
    render();
  }

  render();
  load();
  return {
    unmount() { st.alive = false; chapter.unmount(); },
    onStatus() {                                   // retry a failed load; redraw only when the loaded model set changed
      if (st.err) return load();
      if (st.data && JSON.stringify(ctx.status?.models?.loaded ?? null) !== st.loadedSig) render();
    },
  };
}
