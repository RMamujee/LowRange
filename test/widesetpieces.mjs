// Set-piece trails (src/maps/wide_setpieces.js: the double blacks on the island and the desert): can a
// truck get through, piece by piece and end to end?
//
// The planner reads the real surface (rays from above against the heightfield and every rock
// collider, every 0.2 m over the corridor) and, for a truck centred at (s, lat) facing along the
// trail, works out where its four tyres would stand (the highest surface under each tyre's patch),
// the roll and pitch that gives, the tallest step under each tyre in the next 0.4 m, and whether
// the axle housings and the belly clear the surface between the tyres. Its line is the cheapest
// way through on that (Viterbi over 0.2 m rows, a 0.2 m lateral step every third row at most: 18
// degrees off the trail): steps over the rig's climb are dear, roll over about 24 degrees very dear,
// a housing or belly on rock dear. The driver steers the front axle onto the line 1.3 m ahead
// (4-Low, both lockers, aired down, 0.4-1.2 m/s, slower where the line is hard); stuck for 10 s it
// backs off 3 s (5.5 s from the fourth time) and re-plans with the spot made dear (at most 14 times on a piece, 40 end to end;
// eight times in a row at one spot and it gives up).
//
// There is no lane and no marked line on these trails: the line is the planner's own reading of
// the rock, as a driver's would be. It is proof that a way exists for the rig, not a route.
//
// usage: MAP=jungle|desert node test/widesetpieces.mjs [rig=lc70] [trail filter] [piece filter | * | all | audit]
//   piece filter (`*`: every piece): drive each matching piece on its own (spawned 6 m before it, done
//   3 m past it, 120 s each); `all` (default): the whole trail end to end (1800 s); `audit`: no driving
//   (see below). ASSERT=1: exit 1 unless every run finished / the audit passed. DEBUG=1: state every
//   2 s and what it is stuck on. LINE=1: print the planned line. SECS=<n>: time per run.
import RAPIER from '@dimforge/rapier3d-compat';
import { generateRocks, generateTrees, buildTerrainPhysics, heightAt, TRAILS, pathPoint } from '../src/terrain.js';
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
const rigId = process.argv[2] || 'lc70', tf = (process.argv[3] || '').toLowerCase(), pf = (process.argv[4] || 'all').toLowerCase();
const spec = withStuds(ALL_VEHICLES.find((v) => v.id === rigId)); // STUDS=1: studded tyres (garage) [snow]
const trails = TRAILS.filter((t) => t.pieces && t.name.toLowerCase().includes(tf));

// ---- the surface over the corridor, in (s, lat) ----
const DS = 0.2, DL = 0.2;
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
function surfAt(x, z) {
  const g = heightAt(x, z); ray.origin = { x, y: g + 8, z };
  const hit = world.castRay(ray, 9, true, undefined, undefined, undefined, undefined, (c) => terrain.rockHandles.has(c.handle));
  return hit ? Math.max(g, g + 8 - hit.timeOfImpact) : g;
}
function surface(t) {
  const half = Math.ceil((t.maxHalf + 1.5) / DL), nL = 2 * half + 1, nS = Math.floor(t.length / DS) + 1;
  const h = new Float32Array(nS * nL), wl = new Float32Array(nS), wr = new Float32Array(nS);
  for (let i = 0; i < nS; i++) {
    const s = i * DS, p = pathPoint(t, s), w = t.halfWidthAt(s); wl[i] = w.left; wr[i] = w.right;
    for (let j = 0; j < nL; j++) { const lat = (j - half) * DL; h[i * nL + j] = surfAt(p.x - p.tz * lat, p.z + p.tx * lat); }
  }
  return { half, nL, nS, h, wl, wr, at: (i, j) => h[Math.max(0, Math.min(nS - 1, i)) * nL + Math.max(0, Math.min(nL - 1, j))] };
}

// ---- cost of the truck centred at row i, column j ----
function costField(t, S) {
  const { nS, nL, half } = S, C = new Float32Array(nS * nL).fill(1e6), D = new Float32Array(nS * nL).fill(9);
  C.D = D;
  const wb = spec.wheelbase, tr = spec.track / 2, ai = Math.round(wb / 2 / DS), tj = Math.round(tr / DL);
  const climb = rigId === 'lc70' ? 0.5 : rigId === 'taco' ? 0.42 : 0.24, clear = rigId === 'wrx' ? 0.16 : 0.27;
  const tyre = (i, j) => { let m = -1e9; for (let a = -1; a <= 1; a++) for (let b = 0; b <= 1; b++) m = Math.max(m, S.at(i + a, j + (j > half ? b : -b))); return m; };
  const stepAt = (i, j) => { let m = 0; for (let a = 1; a <= 3; a++) m = Math.max(m, S.at(i + a, j) - S.at(i + a - 1, j), S.at(i + a, j + 1) - S.at(i + a - 1, j + 1), S.at(i + a, j - 1) - S.at(i + a - 1, j - 1)); return m; };
  for (let i = 0; i < nS; i++) for (let j = 0; j < nL; j++) {
    const lat = (j - half) * DL;
    if (lat > S.wl[i] - 1.0 || lat < -S.wr[i] + 1.0) continue;
    const fl = tyre(i + ai, j + tj), fr = tyre(i + ai, j - tj), rl = tyre(i - ai, j + tj), rr = tyre(i - ai, j - tj);
    const roll = Math.atan(((fl + rl) - (fr + rr)) / 2 / spec.track), pitch = Math.atan(((fl + fr) - (rl + rr)) / 2 / wb);
    const twist = Math.abs((fl - fr) - (rl - rr));
    const step = Math.max(stepAt(i + ai, j + tj), stepAt(i + ai, j - tj), stepAt(i - ai, j + tj), stepAt(i - ai, j - tj));
    // axle housings (at each axle, between the tyres) and the belly (between the axles)
    let hous = 0, belly = 0;
    for (const [ia, a, b] of [[i + ai, fl, fr], [i - ai, rl, rr]]) for (let k = -1; k <= 1; k++) hous = Math.max(hous, S.at(ia, j + k) - (Math.min(a, b) + clear));
    const mid = (fl + fr + rl + rr) / 4;
    for (let a = -ai + 3; a <= ai - 3; a += 2) for (let k = -2; k <= 2; k++) belly = Math.max(belly, S.at(i + a, j + k) - (mid + 0.42));
    let c = 1 + 2 * Math.max(0, Math.abs(roll) - 0.2) ** 2 * 40 + (Math.abs(roll) > 0.42 ? 400 : 0) + 3 * Math.max(0, Math.abs(pitch) - 0.38) * 10
      + (step > climb ? 30 + 300 * (step - climb) : 4 * (step / climb) ** 2) + (twist > 0.7 ? 20 * (twist - 0.7) : 0)
      + (hous > 0 ? 12 + 120 * hous : 0) + (belly > 0 ? 8 + 80 * belly : 0);
    const m = Math.min(S.wl[i] - lat, lat + S.wr[i]); if (m < 1.6) c += (1.6 - m) * 6;
    C[i * nL + j] = c;
    // difficulty for the audit: 1 = a full-size problem (a 0.4 m step under a tyre, 15 degrees of roll,
    // 20 of pitch, 0.45 m of cross-axle twist, or rock against an axle housing)
    D[i * nL + j] = Math.max(step / 0.4, Math.abs(roll) / 0.26, Math.abs(pitch) / 0.35, twist / 0.45, hous > 0 ? 1 : 0);
  }
  return C;
}
function plan(S, C, i0, i1, startJ, dear) {
  const { nL } = S, n = i1 - i0 + 1, acc = new Float32Array(n * nL).fill(Infinity), back = new Int8Array(n * nL);
  for (let j = 0; j < nL; j++) acc[j] = (startJ === null ? 0 : Math.abs(j - startJ) <= 2 ? 0 : Infinity) + C[i0 * nL + j] + (dear.get(i0 * nL + j) || 0);
  for (let r = 1; r < n; r++) {
    const i = i0 + r;
    for (let j = 0; j < nL; j++) {
      let b = Infinity, bk = 0;
      const K = i % 3 ? 0 : 1; for (let k = -K; k <= K; k++) { const jj = j + k; if (jj < 0 || jj >= nL) continue; const v = acc[(r - 1) * nL + jj] + (k ? 0.4 : 0); if (v < b) { b = v; bk = k; } }
      acc[r * nL + j] = b + C[i * nL + j] + (dear.get(i * nL + j) || 0); back[r * nL + j] = bk;
    }
  }
  let bj = 0, bv = Infinity; for (let j = 0; j < nL; j++) if (acc[(n - 1) * nL + j] < bv) { bv = acc[(n - 1) * nL + j]; bj = j; }
  const line = new Float32Array(S.nS).fill(NaN);
  for (let r = n - 1; r >= 0; r--) { line[i0 + r] = (bj - S.half) * DL; bj += back[r * nL + bj]; }
  // smooth (a truck follows a curve, not a staircase)
  const out = Float32Array.from(line);
  for (let i = i0 + 4; i <= i1 - 4; i++) { let a = 0; for (let k = -4; k <= 4; k++) a += line[i + k]; out[i] = a / 9; }
  return { line: out, cost: bv / n };
}

function drive(t, S, C, sA, sB, secs, maxRec = 14) {
  const i0 = Math.max(0, Math.floor(sA / DS)), i1 = Math.min(S.nS - 1, Math.ceil(sB / DS)), dear = new Map();
  let { line } = plan(S, C, i0, i1, null, dear);
  if (process.env.LINE) { let o = ''; for (let i = i0; i <= i1; i += 10) o += `${(i * DS).toFixed(0)}:${line[i].toFixed(1)} `; console.log('    line', o); }
  const latAt = (s) => { const i = Math.max(i0, Math.min(i1, Math.round(s / DS))); return line[i]; };
  const p0 = pathPoint(t, sA), l0 = latAt(sA + 0.5), x0 = p0.x - p0.tz * l0, z0 = p0.z + p0.tx * l0;
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: x0, y: surfAt(x0, z0) + spec.tire.radius - spec.axleY + 0.4, z: z0 }, Math.atan2(-p0.tx, -p0.tz));
  car.airedDown = true; const d = car.dt; d.range = spec.ranges.low ? 'low' : 'high'; d.gear = 1; d.lockF = spec.lockers.front; d.lockR = true;
  const inp = { throttle: 0, brake: 0, steer: 0 };
  let s = sA, best = sA, lastT = 0, backing = 0, recov = 0, maxRoll = 0, el = 0, flipped = false;
  const stuckAt = [];
  for (let k = 0; k < secs / H; k++) {
    el = k * H;
    if (k % 20 === 0) {
      const p = car.chassis.translation();
      let bs = s, bd = 1e9; for (let q = Math.max(0, s - 6); q < Math.min(t.length, s + 10); q += 0.25) { const pp = pathPoint(t, q), dd = Math.hypot(pp.x - p.x, pp.z - p.z); if (dd < bd) { bd = dd; bs = q; } }
      s = bs;
      if (s > best + 0.4) { best = s; lastT = el; }
      const { heading, roll } = car.attitude(); maxRoll = Math.max(maxRoll, Math.abs(roll));
      if (car.upsideDown()) { flipped = true; break; }
      if (s >= sB) break;
      if (process.env.DEBUG && k % 400 === 0) { const pc = pathPoint(t, s), ln = (p.x - pc.x) * -pc.tz + (p.z - pc.z) * pc.tx, a = car.attitude(); console.log(`    t ${el.toFixed(0)} s ${s.toFixed(1)} lat ${ln.toFixed(2)} plan ${latAt(s).toFixed(2)} v ${car.speed().toFixed(2)} pitch ${(a.pitch * 57.3).toFixed(0)} roll ${(a.roll * 57.3).toFixed(0)}`); }
      if (backing > 0) {
        backing -= 20 * H; d.gear = backing > 0 ? -1 : 1;
        const vb = Math.abs(car.speed()); inp.throttle = backing > 0 && vb < 0.6 ? 0.45 : 0; inp.brake = backing > 0 && vb > 1.0 ? 0.6 : 0; inp.steer = 0;
        if (backing <= 0) lastT = el;
      } else {
        if (el - lastT > 10) {
          const last = stuckAt.slice(-8); if (recov >= maxRec || (last.length === 8 && Math.max(...last) - Math.min(...last) < 3)) break; // (given up: out of tries, or eight in a row at one spot)
          recov++; stuckAt.push(+s.toFixed(0));
          // (later tries back further, and after three at one spot well back, for room to come at it from another side)
          const near3 = stuckAt.length >= 3 && stuckAt.slice(-3).every((q) => Math.abs(q - s) < 3);
          backing = near3 ? 9 : recov > 3 ? 5.5 : 3;
          if (process.env.DEBUG) { // what it is stuck on: each part's contacts
            const parts = [['chassis', car.chassis], ['frontAxle', car.axles[0]?.body], ['rearAxle', car.axles[1]?.body], ...car.wheels.map((w, k) => ['wheel' + k, w])];
            for (const [nm, b] of parts.filter((q) => q[1])) for (let k = 0; k < b.numColliders(); k++) { const col = b.collider(k); world.contactPairsWith(col, (o) => world.contactPair(col, o, (m) => { let n = 0; for (let q = 0; q < m.numContacts(); q++) if (m.contactDist(q) < 0.02) n++; if (n) console.log(`      ${nm} touches ${terrain.rockHandles.has(o.handle) ? 'rock' : o.handle === terrain.ground.handle ? 'ground' : 'other'} (${n} pts)`); })); }
            const pc = pathPoint(t, s); console.log(`    stuck at s ${s.toFixed(1)} lat ${((p.x - pc.x) * -pc.tz + (p.z - pc.z) * pc.tx).toFixed(2)} plan ${latAt(s).toFixed(2)}, wheels ${car.wheelState.map((w) => (w.grounded ? 'g' : '-') + (w.slip ?? 0).toFixed(1)).join(' ')}`);
          }
          const pc = pathPoint(t, s), latNow = (p.x - pc.x) * -pc.tz + (p.z - pc.z) * pc.tx, jc = Math.round(latNow / DL) + S.half;
          for (let ii = Math.max(0, Math.floor((s - 0.5) / DS)); ii < Math.min(S.nS, Math.ceil((s + 5) / DS)); ii++) for (let jj = jc - 5; jj <= jc + 5; jj++) dear.set(ii * S.nL + jj, (dear.get(ii * S.nL + jj) || 0) + 25 + 10 * recov);
          const si = Math.max(i0, Math.floor((s - 3) / DS));
          ({ line } = plan(S, C, Math.max(i0, si - (near3 ? 20 : 0)), i1, near3 || recov % 3 === 0 ? null : jc, dear)); // (mostly from where the truck is; every third time, or stuck again at one spot, anywhere)
          continue;
        }
        d.gear = 1;
        // steer the front axle onto the line a short way ahead (tight gaps need it within a few cm)
        const v = car.speed(), fx = -Math.sin(heading), fz = -Math.cos(heading), Fx = p.x + fx * spec.wheelbase / 2, Fz = p.z + fz * spec.wheelbase / 2;
        const la = Math.min(t.length, s + spec.wheelbase / 2 + 1.3 + 0.8 * Math.abs(v)), lk = pathPoint(t, la), o = latAt(la);
        let err = Math.atan2(-(lk.x - lk.tz * o - Fx), -(lk.z + lk.tx * o - Fz)) - heading; err = Math.atan2(Math.sin(err), Math.cos(err));
        inp.steer = Math.max(-1, Math.min(1, err * 3.0));
        // slow where the line is hard or tight (the cost along the next 4 m)
        let hard = 0; for (let q = 0; q < 4; q += DS) { const i = Math.round((s + q) / DS), j = Math.round(latAt(s + q) / DL) + S.half; if (i < S.nS && j >= 0 && j < S.nL) hard = Math.max(hard, C[i * S.nL + j]); }
        const vmax = hard > 25 ? 0.4 : hard > 8 ? 0.7 : 1.2;
        inp.brake = v > vmax + 0.4 ? 0.4 : 0;
        inp.throttle = v < 0.25 ? Math.min(1.0, inp.throttle + 0.03) : v < vmax * 0.6 ? Math.min(0.75, inp.throttle + 0.02) : v > vmax ? Math.max(0.0, inp.throttle - 0.06) : inp.throttle;
      }
    }
    car.step(inp, H);
  }
  car.destroy();
  return { done: best >= sB - 0.5, best, el, recov, stuckAt, maxRoll: maxRoll * 57.3, flipped };
}

let fails = 0;
// ---- audit (no driving): no bypass, no lane, no repeated template ----
//   no bypass: in every piece, every line a truck could take (lateral moves up to one 0.2 m column per
//              0.2 m row) meets at least one real problem: difficulty 0.75 or more (see costField: a
//              0.3 m step under a tyre, 11 degrees of roll, 15 of pitch, 0.34 m of twist; 1 is the
//              Cruiser's square-ledge limit, and the field repair keeps one line through every field under it);
//   no lane:   no easy stretch (difficulty under 0.35 all the way) runs through more than 60% of a piece;
//   no repeat: no piece type twice on one trail; no two set-piece trails with the same run of types,
//              and none sharing more than 80% of their types.
if (pf === 'audit') {
  for (const t of trails) {
    const S = surface(t), C = costField(t, S), D = C.D, { nL } = S;
    const types = t.pieces.map((c) => c.type), dup = types.filter((q, k) => types.indexOf(q) !== k);
    console.log(`${t.name} (${t.length.toFixed(0)} m): ${t.pieces.length} pieces, ${new Set(types).size} kinds${dup.length ? `, REPEATED: ${dup.join(', ')}` : ''}`);
    if (dup.length) fails++;
    for (const c of t.pieces) {
      const i0 = Math.max(0, Math.floor(c.s0 / DS)), i1 = Math.min(S.nS - 1, Math.ceil(c.s1 / DS));
      // minimax: the easiest line's hardest moment
      let row = new Float32Array(nL), easy = new Float32Array(nL), longest = 0;
      for (let j = 0; j < nL; j++) { row[j] = D[i0 * nL + j]; easy[j] = D[i0 * nL + j] < 0.35 ? 1 : 0; }
      for (let i = i0 + 1; i <= i1; i++) {
        const nr = new Float32Array(nL), ne = new Float32Array(nL);
        for (let j = 0; j < nL; j++) {
          let b = Infinity, e = 0;
          for (let k = -1; k <= 1; k++) { const jj = j + k; if (jj < 0 || jj >= nL) continue; b = Math.min(b, row[jj]); e = Math.max(e, easy[jj]); }
          const d = D[i * nL + j]; nr[j] = Math.max(b, d); ne[j] = d < 0.35 ? e + 1 : 0; longest = Math.max(longest, ne[j]);
        }
        row = nr; easy = ne;
      }
      let best = Infinity; for (let j = 0; j < nL; j++) best = Math.min(best, row[j]);
      const run = longest * DS, okB = best >= 0.75, okL = run <= 0.6 * c.len;
      if (!okB || !okL) fails++;
      console.log(`  ${okB && okL ? 'ok ' : 'BAD'} ${c.name.padEnd(20)} ${c.type.padEnd(9)} ${c.len} m: easiest line's hardest moment ${best.toFixed(2)}${okB ? '' : ' (a bypass)'}, longest easy run ${run.toFixed(1)} m${okL ? '' : ' (a lane)'}`);
    }
  }
  // (the other maps' set-piece trails too: the templates must differ across the island, the desert
  // and the snow map's Icefall Stair)
  const others = ['jungle', 'desert', 'snow'].filter((m) => m !== (process.env.MAP || 'park'));
  const O = { TRAILS: [] };
  for (const m of others) O.TRAILS.push(...(await import(`../src/maps/${m}.js`)).TRAILS);
  const all = [...TRAILS, ...O.TRAILS].filter((t) => t.pieces);
  for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
    const A = all[a].pieces.map((c) => c.type), B = all[b].pieces.map((c) => c.type), sa = new Set(A), sb = new Set(B), inter = [...sa].filter((q) => sb.has(q)).length;
    const jac = inter / new Set([...A, ...B]).size;
    if (A.join() === B.join() || jac > 0.8) { fails++; console.log(`  SAME TEMPLATE: ${all[a].name} / ${all[b].name} (${(jac * 100).toFixed(0)}% shared kinds)`); }
  }
  console.log(fails ? `AUDIT: ${fails} problem(s)` : 'audit ok');
  process.exit(process.env.ASSERT && fails ? 1 : 0);
}
for (const t of trails) {
  const t0 = Date.now(), S = surface(t), C = costField(t, S);
  console.log(`${t.name} (${t.length.toFixed(0)} m, ${t.pieces.length} pieces; surface + costs ${((Date.now() - t0) / 1000).toFixed(0)} s) ${rigId}`);
  if (pf === 'all') {
    const r = drive(t, S, C, 4, t.length - 6, +(process.env.SECS || 1800), 40);
    console.log(`  END TO END ${r.done ? `done in ${r.el.toFixed(0)} s (${(r.el / 60).toFixed(1)} min)` : `${r.flipped ? 'ROLLED' : 'STUCK'} at s ${r.best.toFixed(0)} after ${r.el.toFixed(0)} s`}, recoveries ${r.recov}${r.stuckAt.length ? ' [' + r.stuckAt.join(',') + ']' : ''}, worst roll ${r.maxRoll.toFixed(0)} deg`);
    if (!r.done) fails++;
    for (const c of t.pieces) { const inP = r.stuckAt.filter((q) => q >= c.s0 - 3 && q <= c.s1 + 1).length; if (inP) console.log(`    ${c.name}: ${inP} recoveries`); }
    continue;
  }
  for (const c of t.pieces) {
    if (pf !== '*' && !c.name.toLowerCase().includes(pf)) continue;
    const r = drive(t, S, C, Math.max(4, c.s0 - 6), Math.min(t.length - 6, c.s1 + 3), +(process.env.SECS || 120));
    console.log(`  ${r.done ? 'ok  ' : 'FAIL'} ${c.name.padEnd(18)} (${c.type}) ${r.done ? `${r.el.toFixed(0)} s` : `${r.flipped ? 'rolled' : 'stuck'} at s ${r.best.toFixed(1)} (${(r.best - c.s0).toFixed(1)} m in)`}, recoveries ${r.recov}${r.stuckAt.length ? ' [' + r.stuckAt.join(',') + ']' : ''}, worst roll ${r.maxRoll.toFixed(0)} deg`);
    if (!r.done) fails++;
  }
}
if (process.env.ASSERT && fails) { console.log(`${fails} run(s) not finished`); process.exit(1); }
