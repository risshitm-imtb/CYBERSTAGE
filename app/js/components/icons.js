// Icons (Phase 6 S2): one SVG sprite in index.html (<symbol id="i-…">, 20 x 20, 1.5 px stroke, currentColor), used by
// reference. Built with createElementNS, never innerHTML; decorative, so hidden from assistive technology.
const NS = "http://www.w3.org/2000/svg";

export function icon(name, cls = "") {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", `i ${cls}`.trim());
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}
