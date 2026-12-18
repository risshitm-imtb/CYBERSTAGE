// Application shell (Phase 10; Phase 10.2 navigation). The rail lists nine destinations in three groups (js/routes.js
// NAV), each with its icon, name and a one-line description; collapsed, it is an icon rail whose tooltips carry the same
// name and description (the text is the link's own, shown as a flyout, so every link keeps its accessible name). The
// toggle remembers the choice (prefs.js nav). The page tabs of the current area sit under the title line, in the page
// flow; on phones the Menu sheet lists every destination with its description, then the remaining pages of each area
// (Escape, a second press or a tap outside closes it and focus returns to the button). The foot holds Presentation Mode,
// the Simple/Technical switch and the theme. The title line ("Attack Simulation / Environment") is orientation only.
import { h, replace } from "./components/dom.js";
import { icon } from "./components/icons.js";
import { selectMenu } from "./components/menu.js";
import { syncTechDetails } from "./components/tech.js";
import { NARROW_RAIL, applyNav, nav, view } from "./prefs.js";
import { AREAS, AREA_TITLE, NAV, TITLES, areaOf, navKeyOf, pageOf, pagesOf } from "./routes.js";
import { onTheme, setTheme, themeChoice } from "./theme.js";

export const THEME_OPTIONS = [
  { value: "system", label: "System", icon: "system" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
];

const pageLink = (p, cls) => h("a", { class: cls, href: p.href, dataset: { route: p.route, arg: p.arg ?? "" } }, h("span", { text: p.title }));

const navText = (i) => h("span", { class: "rtext" }, h("span", { class: "rname", text: i.title }), h("span", { class: "rdesc", text: i.blurb }));
const navLink = (i, cls) => h("a", { class: cls, href: i.href, dataset: { nav: i.key } }, icon(i.icon), navText(i));
// pages of an area that are not rail destinations (tabs: Exercises, Attack replay, Workspace, …), listed in the sheet
const navHrefs = new Set(NAV.flatMap((g) => g.items.map((i) => i.href)));

export function initShell() {
  const $ = (id) => document.getElementById(id);
  const rail = $("rail"), sheet = $("sheet"), more = $("more-btn"), viewBtn = $("view-btn"), subnav = $("subnav"), toggle = $("rail-toggle");

  replace($("rail-groups"), NAV.map((g) => h("section", { class: "rail-g", "aria-labelledby": `rg-${g.group}` },
    h("p", { class: "rail-gh", id: `rg-${g.group}`, text: g.group }),
    h("ul", { class: "rail-nav" }, g.items.map((i) => h("li", {}, navLink(i, "rbtn")))))));

  replace(sheet, h("nav", { "aria-label": "All pages" },
    NAV.map((g) => h("section", { class: "sheet-g" },
      h("p", { class: "sheet-h" }, h("span", { text: g.group })),
      h("ul", {}, g.items.map((i) => h("li", {}, navLink(i, "sheet-item")))))),
    h("section", { class: "sheet-g" }, h("p", { class: "sheet-h" }, h("span", { text: "More pages" })),
      h("ul", { class: "sheet-more" }, AREAS.flatMap((a) => pagesOf(a.key).filter((p) => !navHrefs.has(p.href)).map((p) => h("li", {}, pageLink(p, "sheet-item small-item")))))),
    h("ul", { class: "sheet-foot" }, h("li", {}, h("a", { class: "sheet-item", href: "#/present", dataset: { route: "present", arg: "" } }, icon("present"),
      h("span", { class: "rtext" }, h("span", { class: "rname", text: "Presentation Mode" }), h("span", { class: "rdesc", text: "Full screen, presenter-paced." })))))));

  // expanded / collapsed: the toggle flips the effective state and remembers it; "auto" follows the window width
  const drawRail = () => {
    const c = applyNav();
    toggle.setAttribute("aria-expanded", String(!c));
    toggle.setAttribute("aria-label", c ? "Expand navigation: show names and descriptions" : "Collapse navigation to icons");
    toggle.title = toggle.getAttribute("aria-label");
  };
  toggle.addEventListener("click", () => { nav.set(document.documentElement.dataset.rail === "collapsed" ? "expanded" : "collapsed"); drawRail(); });
  matchMedia(NARROW_RAIL).addEventListener?.("change", drawRail);
  drawRail();

  function openSheet(on, returnFocus) {
    sheet.hidden = !on;
    more.setAttribute("aria-expanded", String(on));
    if (on) (sheet.querySelector("[aria-current=page]") ?? sheet.querySelector("a")).focus();
    else if (returnFocus) more.focus();
  }
  more.addEventListener("click", () => openSheet(sheet.hidden));
  sheet.addEventListener("keydown", (e) => { if (e.key === "Escape") openSheet(false, true); });
  document.addEventListener("pointerdown", (e) => { if (!sheet.hidden && !sheet.contains(e.target) && !more.contains(e.target)) openSheet(false, false); });

  // Simple / Technical view: one switch, the same records
  const drawView = () => {
    const tech = view.get() === "technical";
    viewBtn.setAttribute("aria-pressed", String(tech));
    $("view-desc").textContent = tech ? "On: identifiers and raw details shown." : "Show identifiers and raw details.";
  };
  viewBtn.addEventListener("click", () => { view.set(view.get() === "technical" ? "simple" : "technical"); });
  addEventListener("prefs", () => { drawView(); syncTechDetails(); });
  drawView();

  const theme = selectMenu({ label: "Theme", options: THEME_OPTIONS, value: themeChoice(), onChange: setTheme, iconOnly: true });
  theme.el.classList.add("rail-theme");
  $("theme-menu").replaceWith(theme.el);
  onTheme((c) => theme.set(c));

  $("skip").addEventListener("click", () => $("main").focus());

  return {
    // <html data-area> styles the areas apart (data-present hides the shell); aria-current marks the area in the rail and
    // the page in the tabs and the sheet. A route change closes the sheet (the router focuses <main>).
    route(name, arg) {
      if (!sheet.hidden) openSheet(false, false);
      const area = areaOf(name), page = pageOf(name, arg), root = document.documentElement;
      if (area) root.dataset.area = area; else delete root.dataset.area;
      if (name === "present") root.dataset.present = ""; else delete root.dataset.present;
      // the rail entry of this page (a tab of an area marks its parent); "page" only when it is exactly this page
      const key = navKeyOf(name, page?.arg ?? arg), exact = NAV.flatMap((g) => g.items).find((i) => i.key === key && i.route === name && (i.arg ?? null) === (page?.arg ?? null));
      for (const a of [...rail.querySelectorAll("[data-nav]"), ...sheet.querySelectorAll("[data-nav]")])
        if (a.dataset.nav === key) a.setAttribute("aria-current", exact ? "page" : "true"); else a.removeAttribute("aria-current");
      const here = (a) => a.dataset.route === name && (a.dataset.arg ?? "") === (page?.arg ?? "");
      for (const a of sheet.querySelectorAll("[data-route]"))
        if (here(a)) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      const pages = area ? pagesOf(area) : [];
      replace(subnav, pages.length > 1 ? h("ul", {}, pages.map((p) => h("li", {}, pageLink(p, "subnav-a")))) : null);
      for (const a of subnav.querySelectorAll("a")) if (here(a)) a.setAttribute("aria-current", "page");
      subnav.hidden = pages.length < 2;
      // Phase 11 M1 (U-9): the active tab scrolled into view; a trailing fade while more tabs lie to the right
      const ul = subnav.querySelector("ul"), cur = subnav.querySelector("[aria-current]");
      if (ul) {
        const fade = () => subnav.classList.toggle("more", ul.scrollLeft + ul.clientWidth < ul.scrollWidth - 2);
        if (cur && cur.offsetLeft + cur.offsetWidth > ul.clientWidth) ul.scrollLeft = cur.offsetLeft - 16;
        ul.addEventListener("scroll", fade, { passive: true }); fade();
      } else subnav.classList.remove("more");
      $("crumb-mode").textContent = AREA_TITLE[area] ?? "CyberStage";
      $("crumb").textContent = page?.title ?? TITLES[name];
    },
  };
}
