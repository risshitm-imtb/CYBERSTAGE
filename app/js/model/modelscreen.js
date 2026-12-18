// Model screen view model (design §10, §15): GET /model -> plain values the view draws, no DOM.
// The final model's table is procedure-level: no text about it uses "held-out" (it saw every scenario). Every band row
// keeps n, correct, accuracy and the interval; a band is historical accuracy, never a probability.
import { N_SCENARIOS } from "../config.js";
import { MISSING, shortHash } from "./format.js";
import { TARGETS, TARGET_NAME } from "./reliability.js";

const f3 = (v) => (typeof v === "number" ? v.toFixed(3) : MISSING);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function bandRange(b) {
  if (!b.lower) return `< ${b.upper}`;
  if (b.upper_inclusive && b.upper >= 1) return `≥ ${b.lower}`;
  return `${b.lower}–${b.upper}`;
}

export function tableLabel(key) {
  return key === "final" ? `Final (procedure, all ${N_SCENARIOS})` : key.replace(/^fold:/, "");
}

function kindText(t, key) {
  if (t.kind === "procedure_all_scenarios")
    return `Procedure-level, all ${N_SCENARIOS} scenarios, each predicted by a fold model that had not seen it. ` +
      "The final model saw every scenario and has no reliability of its own: these rows describe how models trained " +
      "the same way behaved, not the final model.";
  return `Procedure-level, the ${t.scenarios.length} scenarios other than ${t.excluded_scenario}, each predicted by ` +
    `its own fold model, which had not seen it. None of ${t.excluded_scenario}'s outcomes are included, so this is ` +
    `the table shown when replaying ${t.excluded_scenario} with ${key}; it is not that model's own held-out measurement.`;
}

function row(name, spec, x, nScen) {
  const empty = !x || !x.n;
  const flags = [];                       // short: the label in the table; text: the full sentence (name, tooltip)
  if (empty) flags.push({ short: "Empty band", text: "No checkpoints in this band" });
  else {
    if (x.small_sample) flags.push({ short: "Small sample", text: `Small sample (n = ${x.n}, ${x.scenarios_with_data} scenarios)` });
    if (!x.ci95) flags.push({ short: "No interval",
      text: `Interval not computed (${x.ci_note ?? "too few non-empty bootstrap replicates"})` });
  }
  return {
    band: `${cap(name)} (${bandRange(spec)})`,
    n: empty ? "0" : String(x.n),
    correct: empty ? MISSING : String(x.correct),
    accuracy: empty ? MISSING : f3(x.accuracy),
    interval: !empty && x.ci95 ? `${f3(x.ci95[0])}–${f3(x.ci95[1])}` : MISSING,
    scenarios: empty ? MISSING : `${x.scenarios_with_data} of ${nScen}`,
    flags, warn: !empty && x.small_sample,
  };
}

export function reliabilityTable(rel, key) {
  const t = rel.tables[key];
  const bands = rel.method.bands;
  return {
    key, label: tableLabel(key), final: t.kind === "procedure_all_scenarios", kind: kindText(t, key),
    scenarios: t.scenarios,
    targets: TARGETS.map((tg) => ({
      target: tg, name: TARGET_NAME[tg],
      rows: bands.map((b) => row(b.name, b, t.targets?.[tg]?.[b.name], t.scenarios.length)),
    })),
  };
}

// the line above the table selector (MODEL_CARD.md: fold models exclude their scenario entirely; the final model saw all)
export function selectorNote(nFolds) {
  return `Final is the model trained on all ${nFolds} scenarios. Each of the other ${nFolds} buttons is a fold model from ` +
    "leave-one-scenario-out evaluation: the same training procedure, run without the scenario it is named after.";
}

// the Small sample rule is the artifact's own (reliability.py: n < small_sample_n or scenarios_with_data <
// small_sample_min_scenarios); without both thresholds in the response the sentence is left out, never guessed
function smallSampleRule(m) {
  if (!Number.isInteger(m.small_sample_n) || !Number.isInteger(m.small_sample_min_scenarios)) return "";
  return ` A band is flagged Small sample when n < ${m.small_sample_n} or when fewer than ` +
    `${m.small_sample_min_scenarios} scenarios have checkpoints in it.`;
}

export function methodCaption(m) {
  const bands = m.bands.map((b) => `${b.name} ${bandRange(b)}`).join(", ");
  return `Accuracy = correct / n within each vote-share band (${bands}); 95 % interval: ${m.interval}, ` +
    `${m.replicates.toLocaleString("en")} replicates, seed ${m.seed}.` +
    (m.bands_chosen_after_inspection ? " The band edges were chosen after inspecting these results." : "") +
    smallSampleRule(m) + " Historical accuracy, not a probability.";
}

const hashRow = (p) => ({ ...p, short: shortHash(p.value) });

export function modelScreen(d) {
  const nFolds = d.models.filter((m) => m.startsWith("fold:")).length;
  const rel = d.reliability;
  const view = {
    title: d.model_id, status: d.status, commit: d.training_commit?.slice(0, 7) ?? MISSING,
    sub: `${d.status} · training commit ${d.training_commit?.slice(0, 7) ?? MISSING} · ${d.models.length} models ` +
      `(final + ${nFolds} held-out folds)`,
    precondition: d.precondition, voteShareNote: d.vote_share_note, modelCard: d.model_card,
    classes: d.targets.map((t) => ({ target: t, name: TARGET_NAME[t] ?? t, list: d.classes[t] ?? [] })),
    reliability: { available: !!rel?.available },
  };
  if (!rel?.available) {
    view.reliability.text = "No reliability artifact for this model set: predictions carry no reliability band.";
    return view;
  }
  const keys = d.models.filter((m) => rel.tables[m]);          // the server order: final, then the folds
  view.reliability = {
    available: true, keys, nFolds: keys.filter((k) => k.startsWith("fold:")).length, caption: methodCaption(rel.method),
    provenance: [                                            // shown; the model files sit behind "Model files (n)"
      { label: "Reliability artifact", value: rel.reliability_sha256 },
      { label: `Source predictions (${rel.source.path})`, value: rel.source.sha256 },
    ].map(hashRow),
    modelFiles: Object.entries(rel.model_files_sha256).map(([m, v]) => hashRow({ label: `Model file ${m}`, value: v })),
    note: typeof rel.note === "string" ? rel.note : null,     // the artifact's own descriptive note, verbatim
    environment: Object.entries(rel.build_environment).map(([k, v]) => `${k} ${v}`).join(" · "),
    source: `${rel.source.rows_used} checkpoints (${rel.source.checkpoint_fractions.map((f) => `${f * 100} %`).join(", ")} of each step)`,
  };
  return view;
}

// ---------- Phase 6 S6: values for the figures. Every number comes from GET /model (or GET /status for "loaded"). ----------

// the model family's name as the model card states it (models/rf_recency_v1/MODEL_CARD.md §Model: Phase 3C candidate B)
const FAMILY = { rf_recency_v1: "Random Forest + recency features" };
export const modelFamily = (id) => FAMILY[id] ?? id;

// the nine models as a training matrix: fold:X is fit on every scenario except X (it never saw X); the final model on
// all of them. "loaded" is GET /status -> models.loaded (null when no status has arrived).
export function modelSet(d, status) {
  const scenarios = d.models.filter((m) => m.startsWith("fold:")).map((m) => m.slice(5));
  const loaded = Array.isArray(status?.models?.loaded) ? new Set(status.models.loaded) : null;
  return {
    scenarios,
    rows: d.models.map((key) => {
      const excluded = key.startsWith("fold:") ? key.slice(5) : null;
      return { key, label: excluded ?? "Final", excluded, loaded: loaded ? loaded.has(key) : null,
        cells: scenarios.map((s) => (s === excluded ? "held_out" : "trained")) };
    }),
  };
}

// checkpoints per scenario that the reliability tables pool (source.rows_per_scenario), in the server's order
export function coverage(rel) {
  const s = rel.source ?? {};
  const rows = Object.entries(s.rows_per_scenario ?? {}).map(([scenario, n]) => ({ scenario, n }));
  return {
    rows, total: s.rows_used, sum: rows.reduce((a, r) => a + r.n, 0), max: Math.max(0, ...rows.map((r) => r.n)),
    fractions: (s.checkpoint_fractions ?? []).map((f) => `${Math.round(f * 100)} %`),
    verified: { folds: s.verified_against_fold_models === true, labels: s.verified_against_labels === true },
  };
}

// one served cell as a point for the interval plot; an empty band has no point, a missing interval no whisker
function point(x) {
  if (!x || !x.n) return { empty: true, n: 0 };
  return { empty: false, acc: x.accuracy, lo: x.ci95?.[0] ?? null, hi: x.ci95?.[1] ?? null, n: x.n, correct: x.correct,
    scenarios: x.scenarios_with_data, small: !!x.small_sample };
}

// accuracy with its 95 % interval per vote-share band, for one table and one target
export function bandPoints(rel, key, target) {
  return rel.method.bands.map((b) => ({ ...point(rel.tables[key]?.targets?.[target]?.[b.name]), id: b.name,
    label: cap(b.name), range: bandRange(b) }));
}

// the same band across the nine tables: Final pools every scenario; fold:X pools the scenarios other than X, so each row
// shows the pooled accuracy with X's checkpoints left out (a sensitivity view, not fold model X's own test score)
export function foldPoints(rel, keys, target, band) {
  return keys.map((k) => ({ ...point(rel.tables[k]?.targets?.[target]?.[band]), id: k,
    label: k === "final" ? `All ${rel.tables[k].scenarios.length}` : `Without ${k.slice(5)}` }));
}

// research metrics the API does not serve: where the repository documents them (no values here, by design)
export function notServed(d) {
  const card = d.model_card ?? "models/rf_recency_v1/MODEL_CARD.md", nested = "reports/phase3c_nested_validation.md";
  return [
    { metric: "Macro-F1", what: "Next action, pooled over the held-out scenarios at each checkpoint, with 95 % intervals",
      docs: [[card, "Expected performance"], [nested, "§4.1 Next action"]] },
    { metric: "Balanced accuracy", what: "Next action, nested model and the original feature set",
      docs: [[nested, "§4.2 Balanced accuracy and accuracy"]] },
    { metric: "Stage-level macro-F1", what: "Next semantic stage, the secondary target",
      docs: [[nested, "§4.4 Secondary target: next semantic stage"]] },
    { metric: "Per-class results", what: "Precision, recall and F1 for each next-action class",
      docs: [[nested, "§4.3 Per-class precision / recall / F1"]] },
    { metric: "Per-scenario results", what: "Each held-out scenario's score at each checkpoint",
      docs: [[nested, "§3 Outer-fold results of the selected model"], ["reports/phase3b_robustness.md", "§2.4 Per-scenario macro-F1"]] },
    { metric: "Robustness", what: "Missing, delayed and noisy observations; feature ablation; bin size",
      docs: [["reports/phase3d_robustness.md", "§2 Main results"], ["reports/phase3b_robustness.md", "§2 Ablation, §3 Bin size"]] },
  ];
}
