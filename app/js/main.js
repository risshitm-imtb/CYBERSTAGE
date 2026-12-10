// Boot: shell, hash router, /status polling with restart detection (design §7, §21).
import * as api from "./api.js";
import { initAmbient } from "./ambient.js";
import { EXPECTED_ORIGIN, FIXTURES, FIXTURE_STATE, SID_RE, STATUS_POLL_MS, pageOrigin } from "./config.js";
import { h, replace } from "./components/dom.js";
import { describe } from "./model/errors.js";
import { liveCount, pendingReloads } from "./model/sessions.js";
import { loadRecipes } from "./store.js";
import { initTheme } from "./theme.js";
import * as model from "./views/model.js";
import * as replay from "./views/replay.js";
import * as sessions from "./views/sessions.js";

const ctx = { status: null, statusErr: null, instanceId: null, restarted: false };
const main = document.getElementById("main");
const serverEl = document.getElementById("server");
const nav = document.getElementById("nav");
const menu = document.getElementById("menu");          // the phone sheet: the 3 links and the theme control
const menuBtn = document.getElementById("menu-btn");
const bannerEl = document.getElementById("banner");
let view = null;

const ROUTES = {
  sessions: () => sessions,
  replay: () => replay,
  model: () => model,
};

function parseRoute() {
  const [, name = "sessions", arg] = (location.hash || "#/sessions").split("/");
  if (name === "replay" && arg && !SID_RE.test(arg)) return { name: "sessions", bad: true };
  return ROUTES[name] ? { name, arg } : { name: "sessions" };
}

function route() {
  const r = parseRoute();
  view?.unmount();
  for (const a of nav.querySelectorAll("a")) a.toggleAttribute("aria-current", a.dataset.route === r.name);
  for (const a of nav.querySelectorAll("a[aria-current]")) a.setAttribute("aria-current", "page");
  menu.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false");
  view = ROUTES[r.name]().mount(main, ctx, r.arg);
  main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter");   // restart the entrance (plan §7.2)
  document.title = `${r.name[0].toUpperCase()}${r.name.slice(1)} · Next-stage replay`;
  main.focus({ preventScroll: true });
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
    banners.push("The server restarted: sessions from before the restart are gone. Reload them from Sessions → Ended and lost sessions.");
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

menuBtn.addEventListener("click", () => {
  const open = menu.classList.toggle("open");
  menuBtn.setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", (e) => {
  if (!menu.classList.contains("open")) return;
  if (e.key === "Escape") { menu.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); menuBtn.focus(); }
  if (e.key === "Tab") {                    // §20: the open phone sheet traps focus (menu button, its 3 links, the theme control's one tabbable radio)
    const ring = [menuBtn, ...menu.querySelectorAll('a, [role="radio"][tabindex="0"]')];
    const i = ring.indexOf(document.activeElement);
    const next = i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + ring.length) % ring.length;
    e.preventDefault();
    ring[next].focus();
  }
});
const bar = document.querySelector(".bar");
addEventListener("scroll", () => bar.classList.toggle("scrolled", scrollY > 0), { passive: true });
addEventListener("hashchange", route);
addEventListener("recipes", renderServer);
initTheme(document.getElementById("theme"));
initAmbient(document.querySelector(".ambient"));

renderServer();
route();
pollStatus();
setInterval(() => { if (!document.hidden) pollStatus(); }, STATUS_POLL_MS);
