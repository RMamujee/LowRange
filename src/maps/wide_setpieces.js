// Set-piece rock crawls (2026-11-28 rework of the double blacks on the island and the desert).
//
// A set-piece trail is a run of named, distinct obstacles ("pieces") joined by short breathers, on
// ground that is itself sculpted: every piece shapes the heightfield (a climb, a drop, a bowl, a
// tilt, a gully, a spine, holes) and lays big rock forms on it (bedrock plates with cracks between
// them, domes, columns, fins, wedges, chockstones, angular and rounded boulders from 0.3 m to
// house-sized). Nothing is a lane: there are no cleared channels and no marked lines. Each piece
// is a field of rock the driver reads and invents a line through: tyres on rock tops, straddling,
// climbing over; the rock is climbable in many places, not in one cleared place.
//
// Used through src/maps/widecrawl.js (setupWide / shapeAt / wideRocks) by src/maps/jungle.js and
// src/maps/desert.js for trails whose `crawl` has `pieces` instead of `cruxes`:
//   crawl: { base: [left, right], pieces: [SP(name, type, len, { gap, w: [l, r], ...params })] }
// `gap` is the breather before the piece (m along the trail, default 10); the first piece starts
// `start` m in (default 22). Each piece becomes one entry of `t.cruxes` ({ name, s0, s1, parts:
// [{ f: type }], features }), so every reader of the old cruxes (recovery points, tests, views)
// still works.
//
// Profiles: a piece may reshape the trail's own height (`t.pts[].h`) with `prof` knots [[u, dh]]:
// a climb concentrated into a slab, a drop-off, a crest you can't see over, a bowl. An offset left
// at the end of a piece is eased back out over the following `relax` metres (default 26).
//
// Heights are for the Cruiser in crawl gear, aired down, lockers in (square ledge 0.40 m, chamfered
// 0.75 m; test/ledgeclimb.mjs): lips on climbs 0.25-0.45 m, rounded or chamfered where higher;
// side tilts up to about 22 degrees before kickers (it tips at about 38); squeezes 2.45 m and up
// (1.86 m over its tyres). Passability is proved per piece by test/widesetpieces.mjs.
import { clamp, smooth, lerp, fbm, rng } from './common.js';

export const SP = (name, type, len, o = {}) => ({ name, type, len, ...o });

const hash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
const bump = (d, r) => (Math.abs(d) >= r ? 0 : (1 - (d / r) ** 2) ** 2);
const sstep = (a, b, x) => smooth(a, b, x);

// ---------------------------------------------------------------- path sampling (binary search)
function idxAt(P, s) { let lo = 0, hi = P.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s <= s) lo = m; else hi = m; } return lo; }
export function pathAt(t, s) {
  const P = t.pts, i = Math.min(P.length - 2, idxAt(P, clamp(s, 0, t.length))), a = P[i], b = P[i + 1];
  const f = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1), dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
  return { x: lerp(a.x, b.x, f), z: lerp(a.z, b.z, f), h: lerp(a.h, b.h, f), tx: dx / L, tz: dz / L };
}

// Catmull-Rom through knots [[u, y], ...] (non-uniform, flat at the first and last knot); held
// at the end values outside.
function knotsAt(K, u) {
  if (u <= K[0][0]) return K[0][1];
  if (u >= K.at(-1)[0]) return K.at(-1)[1];
  let i = 0; while (i < K.length - 2 && K[i + 1][0] <= u) i++;
  const p0 = K[Math.max(0, i - 1)], p1 = K[i], p2 = K[i + 1], p3 = K[Math.min(K.length - 1, i + 2)], du = p2[0] - p1[0];
  const m1 = i === 0 ? 0 : ((p2[1] - p0[1]) / (p2[0] - p0[0])) * du, m2 = i + 2 >= K.length ? 0 : ((p3[1] - p1[1]) / (p3[0] - p1[0])) * du;
  const t = (u - p1[0]) / du, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
}

// ---------------------------------------------------------------- the pieces
// Each type: prof(P, L) -> knots (optional), hf(u, v, P, c) -> height offset of the ground at u m into
// the piece and v m across (+ to the left, the +lat side), `rock` (bare rock underfoot) and
// rocks(X, c, P) -> places its rock. P: the piece's params (defaults filled in), c: its crux.
// Defaults are per type; a map overrides any of them per piece.
const DEF = {
  field:    { density: 1, style: 'mixed', big: 0.14, slab: 0.2, hump: 0.25 },
  bowl:     { depth: 2.6, exitLip: [0.22, 0.34], cobble: 0.9 },
  crest:    { height: 2.8, pile: 1 },
  slab:     { rise: 3.6, twist: 0.16, rows: 4, cols: 3, lip: [0.12, 0.3], crack: [0.28, 0.46], blocks: 4 },
  dome:     { height: 2.4, lat: 1.8, ra: 7.5, rb: 5.2, skirt: 0.3 },
  wedge:    { depth: 1.6, wall: 4.4, groove: 0.45, meander: 1.0, chocks: 4, fall: -1.2 },
  spine:    { height: 1.3, half: 4.5, swing: 3.0, crest: [0.25, 0.7] },
  shelf:    { tilt: [0.38, -0.22], kick: [0.28, 0.42], drop: 1 },
  squeeze:  { opening: [2.7, 2.85], floor: [0.3, 0.4], gates: 2, wall: [1.6, 3.4] },
  holes:    { depth: [0.5, 0.72], radius: [1.3, 1.75], pitch: 2.9, spacing: 2.6, hump: 0.35 },
  columns:  { rise: 1.4, jitter: 0.16, r: [0.55, 0.7], tall: 0.1, gapP: 0.06 },
  choke:    { pinch: 3.0, ramp: [0.3, 0.44, 0.58], giants: 6, rise: 0.7 },
  drop:     { height: 2.2, lip: 0.46, run: 4.2 },
  crack:    { opening: [0.55, 0.7], angle: 0.55, deep: 0.35 },
  tube:     { depth: 1.9, width: 5.6, arch: 6.5, clear: 3.2 },
  fins:     { n: 3, h: [1.5, 2.4], low: [0.26, 0.32], angle: 0.5, saddle: 0.3 },
  stairs:   { treads: 4, lip: [0.32, 0.5], seam: 0.45 },
  twist:    { rise: 2.4, tilt: 0.3, kick: [0.26, 0.4] },
  potholes: { depth: [0.7, 1.0], radius: [1.7, 2.4], n: 7, lip: 0.26 },
  tors:     { giants: 5, size: [3.0, 4.8], dome: 1.8 },
  // triple black only (2026-12-04, src/maps/jungle.js Caldera Wall and Riptide Ravine)
  wall:     { rise: 1.35, at: 0.45, lip: [0.22, 0.34], ramp: [0.5, 0.62, 0.66], side: 1 },
  ledges:   { treads: 3, lip: [0.78, 0.94], seam: 0.5, stepUp: 0.42 },
  cascade:  { rise: 4.2, tiers: 5, lip: [0.72, 0.9], top: 1.25, notch: 0.92, chan: 0.4, side: 1, wall: 1.8, pool: 0.8 },
  bog:      { depth: 0.52, pits: 0.3, dip: 0.3, density: 1 },
};
// The ground of a cascade (a waterfall climb): where its stream runs (lat at u) and where its plunge pool is
const cascadeChan = (u, P, c) => P.side * Math.max(1.2, c.halfSide(u, P.side) - 1.0);
const cascadePool = (P, L) => L * 0.13;

// the side offset of a lateral feature that wanders along the piece: amplitude `a`, `k` waves
const wander = (u, L, a, k, ph) => a * Math.sin((u / L) * Math.PI * k + ph);

const TYPES = {
  // A dense boulder field: rocks of every size and shape packed across the corridor, no channels.
  field: {
    hf: (u, v, P) => 0.22 * fbm(u * 0.21 + P.seed, v * 0.21 - P.seed, 2),
    rocks: (X, c, P) => X.field(c, c.s0 + 0.5, c.s1 - 0.5, P),
  },
  // Drop into a rocky bowl, cobbles on the floor, a broken lip to climb out over.
  bowl: {
    prof: (P, L) => { const gi = P.gIn ?? 0.36, go = P.gOut ?? 0.34, a = L * 0.1, D = Math.min(P.depth, (L - a - 4) / (1 / gi + 1 / go)), b = a + D / gi, d = L - 1.5, c = d - D / go; return [[0, 0], [a, 0.05], [b, -D], [c, -D * 0.95], [d, 0], [L, 0]]; },
    hf: (u, v, P, c) => { const w = c.halfSide(u, v); return -0.5 * P.depth * Math.max(0, 1 - (v / Math.max(3, w)) ** 2) * sstep(0, c.len * 0.3, u) * sstep(c.len, c.len * 0.62, u); },
    rock: true,
    rocks: (X, c, P) => {
      const L = c.len;
      X.field(c, c.s0 + L * 0.3, c.s0 + L * 0.62, { ...P, density: P.cobble, style: 'round', big: 0.04, slab: 0.05, small: 0.7 });
      // the exit lip: broken plates across the climb-out, each with its own lip
      X.plateRow(c, c.s0 + L * 0.68, c.s0 + L * 0.84, P.exitLip, { cols: [3, 4], skew: 0.45, crack: [0.22, 0.36] });
      // two blocks at the drop-in
      for (let k = 0; k < 2; k++) X.round(c, c.s0 + L * (0.2 + 0.06 * k), X.latIn(c.s0 + L * 0.2, X.R()), 1.1 + X.R() * 0.5, 0.3 + X.R() * 0.12);
    },
  },
  // A blind crest: a steep climb to a narrow hump, rock piled on the far side where you can't see.
  crest: {
    prof: (P, L) => { const gu = P.gUp ?? 0.36, gd = P.gDown ?? 0.4, a = L * 0.1, Hh = Math.min(P.height, (L - a - 3.5) / (1 / gu + 1 / gd)), b = a + Hh / gu, c = b + 1.5, d = c + Hh / gd; return [[0, 0], [a, -0.1], [b, Hh], [c, Hh * 0.95], [d, 0], [L, 0]]; },
    hf: (u, v, P, c) => 0.25 * fbm(u * 0.3 + P.seed, v * 0.3, 2),
    rock: true,
    rocks: (X, c, P) => {
      const L = c.len;
      X.plateRow(c, c.s0 + L * 0.24, c.s0 + L * 0.48, [0.12, 0.28], { cols: [3, 4], skew: 0.25, crack: [0.25, 0.4] });
      // over the top: a pile across most of the corridor, the low gaps in it hidden until you are on the crest
      X.field(c, c.s0 + L * 0.58, c.s0 + L * 0.8, { ...P, density: 1.1, style: 'angular', big: 0.22, slab: 0.1 });
    },
  },
  // A slab climb with a turn in it: bedrock plates broken by cracks, the cross-slope twisting from
  // one side to the other half way up, a few boulders sitting on it.
  slab: {
    prof: (P, L) => { const g = P.grade ?? 0.4, a = L * 0.1, Hh = Math.min(P.rise, (L * 0.85 - a) * g), b = a + Hh / g; return [[0, 0], [a, -0.15], [(a + b) / 2, Hh * 0.5], [b, Hh], [L, Hh]]; },
    hf: (u, v, P, c) => v * P.twist * Math.cos((u / c.len) * Math.PI) * sstep(-3, 3, u) * sstep(c.len + 3, c.len - 3, u),
    rock: true,
    rocks: (X, c, P) => {
      const L = c.len;
      X.plateRow(c, c.s0 + L * 0.1, c.s0 + L * 0.92, P.lip, { rows: P.rows, cols: [P.cols, P.cols + 1], skew: 0.35, crack: P.crack });
      for (let k = 0; k < P.blocks; k++) { const s = c.s0 + L * (0.25 + 0.6 * X.R()); X.block(c, s, X.latIn(s, X.R()), 0.9 + X.R() * 0.7, 0.45 + X.R() * 0.25); }
    },
  },
  // A big whaleback dome to drive up and over, set to one side, the ground round it off-camber, a
  // crack across its top; boulders on the skirt.
  dome: {
    hf: (u, v, P, c) => { const du = (u - c.len / 2) / P.ra, dv = (v - P.lat) / P.rb; const q = du * du + dv * dv; return q < 1 ? P.height * (1 - q) ** 1.6 : 0; },
    rock: true,
    rocks: (X, c, P) => {
      const sc = c.s0 + c.len / 2, rr = 0.82;
      // the dome's rock skin, in two pieces with a crack across it
      X.dome(c, sc - P.ra * 0.32, P.lat, P.ra * 0.55, P.rb * rr, 0.3, { cut: 'back' });
      X.dome(c, sc + P.ra * 0.36, P.lat + 0.3, P.ra * 0.52, P.rb * rr, 0.26, { cut: 'front' });
      X.field(c, c.s0 + 1, c.s1 - 1, { ...P, density: P.skirt, style: 'mixed', big: 0.1, avoid: (s, lat) => ((s - sc) / (P.ra * 0.95)) ** 2 + ((lat - P.lat) / (P.rb * 0.95)) ** 2 < 1 });
    },
  },
  // A V-gully: both walls slope into a narrow groove that wanders, chockstones in the groove; the
  // truck rides the walls and is tipped onto its sidewalls whichever line it takes.
  wedge: {
    prof: (P, L) => [[0, 0], [L * 0.5, P.fall * 0.5], [L, P.fall]],
    hf: (u, v, P, c) => {
      const e = sstep(-2, 4, u) * sstep(c.len + 2, c.len - 4, u), vc = wander(u, c.len, P.meander, 2.2, P.seed);
      const d = Math.abs(v - vc);
      return -e * (P.depth * Math.max(0, 1 - d / P.wall) + P.groove * Math.max(0, 1 - d / 1.1));
    },
    rock: true,
    rocks: (X, c, P) => {
      for (let k = 0; k < P.chocks; k++) {
        const u = c.len * (0.2 + (0.6 * (k + X.R() * 0.5)) / P.chocks), vc = wander(u, c.len, P.meander, 2.2, P.seed);
        X.round(c, c.s0 + u, vc + (k % 2 ? 1 : -1) * (0.55 + X.R() * 0.3), 0.9 + X.R() * 0.4, 0.3 + X.R() * 0.12);
      }
      // boulders on the walls, staggered
      for (let u = 2; u < c.len - 2; u += 2.6 + X.R() * 1.6) {
        const vc = wander(u, c.len, P.meander, 2.2, P.seed), sd = X.R() < 0.5 ? -1 : 1;
        X.round(c, c.s0 + u, vc + sd * (1.8 + X.R() * 1.6), 0.7 + X.R() * 0.6, 0.24 + X.R() * 0.16);
      }
    },
  },
  // A rock spine wandering across the corridor, the ground falling away both sides of it: straddle
  // a low stretch, ride one side off-camber, cross over at a saddle.
  spine: {
    hf: (u, v, P, c) => { const e = sstep(-3, 3, u) * sstep(c.len + 3, c.len - 3, u), vc = wander(u, c.len, P.swing, 1.0, P.seed); return e * P.height * Math.max(0, 1 - Math.abs(v - vc) / P.half); },
    rock: true,
    rocks: (X, c, P) => {
      // the spine's crest in pieces, each its own height: saddles where it can be crossed
      const n = Math.max(4, Math.round(c.len / 3.2));
      for (let k = 0; k < n; k++) {
        const ua = (c.len * k) / n + 0.25, ub = (c.len * (k + 1)) / n - 0.25, va = wander(ua, c.len, P.swing, 1.0, P.seed), vb = wander(ub, c.len, P.swing, 1.0, P.seed);
        const ha = lerp(P.crest[0], P.crest[1], hash(P.seed, k)), hb = lerp(P.crest[0], P.crest[1], hash(P.seed, k + 1));
        X.fin(c, c.s0 + ua, va, c.s0 + ub, vb, ha, hb, 1.5 + X.R() * 0.4, 0.5);
      }
      X.field(c, c.s0 + 1, c.s1 - 1, { ...P, density: 0.18, style: 'angular', big: 0.05, slab: 0.25 });
    },
  },
  // An off-camber shelf above a drop: the corridor leans towards its open side (and the lean swings
  // round half way), kickers under the high-side wheels, the low edge falling away.
  shelf: {
    hf: (u, v, P, c) => {
      const e = sstep(-4, 3, u) * sstep(c.len + 4, c.len - 3, u), tilt = lerp(P.tilt[0], P.tilt[1], sstep(c.len * 0.35, c.len * 0.75, u));
      const w = c.halfSide(u, -Math.sign(tilt));
      return e * (v * tilt - (P.drop ? Math.max(0, -Math.sign(tilt) * v - w) * (P.dropK ?? 1.4) : 0));
    },
    rock: true,
    rocks: (X, c, P) => {
      // the shelf itself: big tilted slabs, joints between them, low lips (the lean is the problem)
      X.plateRow(c, c.s0 + 0.5, c.s1 - 0.5, [0.06, 0.2], { cols: [2, 2], skew: 0.25, crack: [0.25, 0.4], rows: Math.max(3, Math.round(c.len / 6)), missing: 0.15, bev: 0.4 });
      // kickers: a few under the high-side wheels, one or two lower down
      for (let u = 2 + X.R() * 2; u < c.len - 1.5; u += 3.2 + X.R() * 2.4) {
        const tilt = lerp(P.tilt[0], P.tilt[1], sstep(c.len * 0.35, c.len * 0.75, u)), hi = Math.sign(tilt), s = c.s0 + u, w = c.halfSide(u, hi);
        const lat = hi * (X.R() < 0.8 ? lerp(0.6, w - 1.4, X.R()) : -lerp(0.5, c.halfSide(u, -hi) - 1.6, X.R()));
        X.block(c, s, lat, 0.8 + X.R() * 0.5, lerp(P.kick[0], P.kick[1], X.R()), { tilt: tilt * 0.5 });
      }
    },
    edge: (sd, u, P, c) => { const tilt = lerp(P.tilt[0], P.tilt[1], sstep(c.len * 0.35, c.len * 0.75, u)); return !P.drop || sd === Math.sign(tilt); }, // (no wall on the open side: it drops away)
  },
  // Tight squeezes: big blocks wall the corridor off but for a gap a little wider than a truck, with a
  // rock in its floor; the next gate's gap on the other side and skewed the other way.
  squeeze: {
    hf: (u, v, P) => 0.18 * fbm(u * 0.3 + P.seed, v * 0.3, 2),
    rock: true,
    rocks: (X, c, P) => {
      for (let g = 0; g < P.gates; g++) {
        const u = c.len * (0.28 + (0.5 * g) / Math.max(1, P.gates - 1)), s = c.s0 + u, w = c.half(u), side = (g % 2 ? 1 : -1) * (P.side ?? 1);
        const gap = lerp(P.opening[0], P.opening[1], X.R()), mid = side * lerp(0.3, 0.8, X.R()), skew = -side * (0.22 + X.R() * 0.16); // (the second gap a truck-turn on: an S through both)
        X.gate(c, s, mid, gap, skew, P.wall);
        // a rock in the floor of the gap under one wheel track: that tyre climbs it and the truck leans towards a wall
        X.round(c, s + (X.R() - 0.5) * 0.6, mid + (X.R() < 0.5 ? -1 : 1) * 0.72, 0.7 + X.R() * 0.15, lerp(P.floor[0], P.floor[1], X.R()));
      }
      X.field(c, c.s0 + 0.5, c.s1 - 0.5, { ...P, density: 0.18, style: 'mixed', big: 0, slab: 0.25, avoid: (s) => X.nearGate(c, s, 1.6) });
    },
  },
  // Cross-axle ground: staggered holes and humps on the diagonal, every way through drops a front
  // wheel and lifts the opposite rear; angular rocks on the hump tops.
  holes: {
    hf: (u, v, P, c) => {
      const e = sstep(-2, 1, u) * sstep(c.len + 2, c.len - 1, u);
      let dh = 0;
      const k0 = Math.round((u - 1.5) / P.pitch);
      for (let k = k0 - 1; k <= k0 + 1; k++) {
        if (k < 0) continue;
        const uk = 1.5 + k * P.pitch;
        if (uk > c.len - 1.2) continue;
        const off = (k % 2 ? P.spacing / 2 : 0) + (hash(P.seed, k) - 0.5) * 0.8, j0 = Math.round((v - off) / P.spacing);
        for (let j = j0 - 1; j <= j0 + 1; j++) {
          const cv = off + j * P.spacing, rad = lerp(P.radius[0], P.radius[1], hash(P.seed + k, j)), d = Math.hypot(u - uk, (v - cv) * 0.9);
          dh -= lerp(P.depth[0], P.depth[1], hash(P.seed + j, k)) * bump(d, rad);
          dh += P.hump * bump(Math.hypot(u - uk - P.pitch / 2, v - cv - P.spacing / 2), rad * 0.9);
        }
      }
      return dh * e;
    },
    rocks: (X, c, P) => {
      for (let u = 2.5; u < c.len - 1.5; u += P.pitch) for (let v = -c.half(u).r + 1; v < c.half(u).l - 1; v += P.spacing * (1.3 + X.R())) {
        if (X.R() < 0.72) continue;
        X.block(c, c.s0 + u + P.pitch / 2, v + P.spacing / 2, 0.6 + X.R() * 0.5, 0.2 + X.R() * 0.12);
      }
      X.field(c, c.s0 + 1, c.s1 - 1, { ...P, density: 0.2, style: 'round', big: 0.25, slab: 0 });
    },
  },
  // Basalt columns: a terrace of hexagonal columns packed edge to edge, every top its own height and
  // tilt, climbing as it goes, a few standing tall, a few missing.
  columns: {
    prof: (P, L) => [[0, 0], [L * 0.2, 0], [L, P.rise * 0.4]],
    rock: true,
    rocks: (X, c, P) => X.columns(c, c.s0 + 1, c.s1 - 1.5, P),
  },
  // A boulder choke: giant boulders pinch the gully, smaller ones jammed between them make a rough
  // ramp, a chockstone wedged overhead.
  choke: {
    prof: (P, L) => [[0, 0], [L * 0.3, -0.3 * Math.sign(P.rise)], [L * 0.75, P.rise], [L, P.rise]],
    hf: (u, v, P, c) => -0.9 * bump(Math.abs(v) / Math.max(2, c.half(u).l + c.half(u).r) * 2, 1) * sstep(-2, 4, u) * sstep(c.len + 2, c.len - 4, u),
    rock: true,
    rocks: (X, c, P) => X.choke(c, P),
  },
  // A drop-off: a lip at the top, a steep run down, a rock to turn round at the bottom.
  drop: {
    prof: (P, L) => { const g = P.grade ?? 0.48, a = L * 0.3, Hh = Math.min(P.height, L * 0.55 * g), b = a + Hh / g; return [[0, 0], [a, 0.1], [b, -Hh], [L, -Hh]]; },
    hf: (u, v, P, c) => 0.2 * fbm(u * 0.3 + P.seed, v * 0.3, 2) * sstep(c.len * 0.4, c.len * 0.6, u),
    rock: true,
    rocks: (X, c, P) => X.dropoff(c, P),
  },
  // A wide fissure running across the corridor on the diagonal between two rock plates (one wheel drops
  // in at a time), small cracks and a raised plate edge beyond.
  crack: {
    hf: (u, v, P, c) => { const e = sstep(-2, 2, u) * sstep(c.len + 2, c.len - 2, u), d = (u - c.len * 0.45) * Math.cos(P.angle) - v * Math.sin(P.angle); return -e * P.deep * bump(Math.abs(d), 1.6); },
    rock: true,
    rocks: (X, c, P) => X.fissure(c, P),
  },
  // A lava tube with its roof fallen in: down into the trench, under the roof that still stands, out
  // over the broken roof slabs.
  tube: {
    prof: (P, L) => [[0, 0], [L * 0.2, 0], [L * 0.75, 0.6], [L, 0.6]],
    hf: (u, v, P, c) => { const e = sstep(c.len * 0.05, c.len * 0.3, u) * sstep(c.len * 0.95, c.len * 0.7, u); return -P.depth * e * smooth(P.width / 2 + 2.5, P.width / 2 - 0.5, Math.abs(v - (P.lat ?? 0))); },
    rock: true,
    rocks: (X, c, P) => X.tube(c, P),
  },
  // Sandstone fins slanting across the corridor: each tapers to a low, rounded end on alternate
  // sides, with a saddle part way along; climb over one of those or not at all.
  fins: {
    hf: (u, v, P) => 0.2 * fbm(u * 0.25 + P.seed, v * 0.25, 2),
    rock: true,
    rocks: (X, c, P) => X.fins(c, P),
  },
  // A broken staircase: a few treads, each a set of plates with its own lip and its own tilt, the
  // faces skewed, a seam running up through them (the one step feature a trail may have).
  stairs: {
    prof: (P, L) => [[0, 0], [L * 0.1, 0], [L * 0.9, P.treads * 0.3], [L, P.treads * 0.3]],
    rock: true,
    rocks: (X, c, P) => X.stairs(c, P),
  },
  // A corkscrew climb: up a pitch while the cross-slope turns from one side to the other, kickers
  // on the high side, a boulder where the lean flips.
  twist: {
    prof: (P, L) => [[0, 0], [L * 0.15, 0], [L * 0.85, P.rise], [L, P.rise]],
    hf: (u, v, P, c) => v * P.tilt * Math.cos((u / c.len) * Math.PI * 1.15 + 0.2) * sstep(-3, 3, u) * sstep(c.len + 3, c.len - 3, u),
    rock: true,
    rocks: (X, c, P) => {
      for (let u = 2; u < c.len - 1.5; u += 1.8 + X.R() * 1.2) {
        const hi = Math.sign(Math.cos((u / c.len) * Math.PI * 1.15 + 0.2)) || 1, w = c.halfSide(u, hi);
        X.block(c, c.s0 + u, hi * lerp(0.3, w - 1, X.R()), 0.7 + X.R() * 0.4, lerp(P.kick[0], P.kick[1], X.R()));
      }
      const uf = c.len * ((Math.PI / 2 - 0.2) / (Math.PI * 1.15));
      X.round(c, c.s0 + uf, (X.R() - 0.5) * 2, 2.2, 1.3);
    },
  },
  // A slickrock bench with deep potholes: bowls a wheel drops into, sand in the bottoms, the rims lipped.
  potholes: {
    hf: (u, v, P, c) => {
      let dh = 0;
      for (const h of c.holes) dh -= h.d * bump(Math.hypot(u - h.u, v - h.v), h.r);
      return dh * sstep(-1, 1, u) * sstep(c.len + 1, c.len - 1, u) + 0.12 * fbm(u * 0.2 + P.seed, v * 0.2, 2);
    },
    rock: true,
    rocks: (X, c, P) => {
      // the bench: slickrock slabs between the holes, their edges the lipped rims
      for (const h of c.holes) for (let k = 0; k < 5; k++) {
        const a = (k / 5) * 6.28 + X.R() * 0.6, rr = h.r + 0.7 + X.R() * 0.4;
        X.plateAt(c, c.s0 + h.u + Math.cos(a) * rr, h.v + Math.sin(a) * rr, 1.5 + X.R() * 0.8, 1.1 + X.R() * 0.5, a + Math.PI / 2, [P.lip * 0.5, P.lip], { bev: 0.45 });
      }
      X.field(c, c.s0 + 1, c.s1 - 1, { ...P, density: 0.08, style: 'round', big: 0.05, slab: 0.1, avoid: (s, lat) => c.holes.some((h) => Math.hypot(s - c.s0 - h.u, lat - h.v) < h.r + 1.6) });
    },
  },
  // Granite tors: giant rounded boulders standing on a granite dome, crawl boulders between them.
  tors: {
    hf: (u, v, P, c) => P.dome * Math.sin(Math.PI * clamp(u / c.len, 0, 1)) * (1 - 0.3 * Math.abs(v) / 6),
    rock: true,
    rocks: (X, c, P) => X.tors(c, P),
  },
  // ---- triple black (2026-12-04) ----
  // A wall: the ground steps up `rise` m in under 2 m across the whole corridor, broken plates
  // overhanging its top edge; no truck drives it. At one end a ramp of jammed rounded boulders, each
  // a near-limit step (a skilled driver may get up there); everywhere else the winch, to the anchor
  // boulder standing on top.
  wall: {
    steep: true,
    prof: (P, L) => { const a = L * P.at - 0.8, b = L * P.at + 0.8; return [[0, 0], [a - 3, 0], [a, 0.02], [b, P.rise - 0.02], [b + 3, P.rise], [L, P.rise]]; },
    hf: (u, v, P, c) => 0.14 * fbm(u * 0.3 + P.seed, v * 0.3, 2) * sstep(c.len * P.at + 2, c.len * P.at + 5, u),
    rock: true,
    rocks: (X, c, P) => X.wall(c, P),
  },
  // A ladder of big ledges: few treads, each a row of broken plates with its own lip near the
  // Cruiser's chamfered limit (0.75 m), the faces skewed, a seam running up through them.
  ledges: {
    prof: (P, L) => [[0, 0], [L * 0.1, 0], [L * 0.9, P.treads * P.stepUp], [L, P.treads * P.stepUp]],
    rock: true,
    rocks: (X, c, P) => X.stairs(c, P),
  },
  // A waterfall climb: a narrow gully climbing in tiers of rounded, water-worn ledges, the stream
  // running down a channel along one wall from tier to tier into a plunge pool at the foot; the top
  // tier is over the Cruiser's limit but at one notch (the winch, to the boulder at the top).
  cascade: {
    prof: (P, L) => { const a = cascadePool(P, L); return [[0, 0], [a - 3, -0.25], [a + 3, -0.25], [L * 0.92, P.rise], [L, P.rise]]; },
    hf: (u, v, P, c) => {
      const L = c.len, e = sstep(-3, 2, u) * sstep(L + 3, L - 2, u), hw = c.halfSide(u, Math.sign(v) || 1), vc = cascadeChan(u, P, c), up = cascadePool(P, L);
      let dh = e * P.wall * sstep(hw - 0.9, hw + 1.6, Math.abs(v)); // the gully's walls
      dh -= P.chan * bump(v - vc, 0.9) * sstep(up, up + 3, u) * sstep(L, L - 1.5, u); // the stream's channel
      dh -= P.pool * bump(Math.hypot(u - up, (v - vc * 0.5) * 0.75), 3.4); // the plunge pool
      return dh + 0.1 * fbm(u * 0.3 + P.seed, v * 0.3, 2);
    },
    wet: (u, v, P, c) => { const up = cascadePool(P, c.len); return (u > up && u < c.len - 1 && Math.abs(v - cascadeChan(u, P, c)) < 0.75) || Math.hypot(u - up, (v - cascadeChan(u, P, c) * 0.5) * 0.75) < 2.6; },
    pool: (u, v, P, c) => (Math.hypot(u - cascadePool(P, c.len), (v - cascadeChan(u, P, c) * 0.5) * 0.75) < 3.0 ? -0.18 : -1e9),
    rock: true,
    rocks: (X, c, P) => X.cascade(c, P),
  },
  // A bog: a hollow of deep mud (src/mud.js reads MAT.MUD cells: the shown surface over a firm floor
  // `depth` m down), rounded boulders standing on the floor, some proud of the mud, some just under
  // it, and sunken slabs to climb out onto.
  bog: {
    prof: (P, L) => [[0, 0], [L * 0.18, -P.dip], [L * 0.82, -P.dip], [L, 0]],
    hf: (u, v, P) => 0.1 * fbm(u * 0.25 + P.seed, v * 0.25, 2),
    mud: (u, v, P, c) => { const e = sstep(0, 3.5, u) * sstep(c.len, c.len - 3.5, u), hw = c.halfSide(u, Math.sign(v) || 1); return e * smooth(hw + 0.6, hw - 0.8, Math.abs(v)) * P.depth * (1 + P.pits * fbm(u * 0.35 + P.seed, v * 0.35 - P.seed, 2)); },
    rocks: (X, c, P) => X.bog(c, P),
  },
};

// ---------------------------------------------------------------- setup (from setupWide)
// Turns def.pieces into crux entries; returns the cruxes. L: trail length, ends: gate bench length.
export function pieceCruxes(t, def) {
  const L = t.length;
  let s = def.start ?? 22;
  const out = def.pieces.map((p, i) => {
    s += i ? (p.gap ?? 10) : 0;
    const P = { ...DEF[p.type], ...p, seed: (p.seed ?? i * 13 + 5) + (t.name.length * 3) };
    const c = { n: i + 1, name: p.name, s0: s, s1: s + p.len, len: p.len, type: p.type, parts: [{ f: p.type }], P, features: [], lanes: [], tilt: 0, hole: [0, 0], w: p.w, narrow: !!p.w };
    s += p.len;
    return c;
  });
  // (a piece that would run into the finish bench is left out, loudly: a map edit to look at)
  while (out.length && out.at(-1).s1 > L - (def.ends ?? 13) - 12) { const c = out.pop(); console.warn(`${t.name}: piece ${c.name} (to ${c.s1.toFixed(0)} m) does not fit in ${L.toFixed(0)} m`); }
  // potholes: the pattern is fixed per piece (the ground and the rims both read it)
  for (const c of out) if (c.type === 'potholes') {
    const P = c.P, hs = [];
    for (let k = 0; k < P.n * 6 && hs.length < P.n; k++) {
      const h = { u: 2.5 + hash(P.seed, k) * (c.len - 5), v: (hash(k, P.seed) - 0.5) * 8, r: lerp(P.radius[0], P.radius[1], hash(P.seed + 1, k)), d: lerp(P.depth[0], P.depth[1], hash(k, P.seed + 2)) };
      if (hs.every((q) => Math.hypot(q.u - h.u, q.v - h.v) > q.r + h.r + 0.9)) hs.push(h);
    }
    c.holes = hs;
  }
  return out;
}
// After the corridor widths are known: half-width helpers on each crux and the profile on t.pts[].h.
export function setupPieces(t) {
  for (const c of t.cruxes) {
    c.half = (u) => { const w = t.halfWidthAt(c.s0 + u); return { l: w.left, r: w.right }; };
    c.halfSide = (u, sd) => { const w = t.halfWidthAt(c.s0 + u); return sd > 0 ? w.left : w.right; };
    const T = TYPES[c.type];
    if (!T) throw new Error(`${t.name}: unknown piece type ${c.type}`);
    // an off-camber shelf leans the way the hillside falls (its open side over the natural drop)
    const g = t.crawl?.groundAt;
    if (c.type === 'shelf' && g && !c.P.fixedSide) {
      const p = pathAt(t, c.s0 + c.len * 0.4), up = Math.sign(g(p.x - p.tz * 8, p.z + p.tx * 8) - g(p.x + p.tz * 8, p.z - p.tx * 8)) || 1;
      c.P.tilt = [up * Math.abs(c.P.tilt[0]), -up * Math.abs(c.P.tilt[1])];
    }
    c.prof = c.P.prof ?? (T.prof ? T.prof(c.P, c.len) : null);
  }
  for (const p of t.pts) p.h0 ??= p.h;
  // a profile on a hillside that already climbs (or falls) steeply is scaled down, so the two together
  // stay under GMAX over any 2 m: a slab climb on top of a 30% approach would be a wall
  const GMAX = 0.52;
  for (const c of t.cruxes) {
    if (!c.prof || TYPES[c.type].steep) continue; // (a winch wall is meant to be a wall)
    let gNat = 0, gProf = 0;
    for (let u = 0; u < c.len - 2; u += 1) {
      const a = pathAt(t, c.s0 + u), b = pathAt(t, c.s0 + u + 2), pa = knotsAt(c.prof, u), pb = knotsAt(c.prof, u + 2);
      gNat = Math.max(gNat, Math.abs(b.h - a.h) / 2); gProf = Math.max(gProf, Math.abs(pb - pa) / 2);
    }
    const k = gProf > 1e-3 ? clamp((GMAX - gNat) / gProf, 0.25, 1) : 1;
    if (k < 1) c.prof = c.prof.map(([u, y]) => [u, y * k]);
  }
  for (const p of t.pts) {
    let dh = 0;
    for (const c of t.cruxes) {
      if (!c.prof) continue;
      const u = p.s - c.s0, end = c.prof.at(-1)[1], relax = Math.min(c.P.relax ?? 26, Math.max(6, t.length - 18 - c.s1)); // (eased out before the finish bench)
      if (u <= 0) continue;
      dh += u < c.len ? knotsAt(c.prof, u) : end * (1 - smooth(c.len, c.len + relax, u));
    }
    p.h = p.h0 + dh;
  }
  t.pieces = t.cruxes;
}

// The ground the pieces shape at (s, lat): added to SH (src/maps/widecrawl.js shapeAt).
export function pieceShape(c, s, lat, SH) {
  const T = TYPES[c.type], u = s - c.s0;
  if (u < -6 || u > c.len + 6) return;
  if (u >= -1 && u <= c.len + 1) { SH.zone = c.type === 'field' || c.type === 'holes' || c.type === 'bowl' ? 'garden' : c.type; if (T.rock) SH.rock = true; }
  if (T.hf) SH.dh += T.hf(u, lat, c.P, c);
  // (triple black only: mud over a firm floor, running water, a pool's water level from the trail's height)
  if (T.mud && u >= 0 && u <= c.len) SH.mud = Math.max(SH.mud, T.mud(u, lat, c.P, c));
  if (T.wet && u >= 0 && u <= c.len && T.wet(u, lat, c.P, c)) SH.wet = true;
  if (T.pool && u >= 0 && u <= c.len) SH.pool = Math.max(SH.pool, T.pool(u, lat, c.P, c));
}
// The water a trail's pieces hold, for the view: { ribbons: [[{ x, y, z }, ...] with half widths], pools }
// (ground: the baked heightAt; drawn a little over the channel floor)
export function pieceWater(t, heightAt) {
  const out = { ribbons: [], pools: [] };
  for (const c of t.pieces ?? []) {
    if (c.type !== 'cascade') continue;
    const P = c.P, up = cascadePool(P, c.len), pts = [];
    for (let u = up + 2; u <= c.len - 1; u += 1) {
      const p = pathAt(t, c.s0 + u), v = cascadeChan(u, P, c), x = p.x - p.tz * v, z = p.z + p.tx * v;
      pts.push({ x, z, y: heightAt(x, z) + 0.12 });
    }
    out.ribbons.push({ pts, half: 0.7 });
    const p = pathAt(t, c.s0 + up), v = cascadeChan(up, P, c) * 0.5;
    out.pools.push({ x: p.x - p.tz * v, z: p.z + p.tx * v, y: p.h - 0.18, r: 3.0 });
  }
  return out;
}

// ---------------------------------------------------------------- rock forms
// X: the builder for one trail: path frame, ground, and the rock forms. Every form is a convex hull
// in world coordinates (rotY 0), draped on the baked ground; kit.rocks receives { x, y, z, rotY, pts }.
function builder(t, kit, R, env) {
  const H = env.heightAt;
  const at = (s, lat) => { const p = pathAt(t, s); return { x: p.x - p.tz * lat, z: p.z + p.tx * lat, tx: p.tx, tz: p.tz }; };
  const W = (s, lat, dy) => { const q = at(s, lat); return [q.x, H(q.x, q.z) + dy, q.z]; };
  const span = (s, m = 0.6) => { const w = t.halfWidthAt(s); return [-w.right + m, w.left - m]; };
  const rocks = kit.rocks;
  let nGates = [];
  const roadClear = (P) => {
    if (!env.nearRoad) return true;
    let cx = 0, cz = 0; for (const q of P) { cx += q[0]; cz += q[2]; } cx /= P.length; cz /= P.length;
    let m = 0; for (const q of P) m = Math.max(m, Math.hypot(q[0] - cx, q[2] - cz));
    return !env.nearRoad(cx, cz, m + 0.4);
  };
  // a hull from world points [x, y, z] (y absolute)
  const hull = (P, flags = {}) => {
    if (P.length < 4) return null;
    if (P.some((q) => !Number.isFinite(q[0] + q[1] + q[2]))) { if (globalThis.process?.env?.SP_DEBUG) console.warn('NaN hull', new Error().stack.split('\n').slice(2, 4).join(' ')); return null; }
    let cx = 0, cz = 0; for (const q of P) { cx += q[0]; cz += q[2]; } cx /= P.length; cz /= P.length;
    if (env.skip(cx, cz) || !roadClear(P)) return null;
    const y0 = H(cx, cz), pts = [];
    for (const q of P) pts.push(q[0] - cx, q[1] - y0, q[2] - cz);
    const r = { x: cx, y: y0, z: cz, rotY: 0, pts, ...flags };
    rocks.push(r);
    return r;
  };
  const feat = (c, type, s, lat, top, o = {}) => { if (c) c.features.push({ type, s: +s.toFixed(2), lat: +lat.toFixed(2), top: +top.toFixed(3), ...o }); };
  const X = {
    R, t, at,
    latIn: (s, f, m = 1.2) => { const [a, b] = span(s, m); return lerp(a, b, f); },
    nearGate: (c, s, d) => nGates.some((g) => g.c === c && Math.abs(g.s - s) < d),
    // An angular block: a chopped box, `size` across, its top `top` above the ground (tilted by
    // opt.tilt across the trail), sunk 0.35 m. opt.round: rounder (more points, softened corners).
    block(c, s, lat, size, top, o = {}) {
      // points near a box's surface in random directions (a superellipsoid, exponent 3-5): few of
      // them, so the hull has big flat facets and hard edges; the crown tilted, the base buried
      const a = o.rot ?? R() * Math.PI, ca = Math.cos(a), sa = Math.sin(a), hx = size * (0.38 + R() * 0.2), hz = size * (0.38 + R() * 0.2), P = [];
      const tilt = o.tilt ?? (R() - 0.5) * 0.24, pitch = (R() - 0.5) * 0.2, g0 = W(s, lat, 0)[1], ex = o.round ? 2.2 : 3.5 + R() * 1.5, sink = 0.4;
      const hy = (top + sink) / 2, yc = g0 + top - hy, n = o.round ? 18 : 10 + Math.floor(R() * 4);
      for (let k = 0; k < n; k++) {
        let dx = R() * 2 - 1, dy = k < 3 ? 0.75 + R() * 0.25 : R() * 2 - 1, dz = R() * 2 - 1;
        const nrm = (Math.abs(dx) ** ex + Math.abs(dy) ** ex + Math.abs(dz) ** ex) ** (1 / ex) || 1;
        dx /= nrm; dy /= nrm; dz /= nrm;
        const ox = dx * hx, oz = dz * hz, ds = ox * ca - oz * sa, dl = ox * sa + oz * ca, q = at(s + ds, lat + dl);
        P.push([q.x, yc + dy * hy + (dy > 0 ? dl * tilt + ds * pitch : 0), q.z]);
      }
      // a flat-ish crown and a buried base so it sits in the ground, not on it
      for (const [ux, uz] of [[-0.5, -0.4], [0.45, -0.5], [0.5, 0.45], [-0.4, 0.5]]) {
        const ox = ux * hx * (0.8 + R() * 0.3), oz = uz * hz * (0.8 + R() * 0.3), ds = ox * ca - oz * sa, dl = ox * sa + oz * ca, q = at(s + ds, lat + dl);
        P.push([q.x, g0 + top - R() * top * 0.12 + dl * tilt + ds * pitch, q.z]);
        const ob = at(s + ds * 1.25, lat + dl * 1.25); P.push([ob.x, Math.min(g0, H(ob.x, ob.z)) - sink, ob.z]);
      }
      const r = hull(P);
      if (r) feat(c, 'block', s, lat, top, { size: +size.toFixed(2) });
      return r;
    },
    // A rounded boulder (an ellipsoid's upper part), `size` across, `top` above the ground.
    round(c, s, lat, size, top, o = {}) {
      const g0 = W(s, lat, 0)[1], P = [], a = R() * 6.28, rx = size * (0.42 + R() * 0.12), rz = size * (0.42 + R() * 0.12), n = size > 1.6 ? 26 : 16;
      const sink = Math.min(top * 0.6, 0.5);
      for (let k = 0; k < n; k++) {
        const uu = k < 4 ? 0.85 + R() * 0.15 : R() * 1.6 - 0.6, th = R() * 6.28, rr = Math.sqrt(Math.max(0, 1 - uu * uu)), j = 0.88 + R() * 0.12;
        const ex = Math.cos(th) * rr * rx * j, ez = Math.sin(th) * rr * rz * j, ds = ex * Math.cos(a) - ez * Math.sin(a), dl = ex * Math.sin(a) + ez * Math.cos(a), q = at(s + ds, lat + dl);
        P.push([q.x, g0 - sink + (uu + 0.6) / 1.6 * (top + sink) * j, q.z]);
      }
      const r = hull(P);
      if (r) feat(c, o.kind ?? 'boulder', s, lat, top, { size: +size.toFixed(2) });
      return r;
    },
    // A bedrock plate over the quad centred at (s, lat), `lenS` along x `lenL` across, turned by
    // `rot`; its top stands lift[0] above the ground at its downhill (start) edge and lift[1] at its
    // far edge (each corner jittered), sides falling `bev` m out per m down.
    plateAt(c, s, lat, lenS, lenL, rot, lift, o = {}) {
      const ca = Math.cos(rot), sa = Math.sin(rot), P = [], bev = o.bev ?? 0.15;
      const pt = (es, el, lf) => { const ds = es * ca - el * sa, dl = es * sa + el * ca, q = W(s + ds, lat + dl, 0); return [q[0], q[1] + lf, q[2]]; };
      // an irregular outline (a rounded rectangle, each vertex pulled in or out), the top following the
      // lift from the start edge to the far edge, a little crowned
      const n = 8 + Math.floor(R() * 3), a0 = R() * 0.6, tops = [];
      for (let k = 0; k < n; k++) {
        const th = a0 + (k / n) * 6.283, cth = Math.cos(th), sth = Math.sin(th), sq = (Math.abs(cth) ** 4 + Math.abs(sth) ** 4) ** -0.25, j = 0.82 + R() * 0.2;
        const es = 0.5 * lenS * cth * sq * j, el = 0.5 * lenL * sth * sq * j, far = clamp(es / lenS + 0.5, 0, 1);
        tops.push([es, el, lerp(lift[0], lift[1], far) + (R() - 0.5) * 0.07]);
      }
      for (const [es, el, lf] of tops) P.push(pt(es, el, lf));
      for (let k = 0; k < 3; k++) { const es = (R() - 0.5) * lenS * 0.5, el = (R() - 0.5) * lenL * 0.5; P.push(pt(es, el, lerp(lift[0], lift[1], es / lenS + 0.5) + 0.03 + R() * 0.05)); }
      // the base: the outline pushed out and down
      for (const [es, el, lf] of tops) {
        const d = lf + 0.45, k = 1 + (bev * d) / (Math.hypot(es, el) || 1);
        const ds = es * k * ca - el * k * sa, dl = es * k * sa + el * k * ca, q = W(s + ds, lat + dl, 0);
        P.push([q[0], q[1] - 0.45, q[2]]);
      }
      const r = hull(P, { slab: true });
      if (r) feat(c, 'plate', s, lat, Math.max(lift[0], lift[1]), { lip: +lift[0].toFixed(2) });
      return r;
    },
    // Plates over the stretch s0..s1 of the corridor: `rows` rows along, cols[0..1] across (random
    // per row), separated by cracks crack[0..1] wide, every plate's lip in lip[0..1], the joints
    // skewed up to `skew` rad. The plates reach just past the corridor edges.
    plateRow(c, s0, s1, lip, o = {}) {
      const rows = o.rows ?? Math.max(1, Math.round((s1 - s0) / 4.5)), crack = o.crack ?? [0.25, 0.4];
      let sa = s0;
      for (let k = 0; k < rows; k++) {
        const sb = k === rows - 1 ? s1 : lerp(s0, s1, (k + 1) / rows) + (R() - 0.5) * 0.8, len = sb - sa - lerp(crack[0], crack[1], R());
        const sm = sa + len / 2, [a, b] = span(sm, -0.6), nc = (o.cols ?? [2, 3])[0] + Math.floor(R() * (((o.cols ?? [2, 3])[1] - (o.cols ?? [2, 3])[0]) + 1));
        let la = a;
        for (let j = 0; j < nc; j++) {
          const lb = j === nc - 1 ? b : lerp(a, b, (j + 1) / nc) + (R() - 0.5) * 1.0, wl = lb - la - lerp(crack[0], crack[1], R());
          const rot = (R() - 0.5) * 2 * (o.skew ?? 0.2), lo = lerp(lip[0], lip[1], R()), hi = Math.max(0.03, lo * (0.15 + R() * 0.4));
          // (now and then a plate is missing: a hole of bare ground in the bedrock)
          if (R() > (o.missing ?? 0.1)) X.plateAt(c, sm + (R() - 0.5) * 0.9, la + wl / 2 + (R() - 0.5) * 0.4, len * (0.88 + R() * 0.2), wl * (0.85 + R() * 0.2), rot, [lo, hi], o);
          la = lb;
        }
        sa = sb;
      }
    },
    // A dome skin: a paraboloid cap `ra` along x `rb` across, `h` above the ground (which the piece's
    // heightfield already raised), cut flat on one side (`cut`: back / front) for the crack.
    dome(c, s, lat, ra, rb, h, o = {}) {
      const P = [];
      for (const q of [1, 0.86, 0.66, 0.42, 0.18]) {
        const n = q > 0.5 ? 14 : 8;
        for (let k = 0; k < n; k++) {
          const th = (k / n) * 6.28 + R() * 0.2;
          let es = Math.cos(th) * q * ra, el = Math.sin(th) * q * rb;
          if (o.cut === 'back' && es > ra * 0.55) es = ra * 0.55;
          if (o.cut === 'front' && es < -ra * 0.55) es = -ra * 0.55;
          P.push(W(s + es, lat + el, q === 1 ? -0.3 : h * (1 - q * q) + (R() - 0.5) * 0.04));
        }
      }
      P.push(W(s, lat, h));
      const r = hull(P, { slab: true });
      if (r) feat(c, 'dome', s, lat, h, { ra, rb });
      return r;
    },
    // A fin / spine segment from (sa, la) to (sb, lb): ha..hb tall, `wb` wide at the base, wb * topF at the top.
    fin(c, sa, la, sb, lb, ha, hb, wb, topF = 0.4) {
      const P = [], ds = sb - sa, dl = lb - la, L = Math.hypot(ds, dl) || 1, ns = -dl / L, nl = ds / L;
      for (const [s, l, h] of [[sa, la, ha], [sb, lb, hb], [(sa + sb) / 2, (la + lb) / 2, (ha + hb) / 2 * (1 + R() * 0.1)]]) {
        const g = W(s, l, 0)[1];
        for (const sd of [-1, 1]) {
          const b = at(s + ns * sd * wb / 2, l + nl * sd * wb / 2), tq = at(s + ns * sd * wb * topF / 2, l + nl * sd * wb * topF / 2);
          P.push([b.x, Math.min(g, H(b.x, b.z)) - 0.4, b.z], [tq.x, g + h * (0.9 + R() * 0.1), tq.z]);
        }
        const cq = at(s, l); P.push([cq.x, g + h, cq.z]);
      }
      const r = hull(P);
      if (r) feat(c, 'fin', (sa + sb) / 2, (la + lb) / 2, Math.max(ha, hb));
      return r;
    },
    // A wall of big blocks across the corridor at s, leaving one gap `gap` wide centred at `mid`, the
    // gap's line skewed by `skew` rad; blocks `wall` m tall.
    gate(c, s, mid, gap, skew, wall) {
      nGates.push({ c, s });
      const [a, b] = span(s, -3.2);
      for (const sd of [-1, 1]) {
        let e = mid + sd * gap / 2, first = true;
        const end = sd > 0 ? b : a;
        while (sd > 0 ? e < end : e > end) {
          const size = 1.5 + R() * 1.8, hw = size / 2, lat = e + sd * hw, ds = (lat - mid) * Math.tan(skew) + (first ? 0 : (R() - 0.5) * 1.2);
          // the inner face of the first block is plumb and flush with the gap's edge; the rest of the wall
          // is a run of boulders of different heights and bulk, jostled along the trail
          const P = [], g = W(s + ds, lat, 0)[1], top = first ? lerp(wall[0] + 0.3, wall[1], R()) : R() < 0.3 ? lerp(1.05, 1.5, R()) : lerp(wall[0], wall[1], R());
          for (const es of [-1, 1]) for (const el of [-1, 1]) {
            const inner = first && el === -sd, ll = inner ? e : lat + el * hw * (0.8 + R() * 0.3), ss = s + ds + es * (size * (0.4 + R() * 0.2)) + (inner ? (e - mid) * Math.tan(skew) - ds : 0);
            const q = at(ss, ll), gq = H(q.x, q.z);
            P.push([q.x, Math.min(g, gq) - 0.5, q.z]);
            const qt = at(ss - es * (0.2 + R() * 0.3), ll - (inner ? -sd * 0.08 : el * (0.25 + R() * 0.3)));
            P.push([qt.x, g + top * (0.8 + R() * 0.2), qt.z]);
          }
          // shoulders bulging out half way up, a crown
          for (let k = 0; k < 4; k++) { const th = R() * 6.28, q = at(s + ds + Math.cos(th) * size * 0.5, lat + Math.sin(th) * hw * (first && Math.sign(Math.sin(th)) === -sd ? 0.9 : 1.08)); P.push([q.x, g + top * (0.35 + R() * 0.3), q.z]); }
          const qc = at(s + ds + (R() - 0.5) * 0.4, lat + (R() - 0.5) * 0.4); P.push([qc.x, g + top * 1.04, qc.z]);
          if (hull(P)) feat(c, 'wall', s + ds, lat, top);
          e += sd * (size * (0.8 + R() * 0.12));
          first = false;
        }
      }
      feat(c, 'gap', s, mid, 0, { gap: +gap.toFixed(2) });
    },
    // basalt columns over s0..s1 across the corridor (hex packed)
    columns(c, s0, s1, P) {
      const r0 = (P.r[0] + P.r[1]) / 2, dx = r0 * 1.73, dz = r0 * 1.5;
      let row = 0;
      for (let s = s0; s < s1; s += dz, row++) {
        const [a, b] = span(s, -0.3), base = P.rise * ((s - s0) / (s1 - s0)) * 0.6;
        for (let lat = a + (row % 2 ? dx / 2 : 0); lat < b; lat += dx) {
          if (R() < P.gapP) continue;
          const rr = lerp(P.r[0], P.r[1], R()) * 0.98, tall = R() < P.tall, top = Math.max(0.08, 0.2 + base * 0.25 + (R() - 0.5) * 2 * P.jitter + (tall ? 0.55 + R() * 0.4 : 0) + 0.12 * Math.sin(lat * 0.9 + row * 0.7));
          const tiltA = (R() - 0.5) * 0.36, tiltB = (R() - 0.5) * 0.36, g = W(s, lat, 0)[1], Pp = [], a0 = R() * 0.5;
          for (let k = 0; k < 6; k++) {
            const th = a0 + (k / 6) * 6.283, es = Math.cos(th) * rr, el = Math.sin(th) * rr, q = at(s + es, lat + el);
            Pp.push([q.x, g + top + es * tiltA + el * tiltB, q.z], [q.x, Math.min(g, H(q.x, q.z)) - 0.6, q.z]);
          }
          if (hull(Pp, { column: true })) feat(c, 'column', s, lat, top);
        }
      }
    },
    // a boulder choke (see TYPES.choke)
    choke(c, P) {
      const L = c.len, sm = c.s0 + L * 0.55, mid = (R() - 0.5) * 2;
      // the giants: two either side of the pinch, more lining the walls before and after it
      for (let k = 0; k < P.giants; k++) {
        const sd = k % 2 ? 1 : -1, s = sm + (k < 2 ? (R() - 0.5) * 1.2 : (k < 4 ? -1 : 1) * (3.5 + R() * 2.5)), size = 3.0 + R() * 1.6;
        X.round(c, s, mid + sd * (P.pinch / 2 + (k < 2 ? 0 : 1.2) + size * 0.56), size, k < 2 ? 3.7 + R() * 0.5 : 1.9 + R() * 1.2, { kind: 'giant' }); // (the two at the pinch carry the chockstone)
      }
      // the ramp of jammed boulders up through the pinch, each top higher, a little off the line
      // (one under each wheel track in turn, each a little higher: a cross-axle climb; the diffs pass between)
      P.ramp.forEach((top, k) => { const sd = k % 2 ? 1 : -1; X.round(c, sm - 2.6 + k * 1.9, mid + sd * (0.8 + (R() - 0.5) * 0.1), 1.0 + R() * 0.15, top); });
      // a chockstone across the pinch overhead, resting on the giants' shoulders (3 m clear)
      { const g = W(sm, mid, 0)[1], Pp = []; for (let k = 0; k < 14; k++) { const th = R() * 6.28, u = R() * 2 - 1, rr = Math.sqrt(1 - u * u); const q = at(sm + Math.cos(th) * rr * 0.8, mid + Math.sin(th) * rr * (P.pinch / 2 + 1.0)); Pp.push([q.x, g + 4.3 + u * 0.6, q.z]); } if (hull(Pp, { overhead: true })) feat(c, 'chockstone', sm, mid, 4.3); }
      X.field(c, c.s0 + 0.5, c.s1 - 0.5, { density: 0.3, style: 'round', big: 0.08, slab: 0.05, avoid: (s, lat) => Math.abs(s - sm) < 4 && Math.abs(lat - mid) < 1.8 });
    },
    // a drop-off (see TYPES.drop)
    dropoff(c, P) {
      const L = c.len, sl = c.s0 + L * 0.3;
      // the lip: plates across the corridor overhanging the run down, each standing a little different
      X.plateRow(c, sl - 2.4, sl + 0.2, [0.06, 0.16], { rows: 1, cols: [3, 4], skew: 0.3, crack: [0.25, 0.35] });
      for (let k = 0; k < 3; k++) { const s = sl + 0.4 + R() * 0.6; X.block(c, s, X.latIn(s, (k + R()) / 3), 1.0 + R() * 0.5, P.lip * (0.7 + R() * 0.4), { tilt: 0.3 }); }
      // the landing: a big boulder to turn round, rubble
      const g = P.grade ?? 0.48, sb = sl + Math.min(P.height, L * 0.55 * g) / g + 2.5;
      X.round(c, sb, (R() < 0.5 ? -1 : 1) * (0.6 + R()), 2.3, 1.2, { kind: 'turn' });
      X.field(c, sb - 1.5, c.s1 - 0.5, { density: 0.5, style: 'mixed', big: 0.06, slab: 0.25 });
    },
    // a fissure (see TYPES.crack)
    fissure(c, P) {
      const L = c.len, uc = L * 0.45, ang = P.angle, ca = Math.cos(ang), sa = Math.sin(ang);
      // plates either side of the line u = uc + v tan(ang), lips small, one raised edge beyond it
      const gap = lerp(P.opening[0], P.opening[1], R());
      for (const side of [-1, 1]) {
        const [a, b] = span(c.s0 + uc, -0.6);
        for (let lat = a; lat < b - 0.5;) {
          const w = Math.min(lerp(2.6, 3.6, R()), b - lat), lm = lat + w / 2, ucl = uc + lm * Math.tan(ang), lenS = lerp(3.4, 5.0, R());
          const s = c.s0 + ucl + side * (gap / 2 + (lenS / 2) / ca);
          X.plateAt(c, s, lm, lenS, w - 0.3, ang * 0.9, side < 0 ? [0.08, 0.18] : [0.22 + R() * 0.08, 0.1], { bev: 0.25 });
          lat += w;
        }
      }
      feat(c, 'fissure', c.s0 + uc, 0, -P.deep, { gap: +gap.toFixed(2), angle: ang });
      X.field(c, c.s0 + 0.5, c.s0 + L * 0.12, { density: 0.35, style: 'angular', big: 0.05, slab: 0.2 });
      X.field(c, c.s0 + L * 0.86, c.s1 - 0.5, { density: 0.35, style: 'angular', big: 0.08, slab: 0.2 });
    },
    // a fallen-in lava tube (see TYPES.tube)
    tube(c, P) {
      const L = c.len, vt = P.lat ?? 0, ua = L * 0.38, ub = ua + P.arch, half = P.width / 2;
      // the roof still standing: an arch of wedges over the trench from ua to ub
      const N = 7;
      for (const [u0, u1] of [[ua, ua + P.arch * 0.48], [ua + P.arch * 0.52, ub]]) for (let k = 0; k < N; k++) {
        const a0 = Math.PI * (k / N), a1 = Math.PI * ((k + 1) / N), Pp = [];
        for (const a of [a0, a1]) for (const th of [0, 1.1]) for (const u of [u0, u1]) {
          const lat = vt - Math.cos(a) * (half + 0.6 + th), q = at(c.s0 + u, lat), g = H(q.x, q.z), floor = W(c.s0 + u, vt, 0)[1];
          Pp.push([q.x, Math.max(floor + P.clear + Math.sin(a) * 1.2 + th * 0.8, k === 0 || k === N - 1 ? g - 0.5 : -1e9), q.z]);
        }
        // (the legs reach down to the trench sides)
        if (k === 0 || k === N - 1) for (const u of [u0, u1]) { const lat = vt + (k === 0 ? -1 : 1) * (half + 1.2), q = at(c.s0 + u, lat); Pp.push([q.x, H(q.x, q.z) - 0.6, q.z]); }
        if (hull(Pp, { arch: true, overhead: k > 0 && k < N - 1 })) feat(c, 'roof', c.s0 + (u0 + u1) / 2, vt, P.clear + 1.2);
      }
      // the trench floor: rubble; the roof fallen in after the arch: tilted slabs to climb out over
      X.field(c, c.s0 + L * 0.22, c.s0 + ua - 0.5, { density: 0.7, style: 'angular', big: 0.03, slab: 0.3, within: (lat) => Math.abs(lat - vt) < half - 0.4 });
      X.field(c, c.s0 + ua + 0.5, c.s0 + ub - 0.5, { density: 0.5, style: 'round', big: 0, slab: 0.1, within: (lat) => Math.abs(lat - vt) < half - 0.6 });
      for (let u = ub + 0.8, k = 0; u < L - 2; u += 2.6 + R() * 0.8, k++) {
        const w = Math.min(P.width + 2, 2.4 + R() * 1.6);
        X.plateAt(c, c.s0 + u, vt + (R() - 0.5) * 2.4, 2.4 + R() * 0.8, w, (R() - 0.5) * 0.7, [0.3 + R() * 0.12, 0.05 + R() * 0.2], { bev: 0.1 });
      }
      // the roof's solid shoulders either side of the trench up to the end of the standing roof: no way round
      for (const sd of [-1, 1]) for (let u = L * 0.2; u < ub + 1.5; u += 2.2 + R() * 0.8) {
        const w = c.halfSide(u, sd), lat = vt + sd * (half + 0.7 + R() * 0.5);
        if (sd * lat > w + 1) continue;
        const sz = Math.max(1.4, Math.min(2.8, (w - sd * lat) + 2.2));
        X.block(c, c.s0 + u, lat + sd * sz * 0.4, sz, 1.4 + R() * 0.8, { tilt: 0 });
      }
    },
    // sandstone fins (see TYPES.fins)
    fins(c, P) {
      const L = c.len, ang = P.angle;
      for (let k = 0; k < P.n; k++) {
        const u = L * ((k + 0.5) / P.n), [a, b] = span(c.s0 + u, -0.8), lowSide = k % 2 ? 1 : -1, tn = Math.tan(ang); // (all slanting the same way: the channels between them run parallel, no closed pockets)
        // the fin as segments from one corridor edge to the other: tall, then tapering to its low end
        const nSeg = 4, hTall = lerp(P.h[0], P.h[1], R()), hLow = lerp(P.low[0], P.low[1], R()), sadK = 1 + Math.floor(R() * 2);
        for (let j = 0; j < nSeg; j++) {
          const f0 = j / nSeg, f1 = (j + 1) / nSeg, l0 = lowSide > 0 ? lerp(a, b, f0) : lerp(b, a, f0), l1 = lowSide > 0 ? lerp(a, b, f1) : lerp(b, a, f1);
          // height along the fin: tall at the far end falling to hLow at the low end; a saddle at segment sadK
          const hAt = (f) => lerp(hTall, hLow, sstep(0.35, 1, f));
          let h0 = hAt(f0), h1 = hAt(f1);
          if (j === sadK) { h0 = Math.min(h0, P.saddle); h1 = Math.min(h1, P.saddle); }
          if (j === sadK - 1) h1 = Math.min(h1, P.saddle + 0.15); // (the neighbours ramp down into the saddle: no tall end standing over it)
          if (j === sadK + 1) h0 = Math.min(h0, P.saddle + 0.15);
          X.fin(c, c.s0 + u + l0 * tn, l0, c.s0 + u + l1 * tn, l1, Math.max(hLow, h0), Math.max(hLow, h1), j === nSeg - 1 || j === sadK ? 3.2 : 1.5, j === nSeg - 1 || j === sadK ? 0.75 : 0.35);
        }
      }
      X.field(c, c.s0 + 0.5, c.s1 - 0.5, { density: 0.18, style: 'round', big: 0, slab: 0.2 });
    },
    // a broken staircase (see TYPES.stairs)
    stairs(c, P) {
      const L = c.len, n = P.treads, seam = (R() - 0.5) * 2;
      for (let k = 0; k < n; k++) {
        const u0 = L * (0.12 + (0.76 * k) / n), u1 = L * (0.12 + (0.76 * (k + 1)) / n), [a, b] = span(c.s0 + (u0 + u1) / 2, -0.6);
        // the tread: plates left and right of the seam, each its own lip, skew and tilt
        for (const [la, lb] of [[a, seam - P.seam / 2], [seam + P.seam / 2, b]]) {
          if (lb - la < 1) continue;
          const np = lb - la > 5 ? 2 : 1;
          for (let j = 0; j < np; j++) {
            const l0 = lerp(la, lb, j / np), l1 = lerp(la, lb, (j + 1) / np) - (j < np - 1 ? 0.3 : 0);
            X.plateAt(c, c.s0 + (u0 + u1) / 2 + (R() - 0.5) * 0.8, (l0 + l1) / 2, u1 - u0 - 0.2, l1 - l0, (R() - 0.5) * 0.6, [lerp(P.lip[0], P.lip[1], R()), 0.1 + R() * 0.14], { bev: 0.12 });
          }
        }
      }
      feat(c, 'seam', c.s0 + L / 2, seam, 0);
    },
    // granite tors (see TYPES.tors)
    tors(c, P) {
      const L = c.len, placed = [];
      for (let k = 0, tries = 0; k < P.giants && tries < 60; tries++) {
        const u = L * (0.12 + 0.76 * R()), s = c.s0 + u, [a, b] = span(s, 0.2), lat = lerp(a, b, R()), size = lerp(P.size[0], P.size[1], R());
        if (placed.some((q) => Math.hypot(q.s - s, q.lat - lat) < (q.size + size) / 2 + 3.0)) continue;
        placed.push({ s, lat, size });
        X.round(c, s, lat, size, size * (0.55 + R() * 0.2), { kind: 'tor' });
        // a smaller boulder perched beside it (a stacked look; its top climbable from the ground)
        const a2 = R() * 6.28; X.round(c, s + Math.cos(a2) * size * 0.55, lat + Math.sin(a2) * size * 0.55, 1.2 + R() * 0.5, 0.36 + R() * 0.18);
        k++;
      }
      X.plateRow(c, c.s0 + L * 0.35, c.s0 + L * 0.65, [0.1, 0.3], { rows: 2, cols: [2, 3], skew: 0.4, crack: [0.3, 0.5] });
      X.field(c, c.s0 + 0.5, c.s1 - 0.5, { density: 0.25, style: 'round', big: 0.02, slab: 0.05, avoid: (s, lat) => placed.some((q) => Math.hypot(q.s - s, q.lat - lat) < q.size / 2 + 0.8) });
    },
    // a winch wall (see TYPES.wall)
    wall(c, P) {
      const L = c.len, sw = c.s0 + L * P.at, side = P.side, hw = c.halfSide(L * P.at, side);
      const lr = side * Math.max(1.2, hw - 2.2); // (where the ramp is)
      // the face: blocks of bedrock standing across the whole corridor, their fronts near plumb at the
      // foot of the rise and their tops level with the ground above it
      const [a, b] = span(sw, -0.4), nb = 4;
      for (let k = 0; k < nb; k++) {
        const l0 = lerp(a, b, k / nb), l1 = lerp(a, b, (k + 1) / nb) - 0.12, lm = (l0 + l1) / 2;
        X.plateAt(c, sw - 0.15 + (R() - 0.5) * 0.4, lm, 2.6, l1 - l0, (R() - 0.5) * 0.12, [P.rise * (0.9 + R() * 0.08), 0.04 + R() * 0.08], { bev: 0.05 });
      }
      // broken plates along the top edge
      X.plateRow(c, sw + 1.6, sw + 4.2, P.lip, { rows: 1, cols: [3, 4], skew: 0.3, crack: [0.25, 0.4], missing: 0.2 });
      // the ramp at one end: rounded boulders jammed against the face, each a step up from the last
      P.ramp.forEach((top, k) => X.round(c, sw - 2.3 + k * 1.25, lr + (R() - 0.5) * 0.3, 1.25 + R() * 0.15, top, { kind: 'ramp' }));
      // the anchor boulder on top (a winch anchor: src/winch/ takes fixed rock 1 m across and 0.6 m tall)
      X.round(c, sw + 7 + R(), -side * (0.8 + R()), 2.3, 1.3, { kind: 'anchor' });
      X.field(c, c.s0 + 0.5, sw - 3, { density: 0.45, style: 'mixed', big: 0.04, slab: 0.15, avoid: (s, lat) => Math.abs(lat - lr) < 2 && s > sw - 4 });
      X.field(c, sw + 4, c.s1 - 0.5, { density: 0.35, style: 'angular', big: 0.03, slab: 0.25, avoid: (s, lat) => Math.abs(s - sw - 7.5) < 2.5 && Math.abs(lat + side) < 2.5 });
      feat(c, 'wall', sw, 0, P.rise, { rise: P.rise });
    },
    // a waterfall climb (see TYPES.cascade)
    cascade(c, P) {
      const L = c.len, up = cascadePool(P, L), u0 = up + 4, u1 = L * 0.9, n = P.tiers;
      for (let k = 0; k < n; k++) {
        const ua = lerp(u0, u1, k / n), ub = lerp(u0, u1, (k + 1) / n), um = (ua + ub) / 2, top = k === n - 1;
        const vc = cascadeChan(um, P, c), [a, b] = span(c.s0 + um, -0.4);
        // the tier: water-worn plates (bevelled, rounded off) from the dry wall to the channel's edge
        const lo = P.side > 0 ? a : vc + 1.0, hi = P.side > 0 ? vc - 1.0 : b, np = hi - lo > 4.5 ? 2 : 1;
        // the water's own ledge in the channel: lower but for the top tier, which the stream pours over
        X.plateAt(c, c.s0 + um, vc, ub - ua - 0.3, 2.0, (R() - 0.5) * 0.3, [top ? P.top : lerp(P.lip[0], P.lip[1], R()) * 0.75, 0.1], { bev: 0.5 });
        for (let j = 0; j < np; j++) {
          const l0 = lerp(lo, hi, j / np), l1 = lerp(lo, hi, (j + 1) / np) - (j < np - 1 ? 0.25 : 0);
          const lip = top ? P.top : lerp(P.lip[0], P.lip[1], R());
          X.plateAt(c, c.s0 + um + (R() - 0.5) * 0.5, (l0 + l1) / 2, ub - ua - 0.2, l1 - l0, (R() - 0.5) * 0.4, [lip, 0.12 + R() * 0.1], { bev: 0.5 });
        }
        // a rounded boulder against the face somewhere: the half-way step a skilled driver finds (on the
        // top tier the notch: still over the limit for most, the winch for the rest)
        const kl = lerp(lo + 1.2, hi - 1.2, R()), kt = top ? P.notch * 0.62 : lerp(P.lip[0], P.lip[1], 0.5) * 0.55;
        X.round(c, c.s0 + ua - 0.4, kl, 1.2 + R() * 0.2, kt, { kind: 'kicker' });
        // water-worn boulders in the channel
        X.round(c, c.s0 + um + (R() - 0.5) * 2, vc + (R() - 0.5) * 0.6, 0.8 + R() * 0.4, 0.3 + R() * 0.2);
      }
      // the plunge pool's rim boulders, and the anchor at the top
      for (let k = 0; k < 4; k++) { const th = (k / 4) * 6.28 + R(); X.round(c, c.s0 + up + Math.cos(th) * 3.6, cascadeChan(up, P, c) * 0.5 + Math.sin(th) * 4.4, 1.0 + R() * 0.6, 0.4 + R() * 0.3); }
      X.round(c, c.s0 + L - 1.2, -P.side * 1.4, 2.3, 1.3, { kind: 'anchor' });
      X.field(c, c.s0 + 0.5, c.s0 + up - 3, { density: 0.4, style: 'round', big: 0.03, slab: 0.1 });
      feat(c, 'cascade', c.s0 + up, 0, P.rise, { tiers: n, top: P.top });
    },
    // a bog (see TYPES.bog): every top is from the firm floor, so a top under P.depth hides under the mud
    bog(c, P) {
      const L = c.len;
      // rounded boulders sunk in it: about half stand out of the mud (stepping stones and blockers), the rest hide just under it
      X.field(c, c.s0 + 2, c.s1 - 2, { density: 0.55 * P.density, style: 'round', big: 0.05, slab: 0, small: 0.3, pile: 0.6, repair: false });
      for (let u = 3; u < L - 3; u += 2.6 + R() * 1.8) { const s = c.s0 + u; X.round(c, s, X.latIn(s, R(), 1.4), 1.3 + R() * 0.6, P.depth + 0.15 + R() * 0.35, { kind: 'stone' }); }
      // drowned logs lying across (low fins), and sunken slabs to climb out onto at the far side
      for (let k = 0; k < 3; k++) { const s = c.s0 + L * (0.25 + 0.22 * k), [a, b] = span(s, 0.8), ang = (R() - 0.5) * 0.8; X.fin(c, s - ang * (b - a) / 2, a, s + ang * (b - a) / 2, lerp(a, b, 0.55 + R() * 0.2), P.depth + 0.2, P.depth + 0.12, 0.6, 0.9); }
      X.plateRow(c, c.s1 - 5, c.s1 - 0.8, [P.depth + 0.1, P.depth + 0.28], { rows: 1, cols: [2, 3], skew: 0.4, crack: [0.3, 0.5], bev: 0.4 });
      feat(c, 'bog', c.s0 + L / 2, 0, -P.depth, { depth: P.depth });
    },
    // A dense, irregular field of rock over s0..s1 (Poisson-disc darts, no channels): small, medium,
    // slab and big rocks by o.big / o.slab / o.small shares, round / angular / mixed. o.avoid(s, lat),
    // o.within(lat): where not to put rock. Most rocks are climbable (0.18-0.5 m); the big ones are not.
    field(c, s0, s1, o = {}) {
      const dens = o.density ?? 1, style = o.style ?? 'mixed', pB = o.big ?? 0.1, pS = o.slab ?? 0.2, pSm = o.small ?? 0.35;
      const placed = [], bigs = [], cell = 1.5, hashG = new Map(), key = (i, j) => i * 7919 + j;
      const area = Math.max(1, (s1 - s0) * (span((s0 + s1) / 2, 0.4)[1] - span((s0 + s1) / 2, 0.4)[0]));
      const tries = Math.round(area * 1.6 * dens);
      for (let n = 0; n < tries; n++) {
        const s = lerp(s0, s1, R()), [a, b] = span(s, 0.4), lat = lerp(a, b, R());
        if (o.avoid && o.avoid(s, lat)) continue;
        if (o.within && !o.within(lat)) continue;
        const kr = R();
        let cls = kr < pB ? 'big' : kr < pB + pS ? 'slab' : R() < pSm ? 'small' : 'medium';
        const size = cls === 'big' ? lerp(2.0, 3.6, R()) : cls === 'slab' ? lerp(1.6, 3.0, R()) : cls === 'small' ? lerp(0.6, 1.0, R()) : lerp(1.1, 1.9, R());
        const rad = size * 0.5, spacing = lerp(1.5, 0.92, clamp(dens, 0, 1.2) / 1.2);
        const gi = Math.floor(s / cell), gj = Math.floor(lat / cell);
        let ok = true;
        for (let i = gi - 3; i <= gi + 3 && ok; i++) for (let j = gj - 3; j <= gj + 3 && ok; j++) for (const q of hashG.get(key(i, j)) ?? []) if (Math.hypot(q.s - s, q.lat - lat) < (q.rad + rad) * spacing) { ok = false; break; }
        if (!ok) continue;
        // (two blockers never closer than a truck's width and a bit: rock you can't climb you go round,
        // and somewhere there is a way round; everything else can be climbed by a tyre somewhere)
        if (cls === 'big' && bigs.some((q) => Math.hypot(q.s - s, q.lat - lat) < q.rad + rad + 2.8)) cls = 'medium';
        const kind = style === 'round' ? 'round' : style === 'angular' ? 'block' : R() < 0.5 ? 'round' : 'block';
        // (a rounded rock is climbable to about 0.6 m, an angular one with a square-ish face to about 0.42)
        let top = cls === 'big' ? lerp(1.0, Math.min(1.9, size * 0.6), R()) : cls === 'slab' ? lerp(0.25, 0.46, R()) : cls === 'small' ? lerp(0.2, 0.36, R()) : lerp(0.34, kind === 'round' ? 0.6 : 0.44, R());
        if (cls === 'big') bigs.push({ s, lat, rad });
        let r;
        if (cls === 'slab') r = X.plateAt(c, s, lat, size, size * (0.55 + R() * 0.3), R() * 3, [top, top * (0.2 + R() * 0.6)], { bev: 0.35 });
        else if (kind === 'round') r = X.round(c, s, lat, size, top);
        else r = X.block(c, s, lat, size, top, { round: R() < 0.3 });
        if (!r) continue;
        const it = { s, lat, rad, top, r, round: kind === 'round' || cls === 'slab' };
        placed.push(it);
        const k = key(gi, gj); if (!hashG.has(k)) hashG.set(k, []); hashG.get(k).push(it);
        // outcrops, not a scatter: smaller rocks jammed against the medium and big ones (round a big
        // one they make a rough step up onto it)
        if ((cls === 'medium' || cls === 'big') && R() < 0.6 * (o.pile ?? 1)) {
          const nSat = 1 + Math.floor(R() * (cls === 'big' ? 3 : 2));
          for (let q = 0; q < nSat; q++) {
            const th = R() * 6.283, ss = lerp(0.55, 1.1, R()), d = rad * 0.8 + ss * 0.35, sS = s + Math.cos(th) * d, sL = lat + Math.sin(th) * d;
            const [a2, b2] = span(sS, 0.3);
            if (sL < a2 || sL > b2 || (o.avoid && o.avoid(sS, sL))) continue;
            const rnd = R() < 0.5, st = cls === 'big' ? lerp(0.28, rnd ? 0.5 : 0.38, R()) : lerp(0.2, 0.36, R());
            const rs = rnd ? X.round(c, sS, sL, ss, st) : X.block(c, sS, sL, ss, st);
            if (rs) { const its = { s: sS, lat: sL, rad: ss * 0.5, top: st, r: rs, round: rnd }, k2 = key(Math.floor(sS / cell), Math.floor(sL / cell)); placed.push(its); if (!hashG.has(k2)) hashG.set(k2, []); hashG.get(k2).push(its); }
          }
        }
      }
      if (o.repair !== false) X.repair(c, s0, s1, placed);
      return placed;
    },
    // Make sure a field can be got through somewhere without laying out a way: over a 0.5 x 0.25 m grid
    // (truck centre, facing along the trail) find the line whose worst moment is least bad (the
    // tallest rock under a tyre track, or under the axles' middle less 0.3 m: minimax, lateral moves
    // up to 27 degrees); while that is more than a skilled driver can climb (a rounded 0.6 m, an
    // angular 0.42 m), the rock to blame is cut down to a climbable height, or taken away if it is a
    // blocker. Only rock on the one easiest line changes; the rest of the field stays as it was.
    repair(c, s0, s1, recs) {
      if (!recs.length) return;
      const ds = 0.5, dl = 0.25, nS = Math.max(2, Math.ceil((s1 - s0) / ds) + 1), wMax = t.maxHalf + 1, nL = Math.ceil((2 * wMax) / dl) + 1;
      const hAt = (q, s, l) => { const d = Math.hypot(s - q.s, l - q.lat), r = q.rad * 1.15; return d >= r ? 0 : q.top * Math.sqrt(1 - (d / r) ** 2); }; // (a little wide: hulls bulge past their nominal size)
      const lim = (q) => (q.round ? 0.52 : 0.38);
      // (the grid is worked out once, then only the rows round the rock that was cut are redone)
      const cost = new Float32Array(nS * nL), who = new Array(nS * nL), midAt = new Uint8Array(nS * nL);
      let dirty = [s0 - 9, s1 + 9];
      for (let pass = 0; pass < 40; pass++) {
        for (let i = 0; i < nS; i++) {
          const s = s0 + i * ds;
          if (s < dirty[0] || s > dirty[1]) continue;
          for (let j = 0; j < nL; j++) { cost[i * nL + j] = 9; who[i * nL + j] = undefined; midAt[i * nL + j] = 0; }
          const [a, b] = span(s, 1.1), near = recs.filter((q) => Math.abs(q.s - s) < q.rad + 0.5);
          for (let j = 0; j < nL; j++) {
            const lat = -wMax + j * dl;
            if (lat < a || lat > b) continue;
            let worst = 0, blame = null;
            for (const q of near) {
              // tyre tracks at +-0.78 m (0.3 m wide), the axles' middle +-0.3 m
              let h = 0, over = 0, mid = false;
              for (const tl of [-1.0, -0.88, -0.78, -0.68, -0.56, 0.56, 0.68, 0.78, 0.88, 1.0]) { const v = hAt(q, s, lat + tl); h = Math.max(h, v); over = Math.max(over, v - lim(q)); }
              for (const ml of [-0.35, -0.15, 0, 0.15, 0.35]) { const v = hAt(q, s, lat + ml); h = Math.max(h, v); if (v - 0.24 > over) { over = v - 0.24; mid = true; } } // (the axle housings clear 0.27 m)
              if (over > worst) { worst = over; blame = q; midAt[i * nL + j] = mid; }
            }
            cost[i * nL + j] = worst; who[i * nL + j] = blame;
          }
        }
        // minimax forward pass
        let row = new Float32Array(nL); const back = new Int8Array(nS * nL);
        for (let j = 0; j < nL; j++) row[j] = cost[j];
        for (let i = 1; i < nS; i++) {
          const nr = new Float32Array(nL).fill(9);
          for (let j = 0; j < nL; j++) { let b = 9, bk = 0; for (let k = -1; k <= 1; k++) { const jj = j + k; if (jj >= 0 && jj < nL && row[jj] < b) { b = row[jj]; bk = k; } } nr[j] = Math.max(b, cost[i * nL + j]); back[i * nL + j] = bk; }
          row = nr;
        }
        let bj = 0; for (let j = 1; j < nL; j++) if (row[j] < row[bj]) bj = j;
        if (row[bj] <= 0.001) return;
        if (pass === 39 && globalThis.process?.env?.SP_DEBUG) console.warn(`field repair gave up on ${t.name} ${c?.name ?? "breather"} at worst ${row[bj].toFixed(2)}`);
        // the worst moment on that line: cut its rock down (or take a blocker away)
        let wi = -1, wv = 0;
        for (let i = nS - 1, j = bj; i >= 0; i--) { if (cost[i * nL + j] > wv) { wv = cost[i * nL + j]; wi = i * nL + j; } j += back[i * nL + j]; }
        const q = who[wi];
        if (!q) return;
        const k = recs.indexOf(q); recs.splice(k, 1);
        dirty = [q.s - q.rad - 0.6, q.s + q.rad + 0.6];
        const want = q.top > 0.9 ? 0 : Math.min(q.top, midAt[wi] ? 0.2 : lim(q) - 0.06);
        const ri = kit.rocks.indexOf(q.r);
        if (want <= 0.12) { if (ri >= 0) kit.rocks.splice(ri, 1); }
        else { const f = want / q.top; for (let m = 1; m < q.r.pts.length; m += 3) if (q.r.pts[m] > 0) q.r.pts[m] *= f; recs.push({ ...q, top: want }); }
      }
    },
  };
  return X;
}

// Every rock of a set-piece trail: the pieces, the breathers between them, the corridor's edges.
export function pieceRocks(t, kit, R0, env) {
  // (every piece draws from its own random stream, seeded by the trail and the piece's name, so editing
  // one piece never reshuffles the rock of the others; breathers and edges from the trail's stream)
  let Rc = R0;
  const R = () => Rc();
  const seedOf = (str) => { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const X = builder(t, kit, R, env);
  for (const c of t.cruxes) { Rc = rng(seedOf(`${t.name}/${c.name}`)); TYPES[c.type].rocks(X, c, c.P); }
  Rc = R0;
  // breathers: patchy bedrock (low plates breaking through the ground) and a few loose-lying rocks,
  // never a clean road but a rest between the pieces
  const ends = 14, marks = [ends, ...t.cruxes.flatMap((c) => [c.s0 - 1, c.s1 + 1]), t.length - ends];
  for (let k = 0; k + 1 < marks.length; k += 2) {
    const a = marks[k], b = marks[k + 1];
    if (b - a < 3) continue;
    for (let s = a + 1 + R() * 2; s < b - 1.5; s += 3.5 + R() * 3) { const [l0, l1] = span(t, s, 1); const sz = 2.2 + R() * 2.4; X.plateAt(null, s, lerp(l0, l1, R()), sz, sz * (0.5 + R() * 0.4), R() * 3, [0.06 + R() * 0.14, 0.02 + R() * 0.08], { bev: 0.6 }); }
    X.field(null, a, b, { density: 0.16, style: 'mixed', big: 0.05, slab: 0.1, small: 0.5, pile: 0.5 });
  }
  // the corridor edges: big rock of every size and shape along both sides through the pieces (no way
  // round on the ground beside them), sparser between them
  const inPiece = (s) => t.cruxes.find((c) => s > c.s0 - 3 && s < c.s1 + 3);
  for (const sd of [-1, 1]) for (let s = 10; s < t.length - 8;) {
    const c = inPiece(s), w = t.halfWidthAt(s), e = sd > 0 ? w.left : w.right;
    const T = c && TYPES[c.type];
    const size = c ? lerp(1.3, 3.2, R() ** 1.4) : lerp(0.9, 2.2, R());
    s += c ? size * (0.75 + R() * 0.35) : 2.4 + R() * 4;
    if (e < t.width / 2 + 1.2) continue; // (the gate mouths stay clear)
    if (c && T.edge && !T.edge(sd, s - c.s0, c.P, c)) continue;
    if (!c && R() < 0.35) continue;
    const lat = sd * (e + size * 0.32), top = c ? lerp(0.9, Math.min(2.4, size * 0.75), R()) : lerp(0.5, 1.2, R());
    if (inside(t, X.at(s, lat), size * 0.5)) continue;
    if (R() < 0.55) X.round(null, s, lat, size, top); else X.block(null, s, lat, size, top, { round: R() < 0.4 });
  }
}
const span = (t, s, m = 0.6) => { const w = t.halfWidthAt(s); return [-w.right + m, w.left - m]; };
// is (x, z) within reach r of the corridor further along (a tight bend folds the edge across it)?
function inside(t, q, r) {
  for (let i = 0; i < t.pts.length; i += 2) {
    const p = t.pts[i], dx = q.x - p.x, dz = q.z - p.z;
    if (Math.abs(dx) > 16 || Math.abs(dz) > 16) continue;
    const n = t.pts[Math.min(t.pts.length - 1, i + 1)], m = t.pts[Math.max(0, i - 1)], L = Math.hypot(n.x - m.x, n.z - m.z) || 1, tx = (n.x - m.x) / L, tz = (n.z - m.z) / L;
    const along = dx * tx + dz * tz, lat = dx * -tz + dz * tx;
    if (Math.abs(along) < 1.2 && lat < p.wl + r - 0.2 && lat > -p.wr - r + 0.2) return true;
  }
  return false;
}
