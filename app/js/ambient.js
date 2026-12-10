// Ambient layer (Phase 5 plan §6): one passive scroll listener, at most one write per frame, sets --scroll (0…1 down the
// page) on .ambient for a small parallax. Under reduced motion nothing is written and the drift is off (theme.css);
// while the tab is hidden the drift is paused and the listener removed.
export function initAmbient(el) {
  const rm = matchMedia("(prefers-reduced-motion: reduce)");
  let queued = false;
  const write = () => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    el.style.setProperty("--scroll", max > 0 ? Math.min(1, scrollY / max).toFixed(3) : "0");
  };
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(write); } };
  const sync = () => {
    removeEventListener("scroll", onScroll);
    el.classList.toggle("paused", document.hidden);
    if (rm.matches) el.style.removeProperty("--scroll");
    else if (!document.hidden) { addEventListener("scroll", onScroll, { passive: true }); onScroll(); }
  };
  rm.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  sync();
}
