// Trail park: rugged hills everywhere, a graded road network (a ring road and five spokes from the
// trailhead) and five rated rock crawls, one per sector between the spokes. Heights and materials are
// baked once onto the 1 m physics grid so physics, visuals and lookups agree exactly.
//
// The crawls (user brief, after playtesting): long (about ten minutes each in the Cruiser at a
// careful crawl), wide (room to pick your own way, BeamNG-style), technical (wheel placement,
// articulation, approach / breakover, side slope, picking between rocks) and the whole width at the
// trail's rating: no easier line round a crux. Difficulty comes mostly from FIXED rock: boulder
// fields you thread, crawl-over rocks you put a wheel on, embedded rock, natural stepped ledges.
// Ratings were shifted up one: a green is what a blue was, a blue a black, a black a double black,
// and a double black is harder than anything the park had. The Rally Sedan is not expected to finish.
import { MAT, fbm, ridged, clamp, smooth, lerp, rng, catmull, pathPoint, makeGrid, rockKit, lumps, potholes } from './common.js';
import { markerSpots, treadIndex } from '../trail_marks.js';
import { PIECES as WM_PIECES, widowmakerGround, widowmakerRocks } from './widowmaker.js';
import { rockStats } from './setpieces.js';
import { scoutRepair, rockFootprint } from './scout.js';

export const ID = 'park';
export const NAME = 'Trail Park';
export const KIND = 'trails';
export const SIZE = 640;          // metres, square world centred on origin
export const RES = 640;           // heightfield cells per side (1 m cells)
const EDGE = SIZE / 2;

// Raw rugged landscape before carving: ridged hills, mountains round the edge.
function baseHeight(x, z) {
  let h = ridged(x * 0.008 + 5, z * 0.008 - 3, 4) * 34 - 10;
  h += fbm(x * 0.03, z * 0.03, 3) * 4 + fbm(x * 0.12, z * 0.12, 2) * 0.8;
  const edge = Math.max(Math.abs(x), Math.abs(z));
  h += smooth(EDGE - 40, EDGE - 2, edge) * 30;
  return h;
}

// ---------- roads ----------
// The trailhead lot in the middle, five spokes out to a ring road. Angles: 0 = east (+x), 90 = south
// (+z); the spokes are 72 degrees apart starting due north.
export const TRAILHEAD = { x: 0, z: 0, r: 22 };
const RING_R = 240;
const SPOKE_DEG = [-90, -18, 54, 126, 198];
const pol = (deg, r) => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r];
const SPOKE_NAMES = ['North Road', 'East Road', 'South Road', 'West Road', 'Ridge Spur'];
const ROAD_DEFS = [
  // the ring: every 18 degrees, the radius wandering a little
  { name: 'Ridge Road', pts: [...Array(21)].map((_, i) => { const a = -90 + i * 18, r = RING_R + (i % 20 ? 7 * Math.sin(i * 1.9) : 0); return pol(a, r); }) },
  ...SPOKE_DEG.map((a, k) => ({ name: SPOKE_NAMES[k], pts: [[0, 0], pol(a + 3, 80), pol(a - 2.5, 160), pol(a, RING_R)] })),
];

// ---------- trail ratings ----------
// One set of numbers per rating, for every way through the trail (there is no easier one):
//   W         corridor width (m) away from the ends (the gate mouths are `width`)
//   clear     half width of the clear ways through the boulder fields (m, way centre to the nearest
//             tall boulder's surface): the Cruiser is 1.94 m over its tyres
//   pBlock    how full the boulder fields are between the ways (chance per 2 x 2 m cell)
//   blockTop  tall boulders (m above the ground): not driven over
//   crawl     crawl-over rocks (top, m) in the wheel tracks of the ways and wherever a boulder isn't;
//             they are rounded, climbable by the rigs the rating is for
//   crawlEvery  m between crawl rocks along a way's wheel tracks
//   fill      chance of a crawl rock in a cell that holds no boulder
//   ledge     rise range of the natural ledge bands (m; chamfered slab faces; the measured square
//             ledge limits in crawl gear are Cruiser 0.40, Pickup 0.35, Rally Sedan 0.20, the
//             chamfered ones about 0.75 / 0.65 / 0.30: test/ledgeclimb.mjs)
//   holes     cross-axle hole depth (m), camber: off-camber shelf (degrees), notch: V-notch rock top
//   maxG      grade limit of the profile, xs: the hillside's own cross slope the corridor keeps
const RATE = {
  green:  { W: 11, clear: 1.75, pBlock: 0.3, block: [0.9, 1.4], blockTop: [0.75, 1.15], crawl: [0.18, 0.3], crawlEvery: 3.6, fill: 0.56, ledge: [0.22, 0.3], holes: 0.2, camber: 9, notch: null, maxG: 0.3, xs: 0.09, mouth: 5.5 },
  blue:   { W: 13, clear: 1.5, pBlock: 0.42, block: [0.95, 1.55], blockTop: [0.8, 1.3], crawl: [0.24, 0.38], crawlEvery: 3.2, fill: 0.64, ledge: [0.28, 0.36], holes: 0.25, camber: 13, notch: 0.42, maxG: 0.34, xs: 0.12, mouth: 6 },
  black:  { W: 14, clear: 1.32, pBlock: 0.52, block: [1.0, 1.65], blockTop: [0.85, 1.45], crawl: [0.3, 0.46], crawlEvery: 3.0, fill: 0.62, ledge: [0.36, 0.46], holes: 0.3, camber: 17, notch: 0.47, maxG: 0.36, xs: 0.15, mouth: 6 },
  dblack: { W: 14, clear: 1.2, pBlock: 0.6, block: [1.0, 1.75], blockTop: [0.9, 1.55], crawl: [0.38, 0.54], crawlEvery: 2.7, fill: 0.66, ledge: [0.44, 0.54], holes: 0.34, camber: 20, notch: 0.52, maxG: 0.38, xs: 0.17, mouth: 6 },
};
// Ground relief by rating (heightfield lumps / ruts / potholes, embedded rock hulls in the tread,
// rubble beside it): each rating takes the relief the next one down used to have, and more.
const RELIEF = {
  green:  { lumps: 0.1, ruts: 0.08, holes: [8, 0.3, 0.12, 1.0], embed: { every: 1.8, size: [0.35, 0.8], proud: [0.07, 0.18] }, rubble: 3.2 },
  blue:   { lumps: 0.13, ruts: 0, holes: [7, 0.32, 0.14, 1.0], embed: { every: 1.3, size: [0.4, 1.0], proud: [0.1, 0.24] }, rubble: 2.5 },
  black:  { lumps: 0.15, ruts: 0, holes: [7, 0.36, 0.16, 1.0], embed: { every: 1.1, size: [0.45, 1.1], proud: [0.12, 0.28] }, rubble: 2.2 },
  dblack: { lumps: 0.17, ruts: 0, holes: [6, 0.4, 0.18, 1.1], embed: { every: 0.95, size: [0.5, 1.2], proud: [0.14, 0.3] }, rubble: 2 },
};
const MUD_RUTS = 0.14; // churned wheel ruts in Bog Run (m)
const bump = (d, r) => (d >= r ? 0 : (1 - (d / r) ** 2) ** 2);

// ---------- trail layout ----------
// Each trail fills one sector between two spokes: it leaves the first spoke on an arc 70 m out, swings
// back and forth on arcs further out (U-turns 24 m short of the spokes) and climbs out to the ring.
// legs: arc radii; the last leg ends `endDeg` degrees in from the spoke it runs towards and the trail runs out to
// the ring there. Sections (`sections`, in order, laid out over the trail between its narrow ends,
// a few metres apart; the whole corridor carries a boulder field with clear ways between them, at
// the rating, and these add):
//   ['ledges', len, n]   n natural ledge bands across the whole width, each broken into pieces of
//                        different height (wheel placement), front faces staggered
//   ['camber', len]      the corridor leans (the rating's degrees), kickers under the high wheels
//   ['holes', len]       cross-axle holes under alternate wheel tracks of every way, more across
//   ['notches', len]     V-notches on every way (black and double black)
//   ['slab', len]        bare rock with ribs of embedded rock across it
//   ['garden', len]      the boulder field alone, denser
//   ['bog', len]         (Bog Run) a mud bog across the whole width
// wiggle (m): the arcs' inner points swing alternately in and out by this much (S-bends along a leg)
const SECTOR_LEGS = (k, legs, endDeg, wiggle = 0) => {
  const a0 = SPOKE_DEG[k], a1 = a0 + 72, pts = [];
  const D = 20; // m from a spoke's centre to a U-turn's apex
  let dir = 1, ang = a0;
  pts.push(pol(a0, legs[0]));
  for (let i = 0; i < legs.length; i++) {
    const r = legs[i], last = i === legs.length - 1;
    const half = (legs[1] - legs[0]) / 2, m = last ? endDeg : ((D + half) / r) * (180 / Math.PI), far = dir > 0 ? a1 - m : a0 + m;
    // arc points every ~12 degrees from where the leg starts to its far end
    const n = Math.max(1, Math.round(Math.abs(far - ang) / 12));
    for (let j = 1; j <= n; j++) pts.push(pol(ang + ((far - ang) * j) / n, r + (j < n ? wiggle * (((j + i) % 2) * 2 - 1) : 0)));
    ang = far;
    if (last) break;
    // U-turn: out to the next radius round an apex beyond the leg's end
    const rn = legs[i + 1], rm = (r + rn) / 2, apex = ang + dir * ((rn - r) / 2 / rm) * (180 / Math.PI);
    pts.push(pol(apex, rm));
    pts.push(pol(ang, rn));
    dir = -dir;
  }
  // out to the ring road
  const rEnd = RING_R + 7 * Math.sin(Math.round((ang + 90) / 18) * 1.9);
  pts.push(pol(ang, lerp(legs.at(-1), rEnd, 0.5)));
  pts.push(pol(ang, RING_R));
  return pts;
};
const TRAIL_DEFS = [
  { name: 'Pinyon Two-Track', diff: 'green', sector: 4, legs: [70, 112, 154, 196], endDeg: 16,
    sections: [['garden', 50], ['ledges', 26, 3], ['holes', 40], ['slab', 30], ['garden', 46], ['ledges', 24, 2], ['camber', 40], ['garden', 50], ['ledges', 30, 3], ['holes', 36], ['garden', 40]] },
  { name: 'Granite Steps', diff: 'blue', sector: 0, legs: [70, 112, 154, 196], endDeg: 16,
    sections: [['ledges', 34, 4], ['garden', 44], ['camber', 40], ['ledges', 30, 3], ['notches', 30], ['garden', 46], ['ledges', 36, 4], ['holes', 34], ['slab', 30], ['ledges', 30, 3], ['garden', 40]] },
  { name: 'Bog Run', diff: 'blue', sector: 3, legs: [70, 112, 154, 196], endDeg: 22, mudSink: 0.6, maxGrade: 0.12, mouth: 7.5, W: 15,
    sections: [['garden', 44], ['ledges', 26, 3], ['holes', 30], ['bog', 150], ['garden', 40], ['ledges', 30, 3], ['camber', 36], ['garden', 40]] },
  { name: 'Boulder Alley', diff: 'black', sector: 1, legs: [70, 112, 154, 196], endDeg: 24,
    sections: [['garden', 50], ['ledges', 30, 3], ['notches', 30], ['garden', 46], ['camber', 36], ['holes', 30], ['ledges', 32, 3], ['garden', 50], ['notches', 26], ['ledges', 28, 3], ['garden', 40]] },
  // (a set-piece trail: src/maps/widowmaker.js lays out its obstacles, ground and rock; no sections)
  { name: 'Widowmaker Falls', diff: 'dblack', sector: 2, legs: [70, 112, 154, 196], endDeg: 34, wiggle: 4, pieces: 'widowmaker',
    sections: [] },
];
TRAIL_DEFS.forEach((d) => { d.pts = SECTOR_LEGS(d.sector, d.legs, d.endDeg, d.wiggle); });

function nearestRoadHeight(x, z) {
  let best = Infinity, h = 1;
  for (const r of ROADS) for (const p of r.pts) { const d = Math.hypot(p.x - x, p.z - z); if (d < best) { best = d; h = p.h; } }
  if (Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < TRAILHEAD.r + 4) return 1;
  return h;
}

function buildPath(def, kind) {
  const isRoad = kind === 'road';
  const pts = catmull(def.pts, 2);
  let s = 0;
  pts.forEach((p, i) => { if (i) s += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z); p.s = s; });
  // height profile: smoothed terrain, grade-limited
  const raw = pts.map((p) => baseHeight(p.x, p.z));
  const win = isRoad ? 14 : 6;
  let hs = raw.map((_, i) => { let a = 0, n = 0; for (let k = -win; k <= win; k++) { const j = clamp(i + k, 0, raw.length - 1); a += raw[j]; n++; } return a / n; });
  const near = (x, z, r) => Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < r;
  hs = hs.map((h, i) => (near(pts[i].x, pts[i].z, TRAILHEAD.r + 6) ? lerp(h, 1, 0.9) : h));
  const maxG = def.maxGrade ?? (isRoad ? 0.13 : RATE[def.diff].maxG);
  if (isRoad) {
    // a level stretch of road 12 m either side of every trail mouth on it (a spawn point and a run's
    // start wait there), the grade limit taking up the difference beyond
    const flat = new Float32Array(hs.length);
    for (const d of TRAIL_DEFS) for (const e of [d.pts[0], d.pts.at(-1)]) {
      let bi = -1, bd = 6;
      pts.forEach((p, i) => { const dd = Math.hypot(p.x - e[0], p.z - e[1]); if (dd < bd) { bd = dd; bi = i; } });
      if (bi < 0) continue;
      const h0 = hs[bi];
      pts.forEach((p, i) => { const k = 1 - smooth(12, 16, Math.abs(p.s - pts[bi].s)); if (k > flat[i]) { flat[i] = k; hs[i] = lerp(hs[i], h0, k); } });
    }
    const fixed = (i) => flat[i] > 0.999;
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 1; i < hs.length; i++) if (!fixed(i)) { const ds = pts[i].s - pts[i - 1].s; hs[i] = clamp(hs[i], hs[i - 1] - maxG * ds, hs[i - 1] + maxG * ds); }
      for (let i = hs.length - 2; i >= 0; i--) if (!fixed(i)) { const ds = pts[i + 1].s - pts[i].s; hs[i] = clamp(hs[i], hs[i + 1] - maxG * ds, hs[i + 1] + maxG * ds); }
    }
  }
  // trails start and end exactly on the road surface, so junctions have no step; the pinned ends stay
  // pinned and the grade limit reshapes the approach (repeated until it settles from both ends)
  const pin = !isRoad;
  const n = hs.length;
  // (a trail's mouths stay under 22%: the first and last 30 m meet the road, and a winch post can't
  // stand past a trail's end to pull a truck up a climb there)
  const Ltot = pts[n - 1].s, gl = (i) => (pin && Math.min(pts[i].s, Ltot - pts[i].s) < 30 ? Math.min(maxG, 0.22) : maxG);
  const r0 = pin ? nearestRoadHeight(pts[0].x, pts[0].z) : 0, r1 = pin ? nearestRoadHeight(pts.at(-1).x, pts.at(-1).z) : 0;
  for (let pass = 0; pass < 12; pass++) {
    if (pin) { hs[0] = r0; hs[n - 1] = r1; }
    for (let i = 1; i < (pin ? n - 1 : n); i++) { const ds = pts[i].s - pts[i - 1].s, g = gl(i); hs[i] = clamp(hs[i], hs[i - 1] - g * ds, hs[i - 1] + g * ds); }
    for (let i = n - 2; i >= (pin ? 1 : 0); i--) { const ds = pts[i + 1].s - pts[i].s, g = gl(i); hs[i] = clamp(hs[i], hs[i + 1] - g * ds, hs[i + 1] + g * ds); }
  }
  if (pin) {
    const h0 = hs[0], h1 = hs[hs.length - 1], L = pts[pts.length - 1].s;
    hs = hs.map((h, i) => { const q = pts[i].s; return lerp(h1, lerp(h0, h, smooth(0, 15, q)), smooth(0, 15, L - q)); });
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 1; i < n - 1; i++) { const ds = pts[i].s - pts[i - 1].s, g = gl(i); hs[i] = clamp(hs[i], hs[i - 1] - g * ds, hs[i - 1] + g * ds); }
      for (let i = n - 2; i >= 1; i--) { const ds = pts[i + 1].s - pts[i].s, g = gl(i); hs[i] = clamp(hs[i], hs[i + 1] - g * ds, hs[i + 1] + g * ds); }
    }
  }
  pts.forEach((p, i) => { p.h = hs[i]; });
  const width = isRoad ? 8 : def.mouth ?? RATE[def.diff].mouth;
  const path = { ...def, kind, pts, length: s, width, shoulder: isRoad ? 6 : 3.5 };
  if (!isRoad) corridor(path);
  return path;
}

// ---------- crawl corridors ----------
// Per trail point: w (corridor width: the gate mouth at the ends, the rating's W within 18 m of
// them), sh (edge fade into the natural ground), xs (the hillside's own cross slope, limited, so a
// wide corridor doesn't stand in a cut or on a fill). The trail gets:
//   sections  [{ type, s0, s1, n, index }] laid out over its length (see TRAIL_DEFS)
//   ways      the clear ways through the boulder fields ([[lat, ...] one per metre] x 3): all at the
//             rating, never marked or drawn (the autopilot and tests drive them); wayAt(k, s)
//   start     where a run starts: { s, x, z, yaw } just outside the start gate on the trail's mouth,
//             facing in (yaw as the vehicles use it: facing along (tx, tz) is atan2(-tx, -tz))
const ENDS = 18;    // m of narrow mouth (gate width) eased out to the full corridor at each end
const GAP = 6;      // m between sections
function corridor(t) {
  const P = t.pts, R = RATE[t.diff], W = t.W ?? R.W;
  t.corridor = true;
  t.rating = R;
  for (const p of P) {
    p.w = lerp(t.width, W, smooth(4, ENDS, Math.min(p.s, t.length - p.s)));
    p.sh = 3.5 + 0.35 * Math.max(0, p.w / 2 - 3);
  }
  // natural cross slope, smoothed along the trail and limited (bogs stay level)
  const raw = P.map((p, i) => {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L, r = p.w / 2 + 3;
    return (baseHeight(p.x + nx * r, p.z + nz * r) - baseHeight(p.x - nx * r, p.z - nz * r)) / (2 * r);
  });
  // sections laid out over the trail between its mouths (scaled to fit)
  const defs = t.sections || [], total = defs.reduce((a, d) => a + d[1], 0) + GAP * Math.max(0, defs.length - 1);
  const room = t.length - 2 * (ENDS + 4), k = Math.min(1, room / Math.max(1, total));
  let s = ENDS + 4 + Math.max(0, (room - total * k) / 2);
  t.sections = defs.map(([type, len, n], index) => { const sec = { type, s0: s, s1: s + len * k, n: n ?? 0, index }; s += (len + GAP) * k; return sec; });
  t.sectionAt = (q) => t.sections.find((c) => q >= c.s0 && q <= c.s1) || null;
  const bogSec = t.sections.find((c) => c.type === 'bog');
  if (bogSec) t.mud = [bogSec.s0 / t.length, bogSec.s1 / t.length];
  P.forEach((p, i) => {
    let a = 0, n = 0; for (let q = -6; q <= 6; q++) { a += raw[clamp(i + q, 0, P.length - 1)]; n++; }
    const mud = bogSec && p.s > bogSec.s0 - 8 && p.s < bogSec.s1 + 8 ? 1 : 0;
    p.xs = clamp(a / n, -R.xs, R.xs) * smooth(0, 14, Math.min(p.s, t.length - p.s)) * (1 - mud);
  });
  // the clear ways: weaving lines spread across the corridor, all at the rating; they cross and part
  // again, and come together at the mouths
  const Rw = rng(9000 + t.name.length * 31 + Math.round(t.length));
  const N = Math.ceil(t.length) + 1;
  // (as many as fit side by side with room for rock between them: two on the green and blue trails,
  // three on the wider black and double black ones)
  const nWays = clamp(Math.floor((W - 1) / (2 * R.clear + 1.2)), 2, 3), C0 = nWays === 2 ? [-0.42, 0.42] : [-0.5, 0, 0.5];
  t.ways = C0.map((c) => {
    const l1 = 34 + Rw() * 26, l2 = 13 + Rw() * 9, p1 = Rw() * 6.28, p2 = Rw() * 6.28, a1 = 0.3 + Rw() * 0.12, a2 = 0.1 + Rw() * 0.06;
    const arr = new Float32Array(N);
    for (let q = 0; q < N; q++) {
      const hw = widthAt(t, q) / 2, room2 = Math.max(0, hw - R.clear - 0.5);
      const v = (c * hw + (a1 * Math.sin((q / l1) * 6.283 + p1) + a2 * Math.sin((q / l2) * 6.283 + p2)) * hw) * smooth(ENDS - 8, ENDS + 3, Math.min(q, t.length - q));
      arr[q] = clamp(v, -room2, room2);
    }
    return arr;
  });
  t.wayAt = (k, q) => { const A = t.ways[k] ?? t.ways[0], f = clamp(q, 0, A.length - 1), i = Math.min(A.length - 2, Math.floor(f)); return lerp(A[i], A[i + 1], f - i); };
  // the cross-axle holes of the 'holes' sections: under alternate wheel tracks of every way, 4.4 m
  // apart ({ s, lat, depth }; the bake digs them, tests read them)
  t.holes = [];
  for (const c of t.sections) if (c.type === 'holes') for (let k = 0; k < t.ways.length; k++) {
    for (let j = 0, q = c.s0 + 2 + k * 1.3; q < c.s1 - 2; j++, q += 4.4) t.holes.push({ s: q, lat: t.wayAt(k, q) + ((j + k) % 2 ? 0.85 : -0.85), depth: R.holes });
  }
  const p0 = pathPoint(t, 1.5);
  t.start = { s: 1.5, x: p0.x, z: p0.z, yaw: Math.atan2(-p0.tx, -p0.tz) };
  // a set-piece trail (Widowmaker Falls): its own sculpted ground (baked below) and named obstacles;
  // no ways are laid out: t.ways is replaced by the scout's line through the finished rock
  // (generateRocks), one way, for the autopilot, the tests and the recovery-point scan
  if (t.pieces === 'widowmaker') {
    t.pieceList = WM_PIECES;
    t.ground = widowmakerGround(t, (q) => widthAt(t, q) / 2);
    t.ways = [new Float32Array(N)];
    t.holes = [];
  }
}
// the corridor's cross slope at arc length s
const xsAt = (t, s) => { const P = t.pts; let i = 1; while (i < P.length - 1 && P[i].s < s) i++; return lerp(P[i - 1].xs, P[i].xs, clamp((s - P[i - 1].s) / Math.max(1e-6, P[i].s - P[i - 1].s), 0, 1)); };
// corridor width at arc length s (pts carry w every ~2 m)
export const widthAt = (t, s) => {
  const P = t.pts;
  if (P[0].w === undefined) return t.width;
  let i = 1; while (i < P.length - 1 && P[i].s < s) i++;
  const a = P[i - 1], b = P[i];
  return lerp(a.w, b.w, clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1));
};
// ledge bands of a section: [{ s (front face on the centre line), depth }]
const bandsOf = (sec) => {
  if (sec.type !== 'ledges') return [];
  const n = Math.max(1, sec.n), span = sec.s1 - sec.s0, step = span / n, out = [];
  for (let i = 0; i < n; i++) out.push({ s: sec.s0 + step * (i + 0.5) - 1.7, depth: 3.4 });
  return out;
};

// the sections' own ground (heightfield): the off-camber lean and the cross-axle holes
function sectionGround(t, s, lat, x, z) {
  let dh = 0;
  for (const c of t.sections) {
    if (s < c.s0 - 6 || s > c.s1 + 6) continue;
    if (c.type === 'camber') {
      // the whole corridor leans (alternate sections lean opposite ways), eased in and out over 6 m
      const sg = c.index % 2 ? 1 : -1, along = smooth(c.s0 - 4, c.s0 + 4, s) * smooth(c.s1 + 4, c.s1 - 4, s);
      dh += sg * clamp(lat, -widthAt(t, s) / 2 - 2, widthAt(t, s) / 2 + 2) * Math.tan((t.rating.camber * Math.PI) / 180) * along;
    }
    if (c.type === 'holes') {
      const d = t.rating.holes;
      for (const h of t.holes) if (Math.abs(s - h.s) < 1.2) dh -= h.depth * bump(Math.hypot(s - h.s, lat - h.lat), 1.0);
      // and scattered ones across the width
      dh += potholes(x, z, 4, 0.45, d * 0.8, 0.95, t.index * 13 + 5) * smooth(c.s0 - 2, c.s0 + 2, s) * smooth(c.s1 + 2, c.s1 - 2, s);
    }
  }
  return dh;
}
// 0 from just before a ledge band to just past it, 1 elsewhere (micro-relief keeps off the steps)
function ledgeFade(t, s) {
  let f = 1;
  for (const c of t.sections) if (c.type === 'ledges' && s > c.s0 - 4 && s < c.s1 + 4) for (const b of bandsOf(c)) {
    f = Math.min(f, 1 - smooth(b.s - 2.8, b.s - 1.8, s) * smooth(b.s + b.depth + 1.6, b.s + b.depth + 0.6, s));
  }
  return f;
}

export const ROADS = [];
ROAD_DEFS.forEach((d) => ROADS.push(buildPath(d, 'road')));
export const TRAILS = TRAIL_DEFS.map((d, i) => { const t = buildPath(d, 'trail'); t.index = i; return t; });
const PATHS = [...ROADS, ...TRAILS];

// ---------- baked grid ----------
const grid = makeGrid(SIZE, RES);
const { N1, CELL } = grid;
export const { GRID, heightAt, visualHeightAt, materialAt } = grid;
// facing the green Pinyon Two-Track's mouth, down the spoke that leads to it (the trailhead spawn faces
// the easy trail: a first drive straight ahead goes there, not into a harder trail's gate; it faced
// due north before, straight at Granite Steps' blue gate 70 m out)
const GREEN0 = pathPoint(TRAILS.find((t) => t.diff === 'green'), 0);
export const SPAWN = { x: 0, z: 0, yaw: +Math.atan2(-GREEN0.x, -GREEN0.z).toFixed(4) };

function bake() {
  // spatial hash of path segments
  const B = 16, nb = Math.ceil(SIZE / B);
  const bins = Array.from({ length: nb * nb }, () => []);
  PATHS.forEach((p, pi) => {
    for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], b = p.pts[i];
      const reach = Math.max(a.w ?? p.width, b.w ?? p.width) / 2 + Math.max(a.sh ?? p.shoulder, b.sh ?? p.shoulder) + 1;
      const x0 = Math.floor((Math.min(a.x, b.x) - reach + SIZE / 2) / B), x1 = Math.floor((Math.max(a.x, b.x) + reach + SIZE / 2) / B);
      const z0 = Math.floor((Math.min(a.z, b.z) - reach + SIZE / 2) / B), z1 = Math.floor((Math.max(a.z, b.z) + reach + SIZE / 2) / B);
      for (let bx = Math.max(0, x0); bx <= Math.min(nb - 1, x1); bx++) for (let bz = Math.max(0, z0); bz <= Math.min(nb - 1, z1); bz++) bins[bx * nb + bz].push([pi, i]);
    }
  });
  for (let ix = 0; ix <= RES; ix++) {
    const x = -SIZE / 2 + ix * CELL;
    for (let iz = 0; iz <= RES; iz++) {
      const z = -SIZE / 2 + iz * CELL;
      const idx = ix * N1 + iz;
      let h = baseHeight(x, z) + lumps(x, z, 0.14); // rolling bumps all over the open ground
      // trailhead parking lot
      const dTH = Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z);
      const wTH = 1 - smooth(TRAILHEAD.r, TRAILHEAD.r + 10, dTH);
      h = lerp(h, 1 + fbm(x * 0.2, z * 0.2, 2) * 0.08, wTH);
      // nearest path
      const bin = bins[Math.floor((x + SIZE / 2) / B) * nb + Math.floor((z + SIZE / 2) / B)] || [];
      let best = null;
      const perPath = new Map(); // nearest segment of every path in reach
      for (const [pi, i] of bin) {
        const p = PATHS[pi], a = p.pts[i - 1], b = p.pts[i];
        const ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
        const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / L2, 0, 1);
        const px = a.x + ex * t, pz = a.z + ez * t;
        const d = Math.hypot(x - px, z - pz);
        const hw = (a.w !== undefined ? lerp(a.w, b.w, t) : p.width) / 2, sh = a.sh !== undefined ? lerp(a.sh, b.sh, t) : p.shoulder;
        if (d > hw + sh) continue;
        const prev = perPath.get(pi);
        if (!prev || d < prev.d) {
          const L = Math.sqrt(L2);
          const lat = ((x - a.x) * -ez + (z - a.z) * ex) / L;
          perPath.set(pi, { d, pi, lat, hw, sh, xs: a.xs !== undefined ? lerp(a.xs, b.xs, t) : 0, s: lerp(a.s, b.s, t), ph: lerp(a.h, b.h, t), g: (b.h - a.h) / Math.max(1e-6, b.s - a.s), score: d - (p.kind === 'road' ? 1.5 : 0) });
        }
      }
      for (const c of perPath.values()) if (!best || c.score < best.score) best = c; // roads win the surface type
      let mat;
      const slope = Math.hypot(baseHeight(x + 1, z) - baseHeight(x - 1, z), baseHeight(x, z + 1) - baseHeight(x, z - 1)) / 2;
      const n = fbm(x * 0.08 + 9, z * 0.08 - 4, 3);
      mat = slope > 0.75 ? MAT.ROCK : slope > 0.45 ? (n > -0.1 ? MAT.ROCK : MAT.GRAVEL) : n > 0.1 ? MAT.DIRT : MAT.GRASS;
      if (Math.max(Math.abs(x), Math.abs(z)) > EDGE - 10) mat = n > 0 ? MAT.ROCK : MAT.GRAVEL;
      let pathId = -1, sink = 0, vRut = 0;
      if (best) {
        const p = PATHS[best.pi];
        const hw = best.hw;
        // blend every path in reach, weighted by how far inside it we are, so road/trail
        // junctions meet smoothly instead of forming a hump or ditch
        let num = 0, den = 0, W = 0;
        for (const c of perPath.values()) {
          const q = PATHS[c.pi], qhw = c.hw;
          const w = 1 - smooth(qhw, qhw + c.sh, c.d);
          if (w <= 0) continue;
          let surf = c.ph;
          if (q.kind === 'road') {
            surf -= Math.min(1, c.d / qhw) ** 2 * 0.12; // crown
            // graded, not billiard-flat: a gentle washboard along the road, soft lumps, shallow potholes
            surf += 0.022 * Math.sin(c.s * 2.24) * (0.6 + 0.4 * fbm(x * 0.05, z * 0.05, 2) * 2) + lumps(x, z, 0.03) + potholes(x, z, 10, 0.3, 0.08, 1.2, 3);
          } else {
            // rough tread, eased in away from the trail ends (micro-relief fades out in front of and
            // over a ledge band, so its steps hold)
            const ends = smooth(0, 12, Math.min(c.s, q.length - c.s)) * ledgeFade(q, c.s);
            const rough = { green: 0.24, blue: 0.28, black: 0.3, dblack: 0.34 }[q.diff];
            // steep pitches get smoother rock: small steps on a 35% grade act like ledges
            // (a set-piece trail sculpts its own ground: the generic relief stays as a lighter texture)
            const steep = 1 - 0.55 * smooth(0.15, 0.35, Math.abs(c.g)), pk = q.ground ? 0.45 : 1;
            surf += fbm(x * 0.45, z * 0.45, 2) * rough * steep * ends * pk;
            const rl = RELIEF[q.diff], inMud = q.mud && c.s / q.length > q.mud[0] - 0.02 && c.s / q.length < q.mud[1] + 0.02;
            surf += lumps(x, z, rl.lumps) * steep * ends * pk;
            if (rl.ruts && !inMud) surf -= rl.ruts * (0.65 + 0.7 * fbm(x * 0.11 - 4, z * 0.11 + 8, 2)) * (bump(Math.abs(c.lat - 0.82), 0.62) + bump(Math.abs(c.lat + 0.82), 0.62)) * ends * (1 - smooth(q.width / 2, q.width / 2 + 2, qhw));
            surf += potholes(x, z, rl.holes[0], rl.holes[1], rl.holes[2], rl.holes[3], c.pi * 17) * ends * pk;
            surf += clamp(c.lat, -qhw - c.sh, qhw + c.sh) * c.xs;
            surf += sectionGround(q, c.s, c.lat, x, z);
            if (q.ground) surf += q.ground.at(c.s, c.lat, x, z) * smooth(0, 10, Math.min(c.s, q.length - c.s));
          }
          const ww = w * w * (q.kind === 'road' ? 2 : 1);
          num += surf * ww; den += ww; W = Math.max(W, w);
        }
        if (den > 0) h = lerp(h, num / den, W);
        const w = W;
        if (best.d < hw + 0.5) {
          pathId = best.pi;
          if (p.kind === 'road') mat = MAT.ROAD;
          else {
            const f = best.s / p.length;
            if (p.mud && f > p.mud[0] && f < p.mud[1]) {
              // the bog's floor is uneven: soft holes and firmer humps under a flat-looking surface,
              // the same depth across the whole width (no shallow way round)
              const depth = (p.mudSink ?? 0.5) * (1 + 0.4 * fbm(x * 0.16 + 3, z * 0.16 - 7, 2));
              const ease = smooth(p.mud[0], p.mud[0] + 0.02, f) * smooth(p.mud[1], p.mud[1] - 0.02, f);
              mat = MAT.MUD; sink = depth * smooth(hw + 0.5, hw - 1, best.d) * (0.35 + 0.65 * ease); h -= sink;
              // churned wheel ruts along each way: grooves you can see (40% of their depth shows)
              const k = 0.6 + 0.8 * clamp(fbm(x * 0.13 + 1, z * 0.13 + 5, 2) + 0.5, 0, 1);
              let ruts = 0;
              for (let wk = 0; wk < p.ways.length; wk++) { const o = p.wayAt(wk, best.s); ruts = Math.max(ruts, bump(Math.abs(best.lat - o - 0.85), 0.7) + bump(Math.abs(best.lat - o + 0.85), 0.7)); }
              h -= MUD_RUTS * k * ease * ruts - 0.04 * ease * bump(Math.abs(best.lat), 0.6);
              vRut = MUD_RUTS * k * ease * ruts * 0.4;
              GRID.tone[idx] = Math.round(clamp(ruts * k * 0.8 * ease, 0, 1) * 255);
            } else {
              mat = p.diff === 'green' ? (n > 0.35 ? MAT.DIRT : MAT.ROCK) : (n > 0.45 ? MAT.DIRT : MAT.ROCK); // mostly bare rock
              if (p.sectionAt(best.s)?.type === 'slab') mat = MAT.ROCK;
            }
          }
        } else if (w > 0.3 && mat === MAT.GRASS) mat = MAT.DIRT;
      }
      if (wTH > 0.5) mat = MAT.ROAD;
      GRID.h[idx] = h; GRID.vis[idx] = h + sink + vRut; GRID.mat[idx] = mat; GRID.path[idx] = pathId;
    }
  }
}
bake();

function onAnyPath(x, z, margin) {
  for (const p of PATHS) for (let i = 0; i < p.pts.length; i += 2) {
    if (Math.hypot(p.pts[i].x - x, p.pts[i].z - z) < (p.pts[i].w ?? p.width) / 2 + margin) return true;
  }
  return Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < TRAILHEAD.r + margin;
}
const onRoad = (() => { const idx = treadIndex(ROADS); return (x, z, m) => idx(x, z, m, null) || Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < TRAILHEAD.r + m; })();
// the trail markers' spots (src/trail_marks.js, as the view places them): rocks keep off them
export const MARKER_SPOTS = (() => { const others = treadIndex(PATHS); return TRAILS.map((t) => markerSpots(t, { others: (x, z, m) => others(x, z, m, t) })); })();

// ---------- rocks ----------
// Every trail's corridor is a field of fixed rock at its rating, across its whole width:
//   tall boulders (kind 'block', not driven over) fill the ground between the ways (t.ways), so there
//   is no clean way round; the ways stay clear of them, `clear` m either side, and wander, cross and
//   part, so there are always several ways through, all at the rating;
//   crawl-over rocks (kind 'crawl', rounded, top within the rating's `crawl` range) sit in the ways'
//   wheel tracks and wherever a boulder doesn't: no way through is free of them;
//   the sections add ledge bands (pieces tagged `ledge` with `crux` { kind: 'ledge', rise }), V-notches
//   ('notch'), kickers under the high wheels of a camber ('kicker');
//   edge boulders ('edge') mark the corridor; embedded rock (relief) covers the tread.
// Every rock that matters carries `crux` { trail, kind, ... }.
export function generateRocks() {
  const R = rng(1337);
  const { rocks, shape, put, boulder, reach, ledge } = rockKit(R, heightAt);
  const tag = (o) => Object.assign(rocks[rocks.length - 1], o);
  const at = (t, s, lat) => { const p = pathPoint(t, s); return { p, x: p.x - p.tz * lat, z: p.z + p.tx * lat, nx: -p.tz, nz: p.tx }; };
  // step heights shrink on steep pitches: a rigid tyre that walks up a 0.6 m step on the flat can't
  // on a 40% grade (test/ledgegrade.mjs: the Cruiser walks 0.7 m on the flat, 0.6 at 20%, 0.5 at 30%)
  const grade = (t, s) => { let g = 0; for (let q = -3; q < 3; q += 0.5) g = Math.max(g, Math.abs(pathPoint(t, s + q + 0.5).h - pathPoint(t, s + q).h) / 0.5); return g; };
  const stepCap = (g) => (g < 0.2 ? 0.62 : g < 0.3 ? lerp(0.62, 0.48, (g - 0.2) / 0.1) : g < 0.38 ? lerp(0.48, 0.26, (g - 0.3) / 0.08) : 0.22);
  // every trail rock remembers where along its trail it was placed, so one that lands in another
  // trail's corridor, or in another part of its own trail that passes close by, is dropped
  let cur = null;
  const putO = (...a) => { put(...a); rocks[rocks.length - 1]._o = cur; };
  const ledgeO = (...a) => { ledge(...a); rocks[rocks.length - 1]._o = cur; };

  for (const t of TRAILS) {
    const RT = t.rating, hwAt = (s) => widthAt(t, s) / 2;
    // a set-piece trail lays its own rock (src/maps/widowmaker.js), from its own random stream
    if (t.pieces === 'widowmaker') { for (const r of widowmakerRocks(t, heightAt, hwAt)) rocks.push(r); continue; }
    const ctag = (o) => tag({ crux: { trail: t.name, ...o } });
    const secAt = (s) => t.sectionAt(s);
    const bands = t.sections.flatMap(bandsOf);
    const nearBand = (s, m) => bands.some((b) => s > b.s - m && s < b.s + b.depth + m);
    const inBog = (s) => t.mud && s / t.length > t.mud[0] - 0.02 && s / t.length < t.mud[1] + 0.02;
    // the ways as world points every 0.5 m (a bend's inside packs them closer than their arc length)
    const wayPts = t.ways.map((_, k) => { const out = []; for (let q = 0; q <= t.length; q += 0.5) { const p = pathPoint(t, q), o = t.wayAt(k, q); out.push([p.x - p.tz * o, p.z + p.tx * o]); } return out; });
    const nearWay = (x, z, s, r) => {
      const i0 = Math.max(0, Math.floor((s - 12) * 2)), i1 = Math.ceil((s + 12) * 2);
      for (const W of wayPts) for (let i = i0; i <= Math.min(i1, W.length - 1); i++) if (Math.hypot(W[i][0] - x, W[i][1] - z) < RT.clear + r) return true;
      return false;
    };
    // within `r` + 0.5 m of a way's middle line (the diffs' path)
    const nearWayMid = (x, z, s, r, skip = -1) => {
      const i0 = Math.max(0, Math.floor((s - 8) * 2)), i1 = Math.ceil((s + 8) * 2);
      for (let k = 0; k < wayPts.length; k++) { if (k === skip) continue; const W = wayPts[k]; for (let i = i0; i <= Math.min(i1, W.length - 1); i++) if (Math.hypot(W[i][0] - x, W[i][1] - z) < r + 0.5) return true; }
      return false;
    };
    // ---- the boulder field: a jittered 2 x 2 m lattice over the corridor (and a metre past its edges) ----
    for (let s = ENDS - 2; s < t.length - ENDS + 2; s += 2.1) {
      if (inBog(s)) continue;
      const hw = hwAt(s), sec = secAt(s), dense = sec?.type === 'garden' ? 1.25 : sec?.type === 'camber' || sec?.type === 'slab' ? 0.75 : 1;
      for (let lat0 = -hw - 1; lat0 <= hw + 1; lat0 += 2.0) {
        const ss = s + (R() - 0.5) * 1.6, lat = lat0 + (R() - 0.5) * 1.4;
        if (nearBand(ss, 2.2)) { R(); R(); continue; }
        cur = [t, ss];
        const q = at(t, ss, lat);
        const r = shape(lerp(RT.block[0], RT.block[1], R()), 0.95, 0.3, lerp(RT.blockTop[0], RT.blockTop[1], R()));
        let rr = 0; for (let j = 0; j < r.pts.length; j += 3) rr = Math.max(rr, Math.hypot(r.pts[j], r.pts[j + 2])); // (its reach any way round)
        if (R() < RT.pBlock * dense && !nearWay(q.x, q.z, ss, rr + 0.1) && Math.abs(lat) < hw + 1.2) {
          putO(r, q.x, q.z, true); ctag({ kind: 'block', s: ss, lat });
        } else if (R() < Math.min(0.9, RT.fill * (dense > 1 ? 1.2 : 1)) && Math.abs(lat) < hw - 0.3) {
          // a crawl-over rock where no boulder stands: no way through is a clean one (but none on a
          // way's middle, where the axles' diffs pass between the tyres: the ways are crawled on the
          // tyres, not dragged over on the diffs)
          const top = lerp(RT.crawl[0], RT.crawl[1], R()), c = shape(0.55 + R() * 0.45, 0.8, 0.35, top);
          let cr = 0; for (let j = 0; j < c.pts.length; j += 3) cr = Math.max(cr, Math.hypot(c.pts[j], c.pts[j + 2]));
          if (!nearWayMid(q.x, q.z, ss, cr)) { putO(c, q.x, q.z, true); ctag({ kind: 'crawl', s: ss, lat, top }); }
        }
      }
    }
    // ---- crawl rocks in the ways' wheel tracks ----
    for (let k = 0; k < t.ways.length; k++) for (const sd of [-1, 1]) {
      for (let s = ENDS + 2 + k * 1.1 + (sd > 0 ? RT.crawlEvery / 2 : 0); s < t.length - ENDS; s += RT.crawlEvery * (0.75 + R() * 0.5)) {
        if (inBog(s) || nearBand(s, 2.2)) continue;
        // (under one tyre: 0.85-1.0 m off the way's middle, small enough to leave the diffs' path clear)
        const line = t.wayAt(k, s), lat = line + sd * (0.85 + R() * 0.15), q = at(t, s, lat);
        cur = [t, s];
        const top = lerp(RT.crawl[0], RT.crawl[1], R()), c = shape(0.4 + R() * 0.25, 0.8, 0.35, top);
        // (where two ways run close, one's wheel rocks would sit on the other's middle: left out there)
        let cr = 0; for (let j = 0; j < c.pts.length; j += 3) cr = Math.max(cr, Math.hypot(c.pts[j], c.pts[j + 2]));
        if (nearWayMid(q.x, q.z, s, cr, k)) continue;
        putO(c, q.x, q.z, true); ctag({ kind: 'crawl', s, lat, top, way: k });
      }
    }
    // ---- sections ----
    for (const c of t.sections) {
      if (c.type === 'ledges') for (const b of bandsOf(c)) {
        // a natural ledge band across the whole width (and past it: big rocks lock the ends), broken
        // into pieces 2.4-3.8 m wide, each its own rise within the rating, the faces a little
        // staggered and skewed: you pick where to put the wheels
        const sMid = b.s + b.depth / 2, q0 = at(t, sMid, 0), hw = hwAt(sMid) + 1.6, g = grade(t, sMid), rotY = Math.atan2(q0.p.tx, q0.p.tz);
        cur = [t, sMid];
        for (let lo = -hw; lo < hw - 0.2;) {
          const wd = Math.min(2.4 + R() * 1.4, hw - lo), mid = lo + wd / 2, ds = (R() - 0.5) * 0.9;
          const rise = Math.min(lerp(RT.ledge[0], RT.ledge[1], R()), stepCap(g));
          const q = at(t, sMid + ds, mid);
          ledgeO(q.x, q.z, rotY + (R() - 0.5) * 0.22, wd + 0.35, b.depth, rise, -xsAt(t, sMid)); // (neighbours overlap: no gap to wedge in)
          tag({ hw: (wd + 0.35) / 2, hd: b.depth / 2 });
          ctag({ kind: 'ledge', s: sMid + ds, lat: mid, rise });
          lo += wd;
        }
        for (const sd of [-1, 1]) {
          const r = shape(1.2 + R() * 0.4, 0.95), q = at(t, sMid, sd * (hw + 0.6 + reach(r, -q0.nx * sd, -q0.nz * sd) * 0.6));
          putO(r, q.x, q.z, true); ctag({ kind: 'edge', s: sMid, lat: sd * hw }); // (past the corridor's edge)
        }
      }
      if (c.type === 'camber') {
        // low rocks under the high side's wheels on every way
        const sg = c.index % 2 ? 1 : -1;
        for (let k = 0; k < t.ways.length; k++) for (let s = c.s0 + 3 + k * 1.7; s < c.s1 - 2; s += 5 * (0.85 + R() * 0.3)) {
          const lat = t.wayAt(k, s) + sg * 0.85, q = at(t, s, lat);
          cur = [t, s];
          putO(shape(0.75 + R() * 0.35, 0.7, 0.45, RT.crawl[0] * (0.85 + R() * 0.2)), q.x, q.z, true); ctag({ kind: 'kicker', s, lat });
        }
      }
      if (c.type === 'notches' && RT.notch) {
        // V-notches on every way: two sloping rocks either side of the line, the tyres ride their
        // flanks while the diffs thread the gap
        for (let k = 0; k < t.ways.length; k++) for (let s = c.s0 + 3 + k * 2; s < c.s1 - 2; s += 6 * (0.85 + R() * 0.3)) {
          const line = t.wayAt(k, s), q = at(t, s, 0), sz = 1.1 + R() * 0.35;
          cur = [t, s];
          for (const sd of [1, -1]) {
            const r = shape(sz, 0.55, 0.3, RT.notch * (0.9 + R() * 0.1)), cc = line + sd * (0.5 + reach(r, -q.nx * sd, -q.nz * sd));
            putO(r, q.p.x + q.nx * cc, q.p.z + q.nz * cc, true); ctag({ kind: 'notch', s, lat: cc });
          }
        }
      }
    }
    // ---- corridor edges: boulders just outside the drivable width mark it (not a wall) ----
    for (let s = 7; s < t.length - 6; s += 3.2 + R() * 2.6) {
      if (inBog(s)) continue;
      const sd = R() < 0.5 ? -1 : 1, q = at(t, s, 0), hw = hwAt(s), r = shape(0.6 + R() * 1.0, 0.85, 0.35, 0.95); // (no taller than 0.95 m: a winch line from the ways passes over them)
      cur = [t, s];
      const c = sd * (hw + 0.5 + reach(r, -q.nx * sd, -q.nz * sd) * (0.9 + R() * 0.3));
      putO(r, q.p.x + q.nx * c, q.p.z + q.nz * c, true); ctag({ kind: 'edge', s, lat: c });
    }
  }
  // drop: rocks in another trail's corridor or another part of their own trail; rocks on a road or
  // the trailhead lot; rocks on a trail marker's spot (it stays in view)
  const spots = MARKER_SPOTS.flat();
  for (let i = rocks.length - 1; i >= 0; i--) {
    const r = rocks[i], o = r._o;
    delete r._o;
    if (!o) continue;
    const [t0, s0] = o, rad = r.ledge ? 0 : 0.3;
    let rr = 0; for (let j = 0; j < r.pts.length; j += 3) rr = Math.max(rr, Math.hypot(r.pts[j], r.pts[j + 2]));
    if (TRAILS.some((t) => t.pts.some((p) => (t !== t0 || Math.abs(p.s - s0) > 25) && Math.hypot(p.x - r.x, p.z - r.z) < p.w / 2 + rad))
      || onRoad(r.x, r.z, r.ledge ? 0.2 : rr * 0.8 + 0.6)
      // (a set piece's rock only where it would bury the post itself: its edge rock stays, so the
      // corridor's edges are no cleaner than its middle)
      || spots.some((sp) => Math.abs(sp.x - r.x) < rr + 0.6 && Math.abs(sp.z - r.z) < rr + 0.6 && Math.hypot(sp.x - r.x, sp.z - r.z) < (r.crux?.piece ? rr * 0.6 + 0.25 : rr * 0.85 + 0.5))) rocks.splice(i, 1);
  }
  // scattered boulders off the paths
  for (let i = 0; i < 520; i++) {
    const x = (R() * 2 - 1) * (EDGE - 25), z = (R() * 2 - 1) * (EDGE - 25);
    if (onAnyPath(x, z, 3)) continue;
    boulder(x, z, 0.5 + Math.pow(R(), 2) * 2.4, 0.8);
  }

  // ---- ground relief: embedded rocks across the tread and rubble beside it, by rating (RELIEF);
  // own random stream ----
  const E = rockKit(rng(4711), heightAt), R2 = rng(4712);
  const ledges = rocks.filter((r) => r.ledge);
  // in front of / on a ledge (its footprint grown by 1.8 m along, 1 m across): keep the steps as designed
  const nearLedge = (x, z) => ledges.some((r) => {
    const dx = x - r.x, dz = z - r.z; if (dx * dx + dz * dz > 100) return false;
    const c = Math.cos(r.rotY), s = Math.sin(r.rotY), px = dx * c - dz * s, pz = dx * s + dz * c;
    return Math.abs(px) < r.hw + 1 && Math.abs(pz) < r.hd + 1.8;
  });
  for (const t of TRAILS) {
    const rl = RELIEF[t.diff], e = rl.embed;
    const mud = (s) => t.mud && s / t.length > t.mud[0] - 0.03 && s / t.length < t.mud[1] + 0.03;
    // (a set-piece trail's tread rock is its own: only the rubble beside it comes from here)
    if (!t.pieces) for (let s = 8; s < t.length - 6; s += e.every * (0.6 + R2() * 0.8) * Math.sqrt(t.width / widthAt(t, s))) {
      if (mud(s)) continue;
      const p = pathPoint(t, s), hw = widthAt(t, s) / 2, way = t.wayAt(Math.floor(R2() * 3), s);
      const lat = R2() < 0.5 ? way + (R2() < 0.5 ? -1 : 1) * (0.8 + (R2() - 0.5) * 0.6) : (R2() * 2 - 1) * (hw - 0.4);
      const x = p.x - p.tz * lat, z = p.z + p.tx * lat;
      if (nearLedge(x, z) || onRoad(x, z, 0.5)) continue;
      const k = R2();
      E.embedded(x, z, lerp(e.size[0], e.size[1], k), lerp(e.proud[0], e.proud[1], 0.3 * R2() + 0.7 * k));
    }
    // slabs: ribs of embedded rock across the bare rock
    for (const c of t.sections) if (c.type === 'slab') for (let s = c.s0 + 2; s < c.s1 - 1; s += 1.6 + R2() * 0.8) {
      const p = pathPoint(t, s), hw = widthAt(t, s) / 2;
      for (let lat = -hw + 0.4 + R2() * 0.6; lat < hw - 0.3; lat += 0.75 + R2() * 0.3) {
        const x = p.x - p.tz * lat, z = p.z + p.tx * lat;
        if (!onRoad(x, z, 0.5)) E.embedded(x, z, 0.5 + R2() * 0.3, t.rating.crawl[0] * (0.85 + R2() * 0.35)); // (ribs at the rating's crawl height)
      }
    }
    for (let s = 6; s < t.length - 4; s += rl.rubble * (0.6 + R2() * 0.8)) {
      if (mud(s)) continue;
      const p = pathPoint(t, s), lat = (R2() < 0.5 ? -1 : 1) * (widthAt(t, s) / 2 + 0.7 + R2() * 3.2);
      const x = p.x - p.tz * lat, z = p.z + p.tx * lat;
      if (onAnyPath(x, z, 0.5)) continue;
      E.embedded(x, z, 0.4 + R2() * 0.7, 0.08 + R2() * 0.17);
    }
  }
  for (const r of E.rocks) rocks.push(r);
  // set-piece trails: the scout's line through the finished rock becomes the trail's one way
  for (const t of TRAILS) if (t.pieces) scoutWay(t, rocks);
  return rocks;
}
// (rocks inside the corridor: their reach, crown and climb; a rock without a builder's `climb` is
// rated by its crown, rounded relief eased)
function scoutWay(t, rocks) {
  const hw = (s) => widthAt(t, s) / 2, box = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of t.pts) { box[0] = Math.min(box[0], p.x); box[1] = Math.max(box[1], p.x); box[2] = Math.min(box[2], p.z); box[3] = Math.max(box[3], p.z); }
  const near = [];
  for (const r of rocks) {
    if (r.x < box[0] - 12 || r.x > box[1] + 12 || r.z < box[2] - 12 || r.z > box[3] + 12) continue;
    const st = rockStats(r, heightAt);
    near.push({ ref: r, x: r.x, z: r.z, fp: rockFootprint(r, heightAt), climb: r.climb ?? (r.embed ? st.topH * 0.7 : st.topH * 0.85), block: r.block ?? (!r.embed && st.topH > 0.75) });
  }
  t.ways = [scoutRepair(t, near, { halfWidth: hw, heightAt, s0: 6, s1: t.length - 6 })];
}

export function generateTrees() {
  const R = rng(4242);
  const trees = [];
  for (let i = 0; i < 9000 && trees.length < 760; i++) {
    const x = (R() * 2 - 1) * (EDGE - 22), z = (R() * 2 - 1) * (EDGE - 22);
    const m = materialAt(x, z);
    if (m !== MAT.GRASS && m !== MAT.DIRT) continue;
    if (onAnyPath(x, z, 4)) continue;
    trees.push({ x, z, y: heightAt(x, z), s: 0.7 + R() * 0.8 });
  }
  return trees;
}
