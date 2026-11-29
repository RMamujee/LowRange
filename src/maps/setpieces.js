// Set-piece kit for the technical crawls (the double blacks): sculpted ground in a path's own frame and
// rock hulls of many shapes and sizes, tilted at real angles. Pure (no three.js), deterministic from the
// random stream handed in, so a map builds the same every load and headless in Node.
//
// Design rules this kit serves (user brief, after driving the trails): every stretch of a double black
// is a distinct, named obstacle on terrain that itself twists, climbs, drops and tilts; no lanes or
// cleared ways are built: the rock fills the corridor irregularly and the driver invents a line, tyres on
// top of rocks; rocks range from fist-sized rubble to house-sized blocks, rounded, angular, flat, wedged
// and tilted; all of it is FIXED rock (a rock's hull is its collider and its mesh).
//
// Frames. A path point at arc length s has tangent (tx, tz); lat is metres to the RIGHT of travel, so a
// point is (x - tz * lat, z + tx * lat). A rock record is { x, y, z, rotY, pts } with pts local: world
// = (px cos + pz sin, py, -px sin + pz cos) + (x, y, z) (three.js rotateY). For a rock laid along the path,
// rotY = atan2(tx, tz): local +z runs along the path and local +x points LEFT of travel (-lat).
import { clamp, smooth, lerp, fbm, pathPoint } from './common.js';

// ---------------------------------------------------------------- frame helpers
export function frameAt(t, s, lat = 0) {
  const p = pathPoint(t, s);
  return { p, x: p.x - p.tz * lat, z: p.z + p.tx * lat, rotY: Math.atan2(p.tx, p.tz), tx: p.tx, tz: p.tz };
}

// ---------------------------------------------------------------- sculpted ground
// A list of ground features for one path, each { s0, s1, dh(s, lat, x, z) } (m of height added to the
// tread there), binned along s so a bake can sum them per cell cheaply.
export function groundSet() {
  const feats = [], B = 4, bins = new Map();
  const add = (f) => {
    feats.push(f);
    for (let b = Math.floor(f.s0 / B); b <= Math.floor(f.s1 / B); b++) { if (!bins.has(b)) bins.set(b, []); bins.get(b).push(f); }
    return f;
  };
  const at = (s, lat, x, z) => {
    const list = bins.get(Math.floor(s / B));
    if (!list) return 0;
    let dh = 0;
    for (const f of list) if (s >= f.s0 && s <= f.s1) dh += f.dh(s, lat, x, z);
    return dh;
  };
  return { feats, add, at };
}
// smooth 0..1 window over [s0, s1] eased over `e` m at each end
export const win = (s0, s1, e, s) => smooth(s0 - e, s0 + e, s) * smooth(s1 + e, s1 - e, s);
// An elliptical mound (h > 0) or hollow (h < 0) centred at (s, lat): `len` m along its own axis, `wid`
// across, the axis turned `yaw` rad from the path's; `sharp` 1 = a broad dome, 2-3 = a peaked one;
// `flat` caps a mound's crown (0..1: fraction of h where it is cut level, a table / a whaleback's back)
export function mound({ s, lat, len, wid, h, yaw = 0, sharp = 1.5, flat = 1 }) {
  const c = Math.cos(yaw), sn = Math.sin(yaw), r = Math.max(len, wid) / 2 + 0.5;
  return { s0: s - r, s1: s + r, dh: (q, l) => {
    const ds = q - s, dl = l - lat, u = (ds * c + dl * sn) / (len / 2), v = (-ds * sn + dl * c) / (wid / 2), r2 = u * u + v * v;
    if (r2 >= 1) return 0;
    const k = (1 - r2) ** sharp;
    return h * Math.min(k, flat) / flat;
  } };
}
// A long ridge / trough (a whaleback, a spine of bedrock, a gutter): a centre line through (sA, latA) ->
// (sB, latB) in the path frame, `wid` m across, `h` m high (or deep if < 0), its ends rounded off over
// `endR` m; `prof` shapes the cross-section: 'round' (cos^2), 'v' (a V: notch walls), 'flat' (a table
// with rounded shoulders)
export function ridge({ sA, latA, sB, latB, wid, h, endR = 3, prof = 'round', hB = h }) {
  const L = Math.hypot(sB - sA, latB - latA) || 1, ux = (sB - sA) / L, ul = (latB - latA) / L;
  const r = wid / 2 + endR + 0.5;
  return { s0: Math.min(sA, sB) - r, s1: Math.max(sA, sB) + r, dh: (q, l) => {
    const ds = q - sA, dl = l - latA, a = ds * ux + dl * ul, d = Math.abs(-ds * ul + dl * ux);
    if (d >= wid / 2 || a < -endR || a > L + endR) return 0;
    const along = a < 0 ? smooth(-endR, 0, a) : a > L ? smooth(L + endR, L, a) : 1;
    const x = d / (wid / 2);
    const k = prof === 'v' ? 1 - x : prof === 'flat' ? 1 - smooth(0.55, 1, x) : Math.cos(x * Math.PI / 2) ** 2;
    return lerp(h, hB, clamp(a / L, 0, 1)) * k * along;
  } };
}
// The corridor leans: height lat * slope(s) (slope + = right side up), eased in and out over `e` m
export function tilt({ s0, s1, slope, e = 5, reach = 99 }) {
  const f = typeof slope === 'function' ? slope : () => slope;
  return { s0: s0 - e, s1: s1 + e, dh: (q, l) => clamp(l, -reach, reach) * f(q) * win(s0, s1, e, q) };
}
// Ground beside the tread raised (a wall, a cut bank) or dropped (a drop-off) on one side (side +1 =
// right), from |lat| = `from` m out over `run` m, `h` m (negative: drops away)
export function bank({ s0, s1, side, from, run = 2.5, h, e = 4 }) {
  return { s0: s0 - e, s1: s1 + e, dh: (q, l) => h * smooth(from, from + run, l * side) * win(s0, s1, e, q) };
}
// A step in the ground across the corridor at s (a drop or a rise of h over `run` m, kept after it
// until s1, eased back out over `e` m): an abrupt drop-off with bedrock round it
export function stepDown({ s, h, run = 1.2, s1, e = 6 }) {
  return { s0: s - run, s1: s1 + e, dh: (q) => h * smooth(s - run / 2, s + run / 2, q) * smooth(s1 + e, s1, q) };
}
// Rough bedrock: fbm relief of `amp` m at `freq` cycles per m over [s0, s1]
export function rough({ s0, s1, amp, freq = 0.35, e = 3, seed = 0 }) {
  return { s0: s0 - e, s1: s1 + e, dh: (q, l, x, z) => fbm(x * freq + seed * 7.1, z * freq - seed * 3.3, 3) * amp * win(s0, s1, e, q) };
}

// ---------------------------------------------------------------- rock hulls
// kit(R, heightAt): builders that push rock records into kit.rocks. Every builder takes a world centre
// (x, z), a yaw rotY and sizes in m, measures the ground under it and buries its base, and returns the
// record (tag it with crux { ... }). Heights given as `proud` are above the local ground plane.
export function rockSet(R, heightAt) {
  const rocks = [];
  // the ground plane under (x, z) in the rock's local axes: height at the centre, rise per m along
  // local x and local z
  const plane = (x, z, rotY, g = 1.2) => {
    const gx = (heightAt(x + g, z) - heightAt(x - g, z)) / (2 * g), gz = (heightAt(x, z + g) - heightAt(x, z - g)) / (2 * g);
    const c = Math.cos(rotY), s = Math.sin(rotY);
    return { y: heightAt(x, z), lx: gx * c - gz * s, lz: gx * s + gz * c };
  };
  const push = (x, z, rotY, pts, extra = {}) => { const r = { x, y: heightAt(x, z), z, rotY, pts, ...extra }; rocks.push(r); return r; };

  // A slab of bedrock: a top surface `proud` m above the ground at its centre, tilted by gp (rise per m
  // along local z) and gr (rise per m along local x) relative to the ground plane, `len` x `wid` m with
  // chamfered, ragged edges, its base buried `base` m. With gp = proud * 2 / len it is a wedge that
  // meets the ground at its low end; with a large gr it is a tilted shelf; flat it is a table / ledge.
  // An undercut slab overhangs its front (local -z) face by `under` m.
  const slab = ({ x, z, rotY, len, wid, proud, gp = 0, gr = 0, base = 0.6, jag = 0.04, round = 0.18, under = 0, follow = true }) => {
    const P = follow ? plane(x, z, rotY) : { y: heightAt(x, z), lx: 0, lz: 0 };
    const hl = len / 2, hw = wid / 2, pts = [];
    const top = (lx, lz) => P.lx * lx + P.lz * lz + proud + gp * lz + gr * lx;
    const gnd = (lx, lz) => P.lx * lx + P.lz * lz;
    // top: a 4 x 4 lattice, the outer ring pulled in and dropped (rounded edges), the inside jagged
    for (let i = 0; i <= 3; i++) for (let j = 0; j <= 3; j++) {
      const fx = -1 + (2 * i) / 3, fz = -1 + (2 * j) / 3, edge = i === 0 || i === 3 || j === 0 || j === 3, corner = (i === 0 || i === 3) && (j === 0 || j === 3);
      const k = corner ? 1 - round * 0.9 : edge ? 1 - round * 0.25 : 1;
      const lx = fx * hw * k * (0.94 + R() * 0.06), lz = fz * hl * k * (0.94 + R() * 0.06);
      pts.push(lx, top(lx, lz) - (corner ? round * 0.5 : edge ? round * 0.15 : 0) + (R() - 0.5) * jag * 2, lz);
    }
    // the faces run down into the ground (an undercut front leans back under the lip)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const lx = sx * hw * (0.97 + R() * 0.05), lz = sz * hl * (0.97 + R() * 0.05) + (sz < 0 ? under : 0);
      pts.push(lx, gnd(lx, lz) - base, lz);
    }
    return push(x, z, rotY, pts, { slab: { len, wid, proud, gp, gr } });
  };
  // A boulder: `sx` x `sz` m in plan, its crown `top` m above the ground; `facets` 7-10 makes it angular
  // (a broken block), 14-22 rounded; tilted `tx` / `tz` rad about local x / z (a leaning block); sunk
  // `sink` of its height into the ground
  const boulder = ({ x, z, rotY = R() * Math.PI * 2, sx, sz = sx, top, facets = 9 + Math.floor(R() * 4), tx = 0, tz = 0, sink = 0.3, squash = 0 }) => {
    const pts = [], H = top / (1 - sink);
    const cX = Math.cos(tx), sX = Math.sin(tx), cZ = Math.cos(tz), sZ = Math.sin(tz);
    const raw = [];
    if (facets < 12) {
      // angular: a block, its eight corners each pulled in or knocked off by its own amount (a broken
      // block, a split face, a sheared corner), and a few points on its faces
      for (const a of [-1, 1]) for (const b of [0, 1]) for (const c of [-1, 1]) {
        const k = R() < 0.3 ? 0.45 + R() * 0.3 : 0.82 + R() * 0.18;
        raw.push([a * sx / 2 * k * (0.85 + R() * 0.15), (b ? H * (0.7 + R() * 0.3) : 0) * (1 - squash * 0.3), c * sz / 2 * (b ? k : 0.9 + R() * 0.1)]);
      }
      for (let i = 8; i < facets; i++) raw.push([(R() * 2 - 1) * sx / 2 * 0.9, H * (0.3 + R() * 0.65), (R() * 2 - 1) * sz / 2 * 0.9]);
    } else for (let i = 0; i < facets; i++) {
      // rounded: points on an ellipsoid
      const a = R() * 2 - 1, th = R() * Math.PI * 2, rr = Math.sqrt(1 - a * a), u = Math.cos(th) * rr, v = a, w = Math.sin(th) * rr;
      raw.push([u * sx / 2, (v * 0.5 + 0.5) * H * (1 - squash * Math.abs(u)), w * sz / 2]);
    }
    // a flat-ish base so it sits, the crown point so it reaches `top`
    for (const [a, b] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) raw.push([a * sx / 2 * (0.8 + R() * 0.2), 0, b * sz / 2 * (0.8 + R() * 0.2)]);
    raw.push([(R() - 0.5) * sx * 0.3, H, (R() - 0.5) * sz * 0.3]);
    let ymax = -1e9;
    for (const [px, py, pz] of raw) {
      // tilt about local x then z, about the base
      const y1 = py * cX - pz * sX, z1 = py * sX + pz * cX, x2 = px * cZ - y1 * sZ, y2 = px * sZ + y1 * cZ;
      pts.push(x2, y2, z1); ymax = Math.max(ymax, y2);
    }
    // sink it: the crown ends `top` m above the ground at the centre
    const P = plane(x, z, rotY);
    for (let i = 0; i < pts.length; i += 3) pts[i + 1] += top - ymax + P.lx * pts[i] + P.lz * pts[i + 2];
    // (the buried part: push the lowest points well under)
    for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < 0.05 + P.lx * pts[i] + P.lz * pts[i + 2]) pts[i + 1] -= 0.35;
    return push(x, z, rotY, pts, { boulder: { sx, sz, top } });
  };
  // A dome / whaleback of rock you drive ON: an elliptical cap `a` x `b` m (local z x local x), `h` m
  // high, on the ground plane; `lean` shifts the crown towards local +x (one steep flank)
  const dome = ({ x, z, rotY, a, b, h, lean = 0, rings = [0.0, 0.35, 0.62, 0.82, 0.94] }) => {
    const P = plane(x, z, rotY, Math.min(a, b) / 2), pts = [];
    for (const v of rings) {
      const rr = Math.sqrt(1 - v * v), n = v > 0.9 ? 7 : 10, a0 = R() * 6.28;
      for (let k = 0; k < n; k++) {
        const an = a0 + (k / n) * Math.PI * 2 + (R() - 0.5) * 0.4, j = 0.93 + R() * 0.12;
        const lx = Math.sin(an) * rr * (b / 2) * j + lean * v * b * 0.3, lz = Math.cos(an) * rr * (a / 2) * j;
        pts.push(lx, v * h * (0.96 + R() * 0.08) + P.lx * lx + P.lz * lz - (v === 0 ? 0.4 : 0), lz);
      }
    }
    pts.push(lean * b * 0.3, h, 0);
    return push(x, z, rotY, pts, { dome: { a, b, h } });
  };
  // A fin / spine: a narrow blade of rock `len` m long (local z), `w` m thick at its foot, crest `h` m
  // high (rising to `h2` at the far end), leaning `lean` rad sideways
  const fin = ({ x, z, rotY, len, w, h, h2 = h, lean = 0 }) => {
    const P = plane(x, z, rotY), pts = [];
    for (const f of [-0.5, -0.3, 0, 0.3, 0.5]) {
      const lz = f * len, end = Math.abs(f) > 0.45 ? 0.35 : 1, hh = lerp(h, h2, f + 0.5) * end * (0.85 + R() * 0.15);
      for (const [yy, ww] of [[-0.35, 0.55], [0.45, 0.42], [0.85, 0.22], [1, 0.05]]) for (const sx of [-1, 1]) {
        const y = yy < 0 ? yy : yy * hh, lx = sx * ww * w * (0.85 + R() * 0.3) + Math.sin(lean) * Math.max(0, y);
        pts.push(lx, y + P.lx * lx + P.lz * lz, lz * (0.97 + R() * 0.05));
      }
    }
    return push(x, z, rotY, pts, { fin: { len, w, h } });
  };
  // A log or root lying across (local x is its axis): `len` m long, `d` m thick, sunk a third
  const log = ({ x, z, rotY, len, d, bend = 0 }) => {
    const P = plane(x, z, rotY), pts = [];
    for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, lx = f * len, lz = Math.cos(a) * d / 2 + bend * (0.25 - f * f) * 2;
      pts.push(lx, d * 0.33 + Math.sin(a) * d / 2 + P.lx * lx + P.lz * lz, lz);
    }
    return push(x, z, rotY, pts, { log: { len, d } });
  };
  return { rocks, slab, boulder, dome, fin, log, plane };
}

// ---------------------------------------------------------------- rock records: reach and top
// horizontal reach from the centre and crown above the ground at the centre
export function rockStats(r, heightAt) {
  let m = 0, top = -1e9;
  for (let i = 0; i < r.pts.length; i += 3) { m = Math.max(m, Math.hypot(r.pts[i], r.pts[i + 2])); top = Math.max(top, r.pts[i + 1]); }
  return { rad: m, topH: r.y + top - heightAt(r.x, r.z) };
}

// ---------------------------------------------------------------- irregular fields
// Scatter rocks over a patch of a path: darts at random (s, lat) inside [s0, s1] x latRange(s), each a
// rock drawn from `mix` (weighted makers), kept apart by the makers' own spacing rules:
//   mix: [{ w, make(ctx) -> spec }], spec { kind, r (plan radius), place(x, z, rotY, s, lat) -> record,
//        block (true: unclimbable, needs `gap` m of clear ground to every other block) }
// Overlap among climbable rocks is allowed (stacked, packed rubble); blocks keep `gap` m of clearance
// between themselves (so the field never walls off: there is always a way between any two, though not a
// laid-out one) and from the corridor edge they don't touch.
export function scatter({ R, t, s0, s1, lat, n, mix, gap = 3.1, taken = [], tries = 12, keepOut = null }) {
  const W = mix.reduce((a, m) => a + m.w, 0), out = [];
  const pick = () => { let u = R() * W; for (const m of mix) { u -= m.w; if (u <= 0) return m; } return mix.at(-1); };
  for (let i = 0; i < n; i++) {
    const m = pick();
    for (let k = 0; k < tries; k++) {
      const s = lerp(s0, s1, R()), [l0, l1] = typeof lat === 'function' ? lat(s) : lat, l = lerp(l0, l1, R());
      const spec = m.make({ s, lat: l, R });
      if (!spec) break;
      if (keepOut && keepOut(s, l, spec)) continue;
      const f = frameAt(t, s, l);
      // spacing: blocks keep `gap` clear of other blocks; everything keeps off rocks marked `solo`
      let ok = true;
      for (const o of taken) {
        const d = Math.hypot(o.x - f.x, o.z - f.z) - o.r - spec.r;
        if ((spec.block && o.block && d < gap) || ((spec.solo || o.solo) && d < (spec.sep ?? 0.2)) || d < -(spec.overlap ?? 0.35) * Math.min(o.r, spec.r)) { ok = false; break; }
      }
      if (!ok) continue;
      const rec = spec.place(f.x, f.z, f.rotY, s, l);
      if (rec) { taken.push({ x: f.x, z: f.z, r: spec.r, block: !!spec.block, solo: !!spec.solo }); out.push(rec); }
      break;
    }
  }
  return out;
}
