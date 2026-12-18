// Confirm dialog (5.1 plan §3.7, D-P4) on the native <dialog> with showModal(): top layer, the page behind is inert, Escape
// cancels. Cancel takes the first focus (the safe default for a destructive action); a click on the backdrop does nothing,
// so nothing is ever confirmed by accident. The page keeps running (polling continues), unlike window.confirm().
// On close, focus returns to the opener -- or, when a re-render replaced the opener meanwhile, to returnTo().
import { h } from "./dom.js";

let seq = 0;

export function confirmDialog({ title, text, confirmLabel, cancelLabel = "Cancel", danger = false, returnTo = null }) {
  const opener = document.activeElement === document.body ? null : document.activeElement;   // Safari: a clicked button never takes focus
  const id = `dlg-${++seq}`;
  return new Promise((resolve) => {
    let confirmed = false;
    const dlg = h("dialog", { class: "dialog", "aria-labelledby": `${id}-t`, "aria-describedby": `${id}-d` });
    const cancel = h("button", { type: "button", class: "btn", on: { click: () => dlg.close() } }, cancelLabel);
    const ok = h("button", { type: "button", class: danger ? "btn danger" : "btn primary",
      on: { click: () => { confirmed = true; dlg.close(); } } }, confirmLabel);
    dlg.append(h("h2", { id: `${id}-t`, text: title }), h("p", { id: `${id}-d`, text }), h("div", { class: "dialog-actions" }, cancel, ok));
    dlg.addEventListener("close", () => {
      dlg.remove();
      const back = opener?.isConnected ? opener : returnTo?.();
      back?.focus();
      resolve(confirmed);
    }, { once: true });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}

// A modal with a body slot (Phase 6 S4, G9: the Start session dialog). Same contract as confirmDialog: native showModal()
// (top layer, page inert, Escape closes), the first control takes focus, and on close focus returns to the opener or,
// when a re-render replaced it, to returnTo(). The caller fills `body` and calls close().
export function modal({ title, intro = null, cls = "", returnTo = null, onClose = () => {} }) {
  const opener = document.activeElement === document.body ? null : document.activeElement;   // Safari: a clicked button never takes focus
  const id = `dlg-${++seq}`;
  const body = h("div", { class: "dialog-body" });
  const dlg = h("dialog", { class: `dialog ${cls}`.trim(), "aria-labelledby": `${id}-t`, "aria-describedby": intro ? `${id}-d` : null },
    h("h2", { id: `${id}-t`, text: title }), intro && h("p", { id: `${id}-d`, class: "dialog-intro", text: intro }), body);
  dlg.addEventListener("close", () => {
    dlg.remove();
    const back = opener?.isConnected ? opener : returnTo?.();
    back?.focus();
    onClose();
  }, { once: true });
  document.body.append(dlg);
  return { dlg, body, open: () => dlg.showModal(), close: () => dlg.open && dlg.close() };
}
