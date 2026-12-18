// Overview view models (Phase 6 S3). Pure: no DOM, no network, nothing from the reference overlay (import-graph test).
// Every value comes from GET /status, /scenarios, /model or /sessions as served. /scenarios line and byte counts are the
// raw-data manifest's records (the server checks only that each file exists), so they are raw log lines, never alerts;
// deduplicated alert counts exist only per loaded session (GET /sessions -> data). A row is "ok" (green) only when a
// served field supports it; no answer is "unknown", never green.
import { describe } from "./errors.js";
import { MISSING, int, shortHash, utc } from "./format.js";
import { liveCount, sessionRow } from "./sessions.js";

const STATE_ORDER = ["ready", "queued", "loading", "verifying", "failed"];

// decimal units, as file managers show them: 632912134 -> "633 MB", 8693273 -> "8.7 MB", 17420 -> "17 kB"
export function bytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return MISSING;
  const units = ["B", "kB", "MB", "GB", "TB"];
  let v = n, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${i && v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function telemetry(resp) {
  const rows = (resp?.scenarios ?? []).map(({ scenario, files = {} }) => {
    const f = (name) => files[name] ?? null;
    const w = f(`${scenario}_wazuh.json`), a = f(`${scenario}_aminer.json`), y = f(`${scenario}.yaml`);
    const all = Object.values(files);
    return {
      scenario, wazuhLines: w?.lines ?? null, aminerLines: a?.lines ?? null,
      wazuhBytes: w?.bytes ?? null, aminerBytes: a?.bytes ?? null, yamlBytes: y?.bytes ?? null,
      files: [["Scenario YAML", y], ["Wazuh log", w], ["AMiner log", a]].map(([label, x]) => ({ label, present: !!x?.present, bytes: x?.bytes ?? null })),
      present: all.filter((x) => x.present).length, total: all.length,
      missing: Object.entries(files).filter(([, x]) => !x.present).map(([n]) => n),
    };
  });
  const sum = (k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
  return {
    rows, manifestSha: resp?.raw_data_manifest_sha256 ?? null,
    wazuhLines: sum("wazuhLines"), aminerLines: sum("aminerLines"),
    present: sum("present"), files: sum("total"), missing: rows.flatMap((r) => r.missing), complete: rows.filter((r) => r.total && r.present === r.total).length,
    maxWazuh: Math.max(0, ...rows.map((r) => r.wazuhLines ?? 0)), maxAminer: Math.max(0, ...rows.map((r) => r.aminerLines ?? 0)),
  };
}

export function stateBreakdown(sessions) {
  const rank = (s) => (STATE_ORDER.includes(s) ? STATE_ORDER.indexOf(s) : STATE_ORDER.length);
  const e = Object.entries(sessions ?? {}).filter(([, n]) => n > 0).sort(([a], [b]) => rank(a) - rank(b));
  return e.length ? e.map(([s, n]) => `${n} ${s}`).join(" · ") : "None held";
}

// §A. Each tile: { key, label, value, sub } or { key, label, pending: true } while its source has not answered, or
// { key, label, value: "—", sub: <why> } when the source failed. No trends, no comparisons, no percentages.
export function kpis({ status, statusErr, scen, scenErr, model, modelErr }) {
  const st = !statusErr && status, tel = scen ? telemetry(scen) : null;
  const tile = (key, label, ok, err, make) =>
    ok ? { key, label, ...make() } : err ? { key, label, value: MISSING, sub: describe(err).title } : { key, label, pending: true };
  return [
    tile("sessions", "Sessions held", st, statusErr, () => ({ value: int(liveCount(st.sessions)), sub: stateBreakdown(st.sessions) })),
    tile("scenarios", "Scenarios on disk", tel, scenErr, () => ({ value: int(tel.complete), unit: `of ${int(tel.rows.length)}`,
      sub: `${int(tel.present)} of ${int(tel.files)} files present` })),
    tile("wazuh", "Wazuh raw log lines", tel, scenErr, () => ({ value: int(tel.wazuhLines), sub: "Lines, not alerts" })),
    tile("aminer", "AMiner raw log lines", tel, scenErr, () => ({ value: int(tel.aminerLines), sub: "Lines, not alerts" })),
    tile("model", "Model", model, modelErr, () => ({ value: model.model_id, mono: true,
      sub: `${int(model.models?.length)} models · commit ${shortHash(model.training_commit, 8)}` })),
    tile("manifest", "Raw-data manifest", st, statusErr, () => (st.raw_data_manifest?.ok
      ? { value: int(st.raw_data_manifest.files), unit: "files", sub: `SHA-256 ${shortHash(st.raw_data_manifest.manifest_sha256, 8)}` }
      : { value: MISSING, sub: "Not loaded" })),
  ];
}

const row = (key, label, state, word, detail) => ({ key, label, state, word, detail });

// a ready session's raw files were re-hashed against the manifest before reading, and again while (logs) or after
// (YAML) they were read: integrity.files[*].verified_before_read && (verified_during_read || verified_after_parse)
export function sessionVerified(v) {
  const files = Object.values(v.integrity?.files ?? {});
  return files.length > 0 && files.every((f) => f.verified_before_read === true && (f.verified_during_read === true || f.verified_after_parse === true));
}

// §E. System integrity from actual API answers only.
export function integrity({ status, statusErr, scen, scenErr, model, sessions }) {
  const st = !statusErr && status;
  const out = [];
  if (statusErr) { const d = describe(statusErr); out.push(row("api", "API connection", "bad", "No answer", d.title)); }
  else if (st) out.push(row("api", "API connection", "ok", "Connected", `GET /status answered · instance ${st.instance_id} · up since ${utc(st.started_utc)}`));
  else out.push(row("api", "API connection", "unknown", "Waiting", "No GET /status answer yet"));

  if (!st) out.push(row("ready", "Server readiness", "unknown", "Unknown", "Needs a /status answer"));
  else if (st.ready) out.push(row("ready", "Server readiness", "ok", "Ready", "Model set and raw-data manifest both loaded"));
  else out.push(row("ready", "Server readiness", "bad", "Not ready",
    [st.models?.error, st.raw_data_manifest?.error].filter(Boolean).join("; ") || "The server reports ready: false"));

  const m = st?.raw_data_manifest;
  if (!m) out.push(row("manifest", "Raw-data manifest", "unknown", "Unknown", "Needs a /status answer"));
  else if (m.ok) out.push(row("manifest", "Raw-data manifest", "ok", "Loaded",
    `${int(m.files)} files listed; the manifest's own hash was checked at server start (${shortHash(m.manifest_sha256, 8)})`));
  else out.push(row("manifest", "Raw-data manifest", "bad", "Failed", m.error ?? "Not loaded"));

  if (scen) {
    const t = telemetry(scen);
    if (m?.ok && t.manifestSha !== m.manifest_sha256)
      out.push(row("files", "Scenario files", "bad", "Mismatch", "/scenarios and /status name different manifests"));
    else if (t.missing.length || !t.files)
      out.push(row("files", "Scenario files", "bad", "Missing", t.files ? `${t.missing.length} missing: ${t.missing.join(", ")}` : "No scenario files listed"));
    else out.push(row("files", "Scenario files", "ok", "Present",
      `${int(t.present)} of ${int(t.files)} files on disk across ${int(t.rows.length)} scenarios; hashes are checked when a session loads`));
  } else out.push(row("files", "Scenario files", "unknown", scenErr ? "Unavailable" : "Waiting", scenErr ? describe(scenErr).title : "Waiting for GET /scenarios"));

  const ms = st?.models;
  if (!ms) out.push(row("models", "Model set", "unknown", "Unknown", "Needs a /status answer"));
  else if (ms.ready && ms.loaded?.length) {
    const want = model?.models, all = !want || want.every((k) => ms.loaded.includes(k));
    out.push(all
      ? row("models", "Model set", "ok", "Verified", `${int(ms.loaded.length)}${want ? ` of ${int(want.length)}` : ""} models loaded and verified at server start (${ms.load_seconds} s)`)
      : row("models", "Model set", "bad", "Incomplete", `GET /model lists ${want.filter((k) => !ms.loaded.includes(k)).join(", ")}, which /status does not report loaded`));
  } else out.push(row("models", "Model set", "bad", "Not loaded", ms.error ?? "No model loaded"));

  const ready = (sessions?.sessions ?? []).filter((v) => v.state === "ready");
  if (!sessions) out.push(row("sessions", "Loaded session data", "unknown", "Waiting", "Waiting for GET /sessions"));
  else if (!ready.length) out.push(row("sessions", "Loaded session data", "unknown", "None loaded", "No ready session; raw files are re-hashed each time one loads"));
  else {
    const bad = ready.filter((v) => !sessionVerified(v));
    out.push(bad.length
      ? row("sessions", "Loaded session data", "bad", "Check", `${bad.length} of ${ready.length} ready sessions lack a verification flag`)
      : row("sessions", "Loaded session data", "ok", "Verified", `${ready.length} ready ${ready.length === 1 ? "session" : "sessions"}: every raw file re-hashed before and while it was read`));
  }
  return out;
}

// §B. Sessions as GET /sessions lists them (a list read names no session, so it never extends an idle timer).
export function sessionRows(list, nowMs) {
  return (list?.sessions ?? []).map((v) => {
    const r = sessionRow(v, nowMs), src = v.data?.alerts_by_source ?? null;
    return { ...r, total: v.data?.alerts ?? null, wazuh: src?.wazuh ?? null, suricata: src?.suricata ?? null, aminer: src?.aminer ?? null,
             verified: v.state === "ready" ? sessionVerified(v) : null };
  });
}
