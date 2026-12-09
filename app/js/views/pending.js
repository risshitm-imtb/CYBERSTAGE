// Routes whose screens are built in later approved phases (Replay: 4.8.2, Model: 4.8.3). They say so plainly.
import { h, replace } from "../components/dom.js";

export function pending(title, phase, what) {
  return {
    mount(root) {
      replace(root,
        h("div", { class: "title-row" }, h("div", {}, h("h1", { text: title }),
          h("p", { class: "sub", text: `This screen is built in Stage ${phase}.` }))),
        h("div", { class: "panel" }, h("p", { class: "muted", text: what }),
          h("p", { class: "small", style: "margin-top:12px" }, h("a", { href: "#/sessions", class: "btn small" }, "Go to Sessions"))));
      return { unmount() {}, onStatus() {} };
    },
  };
}
