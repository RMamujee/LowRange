// Brimfrost Valley: a snowbound mountain valley (2026-12). A frozen lake (Glasswater) fills the
// west, fed by a frozen creek (Silver Creek) coming down from the north; wind-combed ridges with
// deep drifts in their lee stand in the north-east, a knot of granite tors (the Frostback) in the
// south-east, a pine forest in the south-west. Plowed roads (packed snow, iced on the climbs, an
// ice road straight across the lake) link them all; four rated crawls where the snow and the ice
// are the challenge are timed through gates like the desert's.
//
// The ground has two heights (as the Trail Park's bogs do): GRID.h is the firm ground the physics
// heightfield collides with, GRID.vis the top of the snow lying on it. Deep snow is the snow
// medium of src/mud.js (terrain.snow, lazily built tiles): tyres sink into it, plough it and pack
// it into firmer, faster tracks. Packed snow (roads, lots, thin snow) and ice are plain surfaces
// (MAT.SNOW, MAT.ICE: MAT_INFO). Glazed rocks on the crawls are their own colliders (rock.ice:
// MAT.ICE where a tyre touches them, common.js buildTerrainPhysics).
//
// Built like Sunfall Basin (src/maps/desert.js): 2 m grid, graded paths, wide crawls
// (src/maps/widecrawl.js) and set pieces (src/maps/wide_setpieces.js). The view is src/snow/view.js.
import { MAT, MAT_INFO, fbm, clamp, smooth, lerp, rng, catmull, arcLength, pathPoint, makeGrid, rockKit, lumps, potholes } from './common.js';
import { RAMP, BACKDROP, SKY_BANDS } from '../gfx/palette.js';
import { setupWide, shapeAt, wideRocks, wideRelief, wideStep } from './widecrawl.js';
import { SP } from './wide_setpieces.js';

export const ID = 'snow';
export const NAME = 'Brimfrost Valley';
export const KIND = 'trails';
export const SIZE = 1200;          // metres, square, centred on the origin
export const RES = 600;            // 2 m cells

// ---------------------------------------------------------------- look
// The snow map's own ramps (applied when this module loads, before the ground tiles are made):
// cool grey granite, blue-grey boulders, a little dark earth where the wind scoured a bank.
// Snow and ice have their own tiles (gfx/pixeltex.js, palette RAMP.snow / RAMP.ice).
export const RAMPS = {
  rock:    [0xbdbfc4, 0x9d9fa6, 0x7c7f88, 0x5c5f69], // granite slab and cliffs
  boulder: [0xaeb0b8, 0x8e9099, 0x6e717b, 0x50535d], // boulders, a step bluer than the slab
  dirt:    [0xa8977f, 0x8c7b66, 0x6f604f, 0x524639], // scoured earth
  gravel:  [0xb2aba0, 0x948d82, 0x777066, 0x5a554d],
};
const MAT_COLORS = { [MAT.ROCK]: [0.62, 0.63, 0.66], [MAT.DIRT]: [0.55, 0.48, 0.4], [MAT.GRAVEL]: [0.58, 0.55, 0.51] };
Object.assign(RAMP, RAMPS);
for (const [m, c] of Object.entries(MAT_COLORS)) MAT_INFO[m].color = c;
// distant ranges: snowy blue-grey peaks
BACKDROP.splice(0, 3, 0xaebccc, 0xc6d1de, 0xd8e0ea);
// a pale, cold horizon stepping up into a clear winter blue
SKY_BANDS.splice(0, SKY_BANDS.length, 0xe2e8ef, 0xd6e1ec, 0xc1d6ea, 0xa6c8e6, 0x8ebbe2);
// [snow] Sky, haze and light, in one place (the day/night cycle hooks in here): the view
// (src/snow/view.js) reads fog range and colour (= the sky's horizon band), camera reach, a cool
// low sun, a pale sky light and a bright bounce off the snow
export const ATMOS = { fog: [200, 1050], haze: 0xe2e8ef, far: 2600, sun: 0xfff1e2, sunK: 0.9, sky: 0xe4edf8, bounce: 0xc9d3e0, snowfall: 1 };

// ---------------------------------------------------------------- landforms
const PI = Math.PI;
const S2 = SIZE / 2;
const edgeDist = (x, z) => Math.max(Math.abs(x), Math.abs(z)) * 0.72 + Math.hypot(x, z) * 0.28 * 0.98;
// the valley floor, rising gently to the north and steeply onto the mountains all round
function basin(x, z) {
  return 3.4 * fbm(x * 0.0031 - 2.3, z * 0.0031 + 1.1, 3) + 1.2 * fbm(x * 0.012 + 4, z * 0.012 - 7, 2) + 5 * smooth(-150, -520, z) + 11 * smooth(310, 560, edgeDist(x, z));
}
// the mountain wall all round (no invisible wall, no way off the world)
function rim(x, z) {
  const a = Math.atan2(z, x), e = edgeDist(x, z);
  const line = 560 + 18 * fbm(Math.cos(a) * 3 - 6, Math.sin(a) * 3 + 2, 3);
  return 10 * smooth(line - 80, line - 14, e) + 58 * smooth(line - 12, line + 10, e) + 30 * smooth(S2 - 22, S2 - 4, Math.max(Math.abs(x), Math.abs(z)));
}

// ---- Glasswater: the frozen lake ----
export const LAKE = { name: 'Glasswater', x: -300, z: 80, rx: 140, rz: 95, rot: 0.25, y: -3 };
export function lakeQ(x, z) {
  const c = Math.cos(LAKE.rot), s = Math.sin(LAKE.rot), dx = x - LAKE.x, dz = z - LAKE.z;
  const u = (dx * c + dz * s) / LAKE.rx, v = (-dx * s + dz * c) / LAKE.rz;
  return Math.hypot(u, v) + 0.05 * fbm(x * 0.02 + 3, z * 0.02, 2);
}

// ---- Silver Creek: a frozen creek from the north into the lake ----
const FN1 = RES + 1, FCELL = SIZE / RES;
function distanceField(lines, reach) {
  const d = new Float32Array(FN1 * FN1).fill(1e4), s = new Float32Array(FN1 * FN1), id = new Int8Array(FN1 * FN1).fill(-1);
  lines.forEach((ln, li) => {
    const pts = ln.pts, r = reach(ln);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
      const ix0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r + S2) / FCELL)), ix1 = Math.min(RES, Math.ceil((Math.max(a.x, b.x) + r + S2) / FCELL));
      const iz0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - r + S2) / FCELL)), iz1 = Math.min(RES, Math.ceil((Math.max(a.z, b.z) + r + S2) / FCELL));
      for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
        const x = -S2 + ix * FCELL, z = -S2 + iz * FCELL, k = ix * FN1 + iz;
        const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / L2, 0, 1), dd = Math.hypot(x - a.x - ex * t, z - a.z - ez * t);
        if (dd < d[k]) { d[k] = dd; s[k] = lerp(a.s, b.s, t); id[k] = li; }
      }
    }
  });
  const out = { d: 1e4, s: 0, id: -1 };
  return (x, z) => {
    const fx = clamp((x + S2) / FCELL, 0, RES - 1e-6), fz = clamp((z + S2) / FCELL, 0, RES - 1e-6);
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, k = ix * FN1 + iz;
    const w00 = (1 - tx) * (1 - tz), w10 = tx * (1 - tz), w01 = (1 - tx) * tz, w11 = tx * tz;
    out.d = d[k] * w00 + d[k + FN1] * w10 + d[k + 1] * w01 + d[k + FN1 + 1] * w11;
    out.s = s[k] * w00 + s[k + FN1] * w10 + s[k + 1] * w01 + s[k + FN1 + 1] * w11;
    out.id = id[Math.round(fx) * FN1 + Math.round(fz)];
    return out;
  };
}
// the creek's line (from the rim down to the lake), its floor half-width and depth below the land
export const CREEK = { name: 'Silver Creek', halfW: 6, depth: 2.4, bank: 7,
  pts: [[-40, -585], [-62, -500], [-92, -440], [-108, -395], [-100, -330], [-148, -255], [-140, -175], [-182, -108], [-206, -50], [-214, -6], [-232, 22]] };
{
  CREEK.pts = catmull(CREEK.pts, 2); CREEK.length = arcLength(CREEK.pts);
  // the creek floor: the land along the line less the creek's depth, never rising downstream,
  // easing onto the lake ice at the mouth
  let lo = Infinity;
  for (const p of CREEK.pts) {
    const land = basin(p.x, p.z) + rim(p.x, p.z);
    lo = Math.min(lo, land - CREEK.depth);
    p.f = lerp(lo, LAKE.y, smooth(CREEK.length - 70, CREEK.length - 8, p.s));
  }
}
const creekField = distanceField([CREEK], () => CREEK.halfW + CREEK.bank + 30);
function creekFloor(s) {
  const P = CREEK.pts; let i = 0;
  while (i < P.length - 2 && P[i + 1].s < s) i++;
  const a = P[i], b = P[i + 1];
  return lerp(a.f, b.f, clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1));
}

// ---- the Windcomb: wind-combed ridges in the north-east, deep drifts in their lee ----
export const WINDCOMB = { name: 'The Windcomb', x: 375, z: -300, rx: 175, rz: 160, spacing: 64, H: 7.5 };
const WIND = [Math.cos(-0.3), Math.sin(-0.3)]; // the wind blows towards +x, a little north: the lee faces east
function combMask(x, z) {
  const q = Math.hypot((x - WINDCOMB.x) / WINDCOMB.rx, (z - WINDCOMB.z) / WINDCOMB.rz) + 0.14 * fbm(x * 0.008 + 2, z * 0.008 - 6, 2);
  return smooth(1.0, 0.65, q);
}
// height above the floor and the lee (0..1: how sheltered from the wind: where the drift builds)
const combOut = { h: 0, lee: 0 };
function comb(x, z) {
  combOut.h = 0; combOut.lee = 0;
  const m = combMask(x, z);
  if (m <= 0) return combOut;
  const a = x * WIND[0] + z * WIND[1], c = -x * WIND[1] + z * WIND[0];
  const u = a + 14 * Math.sin(c * 0.013 + 0.8) + 8 * fbm(x * 0.01 + 1, z * 0.01 - 2, 2);
  const L = WINDCOMB.spacing, k = Math.floor(u / L), f = u - k * L;
  const H = WINDCOMB.H * (0.7 + 0.5 * fbm(c * 0.012 + k * 3.7, k * 1.9, 2)) * m;
  // a long windward face (36 m), a rounded crest, a steeper lee (14 m) with the drift below it
  const up = 36, top = 6, lee = 14;
  let prof = 0, sh = 0;
  if (f < up) prof = 0.5 - 0.5 * Math.cos((f / up) * PI);
  else if (f < up + top) prof = 1;
  else if (f < up + top + lee) { prof = 0.5 + 0.5 * Math.cos(((f - up - top) / lee) * PI); sh = 1; }
  else sh = smooth(L, up + top + lee, f); // the drift trails out downwind of the lee
  combOut.h = H * prof;
  combOut.lee = sh * m;
  return combOut;
}

// ---- the Frostback: a knot of granite tors in the south-east ----
export const TORS = [{ x: 318, z: 298, r: 58, h: 15 }, { x: 372, z: 352, r: 40, h: 11 }, { x: 300, z: 372, r: 34, h: 8 }, { x: 410, z: 270, r: 30, h: 7 }];
function tors(x, z) {
  let h = 0;
  for (const T of TORS) { const q = Math.hypot(x - T.x, z - T.z) / T.r; if (q < 1) h = Math.max(h, T.h * (1 - q * q) ** 1.3); }
  return h + (h > 0.5 ? 0.7 * fbm(x * 0.06 + 2, z * 0.06 - 3, 2) : 0);
}

// ---- the Pinewood: the forest in the south-west (trees, generateTrees) ----
export const PINEWOOD = { x: -260, z: 380, r: 230 };

// Raw landscape before the paths are graded into it. Also reports the natural surface.
const BH = { lake: 0, creek: 0, rock: 0, lee: 0 };
function baseHeight(x, z) {
  let h = basin(x, z);
  BH.lake = 0; BH.creek = 0; BH.rock = 0; BH.lee = 0;
  // the lake: dead flat ice, a soft shoreline
  const lq = lakeQ(x, z);
  h = lerp(h, LAKE.y, smooth(1.22, 0.97, lq));
  if (lq < 1.0) BH.lake = 1;
  // the Windcomb
  const cb = comb(x, z);
  h += cb.h; BH.lee = cb.lee;
  // the Frostback tors
  const tr = tors(x, z);
  if (tr > 0) { h += tr; BH.rock = Math.max(BH.rock, smooth(0.8, 3.0, tr)); }
  h += rim(x, z);
  // the creek: a flat floor cut into whatever stands there, banks up to the land
  {
    const n = creekField(x, z);
    if (n.id >= 0 && n.d < CREEK.halfW + CREEK.bank + 2) {
      const floor = creekFloor(n.s), lim = floor + Math.max(0, n.d - CREEK.halfW) * (CREEK.depth + 1) / CREEK.bank;
      if (lim < h) h = lim;
      if (n.d < CREEK.halfW + 0.5) BH.creek = 1;
    }
  }
  return h;
}

// ---------------------------------------------------------------- paths
export const TRAILHEAD = { name: 'Brimfrost Lodge', x: 60, z: 180, r: 26 };
// Plowed roads: packed snow, berms of plowed snow along the edges. `ice`: [s0, s1] stretches
// glazed with ice (the climbs); the Ice Road is plowed lake ice.
const ROAD_DEFS = [
  { name: 'Valley Loop', closed: true, width: 9, pts: [
    [60, 180], [150, 140], [215, 40], [205, -80], [120, -170], [10, -215], [-80, -195], [-140, -110], [-150, -10], [-120, 80],
    [-90, 170], [-60, 260], [-10, 330], [50, 300], [70, 240],
  ], ice: [[520, 590], [1180, 1240]] },
  { name: 'Ice Road', width: 10, iceRoad: true, pts: [[-150, -10], [-190, 8], [-240, 28], [-310, 45], [-385, 58], [-450, 72], [-500, 96], [-520, 140]] },
  { name: 'Creek Road', width: 8.5, pts: [[10, -215], [-10, -290], [-45, -360], [-70, -405]], ice: [[60, 120]] },
  { name: 'Ridge Road', width: 8.5, pts: [[205, -80], [290, -118], [370, -150], [455, -175]], ice: [[90, 150]] },
  { name: 'Crag Road', width: 8.5, pts: [[150, 140], [232, 182], [300, 205], [380, 228], [445, 262], [470, 320]], ice: [[180, 250]] },
  { name: 'Pinewood Road', width: 8.5, pts: [[-60, 260], [-140, 318], [-230, 345], [-320, 330], [-385, 285]] },
];
const X = (name, f, len = 16, o = {}) => ({ name, f, len, ...o });
const POTHOLES = { spacing: 3.8, pitch: 4.4 };
// Rated crawls (wide, src/maps/widecrawl.js). snow: the corridor's snow depth (m) over the rock;
// floor 'ice': the corridor floor is ice between the rocks (the frozen creek); glaze: the share of
// the trail's rocks (and of its bare slabs) glazed with ice.
const TRAIL_DEFS = [
  // Pinewood Drifts (green): through the forest in a foot of fresh snow: a buried rock garden,
  // drifted ledges and holes you can't see, a slow climb out to the loop
  { name: 'Pinewood Drifts', diff: 'green', width: 5.6, maxGrade: 0.17, snow: 0.28, snap: ['Pinewood Road', 'Valley Loop'],
    pts: [[-385, 285], [-410, 340], [-388, 400], [-330, 436], [-262, 452], [-196, 440], [-140, 410], [-96, 372], [-60, 340], [-20, 330]],
    cross: { k: 0.8, up: 0.1, down: 0.1, from: 2.4 },
    crawl: { base: [6, 6], cruxes: [
      X('Buried Garden', 'garden', 18), X('Drift Steps', 'ledges'), X('Snow Holes', 'holes', 16, { holes: POTHOLES }), X('Pine Bench', 'ledges', 14),
      X('Hidden Rocks', 'garden', 18), X('Lean Drift', 'camber+garden', 16), X('Stump Steps', 'ledges', 14), X('Windfall', 'garden', 18),
      X('Hollow', 'holes', 16, { holes: POTHOLES }), X('Last Pitch', 'ledges', 14),
    ] } },
  // Silver Creek Bed (blue): down the frozen creek between its banks: ice underfoot, frozen
  // falls (rock ledges glazed at the lip), boulder chokes, an off-camber bend
  { name: 'Silver Creek Bed', diff: 'blue', width: 5.4, maxGrade: 0.22, floor: 'ice', glaze: 0.25, snow: 0.08, wideShoulder: 2, snap: ['Creek Road', 'Ice Road'],
    pts: [[-70, -405], [-100, -380], [-100, -330], [-125, -292], [-148, -255], [-143, -215], [-140, -175], [-160, -140], [-182, -108], [-196, -78], [-206, -50], [-212, -20], [-212, 4]],
    cross: { k: 0.3, up: 0.1, down: 0.1, from: 2.4 },
    crawl: { base: [5.4, 5.4], cruxes: [
      X('Upper Falls', 'ledges', 14), X('Ice Chute', 'garden', 18), X('Glass Steps', 'ledges', 14), X('Boulder Choke', 'garden', 16),
      X('Bend Ice', 'camber+garden', 16), X('Second Falls', 'ledges', 14), X('Frozen Pools', 'holes', 16, { holes: POTHOLES }), X('Lower Falls', 'ledges', 14),
      X('Ice Garden', 'garden', 16), X('Mouth Steps', 'ledges', 12),
    ] } },
  // Windslab Traverse (black): over the Windcomb, through the deep drifts in each ridge's lee:
  // buried boulder gardens, wind slabs, cross-axle holes, off-camber lee faces
  { name: 'Windslab Traverse', diff: 'black', width: 5.4, maxGrade: 0.3, snow: 0.5, snap: ['Ridge Road', 'Ridge Road'],
    pts: [[300, -125], [288, -190], [296, -260], [322, -322], [365, -368], [418, -380], [462, -342], [478, -282], [470, -222], [455, -175]],
    cross: { k: 0.5, up: 0.12, down: 0.12, from: 2.4 },
    crawl: { base: [6, 6], cruxes: [
      X('Cornice Lip', 'ledges', 14), X('Drift Garden', 'garden', 18), X('Lee Camber', 'camber+ledges', 16), X('Windslab', 'slab', 18, { slab: { h: 0.8, up: 0.28, down: 0.3 } }),
      X('Buried Choke', 'garden', 18), X('Crest Holes', 'holes', 16, { holes: POTHOLES }), X('Comb Steps', 'ledges', 16), X('Second Cornice', 'camber+garden', 16),
      X('Drift Ledges', 'ledges', 14), X('Last Comb', 'garden', 16),
    ] } },
  // Icefall Stair (double black, set pieces): from the Crag Road over the Frostback tors: an iced
  // talus fan, a glazed slab, an ice-glazed staircase, a chockstone, frozen potholes, a frozen
  // crest, a twist on the far side
  { name: 'Icefall Stair', diff: 'dblack', width: 5.4, maxGrade: 0.32, glaze: 0.25, snow: 0.06, snap: ['Crag Road', 'Crag Road'],
    pts: [[235, 183], [255, 228], [278, 264], [298, 300], [304, 340], [318, 380], [352, 398], [386, 378], [396, 338], [408, 300], [440, 266]],
    cross: { k: 0.4, up: 0.12, down: 0.12, from: 2.4 },
    crawl: { base: [6, 6], ends: 10, start: 22, pieces: [
      SP('Iced Talus', 'field', 20, { style: 'angular', big: 0.14, slab: 0.25 }),
      SP('Glaze Slab', 'slab', 26, { rise: 2.4, gap: 12 }),
      SP('The Icefall', 'stairs', 20, { treads: 4, gap: 12 }),
      SP('Chockstone', 'choke', 22, { w: [4.6, 4.6], gap: 12 }),
      SP('Frozen Potholes', 'potholes', 22, { gap: 12 }),
      SP('Rime Crest', 'crest', 22, { gap: 12 }),
      SP('Tor Gate', 'tors', 24, { gap: 12 }),
      SP('Verglas Shelf', 'shelf', 22, { gap: 12 }),
      SP('Frost Twist', 'twist', 22, { gap: 12 }),
      SP('Last Drop', 'drop', 18, { gap: 12 }),
    ] } },
];

function buildPath(def, kind, prior) {
  const isRoad = kind === 'road';
  const closed = !!def.closed;
  const pts = catmull(def.pts, 2, closed);
  const L = arcLength(pts);
  const n = pts.length;
  const raw = pts.map((p) => baseHeight(p.x, p.z));
  const width = def.width ?? 5.5;
  const win = isRoad ? 10 : def.follow ? 2 : 4;
  const at = (i) => (closed ? raw[((i % n) + n) % n] : raw[clamp(i, 0, n - 1)]);
  let hs = raw.map((_, i) => { let a = 0; for (let k = -win; k <= win; k++) a += at(i + k); return a / (2 * win + 1); });
  // the ice road lies on the lake: level with the ice
  if (def.iceRoad) hs = hs.map((h, i) => lerp(h, LAKE.y, smooth(1.15, 0.95, lakeQ(pts[i].x, pts[i].z))));
  const maxG = def.maxGrade ?? (isRoad ? 0.11 : 0.3);
  const pinAt = (x, z) => {
    let best = 12, h = null;
    for (const q of prior) for (const p of q.pts) { const d = Math.hypot(p.x - x, p.z - z); if (d < best) { best = d; h = p.h; } }
    if (Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < TRAILHEAD.r + 6) h = TRAILHEAD.y;
    return h;
  };
  if (closed) {
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 1; i <= n; i++) { const j = i % n, k = i - 1, ds = 2; hs[j] = clamp(hs[j], hs[k] - maxG * ds, hs[k] + maxG * ds); }
      for (let i = n - 2; i >= -1; i--) { const j = (i + n) % n, k = (i + 1) % n, ds = 2; hs[j] = clamp(hs[j], hs[k] - maxG * ds, hs[k] + maxG * ds); }
    }
    pts.forEach((p, i) => { const w = smooth(TRAILHEAD.r + 40, TRAILHEAD.r, Math.hypot(p.x - TRAILHEAD.x, p.z - TRAILHEAD.z)); hs[i] = lerp(hs[i], TRAILHEAD.y, w); });
  } else {
    const r0 = pinAt(pts[0].x, pts[0].z), r1 = pinAt(pts[n - 1].x, pts[n - 1].z);
    const p0 = r0 !== null, p1 = r1 !== null;
    for (let pass = 0; pass < 14; pass++) {
      if (p0) hs[0] = r0; if (p1) hs[n - 1] = r1;
      for (let i = 1; i < (p1 ? n - 1 : n); i++) { const ds = pts[i].s - pts[i - 1].s; hs[i] = clamp(hs[i], hs[i - 1] - maxG * ds, hs[i - 1] + maxG * ds); }
      for (let i = n - 2; i >= (p0 ? 1 : 0); i--) { const ds = pts[i + 1].s - pts[i].s; hs[i] = clamp(hs[i], hs[i + 1] - maxG * ds, hs[i + 1] + maxG * ds); }
    }
    if (p0 || p1) {
      const h0 = hs[0], h1 = hs[n - 1];
      hs = hs.map((h, i) => { const s = pts[i].s; let v = h; if (p0) v = lerp(h0, v, smooth(0, 14, s)); if (p1) v = lerp(h1, v, smooth(0, 14, L - s)); return v; });
      for (let pass = 0; pass < 6; pass++) {
        for (let i = 1; i < n - 1; i++) { const ds = pts[i].s - pts[i - 1].s; hs[i] = clamp(hs[i], hs[i - 1] - maxG * ds, hs[i - 1] + maxG * ds); }
        for (let i = n - 2; i >= 1; i--) { const ds = pts[i + 1].s - pts[i].s; hs[i] = clamp(hs[i], hs[i + 1] - maxG * ds, hs[i + 1] + maxG * ds); }
      }
    }
  }
  pts.forEach((p, i) => { p.h = hs[i]; p.g = 0; p.nat = raw[i]; });
  for (let i = 1; i < n; i++) pts[i].g = (pts[i].h - pts[i - 1].h) / Math.max(1e-6, pts[i].s - pts[i - 1].s);
  return { ...def, kind, pts, length: L, width, shoulder: isRoad ? 7 : 4, graded: true, steps: null };
}
function stepCap(g) { return g < 0.2 ? 0.65 : g < 0.3 ? lerp(0.65, 0.48, (g - 0.2) / 0.1) : g < 0.38 ? lerp(0.48, 0.26, (g - 0.3) / 0.08) : 0.22; }

TRAILHEAD.y = basin(TRAILHEAD.x, TRAILHEAD.z) + 0.2;
export const ROADS = [];
for (const d of ROAD_DEFS) ROADS.push(buildPath(d, 'road', ROADS));
export const TRAILS = [];
for (const d of TRAIL_DEFS) {
  if (d.snap) d.snap.forEach((name, end) => {
    const r = ROADS.find((q) => q.name === name), i = end ? d.pts.length - 1 : 0;
    let b = null; for (const q of r.pts) { const dd = Math.hypot(q.x - d.pts[i][0], q.z - d.pts[i][1]); if (!b || dd < b.d) b = { d: dd, q }; }
    d.pts[i] = [b.q.x, b.q.z];
  });
  TRAILS.push(buildPath(d, 'trail', ROADS));
}
const WIDE_SHOULDER = 6;
for (const t of TRAILS) if (t.crawl) {
  t.crawl.pinch = [];
  for (const q of t.pts) {
    if (q.s < 20 || q.s > t.length - 20 || !ROADS.some((r) => r.pts.some((u) => Math.hypot(u.x - q.x, u.z - q.z) < r.width / 2 + 9))) continue;
    const last = t.crawl.pinch.at(-1);
    if (last && q.s - last[1] < 10) last[1] = q.s; else t.crawl.pinch.push([q.s, q.s]);
  }
  t.crawl.groundAt = baseHeight;
  setupWide(t, t.crawl); t.endShoulder = t.shoulder; t.shoulder = t.wideShoulder ?? WIDE_SHOULDER;
}
const PATHS = [...ROADS, ...TRAILS];
const GRADED = PATHS.filter((p) => p.graded);

// ---------------------------------------------------------------- baked grid
const grid = makeGrid(SIZE, RES);
const { N1, CELL } = grid;
export const { GRID, heightAt, visualHeightAt, materialAt } = grid;
GRID.look = new Uint8Array(N1 * N1).fill(255);
// [snow] snow lying on the firm ground (m): GRID.vis - GRID.h, also as a lookup for the view and tests
export function snowDepthAt(x, z) { return Math.max(0, visualHeightAt(x, z) - heightAt(x, z)); }
export const SPAWN = (() => { const yaw = Math.atan2(-(150 - TRAILHEAD.x), -(140 - TRAILHEAD.z)); return { x: TRAILHEAD.x - 4, z: TRAILHEAD.z + 2, yaw }; })();

const RELIEF = {
  green:  { lumps: 0.05, holes: [10, 0.25, 0.08, 1.2] },
  blue:   { lumps: 0.08, holes: [9, 0.3, 0.1, 1.2] },
  black:  { lumps: 0.12, holes: [8, 0.3, 0.13, 1.1] },
  dblack: { lumps: 0.12, holes: [8, 0.3, 0.13, 1.1] },
};
function inRanges(s, ranges) { return ranges && ranges.some(([a, b]) => s >= a && s <= b); }

function bake() {
  const B = 24, nb = Math.ceil(SIZE / B);
  const bins = Array.from({ length: nb * nb }, () => []);
  const REACH = PATHS.map((p) => (p.wide ? p.maxHalf : p.width / 2) + p.shoulder);
  GRADED.forEach((p) => {
    const pi = PATHS.indexOf(p);
    for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], b = p.pts[i];
      const reach = REACH[pi] + 1;
      const x0 = Math.floor((Math.min(a.x, b.x) - reach + S2) / B), x1 = Math.floor((Math.max(a.x, b.x) + reach + S2) / B);
      const z0 = Math.floor((Math.min(a.z, b.z) - reach + S2) / B), z1 = Math.floor((Math.max(a.z, b.z) + reach + S2) / B);
      for (let bx = Math.max(0, x0); bx <= Math.min(nb - 1, x1); bx++) for (let bz = Math.max(0, z0); bz <= Math.min(nb - 1, z1); bz++) bins[bx * nb + bz].push([pi, i]);
    }
  });
  const perPath = new Map();
  const n1 = N1 * N1, BASE = new Float32Array(n1), FL = new Uint8Array(n1), FC = new Uint8Array(n1), FR = new Float32Array(n1), FE = new Float32Array(n1);
  for (let ix = 0; ix <= RES; ix++) for (let iz = 0; iz <= RES; iz++) {
    const k = ix * N1 + iz;
    BASE[k] = baseHeight(-S2 + ix * CELL, -S2 + iz * CELL); FL[k] = BH.lake; FC[k] = BH.creek; FR[k] = BH.rock; FE[k] = BH.lee;
  }
  const B_ = (ix, iz) => BASE[clamp(ix, 0, RES) * N1 + clamp(iz, 0, RES)];
  for (let ix = 0; ix <= RES; ix++) {
    const x = -S2 + ix * CELL;
    for (let iz = 0; iz <= RES; iz++) {
      const z = -S2 + iz * CELL;
      const idx = ix * N1 + iz;
      let h = BASE[idx];
      const lake = FL[idx], creek = FC[idx], rockQ = FR[idx], lee = FE[idx];
      h += lumps(x, z, lake ? 0 : 0.1) * (1 - rockQ);
      const dTH = Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z), wTH = 1 - smooth(TRAILHEAD.r, TRAILHEAD.r + 16, dTH);
      h = lerp(h, TRAILHEAD.y + fbm(x * 0.2, z * 0.2, 2) * 0.05, wTH);
      // natural surface and the snow lying on it: a foot or so of fresh snow, deeper in the lee of
      // the Windcomb's ridges and in hollows, thinner where the wind scours steep ground, none on cliffs
      const slope = Math.hypot(B_(ix + 1, iz) - B_(ix - 1, iz), B_(ix, iz + 1) - B_(ix, iz - 1)) / (4 * CELL / 2);
      const nz = fbm(x * 0.021 + 5, z * 0.021 - 8, 3), nfine = fbm(x * 0.09 + 1, z * 0.09 - 4, 2);
      let mat = MAT.SNOW, depth = clamp(0.24 + 0.1 * nz + 0.04 * nfine, 0.12, 0.4) + 0.42 * lee;
      depth *= smooth(0.8, 0.45, slope);
      if (rockQ > 0.5 || slope > 0.85) { mat = MAT.ROCK; depth = 0; }
      else if (slope > 0.6 && nz > 0.05) { mat = MAT.ROCK; depth = 0; }
      if (lake) { mat = nz + nfine * 0.4 > 0.3 ? MAT.SNOW : MAT.ICE; depth = mat === MAT.SNOW ? 0.07 : 0; } // wind-blown snow patches on the lake ice
      if (creek) { mat = MAT.ICE; depth = 0; }
      // nearest graded path(s)
      perPath.clear();
      const bin = bins[Math.floor((x + S2) / B) * nb + Math.floor((z + S2) / B)] || [];
      for (const [pi, i] of bin) {
        const p = PATHS[pi], a = p.pts[i - 1], b = p.pts[i];
        const ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
        const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / L2, 0, 1);
        const d = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
        if (d > REACH[pi]) continue;
        const prev = perPath.get(pi);
        if (!prev || d < prev.d) {
          const Ls = Math.sqrt(L2), lat = ((x - a.x) * -ez + (z - a.z) * ex) / Ls;
          const hw = p.wide ? (lat > 0 ? lerp(a.wl, b.wl, t) : lerp(a.wr, b.wr, t)) : p.width / 2;
          perPath.set(pi, { d, pi, lat, s: lerp(a.s, b.s, t), ph: lerp(a.h, b.h, t), hw, nat: p.wide ? lerp(a.nat, b.nat, t) : 0, score: d - (p.kind === 'road' ? 1.5 : p.wide ? hw - p.width / 2 : 0) });
        }
      }
      for (const [k, c] of perPath) if (c.d > c.hw + PATHS[c.pi].shoulder) perPath.delete(k);
      let best = null, onRoadTread = false, roadBerm = 0;
      for (const c of perPath.values()) if (PATHS[c.pi].kind === 'road' && c.d < PATHS[c.pi].width / 2 + 1) onRoadTread = true;
      for (const c of perPath.values()) { const sc = PATHS[c.pi].wide && onRoadTread ? c.d : c.score; if (!best || sc < best.sc) best = { ...c, sc }; }
      let pathId = -1, wideTone = 0, dusted = false;
      if (best) {
        let num = 0, den = 0, W = 0;
        const hNat = h;
        for (const c of perPath.values()) {
          const q = PATHS[c.pi], qhw = c.hw;
          const sh = q.wide ? lerp(q.endShoulder, q.shoulder, q.pinAt(c.s)) : q.shoulder;
          const w = Math.min(1 - smooth(qhw, qhw + sh, c.d), q.wide && onRoadTread ? 1 - smooth(q.width / 2, q.width / 2 + q.endShoulder, c.d) : 1);
          if (w <= 0) continue;
          let surf = c.ph;
          if (q.kind === 'road') {
            surf -= Math.min(1, c.d / qhw) ** 2 * 0.08; // crown
            const ease = q.closed ? 1 : smooth(0, 10, Math.min(c.s, q.length - c.s));
            if (!q.iceRoad) surf += lumps(x, z, 0.02) + potholes(x, z, 16, 0.22, 0.06, 1.4, 3) * ease;
            // plow berms: the plowed snow banked along both edges (deepest just off the tread)
            roadBerm = Math.max(roadBerm, (q.iceRoad ? 0.25 : 0.55) * smooth(qhw - 0.2, qhw + 1.2, c.d) * smooth(qhw + 5, qhw + 2, c.d));
          } else {
            const ends = smooth(q.wide ? 4 : 0, q.wide ? 16 : 10, Math.min(c.s, q.length - c.s)), rl = RELIEF[q.diff];
            surf += lumps(x, z, rl.lumps) * ends + potholes(x, z, rl.holes[0], rl.holes[1], rl.holes[2], rl.holes[3], c.pi * 17) * ends;
            if (q.wide && !onRoadTread) {
              const fo = q.cross, al = Math.abs(c.lat), u = Math.max(0, al - fo.from);
              surf += clamp((hNat - c.nat) * fo.k * smooth(fo.from, fo.from + 4, al), -fo.down * u, fo.up * u);
              surf += shapeAt(q, c.s, c.lat, 1.8).dh;
            }
          }
          const ww = w * w * (q.kind === 'road' ? 2 : 1);
          num += surf * ww; den += ww; W = Math.max(W, w);
        }
        if (den > 0) h = lerp(h, num / den, W);
        const p = PATHS[best.pi], hw = onRoadTread ? p.width / 2 : best.hw;
        if (best.d < hw + 0.5) {
          pathId = best.pi;
          if (p.kind === 'road') {
            // plowed: packed snow (no soft layer), lake ice on the ice road, glazed on the iced climbs
            mat = p.iceRoad && lakeQ(x, z) < 1.0 ? MAT.ICE : inRanges(best.s, p.ice) && nfine > -0.25 ? MAT.ICE : MAT.SNOW;
            depth = 0; roadBerm = 0;
            if (mat === MAT.SNOW) wideTone = 26; // packed snow reads a step greyer than the fresh snow beside it
          } else {
            const tn = fbm(x * 0.15 + 3, z * 0.15, 2);
            const sh = shapeAt(p, best.s, best.lat, 1.8);
            depth = p.snow ?? 0.2;
            mat = MAT.SNOW;
            // a dusting (under 0.1 m) over a rock bed: the tyres cut through it to the rock, so the
            // floor grips as rock (looks snowed over); deeper snow on a crawl is the soft snow medium
            if (depth < 0.1) { mat = MAT.ROCK; dusted = true; depth = 0; }
            if (p.floor === 'ice') {
              // the frozen creek: ice down the middle, snow drifted against the banks and the rocks
              const edge = Math.abs(best.lat) / Math.max(1, best.hw);
              if (edge < 0.55 + 0.25 * tn && sh.zone !== 'garden') { mat = MAT.ICE; depth = 0; dusted = false; }
            }
            if (sh.rock) {
              // bare slabs: rock, or ice where the trail is glazed
              dusted = false;
              if (p.glaze && tn > 1 - 2 * p.glaze - 0.3) { mat = MAT.ICE; depth = 0; } else { mat = MAT.ROCK; depth = Math.min(depth, 0.03); }
            }
            if (p.wide) wideTone = 30;
          }
        } else if (W > 0.3) depth *= 1 - W * 0.6;
      }
      if (wTH > 0.5) { mat = MAT.SNOW; depth = 0; dusted = false; }
      depth = Math.max(depth * (wTH > 0 ? 1 - wTH : 1), roadBerm);
      if (mat === MAT.ROCK || mat === MAT.ICE) depth = mat === MAT.ROCK ? Math.min(depth, 0.03) : 0;
      if (depth < 0.03) depth = 0;
      // the mountain wall (out of reach): snow lying in streaks and ledges on the rock, so it reads as snowy peaks
      let look = dusted && mat === MAT.ROCK ? MAT.SNOW : mat;
      if (mat === MAT.ROCK && edgeDist(x, z) > 505 && fbm(x * 0.045 + 3, z * 0.045 - 1, 2) + 0.25 * fbm(x * 0.2, z * 0.2, 1) > -0.05) look = MAT.SNOW;
      GRID.h[idx] = h; GRID.vis[idx] = h + depth; GRID.mat[idx] = mat; GRID.path[idx] = pathId; GRID.look[idx] = look; GRID.tone[idx] = wideTone;
    }
  }
}
bake();

// ---------------------------------------------------------------- named places (spawns.js PLACES)
const placeAt = (x, z, tx, tz) => ({ x, z, yaw: Math.atan2(-(tx - x), -(tz - z)) });
export const PLACES = [
  { id: 'glasswater', name: 'Glasswater: ice road', note: 'The frozen lake. Gentle on the throttle and the brakes: ice stops take a long way', ...placeAt(-160, -6, -260, 30), sign: [-150, 12], signSub: 'Frozen lake · Ice road' },
  { id: 'glasswater-far', name: 'Glasswater: far shore', note: 'The west end of the ice road', ...placeAt(-512, 128, -400, 60) },
  { id: 'windcomb', name: 'The Windcomb', note: 'Wind-combed ridges, deep drifts in their lee. Air down', ...placeAt(300, -128, 380, -160), sign: [312, -100], signSub: 'Deep drifts · Air down' },
  { id: 'creek-head', name: 'Silver Creek: head', note: 'Top of the frozen creek', ...placeAt(-62, -398, -100, -380) },
  { id: 'frostback', name: 'Frostback Lookout', note: 'Over the Frostback tors', ...placeAt(460, 300, 360, 330), sign: [452, 288], signSub: 'Granite tors' },
  { id: 'pinewood', name: 'Pinewood', note: 'The forest road and the deep snow under the pines', ...placeAt(-300, 335, -385, 285) },
];

// ---------------------------------------------------------------- lodge props (box colliders)
// Brimfrost Lodge on the trailhead lot's south side, clear of the roads: the lodge, two cabins,
// a woodshed. { kind, x, y, z, hx, hy, hz, rotY } (src/snow/props.js draws them)
export const PROPS = [];
{
  const put = (kind, x, z, hx, hy, hz, rotY = 0) => PROPS.push({ kind, x, y: heightAt(x, z) + hy - 0.05, z, hx, hy, hz, rotY });
  put('lodge-main', 81, 208, 6.5, 2.4, 4.2, 0.1); // (east of the Valley Loop's last leg: at 70, 214 it stood across the road)
  put('lodge-cabin', 42, 210, 3.0, 1.6, 2.4, -0.25);
  put('lodge-cabin', 96, 200, 3.0, 1.6, 2.4, 0.45);
  put('lodge-shed', 26, 196, 1.6, 1.2, 1.2, -0.4);
}
export const SIGNS = [
  { road: 'Ice Road', s: 30, title: 'Ice Road', sub: 'Glasswater · Frozen lake' },
  { road: 'Creek Road', s: 20, title: 'Silver Creek', sub: 'Creek bed trail' },
  { road: 'Ridge Road', s: 24, title: 'The Windcomb', sub: 'Deep drifts' },
  { road: 'Crag Road', s: 22, title: 'Frostback', sub: 'Icefall Stair' },
  { road: 'Pinewood Road', s: 20, title: 'Pinewood', sub: 'Forest trail' },
  { road: 'Valley Loop', s: 36, title: 'Valley Loop', sub: 'Round the valley' },
];

// ---------------------------------------------------------------- rocks
function onAnyPath(x, z, margin) {
  for (const p of PATHS) for (let i = 0; i < p.pts.length; i += 2) { const q = p.pts[i]; if (Math.hypot(q.x - x, q.z - z) < (p.wide ? Math.max(q.wl, q.wr) : p.width / 2) + margin) return true; }
  return Math.hypot(x - TRAILHEAD.x, z - TRAILHEAD.z) < TRAILHEAD.r + margin;
}
const WIDE_EMBED = {
  green:  { every: 2.4, size: [0.4, 0.9], proud: [0.07, 0.18] },
  blue:   { every: 2.0, size: [0.45, 1.0], proud: [0.08, 0.2] },
  black:  { every: 1.8, size: [0.5, 1.0], proud: [0.1, 0.22] },
  dblack: { every: 1.7, size: [0.5, 1.1], proud: [0.1, 0.22] },
};
const RUBBLE = { green: 5, blue: 4, black: 2.5, dblack: 2.5 };
function crawlRocks(rocks) {
  const out = [];
  const grade = (t, s) => { let g = 0; for (let q = -3; q < 3; q += 0.5) g = Math.max(g, Math.abs(pathPoint(t, s + q + 0.5).h - pathPoint(t, s + q).h) / 0.5); return g; };
  for (const t of TRAILS) {
    const ti = TRAILS.indexOf(t), K = rockKit(rng(9250 + ti), heightAt), Ew = rockKit(rng(9270 + ti), heightAt), Rw = rng(9260 + ti);
    const onRoad = (x, z) => { const ix = clamp(Math.round((x + S2) / CELL), 0, RES), iz = clamp(Math.round((z + S2) / CELL), 0, RES), id = GRID.path[ix * N1 + iz]; return id >= 0 && id < ROADS.length; };
    const nearRoad = (x, z, m) => { for (let dx = -m; dx <= m; dx += CELL) for (let dz = -m; dz <= m; dz += CELL) if (dx * dx + dz * dz <= m * m && onRoad(x + dx, z + dz)) return true; return false; };
    wideRocks(t, K, Rw, { stepCap, grade, heightAt, skip: onRoad, nearRoad });
    const ledges = [...out, ...K.rocks].filter((r) => r.ledge);
    wideRelief(t, Ew, Rw, WIDE_EMBED[t.diff], { skip: (x, z) => onRoad(x, z) || ledges.some((r) => !r.step && Math.hypot(r.x - x, r.z - z) < 4.2) });
    for (let s = 6; s < t.length - 4; s += RUBBLE[t.diff] * (0.6 + Rw() * 0.8)) {
      const sd = Rw() < 0.5 ? -1 : 1, w = t.halfWidthAt(s), p = pathPoint(t, s), lat = sd * ((sd > 0 ? w.left : w.right) + 0.7 + Rw() * 3.2), x = p.x - p.tz * lat, z = p.z + p.tx * lat;
      if (!onAnyPath(x, z, 0.5)) Ew.embedded(x, z, 0.4 + Rw() * 0.7, 0.08 + Rw() * 0.17);
    }
    // [snow] glazed rock: a share of the trail's standing rocks iced over (own random stream, so the
    // layout doesn't move): MAT.ICE where a tyre touches them (common.js buildTerrainPhysics). The
    // embedded relief stones stay bare: glazing those put ice under the tyres that have to push the
    // truck up the next rock, and the Cruiser stuck there.
    const G = rng(9290 + ti);
    for (const r of K.rocks) { if (t.glaze && G() < t.glaze) r.ice = true; rocks.push(r); }
    for (const r of Ew.rocks) rocks.push(r);
  }
  for (const r of out) rocks.push(r);
}
// distance (m) from a road's centre line
function roadDist(q, x, z) {
  let b = Infinity;
  for (let i = 1; i < q.pts.length; i++) {
    const a = q.pts[i - 1], c = q.pts[i], ex = c.x - a.x, ez = c.z - a.z, L2 = ex * ex + ez * ez || 1;
    if (Math.abs(x - a.x) > 60 && Math.abs(x - c.x) > 60) continue;
    const k = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / L2));
    b = Math.min(b, Math.hypot(x - a.x - ex * k, z - a.z - ez * k));
  }
  return b;
}
// the rocks of the last generateRocks() call (the view draws the glazed ones' ice: src/snow/view.js)
let built = null;
export const builtRocks = () => built;
export function generateRocks() {
  const R = rng(9100);
  const { rocks, boulder } = rockKit(R, heightAt);
  crawlRocks(rocks);
  for (let i = rocks.length - 1; i >= 0; i--) {
    const r = rocks[i], g = heightAt(r.x, r.z);
    let top = -Infinity, bot = Infinity; for (let k = 1; k < r.pts.length; k += 3) { top = Math.max(top, r.y + r.pts[k]); bot = Math.min(bot, r.y + r.pts[k]); }
    if (r.overhead || top < g + 0.1 || bot > g + 0.3) continue;
    if (ROADS.some((q) => roadDist(q, r.x, r.z) < q.width / 2 - 0.2)) rocks.splice(i, 1);
  }
  // boulders on the slopes, the tors and under the cliffs (none on the lake, the creek or the paths)
  for (let i = 0, n = 0; i < 6000 && n < 480; i++) {
    const x = (R() * 2 - 1) * 540, z = (R() * 2 - 1) * 540;
    const m = materialAt(x, z);
    if (m === MAT.ICE || lakeQ(x, z) < 1.05 || onAnyPath(x, z, 4)) continue;
    const g = Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
    if (R() > (g > 0.3 || m === MAT.ROCK ? 0.9 : 0.2)) continue;
    boulder(x, z, 0.6 + Math.pow(R(), 2) * (g > 0.3 ? 3.0 : 1.8), 0.75);
    n++;
  }
  built = rocks;
  return rocks;
}

// Conifers on their colliders (a trunk cylinder, buildTerrainPhysics): dense in the Pinewood, in
// stands over the valley, thinning up the slopes; dead snags here and there. Well off every path.
export function generateTrees() {
  const R = rng(4500);
  const out = [];
  const ok = (x, z, margin) => {
    const m = materialAt(x, z);
    if (m === MAT.ICE || m === MAT.ROCK || lakeQ(x, z) < 1.08 || onAnyPath(x, z, margin)) return false;
    const g = Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
    return g < 0.4 && !out.some((t) => Math.abs(t.x - x) < 3.2 && Math.abs(t.z - z) < 3.2);
  };
  for (let i = 0; i < 16000 && out.length < 900; i++) {
    const x = (R() * 2 - 1) * 535, z = (R() * 2 - 1) * 535;
    const forest = smooth(PINEWOOD.r, PINEWOOD.r * 0.4, Math.hypot(x - PINEWOOD.x, z - PINEWOOD.z));
    const stands = smooth(0.05, 0.35, fbm(x * 0.012 + 7, z * 0.012 - 3, 2));
    if (R() > 0.08 + 0.85 * forest + 0.5 * stands) continue;
    if (!ok(x, z, 6)) continue;
    const pick = R();
    out.push({ x, z, y: heightAt(x, z), s: 0.75 + R() * 0.6, kind: pick < 0.05 ? 'snag' : pick < 0.55 ? 'fir' : 'spruce' });
  }
  // each tree's own crown for the camera clearance (src/cam_clear.js; at scale 1)
  const CANOPY = { fir: { y1: 1.2, y2: 8.0, r1: 2.2 }, spruce: { y1: 1.0, y2: 9.5, r1: 1.8 }, snag: { y1: 1.5, y2: 6.0, r1: 1.0 } };
  for (const t of out) t.canopy = CANOPY[t.kind];
  return out;
}
