// Phase 10: analyst investigations, kept in this browser (localStorage, key nsr.investigations.v1). No server storage
// exists and the back end is out of scope (plan §2 D3), so the page says where the data lives and offers a JSON backup.
//
// One investigation = one source (a simulation run of one template, or one recorded AIT-ADS session) plus the analyst's
// notes, bookmarks, important-evidence marks, findings (each linked to evidence references), open questions, a
// conclusion, and — recorded sources only — the prediction envelopes the analyst chose to keep, exactly as the server
// sent them. Evidence references are typed ({type, id, label, t}) and resolve against the source's own records, so a
// finding always points at a record that exists.
//
// Safety: every storage access is guarded (the app works without storage); a write that cannot be stored (blocked,
// full, or larger than the cap) is reported to the caller and nothing is lost in memory; nothing is deleted without
// the caller's explicit request (the views confirm first); the stored shape carries a version.
import { INVESTIGATIONS_KEY } from "./config.js";

export const VERSION = 1;
export const MAX_BYTES = 2_000_000;
const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const changed = () => globalThis.dispatchEvent?.(new Event("investigations"));

export const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
export const sourceKey = (src) => (src?.template ? `sim:${src.template}` : src?.session_id ?? null);

export function listInvestigations(s = storage()) {
  try {
    const v = JSON.parse(s?.getItem(INVESTIGATIONS_KEY) ?? "null");
    return v?.v === VERSION && Array.isArray(v.items) ? v.items.filter((x) => x && typeof x.id === "string" && x.source).map(normal) : [];
  } catch { return []; }
}

// a stored or imported item always has its lists and strings, so the views never meet a missing field
const LISTS = ["notes", "bookmarks", "important", "findings", "questions", "predictions"];
function normal(x) {
  const y = { ...x, title: typeof x.title === "string" ? x.title : "Untitled investigation", conclusion: typeof x.conclusion === "string" ? x.conclusion : "",
    kind: x.kind === "recorded" ? "recorded" : "simulation", created: +x.created || 0, updated: +x.updated || +x.created || 0 };
  for (const k of LISTS) y[k] = Array.isArray(x[k]) ? x[k].filter((e) => e && typeof e === "object") : [];
  return y;
}

function write(items, s) {
  const text = JSON.stringify({ v: VERSION, items });
  if (text.length > MAX_BYTES) return { ok: false, reason: "This investigation store would exceed 2 MB in this browser. Export a backup and delete older investigations first." };
  if (!s) return { ok: false, reason: "This browser does not allow the page to store data (private mode or blocked storage). Nothing was saved." };
  try { s.setItem(INVESTIGATIONS_KEY, text); } catch { return { ok: false, reason: "The browser refused to store the investigation (storage full or blocked). Nothing was saved." }; }
  changed();
  return { ok: true };
}

const blank = (kind, source, title, at) => ({ id: newId("inv"), kind, source, title, created: at, updated: at,
  notes: [], bookmarks: [], important: [], findings: [], questions: [], conclusion: "", predictions: [] });

export function createInvestigation({ kind, source, title }, s = storage(), at = Date.now()) {
  if (!["simulation", "recorded"].includes(kind) || !sourceKey(source)) return { ok: false, reason: "Unknown investigation source." };
  const item = blank(kind, source, title, at);
  const r = write([...listInvestigations(s), item], s);
  return r.ok ? { ok: true, item } : r;
}

export const getInvestigation = (id, s = storage()) => listInvestigations(s).find((x) => x.id === id) ?? null;
// the most recently updated investigation of a source (so a bookmark lands in the investigation already open for it)
export const latestFor = (key, s = storage()) =>
  listInvestigations(s).filter((x) => sourceKey(x.source) === key).sort((a, b) => b.updated - a.updated)[0] ?? null;

// apply fn to a copy and store it; returns {ok, item} or {ok: false, reason}
export function updateInvestigation(id, fn, s = storage(), at = Date.now()) {
  const items = listInvestigations(s), i = items.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, reason: "This investigation no longer exists in this browser." };
  const item = structuredClone(items[i]);
  fn(item);
  item.updated = at;
  items[i] = item;
  const r = write(items, s);
  return r.ok ? { ok: true, item } : r;
}

export function deleteInvestigation(id, s = storage()) {
  return write(listInvestigations(s).filter((x) => x.id !== id), s);
}

// an evidence reference: what it points at, a human label, and its time (simulated seconds, or epoch for recorded data)
export const ref = (type, id, label, t = null) => ({ type, id: String(id), label, t });
export const sameRef = (a, b) => a.type === b.type && a.id === b.id;

// mutators used by the views (pure on the item)
export const ops = {
  addNote: (text, at = Date.now()) => (x) => { x.notes.push({ id: newId("n"), text, at }); },
  toggleBookmark: (r, at = Date.now()) => (x) => {
    const i = x.bookmarks.findIndex((b) => sameRef(b.ref, r));
    if (i >= 0) x.bookmarks.splice(i, 1); else x.bookmarks.push({ ref: r, at });
  },
  toggleImportant: (r) => (x) => {
    const i = x.important.findIndex((b) => sameRef(b, r));
    if (i >= 0) x.important.splice(i, 1); else x.important.push(r);
  },
  addFinding: (text, evidence = [], at = Date.now()) => (x) => { x.findings.push({ id: newId("f"), text, evidence, at }); },
  linkEvidence: (findingId, r) => (x) => {
    const f = x.findings.find((y) => y.id === findingId);
    if (f && !f.evidence.some((e) => sameRef(e, r))) f.evidence.push(r);
  },
  addQuestion: (text, at = Date.now()) => (x) => { x.questions.push({ id: newId("q"), text, resolved: false, at }); },
  toggleQuestion: (qid) => (x) => { const q = x.questions.find((y) => y.id === qid); if (q) q.resolved = !q.resolved; },
  remove: (list, id) => (x) => { x[list] = x[list].filter((y) => y.id !== id); },
  conclude: (text) => (x) => { x.conclusion = text; },
  keepPrediction: (env, at = Date.now()) => (x) => {
    if (!x.predictions.some((p) => p.env.request_id === env.request_id)) x.predictions.push({ env, at });
  },
};

// backup and restore: a JSON document with the version; restore adds investigations whose id is not already present
export function exportBackup(s = storage()) { return JSON.stringify({ v: VERSION, kind: "cyberstage.investigations", items: listInvestigations(s) }, null, 1); }
export function importBackup(text, s = storage()) {
  let v; try { v = JSON.parse(text); } catch { return { ok: false, reason: "That file is not JSON." }; }
  if (v?.kind !== "cyberstage.investigations" || v.v !== VERSION || !Array.isArray(v.items)) return { ok: false, reason: "That file is not a CyberStage investigations backup (version 1)." };
  const have = listInvestigations(s), ids = new Set(have.map((x) => x.id));
  const add = v.items.filter((x) => x && typeof x.id === "string" && x.source && !ids.has(x.id));
  const r = write([...have, ...add], s);
  return r.ok ? { ok: true, added: add.length } : r;
}
