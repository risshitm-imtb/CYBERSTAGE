// Confirm dialog (5.1 plan §3.7, D-P4) on the native <dialog> with showModal(): top layer, the page behind is inert, Escape
// cancels. Cancel takes the first focus (the safe default for a destructive action); a click on the backdrop does nothing,
// so nothing is ever confirmed by accident. The page keeps running (polling continues), unlike window.confirm().
// On close, focus returns to the opener -- or, when a re-render replaced the opener meanwhile, to returnTo().
import { h } from "./dom.js";

let seq = 0;

export function confirmDialog({ title, text, confirmLabel, cancelLabel = "Cancel", danger = false, returnTo = null }) {
  const opener = document.activeElement;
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
