// WCAG 2.x contrast on composited colours (Phase 5 plan §8.2): glass is translucent, so a text colour is checked
// against the tint as it lands on what is behind it. Pure; used by app/test/theme.test.mjs.
export function parse(c) {
  c = c.trim();
  let m = c.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = c.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[/,]\s*([\d.]+))?\s*\)$/i);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error(`unparsed colour: ${c}`);
}
// src over dst (dst opaque); returns an opaque [r, g, b, 1]
export const over = (src, dst) => [0, 1, 2].map((i) => src[i] * src[3] + dst[i] * (1 - src[3])).concat(1);
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
