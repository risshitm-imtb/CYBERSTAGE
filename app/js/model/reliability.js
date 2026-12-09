// Reliability card wording (design §15). Every band shows n, correct, accuracy and the interval; a band is historical
// accuracy, never a probability. The final model's text never calls it "held-out": it saw every scenario.
import { N_SCENARIOS } from "../config.js";

export const TARGETS = ["next_action", "next_stage"];
export const TARGET_NAME = { next_action: "Next action", next_stage: "Next stage" };
const f3 = (v) => v.toFixed(3);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function range(x) {
  if (!x.lower) return `vote share < ${x.upper}`;
  if (x.upper_inclusive && x.upper >= 1) return `vote share ≥ ${x.lower}`;
  return `vote share ${x.lower}–${x.upper}`;
}

export function reliabilityCard(hr) {
  if (!hr) return { available: false, text: "No prediction, so no band." };
  if (!hr.available) return { available: false, text: "No reliability artifact: predictions carry no band" };
  const final = hr.kind === "procedure_all_scenarios";
  const rows = TARGETS.map((t) => {
    const x = hr[t];
    if (!x?.available) return { target: TARGET_NAME[t], head: null, pill: null,
                                text: final ? "No checkpoints in this band" : "No held-out checkpoints in this band" };
    const basis = final
      ? `Procedure-level, all ${N_SCENARIOS} scenarios (the final model saw every scenario and has no reliability of its own): models trained the same way, predicting scenarios they had not seen, were`
      : `On the ${N_SCENARIOS - 1} scenarios other than ${hr.excluded_scenario}, predictions in this band were`;
    const ci = x.ci95 ? `95 % scenario-bootstrap interval ${f3(x.ci95[0])}–${f3(x.ci95[1])}`
                      : `interval not computed (${x.ci_note ?? "too few non-empty bootstrap replicates"})`;
    return {
      target: TARGET_NAME[t], band: x.band, head: `${cap(x.band)} band (${range(x)}).`,
      text: `${basis} correct ${x.correct} of ${x.n} times (${f3(x.accuracy)}), ${ci}. Historical accuracy, not a probability.`,
      pill: x.small_sample ? `Small sample (n = ${x.n}, ${x.scenarios_with_data} scenarios)` : null,
    };
  });
  return { available: true, final, rows };
}
