// Trail markers: where they stand (pure data, no three.js, so maps can keep their rocks off the
// spots and Node tests can check them). The look is src/art/trail_markers.js.
//
// One marker kind per trail: the trail's own rating (green circle, blue square, black diamond,
// double black two diamonds) on a post either side of the corridor, in pairs, so you drive between
// them. The spacing follows the trail: further apart on straights, closer on bends and over crests,
// so the next pair or two always shows where the trail goes. Pairs are skipped where they would
// stand inside another path's tread (a road, another trail or course), so where trails cross or
// branch every marker you see belongs to the trail it stands beside. The plates face along their
// own trail (both faces painted), so from a crossing trail they are seen edge on.
//
// Works from the minimum every map's trails have: a centre line (`pts` with s, x, z, and h when
// known; pathPoint), a half width at s and one rating per trail (`diff`). Half widths, in order:
// t.halfWidthAt(s) ({ left, right }: left on the +lat side, as src/maps/widecrawl.js, or a number),
// per-point corridor widths (pts[i].w), else t.width / 2.
import { pathPoint } from './maps/common.js';

export const MARK = {
  gap: 0.9,      // m outside the corridor edge
  minStep: 6,    // m between pairs, at the least (tight bends, crests)
  maxStep: 15,   // m between pairs on a straight
  turn: 0.24,    // rad of heading change between pairs, at most
  crest: 0.06,   // change of grade between pairs, at most (a crest or a dip hides what follows)
  ends: 7,       // m from each trail end with no pair (the gates stand there)
};

// half widths at s: { pos (the +lat side, p.x - p.tz * lat), neg }
export function halfWidths(t, s) {
  if (typeof t.halfWidthAt === 'function') {
    const v = t.halfWidthAt(s);
    if (typeof v === 'number') return { pos: v, neg: v };
    if (v && Number.isFinite(v.left)) return { pos: v.left, neg: v.right ?? v.left };
  }
  const P = t.pts;
  if (P?.length && P[0].w !== undefined && P[0].s !== undefined) {
    let lo = 0, hi = P.length - 1;
    if (s <= P[0].s) return { pos: P[0].w / 2, neg: P[0].w / 2 };
    if (s >= P[hi].s) return { pos: P[hi].w / 2, neg: P[hi].w / 2 };
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s <= s) lo = m; else hi = m; }
    const f = (s - P[lo].s) / Math.max(1e-6, P[hi].s - P[lo].s), w = P[lo].w + (P[hi].w - P[lo].w) * f;
    return { pos: w / 2, neg: w / 2 };
  }
  return { pos: (t.width ?? 5) / 2, neg: (t.width ?? 5) / 2 };
}

const heading = (p) => Math.atan2(p.tx, p.tz);
const dAng = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
// grade of the centre line over the 3 m ahead of s
const gradeAt = (t, s) => { const a = pathPoint(t, s), b = pathPoint(t, Math.min(t.length, s + 3)); return Number.isFinite(a.h) && Number.isFinite(b.h) ? (b.h - a.h) / 3 : 0; };

// Arc lengths of the marker pairs along a trail.
export function markerStations(t, mk = MARK) {
  const out = [], L = t.length;
  let s = mk.ends;
  while (s < L - mk.ends) {
    out.push(s);
    const h0 = heading(pathPoint(t, s)), g0 = gradeAt(t, s);
    let q = s + mk.minStep;
    while (q < s + mk.maxStep && q < L - mk.ends) {
      const nx = q + 0.5;
      if (dAng(heading(pathPoint(t, nx)), h0) > mk.turn || Math.abs(gradeAt(t, nx) - g0) > mk.crest) break;
      q = nx;
    }
    // the last pair stands a step in front of the far gate, not past it
    if (q >= L - mk.ends && L - mk.ends - s > mk.minStep * 0.6) { out.push(L - mk.ends); break; }
    s = q;
  }
  return out;
}

// Every path's tread as segments, for "would this spot stand on another path?"
export function treadIndex(paths) {
  const segs = [];
  for (const p of paths) for (let i = 1; i < p.pts.length; i++) {
    const a = p.pts[i - 1], b = p.pts[i];
    const hw = Math.max(a.w ?? p.width ?? 5, b.w ?? p.width ?? 5) / 2;
    const ha = halfWidths(p, a.s ?? 0), hb = halfWidths(p, b.s ?? 0);
    segs.push({ p, ax: a.x, az: a.z, bx: b.x, bz: b.z, hw: Math.max(hw, ha.pos, ha.neg, hb.pos, hb.neg) });
  }
  return (x, z, margin, self) => {
    for (const q of segs) {
      if (q.p === self) continue;
      const ex = q.bx - q.ax, ez = q.bz - q.az, L2 = ex * ex + ez * ez || 1;
      if (Math.abs(x - q.ax) > q.hw + margin + 30 || Math.abs(z - q.az) > q.hw + margin + 30) continue;
      const k = Math.max(0, Math.min(1, ((x - q.ax) * ex + (z - q.az) * ez) / L2));
      if (Math.hypot(x - q.ax - ex * k, z - q.az - ez * k) < q.hw + margin) return true;
    }
    return false;
  };
}

// The marker spots of one trail: [{ x, z, s, side (+1 on the +lat side), yaw (the plate faces along
// the trail) }]. others(x, z): true where the spot would stand on another path (treadIndex);
// skip(x, z): any other reason to leave a spot out (water, ...); skipS(t, s): a station to leave out
// (a gate mid-trail, a bench); clear(x, z): false where a post would stand inside a rock: the post
// then moves out from the corridor (never in) or a little along the trail, else that side is dropped
// (a plain spot on another path's tread or in water is still just dropped)
// (without clear, the spots are exactly the plain ones: the park keeps its rock off them)
export const SLIDE = [[0, 0], [0.5, 0], [1, 0], [1.6, 0], [0, 1.2], [0, -1.2], [2.4, 0], [1, 1.2], [1, -1.2], [3.4, 0], [0, 2.4], [0, -2.4], [2.4, 2.4], [2.4, -2.4]];
export function markerSpots(t, { others = null, skip = null, skipS = null, clear = null, mk = MARK } = {}) {
  const out = [];
  for (const s of markerStations(t, mk)) {
    if (skipS && skipS(t, s)) continue;
    for (const side of [1, -1]) {
      for (const [out2, ds] of clear ? SLIDE : [[0, 0]]) {
        const s2 = Math.max(0, Math.min(t.length, s + ds)), p = pathPoint(t, s2), w = halfWidths(t, s2);
        const off = side * ((side > 0 ? w.pos : w.neg) + mk.gap + out2);
        const x = p.x - p.tz * off, z = p.z + p.tx * off;
        const off2 = (others && others(x, z, 0.8)) || (skip && skip(x, z));
        if (off2 && !out2 && !ds) break; // the plain spot on another path or in water: dropped, as always
        if (off2 || (clear && !clear(x, z))) continue;
        out.push({ x, z, s: s2, side, yaw: heading(p) });
        break;
      }
    }
  }
  return out;
}

// All the spots of a map's rated paths (trails and side courses), by path.
export function allMarkerSpots(paths, { roads = [], skip = null, skipS = null, clear = null } = {}) {
  const others = treadIndex([...roads, ...paths]);
  return paths.map((t) => ({ t, spots: markerSpots(t, { others: (x, z, m) => others(x, z, m, t), skip, skipS, clear }) }));
}

// clear(x, z) for markerSpots from a map's fixed rocks ({ x, z, y, rotY, pts }): false where a rock's
// footprint (its hull, grown by the post's half width) holds the spot and the rock stands more than
// 0.12 m above the ground there (embedded relief barely proud of the ground does not count)
export function rockClear(rocks, heightAt) {
  const cell = 8, grid = new Map(), key = (i, j) => i * 100003 + j;
  for (const r of rocks) {
    if (r.overhead) continue; // (an arch's span: a post may stand under it)
    const c = Math.cos(r.rotY ?? 0), sn = Math.sin(r.rotY ?? 0), P = [];
    let reach = 0, top = -Infinity;
    for (let i = 0; i < r.pts.length; i += 3) {
      const px = r.pts[i], pz = r.pts[i + 2];
      P.push([r.x + px * c + pz * sn, r.z - px * sn + pz * c]); reach = Math.max(reach, Math.hypot(px, pz)); top = Math.max(top, r.y + r.pts[i + 1]);
    }
    if (top < heightAt(r.x, r.z) + 0.12) continue;
    const rec = { x: r.x, z: r.z, reach: reach + 0.1, top, hull: hull2(P) };
    for (let i = Math.floor((r.x - rec.reach) / cell); i <= Math.floor((r.x + rec.reach) / cell); i++) for (let j = Math.floor((r.z - rec.reach) / cell); j <= Math.floor((r.z + rec.reach) / cell); j++) {
      const k = key(i, j); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(rec);
    }
  }
  return (x, z) => {
    const g = heightAt(x, z);
    for (const r of grid.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? []) {
      if (Math.hypot(x - r.x, z - r.z) > r.reach || r.top < g + 0.12) continue;
      if (hullDist(r.hull, x, z) < 0.1) return false;
    }
    return true;
  };
}
function hull2(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// 0 inside the hull, else the distance to it
function hullDist(H, x, z) {
  let inside = H.length >= 3, d = Infinity;
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length], ex = b[0] - a[0], ez = b[1] - a[1];
    if (ex * (z - a[1]) - ez * (x - a[0]) < 0) inside = false;
    const L2 = ex * ex + ez * ez || 1, k = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / L2));
    d = Math.min(d, Math.hypot(x - a[0] - ex * k, z - a[1] - ez * k));
  }
  return inside ? 0 : d;
}
