// Routes (expo). Five areas, each with a few pages (tabs), plus a full-screen Presentation Mode:
//   Live Attack (the landing area) · Attack Simulation · Investigations · AI Model · System.
// Compatibility: every earlier address still opens the matching page and the router rewrites the address to the current
// one (`redirect`): Phase 9's Command Center chapters, Phase 7's #/judge/<stage>, Phase 5–8's #/sessions. An unknown route
// opens Live Attack; a malformed replay id goes to the System overview, as before.
export const AREAS = [
  { key: "live", title: "Live Attack", icon: "target", blurb: "Inject an attack; the model calls the next move" },   // expo
  { key: "simulation", title: "Attack Simulation", icon: "radar", blurb: "Watch a simulated attack unfold" },
  { key: "investigations", title: "Investigations", icon: "sessions", blurb: "Recorded attacks, evidence and reports" },
  { key: "intelligence", title: "AI Model", icon: "model", blurb: "What the model predicts and how well" },
  { key: "system", title: "System", icon: "overview", blurb: "Health, data integrity and settings" },
];
// route → its area and page title; `arg` pages are tabs of one route (the Attack Simulation's three views)
export const PAGES = [
  { area: "live", route: "live", title: "Inject and predict", href: "#/live" },
  { area: "live", route: "range", title: "Lab telemetry", href: "#/range" },
  { area: "simulation", route: "simulation", title: "Environment", href: "#/simulation" },
  { area: "simulation", route: "simulation", arg: "story", title: "Attack story", href: "#/simulation/story" },
  { area: "simulation", route: "simulation", arg: "exercises", title: "Exercises", href: "#/simulation/exercises" },
  { area: "investigations", route: "investigations", title: "Library", href: "#/investigations" },
  { area: "investigations", route: "replay", title: "Attack replay", href: "#/replay" },
  { area: "investigations", route: "evidence", title: "Evidence Explorer", href: "#/evidence" },
  { area: "investigations", route: "workspace", title: "Workspace", href: "#/workspace" },
  { area: "investigations", route: "dossiers", title: "Dossiers", href: "#/dossiers" },
  { area: "intelligence", route: "predict", title: "Prediction", href: "#/predict" },
  { area: "intelligence", route: "model", title: "How the model works", href: "#/model" },
  { area: "intelligence", route: "evaluation", title: "Performance", href: "#/evaluation" },
  { area: "system", route: "overview", title: "Overview", href: "#/overview" },
  { area: "system", route: "integrity", title: "Data integrity", href: "#/integrity" },
  { area: "system", route: "settings", title: "Settings", href: "#/settings" },
];
// Expo: the rail is five destinations, one per area; every other page is a tab of its area (the rail marks the parent).
export const NAV = [
  { group: "Operations", items: [
    { key: "live", route: "live", href: "#/live", icon: "target", title: "Live Attack", blurb: "Inject an attack and watch the model call the next move." },
    { key: "simulation", route: "simulation", href: "#/simulation", icon: "radar", title: "Attack Simulation", blurb: "A scripted, fictional attack, explained step by step." },
    { key: "investigations", route: "investigations", href: "#/investigations", icon: "sessions", title: "Investigations", blurb: "Recorded attacks, evidence and reports." },
  ] },
  { group: "Intelligence", items: [
    { key: "intelligence", route: "predict", href: "#/predict", icon: "model", title: "AI Model", blurb: "How the model predicts, and how well." },
  ] },
  { group: "System", items: [
    { key: "overview", route: "overview", href: "#/overview", icon: "overview", title: "System", blurb: "Health, data integrity and settings." },
  ] },
];
const NAV_PARENT = { range: "live", replay: "investigations", workspace: "investigations", evidence: "investigations", dossiers: "investigations",
  model: "intelligence", evaluation: "intelligence", integrity: "overview", settings: "overview" };
// the rail entry a route belongs to (null for Presentation Mode)
export function navKeyOf(name, arg) {
  return NAV_PARENT[name] ?? NAV.flatMap((g) => g.items).find((i) => i.route === name)?.key ?? null;
}

export const DEFAULT_ROUTE = "live";
export const TITLES = { ...Object.fromEntries(PAGES.filter((p) => !p.arg).map((p) => [p.route, p.title])), present: "Presentation" };
export const AREA_TITLE = Object.fromEntries(AREAS.map((a) => [a.key, a.title]));
export const areaOf = (name) => PAGES.find((p) => p.route === name)?.area ?? null;
export const pagesOf = (area) => PAGES.filter((p) => p.area === area);
const PAGE_ARGS = { simulation: ["story", "exercises"] };
// the page entry of a parsed route (the simulation's tabs are told apart by arg)
export const pageOf = (name, arg) =>
  PAGES.find((p) => p.route === name && (p.arg ?? null) === (PAGE_ARGS[name]?.includes(arg) ? arg : null)) ?? PAGES.find((p) => p.route === name);

// Phase 9 chapters and Phase 7/8 stages → their Phase 10 page
const COMMAND = { prediction: "predict", intro: "predict", replay: "predict", scenarios: "investigations", scenario: "investigations", explain: "model", results: "evaluation" };
const ID_RE = /^[A-Za-z0-9:._-]{1,64}$/;

export function parseRoute(hash, sidRe) {
  const [, name = "", arg] = (hash || "#/").split("/");
  if (name === "") return { name: DEFAULT_ROUTE, arg: null };
  if (name === "command" || name === "judge") {
    const to = Object.hasOwn(COMMAND, arg ?? "") ? COMMAND[arg] : "predict";
    return { name: to, arg: null, redirect: `#/${to}` };
  }
  if (name === "sessions") return { name: "investigations", arg: null, redirect: "#/investigations" };
  if (name === "replay" && arg && !sidRe.test(arg)) return { name: "overview", bad: true };
  if (!Object.hasOwn(TITLES, name)) return { name: DEFAULT_ROUTE, arg: null };
  if (PAGE_ARGS[name]) return { name, arg: PAGE_ARGS[name].includes(arg) ? arg : null };
  return { name, arg: arg && ID_RE.test(arg) ? arg : null };
}
