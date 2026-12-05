// Wide crawls (src/maps/widecrawl.js, the island and the desert): one rating per trail, the whole
// corridor at it. Two modes:
//
//   audit   no driving. Reads the real collision geometry (rays against every rock collider) over
//           each trail's corridor and, per crux, finds the easiest way through: the line (lateral
//           moves up to 27 degrees off the trail, the truck centre at least 1 m inside the corridor)
//           whose tallest rock under either tyre track is lowest (minimax). Reports that height (the
//           crux's rating as built: no line through it is lower, so there is no clean way round),
//           how many separate ways through there are at the rating (gaps of 1.5 m+ between them
//           across the crux's middle) and the tallest rock on the easiest way between cruxes.
//           AUDIT_ASSERT=1 fails unless every rock crux's easiest way is at its rating (not under the
//           rating's lowest face less 0.06 m, not over its top face plus its `over`) with 2+ ways.
//           The set-piece double blacks (src/maps/wide_setpieces.js) are skipped here: no ways or lanes by
//           design; `node test/widesetpieces.mjs lc70 "" audit` checks them (no bypass, no lane, no repeat).
//   drive   (default) the autopilot plans a line through the whole corridor (the cheapest path
//           over the same geometry for the rig's ability: rocks under the tyre tracks, rocks under
//           the belly, side slope, lateral moves), then drives it in 4-Low (high range if the rig has
//           none) with both lockers, aired down, 0.3-1.6 m/s. Stuck for 12 s: it backs off 2-3 m and
//           re-plans with the spot it stuck on made dear (at most 12 times), as a driver would. A roll
//           over ends the run. Reports length, time, recoveries and the worst roll.
//
// usage: MAP=jungle|desert node test/widelines.mjs [rigs] [seconds] [trail name filter]
//        MAP=jungle|desert [AUDIT_ASSERT=1] node test/widelines.mjs audit [trail name filter]
import RAPIER from '@dimforge/rapier3d-compat';
import { generateRocks, generateTrees, buildTerrainPhysics, heightAt, TRAILS, ROADS, GRID, SIZE, RES, pathPoint } from '../src/terrain.js';
import { RATING } from '../src/maps/widecrawl.js';
import { ALL_VEHICLES } from '../src/specs.js';
import { studGrip } from '../src/garage.js';
const withStuds = (sp) => (process.env.STUDS === '1' ? { ...sp, tire: { ...sp.tire, studs: true, grip: studGrip(sp.tire.grip || {}) } } : sp);
import { Vehicle } from '../src/vehicle.js';
await RAPIER.init();
const H = 1 / 200;
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = H; world.numSolverIterations = 8;
const rocks = generateRocks();
const terrain = buildTerrainPhysics(RAPIER, world, rocks, generateTrees(rocks));
world.step();
const audit = process.argv[2] === 'audit';
const filter = (audit ? process.argv[3] : process.argv[4]) || '';
const wide = TRAILS.filter((t) => t.wide && t.name.toLowerCase().includes(filter.toLowerCase()));
const cellPath = (x, z) => GRID.path[Math.round((x + SIZE / 2) / (SIZE / RES)) * (RES + 1) + Math.round((z + SIZE / 2) / (SIZE / RES))];

// ---- the corridor as a grid in (s, lat): rock height above the heightfield, ground height ----
const DS = 0.25, DL = 0.25, TRACK = 0.78, TYRE = 0.15;
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
const isRock = (c) => terrain.rockHandles.has(c.handle);
function rockUp(x, z) {
  const g = heightAt(x, z); ray.origin = { x, y: g + 6, z };
  const hit = world.castRay(ray, 8, true, undefined, undefined, undefined, undefined, isRock);
  return hit ? Math.max(0, 6 - hit.timeOfImpact) : 0;
}
function corridorGrid(t) {
  const nS = Math.floor(t.length / DS) + 1, half = Math.ceil((t.maxHalf + 0.5) / DL), nL = 2 * half + 1;
  const up = new Float32Array(nS * nL), gr = new Float32Array(nS * nL), lo = new Int16Array(nS), hi = new Int16Array(nS);
  for (let i = 0; i < nS; i++) {
    const s = Math.min(t.length, i * DS), p = pathPoint(t, s), w = t.halfWidthAt(s);
    lo[i] = Math.max(0, Math.ceil((-w.right + 1.0) / DL) + half); hi[i] = Math.min(nL - 1, Math.floor((w.left - 1.0) / DL) + half);
    if (hi[i] < lo[i]) { lo[i] = hi[i] = half; }
    for (let j = 0; j < nL; j++) {
      const lat = (j - half) * DL, x = p.x - p.tz * lat, z = p.z + p.tx * lat;
      gr[i * nL + j] = heightAt(x, z);
      up[i * nL + j] = Math.abs(lat) <= t.maxHalf + 0.5 ? rockUp(x, z) : 0;
    }
  }
  // per truck position: tallest rock under either tyre track, under the belly, side slope
  const tr = Math.round(TRACK / DL), tw = Math.round(TYRE / DL), track = new Float32Array(nS * nL), belly = new Float32Array(nS * nL), side = new Float32Array(nS * nL);
  for (let i = 0; i < nS; i++) for (let j = 0; j < nL; j++) {
    let m = 0, b = 0;
    for (const sd of [-1, 1]) for (let k = -tw; k <= tw; k++) { const jj = j + sd * tr + k; if (jj >= 0 && jj < nL) m = Math.max(m, up[i * nL + jj]); }
    for (let k = -2; k <= 2; k++) { const jj = j + k; if (jj >= 0 && jj < nL) b = Math.max(b, up[i * nL + jj]); } // (under the axle housings and the belly: 0.5 m wide)
    track[i * nL + j] = m; belly[i * nL + j] = b;
    const jl = Math.max(0, j - tr), jr = Math.min(nL - 1, j + tr);
    side[i * nL + j] = Math.abs((gr[i * nL + jr] + up[i * nL + jr]) - (gr[i * nL + jl] + up[i * nL + jl])) / ((jr - jl) * DL || 1);
  }
  return { nS, nL, half, up, gr, lo, hi, track, belly, side };
}

if (audit) {
  const assert = !!process.env.AUDIT_ASSERT;
  let bad = 0;
  for (const t of wide) {
    // (the set-piece double blacks have no rating table, ways or lanes by design: their audit is
    // test/widesetpieces.mjs audit: no bypass, no lane, no repeated template; passability by driving)
    if (t.pieces) { console.log(`${t.name} (${t.diff}): set-piece trail, ${t.pieces.length} pieces: see test/widesetpieces.mjs`); continue; }
    const G = corridorGrid(t), RT = RATING[t.diff], { nL, half } = G;
    const ws = []; for (let s = 25; s < t.length - 25; s += 1) { const w = t.halfWidthAt(s); ws.push(w.left + w.right); }
    const pid = ROADS.length + TRAILS.indexOf(t);
    let off = 0, n = 0; for (let s = 0; s < t.length; s += 2) for (const lat of [-2, 0, 2]) { const p = pathPoint(t, s); n++; if (cellPath(p.x - p.tz * lat, p.z + p.tx * lat) !== pid) off++; }
    console.log(`${t.name} (${t.diff}) ${t.length.toFixed(0)} m, gate mouth ${t.width} m, corridor ${Math.min(...ws).toFixed(1)}-${Math.max(...ws).toFixed(1)} m wide, ${t.cruxes.length} cruxes; rating faces ${RT.step[0]}-${RT.step[1]} m (+${RT.over}), climbing rocks ${RT.crawl[0]}-${RT.crawl[1]} m${off ? `, ${off}/${n} centre samples off the corridor` : ''}`);
    const cost = (i, j) => Math.max(G.track[i * nL + j], G.belly[i * nL + j] - 0.12); // (a rock under the axles counts as one 0.12 m taller under a tyre)
    // minimax forward / backward over a row range: through[i][j] = easiest line through (i, j)
    function minimax(i0, i1) {
      const F = [], B = [];
      for (let i = i0; i <= i1; i++) {
        const row = new Float32Array(nL).fill(Infinity);
        for (let j = G.lo[i]; j <= G.hi[i]; j++) {
          const c = cost(i, j);
          if (i === i0) { row[j] = c; continue; }
          const pr = F[i - i0 - 1], K = i % 2 ? 0 : 1; let b = Infinity; for (let k = -K; k <= K; k++) if (pr[j + k] !== undefined) b = Math.min(b, pr[j + k]);
          row[j] = Math.max(b, c);
        }
        F.push(row);
      }
      for (let i = i1; i >= i0; i--) {
        const row = new Float32Array(nL).fill(Infinity);
        for (let j = G.lo[i]; j <= G.hi[i]; j++) {
          const c = cost(i, j);
          if (i === i1) { row[j] = c; continue; }
          const nx = B[0], K = i % 2 ? 0 : 1; let b = Infinity; for (let k = -K; k <= K; k++) if (nx[j + k] !== undefined) b = Math.min(b, nx[j + k]);
          row[j] = Math.max(b, c);
        }
        B.unshift(row);
      }
      const thr = (i, j) => Math.max(F[i - i0][j], B[i - i0][j]);
      let best = Infinity; for (let j = 0; j < nL; j++) best = Math.min(best, F.at(-1)[j]);
      return { best, thr };
    }
    for (const c of t.cruxes) {
      const i0 = Math.max(0, Math.floor((c.s0 - 2) / DS)), i1 = Math.min(G.nS - 1, Math.ceil((c.s1 + 2) / DS)), { best, thr } = minimax(i0, i1);
      const types = [...new Set(c.parts.map((p) => p.f))].join('+');
      const rockCrux = c.parts.some((p) => ['ledges', 'garden', 'steps', 'notches', 'slab'].includes(p.f));
      // ways at the rating across the crux's middle: runs of positions whose easiest line is within the rating
      const top = RT.step[1] + RT.over + 0.04, mid = Math.round((i0 + i1) / 2);
      // (a run of passable positions counts one way per 2.5 m of its width: a 10 m wide passable
      // band is several ways side by side, not one)
      let ways = 0, run = 0;
      for (let j = 0; j <= nL; j++) { const ok = j < nL && thr(mid, j) <= Math.max(top, best + 0.02); if (ok) run++; else if (run) { ways += Math.max(1, Math.floor((run * DL) / 2.5)); run = 0; } }
      const nF = c.features.length;
      // (lowest a crux may be: a garden's climbing rocks; a ledge field's faces; a staircase's faces, which
      // widecrawl.js lowers on treads steeper than 15% (to the rating's lowest face less 0.04 m at 30%))
      const has = (f) => c.parts.some((p) => p.f === f), floor = has('steps') ? RT.step[0] - 0.1 : has('ledges') || has('slab') || has('notches') ? RT.step[0] - 0.06 : RT.crawl[0] - 0.06;
      const okLow = best >= floor, okHigh = best <= top, okWays = ways >= 2;
      const flag = rockCrux ? (okLow && okHigh && okWays ? 'ok ' : 'BAD') : '-- ';
      if (rockCrux && !(okLow && okHigh && okWays)) bad++;
      console.log(`  ${flag} ${String(c.n).padStart(2)} ${c.name.padEnd(18)} s ${c.s0.toFixed(0)}-${c.s1.toFixed(0)} ${types.padEnd(14)} easiest way's tallest rock ${best.toFixed(2)} m, ${ways} way(s) at the rating, ${nF} pieces${!okLow && rockCrux ? '  (a line under the rating)' : ''}${!okHigh && rockCrux ? '  (no line at the rating)' : ''}`);
    }
    // between the cruxes: the easiest way's tallest rock, per gap
    const gaps = []; let a = 16;
    for (const c of t.cruxes) { if (c.s0 - 2 - a > 6) gaps.push([a, c.s0 - 2]); a = c.s1 + 2; }
    if (t.length - 16 - a > 6) gaps.push([a, t.length - 16]);
    const vals = gaps.map(([p, q]) => minimax(Math.floor(p / DS), Math.ceil(q / DS)).best);
    console.log(`  between cruxes (${gaps.length} stretches): easiest way's tallest rock ${vals.length ? Math.min(...vals).toFixed(2) + '-' + Math.max(...vals).toFixed(2) : '-'} m`);
  }
  if (assert) { console.log(bad ? `AUDIT FAILED: ${bad} crux(es) not at their rating` : 'audit ok'); process.exit(bad ? 1 : 0); }
  process.exit(0);
}

// ---------------------------------------------------------------- drive
// plan: Viterbi over the corridor grid, lateral moves of one column per row
function plan(t, G, spec, from, dear, startLat = null) {
  const { nS, nL } = G, lim = spec.id === 'wrx' ? 0.24 : spec.id === 'taco' ? 0.5 : 0.56;
  const clear = spec.id === 'wrx' ? 0.18 : spec.id === 'taco' ? 0.24 : 0.26; // (rock under the diff housings / floor)
  const cst = new Float32Array(nS * nL).fill(Infinity), back = new Int8Array(nS * nL);
  const i0 = Math.max(0, Math.floor(from / DS));
  const f = (h) => (h <= lim ? (h / lim) ** 2 * 1.5 : 1.5 + 30 * (h - lim) + (h > lim + 0.12 ? 200 : 0)); // (a boulder a tyre can't climb: only if there is no other way)
  const edge = (i, j) => { const m = Math.min(j - G.lo[i], G.hi[i] - j) * DL; return m < 0.75 ? (0.75 - m) * 4 : 0; }; // (keep off the corridor's edge: the body, the edge rocks)
  const rc = (i, j) => edge(i, j) + f(G.track[i * nL + j]) + (G.belly[i * nL + j] > clear ? 3 + 40 * (G.belly[i * nL + j] - clear) + (G.belly[i * nL + j] > 0.45 ? 200 : 0) : 0) + 4 * Math.max(0, G.side[i * nL + j] - 0.25) + (dear.get(i * nL + j) || 0);
  // (from where the truck is, when re-planning after a stick: a line it can join)
  for (let j = G.lo[i0]; j <= G.hi[i0]; j++) cst[i0 * nL + j] = rc(i0, j) + (startLat === null ? Math.abs(j - G.half) * 0.02 : Math.abs((j - G.half) * DL - startLat) < 0.6 ? 0 : Infinity);
  for (let i = i0 + 1; i < nS; i++) for (let j = G.lo[i]; j <= G.hi[i]; j++) {
    let b = Infinity, bk = 0;
    const K = i % 4 ? 0 : 1; // (one column every fourth row: 14 degrees at most, a line a 5 m truck can follow)
    for (let k = -K; k <= K; k++) { const v = cst[(i - 1) * nL + j + k] + (k ? 0.12 : 0); if (j + k >= 0 && j + k < nL && v < b) { b = v; bk = k; } }
    cst[i * nL + j] = b + rc(i, j); back[i * nL + j] = bk;
  }
  let bj = G.half, bv = Infinity; for (let j = 0; j < nL; j++) if (cst[(nS - 1) * nL + j] < bv) { bv = cst[(nS - 1) * nL + j]; bj = j; }
  const lat = new Float32Array(nS);
  for (let i = nS - 1; i >= i0; i--) { lat[i] = (bj - G.half) * DL; bj += back[i * nL + bj]; }
  // (smooth the line a little: a truck can't follow a 0.25 m staircase)
  const out = Float32Array.from(lat);
  for (let i = i0 + 1; i < nS - 1; i++) out[i] = (lat[i - 1] + lat[i] + lat[i + 1]) / 3;
  return out;
}

const ids = (process.argv[2] || 'lc70,taco,wrx').split(','), secs = +(process.argv[3] || 1200);
const grids = new Map();
for (const id of ids) {
  const spec = withStuds(ALL_VEHICLES.find((v) => v.id === id)), res = []; // STUDS=1: studded tyres (garage) [snow]
  for (const t of wide) {
    if (!grids.has(t)) grids.set(t, corridorGrid(t));
    const G = grids.get(t), dear = new Map();
    let line = plan(t, G, spec, 0, dear);
    const pid = ROADS.length + TRAILS.indexOf(t), p0 = pathPoint(t, 4);
    const car = new Vehicle(RAPIER, world, spec, terrain, { x: p0.x, y: heightAt(p0.x, p0.z) + spec.tire.radius - spec.axleY + 0.5, z: p0.z }, Math.atan2(-p0.tx, -p0.tz));
    car.airedDown = true; const d = car.dt; d.range = spec.ranges.low ? 'low' : 'high'; d.gear = 1; d.lockF = spec.lockers.front; d.lockR = true;
    const inp = { throttle: 0, brake: 0, steer: 0 };
    let s = 4, best = 4, bestT = 0, el = 0, maxRoll = 0, offT = 0, flips = 0, recov = 0, lastBest = 4, lastT = 0, backing = 0, stuckAt = [];
    const latAt = (q) => { const i = Math.min(G.nS - 1, Math.max(0, Math.round(q / DS))); return line[i]; };
    for (let i = 0; i < secs / H; i++) {
      el = i * H;
      if (i % 20 === 0) {
        const p = car.chassis.translation();
        let bs = s, bd = 1e9; for (let q = Math.max(0, s - 10); q < Math.min(t.length, s + 20); q += 0.5) { const pp = pathPoint(t, q); const dd = Math.hypot(pp.x - p.x, pp.z - p.z); if (dd < bd) { bd = dd; bs = q; } }
        s = bs; best = Math.max(best, s);
        if (cellPath(p.x, p.z) !== pid) offT += 20 * H;
        if (best > lastBest + 0.5) { lastBest = best; lastT = el; bestT = el; }
        const { heading, roll } = car.attitude(); maxRoll = Math.max(maxRoll, Math.abs(roll));
        if (process.env.DEBUG && i % 400 === 0) { const pc = pathPoint(t, s), ln = (p.x - pc.x) * -pc.tz + (p.z - pc.z) * pc.tx, a = car.attitude(); console.log(`    t ${el.toFixed(0)} s ${s.toFixed(1)} lat ${ln.toFixed(2)} plan ${latAt(s).toFixed(2)} v ${car.speed().toFixed(2)} thr ${inp.throttle.toFixed(2)} gear ${d.gear} pitch ${(a.pitch * 57.3).toFixed(0)} roll ${(a.roll * 57.3).toFixed(0)} wheels ${car.wheelState.map((w) => (w.grounded ? "g" : "-") + (w.slip ?? 0).toFixed?.(1)).join(' ')}`); }
        if (car.upsideDown()) { flips++; break; }
        if (s >= t.length - 6) break;
        if (backing > 0) {
          backing -= 20 * H;
          d.gear = backing > 0 ? -1 : 1;
          const vb = Math.abs(car.speed()); inp.throttle = backing > 0 && vb < 0.7 ? 0.35 : 0; inp.brake = backing > 0 && vb > 1.0 ? 0.6 : 0; inp.steer = 0;
          if (backing <= 0) { lastT = el; }
        } else {
          if (el - lastT > 40 && recov >= 12) break; // (given up: out of recoveries and still stuck)
          if (el - lastT > 12 && recov < 12) {
            // stuck: back off and make the spot dear for the next plan
            recov++; backing = 4.5; stuckAt.push(+s.toFixed(0));
            if (process.env.DEBUG) { // what it is stuck on: each part's contacts (rock top above the ground there)
              const parts = [['chassis', car.chassis], ['frontAxle', car.axles[0]?.body], ['rearAxle', car.axles[1]?.body], ...car.wheels.map((w, k) => ['wheel' + k, w])];
              for (const [nm, b] of parts.filter((q) => q[1])) for (let k = 0; k < b.numColliders(); k++) { const col = b.collider(k); world.contactPairsWith(col, (o) => world.contactPair(col, o, (m) => { let n = 0; for (let q = 0; q < m.numContacts(); q++) if (m.contactDist(q) < 0.02) n++; if (!n) return; const op = o.translation(), rk = terrain.rockHandles.has(o.handle); console.log(`      ${nm} touches ${rk ? 'rock' : o.handle === terrain.ground.handle ? 'ground' : 'other'} (${n} pts)${rk ? ` at ${op.x.toFixed(1)},${op.z.toFixed(1)}` : ''}`); })); }
              console.log(`    stuck at s ${s.toFixed(1)}, wheels ${car.wheelState.map((w) => (w.grounded ? 'g' : '-') + (w.slip ?? 0).toFixed(1)).join(' ')}`);
            }
            const pc = pathPoint(t, s), latNow = (p.x - pc.x) * -pc.tz + (p.z - pc.z) * pc.tx, jc = Math.round(latNow / DL) + G.half;
            for (let ii = Math.max(0, Math.floor((s - 1) / DS)); ii < Math.min(G.nS, Math.ceil((s + 6) / DS)); ii++) for (let jj = jc - 6; jj <= jc + 6; jj++) dear.set(ii * G.nL + jj, (dear.get(ii * G.nL + jj) || 0) + 40);
            line = plan(t, G, spec, Math.max(0, s - 2.5), dear, latNow);
            continue;
          }
          d.gear = 1;
          const la = Math.min(t.length, s + 2.5 + spec.wheelbase * 0.6), lk = pathPoint(t, la), o = latAt(la);
          const look = { x: lk.x - lk.tz * o, z: lk.z + lk.tx * o };
          let err = Math.atan2(-(look.x - p.x), -(look.z - p.z)) - heading; err = Math.atan2(Math.sin(err), Math.cos(err));
          inp.steer = Math.max(-1, Math.min(1, err * 2.2));
          const v = car.speed();
          inp.throttle = v < 0.3 ? Math.min(1.0, inp.throttle + 0.02) : v < 0.6 ? Math.min(0.6, inp.throttle + 0.02) : v > 1.6 ? Math.max(0.05, inp.throttle - 0.05) : inp.throttle;
        }
      }
      car.step(inp, H);
    }
    const done = best >= t.length - 6;
    const pe = car.chassis.translation(), pc = pathPoint(t, s), latNow = (pe.x - pc.x) * -pc.tz + (pe.z - pc.z) * pc.tx;
    res.push(`${t.name.split(' ')[0]}(${t.diff}) ${best.toFixed(0)}/${t.length.toFixed(0)}m ${done ? 'done ' + el.toFixed(0) + 's' : (flips ? 'ROLLED' : 'STUCK') + ` at s ${s.toFixed(0)} lat ${latNow.toFixed(1)} (got there in ${bestT.toFixed(0)} s)`} roll ${(maxRoll * 57.3).toFixed(0)}deg recoveries ${recov}${stuckAt.length ? ' [' + stuckAt.join(',') + ']' : ''}${offT > 1 ? ` off-corridor ${offT.toFixed(0)}s` : ''}`);
    console.log(`${id.padEnd(5)} ${res.at(-1)}`);
    car.destroy();
  }
}
