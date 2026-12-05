// Wide rock crawls (BeamNG-style crawl areas) for the island and the desert: a broad corridor of
// fixed rock between a start gate and a finish gate, where the driver reads the ground and picks
// a way through. Used only by src/maps/jungle.js and src/maps/desert.js (the Trail Park and The
// Gauntlet build their trails their own way).
//
// The model (2026-11 rework: one rating per trail, no bypasses):
// - A trail has ONE rating (t.diff). There are no marked easy / hard / extreme lines any more:
//   every crux fills the whole corridor, edge to edge, with rock at the trail's rating (RATING
//   below), so there is no clean way round it, but the rock is varied across the width, so
//   there are several ways through, each at the rating (a lower ledge piece here, a gap between
//   two boulders with a rock to put a tyre on there).
// - The trail's centreline is the reference path (progress, gates, Y restart, autopilot);
//   `t.width` is the gate mouth: the corridor pinches to it at both ends, so the gates, their
//   spawn points and the junctions with the roads behave as before.
// - Each path point carries the corridor's half-widths: `wl` on the +lat side (the side of
//   (-tz, tx), the side every map offsets with `p.x - p.tz * lat, p.z + p.tx * lat`) and `wr` on the
//   other side; `t.halfWidthAt(s)` reads them. The bake labels every cell inside them as the trail.
// - Cruxes (`t.cruxes`): named stretches, each made of one or more full-width parts (`f`):
//     ledges   rows of natural ledge pieces across the corridor, butted together (no gap), every
//              piece's face in the rating's step range, skewed and staggered
//     garden   a rock garden: staggered rows of big boulders (too tall to climb) with gaps a little
//              wider than a truck, and a climbing rock in the tyre tracks of every gap
//     steps    the step-up bands of a staircase (t.steps), each band split into pieces with
//              different faces, all at the rating
//     holes    cross-axle holes over the whole corridor (heightfield)
//     camber   the whole corridor tilts (heightfield), combined with another part
//     slab     a rock hump across the corridor (heightfield) with ledge pieces on its face
//     notches  rows of V-notches (two sloping rocks either side of a slot) across the corridor
//     fin      a rock wall standing along the corridor, splitting it in two channels
//   Between the cruxes the corridor is a sparser rock garden (`transit`), never a clean road.
//   Every placed piece is listed in `t.cruxes[i].features` (type, s, lat, top), so nothing exists
//   only in the baked grid. `c.lanes` is kept as an empty list (older readers iterate it).
// - Big rocks wall both corridor edges through every crux, so a crux can't be driven round on the
//   natural ground beside the corridor.
// - `t.startPose` / `t.endPose`: where a run starts from each end ({ x, z, yaw, s }), inside the
//   gate, facing into the trail, on the level gate bench.
// - Set-piece trails (the double blacks since the 2026-11-28 rework): `crawl.pieces` instead of
//   `crawl.cruxes`: a run of distinct, named obstacles on sculpted ground, no lanes and no
//   transit garden. Built by src/maps/wide_setpieces.js; each piece is a crux entry here (`c.type`).
import { clamp, smooth, lerp, pathPoint } from './common.js';
import { pieceCruxes, setupPieces, pieceShape, pieceRocks, pieceWater } from './wide_setpieces.js';
export { pieceWater };

// Heights by rating (m above the ground). The new scale is one step up from the old one: green is
// the old blue, blue the old black, black the old double black, double black harder than anything
// before. Measured square-ledge limits at crawl pace: Cruiser 0.40 m, Pickup 0.35, Rally Sedan
// 0.20; the ledge pieces here are chamfered (faces about 55 degrees) and the Cruiser climbs a
// chamfered 0.75 m, so the double black's 0.44-0.54 m faces are for the Cruiser on lockers and
// aired down.
//   step   ledge / step faces: every piece in [lo, hi]; `over` pieces up to hi + over
//   crawl  climbing rocks in the gaps of a garden (a tyre goes over one)
//   block  boulders a truck threads between (taller than any rig climbs), size across
//   gap    clear width between two blockers (the Cruiser is 1.86 m over its tyres)
//   pitch  row spacing in a garden / ledge field
//   hole   cross-axle hole depth; tilt: off-camber rise per m across the corridor
export const RATING = {
  green:  { step: [0.24, 0.32], over: 0.04, crawl: [0.22, 0.32], block: [0.75, 1.05], size: [1.0, 1.5], gap: 3.4, pitch: 3.8, hole: [0.18, 0.26], tilt: 0.12, transit: 0.5 },
  blue:   { step: [0.3, 0.38], over: 0.06, crawl: [0.26, 0.36], block: [0.85, 1.25], size: [1.1, 1.7], gap: 3.2, pitch: 3.5, hole: [0.28, 0.38], tilt: 0.17, transit: 0.65 },
  black:  { step: [0.36, 0.44], over: 0.06, crawl: [0.32, 0.42], block: [0.95, 1.4], size: [1.2, 1.8], gap: 3.0, pitch: 3.2, hole: [0.36, 0.46], tilt: 0.21, transit: 0.8 },
  dblack: { step: [0.44, 0.54], over: 0.06, crawl: [0.38, 0.48], block: [1.05, 1.6], size: [1.3, 1.9], gap: 2.85, pitch: 3.0, hole: [0.44, 0.54], tilt: 0.25, transit: 0.9 },
  // triple black (2026-12-04): set-piece trails only (src/maps/wide_setpieces.js); faces at the Cruiser's
  // chamfered limit and over it where the winch is expected, squeezes a hand's width either side of the truck
  tblack: { step: [0.56, 0.74], over: 0.08, crawl: [0.46, 0.58], block: [1.2, 1.8], size: [1.4, 2.0], gap: 2.35, pitch: 2.8, hole: [0.6, 0.8], tilt: 0.3, transit: 1 },
};

const bump = (d, r) => (d >= r ? 0 : (1 - (d / r) ** 2) ** 2);
const hash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

// Index of the path point at or before arc length s (binary search).
function idxAt(pts, s) {
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].s <= s) lo = m; else hi = m; }
  return lo;
}
const partsOf = (c) => (Array.isArray(c.f) ? c.f : String(c.f).split('+')).map((f) => ({ f, ...(c[f] || {}) }));

// Resolve a trail's wide-crawl definition onto the built path `t` (pts with s and h).
// def: { base: [left, right], ends, cruxes: [{ name, at (0..1) | s, len, f: 'ledges' | 'garden+camber' ..., per-part options }],
//        widen: [[at, left, right]], open: [s0, s1], pinch: [[s0, s1]] }
export function setupWide(t, def) {
  const L = t.length, ends = def.ends ?? 13;
  const R = RATING[t.diff];
  // (a crux with neither `s` nor `at` is spread evenly with the others between the gate mouths)
  const nC = def.pieces ? 0 : def.cruxes.length, sLo = ends + 16, sHi = L - ends - 16;
  const cruxes = def.pieces ? pieceCruxes(t, def) : def.cruxes.map((c, i) => {
    const sc = c.s ?? (c.at !== undefined ? c.at * L : sLo + ((sHi - sLo) * (i + 0.5)) / nC), len = Math.min(c.len ?? 16, L - 2 * ends - 4);
    const s0 = clamp(sc - len / 2, ends + 4, L - ends - 4 - len), s1 = s0 + len;
    const parts = partsOf(c);
    // (the side a camber rises to, and the seeds of its hole pattern, fixed per crux)
    for (const p of parts) { p.side ??= c.side ?? (i % 2 ? 1 : -1); p.seed = i * 7 + 3; }
    return { n: i + 1, name: c.name, s0, s1, parts, features: [], lanes: [], tilt: c.tilt ?? R.tilt, hole: c.hole ?? R.hole, w: c.w };
  });
  // corridor half-widths at every path point
  const P = t.pts, base = def.base ?? [t.width / 2, t.width / 2], mouth = t.width / 2;
  const wl = new Float64Array(P.length), wr = new Float64Array(P.length);
  const open = def.open ?? [0, L];
  P.forEach((p, i) => {
    const s = p.s, inOpen = smooth(open[0] - 8, open[0], s) * smooth(open[1] + 8, open[1], s);
    let l = lerp(mouth, base[0], inOpen), r = lerp(mouth, base[1], inOpen);
    for (const c of cruxes) {
      if (!c.w) continue;
      const env = smooth(c.s0 - 12, c.s0 - 2, s) * smooth(c.s1 + 12, c.s1 + 2, s);
      // (a set piece may also narrow the corridor: a squeeze, a gully)
      if (c.narrow) { l = lerp(l, c.w[0], env); r = lerp(r, c.w[1], env); } else { l = Math.max(l, lerp(l, c.w[0], env)); r = Math.max(r, lerp(r, c.w[1], env)); }
    }
    for (const [at, wL, wR] of def.widen ?? []) { const e = bump(Math.abs(s - at * L), 26); l = Math.max(l, lerp(l, wL, e)); r = Math.max(r, lerp(r, wR, e)); }
    // the gate mouths: pinched to the trail's own width at both ends (and over def.pinch [s0, s1]
    // stretches, e.g. where the trail runs beside a road: the road keeps its own surface)
    let pin = smooth(ends, ends + 12, Math.min(s, L - s));
    for (const [a, b] of def.pinch ?? []) pin = Math.min(pin, 1 - smooth(a - 12, a, s) * smooth(b + 12, b, s));
    wl[i] = lerp(mouth, Math.max(mouth, l), pin); wr[i] = lerp(mouth, Math.max(mouth, r), pin); p.pin = pin;
  });
  // on a tight bend the inside half-width stays under 85% of the bend's radius (else the inside edge
  // would fold across the corridor further along, and its rocks with it)
  P.forEach((p, i) => {
    const a = P[Math.max(0, i - 4)], b = P[Math.min(P.length - 1, i + 4)];
    let d = Math.atan2(b.x - p.x, b.z - p.z) - Math.atan2(p.x - a.x, p.z - a.z); d = Math.atan2(Math.sin(d), Math.cos(d));
    const len = Math.max(1, (b.s - a.s) / 2), R = Math.abs(d) > 1e-4 ? len / Math.abs(d) : 1e9;
    // (heading measured as atan2(x, z): a positive turn bends towards -lat, so the -lat side (wr) is the inside)
    if (d > 0) wr[i] = Math.min(wr[i], Math.max(mouth, 0.85 * R)); else wl[i] = Math.min(wl[i], Math.max(mouth, 0.85 * R));
  });
  // soften the edges along the trail (a corridor, not a staircase of widths)
  for (const arr of [wl, wr]) {
    const src = Float64Array.from(arr);
    for (let i = 0; i < P.length; i++) {
      let a = 0, n = 0;
      for (let j = i - 1; j >= 0 && P[i].s - P[j].s < 5; j--) { a += src[j]; n++; }
      for (let j = i; j < P.length && P[j].s - P[i].s < 5; j++) { a += src[j]; n++; }
      arr[i] = Math.max(src[i] * 0.6 + (a / n) * 0.4, Math.min(src[i], a / n));
    }
  }
  // (p.w: the full width, the way src/winch/recovery_points.js reads a corridor (it takes half each side),
  // so its posts stand at the corridor edge rather than in among the rocks)
  P.forEach((p, i) => { p.wl = wl[i]; p.wr = wr[i]; p.w = wl[i] + wr[i]; });
  t.wide = true;
  t.cruxes = cruxes;
  t.rating = R;
  t.maxHalf = Math.max(...wl, ...wr);
  t.halfWidthAt = (s) => { const i = idxAt(P, s), a = P[i], b = P[Math.min(P.length - 1, i + 1)], f = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1); return { left: lerp(a.wl, b.wl, f), right: lerp(a.wr, b.wr, f) }; };
  t.pinAt = (s) => { const i = idxAt(P, s), a = P[i], b = P[Math.min(P.length - 1, i + 1)], f = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1); return lerp(a.pin, b.pin, f); }; // 0 at the gate mouths and pinches, 1 where the corridor is free to widen
  // where a run starts from each end: 7 m in from the end, facing into the trail (Y restart, Backspace)
  const pose = (s, back) => { const p = pathPoint(t, s); return { x: p.x, z: p.z, yaw: back ? Math.atan2(p.tx, p.tz) : Math.atan2(-p.tx, -p.tz), s }; };
  t.startPose = pose(7, false);
  t.endPose = pose(L - 7, true);
  if (def.pieces) setupPieces(t);
  return t;
}

// ---------------------------------------------------------------- ground features (bake)
// Height offset and flags the cruxes' heightfield parts add at (s, lat) on trail t: off-camber
// (the whole corridor tilts), cross-axle holes (a staggered pattern over the whole width), a slab
// (a rock hump across the corridor). zone: the part type under (s, lat), or 'transit' / null.
const SH = { dh: 0, rock: false, zone: null, mud: 0, wet: false, pool: -1e9 }; // (mud / wet / pool: triple black pieces only)
export function shapeAt(t, s, lat, holeR = 1.25) {
  SH.dh = 0; SH.rock = false; SH.zone = null; SH.mud = 0; SH.wet = false; SH.pool = -1e9;
  if (!t.cruxes) return SH;
  for (const c of t.cruxes) {
    if (c.type) { pieceShape(c, s, lat, SH); continue; }
    if (s < c.s0 - 10 || s > c.s1 + 10) continue;
    const env = smooth(c.s0 - 6, c.s0 + 1, s) * smooth(c.s1 + 6, c.s1 - 1, s);
    if (s >= c.s0 - 1 && s <= c.s1 + 1) SH.zone = c.parts[0].f;
    for (const p of c.parts) {
      if (p.f === 'camber') {
        // the ground rises across the corridor towards p.side, from 1.5 m the other side of the centreline
        const u = Math.max(0, p.side * lat + 1.5);
        SH.dh += c.tilt * u * env; if (env > 0.5) SH.rock = true;
      } else if (p.f === 'holes') {
        // staggered rows of holes, about a track apart across the corridor, alternate rows shifted
        // half a spacing, so whichever line you take the wheels drop in turn (diagonal crossings)
        const pitch = p.pitch ?? 3.0, spc = p.spacing ?? 1.9, u = (s - c.s0 - 1.2) / pitch;
        if (u < -0.6 || s > c.s1 - 0.6) continue;
        const k0 = Math.round(u);
        for (let k = k0 - 1; k <= k0 + 1; k++) {
          if (k < 0 || c.s0 + 1.2 + k * pitch > c.s1 - 0.8) continue;
          const ss = c.s0 + 1.2 + k * pitch, off = (k % 2 ? spc / 2 : 0) + (hash(p.seed, k) - 0.5) * 0.4, j = Math.round((lat - off) / spc);
          for (let jj = j - 1; jj <= j + 1; jj++) {
            const d = Math.hypot(s - ss, lat - off - jj * spc), dep = lerp(c.hole[0], c.hole[1], hash(p.seed + k, jj));
            if (d < holeR) SH.dh -= dep * bump(d, holeR);
          }
        }
      } else if (p.f === 'slab') {
        // up face at p.up (grade), flat top, down at p.down, across the whole corridor
        const along = Math.min(p.h ?? 1, (s - c.s0) * (p.up ?? 0.3), (c.s1 - s) * (p.down ?? p.up ?? 0.3));
        if (along > 0) { SH.dh += along; SH.rock = true; }
      }
    }
  }
  return SH;
}

// ---------------------------------------------------------------- rocks
// Place every crux's rock and the transit rock between cruxes. kit: rockKit(R, heightAt).
// env: { stepCap(g), grade(t, s), heightAt, skip(x, z) (water, roads) }
export function wideRocks(t, kit, R, env) {
  if (t.pieces) return pieceRocks(t, kit, R, env);
  const { shape, put, reach, ledge } = kit;
  const RT = t.rating;
  const at = (s, lat) => { const p = pathPoint(t, s); return { x: p.x - p.tz * lat, z: p.z + p.tx * lat, p, nx: -p.tz, nz: p.tx, yaw: Math.atan2(p.tx, p.tz) }; };
  const g = (s) => env.grade(t, s);
  // (a face or a climbing rock on a steep tread is lower: from the rating's top on 15% and gentler down to
  // its lowest face less 0.04 m at 30%, as the staircases' faces; and never over the map's stepCap)
  const capAt = (s) => { const gr = g(s); return Math.min(env.stepCap(gr), gr <= 0.15 ? 9 : lerp(RT.step[1] + RT.over, RT.step[0] - 0.04, clamp((gr - 0.15) / 0.15, 0, 1))); };
  // is a rock at (x, z) (reaching rr) inside the corridor somewhere along the trail? On a tight bend
  // the inside edge of one stretch lies across another: edge rocks there would block the corridor
  const inside = (x, z, r) => {
    const rr = r ? Math.max(reach(r, 1, 0), reach(r, -1, 0), reach(r, 0, 1), reach(r, 0, -1)) : 0;
    for (let i = 0; i < t.pts.length; i += 2) {
      const p = t.pts[i], dx = x - p.x, dz = z - p.z;
      if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
      const n = t.pts[Math.min(t.pts.length - 1, i + 1)], m = t.pts[Math.max(0, i - 1)], L = Math.hypot(n.x - m.x, n.z - m.z) || 1, tx = (n.x - m.x) / L, tz = (n.z - m.z) / L;
      const along = dx * tx + dz * tz, lat = dx * -tz + dz * tx;
      if (Math.abs(along) < 1.2 && lat < p.wl + rr - 0.1 && lat > -p.wr - rr + 0.1) return true;
    }
    return false;
  };
  // every rock: kept off the roads' treads whole, not only by its centre (env.nearRoad(x, z, margin): a
  // road within that distance); a crawl that runs beside or across a road leaves the road clear
  const putR = (r, x, z) => {
    if (env.nearRoad) { let m = 0; for (let i = 0; i < r.pts.length; i += 3) m = Math.max(m, Math.hypot(r.pts[i], r.pts[i + 2])); if (env.nearRoad(x, z, m + 0.4)) return false; }
    put(r, x, z, true); return true;
  };
  const nearStep = (s) => t.steps && t.steps.some((st) => s > st.s - 3 && s < st.s + st.depth + 1.5);
  const span = (s, m = 0.6) => { const w = t.halfWidthAt(s); return [-w.right + m, w.left - m]; };
  const pick = (r) => lerp(r[0], r[1], R());
  // a rock standing `top` above the ground, about `size` across (heightAt-relative, see rockKit.put)
  // a rounded hump of rock `hx` m to either side (across the trail, local x) and `hz` m along it,
  // its crown `top` above the ground (put() sinks it by its embed: the base below ground)
  const hump = (hx, hz, top) => {
    const pts = [], e = 0.4, sy = (top + 0.05) / (2 - e) / 0.97;
    for (let k = 0; k < 26; k++) {
      const u = k < 6 ? 0.9 + R() * 0.1 : R() * 1.8 - 0.9, th = R() * Math.PI * 2, rr = Math.sqrt(1 - u * u), j = 0.9 + R() * 0.1;
      pts.push(Math.cos(th) * rr * hx * j, u * sy * (k < 6 ? 1 : j), Math.sin(th) * rr * hz * j);
    }
    return { pts, sy, embed: e, rotY: 0 };
  };
  const rockOf = (size, top, flat = 1) => { const e = 0.35, sy = (top + 0.07) / (1.95 - e); return shape(size, Math.max(flat, sy / (size * 0.55)), e, top + 0.07); };
  const place = (c, type, s, lat, size, top, extra = {}) => {
    const q = at(s, lat);
    if (env.skip(q.x, q.z)) return null;
    // (a climbing rock is a broad hump, a tyre's width and more across: no knob to hang an axle on)
    const r = type === 'crawl' ? Object.assign(hump(size * 1.5, 0.5 + R() * 0.2, top), { rotY: q.yaw + (R() - 0.5) * 0.6 }) : rockOf(size, top, extra.flat ?? 0.8);
    putR(r, q.x, q.z);
    if (c) c.features.push({ type, s: +s.toFixed(2), lat: +lat.toFixed(2), top: +top.toFixed(3), size: +size.toFixed(2) });
    return r;
  };
  // a row of ledge pieces across the corridor at s, butted together: every face in [lo, hi] (some
  // pieces a little over, a harder option; never under: no low way round)
  const ledgeRow = (c, s0, lo, hi, depth = [2.6, 3.6]) => {
    const [a, b] = span(s0, -0.4);
    let lat = a;
    while (lat < b) {
      const w = Math.min(lerp(2.4, 4.2, R()), b - lat + 0.4), mid = lat + w / 2;
      const s = s0 + (R() - 0.5) * 1.6, cap = capAt(s);
      let top = R() < 0.22 ? hi + R() * RT.over : pick([lo, hi]);
      top = Math.max(Math.min(top, cap), Math.min(lo, cap));
      const q = at(s, mid), skew = (R() - 0.5) * 0.8, dpt = pick(depth);
      if (!env.skip(q.x, q.z) && top >= 0.06 && !(env.nearRoad && env.nearRoad(q.x, q.z, Math.hypot(w / 2 + 0.25, dpt / 2) + 0.4))) {
        ledge(q.x, q.z, q.yaw + skew, w + 0.5, dpt, top);
        c.features.push({ type: 'ledge', s: +s.toFixed(2), lat: +mid.toFixed(2), top: +top.toFixed(3), w: +w.toFixed(2), skew: +skew.toFixed(2) });
      }
      lat += w - 0.15; // (overlapping a little: no slot between two pieces)
    }
  };
  // A rock garden from s0 to s1: rows of blockers (too tall to climb) leaving channels a little
  // wider than a truck, with a broad, low climbing rock in each tyre track of every channel in
  // every row, so whichever channel you take, the tyres go over rock. The channels keep their
  // place from row to row, drifting gently (a truck can follow one: no slalom it can't turn), and
  // their widths vary, so some are tighter than others. `dense` 0..1 thins the garden between the
  // cruxes (blockers left out, open stretches, fewer climbing rocks).
  const garden = (c, s0, s1, pitch, dense = 1, crawl = RT.crawl) => {
    const [a0, b0] = span(s0, 0.2), chans = [];
    // the channel template across the corridor: [mid, width]
    for (let lat = a0 + lerp(0.6, 1.6, R()); ;) {
      const w = (RT.gap * (0.94 + R() * 0.2)) / Math.max(0.6, dense);
      if (lat + w > b0 + 0.6) break;
      chans.push([lat + w / 2, w]);
      lat += w + lerp(1.1, 2.0, R()); // (the blockers between two channels)
    }
    let drift = 0;
    for (let s = s0, row = 0; s < s1; s += pitch * (0.9 + R() * 0.2), row++) {
      if (nearStep(s)) continue;
      drift = clamp(drift + (R() - 0.5) * 0.7, -1.0, 1.0);
      const [a, b] = span(s, 0.2), q0 = at(s, 0), cap = capAt(s) + 0.1;
      const edges = [a - 2]; // (blocker zones between the channels, and at both corridor edges)
      for (const [m, w] of chans) edges.push(m + drift - w / 2, m + drift + w / 2);
      edges.push(b + 2);
      for (let k = 0; k < edges.length; k += 2) {
        const zl = edges[k], zr = edges[k + 1]; // (a blocker zone: from the right edge of one channel to the left edge of the next)
        if (zr - zl < 0.3) continue;
        // blockers butted one after another across the zone, from the channel on its -lat side to the
        // channel on its +lat side (or the corridor's edge), no gap a tyre could use between them
        let e = Math.max(zl, a - 0.6);
        const end = Math.min(zr, b + 0.6);
        // (a boulder, never a narrow pillar a chassis could be hung up on: what's left under 0.9 m is no way through)
        while (e < end - 0.9) {
          const top = Math.min(pick(RT.block), Math.max(cap + 0.25, RT.block[0])), r = rockOf(Math.max(0.6, Math.min(pick(RT.size) / 2, (end - e) / 2 + 0.05)), top, 0.9);
          const rR = reach(r, -q0.nx, -q0.nz), rL = reach(r, q0.nx, q0.nz), lat = e + rR;
          e = lat + rL + R() * 0.25;
          if (dense < 1 && R() > 0.3 + 0.7 * dense) continue;
          const ls = s + (R() - 0.5) * 0.6, qb = at(ls, lat);
          if (env.skip(qb.x, qb.z)) continue;
          putR(r, qb.x, qb.z);
          if (c) c.features.push({ type: 'boulder', s: +ls.toFixed(2), lat: +lat.toFixed(2), top: +top.toFixed(3) });
        }
      }
      // a climbing rock across each channel: a broad, rounded hump of rock spanning the channel (and
      // tucked under the blockers either side), `crawl` high, so whichever line you take through the
      // channel both tyres go up and over it; never a narrow knob between the tyres that hangs an axle
      for (const [m, w] of chans) {
        const mid = m + drift;
        if (mid < a + 0.8 || mid > b - 0.8 || (!c && dense < 1 && R() > dense)) continue; // (in a crux every channel gets its rock, thinned or not)
        const cs = s + 1.2 + (R() - 0.5) * 0.6, ct = Math.min(pick(crawl), cap - 0.1), q = at(cs, mid);
        if (env.skip(q.x, q.z)) continue;
        const r = hump(w / 2 + 0.35, 0.55 + R() * 0.25, ct);
        r.rotY = q.yaw + (R() - 0.5) * 0.3;
        putR(r, q.x, q.z);
        if (c) c.features.push({ type: 'crawl', s: +cs.toFixed(2), lat: +mid.toFixed(2), top: +ct.toFixed(3), w: +w.toFixed(2) });
      }
    }
  };
  for (const c of t.cruxes) {
    const len = c.s1 - c.s0;
    for (const p of c.parts) {
      const f = p.f;
      if (f === 'ledges') {
        const n = p.n ?? Math.max(2, Math.round(len / 6));
        for (let k = 0; k < n; k++) ledgeRow(c, c.s0 + 2 + (n === 1 ? len / 2 - 2 : (k * (len - 4)) / (n - 1)), p.lo ?? RT.step[0], p.hi ?? RT.step[1]);
      } else if (f === 'garden') {
        const pitch = p.pitch ?? RT.pitch;
        garden(c, c.s0 + 1, c.s1 - 0.5, pitch, p.dense ?? 1);
      } else if (f === 'notches') {
        // rows of V-notches: pairs of sloping rocks either side of a slot across the corridor
        for (let s = c.s0 + 2; s < c.s1 - 1; s += (p.every ?? 5) * (0.85 + R() * 0.3)) {
          const [a, b] = span(s, 0.4), top = Math.min(pick([RT.step[0] + 0.04, RT.step[1] + 0.08]), capAt(s) + 0.05);
          for (let lat = a + R() * 1.2; lat < b; lat += 2.6 + R() * 0.6) {
            const sz = 1.0 + R() * 0.35;
            for (const sd of [1, -1]) { const r = shape(sz, 0.55, 0.3, top), q0 = at(s, 0), ll = lat + sd * ((p.gap ?? 0.9) / 2 + reach(r, -q0.nx * sd, -q0.nz * sd)), q = at(s, ll); if (!env.skip(q.x, q.z)) putR(r, q.x, q.z); }
            c.features.push({ type: 'notch', s: +s.toFixed(2), lat: +lat.toFixed(2), top: +top.toFixed(3) });
          }
        }
      } else if (f === 'fin') {
        // a rock fin standing along the corridor (a wall between two channels), in pieces
        for (let s = c.s0 + 3.5; s < c.s1 - 2.5; s += p.piece ?? 4.5) {
          const q = at(s, (p.lat ?? 0) + (R() - 0.5) * 0.6), len_ = (p.piece ?? 4.5) * 0.62, hgt = (p.h ?? 3) * (0.8 + R() * 0.4), wid = (p.w ?? 2.4) / 2, pts = [];
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            pts.push(sx * wid * (0.85 + R() * 0.3), -0.8, sz * len_ * (0.9 + R() * 0.2));
            pts.push(sx * wid * (0.45 + R() * 0.3), hgt * (0.85 + R() * 0.15), sz * len_ * (0.6 + R() * 0.25));
          }
          pts.push((R() - 0.5) * wid * 0.4, hgt * (1 + R() * 0.12), (R() - 0.5) * len_ * 0.5);
          kit.rocks.push({ x: q.x, y: env.heightAt(q.x, q.z), z: q.z, rotY: q.yaw, pts, fin: true });
          c.features.push({ type: 'fin', s: +s.toFixed(2), lat: p.lat ?? 0, h: +hgt.toFixed(2) });
        }
      } else if (f === 'slab') {
        // ledge pieces up the slab's face (one row on the up face, one near the top)
        const up = p.up ?? 0.3, top = Math.min(p.h ?? 1, len * up / 2);
        ledgeRow(c, c.s0 + Math.max(1.5, top / up * 0.45), RT.step[0], RT.step[1]);
        c.features.push({ type: 'slab', s0: c.s0, s1: c.s1, h: +top.toFixed(2) });
      } else if (f === 'holes') {
        c.features.push({ type: 'holes', s0: c.s0, s1: c.s1, depth: c.hole });
        // climbing rocks scattered between the holes (blue and up)
        if (RT !== RATING.green) for (let s = c.s0 + 2.6; s < c.s1 - 1; s += 3 * (0.8 + R() * 0.4)) {
          const [a, b] = span(s, 0.8);
          for (let lat = a + R() * 2; lat < b; lat += 3 + R() * 2) place(c, 'crawl', s, lat, 0.5 + R() * 0.4, Math.min(pick(RT.crawl) * 0.85, capAt(s)));
        }
      } else if (f === 'camber') {
        c.features.push({ type: 'camber', s0: c.s0, s1: c.s1, tilt: c.tilt, side: p.side });
        // the camber alone is not a crux: scattered climbing rocks so the tilt meets rock
        if (c.parts.length === 1) for (let s = c.s0 + 1.5; s < c.s1 - 1; s += 2.8 * (0.8 + R() * 0.4)) {
          const [a, b] = span(s, 0.8);
          for (let lat = a + R() * 2.4; lat < b; lat += 2.4 + R() * 1.6) place(c, 'crawl', s, lat, 0.55 + R() * 0.45, Math.min(pick(RT.crawl), capAt(s)));
        }
      }
    }
    // big rocks wall both corridor edges through the crux (no way round on the natural ground)
    for (const sd of [-1, 1]) for (let s = c.s0 - 3; s < c.s1 + 3; s += 1.7 + R() * 0.5) {
      const w = t.halfWidthAt(s), e = sd > 0 ? w.left : w.right, r = shape(1.3 + R() * 0.7, 0.9), q0 = at(s, 0);
      const lat = sd * (e + 0.1 + reach(r, -q0.nx * sd, -q0.nz * sd)), q = at(s, lat);
      if (!env.skip(q.x, q.z) && !inside(q.x, q.z, r)) putR(r, q.x, q.z);
    }
  }
  // ---- transit: a sparser rock garden between the cruxes (never a clean road) ----
  const inCrux = (s) => t.cruxes.some((c) => s > c.s0 - 2.5 && s < c.s1 + 2.5);
  const ends = 16, dense = RT.transit;
  // (each stretch between two cruxes its own channels)
  const marks = [ends, ...t.cruxes.flatMap((c) => [c.s0 - 2.5, c.s1 + 2.5]), t.length - ends];
  for (let k = 0; k + 1 < marks.length; k += 2) if (marks[k + 1] - marks[k] > 3) garden(null, marks[k] + 0.5, marks[k + 1] - 0.5, RT.pitch * 1.25, dense, [RT.crawl[0] * 0.75, RT.crawl[1] * 0.9]);
  // rocks along the corridor edges outside the cruxes
  for (let s = 10; s < t.length - 8; s += 3.2 * (0.7 + R() * 0.6)) {
    if (inCrux(s)) continue;
    const sd = R() < 0.5 ? -1 : 1, { left, right } = t.halfWidthAt(s), w = sd > 0 ? left : right;
    if (w < t.width / 2 + 1.5) continue; // (the gate mouths stay as they were: no rocks by the gates)
    const r = shape(0.7 + R() * 1.1, 0.8), q0 = at(s, 0), lat = sd * (w + 0.2 + reach(r, -q0.nx * sd, -q0.nz * sd) * (0.4 + R() * 0.5)), q = at(s, lat);
    if (!env.skip(q.x, q.z) && !inside(q.x, q.z, r)) putR(r, q.x, q.z);
  }
}

// Embedded relief (low rock domes sunk into the ground) over the whole corridor, mostly where the
// wheels go; e: { every (m along), size: [across], proud: [crown above the ground] }.
export function wideRelief(t, E, R, e, env) {
  for (let s = 8; s < t.length - 6; s += e.every * (0.6 + R() * 0.8) * (t.pieces ? 1.6 : 1)) {
    // (a set-piece trail: only in the breathers; the pieces shape their own ground and rock)
    if (t.pieces && t.pieces.some((c) => s > c.s0 - 1 && s < c.s1 + 1)) continue;
    const w = t.halfWidthAt(s), n = Math.max(1, Math.round((w.left + w.right) / 5));
    for (let k = 0; k < n; k++) {
      const lat = lerp(-w.right + 0.6, w.left - 0.6, R());
      const p = pathPoint(t, s), x = p.x - p.tz * lat, z = p.z + p.tx * lat;
      if (env.skip(x, z, s)) continue;
      const q = R();
      E.embedded(x, z, lerp(e.size[0], e.size[1], q), lerp(e.proud[0], e.proud[1], 0.3 * R() + 0.7 * q));
    }
  }
}

// A step-up band across a wide staircase, split into pieces side by side across the whole corridor
// (so the step can't be driven round), each piece with its own face: from the rating's lowest face
// up to the band's full rise (the rest of the climb is the ramp behind a lower face), some a lip
// proud of the tread behind it. The slabs are flat-topped, their top following the tread grade g
// (without the step ramps). Big rocks lock the band's ends.
export function wideStep(t, st, g, kit, R, out, heightAt) {
  const RT = t.rating, c = t.cruxes.find((q) => st.s >= q.s0 - 0.5 && st.s <= q.s1 + 0.5), p = pathPoint(t, st.s), w = t.halfWidthAt(st.s);
  const lo = Math.min(RT.step[0], st.rise), a0 = -w.right - 1.2, b0 = w.left + 1.2;
  const faces = [];
  let lat = a0;
  while (lat < b0 - 0.3) {
    const wd = b0 - lat < 3.4 ? b0 - lat : Math.min(lerp(2.6, 4.4, R()), b0 - lat - 1.2), a = lat, b = lat + wd, hwS = wd / 2 + 0.08, mid = (a + b) / 2, d = st.depth;
    // (on a steep tread every face is lower: the Cruiser walks 0.6 m up a 20% tread but stalls on 0.5 m at 30%)
    const cap = g <= 0.15 ? RT.step[1] + RT.over : lerp(RT.step[1] + RT.over, RT.step[0] - 0.04, clamp((g - 0.15) / 0.15, 0, 1));
    const k = R(), rise = Math.min(cap, k < 0.2 ? Math.min(st.rise + 0.04 + R() * 0.06, RT.step[1] + RT.over) : lerp(lo, st.rise, R()));
    const pts = [], zf = -(rise + 0.35) * 0.62;
    for (const sx of [-1, 1]) {
      for (const zt of [0, 0.06]) pts.push(sx * hwS * (0.97 + R() * 0.03), rise + R() * 0.02 + g * zt, zt + R() * 0.06);
      pts.push(sx * hwS, g * zf - 0.35, zf);
      pts.push(sx * hwS * (0.97 + R() * 0.03), rise + g * (d + 0.2) + 0.02, d + 0.2);
      pts.push(sx * hwS, Math.min(rise, st.rise) + g * (d + 0.7) - 0.45, d + 0.7);
    }
    for (let i = 0; i < 5; i++) { const zz = 0.4 + R() * (d - 0.4); pts.push((R() * 2 - 1) * hwS * 0.8, rise + g * zz + 0.01 + R() * 0.02, zz); }
    const ds = (R() - 0.5) * 0.5, q = pathPoint(t, st.s + ds), x = q.x - q.tz * mid, z = q.z + q.tx * mid, f = pathPoint(t, st.s + ds - 0.6), gx = f.x - f.tz * mid, gz = f.z + f.tx * mid;
    out.push({ x, y: heightAt(gx, gz) + g * 0.6, z, rotY: Math.atan2(q.tx, q.tz), pts, ledge: true, step: { trail: t.name, s: st.s, rise, grade: g, depth: st.depth, lat: mid } });
    faces.push({ lat: +mid.toFixed(2), rise: +rise.toFixed(3) });
    lat = b - 0.05;
  }
  if (c) c.features.push({ type: 'step', s: st.s, faces });
  for (const sd of [-1, 1]) { const r = kit.shape(1.3 + R() * 0.5, 0.9), q = pathPoint(t, st.s + st.depth * 0.5), e = sd > 0 ? b0 : -a0, cc = sd * (e + kit.reach(r, q.tz * sd, -q.tx * sd) * 0.5); kit.put(r, q.x - q.tz * cc, q.z + q.tx * cc, true); }
}
