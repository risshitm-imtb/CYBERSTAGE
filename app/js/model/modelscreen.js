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
