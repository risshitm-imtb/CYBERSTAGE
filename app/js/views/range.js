// Live Cyber-Range (Phase 12): real sensor events from the isolated lab on the Windows laptop, read-only
// (GET /range/status, GET /range/events). A third data source, never mixed with the other two:
//   - Attack Simulation: scripted, fictional events (app/sim), rule-based matches computed in the browser;
//   - Investigations / Replay: recorded AIT-ADS data, the only input the validated model rf_recency_v1 answers on;
//   - this page: what the lab's own sensors (Suricata, Wazuh, ...) reported. The model never sees these events, and the
//     summary panel is CyberStage's own arithmetic, labelled as such, never a detection or a prediction.
import * as api from "../api.js";
import { FIXTURES } from "../config.js";
import { h, replace } from "../components/dom.js";
import { errorFrame } from "../components/state.js";
import { titleRow } from "../components/title.js";
import { MISSING, int, shortHash } from "../model/format.js";

const KEEP = 200, EVENTS_MS = 2000, STATUS_MS = 5000;
export const LABEL = "LIVE CYBER-RANGE TELEMETRY";
const STATE = {
  live: ["pos", "Receiving", "Events arrived within the last minute."],
  waiting: ["warn", "Listening, no events yet", "The ingest listener is running and has not received a batch yet."],
  stale: ["warn", "No recent events", "The listener is running, but nothing has arrived recently. Check the sender on the Windows laptop."],
  not_running: ["neg", "Ingest listener not running", "Start it on this Mac: python -m src.range.ingest"],
};
const KIND = { detection: ["Sensor detection", "warn"], observation: ["Observation", ""], health: ["Sensor health", ""] };

// the sensor's own number on its own scale; the colour is a reading aid, the text always says which scale
export function severityOf(e) {
  if (e.severity === null || e.severity === undefined) return { text: "none given", tone: "" };
  if (e.severity_scale === "suricata_priority") return { text: `Priority ${e.severity}`, tone: e.severity <= 1 ? "neg" : e.severity === 2 ? "warn" : "" };
  return { text: `Level ${e.severity}`, tone: e.severity >= 10 ? "neg" : e.severity >= 7 ? "warn" : "" };
}
const endpoint = (p) => (p ? [p.host ?? p.ip ?? "?", p.port !== null && p.port !== undefined ? `:${p.port}` : ""].join("") : MISSING);
const clock = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const ago = (s) => (s === null || s === undefined ? MISSING : s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`);

export function mount(root, ctx) {
  let alive = true, paused = false, after = 0, rows = [], summary = null, timers = [];
  const conn = h("section", { class: "rg-conn panel", "aria-live": "polite" }, h("p", { class: "muted", text: "Checking the cyber-range connection…" }));
  const sum = h("section", { class: "rg-sum panel", "aria-labelledby": "rg-sum-h" });
  const tbody = h("tbody", {});
  const count = h("p", { class: "muted small rg-count", "aria-live": "polite" });
  const pauseBtn = h("button", { type: "button", class: "btn small", dataset: { key: "rg-pause" }, "aria-pressed": "false", on: { click: togglePause } }, "Pause feed");
  const feed = h("section", { class: "rg-feed", "aria-labelledby": "rg-feed-h" },
    h("div", { class: "rg-feed-head" }, h("h2", { id: "rg-feed-h", text: "Sensor events, newest first" }), count, pauseBtn),
    h("div", { class: "panel flush rg-table-wrap", tabindex: "0", role: "region", "aria-label": "Live cyber-range events (scrolls sideways on narrow screens)" },
      h("table", { class: "table rg-table" },
        h("caption", { class: "visually-hidden", text: "Live cyber-range events reported by the lab's sensors" }),
        h("thead", {}, h("tr", {}, ["Time", "Sensor", "What", "Severity", "Source → destination", "Host", "Description and raw record"].map((t) => h("th", { scope: "col", text: t })))),
        tbody)));
  const body = h("div", { class: "rg-body" });
  replace(root,
    h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
      ...titleRow(h("h1", { text: "Live Cyber-Range" }), h("span", { class: "sim-tag rg-tag", text: LABEL }),
        "Real events from the isolated lab's sensors · shown as received · never analysed by the ML model"),
      h("p", { class: "sim-lead", text: "Suricata and Wazuh on the lab's Linux machines report what they observe. A “sensor detection” below means one of their rules fired; CyberStage does not add detections and does not run the AI model on these events." }))),
    h("ul", { class: "rg-sources", "aria-label": "CyberStage's three data sources" },
      h("li", {}, h("strong", { text: "Attack Simulation" }), h("span", { text: "Scripted, fictional events and rule matches" })),
      h("li", { class: "is-here", "aria-current": "page" }, h("strong", { text: "Live Cyber-Range" }), h("span", { text: "Real lab sensors · this page · no ML" })),
      h("li", {}, h("strong", { text: "AIT-ADS replay" }), h("span", { text: "Recorded data · the validated ML model" }))),
    body);

  function showDisabled(r) {
    replace(body, h("section", { class: "panel rg-off" },
      h("h2", { text: "Live cyber-range telemetry is off" }),
      h("p", { text: r.message }),
      h("ol", { class: "rg-steps" },
        h("li", {}, "Create the shared key: ", h("code", { text: "python -m src.range.keygen" })),
        h("li", {}, "Set ", h("code", { text: "enabled: true" }), ", ", h("code", { text: "bind_host" }), " and ", h("code", { text: "allowed_sources" }), " in ", h("code", { text: "configs/range_ingest.yaml" })),
        h("li", {}, "Start the listener: ", h("code", { text: "python -m src.range.ingest" }), ", then restart the CyberStage backend"),
        h("li", {}, "On the Windows laptop: ", h("code", { text: "python -m src.range.sender --check" }), " (see docs/range.md)"))));
  }

  function drawConn(s) {
    const c = s.connection, [tone, title, note] = STATE[c.state] ?? ["", c.state, ""];
    const kv = (k, v) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }));
    replace(conn,
      h("div", { class: "rg-conn-head" }, h("span", { class: `rg-dot ${tone}`, "aria-hidden": "true" }), h("h2", { text: title }), h("span", { class: `pill ${tone}`, text: c.state.replace("_", " ") })),
      h("p", { class: "muted small", text: c.state === "stale" ? `No batch for ${ago(c.age_s)}. ${note}` : note }),
      h("dl", { class: "rg-kv" },
        kv("Last batch", c.last_batch_utc ? ago(c.age_s) : "none yet"),
        kv("Events received", int(s.counts.accepted_total)),
        kv("Duplicates dropped", int(s.counts.duplicates_total)),
        kv("Events rejected", int(s.counts.rejected_events_total)),
        kv("Requests refused", int(s.counts.refused_requests_total)),
        kv("Listening on", c.bind ?? MISSING),
        kv("Accepted from", (c.allowed_sources ?? []).join(", ") || MISSING),
        kv("Last sender", c.last_sender ? `${c.last_sender} (${c.last_peer})` : MISSING)),
      s.last_refusal && h("p", { class: "muted xs rg-refusal", text: `Last refusal: ${s.last_refusal.code} from ${s.last_refusal.peer} at ${s.last_refusal.utc}` }));
  }

  function drawSummary() {
    if (!summary) return;
    const sensors = Object.entries(summary.by_sensor);
    replace(sum,
      h("div", { class: "rg-sum-head" }, h("h2", { id: "rg-sum-h", text: "CyberStage summary" }), h("span", { class: "pill", text: "Computed · not a sensor detection" })),
      h("p", { class: "muted xs", text: summary.note }),
      h("dl", { class: "rg-kv" },
        h("div", {}, h("dt", { text: "Sensor detections" }), h("dd", { text: int(summary.detections) })),
        h("div", {}, h("dt", { text: "Observations" }), h("dd", { text: int(summary.observations) })),
        h("div", {}, h("dt", { text: "Health records" }), h("dd", { text: int(summary.health) })),
        ...sensors.map(([k, v]) => h("div", {}, h("dt", { text: `From ${k}` }), h("dd", { text: `${int(v.events)} (${int(v.detections)} detections)` })))),
      summary.hosts.length ? h("p", { class: "small rg-hosts" }, h("strong", { text: "Hosts with the most detections: " }),
        summary.hosts.slice(0, 5).map((x) => `${x.host} (${int(x.detections)})`).join(" · ")) : null);
  }

  function row(r) {
    const e = r.event, sev = severityOf(e), [kindText, kindTone] = KIND[e.kind] ?? [e.kind, ""];
    return h("tr", { class: `rg-row k-${e.kind}`, dataset: { seq: String(r.seq) } },
      h("td", { class: "num", title: `${new Date(e.t * 1000).toISOString()} (event time); received ${r.received_utc}`, text: clock(e.t) }),
      h("td", {}, h("span", { class: "rg-sensor", text: e.sensor }), e.sensor_id && h("span", { class: "muted xs", text: e.sensor_id })),
      h("td", {}, h("span", { class: `pill ${kindTone}`, text: kindText }), h("span", { class: "mono xs", text: e.event_type })),
      h("td", {}, h("span", { class: `pill ${sev.tone}`, text: sev.text })),
      h("td", { class: "mono small", text: `${endpoint(e.src)} → ${endpoint(e.dst)}` }),
      h("td", { text: e.host ?? MISSING }),
      h("td", { class: "rg-desc" }, h("span", { text: e.description }),
        h("span", { class: "mono xs muted", title: e.raw_ref?.sha256 ? `sha256 ${e.raw_ref.sha256}` : "",
          text: e.raw_ref ? `raw: ${e.raw_ref.file}${e.raw_ref.line !== null && e.raw_ref.line !== undefined ? `:${e.raw_ref.line}` : ""}${e.raw_ref.sha256 ? ` · ${shortHash(e.raw_ref.sha256, 8)}` : ""}` : "raw: not given" })));
  }

  function drawRows(total) {
    replace(tbody, rows.length ? rows.map(row) : h("tr", {}, h("td", { colspan: "7", class: "muted rg-empty", text: "No events yet. They appear here as soon as the Windows laptop sends them." })));
    count.textContent = `${int(rows.length)} shown${total > rows.length ? ` of ${int(total)} received` : ""}${paused ? " · paused" : ""}`;
  }

  async function pollStatus() {
    const r = await api.getRangeStatus();
    if (!alive) return;
    if (!r.ok) return r.code === "range_disabled" ? showDisabled(r) : replace(body, h("div", { class: "panel flush" }, errorFrame(r)));
    if (!body.contains(conn)) replace(body, h("div", { class: "rg-top" }, conn, sum), feed);
    drawConn(r.data);
  }

  let inFlight = false;
  // one request at a time: two overlapping polls from the same cursor would add the same rows twice. A response that
  // arrives after Pause is dropped without moving the cursor, so Resume fetches it again (nothing is lost).
  async function pollEvents() {
    if (paused || inFlight) return;
    inFlight = true;
    const r = await api.getRangeEvents(after).finally(() => { inFlight = false; });
    if (!alive || !r.ok || paused) return;
    after = r.data.next_after;
    if (r.data.events.length) rows = [...r.data.events].reverse().concat(rows).slice(0, KEEP);
    summary = r.data.summary;
    drawRows(r.data.total); drawSummary();
  }

  function togglePause() {
    paused = !paused;
    pauseBtn.textContent = paused ? "Resume feed" : "Pause feed";
    pauseBtn.setAttribute("aria-pressed", String(paused));
    count.textContent = `${int(rows.length)} shown${paused ? " · paused" : ""}`;
    if (!paused) pollEvents();
  }

  pollStatus().then(() => { if (alive && body.contains(conn)) pollEvents(); });
  if (!FIXTURES) timers = [setInterval(pollStatus, STATUS_MS), setInterval(() => { if (body.contains(conn)) pollEvents(); }, EVENTS_MS)];   // fixture mode replays one recorded page
  return { unmount() { alive = false; timers.forEach(clearInterval); } };
}
