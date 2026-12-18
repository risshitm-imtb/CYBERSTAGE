// Prototype globe: one canvas for the whole prototype, never recreated on route change.
// What it shows (and only this): the lit share of the sphere follows τ (how much of the attack is observed);
// a violet pulse marks a prediction received; an amber or red rim flare marks a simulated rule match.
// Everything else (rotation, dot field, rim) is decorative. No point stands for a place, host or attack.
(function () {
  const canvas = document.getElementById("globe");
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const N = 1500, pts = [], g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) { const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * g; pts.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
  const S = { lit: 0.5, litTarget: 0.5, recede: 0, recedeTarget: 0, pulses: [], flares: [], frames: 0, running: false };
  let W = 0, H = 0, dpr = 1, raf = 0, last = 0, col = {};
  const hex = (h) => { const m = /#([0-9a-f]{6})/i.exec(h || ""); const n = m ? parseInt(m[1], 16) : 0x6fd6f2; return [n >> 16, (n >> 8) & 255, n & 255]; };
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  function colours() {
    const cs = getComputedStyle(document.body);
    col = { dot: hex(cs.getPropertyValue("--globe-dot")), line: hex(cs.getPropertyValue("--globe-line")), rim: hex(cs.getPropertyValue("--globe-rim")),
      model: hex(cs.getPropertyValue("--model")), sus: hex(cs.getPropertyValue("--sus")), crit: hex(cs.getPropertyValue("--crit")),
      light: document.body.dataset.theme === "light" };
  }
  function size() { dpr = Math.min(devicePixelRatio || 1, innerWidth < 720 ? 1.25 : 1.6); W = innerWidth; H = innerHeight; canvas.width = W * dpr; canvas.height = H * dpr; }
  // horizon composition: a planet seen from orbit, rising from the lower edge
  const layout = () => (W >= 720 ? { cx: W * 0.56, cy: H * 1.02 + S.recede * H * 0.18, r: Math.max(W * 0.5, 560) } : { cx: W * 0.5, cy: H * 0.98 + S.recede * H * 0.1, r: W * 0.95 });
  function draw(now) {
    const s = now / 1000, { cx, cy, r } = layout(), yaw = reduce.matches ? 0.9 : s * (2 * Math.PI / 220), tilt = 0.42;
    S.lit += (S.litTarget - S.lit) * 0.08; S.recede += (S.recedeTarget - S.recede) * 0.06;
    const k = (col.light ? 0.85 : 1) * (1 - S.recede * 0.55);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    // atmosphere
    const atm = ctx.createRadialGradient(cx, cy, r * 0.96, cx, cy, r * 1.16);
    atm.addColorStop(0, rgba(col.rim, (col.light ? 0.10 : 0.16) * k)); atm.addColorStop(1, rgba(col.rim, 0));
    ctx.fillStyle = atm; ctx.beginPath(); ctx.arc(cx, cy, r * 1.16, 0, Math.PI * 2); ctx.fill();
    // terminator: light comes from the left; τ moves the boundary across the disc (lit share = observed share)
    const term = -1 + 2 * S.lit;                       // x (in unit-sphere coords) of the day/night boundary
    const cY = Math.cos(yaw), sY = Math.sin(yaw), cT = Math.cos(tilt), sT = Math.sin(tilt);
    for (const [x, y, z] of pts) {
      const x1 = x * cY + z * sY, z1 = -x * sY + z * cY, y2 = y * cT - z1 * sT, z2 = y * sT + z1 * cT;
      if (z2 < 0) continue;
      const px = cx + x1 * r, py = cy - y2 * r;
      if (py > H + 4 || px < -4 || px > W + 4) continue;
      const lit = x1 < term ? 1 : Math.max(0, 1 - (x1 - term) * 6);
      const a = (0.10 + 0.55 * z2) * (0.25 + 0.75 * lit) * k;
      ctx.fillStyle = rgba(col.dot, a); ctx.fillRect(px, py, 1.3, 1.3);
    }
    // terminator line (state): a thin meridian-like arc where lit meets dark
    if (S.lit > 0.02 && S.lit < 0.98) {
      ctx.strokeStyle = rgba(col.rim, 0.22 * k); ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 0; i <= 60; i++) { const yy = -1 + (2 * i) / 60, w = Math.sqrt(Math.max(0, 1 - yy * yy)); const xx = term * w; const px = cx + xx * r, py = cy - yy * r; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.stroke();
    }
    // rim
    ctx.strokeStyle = rgba(col.rim, 0.32 * k); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 2 * Math.PI); ctx.stroke();
    // state pulses (prediction) and flares (simulated rule matches)
    S.pulses = S.pulses.filter((p) => s - p.t < 1.6);
    for (const p of S.pulses) { const u = (s - p.t) / 1.6, rr = r * (1 + u * 0.12); ctx.strokeStyle = rgba(col.model, 0.55 * (1 - u) * k); ctx.lineWidth = 2 - u * 1.4; ctx.beginPath(); ctx.arc(cx, cy, rr, Math.PI, 2 * Math.PI); ctx.stroke(); }
    S.flares = S.flares.filter((f) => s - f.t < 1.4);
    for (const f of S.flares) { const u = (s - f.t) / 1.4, c = f.sev === "critical" ? col.crit : col.sus; const gr = ctx.createRadialGradient(cx, cy, r * 0.98, cx, cy, r * (1.05 + u * 0.08));
      gr.addColorStop(0, rgba(c, 0.32 * (1 - u))); gr.addColorStop(1, rgba(c, 0)); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(cx, cy, r * 1.14, 0, Math.PI * 2); ctx.fill(); }
    S.frames++;
  }
  function loop(now) { raf = 0; if (!S.running) return; if (now - last > 32) { last = now; draw(now); } raf = requestAnimationFrame(loop); }
  function start() { colours(); if (reduce.matches) { S.running = false; draw(performance.now()); return; } if (document.hidden || S.running) return; S.running = true; raf = requestAnimationFrame(loop); }
  function stop() { S.running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  addEventListener("resize", () => { size(); draw(performance.now()); }, { passive: true });
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  reduce.addEventListener?.("change", () => { stop(); start(); });
  size(); start();
  const settle = () => { if (!S.running) { S.lit = S.litTarget; S.recede = S.recedeTarget; draw(performance.now()); } };
  window.Globe = {
    state: S,
    setLit(f) { S.litTarget = Math.max(0, Math.min(1, f)); settle(); },
    recede(on) { S.recedeTarget = on ? 1 : 0; settle(); },
    pulse() { S.pulses.push({ t: performance.now() / 1000 }); settle(); },
    flare(sev) { S.flares.push({ t: performance.now() / 1000, sev }); settle(); },
    theme() { colours(); settle(); },
  };
})();
