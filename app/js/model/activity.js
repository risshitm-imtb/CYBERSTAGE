// Activity lanes and the time axis (design §11, §12). Pure: no DOM.
import { BIN_LADDER, MAX_ACTIVITY_BINS } from "../config.js";

export const SOURCES = ["wazuh", "suricata", "aminer"];
export const SOURCE_NAME = { wazuh: "Wazuh", suricata: "Suricata", aminer: "AMiner" };

// the server's bin count for a span: t0 = floor(t_first / bin_s) * bin_s, the last bin contains t_last
export const nBins = (tFirst, tLast, binS) => Math.floor((tLast - Math.floor(tFirst / binS) * binS) / binS) + 1;

// the finest ladder value with at most maxBins bins AND at most one bin per CSS pixel of plot (min_bin_s: a server floor)
export function pickBinS(tFirst, tLast, plotWidth, { maxBins = MAX_ACTIVITY_BINS, minBinS = 0 } = {}) {
  return BIN_LADDER.find((b) => b >= minBinS && nBins(tFirst, tLast, b) <= Math.min(maxBins, Math.max(1, plotWidth)))
    ?? BIN_LADDER.at(-1);
}

export function binLabel(s) {
  return s % 86400 === 0 ? `${s / 86400} day` : s % 3600 === 0 ? `${s / 3600} h` : `${s / 60} min`;
}

// one lane per detector, each with its own linear scale (counts differ by 100x); no log scale
export function lanes(activity) {
  return SOURCES.map((src) => {
    const values = (activity?.bins ?? []).map((b) => b[src] ?? 0);
    return { src, name: SOURCE_NAME[src], values, max: values.length ? Math.max(...values) : 0, ...laneCap(values) };
  });
}

// Phase 5.3 (D-R1, amends design §11): one burst must not flatten a lane. When the maximum is more than CAP_RATIO times
// the CAP_Q quantile of the non-zero bins, the lane's linear scale tops out at that quantile and the bins above it are
// "clipped": drawn full height and marked. Display only: the counts are never changed (values and max stay exact).
export const CAP_Q = 0.95, CAP_RATIO = 2;
export function laneCap(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return { cap: 0, clipped: 0 };
  const max = nz.at(-1), q = nz[Math.min(nz.length - 1, Math.floor(CAP_Q * nz.length))];
  return max > CAP_RATIO * q ? { cap: q, clipped: nz.filter((v) => v > q).length } : { cap: max, clipped: 0 };
}

// the bin containing tau, and whether it may hold alerts at or after tau (bins are [t, t + bin_s): alerts after tau
// in that bin are drawn but not used by the prediction)
export function binAt(activity, tau) {
  if (!activity?.bins?.length) return null;
  const i = Math.floor((tau - activity.t0) / activity.bin_s);
  const b = activity.bins[i];
  if (!b) return null;
  const total = SOURCES.reduce((a, s) => a + (b[s] ?? 0), 0);
  return { index: i, total, mixed: total > 0 && tau > b.t_start };
}

// One bin as the timeline tooltip states it: its [start, end) span, the exact served counts, and where it lies against
// τ. "before": every alert in it is before τ (available to the model); "after": none is (not used); "contains": τ splits
// it, so only its alerts before τ are used. Counts are the server's; nothing is interpolated.
export function binInfo(activity, i, tau) {
  const b = activity?.bins?.[i];
  if (!b) return null;
  const start = b.t_start, end = b.t_start + activity.bin_s;
  const counts = Object.fromEntries(SOURCES.map((s) => [s, b[s] ?? 0]));
  const total = SOURCES.reduce((a, s) => a + counts[s], 0);
  return { index: i, start, end, counts, total, rel: end <= tau ? "before" : start >= tau ? "after" : "contains" };
}
export const binIndex = (activity, t) => (activity?.bins?.length ? Math.floor((t - activity.t0) / activity.bin_s) : -1);

const STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");   // taste-skill-ignore: a UTC clock on the time axis, not a counter

// UTC ticks on one round step: at most maxLabels labels (4–8 by width), never rotated
export function timeTicks(t0, t1, maxLabels = 8) {
  const step = STEPS.find((s) => (t1 - t0) / s <= maxLabels) ?? STEPS.at(-1);
  const multiDay = t1 - t0 > 86400 || new Date(t0 * 1000).getUTCDate() !== new Date(t1 * 1000).getUTCDate();
  const out = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    const d = new Date(t * 1000), hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    out.push({ t, label: multiDay ? `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${hm}` : hm });
  }
  return out;
}
