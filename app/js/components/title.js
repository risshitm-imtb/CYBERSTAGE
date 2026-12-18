// Phase 11 M1 (U-8): one page-title pattern. The h1 and its source badge share one row (no pill or eyebrow above the
// heading); the provenance note sits under the title in small muted text.
import { h } from "./dom.js";

export const titleRow = (h1, badge, note) => [h("div", { class: "page-title" }, h1, badge), note && h("p", { class: "title-src", text: note })];
