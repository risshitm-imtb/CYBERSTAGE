// Phase 10: Investigations → Library (#/investigations). Answers three questions in order: what have I been investigating
// (the investigations kept in this browser), what can I investigate (the recorded AIT-ADS attacks, through the existing
// scenario chooser), and what is running on the server (the existing session management, behind Technical details and
// mounted only when opened, so it polls only while visible). No new API call: both embedded views keep their own.
import { h, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { titleRow } from "../components/title.js";
import { isTechnical } from "../components/tech.js";
import { exportBackup, importBackup, listInvestigations } from "../investigations.js";
import { mountChapter } from "./judge.js";
import { mount as mountSessions } from "./sessions.js";
import { download, invRow } from "./workspace.js";

// Phase 10.2: the investigation workflow, as the application actually runs it (src/backend: sessions, integrity, service)
const INV_STEPS = [
  ["Choose a recorded attack", "Pick one of the eight recorded AIT-ADS attack scenarios below."],
  ["Start an investigation session", "CyberStage asks its server to open a session for that scenario."],
  ["The server verifies and loads the files", "It re-computes each recorded file's fingerprint against the trusted manifest, then reads the scenario's Wazuh and AMiner logs and its host configuration."],
  ["The recorded telemetry is processed", "The server turns the logs into time-stamped alerts, each with its type, the detector that raised it and the role of the host it concerns."],
  ["Explore the recorded attack timeline", "Attack replay shows how much each detector reported over time, and the documented attack steps for reference."],
  ["Select a point in time", "Choose a moment τ in the recorded attack: everything after it is treated as the unknown future."],
  ["The model receives information from before τ", "Only counts and timings of alerts recorded before τ are turned into the model's inputs."],
  ["The model predicts", "It returns the attacker's most likely next action and next new stage, each with its vote share (agreement between its 500 trees, not a probability)."],
  ["Inspect evidence and references", "Compare the prediction with the alert activity before τ and with the dataset's documented steps in the Evidence Explorer."],
  ["Record findings and write a dossier", "Keep notes, bookmarks and conclusions in the investigation's workspace, then turn them into an incident dossier."],
];

export function mount(root, ctx) {
  const st = { alive: true, chapter: null, sessions: null };
  const mine = h("div", { class: "inv-mine" }), scen = h("div", { class: "inv-scen" }), ses = h("div", { class: "inv-ses" });
  const say = h("p", { class: "sim-say small muted", role: "status", "aria-live": "polite" });
  const file = h("input", { type: "file", accept: "application/json,.json", hidden: true, on: { change: restore } });
  const details = h("details", { class: "tech inv-tech", open: isTechnical(), on: { toggle: () => openSessions() } },
    h("summary", {}, icon("layers"), h("span", { text: "Technical details: sessions on the server" })),
    h("div", { class: "tech-b" }, h("p", { class: "small muted", text: "Every replay runs in a server session that loads and verifies one scenario's raw files. Start, inspect and close sessions here." }), ses));

  replace(root, h("div", { class: "lib" },
    h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
      titleRow(h("h1", { text: "Investigations" }), h("span", { class: "rec-tag", text: "Recorded attack data" }), "AIT-ADS dataset · real logs of a lab network · not a simulation"),
      h("p", { class: "sim-lead", text: "These are previously recorded cyberattack scenarios. CyberStage loads their security logs so you can investigate what happened and test what the AI predicts next." }))),
    // Phase 11 M1 (U-3): the screen's main job first: choose a recorded attack; then your own investigations; the
    // workflow explainer (Phase 10.2) folds away, still an ordered list
    h("section", { class: "inv-sec", "aria-label": "Recorded attacks" }, scen),
    h("section", { class: "inv-sec", "aria-labelledby": "inv-mine-h" },
      h("div", { class: "sim-sec-h" }, h("h2", { id: "inv-mine-h", text: "Your investigations" }),
        h("div", { class: "row-actions" },
          h("button", { type: "button", class: "btn small ghost", on: { click: () => download(exportBackup(), "cyberstage-investigations.json") } }, icon("download"), "Export backup"),
          h("button", { type: "button", class: "btn small ghost", on: { click: () => file.click() } }, "Import backup"), file)),
      say, mine),
    h("details", { class: "tech inv-flow", dataset: { key: "inv-flow" } },
      h("summary", {}, icon("flag"), h("span", { text: "How an investigation works, in 10 steps" })),
      h("div", { class: "tech-b" },
        h("p", { class: "muted small", text: "Nothing is attacked: the attacks happened in a research lab and were recorded. A simulated exercise is something else: it is generated in this browser (Attack Simulation)." }),
        h("ol", { class: "inv-steps" }, INV_STEPS.map(([k, t]) => h("li", {}, h("p", { class: "inv-k", text: k }), h("p", { class: "inv-t", text: t })))),
        h("p", { class: "inv-limit small" }, h("strong", { text: "What the evidence can show. " }), "For a recorded attack the CyberStage API provides counts of alerts per detector (Wazuh, Suricata, AMiner) in each time bin, not every individual original alert. CyberStage therefore never shows or invents individual alert records for recorded attacks; the documented reference steps come from the dataset's annotations."))),
    details));
  drawMine();
  st.chapter = mountChapter(scen, "scenarios", { heading: "h2" });
  openSessions();
  const onChange = () => { if (st.alive) drawMine(); };
  addEventListener("investigations", onChange);
  return {
    unmount() { st.alive = false; removeEventListener("investigations", onChange); st.chapter?.unmount(); st.sessions?.unmount(); },
    onStatus() { st.sessions?.onStatus?.(); },
  };

  function drawMine() {
    const all = listInvestigations().sort((a, b) => b.updated - a.updated);
    replace(mine, all.length ? h("ul", { class: "inv-list" }, all.map(invRow))
      : h("div", { class: "inv-empty" }, h("p", { text: "Nothing yet. An investigation starts when you bookmark, mark or write a finding about a simulation or a recorded session." }),
        h("div", { class: "row-actions" }, h("a", { class: "btn", href: "#/simulation" }, icon("radar"), "Run a simulated exercise"), h("a", { class: "btn ghost", href: "#/evidence" }, icon("eye"), "Open the Evidence Explorer"))));
  }
  function openSessions() {
    if (details.open && !st.sessions) st.sessions = mountSessions(ses, ctx, null, { heading: "h3" });
  }
  async function restore() {
    const f = file.files?.[0]; if (!f) return;
    const r = importBackup(await f.text());
    say.textContent = r.ok ? `${r.added} investigation${r.added === 1 ? "" : "s"} added from the backup (existing ones are never overwritten).` : r.reason;
    file.value = "";
  }
}
