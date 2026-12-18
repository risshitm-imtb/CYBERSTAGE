// Phase 10: the persistent digital globe. One <canvas> in the shell (index.html), started once by main.js, so route
// changes never recreate it. It listens to js/signals.js, the shell's <html data-area>, the pointer and the scroll
// position, and to nothing else; it never calls the API.
//
// Decorative by default (Settings → Background says the same): a slowly rotating sphere drawn as a fine cyan/blue dot
// mesh, a faint graticule, a triangular surface lattice, limb shading and a rim atmosphere, with a little pointer
// parallax and scroll drift. No dot, line or position stands for a place, host, network connection, attack origin or
// threat; the lattice joins neighbouring mesh points only.
// It reacts to real application state only:
//   · lit share    on the Prediction and Replay pages, the share of the sphere on the day side of the terminator equals the
//                  share of the attack window before τ (observed share); elsewhere the sphere is evenly lit.
//   · violet pulse one ring per prediction actually received from the model.
//   · amber / red flare  one per rule match while the Attack Simulation plays (synthetic events; suspicious / critical).
//   · recede       the globe moves aside and dims behind the dense pages (the simulation environment, dossiers).
//
// Canvas 2D, capped at 30 frames per second, device-pixel ratio ≤ 1.5; it stops when the tab is hidden, draws one still
// frame under reduced motion (system setting or Settings → Motion) or Background: Still (state changes then apply at once,
// pulses and flares are skipped), and is hidden under Background: Off, reduced transparency and forced colours (CSS).
// Frame cost is measured and exposed on canvas.globe.perf.
import { background } from "./prefs.js";
import { SIGNAL } from "./signals.js";

const FPS = 30, TURN_S = 240, TILT = 0.38, PULSE_S = 1.6, FLARE_S = 1.4;
// how far the globe steps aside on each area (0 = full presence, 1 = far aside and dim)
const AREA_RECEDE = { simulation: 0.35, investigations: 0.45, intelligence: 0.3, dossiers: 0.8, system: 0.3 };

// ---------- pure geometry and state (unit tests in app/test/globe.test.mjs) ----------
export function fibonacciSphere(n) {
  const pts = [], g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * g;
    pts.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return pts;
}
// rotate about the vertical axis (yaw), then tilt about the horizontal axis (pitch); z > 0 faces the viewer
export function rotate([x, y, z], yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
  return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
}
// composition: a whole globe to the right of the content on wide screens, a horizon rising from the bottom edge on
// phones (it never sits behind the reading column's start); `recede` (0..1) moves it aside and shrinks it a little
export function layout(w, h, recede = 0) {
  if (w >= 720) {
    const r = Math.max(Math.min(w * 0.34, h * 0.5), 300) * (1 - recede * 0.12);
    return { cx: w * (0.8 + recede * 0.1), cy: h * (0.54 + recede * 0.12), r };
  }
  return { cx: w * 0.5, cy: h * (1.02 + recede * 0.08), r: w * 0.92 };
}
// decorative lattice: each point joined to its k nearest neighbours (a surface texture, not connections)
export function lattice(pts, k = 3) {
  const edges = new Set();
  for (let i = 0; i < pts.length; i++) {
    const d = [];
    for (let j = 0; j < pts.length; j++) if (j !== i) {
      const a = pts[i], b = pts[j];
      d.push([(a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2, j]);
    }
    d.sort((p, q) => p[0] - q[0]);
    for (let n = 0; n < k; n++) edges.add(i < d[n][1] ? `${i}:${d[n][1]}` : `${d[n][1]}:${i}`);
  }
  return [...edges].map((e) => e.split(":").map(Number));
}
// the terminator sits at x = 2·share − 1 (unit-sphere x, light from the left): share 0 → all dark, 1 → all lit
export const terminatorX = (share) => -1 + 2 * Math.max(0, Math.min(1, share));
// brightness (0..1) of a front-facing dot at unit-sphere x; neutral (no attack on screen) is an even half light
export function litAt(x, share, neutral) {
  if (neutral || share == null) return 0.5;
  const t = terminatorX(share);
  return x < t ? 1 : Math.max(0, 1 - (x - t) * 6);
}
// apply one signal to the state; returns the state (pure apart from mutation, so the browser checks can read it)
export function applySignal(S, d, nowS) {
  S.count[d.kind] = (S.count[d.kind] ?? 0) + 1;
  if (d.kind === "observed") { S.share = d.share; }
  else if (d.kind === "predicted") { if (S.animate) S.pulses.push(nowS); }
  else if (d.kind === "matched") { if (S.animate) S.flares.push({ t: nowS, sev: d.severity }); }
  else if (d.kind === "simulating") { S.simulating = !!d.on; }
  else if (d.kind === "reset") { S.share = null; S.simulating = false; S.pulses.length = 0; S.flares.length = 0; }
  return S;
}
// where the globe should sit for an area (and while a simulation scene is on screen)
export const recedeFor = (area, simulating) => Math.max(AREA_RECEDE[area] ?? 0.3, simulating ? 0.55 : 0);

const rgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); const n = m ? parseInt(m[1], 16) : 0x3cc8ee; return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

export function startGlobe(canvas, win = globalThis) {
  if (!canvas?.getContext) return null;
  const doc = win.document, root = doc.documentElement, ctx = canvas.getContext("2d");
  // read by the browser checks: frames keep counting across routes; count = signals received by kind; perf = frame cost
  const state = { frames: 0, running: false, mode: "globe", animate: true, share: null, lit: 0.5, neutral: 1, recede: 0.3, recedeTarget: 0.3,
    simulating: false, pulses: [], flares: [], count: {}, perf: { n: 0, avgMs: 0, maxMs: 0 }, px: 0, py: 0, drift: 0 };
  canvas.globe = state;
  const reduce = win.matchMedia("(prefers-reduced-motion: reduce)");
  let pts = [], edges = [], grat = [], col = {}, W = 0, H = 0, dpr = 1, raf = 0, last = 0, aimX = 0, aimY = 0;
  const NB = 6, buckets = Array.from({ length: 2 * NB }, () => []), sprite = { key: "", canvas: null, S: 0 };
  const now = () => win.performance.now() / 1000;

  function colours() {
    const cs = win.getComputedStyle(root);
    const dark = root.dataset.theme === "dark";
    col = { dot: rgb(cs.getPropertyValue("--accent")), ice: rgb(cs.getPropertyValue("--ice")), model: rgb(cs.getPropertyValue("--sig-model")),
      sus: rgb(cs.getPropertyValue("--sig-suspicious")), crit: rgb(cs.getPropertyValue("--sig-threat")),
      body: dark ? [9, 16, 32] : [214, 226, 244], deep: dark ? [4, 8, 18] : [196, 212, 236], k: dark ? 1 : 0.85 };
  }
  function size() {
    sprite.key = "";
    dpr = Math.min(win.devicePixelRatio || 1, win.innerWidth < 720 ? 1.25 : 1.5);
    W = win.innerWidth; H = win.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (!pts.length || (W < 720) !== (pts.length < 1500)) {
      pts = fibonacciSphere(W < 720 ? 1100 : 1800);
      const mesh = fibonacciSphere(W < 720 ? 260 : 420);
      edges = lattice(mesh, 3).map(([a, b]) => [mesh[a], mesh[b]]);
      grat = [];
      for (let lat = -60; lat <= 60; lat += 30) grat.push(Array.from({ length: 73 }, (_, i) => { const a = (i * 5 * Math.PI) / 180, p = (lat * Math.PI) / 180; return [Math.cos(p) * Math.cos(a), Math.sin(p), Math.cos(p) * Math.sin(a)]; }));
      for (let lon = 0; lon < 180; lon += 30) grat.push(Array.from({ length: 73 }, (_, i) => { const t = (i * 5 * Math.PI) / 180, a = (lon * Math.PI) / 180; return [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)]; }));
    }
  }

  function draw(tS, settle = false) {
    const t0 = win.performance.now();
    const ease = settle ? 1 : 0.08;
    state.recedeTarget = recedeFor(root.dataset.area, state.simulating) + (root.dataset.present !== undefined ? -0.2 : 0);
    state.neutral += ((state.share == null ? 1 : 0) - state.neutral) * ease;
    if (state.share != null) state.lit += (state.share - state.lit) * ease;
    state.recede += (state.recedeTarget - state.recede) * (settle ? 1 : 0.05);
    state.px += (aimX - state.px) * (settle ? 1 : 0.06); state.py += (aimY - state.py) * (settle ? 1 : 0.06);
    // scroll drift eases towards the scroll position (Phase 10.1): the globe glides instead of stepping with the wheel
    state.drift += (Math.min(win.scrollY || 0, 1200) * 0.05 - state.drift) * (settle ? 1 : 0.14);
    const L = layout(W, H, state.recede), drift = state.drift;
    const cx = L.cx + state.px, cy = L.cy + state.py - drift, r = L.r, k = col.k * (1 - state.recede * 0.45);
    const yaw = (state.mode === "globe" ? tS * (2 * Math.PI / TURN_S) : 0.9) + drift * 0.002;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // atmosphere and body: pre-rendered once per size and theme (a sprite), then placed; the costly gradients are not
    // repainted every frame
    const R = Math.round(r), key = `${R}|${root.dataset.theme}|${k.toFixed(2)}`;
    if (sprite.key !== key) {
      const S = Math.ceil(R * 2.5), c = sprite.canvas ?? (sprite.canvas = doc.createElement("canvas")), g = c.getContext("2d");
      c.width = c.height = Math.ceil(S * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, S, S);
      const o = S / 2, atm = g.createRadialGradient(o, o, R * 0.98, o, o, R * 1.22);
      atm.addColorStop(0, rgba(col.dot, 0.16 * k)); atm.addColorStop(0.45, rgba(col.dot, 0.05 * k)); atm.addColorStop(1, rgba(col.dot, 0));
      g.fillStyle = atm; g.beginPath(); g.arc(o, o, R * 1.22, 0, 2 * Math.PI); g.fill();
      const body = g.createRadialGradient(o - R * 0.45, o - R * 0.45, R * 0.1, o, o, R);
      body.addColorStop(0, rgba(col.body, 0.55 * k)); body.addColorStop(1, rgba(col.deep, 0.75 * k));
      g.fillStyle = body; g.beginPath(); g.arc(o, o, R, 0, 2 * Math.PI); g.fill();
      // Phase 10.1 lighting, drawn once into the sprite: a wide faint outer haze, a soft key light on the upper left of the
      // surface and an in-limb glow (light scattering at the edge), so the sphere reads as a body, not a disc
      const haze = g.createRadialGradient(o, o, R * 1.1, o, o, R * 1.25);
      haze.addColorStop(0, rgba(col.dot, 0.03 * k)); haze.addColorStop(1, rgba(col.dot, 0));
      g.fillStyle = haze; g.beginPath(); g.arc(o, o, R * 1.25, 0, 2 * Math.PI); g.fill();
      const kl = g.createRadialGradient(o - R * 0.42, o - R * 0.5, 0, o - R * 0.42, o - R * 0.5, R * 0.9);
      kl.addColorStop(0, rgba(col.ice, 0.09 * k)); kl.addColorStop(1, rgba(col.ice, 0));
      g.fillStyle = kl; g.beginPath(); g.arc(o, o, R, 0, 2 * Math.PI); g.fill();
      const limb = g.createRadialGradient(o, o, R * 0.8, o, o, R);
      limb.addColorStop(0, rgba(col.dot, 0)); limb.addColorStop(1, rgba(col.dot, 0.11 * k));
      g.fillStyle = limb; g.beginPath(); g.arc(o, o, R, 0, 2 * Math.PI); g.fill();
      sprite.key = key; sprite.S = S;
    }
    ctx.drawImage(sprite.canvas, cx - sprite.S / 2, cy - sprite.S / 2, sprite.S, sprite.S);

    const proj = (q) => { const p = rotate(q, yaw, TILT); return [cx + p[0] * r, cy - p[1] * r, p[2], p[0]]; };
    // graticule: faint latitude and longitude rings, front side only
    ctx.lineWidth = 0.6; ctx.strokeStyle = rgba(col.dot, 0.1 * k); ctx.beginPath();
    for (const ring of grat) { let pen = false; for (const q of ring) { const [x, y, z] = proj(q); if (z < 0.02) { pen = false; continue; } pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; } }
    ctx.stroke();
    // lattice: neighbouring mesh points joined (decorative texture), fading towards the limb
    ctx.lineWidth = 0.7;
    const seg = edges.map(([a, b]) => { const A = proj(a), B = proj(b); return [A, B, Math.min(A[2], B[2])]; });
    for (const [lo, hi, alpha] of [[0.55, 2, 0.16], [0.2, 0.55, 0.09], [0.02, 0.2, 0.04]]) {   // three depth bands: one path each
      ctx.strokeStyle = rgba(col.dot, alpha * k); ctx.beginPath();
      for (const [A, B, z] of seg) if (z >= lo && z < hi) { ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); }
      ctx.stroke();
    }
    // dots: bright where they face the viewer and the light; the lit share decides the day side when an attack is shown.
    // Batched: each dot falls into one of a few colour/alpha buckets, one fill per bucket.
    for (const b of buckets) b.length = 0;
    // the far hemisphere, seen faintly through the sphere (every second point, one fill): depth at little cost
    ctx.fillStyle = rgba(col.dot, 0.07 * k); ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) { const [x, y, z] = proj(pts[i]); if (z < -0.08 && y <= H + 4 && x >= -4 && x <= W + 4) ctx.rect(x, y, 0.9, 0.9); }
    ctx.fill();
    for (const q of pts) {
      const [x, y, z, ux] = proj(q);
      if (z < 0 || y > H + 4 || x < -4 || x > W + 4) continue;
      const l = litAt(ux, state.lit, false) * (1 - state.neutral) + 0.5 * state.neutral;
      const a = (0.1 + 0.6 * z) * (0.25 + 0.75 * l), s = 0.9 + z * 0.8;
      buckets[(l > 0.5 ? NB : 0) + Math.min(NB - 1, Math.floor(a * NB / 0.7))].push(x, y, s);
    }
    for (let i = 0; i < 2 * NB; i++) {
      const b = buckets[i]; if (!b.length) continue;
      ctx.fillStyle = rgba(i >= NB ? col.ice : col.dot, (((i % NB) + 0.5) * 0.7 / NB) * k); ctx.beginPath();
      for (let j = 0; j < b.length; j += 3) ctx.rect(b[j], b[j + 1], b[j + 2], b[j + 2]);
      ctx.fill();
    }
    // the terminator itself, only while an attack is on screen and partly observed
    const show = (1 - state.neutral) * (state.lit > 0.01 && state.lit < 0.99 ? 1 : 0);
    if (show > 0.02) {
      const tx = terminatorX(state.lit);
      ctx.strokeStyle = rgba(col.ice, 0.32 * show * k); ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 0; i <= 60; i++) { const yy = -1 + (2 * i) / 60, w = Math.sqrt(Math.max(0, 1 - yy * yy)); const px = cx + tx * w * r, py = cy - yy * r; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.stroke();
    }
    // the limb
    ctx.strokeStyle = rgba(col.dot, 0.35 * k); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.stroke();

    // events: violet rings for predictions, amber/red rim light for simulated rule matches
    state.pulses = state.pulses.filter((t) => tS - t < PULSE_S);
    for (const t of state.pulses) {
      const u = (tS - t) / PULSE_S;
      ctx.strokeStyle = rgba(col.model, 0.65 * (1 - u) * k); ctx.lineWidth = 2.4 - u * 1.8;
      ctx.beginPath(); ctx.arc(cx, cy, r * (1 + u * 0.14), 0, 2 * Math.PI); ctx.stroke();
    }
    state.flares = state.flares.filter((f) => tS - f.t < FLARE_S);
    for (const f of state.flares) {
      const u = (tS - f.t) / FLARE_S, c = f.sev === "critical" ? col.crit : col.sus;
      const gr = ctx.createRadialGradient(cx, cy, r * 0.97, cx, cy, r * (1.06 + u * 0.1));
      gr.addColorStop(0, rgba(c, 0.38 * (1 - u))); gr.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(cx, cy, r * 1.18, 0, 2 * Math.PI); ctx.fill();
    }
    state.frames++;
    const ms = win.performance.now() - t0, P = state.perf;
    P.n++; P.avgMs += (ms - P.avgMs) / Math.min(P.n, 120); P.maxMs = Math.max(P.maxMs * 0.995, ms);
  }

  function loop(t) {
    raf = 0;
    if (!state.running) return;
    if (t - last >= 1000 / FPS - 2) { last = t; draw(t / 1000); }
    raf = win.requestAnimationFrame(loop);
  }
  function stop() { state.running = false; if (raf) win.cancelAnimationFrame(raf); raf = 0; }
  function configure() {
    const pref = background.get();
    const still = reduce.matches || root.dataset.motion === "reduce";
    const hidden = pref === "off" || win.getComputedStyle(canvas).display === "none";
    state.mode = hidden ? "off" : pref === "static" || still ? "static" : "globe";
    state.animate = state.mode === "globe";
    stop();
    if (state.mode === "off") return;
    colours(); sprite.key = "";
    if (state.mode === "static") { aimX = aimY = 0; draw(now(), true); return; }
    if (doc.hidden) return;                           // resumes on visibilitychange
    state.running = true; raf = win.requestAnimationFrame(loop);
  }

  size();
  win.addEventListener(SIGNAL, (e) => {
    applySignal(state, e.detail ?? {}, now());
    if (state.mode === "static") draw(now(), true);   // still mode: show the new state at once
  });
  win.addEventListener("resize", () => { size(); if (state.mode === "static") draw(now(), true); }, { passive: true });
  // parallax: a few pixels towards the pointer (animated mode only)
  win.addEventListener("pointermove", (e) => { if (state.animate) { aimX = ((e.clientX / W) - 0.5) * -18; aimY = ((e.clientY / H) - 0.5) * -12; } }, { passive: true });
  win.addEventListener("scroll", () => { if (state.mode === "static") draw(now(), true); }, { passive: true });
  doc.addEventListener("visibilitychange", () => (doc.hidden ? stop() : configure()));
  win.addEventListener("prefs", configure);
  reduce.addEventListener?.("change", configure);
  new win.MutationObserver((m) => (m.some((x) => x.attributeName === "data-area" || x.attributeName === "data-present")
    ? state.mode === "static" && draw(now(), true) : configure())).observe(root, { attributes: true, attributeFilter: ["data-theme", "data-motion", "data-background", "data-area", "data-present"] });
  configure();
  return state;
}
