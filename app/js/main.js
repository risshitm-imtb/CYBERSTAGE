// Boot: shell (Phase 6 S2), hash router, /status polling with restart detection (design §7, §21).
import * as api from "./api.js";
import { EXPECTED_ORIGIN, FIXTURES, FIXTURE_STATE, SID_RE, STATUS_POLL_MS, pageOrigin } from "./config.js";
import { h, replace } from "./components/dom.js";
import { describe } from "./model/errors.js";
import { liveCount, pendingReloads } from "./model/sessions.js";
import { loadRecipes } from "./store.js";
import { AREA_TITLE, areaOf, pageOf, parseRoute, TITLES } from "./routes.js";
import * as signals from "./signals.js";
import { startGlobe } from "./globe.js";
import { initShell } from "./shell.js";
import { initTheme } from "./theme.js";
import * as evaluation from "./views/evaluation.js";
import * as integrity from "./views/integrity.js";
import * as dossiers from "./views/dossiers.js";
import * as evidence from "./views/evidence.js";
import * as investigations from "./views/investigations.js";
import * as judge from "./views/judge.js";
import * as model from "./views/model.js";
import * as overview from "./views/overview.js";
import * as present from "./views/present.js";
import * as range from "./views/range.js";
import * as live from "./views/live.js";
import * as replay from "./views/replay.js";
import * as settings from "./views/settings.js";
import * as simulation from "./views/simulation.js";
import * as workspace from "./views/workspace.js";

const ctx = { status: null, statusErr: null, instanceId: null, restarted: false };
const main = document.getElementById("main");
const serverEl = document.getElementById("server");
const bannerEl = document.getElementById("banner");
let view = null, routed = false;

// Phase 10: the Prediction page is views/judge.js (its Phase 7 file name); Session Management lives on in the
// Investigations library (views/investigations.js embeds views/sessions.js)
const VIEWS = { simulation, investigations, replay, evidence, workspace, predict: judge, model, evaluation, dossiers,
  overview, integrity, settings, present, range, live };

function route() {
  const r = parseRoute(location.hash, SID_RE);
  if (r.redirect) history.replaceState(history.state, "", r.redirect);   // Phase 7/8 links: show the current address
  view?.unmount();
  signals.reset();                                                        // the background returns to neutral; the new view says what is on screen
  shell.route(r.name, r.arg);
  view = VIEWS[r.name].mount(main, ctx, r.arg);
  main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter");   // restart the entrance (plan §7.2; Phase 9: opacity and a small lift, no blur)
  const area = areaOf(r.name);
  document.title = [pageOf(r.name, r.arg)?.title ?? TITLES[r.name], AREA_TITLE[area], "CyberStage"].filter(Boolean).join(" · ");
  // a route change moves focus to the new content (screen readers); the first load does not, so the first Tab reaches
  // the skip link at the top of the page
  if (routed) main.focus({ preventScroll: true });
  routed = true;
}

function renderServer() {
  // a restart stays flagged while a session lost to it can still be reloaded; once the backend is ready and every
  // stored recipe from an earlier instance has been reloaded or forgotten, the warning is stale and clears
  if (ctx.restarted && ctx.status?.ready && !ctx.statusErr && !pendingReloads(loadRecipes(), ctx.instanceId).length)
    ctx.restarted = false;
  let dot = "", label;
  if (FIXTURES) label = FIXTURE_STATE ? `Fixture data · state ${FIXTURE_STATE}` : "Fixture data";
  else if (ctx.statusErr) { dot = "bad"; label = describe(ctx.statusErr).title; }
  else if (!ctx.status) label = "Connecting…";
  else if (ctx.restarted) { dot = "bad"; label = "Restarted"; }
  else if (ctx.status.ready) { dot = "ok"; label = `Server ready · ${liveCount(ctx.status.sessions)} live`; }
  else { dot = "bad"; label = "Not ready"; }
  replace(serverEl, h("span", { class: `dot ${dot}`, "aria-hidden": "true" }), h("span", { class: "label", text: label }));
  serverEl.setAttribute("aria-label", `Server: ${label}`);
  const banners = [];
  if (!FIXTURES && pageOrigin() !== EXPECTED_ORIGIN)
    banners.push(`This page is open at ${pageOrigin()}. The backend only allows ${EXPECTED_ORIGIN}: open that address instead.`);
  if (ctx.status && !ctx.status.ready)
    banners.push(`Server not ready: ${[ctx.status.models?.error, ctx.status.raw_data_manifest?.error].filter(Boolean).join("; ")}`);
  if (ctx.restarted)
    banners.push("The server restarted: sessions from before the restart are gone. Reload them from Investigations → Library → Ended and lost sessions.");
  replace(bannerEl, banners.map((t) => h("p", { class: "notice", text: t })));
}

async function pollStatus() {
  const r = await api.getStatus();
  if (r.ok) {
    if (ctx.instanceId && r.data.instance_id !== ctx.instanceId) ctx.restarted = true;
    ctx.instanceId = r.data.instance_id;
    ctx.status = r.data; ctx.statusErr = null;
  } else ctx.statusErr = r;
  renderServer();
  view?.onStatus?.();
}

addEventListener("hashchange", route);
addEventListener("recipes", renderServer);
initTheme();
const shell = initShell();
startGlobe(document.getElementById("globe"));   // once, in the shell: routes never recreate it

renderServer();
route();
pollStatus();
setInterval(() => { if (!document.hidden) pollStatus(); }, STATUS_POLL_MS);
