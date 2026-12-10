// Recipes kept in the browser (design §9.4): a 410 session_lost_on_restart carries no recipe, so the page keeps
// {session_id, recipe} for the sessions it has seen. Only recipes (no IPs, alerts or labels); at most MAX_RECIPES,
// oldest dropped first. Every storage access is guarded: the dashboard works without storage.
import { MAX_RECIPES, RECIPES_KEY } from "./config.js";

// the shell listens, to clear "Restarted" once nothing lost is left to reload (no-op outside a browser)
const changed = () => globalThis.dispatchEvent?.(new Event("recipes"));

export function loadRecipes(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage?.getItem(RECIPES_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.session_id === "string" && r.recipe) : [];
  } catch {
    return [];
  }
}

export function rememberRecipe(view, storage = globalThis.localStorage) {
  if (!view?.session_id || !view.recipe) return loadRecipes(storage);
  const rest = loadRecipes(storage).filter((r) => r.session_id !== view.session_id);
  const next = [...rest, { session_id: view.session_id, scenario: view.recipe.scenario, recipe: view.recipe }]
    .slice(-MAX_RECIPES);
  try { storage?.setItem(RECIPES_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  changed();
  return next;
}

export function forgetRecipe(sessionId, storage = globalThis.localStorage) {
  const next = loadRecipes(storage).filter((r) => r.session_id !== sessionId);
  try { storage?.setItem(RECIPES_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  changed();
  return next;
}
