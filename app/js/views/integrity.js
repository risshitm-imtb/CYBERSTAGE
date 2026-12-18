// Data Integrity (Phase 8, Investigation Workspace): the trusted raw-data manifest the server loaded at start, and its
// record of every scenario file (GET /status, GET /scenarios). Read only. The server re-hashes a scenario's files
// against these records whenever a session starts; this screen shows the records, it does not re-verify anything.
// Phase 10.2: a plain introduction; SHA-256 as a digital fingerprint; the three things kept apart (the manifest, the check at
// session load, this page); the counts; and, per scenario, the verification results the server actually reported for the
// sessions it holds now (GET /sessions, read only), or "not checked since the server started".
import * as api from "../api.js";
import { h, replace } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { errorFrame } from "../components/state.js";
import { MISSING, int, shortHash } from "../model/format.js";
import { isTechnical } from "../components/tech.js";

export function mount(root, ctx) {
  let alive = true;
  const kpis = h("div", { class: "kpis ig-kpis" }), body = h("div", { class: "ig-body", "aria-live": "polite" }, h("div", { class: "skeleton ig-skel", "aria-hidden": "true" }));
  // Phase 10: the verdict first; the manifest figures, hashes and the file table under Technical details (unchanged)
  const verdict = h("section", { class: "ig-verdict", "aria-live": "polite" }, h("p", { class: "gl-v", text: "Checking the records…" }));
  let scenSum = null, checks = null;
  const counts = h("dl", { class: "ig-counts", "aria-live": "polite" });
  replace(root,
    h("header", { class: "sim-head" }, h("div", { class: "sim-head-t" },
      h("h1", { text: "Data integrity" }),
      h("p", { class: "sim-lead", text: "CyberStage maintains a trusted record of its expected dataset files. Before a scenario is loaded, the server checks that the files match the recorded fingerprints and sizes." }))),
    verdict,
    h("ol", { class: "ig-three", "aria-label": "Three different things" },
      h("li", {}, h("p", { class: "mw-k", text: "The trusted manifest" }), h("p", { class: "mw-t", text: "A file kept with CyberStage that records, for every expected dataset file, its size, its line count and its SHA-256 fingerprint. The server reads it once when it starts." })),
      h("li", {}, h("p", { class: "mw-k", text: "The check when a session loads" }), h("p", { class: "mw-t", text: "When you start an investigation, the server re-computes the fingerprint of each of that scenario's files before, during and after reading them. A session only becomes ready if every file matches." })),
      h("li", {}, h("p", { class: "mw-k", text: "What this page shows" }), h("p", { class: "mw-t", text: "The manifest's records, whether each file is present, and the results of checks that sessions on the server have already done. Opening this page does not check any file again." }))),
    h("p", { class: "ig-fp small" }, h("strong", { text: "What is a SHA-256 fingerprint? " }), "A 64-character code computed from every byte of a file. Change a single byte and the code changes completely, so a matching fingerprint means the file is exactly the one that was recorded."),
    counts,
    h("details", { class: "tech", open: isTechnical() },
      h("summary", {}, icon("layers"), h("span", { text: "Technical details: manifest, fingerprints and every file" })),
      h("div", { class: "tech-b" }, kpis, body)));
  function drawVerdict() {
    const m = ctx.status?.raw_data_manifest, ok = m?.ok && scenSum && !scenSum.error && !scenSum.missing;
    verdict.dataset.state = !m ? "wait" : ok ? "ok" : scenSum || !m.ok ? "bad" : "wait";
    replace(verdict,
      h("p", { class: "gl-k" }, h("span", { class: "gl-dot", "aria-hidden": "true" }), "Verdict"),
      h("p", { class: "gl-v", text: !m ? "Waiting for the server" : !m.ok ? "The manifest is not loaded: recorded data cannot be used" : !scenSum ? "Manifest loaded; checking the files…" : scenSum.error ? "Manifest loaded, but the file list could not be read"
        : scenSum.missing ? `${int(scenSum.missing)} recorded file${scenSum.missing === 1 ? " is" : "s are"} missing` : "Every expected file is present and listed in the manifest" }),
      scenSum && !scenSum.error && h("p", { class: "gl-s", text: `${int(scenSum.scenarios)} recorded attacks · ${int(scenSum.files)} files. Each file is re-hashed against the manifest when a session loads it; this page shows the records, it does not re-verify anything itself.` }));
  }
  const kpi = (k, v, s) => h("div", { class: "kpi" }, h("p", { class: "kpi-label", text: k }), h("p", { class: "kpi-value", text: v }), s && h("p", { class: "kpi-s muted small", text: s }));
  function head() {
    const m = ctx.status?.raw_data_manifest;
    replace(kpis,
      kpi("Manifest", m ? (m.ok ? "Loaded" : "Not loaded") : MISSING, m?.error ?? "Read once at server start"),
      kpi("Files recorded", m ? int(m.files) : MISSING, "Wazuh, AMiner and host configuration"),
      kpi("Manifest SHA-256", m ? shortHash(m.manifest_sha256, 12) : MISSING, "Of the manifest file itself"));
  }
  // per scenario: what the sessions the server holds now report (a ready session verified every file; a failed one may
  // report a mismatch or a missing file). Nothing is re-checked here.
  function drawCounts() {
    const v = (k, val, sub) => h("div", {}, h("dt", { text: k }), h("dd", {}, h("span", { class: "ig-n", text: val }), sub && h("span", { class: "muted xs", text: sub })));
    const ver = checks ? Object.values(checks).filter((c) => c === "verified").length : null, bad = checks ? Object.values(checks).filter((c) => c === "mismatch").length : null;
    replace(counts,
      v("Recorded scenarios", scenSum && !scenSum.error ? int(scenSum.scenarios) : MISSING),
      v("Expected scenario files", scenSum && !scenSum.error ? int(scenSum.files) : MISSING, ctx.status?.raw_data_manifest ? `the manifest records ${int(ctx.status.raw_data_manifest.files)} files in all` : null),
      v("Files present", scenSum && !scenSum.error ? int(scenSum.files - scenSum.missing) : MISSING, scenSum?.missing ? `${int(scenSum.missing)} missing` : "none missing"),
      v("Verified at session load", checks ? `${int(ver)} of ${int(scenSum?.scenarios ?? 0)}` : MISSING, checks ? "scenarios with a session on the server now" : "session list not available"),
      v("Mismatched files reported", checks ? int(bad) : MISSING, "by a session's check"));
  }
  head(); drawVerdict(); drawCounts();
  api.listSessions().then((r) => {
    if (!alive || !r.ok) return;
    checks = {};
    for (const x of r.data.sessions ?? []) {
      const sc = x.recipe?.scenario; if (!sc) continue;
      const files = Object.values(x.integrity?.files ?? {});
      if (x.state === "ready" && files.length && files.every((f) => f.verified_before_read)) checks[sc] = "verified";
      else if (x.state === "failed" && /integrity|raw_file_missing/.test(x.error?.code ?? "")) checks[sc] = checks[sc] ?? "mismatch";
    }
    drawCounts();
  });
  api.getScenarios().then((r) => {
    if (!alive) return;
    if (!r.ok) { scenSum = { error: true }; drawVerdict(); return replace(body, h("div", { class: "panel flush" }, errorFrame(r))); }
    const rows = r.data.scenarios.flatMap((s) => Object.entries(s.files).map(([name, f], i) => h("tr", {},
      i === 0 ? h("th", { scope: "rowgroup", rowspan: String(Object.keys(s.files).length), text: s.scenario }) : null,
      h("td", { class: "mono", text: name }),
      h("td", {}, h("span", { class: `ig-ok ${f.present ? "yes" : "no"}` }, icon(f.present ? "check" : "close"), f.present ? "Present" : "Missing")),
      h("td", { class: "n num", text: int(f.bytes) }),
      h("td", { class: "n num", text: f.lines === null || f.lines === undefined ? "not counted" : int(f.lines) }),
      h("td", { class: "mono", title: f.sha256, text: shortHash(f.sha256, 16) }))));
    const missing = r.data.scenarios.reduce((n, s) => n + Object.values(s.files).filter((f) => !f.present).length, 0);
    scenSum = { scenarios: r.data.scenarios.length, files: r.data.scenarios.reduce((n, s) => n + Object.keys(s.files).length, 0), missing }; drawVerdict(); drawCounts();
    replace(body,
      h("p", { class: "muted small ig-sum" }, `${r.data.scenarios.length} scenarios · ${missing ? `${missing} file(s) missing` : "every recorded file present"} · scenarios manifest `,
        h("span", { class: "mono", text: shortHash(r.data.raw_data_manifest_sha256, 16) })),
      h("div", { class: "panel flush ig-table-wrap", tabindex: "0", role: "region", "aria-label": "Recorded scenario files (scrolls sideways on narrow screens)" },
        h("table", { class: "table ig-table" },
          h("caption", { class: "visually-hidden", text: "Recorded scenario files" }),
          h("thead", {}, h("tr", {}, ["Scenario", "File", "State", "Bytes", "Lines", "SHA-256"].map((t) => h("th", { scope: "col", class: /Bytes|Lines/.test(t) ? "n" : null, text: t })))),
          h("tbody", {}, rows))));
  });
  return { unmount() { alive = false; }, onStatus() { head(); drawVerdict(); drawCounts(); } };
}
