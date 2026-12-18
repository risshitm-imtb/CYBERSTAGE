// Routes (Phase 10). Five areas in story order, each with a few pages, plus a full-screen Presentation Mode:
//   Attack Simulation (the landing area) · Investigations · Intelligence · Incident Dossiers · System.
// Compatibility: every earlier address still opens the matching page and the router rewrites the address to the current
// one (`redirect`): Phase 9's Command Center chapters, Phase 7's #/judge/<stage>, Phase 5–8's #/sessions. An unknown route
// opens the Attack Simulation; a malformed replay id goes to the System overview, as before.
export const AREAS = [
  { key: "simulation", title: "Attack Simulation", icon: "radar", blurb: "Watch a simulated attack unfold" },
  { key: "investigations", title: "Investigations", icon: "sessions", blurb: "Recorded attacks, evidence and notes" },
  { key: "intelligence", title: "Intelligence", icon: "model", blurb: "What the model predicts and how well" },
  { key: "dossiers", title: "Incident Dossiers", icon: "dossier", blurb: "Evidence-backed reports" },
  { key: "system", title: "System", icon: "overview", blurb: "Health, data integrity and settings" },
];
// route → its area and page title; `arg` pages are tabs of one route (the Attack Simulation's three views)
export const PAGES = [
  { area: "simulation", route: "simulation", title: "Environment", href: "#/simulation" },
  { area: "simulation", route: "simulation", arg: "story", title: "Attack story", href: "#/simulation/story" },
  { area: "simulation", route: "simulation", arg: "exercises", title: "Exercises", href: "#/simulation/exercises" },
  { area: "investigations", route: "investigations", title: "Library", href: "#/investigations" },
  { area: "investigations", route: "replay", title: "Attack replay", href: "#/replay" },
  { area: "investigations", route: "evidence", title: "Evidence Explorer", href: "#/evidence" },
  { area: "investigations", route: "workspace", title: "Workspace", href: "#/workspace" },
  { area: "intelligence", route: "predict", title: "Prediction", href: "#/predict" },
  { area: "intelligence", route: "model", title: "How the model works", href: "#/model" },
  { area: "intelligence", route: "evaluation", title: "Performance", href: "#/evaluation" },
  { area: "dossiers", route: "dossiers", title: "Dossiers", href: "#/dossiers" },
  { area: "system", route: "overview", title: "Overview", href: "#/overview" },
  { area: "system", route: "integrity", title: "Data integrity", href: "#/integrity" },
  { area: "system", route: "settings", title: "Settings", href: "#/settings" },
];
// Phase 10.2: the navigation rail. Nine destinations in three groups, each with a one-line description shown beside its
// name (expanded rail, phone sheet) or in the tooltip (collapsed rail). Pages not listed here are tabs of an area
// (Exercises, Attack replay, Workspace, How the model works, Performance): the rail marks their parent as current.
export const NAV = [
  { group: "Operations", items: [
    { key: "simulation", route: "simulation", href: "#/simulation", icon: "radar", title: "Attack Simulation", blurb: "Watch and control simulated attacks." },
    { key: "story", route: "simulation", arg: "story", href: "#/simulation/story", icon: "flag", title: "Attack Story", blurb: "Understand each step of an attack." },
    { key: "investigations", route: "investigations", href: "#/investigations", icon: "sessions", title: "Investigations", blurb: "Explore previously recorded cyberattacks." },
    { key: "evidence", route: "evidence", href: "#/evidence", icon: "eye", title: "Evidence Explorer", blurb: "Inspect security evidence." },
  ] },
  { group: "Intelligence", items: [
    { key: "intelligence", route: "predict", href: "#/predict", icon: "model", title: "Intelligence", blurb: "Explore AI predictions and model results." },
    { key: "dossiers", route: "dossiers", href: "#/dossiers", icon: "dossier", title: "Incident Dossiers", blurb: "Create and review investigation reports." },
  ] },
  { group: "System", items: [
    { key: "overview", route: "overview", href: "#/overview", icon: "overview", title: "System Overview", blurb: "Check application health and readiness." },
    { key: "integrity", route: "integrity", href: "#/integrity", icon: "integrity", title: "Data Integrity", blurb: "Verify recorded dataset files." },
    { key: "settings", route: "settings", href: "#/settings", icon: "settings", title: "Settings", blurb: "Personalise your workspace." },
  ] },
];
const NAV_PARENT = { replay: "investigations", workspace: "investigations", model: "intelligence", evaluation: "intelligence" };
// the rail entry a route belongs to (null for Presentation Mode)
export function navKeyOf(name, arg) {
  if (name === "simulation") return arg === "story" ? "story" : "simulation";
  return NAV_PARENT[name] ?? NAV.flatMap((g) => g.items).find((i) => i.route === name)?.key ?? null;
}

export const DEFAULT_ROUTE = "simulation";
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
