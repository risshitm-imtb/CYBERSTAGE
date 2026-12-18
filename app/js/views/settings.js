// Settings (Phase 6 S2, plan §9.7; S7 layout; Phase 10 adds the view): the preferences this browser keeps -- view, theme,
// motion, background -- and
// read-only facts: the connection, and what this browser stores. Each control applies at once and is stored at once;
// nothing here talks to the server.
import { API_BASE, BACKGROUND_KEY, DOSSIERS_KEY, EXPECTED_ORIGIN, FIXTURES, INVESTIGATIONS_KEY, MAX_RECIPES, MOTION_KEY, RECIPES_KEY, THEME_KEY, VIEW_KEY, pageOrigin } from "../config.js";
import { radioGroup } from "../components/choice.js";
import { h, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { background, motion, view } from "../prefs.js";
import { THEME_OPTIONS } from "../shell.js";
import { loadRecipes } from "../store.js";
import { onTheme, setTheme, themeChoice } from "../theme.js";

function row(id, title, hint, control) {
  return h("div", { class: "set-row" },
    h("div", { class: "set-text" }, h("h3", { id: `${id}-t`, text: title }), h("p", { id: `${id}-d`, class: "muted", text: hint })),
    h("div", { class: "set-ctl" }, control));
}

export function mount(root) {
  const theme = radioGroup({ label: "Theme", options: THEME_OPTIONS, value: themeChoice(), onChange: setTheme, describedBy: "set-theme-d" });
  const mot = radioGroup({ label: "Motion", value: motion.get(), onChange: (v) => motion.set(v), describedBy: "set-motion-d",
    options: [{ value: "system", label: "System" }, { value: "reduce", label: "Reduced" }] });
  const bg = radioGroup({ label: "Background", value: background.get(), onChange: (v) => background.set(v), describedBy: "set-bg-d",
    options: [{ value: "globe", label: "Globe" }, { value: "static", label: "Still" }, { value: "off", label: "Off" }] });
  const vw = radioGroup({ label: "View", value: view.get(), onChange: (v) => view.set(v), describedBy: "set-view-d",
    options: [{ value: "simple", label: "Simple" }, { value: "technical", label: "Technical" }] });
  const sync = () => { mot.set(motion.get()); bg.set(background.get()); vw.set(view.get()); };
  const offTheme = onTheme((c) => theme.set(c));
  addEventListener("prefs", sync);
  sync();

  const kv = (pairs) => h("dl", { class: "kv set-kv" }, pairs.map(([k, v, mono]) => [h("dt", { text: k }), h("dd", { class: mono ? "mono" : null, text: v })]));
  const group = (id, ico, title, meta, ...body) => h("section", { class: "set-group", "aria-labelledby": id },
    h("div", { class: "section-head" }, h("h2", { id }, icon(ico, "set-h-i"), title), meta && h("span", { class: "muted small", text: meta })), ...body);
  const recipes = loadRecipes().length;
  replace(root,
    h("div", { class: "title-row" }, h("div", {}, h("h1", { text: "Settings" }),
      h("p", { class: "sub", text: "Kept in this browser only. Nothing here changes the server, the model or the data." }))),
    h("div", { class: "set-grid" },
      h("div", { class: "set-col" },
        group("h-pref", "sun", "Appearance", null,
          h("div", { class: "panel set-panel" },
            row("set-view", "View", "Simple uses plain language and folds technical details away. Technical shows the original identifiers, raw records, hashes and methods. Both show the same records; the switch is also in the rail.", vw.el),
            row("set-theme", "Theme", "System follows your device's light or dark setting; Light and Dark stay fixed.", theme.el),
            row("set-motion", "Motion", "Reduced turns off transitions and movement, as your device's reduced-motion setting does. System follows that setting.", mot.el),
            row("set-bg", "Background", "The globe is decorative: its rotating mesh, surface lattice, light and atmosphere carry no information, and it shows no places, attack origins, hosts or network connections. It reacts to real events only: a violet pulse for each prediction received from the model, an amber or red flare for each simulated rule match while the simulation plays, and on the Prediction and Replay pages its lit share is the share of the attack window observed before τ. Still draws one frame without movement and skips pulses and flares; Off removes it.", bg.el)))),
      h("div", { class: "set-col" },
        group("h-conn", "system", "Connection", "Read only",
          h("div", { class: "panel" }, kv([
            ["Data", FIXTURES ? "Recorded fixture data (no backend)" : "Live backend"],
            ["API", API_BASE, true],
            ["Allowed page address", EXPECTED_ORIGIN, true],
            ["This page", pageOrigin(), true],
            ["Reference overlay", "A server setting (evaluation_overlay); not changeable here"],
          ]))),
        group("h-store", "settings", "Kept in this browser", "Read only",
          h("div", { class: "panel" }, kv([
            ["View", VIEW_KEY, true], ["Theme", THEME_KEY, true], ["Motion", MOTION_KEY, true], ["Background", BACKGROUND_KEY, true],
            ["Investigations", `${INVESTIGATIONS_KEY} · notes, findings and evidence links (Export backup and Import backup on the Investigations page)`],
            ["Dossiers", `${DOSSIERS_KEY} · saved reports (Export backup and Import backup on the Dossiers page)`],
            ["Session recipes", `${RECIPES_KEY} · ${recipes} saved, at most ${MAX_RECIPES}`],
            ["Last prediction", "This tab's memory only; gone on reload"],
          ]), h("p", { class: "muted small set-note", text: "Recipes let a session lost to a server restart be loaded again with the same verified inputs. They hold no IP addresses, alerts or labels." }))))));

  return { unmount() { offTheme(); removeEventListener("prefs", sync); } };
}
