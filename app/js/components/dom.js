// Tiny DOM builder. Text always goes in as text nodes (never innerHTML), so API strings cannot inject markup.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function replace(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// Phase 5.2/5.3: a re-render replaces a block's controls. If one of them had focus, focus its replacement: the same
// data-key, or for a component's button without one (tip, Retry), the same text. If it is gone, focus `fallback`
// (a data-key in the blocks, or an element). Focus the user has moved outside these blocks is never taken.
export function keepFocus(blocks, draw, fallback) {
  const a = document.activeElement, inside = blocks.some((b) => b?.contains(a));
  const k = inside ? a.dataset.key : null, text = inside && !k && a.tagName === "BUTTON" ? a.textContent : null;
  draw();
  if (!(k || text) || document.activeElement !== document.body) return;
  const all = (sel) => blocks.flatMap((b) => (b ? [...b.querySelectorAll(sel)] : []));
  const find = (key) => (typeof key === "string" ? all(`[data-key="${CSS.escape(key)}"]`)[0] : key);
  const same = k ? find(k) : all("button:not([data-key])").find((n) => n.textContent === text);
  (same ?? find(fallback))?.focus();
}
