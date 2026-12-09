// Formatting only (no DOM). Numbers use en separators and tabular figures in CSS; times are always UTC.
// the missing-value mark (app-screens §11: "missing or not applicable is a grey dash"); a real zero prints as 0
export const MISSING = "\u2014";
const nf = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });

export const int = (v) => (v === null || v === undefined || Number.isNaN(v) ? MISSING : nf.format(v));
export const shortHash = (h, n = 12) => (typeof h === "string" && h.length > n ? `${h.slice(0, n)}…` : h ?? MISSING);

// "2026-12-08T13:07:12.224+00:00" -> "2026-12-08 13:07:12 UTC"; epoch seconds accepted too
export function utc(v) {
  if (v === null || v === undefined || v === "") return MISSING;
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(v);
  if (Number.isNaN(d.getTime())) return MISSING;
  return `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

export function elapsed(fromIso, nowMs = Date.now()) {
  const t = new Date(fromIso).getTime();
  if (Number.isNaN(t)) return MISSING;
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
