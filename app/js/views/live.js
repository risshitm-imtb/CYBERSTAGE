// Live Attack (expo): inject one step of a REAL recorded intrusion and watch the held-out model call the next move.
//
// What is real, and said on screen: the intrusion is one of the eight recorded AIT-ADS attacks; the model answering is the
// fold model that never trained on that scenario (model "held_out"); every prediction is computed live by the API from the
// alerts before the cut time tau. Tau is placed at 25, 50 and 75 % of the injected step, exactly the research checkpoints
// (GET /reference, evaluation_overlay on: configs/backend_expo.yaml). The injector knows the step is running, so it
// declares the precondition as the orchestrator. The recorded next step is shown only after the last call, to score it.
import * as api from "../api.js";
import { BIN_LADDER, FIXTURES } from "../config.js";
import { h, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { ACTION_PLAIN, STAGE_NAME, STAGE_OF } from "../model/judge.js";
import { alertDesc } from "../model/alertdesc.js";

export const TITLE = {
  network_scans: "Network scan", service_scans: "Service scan", wpscan: "WordPress vulnerability scan",
  dirb: "Hidden-page brute force", webshell: "Web shell upload", cracking: "Password cracking",
  reverse_shell: "Reverse shell", privilege_escalation: "Privilege escalation", END: "Attack ends",
};
// facts about the answering model: models/rf_recency_v1/MODEL_CARD.md and manifest.json (nested leave-one-scenario-out)
export const FACTS = [["8", "recorded intrusions"], ["315", "causal features per call"], ["500", "decision trees vote"], ["0.76", "held-out macro-F1, next move"]];
const SHORT = { wpscan: "WordPress scan", dirb: "Page brute force", privilege_escalation: "Privilege escalation" };
export const STAGES = ["RECON", "INITIAL_ACCESS", "CREDENTIAL_ACCESS", "EXECUTION", "PRIV_ESC"];
// MITRE ATT&CK techniques per recorded action (configs/stage_mapping.yaml, reports/attack_label_mapping.md)
export const MITRE = {
  network_scans: [["T1595", "Active Scanning"], ["T1046", "Network Service Discovery"]], service_scans: [["T1046", "Network Service Discovery"]],
  wpscan: [["T1595.002", "Vulnerability Scanning"]], dirb: [["T1595.003", "Wordlist Scanning"]],
  webshell: [["T1190", "Exploit Public-Facing Application"], ["T1505.003", "Web Shell"]], cracking: [["T1110.002", "Password Cracking"]],
  reverse_shell: [["T1059.004", "Unix Shell"]], privilege_escalation: [["T1078", "Valid Accounts"]], END: [],
};
// what a defender would do if the predicted move is next: an analyst playbook, written for this demo, not model output
export const PLAYBOOK = {
  network_scans: "Alert on host sweeps from one source and confirm the exposed hosts are expected.",
  service_scans: "Rate-limit port probes from the source; check that every listening service is meant to be exposed.",
  wpscan: "Block scanner user agents at the web firewall, hide version banners and patch WordPress plugins now.",
  dirb: "Throttle bursts of 403/404 responses from one source and review which paths the server exposes.",
  webshell: "Patch wpDiscuz (CVE-2020-24186), block PHP execution in upload folders and watch wp-content/uploads for new files.",
  cracking: "Treat the password hashes as stolen: force resets for the affected accounts and enforce strong hashing.",
  reverse_shell: "Block unexpected outbound connections from the web server and hunt for shells started by the web user.",
  privilege_escalation: "Rotate the cracked credentials, restrict su/sudo and alert on a user's first sudo.",
  END: "Contain and investigate: isolate the host, preserve evidence and rotate every credential it held.",
};
const SRC_NAME = { wazuh: "Wazuh", suricata: "Suricata", aminer: "AMiner" };
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
const mitre = (a) => h("ul", { class: "la-mitre", "aria-label": "MITRE ATT&CK techniques" },
  (MITRE[a] ?? []).map(([id, n]) => h("li", {}, h("span", { class: "la-tid", text: id }), n)));
const SVG = "http://www.w3.org/2000/svg";
function ring(share) {
  const r = 26, c = 2 * Math.PI * r, mk = (cls, extra = {}) => {
    const e = document.createElementNS(SVG, "circle");
    for (const [k, v] of Object.entries({ cx: 32, cy: 32, r, class: cls, ...extra })) e.setAttribute(k, v);
    return e;
  };
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 64 64"); svg.setAttribute("class", "la-ring"); svg.setAttribute("aria-hidden", "true");
  svg.append(mk("la-ring-bg"), mk("la-ring-fg", { "stroke-dasharray": `${c * share} ${c}`, transform: "rotate(-90 32 32)" }));
  return h("div", { class: "la-ring-w" }, svg, h("span", { class: "la-ring-v", text: pct(share) }));
}
const SEEN_S = 900, POLL_MS = 2000, BEAT_MS = 1300, WINDOW_BINS = 24, RECENT = 12;
const name = (sc) => (sc ? sc[0].toUpperCase() + sc.slice(1) : "");
const pct = (x) => `${Math.round(x * 100)} %`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const titleOf = (a) => TITLE[a] ?? a;

// the checkpoints of one scenario grouped into injectable steps: [{key, action, stage, cps:[25,50,75 %]}]
export function stepsOf(scenario, ref) {
  const by = new Map();
  for (const c of ref.checkpoints) {
    const k = `${scenario}:${c.step_start}`;
    if (!by.has(k)) by.set(k, { key: k, scenario, action: c.current_action, stage: c.current_stage, cps: [] });
    by.get(k).cps.push(c);
  }
  return [...by.values()].map((s) => ({ ...s, cps: s.cps.sort((a, b) => a.checkpoint - b.checkpoint) })).filter((s) => s.cps.length);
}

// a random step, avoiding the recently injected ones while others remain
export function pick(steps, recent, rnd = Math.random) {
  const fresh = steps.filter((s) => !recent.includes(s.key));
  const pool = fresh.length ? fresh : steps;
  return pool.length ? pool[Math.floor(rnd() * pool.length)] : null;
}

export function mount(root) {
  let alive = true;
  const st = { scenarios: [], sids: {}, states: {}, refs: {}, acts: {}, recent: [], score: { n: 0, ok: 0 }, log: [], running: false, only: "" };

  const armed = h("span", { class: "la-armed", "aria-live": "polite" }, h("span", { class: "dot" }), "Connecting to the sensors…");
  const injectBtn = h("button", { type: "button", class: "btn primary la-inject", disabled: true, dataset: { key: "la-inject" }, on: { click: inject } },
    icon("target"), "Inject attack");
  const choose = h("select", { class: "la-select", "aria-label": "Which intrusion", on: { change: (e) => { st.only = e.target.value; } } },
    h("option", { value: "", text: "Any intrusion" }));
  const attack = h("section", { class: "la-panel la-attack", "aria-labelledby": "la-attack-h" });
  const verdict = h("section", { class: "la-panel la-call", "aria-labelledby": "la-call-h", "aria-live": "polite" });
  const sensors = h("section", { class: "la-panel la-sensors", "aria-labelledby": "la-sens-h" });
  const why = h("section", { class: "la-panel la-why", "aria-labelledby": "la-why-h" });
  const board = h("section", { class: "la-board", "aria-label": "Results this session" });
  const note = h("p", { class: "la-note" });

  replace(root,
    h("header", { class: "la-head" },
      h("div", { class: "la-head-t" },
        h("p", { class: "la-over", text: "Next-stage prediction · live" }),
        h("h1", { text: "Live Attack" }),
        h("p", { class: "la-lead", text: "Inject an intrusion the model has never seen. CyberStage reads the alerts as they arrive and calls the attacker's next move." })),
      h("div", { class: "la-controls" }, choose, injectBtn, armed)),
    h("dl", { class: "la-facts", "aria-label": "About the model answering" }, FACTS.map(([v, k]) => h("div", { class: "la-fact" }, h("dt", { text: k }), h("dd", { text: v })))),
    h("div", { class: "la-grid" }, attack, verdict),
    h("div", { class: "la-grid la-grid-2" }, sensors, why),
    board, note);
  idle();
  if (FIXTURES) { setArmed("Live Attack needs the running API (not available in fixture mode).", "warn"); return { unmount() { alive = false; } }; }
  arm();
  return { unmount() { alive = false; } };

  function setArmed(text, tone = "") {
    replace(armed, h("span", { class: `dot ${tone === "ok" ? "ok" : tone === "bad" ? "bad" : ""}` }), text);
    armed.dataset.tone = tone;
  }

  async function arm() {
    const [sc, ls] = await Promise.all([api.getScenarios(), api.listSessions()]);
    if (!alive) return;
    if (!sc.ok || !ls.ok) { setArmed(`API unavailable: ${(sc.ok ? ls : sc).message}`, "bad"); return; }
    st.scenarios = sc.data.scenarios.map((s) => s.scenario);
    for (const s of st.scenarios) choose.append(h("option", { value: s, text: `Intrusion ${name(s)}` }));
    sync(ls.data.sessions);
    for (const s of st.scenarios) {
      if (st.sids[s]) continue;
      const r = await api.createSession({ scenario: s, model: "held_out", on_error: "raise" });
      if (!alive) return;
      if (r.ok) { st.sids[s] = r.data.session_id; st.states[s] = r.data.state; } else break;   // session or queue limit: arm what fits
    }
    while (alive) {
      showArmed();
      if (st.scenarios.every((s) => !st.sids[s] || ["ready", "failed"].includes(st.states[s]))) break;
      await sleep(POLL_MS);
      const l = await api.listSessions();
      if (l.ok) sync(l.data.sessions);
    }
    showArmed();
  }

  function sync(sessions) {
    for (const x of sessions) {
      const s = x.recipe?.scenario;
      if (x.recipe?.model !== "held_out" || !st.scenarios.includes(s) || x.state === "failed") continue;
      if (!st.sids[s] || st.sids[s] === x.session_id) { st.sids[s] = x.session_id; st.states[s] = x.state; }
    }
  }
  function ready() { return st.scenarios.filter((s) => st.states[s] === "ready"); }

  function showArmed() {
    // the API has one worker: a prediction queued behind a loading intrusion would wait minutes, so Inject waits for all
    const n = ready().length, all = st.scenarios.length;
    const loading = st.scenarios.some((s) => st.sids[s] && !["ready", "failed"].includes(st.states[s]));
    if (loading || !n) {
      setArmed(`Loading recorded intrusions: ${n} of ${all} ready (about 15 s each, once)`, "warn");
      injectBtn.disabled = true; return;
    }
    setArmed(n === all ? `${all} intrusions armed · ready` : `${n} of ${all} intrusions armed`, "ok");
    if (!st.running) injectBtn.disabled = false;
  }

  async function reference(s) {
    if (st.refs[s]) return st.refs[s];
    const r = await api.getReference(s);
    if (!r.ok) throw new Error(r.code === "overlay_disabled"
      ? "Live Attack needs the expo API settings. Start it with: python -m src.backend --config configs/backend_expo.yaml"
      : r.message);
    return (st.refs[s] = r.data);
  }

  async function activity(s) {
    if (st.acts[s]) return st.acts[s];
    let r = await api.getActivity(st.sids[s], 300);
    if (!r.ok && r.details?.min_bin_s) r = await api.getActivity(st.sids[s], BIN_LADDER.find((b) => b >= r.details.min_bin_s) ?? 86400);
    return (st.acts[s] = r.ok ? r.data : null);
  }

  async function inject() {
    if (st.running) return;
    const pool = (st.only ? [st.only] : ready()).filter((s) => st.states[s] === "ready");
    if (!pool.length) { failure(`Intrusion ${name(st.only)} is still loading. Try again in a few seconds.`); return; }
    st.running = true; injectBtn.disabled = true;
    try {
      const steps = (await Promise.all(pool.map(async (s) => stepsOf(s, await reference(s))))).flat();
      const step = pick(steps, st.recent);
      if (!step) throw new Error("No injectable step found.");
      st.recent = [step.key, ...st.recent].slice(0, RECENT);
      const ref = st.refs[step.scenario], act = await activity(step.scenario);
      const chain = ref.steps.filter((x) => x.case === "A").sort((a, b) => a.start - b.start);
      const calls = [];
      let guess = null, seen = null;
      drawAttack(step, chain, act, -1, null);
      drawSensors(act, step.cps[0].step_start, null);
      drawCall(step, calls, null);
      drawWhy(step, calls, null);
      await sleep(BEAT_MS);
      for (let i = 0; i < step.cps.length && alive; i++) {
        drawAttack(step, chain, act, i, null, guess);
        const [r, a] = await Promise.all([api.predictInjected(st.sids[step.scenario], step.cps[i].tau),
          api.getAlerts(st.sids[step.scenario], step.cps[i].tau, SEEN_S)]);
        if (!r.ok) throw new Error(r.message);
        seen = a.ok ? a.data : { err: a.status === 404 ? "The alert breakdown needs the updated API: restart it." : a.message, types: [], host_roles: [] };
        calls.push({ cp: step.cps[i], result: r.data.result, model: r.data.model_selection });
        guess = r.data.result.prediction?.next_action ?? guess;
        drawAttack(step, chain, act, i, null, guess);
        drawSensors(act, step.cps[i].tau, seen);
        drawCall(step, calls, null);
        drawWhy(step, calls, null);
        await sleep(BEAT_MS);
      }
      if (!alive) return;
      const last = [...calls].reverse().find((c) => c.result.status === "ok");
      const truth = step.cps[step.cps.length - 1];
      const out = { step, truth, predicted: last?.result.prediction ?? null };
      out.correct = !!out.predicted && out.predicted.next_action === truth.next_action;
      out.stageCorrect = !!out.predicted && out.predicted.next_stage === truth.next_stage;
      st.score.n += 1; st.score.ok += out.correct ? 1 : 0;
      st.log = [out, ...st.log].slice(0, 6);
      drawAttack(step, chain, act, step.cps.length - 1, out);
      drawCall(step, calls, out);
      drawWhy(step, calls, out);
      drawBoard();
    } catch (e) {
      failure(e.message);
    } finally {
      st.running = false; if (alive) showArmed();
    }
  }

  function idle() {
    replace(attack, h("h2", { id: "la-attack-h", class: "la-h", text: "Attack" }),
      h("div", { class: "la-empty" }, icon("shield"), h("p", { text: "No attack injected yet." }),
        h("p", { class: "muted", text: "Press Inject attack. Each injection picks a different step of a different intrusion." })));
    replace(verdict, h("h2", { id: "la-call-h", class: "la-h", text: "CyberStage prediction" }),
      h("div", { class: "la-empty" }, icon("model"), h("p", { text: "Waiting for alerts." })));
    replace(sensors, h("h2", { id: "la-sens-h", class: "la-h", text: "What the sensors saw" }),
      h("div", { class: "la-empty" }, icon("eye"), h("p", { class: "muted", text: "The intrusion-detection alerts of the injected step appear here: Wazuh host rules, Suricata network signatures and AMiner log anomalies." })));
    replace(why, h("h2", { id: "la-why-h", class: "la-h", text: "Why this call" }),
      h("div", { class: "la-empty" }, icon("layers"), h("p", { class: "muted", text: "The evidence behind each prediction, and what a defender should do next." })));
    drawBoard();
  }

  function failure(text) {
    replace(verdict, h("h2", { id: "la-call-h", class: "la-h", text: "CyberStage prediction" }),
      h("div", { class: "la-empty la-error", role: "alert" }, icon("alert"), h("p", { text })));
  }

  function drawAttack(step, chain, act, at, out, pred = null) {
    const nextIdx = chain.findIndex((x) => x.start === step.cps[0].step_start) + 1;
    replace(attack,
      h("div", { class: "la-row" }, h("h2", { id: "la-attack-h", class: "la-h", text: "Attack in progress" }),
        h("span", { class: "la-live" }, h("span", { class: "la-pulse" }), "Injected")),
      h("p", { class: "la-target", text: `Intrusion ${name(step.scenario)} · a corporate network under attack` }),
      h("p", { class: "la-step", text: titleOf(step.action) }),
      h("p", { class: "la-step-sub", text: `${STAGE_NAME[step.stage] ?? step.stage}: ${ACTION_PLAIN[step.action] ?? ""}` }),
      mitre(step.action),
      h("dl", { class: "la-meta" },
        h("div", {}, h("dt", { text: "Recorded" }), h("dd", { text: utc(step.cps[0].step_start) })),
        h("div", {}, h("dt", { text: "Step length" }), h("dd", { text: (() => { const x = chain.find((c) => c.start === step.cps[0].step_start); return x ? dur(x.end - x.start) : "–"; })() })),
        h("div", {}, h("dt", { text: "Cut time" }), h("dd", { text: at < 0 ? "starting…" : `${Math.round(step.cps[at].checkpoint * 100)} % into the step` }))),
      h("ol", { class: "la-rail", "aria-label": "The intrusion, stage by stage" }, STAGES.map((sg) => {
        const items = chain.map((x, i) => [x, i]).filter(([x]) => STAGE_OF[x.attack] === sg);
        const active = items.some(([x]) => x.start === step.cps[0].step_start);
        return h("li", { class: `la-stage-col ${active ? "active" : ""}` }, h("p", { class: "la-stage-k", text: STAGE_NAME[sg] }),
          h("ul", {}, items.map(([x, i]) => {
            const now = x.start === step.cps[0].step_start;
            const done = x.start < step.cps[0].step_start;
            const revealed = out && i === nextIdx;
            const guessed = !out && pred && pred === x.attack && !done && !now;
            const cls = now ? "now" : revealed ? (out.correct ? "hit" : "miss") : guessed ? "guess" : done ? "done" : "";
            const tag = now ? "now" : revealed ? "actual next" : guessed ? "predicted" : null;
            return h("li", { class: `la-chip ${cls}`, title: titleOf(x.attack) }, h("span", { text: SHORT[x.attack] ?? titleOf(x.attack) }), tag && h("em", { text: tag }));
          })));
      })),
      out && nextIdx >= chain.length ? h("p", { class: `la-endnote ${out.correct ? "hit" : "miss"}`, text: "The recorded attack ended after this step." }) : null,
      h("div", { class: "la-prog", "aria-label": "Progress through the step" },
        h("div", { class: "la-prog-bar", style: `inline-size: ${at < 0 ? 4 : step.cps[at].checkpoint * 100}%` }),
        step.cps.map((c, i) => h("span", { class: `la-tick ${i <= at ? "on" : ""}`, style: `inset-inline-start: ${c.checkpoint * 100}%` }))),
      h("p", { class: "la-k", text: "The model is asked at 25, 50 and 75 % of the step; it only ever sees alerts before that moment." }));
  }

  function spark(act, tau) {
    if (!act?.bins?.length) return h("p", { class: "muted small", text: "Detector activity unavailable." });
    const bins = act.bins.filter((b) => b.t_start < tau).slice(-WINDOW_BINS);
    const tot = (b) => b.wazuh + b.suricata + b.aminer;
    const max = Math.max(1, ...bins.map(tot));
    const sum = bins.reduce((n, b) => n + tot(b), 0);
    return h("div", { class: "la-spark-w" },
      h("div", { class: "la-row" }, h("p", { class: "la-k", text: "Sensor alerts before the cut time" }),
        h("p", { class: "la-k", text: `${sum.toLocaleString()} in the last ${Math.round((bins.length * act.bin_s) / 60)} min` })),
      h("div", { class: "la-spark", role: "img", "aria-label": `${sum} alerts from Wazuh, Suricata and AMiner in the window before the cut time` },
        bins.map((b) => h("span", { class: "la-bar", style: `block-size: ${Math.max(3, Math.sqrt(tot(b) / max) * 100)}%` },
          ["aminer", "suricata", "wazuh"].map((s) => (b[s] ? h("i", { class: `la-${s}`, style: `flex-grow: ${b[s]}` }) : null))))),
      h("p", { class: "la-legend" }, ["wazuh", "suricata", "aminer"].map((s) => h("span", {}, h("i", { class: `la-${s}` }), name(s)))));
  }

  function drawCall(step, calls, out) {
    const last = calls[calls.length - 1];
    const res = last?.result;
    const head = h("div", { class: "la-row" }, h("h2", { id: "la-call-h", class: "la-h", text: "CyberStage prediction" }),
      h("span", { class: "la-model", text: last ? `Model ${last.model?.key ?? "held-out"} · never trained on this intrusion` : "Reading alerts…" }));
    if (!res) { replace(verdict, head, h("div", { class: "la-empty" }, icon("pulse"), h("p", { text: "Collecting the first alerts of the step…" }))); return; }
    const kids = [head];
    if (res.status !== "ok") {
      kids.push(h("p", { class: "la-next", text: "Not enough evidence yet" }), h("p", { class: "muted", text: "The model abstained at this cut time." }));
    } else {
      const top = (res.distribution?.next_action ?? []).slice(0, 3);
      kids.push(
        h("div", { class: "la-callhead" }, ring(top[0]?.vote_share ?? 0),
          h("div", {}, h("p", { class: "la-k", text: "Predicted next move" }),
            h("p", { class: "la-next", text: titleOf(res.prediction.next_action) }),
            h("p", { class: "la-stage" }, "Next stage ", h("strong", { text: STAGE_NAME[res.prediction.next_stage] ?? res.prediction.next_stage })))),
        h("p", { class: "la-plain", text: `Expected: ${ACTION_PLAIN[res.prediction.next_action] ?? ""}.` }),
        mitre(res.prediction.next_action),
        h("ul", { class: "la-votes", "aria-label": "Agreement among the 500 trees" }, top.map((c) =>
          h("li", {}, h("span", { class: "la-vk", text: titleOf(c.class) }),
            h("span", { class: "la-vbar" }, h("i", { style: `inline-size: ${Math.max(1, c.vote_share * 100)}%` })),
            h("span", { class: "la-vv", text: pct(c.vote_share) })))));
    }
    kids.push(h("ol", { class: "la-cps", "aria-label": "Calls as the step progressed" }, step.cps.map((c, i) => {
      const r = calls[i]?.result;
      return h("li", { class: r ? "on" : "" }, h("span", { class: "la-cp-k", text: `${Math.round(c.checkpoint * 100)} % into the step` }),
        h("span", { text: !r ? "…" : r.status === "ok" ? titleOf(r.prediction.next_action) : "abstained" }),
        h("span", { class: "la-cp-n", text: r?.evidence ? `${r.evidence.alerts_in_recency_horizon.toLocaleString()} alerts read` : "" }));
    })));
    if (out) {
      kids.push(h("div", { class: `la-verdict ${out.correct ? "hit" : "miss"}` }, icon(out.correct ? "check" : "alert"),
        h("div", {}, h("p", { class: "la-vt", text: out.correct ? "Correct call" : "Missed call" }),
          h("p", { text: `The attacker's recorded next move: ${titleOf(out.truth.next_action)} (${STAGE_NAME[out.truth.next_stage] ?? out.truth.next_stage}).` }))));
    }
    replace(verdict, kids);
  }

  function drawSensors(act, tau, seen) {
    const head = h("div", { class: "la-row" }, h("h2", { id: "la-sens-h", class: "la-h", text: "What the sensors saw" }),
      h("span", { class: "la-k", text: seen?.err ? "" : seen ? `${seen.total.toLocaleString()} alerts in the 15 min before the cut` : "Reading sensors…" }));
    const max = Math.max(1, ...(seen?.types ?? []).map((x) => x.count));
    replace(sensors, head,
      seen && seen.types.length
        ? h("ol", { class: "la-types", "aria-label": "Most frequent alert types before the cut time" }, seen.types.slice(0, 6).map((x) =>
          h("li", {},
            h("span", { class: `la-src la-${x.source}`, text: SRC_NAME[x.source] ?? x.source }),
            h("span", { class: "la-tdesc" }, h("span", { text: alertDesc(x.alert_type) ?? x.alert_type }), h("code", { text: x.alert_type.length > 28 ? x.alert_type.slice(0, 26) + "…" : x.alert_type })),
            h("span", { class: "la-tbar" }, h("i", { class: `la-${x.source}`, style: `inline-size: ${Math.max(2, (x.count / max) * 100)}%` })),
            h("span", { class: "la-tn", text: x.count.toLocaleString() }))))
        : h("p", { class: "muted", text: seen?.err ? seen.err : seen ? "No alerts in the 15 minutes before the cut: the model reads the longer history." : "Collecting the first alerts…" }),
      seen?.host_roles?.length ? h("p", { class: "la-roles" }, "Hosts involved: ", seen.host_roles.slice(0, 4).map((r) => h("span", { class: "la-role", text: `${r.host_role.replace(/_/g, " ")} · ${r.count.toLocaleString()}` }))) : null,
      spark(act, tau));
  }

  function drawWhy(step, calls, out) {
    const res = [...calls].reverse().find((c) => c.result.status === "ok")?.result ?? calls[calls.length - 1]?.result;
    const head = h("h2", { id: "la-why-h", class: "la-h", text: "Why this call" });
    if (!res) { replace(why, head, h("div", { class: "la-empty" }, icon("layers"), h("p", { class: "muted", text: "Waiting for the first prediction…" }))); return; }
    const ev = res.evidence ?? {}, win = ev.alerts_in_last_s ?? {};
    const trained = res.model?.trained_on_scenarios ?? [];
    const next = res.prediction?.next_action;
    replace(why, head,
      h("p", { class: "la-k", text: "Alerts the model counted before the cut" }),
      h("dl", { class: "la-ev" }, [["10", "last 10 s"], ["60", "last minute"], ["300", "last 5 min"], ["900", "last 15 min"]].map(([k, l]) =>
        h("div", {}, h("dd", { text: (win[k] ?? 0).toLocaleString() }), h("dt", { text: l })))),
      h("ul", { class: "la-facts-list" },
        h("li", {}, icon("pulse"), `Last alert ${ev.secs_since_last_alert !== undefined ? dur(ev.secs_since_last_alert) : "–"} before the cut; ${(ev.alerts_in_recency_horizon ?? 0).toLocaleString()} alerts in the 2-hour memory window`),
        h("li", {}, icon("eye"), `Detectors observing: ${(ev.detectors_observed ?? []).map((d) => SRC_NAME[d] ?? d).join(", ") || "none"}`),
        h("li", {}, icon("check"), `${Math.round((ev.unknown_type_fraction ?? 0) * 100)} % of recent alerts were of a type the model has never seen`),
        h("li", {}, icon("model"), `Trained on ${trained.length} other intrusions (${trained.map(name).join(", ")}), never on ${name(step.scenario)}`)),
      next ? h("div", { class: "la-play" }, h("p", { class: "la-play-k" }, icon("shield"), `If the next move is ${titleOf(next).toLowerCase()}: suggested response`),
        h("p", { text: PLAYBOOK[next] ?? "" }), h("p", { class: "la-play-n", text: "Analyst playbook written for this demo, not model output." })) : null);
  }

  function drawBoard() {
    const { n, ok } = st.score;
    replace(board,
      h("div", { class: "la-score" }, h("p", { class: "la-k", text: "Correct calls this session" }),
        h("p", { class: "la-score-v", text: n ? `${ok} / ${n}` : "–" })),
      h("ol", { class: "la-log" }, st.log.length ? st.log.map((o) =>
        h("li", { class: o.correct ? "hit" : "miss" }, icon(o.correct ? "check" : "alert"),
          h("span", { class: "la-log-s", text: `${name(o.step.scenario)} · ${titleOf(o.step.action)}` }),
          h("span", { class: "muted", text: `called ${o.predicted ? titleOf(o.predicted.next_action) : "nothing"} · actual ${titleOf(o.truth.next_action)}` })))
        : h("li", { class: "muted", text: "Injected attacks will be listed here." })));
    replace(note, "Each injection replays one step of a real intrusion recorded in the AIT-ADS dataset. The answering model is the cross-validation fold that never trained on that intrusion; every call is computed live from the alerts before the cut time, then checked against what the attacker actually did next.");
  }
}
