// Phase 5 plan §4, Phase 6 S2, Phase 8: sets <html data-theme> (and data-motion, data-background when not default; Phase 9 removed the sidebar preference; Phase 10 adds data-view; Phase 10.2 data-rail) before the
// stylesheets load, so the first paint is already right. A classic blocking script (no module, no inline code).
// Same rules as resolveTheme() in theme.js and readPref() in prefs.js; the test runs both.
(function () {
  var q = new URLSearchParams(location.search), root = document.documentElement;
  var get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };   // storage blocked: defaults
  var stored = get("nsr.theme.v1") || "system";
  if (q.has("fixtures") && /^(light|dark)$/.test(q.get("theme") || "")) stored = q.get("theme");
  var dark = stored === "dark" || (stored !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  if (get("nsr.motion.v1") === "reduce") root.setAttribute("data-motion", "reduce");
  var bg = get("nsr.background.v1");
  if (bg === "static" || bg === "off") root.setAttribute("data-background", bg);
  if (get("nsr.view.v1") === "technical") root.setAttribute("data-view", "technical");
  // Phase 10.2: the navigation rail (prefs.js railCollapsed): collapsed when chosen, or by default up to 1100 px
  var nv = get("nsr.nav.v1");
  if (nv === "collapsed" || (nv !== "expanded" && matchMedia("(max-width: 1100px)").matches)) root.setAttribute("data-rail", "collapsed");
})();
