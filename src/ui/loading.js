// LowRange loading / title screen.
// A BeamNG-style showcase: one vehicle posed on simple blocks with its suspension flexed, rendered in HD in
// Blender (art/blender/loading_screen.blend -> public/loading/<id>_<plate>.webp, see art/blender/README.md).
// Two plates per shot: `wide` (3456x1440, a 16:9 composition with side room for ultrawide screens) and `tall`
// (1440x2560, portrait). The art is drawn at device resolution with smooth scaling, covering the screen while
// keeping the vehicle in view; the body gently bobs on its springs (only the rectangle that moves is stored,
// as a sprite sheet, <id>_<plate>_settle.webp). The overlay stays in the pixel font, on its own canvas,
// integer-scaled with hard pixels. src/ui/loading_art.json (written by the render script) has the layout.
// Usage:
//   const loader = createLoadingScreen();
//   loader.setStage('Grading the trails');   // marks earlier stages done
//   loader.setProgress(0.3);                 // optional finer progress inside a stage
//   await loader.finish();                   // waits for "press any key", then dissolves away
// Pick a shot with ?shot=lc70|taco|wrx (otherwise random per launch).
import { drawText, eachPixel, measure, wrap, FONT_H } from './pixelfont.js';
import ART from './loading_art.json';
import './loading.css';

export const STAGES = [
  { label: 'Waking the physics', to: 0.2 },
  { label: 'Grading the trails', to: 0.45 },
  { label: 'Planting trees', to: 0.7 },
  { label: 'Fuelling up', to: 1 },
];

const TIPS = [
  'Air down with [ (or T) for grip on rock and sand; ] airs back up, even on the move.',
  'Lock the diffs before the ledge, not on it.',
  '4-Low, first gear, feather the throttle.',
  'Backspace takes you back to the start of your crawl, fully repaired.',
  'Arrow Up / Down (or the mouse wheel) shifts gears.',
  'Hold Shift for a gentle crawl throttle.',
  'Put the tyres on the rocks, not between them.',
  'Climb straight. Sideways is how rigs roll.',
  'Stalled? Tap I to fire the engine back up.',
];

// the rendered shots (see art/blender/README.md)
const SHOTS = { lc70: 'Cruiser 76', taco: 'Trail Pickup', wrx: 'Rally Sedan' };
const FOCUS_PAD = 0.03;   // room kept around the vehicle's box, as a share of its size

// ---------------------------------------------------------------- palette
const C = {
  b0: '#2b1910', b1: '#55321e', b2: '#7d4b27', b3: '#a86c38', b4: '#cf9757',
  r0: '#463e3b', r3: '#cdc1aa', white: '#fff3da', red: '#df4f3b',
  paint: '#f8e8b8', paintShade: '#dfae5e', gold: '#ffd866', ink: '#2a1a14',
  track: '#9a5f24', fill: '#f6eed8', fillLit: '#fffaf0', fillShade: '#c9bd9c',
};

// ---------------------------------------------------------------- helpers
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x, y) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
function hash(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// wooden plank with a seam, grain, knots and nails (drawn straight onto the context)
function plank(ctx, x, y, w, h) {
  const px = (i, j, c) => { ctx.fillStyle = c; ctx.fillRect(x + i, y + j, 1, 1); };
  ctx.fillStyle = C.b0; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  const seam = Math.floor(h / 2);
  for (let j = 0; j < h; j++) {
    let row = C.b2;
    if (j === 0 || j === seam + 1) row = C.b3; else if (j === seam) row = C.b0; else if (j === h - 1 || j === seam - 1) row = C.b1;
    ctx.fillStyle = row; ctx.fillRect(x, y + j, w, 1);
    if (row !== C.b2) continue;
    for (let i = 0; i < w; i++) {
      if (hash(i >> 3, j, 11) > 0.8 && hash(i, j, 12) > 0.3) px(i, j, C.b1);
      else if (hash(i >> 2, j, 13) > 0.9) px(i, j, C.b3);
    }
  }
  for (const [kx, ky] of [[Math.floor(w * 0.18), Math.floor(h * 0.7)], [Math.floor(w * 0.83), Math.floor(h * 0.25)]]) { px(kx, ky, C.b1); px(kx + 1, ky, C.b0); px(kx, ky + 1, C.b1); }
  for (const [nx, ny] of [[3, 2], [w - 4, 2], [3, h - 3], [w - 4, h - 3]]) { px(nx, ny, C.r3); px(nx + 1, ny + 1, C.r0); }
}

function rope(ctx, x, y0, y1) {
  for (let y = y0; y <= y1; y++) {
    const a = (y >> 1) & 1;
    ctx.fillStyle = C.b0; ctx.fillRect(x - 1, y, 4, 1);
    ctx.fillStyle = a ? C.b4 : C.b2; ctx.fillRect(x, y, 1, 1);
    ctx.fillStyle = a ? C.b2 : C.b4; ctx.fillRect(x + 1, y, 1, 1);
  }
}

// Where a plate goes on a vw x vh (device px) screen: the smallest scale that covers the screen, unless the
// vehicle's box would not fit, then smaller (the edges are then extended). The window prefers the plate's
// composed frame, slides to keep the vehicle in view and stays on the plate where it can.
// Returns { s, x0, y0, ext }: scale, plate pixel at the screen's top-left, share of the screen not covered.
export function placeArt(p, vw, vh) {
  const [fx, fy, fw, fh] = p.focus;
  const px = fw * FOCUS_PAD, py = fh * FOCUS_PAD;
  const R = { x0: fx - px, y0: fy - py, x1: fx + fw + px, y1: fy + fh + py };
  const s = Math.min(Math.max(vw / p.w, vh / p.h), vw / (R.x1 - R.x0), vh / (R.y1 - R.y0));
  const Vw = vw / s, Vh = vh / s;
  const axis = (pref, r0, r1, size, V) => (V > size
    ? (r0 + r1) / 2 - V / 2                                   // wider than the plate: centre on the vehicle
    : clamp(pref, Math.max(0, r1 - V), Math.min(size - V, r0)));
  const [Fx, Fy, Fw, Fh] = p.frame;
  const x0 = axis(Fx + Fw / 2 - Vw / 2, R.x0, R.x1, p.w, Vw);
  const y0 = axis(Fy + Fh / 2 - Vh / 2, R.y0, R.y1, p.h, Vh);
  const ext = (Math.max(0, -x0) + Math.max(0, x0 + Vw - p.w)) / Vw + (Math.max(0, -y0) + Math.max(0, y0 + Vh - p.h)) / Vh;
  return { s, x0, y0, ext };
}

// the plate that covers the screen best (ties: the one matching the screen's orientation)
export function pickPlate(shot, vw, vh) {
  const pref = vw >= vh ? 'wide' : 'tall', other = pref === 'wide' ? 'tall' : 'wide';
  if (!shot[other]) return pref;
  return placeArt(shot[other], vw, vh).ext + 0.002 < placeArt(shot[pref], vw, vh).ext ? other : pref;
}

// ---------------------------------------------------------------- the screen
export function createLoadingScreen({ title = 'LowRange' } = {}) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const root = document.createElement('div');
  root.id = 'lr-load';
  root.setAttribute('role', 'progressbar');
  root.setAttribute('aria-valuemin', '0'); root.setAttribute('aria-valuemax', '100');
  const sr = document.createElement('div'); sr.className = 'sr'; sr.setAttribute('aria-live', 'polite');
  const artCv = document.createElement('canvas'); artCv.className = 'art';
  const cv = document.createElement('canvas'); cv.className = 'ui';
  root.append(artCv, cv, sr);
  document.body.appendChild(root);
  const ctx = cv.getContext('2d');
  const actx = artCv.getContext('2d');   // keeps alpha: the dissolve cuts holes in it

  // ------------------------------------------------ the art
  const ids = Object.keys(SHOTS).filter((id) => ART[id]);
  const asked = new URLSearchParams(location.search).get('shot');
  const shot = ids.includes(asked) ? asked : ids[Math.floor(Math.random() * ids.length)];
  const meta = ART[shot] || {};
  const base = import.meta.env.BASE_URL || '/';
  // per plate: the still, the settle sheet and a working copy at plate size the settle frame is pasted into
  // 1:1 (so the moving rectangle never shows a seam), which is then scaled onto the screen
  const plates = {};
  function plate(name) {
    if (plates[name]) return plates[name];
    const m = meta[name], P = plates[name] = { name, m, ok: false, sheetOk: false, work: null, frame: -1 };
    P.still = new Image(); P.still.decoding = 'async';
    P.still.onload = () => {
      P.work = document.createElement('canvas'); P.work.width = m.w; P.work.height = m.h;
      P.work.getContext('2d').drawImage(P.still, 0, 0);
      P.ok = true; P.frame = 0;
      if (st.dissolve < 0 && (!cur || pickPlate(meta, devW(), devH()) === name)) { cur = P; build(); }
      if (!reduced && m.settle) {
        P.sheet = new Image(); P.sheet.decoding = 'async';
        P.sheet.onload = () => { P.sheetOk = true; };
        P.sheet.src = `${base}loading/${shot}_${name}_settle.webp`;
      }
    };
    P.still.src = `${base}loading/${shot}_${name}.webp`;
    return P;
  }
  const devW = () => Math.round(innerWidth * (devicePixelRatio || 1));
  const devH = () => Math.round(innerHeight * (devicePixelRatio || 1));
  let cur = null;               // the plate on screen (loaded)
  root.style.background = meta.wide ? meta.wide.tint : '#e2c085';

  let W = 0, H = 0, U = 1, L = null; // overlay: logical size, device px per logical px, layout
  let VW = 0, VH = 0, A = null;      // art canvas size (device px) and placement
  const st = {
    stage: 0, from: 0, target: 0, stageT: 0, shown: 0, done: false, ready: false, failed: null,
    tip: Math.floor(Math.random() * TIPS.length), tipT: 0, t: 0, dissolve: -1,
  };

  // ------------------------------------------------ layout + static bake
  function build() {
    const dpr = devicePixelRatio || 1;
    VW = devW(); VH = devH();
    // the art: device resolution, smooth
    const want = pickPlate(meta, VW, VH);
    if (meta[want] && (!cur || cur.name !== want)) {
      const P = plate(want);
      if (P.ok) cur = P;
    }
    artCv.width = VW; artCv.height = VH;
    artCv.style.width = `${VW / dpr}px`; artCv.style.height = `${VH / dpr}px`;
    A = cur ? placeArt(cur.m, VW, VH) : null;
    drawArt();

    // the overlay: a small pixel canvas scaled up by a whole number, so the pixel font stays crisp and grows
    // with the screen (1080p: 4x, 1440p: 5x, 4K: 8x; phones in portrait about 5x)
    const portrait = VW < VH;
    U = Math.max(1, Math.round(portrait ? Math.min(VW / 250, VH / 420) : Math.min(VW / 480, VH / 270)));
    W = Math.ceil(VW / U); H = Math.ceil(VH / U);
    cv.width = W; cv.height = H;
    cv.style.width = `${(W * U) / dpr}px`; cv.style.height = `${(H * U) / dpr}px`;
    ctx.imageSmoothingEnabled = false;

    // title plank hanging from the top-left
    const ts = 3, tw = measure(title) * ts, pw = tw + 26, ph = FONT_H * ts + 12;
    const tx0 = Math.max(8, Math.round(W * 0.03)), ty0 = Math.max(6, Math.round(H * 0.035));
    const sign = document.createElement('canvas'); sign.width = pw + 4; sign.height = ty0 + ph + 4;
    const sg = sign.getContext('2d');
    rope(sg, 16, 0, ty0); rope(sg, pw - 18, 0, ty0);
    plank(sg, 1, ty0, pw, ph);
    const lx = 14, ly = ty0 + 5, lit = new Set();
    eachPixel(title, 0, 0, 1, (x, y) => lit.add(x + ',' + y));
    sg.fillStyle = C.b0;
    eachPixel(title, lx, ly, ts, (x, y) => sg.fillRect(x - 1, y - 1, ts + 2, ts + 2));   // carved edge
    eachPixel(title, lx, ly, ts, (x, y) => sg.fillRect(x + 1, y + 2, ts, ts));           // carved shadow
    eachPixel(title, 0, 0, 1, (gx, gy) => {
      const x = lx + gx * ts, y = ly + gy * ts;
      sg.fillStyle = C.paint; sg.fillRect(x, y, ts, ts);
      if (!lit.has(gx + ',' + (gy + 1))) { sg.fillStyle = C.paintShade; sg.fillRect(x, y + ts - 1, ts, 1); }
      if (!lit.has(gx + ',' + (gy - 1)) && hash(gx, gy, 8) > 0.5) { sg.fillStyle = C.white; sg.fillRect(x + 1, y, 1, 1); }
    });

    // trail tip: top-right, or under the title when there is no room beside it (narrow / portrait screens)
    const signBottom = ty0 + ph;
    let tipW = clamp(Math.round(W * 0.36), 120, 200);
    const stacked = tx0 + pw + 16 > W - tx0 - tipW;
    if (stacked) tipW = Math.min(220, W - 2 * tx0);
    const barW = stacked ? Math.min(260, W - 2 * tx0) : clamp(Math.round(W * 0.34), 110, 190);
    L = { bg: null, sign, signX: tx0 - 1, signBottom, caption: String(SHOTS[shot] ?? ''),
      px: tx0, barY: H - Math.max(16, Math.round(H * 0.07)), barW, tipW, stacked,
      tipY: stacked ? signBottom + 22 : Math.max(6, Math.round(H * 0.035)) + 2 };
  }

  // the plate onto the art canvas; past the plate's edges (only on extreme screen shapes) mirrored copies
  function drawArt() {
    actx.fillStyle = cur ? cur.m.tint : root.style.background || '#e2c085';
    actx.fillRect(0, 0, VW, VH);
    if (!cur || !A) return;
    const { s, x0, y0 } = A, m = cur.m, dw = m.w * s, dh = m.h * s, dx = -x0 * s, dy = -y0 * s;
    actx.imageSmoothingEnabled = true; actx.imageSmoothingQuality = 'high';
    for (let ty = -1; ty <= 1; ty++) for (let tx = -1; tx <= 1; tx++) {
      const left = dx + tx * dw, top = dy + ty * dh;
      if (left >= VW || top >= VH || left + dw <= 0 || top + dh <= 0) continue;
      actx.save();
      actx.translate(tx ? left + dw : left, ty ? top + dh : top);
      actx.scale(tx ? -1 : 1, ty ? -1 : 1);
      actx.drawImage(cur.work, 0, 0, dw, dh);
      actx.restore();
    }
  }

  // paste settle frame f into the working copy (1:1) and redraw
  function settle(f) {
    const P = cur, S = P && P.m.settle;
    if (!S || !P.sheetOk || P.frame === f) return;
    const [x, y, w, h] = S.rect, c = f % S.cols, r = Math.floor(f / S.cols);
    P.work.getContext('2d').drawImage(P.sheet, c * w, r * h, w, h, x, y, w, h);
    P.frame = f;
    drawArt();
  }

  // ------------------------------------------------ live drawing
  const text = (s, x, y, color = C.paint, scale = 1) => drawText(ctx, s, x, y, color, { scale, outline: C.ink });

  function drawProgress() {
    const { px, barY, barW } = L;
    if (st.ready && !st.failed) {
      if (st.dissolve < 0 && (reduced || (st.t * 1.4) % 1 < 0.7)) text(coarse ? 'Tap to start' : 'Press any key', px, barY - 10, C.paint, 2);
      return;
    }
    // stage label with live dots
    const stage = STAGES[Math.min(st.stage, STAGES.length - 1)];
    let label = st.failed ? 'Stuck!' : stage.label;
    if (!st.failed) label += '.'.repeat(reduced ? 3 : 1 + (Math.floor(st.t * 3) % 3));
    text(label, px, barY - 13, st.failed ? C.red : C.paint);
    const pct = `${Math.round(st.shown * 100)}%`;
    text(pct, px + barW - measure(pct), barY - 13, C.gold);
    // the bar: dark frame, sunken track, cream fill with a lit top row
    const h = 5, fw = Math.round((barW - 2) * st.shown);
    ctx.fillStyle = C.ink; ctx.fillRect(px - 1, barY - 1, barW + 2, h + 2);
    ctx.fillStyle = C.track; ctx.fillRect(px, barY, barW, h);
    ctx.fillStyle = C.b1; ctx.fillRect(px, barY, barW, 1);
    if (fw > 0) {
      ctx.fillStyle = C.fill; ctx.fillRect(px + 1, barY + 1, fw, h - 2);
      ctx.fillStyle = C.fillLit; ctx.fillRect(px + 1, barY + 1, fw, 1);
      ctx.fillStyle = C.fillShade; ctx.fillRect(px + 1, barY + h - 2, fw, 1);
    }
    // stage notches
    for (const s of STAGES.slice(0, -1)) { ctx.fillStyle = C.ink; ctx.fillRect(px + Math.round(s.to * barW), barY + h - 1, 1, 2); }
  }

  function drawTip() {
    const maxW = L.tipW, right = W - L.px;
    // right-aligned beside the title, left-aligned under it when stacked
    const ax = (w) => (L.stacked ? L.px : right - w);
    const head = st.failed ? 'Something broke' : 'Trail tip';
    const y0 = L.tipY;
    text(head, ax(measure(head)), y0, st.failed ? C.red : C.gold);
    const msg = st.failed || TIPS[st.tip];
    let lines = wrap(msg, maxW);
    for (let w = maxW - 4; w > maxW * 0.5; w -= 4) { const t = wrap(msg, w); if (t.length > lines.length) break; lines = t; }  // even out ragged lines
    lines = lines.slice(0, st.failed ? 4 : 3);
    const reveal = reduced ? 1 : clamp(st.tipT / 0.35, 0, 1);
    ctx.save(); ctx.beginPath(); ctx.rect(L.stacked ? L.px - 2 : right - maxW - 2, y0 + 10, maxW + 4, 12 * lines.length + 2); ctx.clip();
    ctx.globalAlpha = reveal;
    lines.forEach((ln, i) => text(ln, ax(measure(ln)), y0 + 12 + i * 11));
    ctx.restore();
  }

  let last = performance.now(), raf = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    st.t += dt; st.tipT += dt; st.stageT += dt;
    if (st.tipT > 6 && !st.failed) { st.tipT = 0; st.tip = (st.tip + 1) % TIPS.length; }
    // creep forward inside a stage so the bar keeps moving during long async waits, never past the stage end
    const stageEnd = STAGES[Math.min(st.stage, STAGES.length - 1)].to;
    const goal = st.done ? 1 : Math.max(st.target, lerp(st.from, stageEnd - 0.03, 1 - Math.exp(-st.stageT / 2.5)));
    st.shown = Math.min(goal, st.shown + dt * (0.22 + 1.6 * Math.max(0, goal - st.shown)));
    if (st.done && st.shown >= 0.999 && !st.ready) becomeReady();

    // the art only changes when the settle loop steps (and is frozen once the dissolve starts)
    if (!reduced && st.dissolve < 0 && cur && cur.m.settle) settle(Math.floor(st.t * (meta.fps || 5)) % cur.m.settle.frames);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(L.sign, L.signX, 0);
    text(L.caption, L.px + 2, L.signBottom + 6, C.paint);
    drawTip();
    drawProgress();
    if (st.dissolve >= 0) dissolveStep(dt);
    if (root.isConnected) raf = requestAnimationFrame(frame);
  }

  // ------------------------------------------------ finish: gate + transition
  let resolveFinish = null;
  const finished = new Promise((r) => { resolveFinish = r; });
  // automated browsers (tests) skip the gate unless the URL has ?loader
  const skipGate = navigator.webdriver && !/[?&]loader\b/.test(location.search);

  function becomeReady() {
    st.ready = true;
    sr.textContent = coarse ? 'Loaded. Tap to start.' : 'Loaded. Press any key to start.';
    root.setAttribute('aria-valuenow', '100');
    root.classList.add('ready');
  }
  function start() { if (st.ready && st.dissolve < 0) { st.dissolve = 0; root.style.background = 'transparent'; } }
  function onKey(e) {
    if (!root.isConnected) return;
    // swallow input while the screen is up so the menu underneath doesn't react
    e.stopImmediatePropagation();
    if (e.type === 'keydown') { if (e.key !== 'Tab') e.preventDefault(); if (!e.repeat) start(); }
  }
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', onKey, true);
  root.addEventListener('pointerdown', start);

  // ordered pixel dissolve in 4x4 overlay-pixel blocks (the same blocks on both canvases), or a short fade
  // when reduced motion is on
  const DUR = reduced ? 0.25 : 0.7;
  function cut(c, B, k) {
    const w = c.canvas.width, h = c.canvas.height;
    c.save(); c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; c.beginPath();
    for (let by = 0; by * B < h; by++) for (let bx = 0; bx * B < w; bx++) {
      const t = 0.55 * bayer(bx, by) + 0.45 * hash(bx, by, 21);
      if (t < k) c.rect(bx * B, by * B, B, B);
    }
    c.fill(); c.restore();
  }
  function dissolveStep(dt) {
    st.dissolve += dt;
    const k = st.dissolve / DUR;
    if (k >= 1) { close(); return; }
    if (reduced) { root.style.opacity = String(1 - k); return; }
    cut(ctx, 4, k);
    cut(actx, 4 * U, k);   // the art is not redrawn while dissolving, so its cut-outs build up
  }
  function close() {
    cancelAnimationFrame(raf);
    removeEventListener('keydown', onKey, true);
    removeEventListener('keyup', onKey, true);
    removeEventListener('resize', onResize);
    root.remove();
    resolveFinish();
  }

  function onResize() { if (st.dissolve < 0) build(); }
  addEventListener('resize', onResize);
  if (meta.wide || meta.tall) plate(pickPlate(meta, devW(), devH()));
  build();
  raf = requestAnimationFrame(frame);

  function setStage(label) {
    const i = STAGES.findIndex((s) => s.label === label);
    if (i < 0 || i < st.stage) return;
    if (i > st.stage) { st.stage = i; st.from = i ? STAGES[i - 1].to : 0; st.stageT = 0; st.target = Math.max(st.target, st.from); }
    sr.textContent = `${label}…`;
    root.setAttribute('aria-valuenow', String(Math.round(st.target * 100)));
  }
  return {
    setStage,
    setProgress(f) { st.target = Math.max(st.target, clamp(f, 0, 1)); },
    fail(err) { st.failed = String(err && err.message || err).slice(0, 120); st.tipT = 0; },
    // marks everything loaded; resolves once the player has pressed a key and the screen has dissolved
    finish() { st.done = true; st.stage = STAGES.length; st.target = 1; if (skipGate) close(); return finished; },
  };
}
