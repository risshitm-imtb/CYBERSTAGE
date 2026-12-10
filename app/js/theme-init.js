// Phase 5 plan §4: sets <html data-theme> before the stylesheets load, so the first paint is already in the right theme.
// A classic blocking script (no module, no inline code). Same rule as resolveTheme() in theme.js; the test runs both.
(function () {
  var stored = "system", q = new URLSearchParams(location.search);
  try { stored = localStorage.getItem("nsr.theme.v1") || "system"; } catch (e) { /* storage blocked: follow the system */ }
  if (q.has("fixtures") && /^(light|dark)$/.test(q.get("theme") || "")) stored = q.get("theme");
  var dark = stored === "dark" || (stored !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
})();
