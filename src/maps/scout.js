// A scout's line through a set-piece crawl (src/maps/setpieces.js): the cheapest way the Cruiser's
// wheels can be put through the FINISHED rock field, found after the rocks are laid (nothing is
// cleared for it). It is never marked or drawn: the autopilot (test/trails.mjs) follows it, the
// recovery-point scan (src/winch/recovery_points.js) walks it, and the tests prove the field passable
// along it. Pure.
//
// Model: the truck's centre at (s, lat) puts its axles at s +- 1.6 m, each with two tyres at lat +- 0.81
// m and its diff between them. A rock is its hull's plan footprint with a surface height inside it (from
// its upper points) and a `climb` (the step a tyre meets onto it, set by the builders: a slab's lip, a
// boulder's crown eased for a rounded face) and `block` (no tyre goes over it). A tyre on a rock costs
// (height / LIM)^2 and lifts its side of the axle; a rock whose climb is over LIM is a wall. The diff
// rides CLEAR m above the mean of its two tyres' support: a rock standing higher than that under it
// is a hang-up (a heavy cost, scaled by how far it stands into the axle). The line drifts at most
// 0.25 m across per 0.5 m along (27 degrees), paying for every turn.
import { clamp, lerp } from './common.js';
// a path's point at arc length s (as common.js pathPoint, by binary search: the scout asks a lot)
function pathPoint(path, s) {
  const P = path.pts; let lo = 0, hi = P.length - 1;
  if (s <= P[0].s) lo = 0, hi = 1; else if (s >= P[hi].s) lo = hi - 1; else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s < s) lo = m; else hi = m; }
  const a = P[lo], b = P[lo + 1] ?? P[lo], t = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1), tx = b.x - a.x, tz = b.z - a.z, L = Math.hypot(tx, tz) || 1;
  return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), h: lerp(a.h, b.h, t), tx: tx / L, tz: tz / L };
}

export const SCOUT = { LIM: 0.62, CLEAR: 0.25, BELLY: 0.4, TRACK: 0.81, AXLE: 1.6, DS: 0.5, DL: 0.25 };

// plan footprint (convex hull, world x / z), the upper points (for the surface height) and the
// ground under the centre: from a rock record { x, y, z, rotY, pts }
export function rockFootprint(r, heightAt) {
  const c = Math.cos(r.rotY), s = Math.sin(r.rotY), W = [];
  let top = -1e9, bot = 1e9;
  for (let i = 0; i < r.pts.length; i += 3) {
    const px = r.pts[i], py = r.pts[i + 1], pz = r.pts[i + 2];
    const w = [r.x + px * c + pz * s, r.y + py, r.z - px * s + pz * c];
    W.push(w); top = Math.max(top, w[1]); bot = Math.min(bot, w[1]);
  }
  // 2D convex hull (monotone chain)
  const P = W.map((q) => [q[0], q[2]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.reverse()) { while (hi.length >= 2 && cr(hi.at(-2), hi.at(-1), p) <= 0) hi.pop(); hi.push(p); }
  const hull = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  let rad = 0; for (const q of hull) rad = Math.max(rad, Math.hypot(q[0] - r.x, q[1] - r.z));
  const cut = top - 0.4 * (top - bot);
  return { hull, rad, upper: W.filter((q) => q[1] >= cut), top, ground: heightAt(r.x, r.z) };
}
const inHull = (H, x, z) => { for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; } return H.length > 2; };

// The rock under a point: under(x, z) -> { h (surface above the ground), c (climb), b (unclimbable),
// rock (the highest one there) }; rocks: [{ x, z, fp (rockFootprint), climb, block }]
export function rockProbe(rocks, heightAt) {
  const G = new Map(), key = (i, j) => i * 100003 + j;
  for (const r of rocks) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of r.fp.hull) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let i = Math.floor(x0 / 2); i <= Math.floor(x1 / 2); i++) for (let j = Math.floor(z0 / 2); j <= Math.floor(z1 / 2); j++) { const k = key(i, j); if (!G.has(k)) G.set(k, []); G.get(k).push(r); }
  }
  // rock surface above the ground at (x, z): { h, climb, block }
  return (x, z) => {
    let h = 0, c = 0, b = false, top = null, blk = null;
    const g = heightAt(x, z);
    for (const r of G.get(key(Math.floor(x / 2), Math.floor(z / 2))) || []) {
      if (!inHull(r.fp.hull, x, z)) continue;
      let sw = 0, sy = 0;
      for (const q of r.fp.upper) { const w = 1 / (0.04 + (q[0] - x) ** 2 + (q[2] - z) ** 2); sw += w; sy += w * q[1]; }
      const hh = sy / sw - g;
      if (hh < 0.04) continue;
      if (r.block) { b = true; blk = r; }
      if (hh > h) { h = hh; top = r; }
      c = Math.max(c, Math.min(r.climb ?? hh, hh + 0.1));
    }
    return { h, c, b, rock: top, blk };
  };
}

// heightAt: the ground
export function scoutLine(t, rocks, { halfWidth, heightAt, s0 = 0, s1 = t.length, margin = 1.15, lim = SCOUT.LIM, probe = null } = {}) {
  const { DS, DL, TRACK, AXLE, CLEAR } = SCOUT;
  const under = probe ?? rockProbe(rocks, heightAt);
  const ns = Math.max(2, Math.floor((s1 - s0) / DS) + 1);
  let hwMax = 0; for (let i = 0; i < ns; i++) hwMax = Math.max(hwMax, halfWidth(s0 + i * DS));
  const nl = Math.floor((2 * hwMax) / DL) + 1, latOf = (j) => -hwMax + j * DL;
  // per row: cost of one axle at each lat
  const axle = new Float32Array(ns * nl), belly = new Float32Array(ns * nl), supA = new Float32Array(ns * nl);
  // the radius a line at lat turns on here (a truck turns no tighter than about 6 m: keep to the
  // outside of a hairpin)
  const radius = (row, lat) => {
    const P = row.map((p) => [p.x - p.tz * lat, p.z + p.tx * lat]);
    const a = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]), b = Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1]), c = Math.hypot(P[2][0] - P[0][0], P[2][1] - P[0][1]);
    const A2 = Math.abs((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[1][1] - P[0][1]) * (P[2][0] - P[0][0]));
    return A2 < 1e-6 ? Infinity : (a * b * c) / (2 * A2);
  };
  // each row is probed once per DL across (the corridor and 1.5 m past it): the tyres, diffs, belly
  // and body sides of every lat read those probes (offsets rounded to the DL grid)
  const ext = Math.ceil(1.6 / DL), np = nl + 2 * ext, pH = new Float32Array(np), pC = new Float32Array(np), pB = new Uint8Array(np), pG = new Float32Array(np);
  const k = (o) => Math.round(o / DL), kT = k(TRACK), kD = k(0.3), kB = k(0.55), kS1 = k(1.2), kS2 = k(1.5);
  for (let i = 0; i < ns; i++) {
    const s = s0 + i * DS, p = pathPoint(t, s), hw = halfWidth(s), row = [pathPoint(t, s - 3), p, pathPoint(t, s + 3)];
    for (let q = 0; q < np; q++) { const l = latOf(q - ext), x = p.x - p.tz * l, z = p.z + p.tx * l, u = under(x, z); pH[q] = u.h; pC[q] = u.c; pB[q] = u.b ? 1 : 0; pG[q] = heightAt(x, z) + u.h; }
    for (let j = 0; j < nl; j++) {
      const lat = latOf(j), q = j + ext;
      if (Math.abs(lat) > hw - margin) { axle[i * nl + j] = 1e6; continue; }
      let c = 0, sup = 0;
      for (const sd of [-1, 1]) { const w = q + sd * kT; if (pB[w] || pC[w] > lim) { c = 1e6; break; } c += (pH[w] / lim) ** 2; sup += pH[w] / 2; }
      if (c < 1e6) {
        // roll: the axle's two tyres at different heights (ground and rock), past 13 degrees
        const roll = Math.abs(pG[q + kT] - pG[q - kT]) / (2 * TRACK);
        if (roll > 0.23) c += 30 * (roll - 0.23);
        const R = radius(row, lat);
        if (R < 6.5) c += 40 * (6.5 - R);
        // the body's sides (and a steering error's worth more) keep off the unclimbable rock
        if (pB[q - kS1] || pB[q + kS1]) c += 150 * (pB[q - kS1] + pB[q + kS1]);
        if (pB[q - kS2] || pB[q + kS2]) c += 25 * (pB[q - kS2] + pB[q + kS2]);
        // the diff: the rock under the axle's middle (and 0.3 m either side) against its clearance
        for (const o of [-kD, 0, kD]) { if (pB[q + o]) { c = 1e6; break; } const into = pH[q + o] - (sup + CLEAR); if (into > 0) c += 3 + 40 * into; }
      }
      axle[i * nl + j] = c; supA[i * nl + j] = sup;
      // the belly between the axles (frame, sliders, tank): BELLY m over the mean of the four tyres
      belly[i * nl + j] = Math.max(pH[q - kB], pH[q], pH[q + kB]);
    }
  }
  const off = Math.round(AXLE / DS);
  const cost = (i, j) => {
    const f = Math.min(ns - 1, i + off) * nl + j, r = Math.max(0, i - off) * nl + j, into = belly[i * nl + j] - (supA[f] + supA[r]) / 2 - SCOUT.BELLY;
    return axle[f] + axle[r] + (into > 0 ? 4 + 40 * into : 0) + 0.02 * Math.abs(latOf(j)) / hwMax;
  };
  const D = new Float32Array(ns * nl).fill(Infinity), from = new Int16Array(ns * nl);
  for (let j = 0; j < nl; j++) D[j] = cost(0, j) + Math.abs(latOf(j)) * 0.5;
  for (let i = 1; i < ns; i++) for (let j = 0; j < nl; j++) {
    const c = cost(i, j);
    let b = Infinity, bj = j;
    for (const dj of [-1, 0, 1]) { const k = j + dj; if (k < 0 || k >= nl) continue; const v = D[(i - 1) * nl + k] + (dj ? 0.6 : 0); if (v < b) { b = v; bj = k; } }
    D[i * nl + j] = b + c; from[i * nl + j] = bj;
  }
  let bj = 0; for (let j = 1; j < nl; j++) if (D[(ns - 1) * nl + j] < D[(ns - 1) * nl + bj]) bj = j;
  const total = D[(ns - 1) * nl + bj], rows = new Float32Array(ns);
  for (let i = ns - 1; i >= 0; i--) { rows[i] = latOf(bj); bj = from[i * nl + bj]; }
  // along it: walls (no way at all), hang-ups (a diff into rock) and the tyre contacts
  const walls = [], hangs = [], contacts = [];
  for (let i = 0; i < ns; i++) {
    const j = Math.round((rows[i] + hwMax) / DL), c = cost(i, j);
    if (c >= 1e6) walls.push(+(s0 + i * DS).toFixed(1)); else if (c >= 6) hangs.push(+(s0 + i * DS).toFixed(1));
    if (c > 0.05 && c < 1e6) contacts.push(+(s0 + i * DS).toFixed(1));
  }
  return { s0, ds: DS, rows, total, walls, hangs, contacts, axle, nl, hwMax, at: (s) => { const f = clamp((s - s0) / DS, 0, ns - 1), i = Math.min(ns - 2, Math.floor(f)); return lerp(rows[i], rows[i + 1], f - i); } };
}

// smoothed copy per metre over the whole path (eased to the centre outside [s0, s1])
export function lineArray(t, line, ease = 8) {
  const N = Math.ceil(t.length) + 1, a = new Float32Array(N), s1 = line.s0 + (line.rows.length - 1) * line.ds;
  for (let q = 0; q < N; q++) {
    let v = 0, n = 0; for (let k = -2; k <= 2; k++) { v += line.at(q + k * 0.5); n++; }
    a[q] = (v / n) * clamp(Math.min(q - line.s0, s1 - q) / ease + 0.5, 0, 1);
  }
  return a;
}

// Walk a line (lat(s)) with the truck as the scout models it and list the rocks in its way: a tyre on
// unclimbable rock or a climb over LIM, a diff or the belly into rock. Returns [{ rock, s, why }].
export function lineTrouble(t, rocks, lat, { heightAt, s0, s1, lim = SCOUT.LIM, shift = 0, probe = null } = {}) {
  const { TRACK, AXLE, CLEAR, BELLY } = SCOUT, under = probe ?? rockProbe(rocks, heightAt), out = [];
  const at = (s, o) => { const p = pathPoint(t, s), l = lat(s) + o + shift; return under(p.x - p.tz * l, p.z + p.tx * l); };
  for (let s = s0; s <= s1; s += 0.5) {
    let both = 0;
    for (const sa of [s - AXLE, s + AXLE]) {
      let sup = 0;
      for (const sd of [-1, 1]) { const u = at(sa, sd * TRACK); if (u.b) out.push({ rock: u.blk, s: sa, why: 'block' }); else if (u.rock && u.c > lim) out.push({ rock: u.rock, s: sa, why: 'climb' }); sup += u.h / 2; }
      for (const o of [-0.3, 0, 0.3]) { const u = at(sa, o); if (u.rock && u.h > sup + CLEAR) out.push({ rock: u.rock, s: sa, why: 'diff' }); }
      both += sup / 2;
    }
    for (const o of [-0.55, 0, 0.55]) { const u = at(s, o); if (u.rock && u.h > both + BELLY) out.push({ rock: u.rock, s, why: 'belly' }); }
    for (const o of [-1.2, 1.2]) { const u = at(s, o); if (u.b) out.push({ rock: u.blk, s, why: 'side' }); }
  }
  return out;
}

// The scout's line, made good: find the cheapest line (scoutLine), smooth it as a driver would steer it
// (lineArray), walk it (lineTrouble), and where a LOOSE-SIZED rock (rubble, a knuckle, a kicker: not a
// set piece's slab, ledge, fin, wedge, chockstone or block) would hang a diff or the belly or is too
// tall to climb right there, knock its crown down to what the truck clears; repeat. The rocks keep
// their place: the line still puts tyres on rock all the way, it just never meets a rock no truck could
// pass. Records the result on t.scout ({ walls, hangs, trimmed, left: trouble still on the line });
// returns the line (lat per metre).
const FIXED_KINDS = new Set(['slab', 'ledge', 'fin', 'wedge', 'chock', 'block', 'dome', 'wall', 'undercut', 'log']);
export function scoutRepair(t, rocks, opts, rounds = 3) {
  const { heightAt } = opts;
  let arr = null, line = null, trouble = [];
  const trimmed = new Set(), probe = rockProbe(rocks, heightAt); // (one probe: a trimmed rock's new footprint is read live)
  for (let k = 0; k <= rounds; k++) {
    line = scoutLine(t, rocks, { ...opts, probe });
    arr = lineArray(t, line);
    const lat = (q) => { const f = clamp(q, 0, arr.length - 1), i = Math.min(arr.length - 2, Math.floor(f)); return lerp(arr[i], arr[i + 1], f - i); };
    trouble = [-0.35, 0, 0.35].flatMap((shift) => lineTrouble(t, rocks, lat, { heightAt, s0: opts.s0 + 2, s1: opts.s1 - 2, shift, probe })); // (a driver's steering is good to a third of a metre either way)
    if (k === rounds) break;
    let n = 0;
    for (const tr of trouble) {
      const r = tr.rock, ref = r.ref;
      if (!ref || r.block || FIXED_KINDS.has(ref.crux?.kind) || tr.why === 'block' || tr.why === 'side') continue;
      const target = tr.why === 'climb' ? SCOUT.LIM - 0.06 : tr.why === 'belly' ? SCOUT.BELLY - 0.08 : SCOUT.CLEAR - 0.05;
      const g = heightAt(ref.x, ref.z);
      let top = -1e9; for (let i = 1; i < ref.pts.length; i += 3) top = Math.max(top, ref.y + ref.pts[i] - g);
      if (top <= target + 0.01) continue;
      const kk = target / top;
      for (let i = 1; i < ref.pts.length; i += 3) { const a = ref.y + ref.pts[i] - g; if (a > 0) ref.pts[i] = g + a * kk - ref.y; }
      r.fp = rockFootprint(ref, heightAt); r.climb = Math.min(r.climb ?? target, target); if (ref.climb != null) ref.climb = r.climb;
      if (ref.crux) ref.crux.top = +Math.min(ref.crux.top ?? target, target).toFixed(2);
      trimmed.add(ref); n++;
    }
    if (!n) break;
  }
  t.scout = { walls: line.walls, hangs: line.hangs, contacts: line.contacts.length, trimmed: trimmed.size, left: trouble.map((q) => ({ s: +q.s.toFixed(1), why: q.why, kind: q.rock?.ref?.crux?.kind ?? null })) };
  return arr;
}
