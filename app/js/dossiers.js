// Phase 10: saved dossiers, kept in this browser (localStorage, key nsr.dossiers.v1), next to the investigations they came
// from (plan §2 D3: no server storage, no new back end). A dossier is the built snapshot (js/dossier/build.js) plus the
// two fields the analyst may edit afterwards: notes and conclusion. Writes are guarded like the investigation store.
import { DOSSIERS_KEY } from "./config.js";
import { newId } from "./investigations.js";

export const VERSION = 1;
export const MAX_BYTES = 4_000_000;
const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function listDossiers(s = storage()) {
  try {
    const v = JSON.parse(s?.getItem(DOSSIERS_KEY) ?? "null");
    return v?.v === VERSION && Array.isArray(v.items)
      ? v.items.filter((x) => x && typeof x.id === "string" && x.doc?.sections?.length).map((x) => ({ notes: "", conclusion: "", ...x })) : [];
  } catch { return []; }
}
function write(items, s) {
  const text = JSON.stringify({ v: VERSION, items });
  if (text.length > MAX_BYTES) return { ok: false, reason: "The saved dossiers would exceed 4 MB in this browser. Export or delete older dossiers first." };
  if (!s) return { ok: false, reason: "This browser does not allow the page to store data. Nothing was saved; you can still print the preview." };
  try { s.setItem(DOSSIERS_KEY, text); } catch { return { ok: false, reason: "The browser refused to store the dossier (storage full or blocked). Nothing was saved." }; }
  return { ok: true };
}

export const getDossier = (id, s = storage()) => listDossiers(s).find((x) => x.id === id) ?? null;
// id: pass the id the dossier was built with (newDossierId), so its identification section names it
export const newDossierId = () => newId("dos");
export function saveDossier({ id = newDossierId(), doc, investigationId, notes = "", conclusion = "" }, s = storage(), at = Date.now()) {
  const item = { id, investigationId, created: at, updated: at, notes, conclusion, doc: { ...doc, id } };
  const r = write([...listDossiers(s), item], s);
  return r.ok ? { ok: true, item } : r;
}
export function updateDossier(id, { notes, conclusion }, s = storage(), at = Date.now()) {
  const items = listDossiers(s), i = items.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, reason: "This dossier no longer exists in this browser." };
  items[i] = { ...items[i], notes: notes ?? items[i].notes, conclusion: conclusion ?? items[i].conclusion, updated: at };
  const r = write(items, s);
  return r.ok ? { ok: true, item: items[i] } : r;
}
export const deleteDossier = (id, s = storage()) => write(listDossiers(s).filter((x) => x.id !== id), s);

// Phase 11 M0 (D-2): backup and restore as a versioned JSON file. Restore adds only dossiers whose id is not already
// present (never overwrites) and refuses anything that is not a complete version-1 dossier backup.
export const BACKUP_KIND = "cyberstage.dossiers";
const validItem = (x) => x && typeof x.id === "string" && x.id && typeof x.doc?.title === "string"
  && Array.isArray(x.doc.sections) && x.doc.sections.length > 0 && (x.doc.kind === "recorded" || x.doc.kind === "simulation");
export function exportDossiers(s = storage()) { return JSON.stringify({ v: VERSION, kind: BACKUP_KIND, items: listDossiers(s) }, null, 1); }
export function importDossiers(text, s = storage()) {
  let v; try { v = JSON.parse(text); } catch { return { ok: false, reason: "That file is not JSON. Nothing was imported." }; }
  if (v?.kind !== BACKUP_KIND || v.v !== VERSION || !Array.isArray(v.items)) return { ok: false, reason: "That file is not a CyberStage dossier backup (version 1). Nothing was imported." };
  if (!v.items.every(validItem)) return { ok: false, reason: "The backup contains an incomplete or damaged dossier. Nothing was imported." };
  const have = listDossiers(s), ids = new Set(have.map((x) => x.id));
  const add = v.items.filter((x) => !ids.has(x.id));
  if (!add.length) return { ok: true, added: 0, skipped: v.items.length };
  const r = write([...have, ...add], s);
  return r.ok ? { ok: true, added: add.length, skipped: v.items.length - add.length } : r;
}
