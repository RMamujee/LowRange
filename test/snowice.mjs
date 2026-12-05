// Snow and ice physics ([snow] in src/vehicle.js, the SNOW medium in src/mud.js, the Snow / Ice rows of
// MAT_INFO, studs in src/garage.js), on flat test pads built here (box ground, a material per pad, a
// soft snow layer over a synthetic grid), so the numbers don't depend on any map:
//  1. traction on ice from rest, plain vs studded, full vs gentle throttle; split-mu (ice / snow) with
//     open diffs vs lockers
//  2. braking from 50 km/h (run-up on tarmac): tarmac, packed snow, ice, ice with studs; locked vs gentle
//  3. parked on ice (gravity tilted): flat holds, a slope past the ice's grip slides, studs hold more
//  4. deep snow: parked sinkage by depth and pressure (flotation aired down)
//  5. deep snow: coasting from 20 km/h stops sooner the deeper it is; a second pass in the same tracks
//     rolls further (packed); the rear tyres in the front tyres' tracks pay less
//  6. a drift deeper than the belly: the low Rally Sedan high-centres, the Cruiser ploughs on
//  7. studs: the garage option, its grip multipliers, and nothing else changes without them
//   node test/snowice.mjs [quick]      (quick: the Cruiser only; ONLY=2,5 runs just those sections)
import RAPIER from '@dimforge/rapier3d-compat';
import { ALL_VEHICLES } from '../src/specs.js';
import { Vehicle } from '../src/vehicle.js';
import { GROUP_WORLD, MAT, MAT_INFO } from '../src/terrain.js';
import { makeGrid } from '../src/maps/common.js';
import { MudField, SNOW } from '../src/mud.js';
import { applyBuild, defaultBuild, sanitizeBuild, buildOptions } from '../src/garage.js';
await RAPIER.init();
const H = 1 / 200;
const quick = process.argv[2] === 'quick';
const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null, want = (n) => !only || only.includes(n); // ONLY=2,5: just those sections
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const base = (id) => ALL_VEHICLES.find((v) => v.id === id);
const specOf = (id, studs = false) => applyBuild(base(id), { ...defaultBuild(base(id)), studs });

// pads: [{ z0, z1, mat, depth }] along z (trucks drive towards -z), each its own box collider of
// that material; deep snow pads also get a soft layer `depth` m deep (GRID.vis over a flat floor at 0).
// split: { x: 0, left: mat, right: mat } splits every pad at x = 0 instead.
function makeWorld(pads, { tilt = 0, side = false } = {}) {
  const a = tilt / 57.2958, gx = side ? 9.81 * Math.sin(a) : 0, gz = side ? 0 : 9.81 * Math.sin(a);
  const world = new RAPIER.World({ x: gx, y: -9.81 * Math.cos(a), z: gz }); world.timestep = H; world.numSolverIterations = 8;
  const propInfo = new Map(), rockHandles = new Set();
  for (const p of pads) {
    const x0 = p.x0 ?? -40, x1 = p.x1 ?? 40;
    const c = world.createCollider(RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, 1, (p.z1 - p.z0) / 2).setTranslation((x0 + x1) / 2, -1, (p.z0 + p.z1) / 2).setFriction(1).setCollisionGroups(GROUP_WORLD));
    propInfo.set(c.handle, { mat: p.mat });
  }
  const terrain = { ground: { handle: -1 }, rockHandles, propInfo };
  const deep = pads.filter((p) => p.depth > 0);
  if (deep.length) {
    const g = makeGrid(800, 400), N1 = g.N1;
    for (let ix = 0; ix < N1; ix++) for (let iz = 0; iz < N1; iz++) {
      const x = -400 + ix * 2, z = -400 + iz * 2, k = ix * N1 + iz;
      const p = deep.find((q) => z >= q.z0 && z <= q.z1 && x >= (q.x0 ?? -40) && x <= (q.x1 ?? 40));
      g.GRID.mat[k] = p ? MAT.SNOW : MAT.DIRT; g.GRID.vis[k] = p ? p.depth : 0;
    }
    terrain.snow = new MudField(g, SNOW, MAT.SNOW);
  }
  return { world, terrain };
}
const place = (W, spec, z, x = 0, yaw = 0) => new Vehicle(RAPIER, W.world, spec, W.terrain, { x, y: spec.tire.radius - spec.axleY + 0.05, z }, yaw);
const run = (car, inp, secs, each) => { for (let i = 0; i < secs / H; i++) { car.step(inp, H); if (each && each(i * H)) return i * H; } return secs; };
const pos = (car) => car.chassis.translation();
const sinkOf = (car) => car.wheelState.reduce((a, w) => a + (w.sink || 0), 0) / 4;
const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : String(x));

// ---- 0. the surfaces
if (want(0)) {
  const S = MAT_INFO[MAT.SNOW], I = MAT_INFO[MAT.ICE];
  console.log(`     Snow mu ${S.mu} rr ${S.rr}; Ice mu ${I.mu} rr ${I.rr}`);
  const car = place(makeWorld([{ z0: -10, z1: 10, mat: MAT.ICE }]), specOf('lc70'), 0), cs = place(makeWorld([{ z0: -10, z1: 10, mat: MAT.ICE }]), specOf('lc70', true), 0);
  const g = (c, m, s) => c.tyreGrip(m, s).mu;
  console.log(`     rolling / sliding grip: ice ${fmt(g(car, MAT.ICE, false), 3)} / ${fmt(g(car, MAT.ICE, true), 3)}, studded ${fmt(g(cs, MAT.ICE, false), 3)} / ${fmt(g(cs, MAT.ICE, true), 3)}; packed snow ${fmt(g(car, MAT.SNOW, false), 3)} / studded ${fmt(g(cs, MAT.SNOW, false), 3)}; rock ${fmt(g(car, MAT.ROCK, false), 3)} / studded ${fmt(g(cs, MAT.ROCK, false), 3)}; tarmac ${fmt(g(car, MAT.TARMAC, false), 3)} / studded ${fmt(g(cs, MAT.TARMAC, false), 3)}`);
  check(g(car, MAT.ICE, false) > 0.09 && g(car, MAT.ICE, false) < 0.15 && g(car, MAT.ICE, true) < 0.085, 'ice: about 0.12 rolling, under 0.085 sliding');
  check(g(cs, MAT.ICE, false) >= 0.3 && g(cs, MAT.ICE, false) <= 0.4 && g(cs, MAT.ICE, true) > 0.25, 'studs on ice: 0.3-0.4 rolling, over 0.25 sliding');
  check(g(car, MAT.SNOW, false) > 0.27 && g(car, MAT.SNOW, false) < 0.33 && g(cs, MAT.SNOW, false) > g(car, MAT.SNOW, false), 'packed snow about 0.3, a little more with studs');
  check(g(cs, MAT.ROCK, false) < g(car, MAT.ROCK, false) && g(cs, MAT.TARMAC, false) < g(car, MAT.TARMAC, false), 'studs a little worse on rock and tarmac');
}

// ---- 1. traction on ice
if (want(1)) {
  const out = [];
  for (const id of quick ? ['lc70'] : ['lc70', 'taco', 'wrx']) {
    const r = {};
    for (const studs of [false, true]) for (const thr of [1, 0.25]) {
      const W = makeWorld([{ z0: -300, z1: 20, mat: MAT.ICE }]), car = place(W, specOf(id, studs), 0);
      run(car, { throttle: 0, brake: 1, steer: 0 }, 1);
      car.dt.gear = 1; car.dt.range = 'high';
      let slip = 0, n = 0;
      const t = run(car, { throttle: thr, brake: 0, steer: 0 }, 25, () => { slip += car.wheelState.reduce((a, w) => a + (w.slip || 0), 0) / 4; n++; return car.speed() * 3.6 >= 20; });
      r[`${studs ? 'S' : 'P'}${thr}`] = { t, slip: slip / n };
      W.world.free();
    }
    out.push(r);
    console.log(`     ${id} 0-20 km/h on ice (1st high): plain full ${fmt(r.P1.t)} s (slip ${fmt(r.P1.slip)} m/s), plain gentle ${fmt(r['P0.25'].t)} s (${fmt(r['P0.25'].slip)}), studded full ${fmt(r.S1.t)} s (${fmt(r.S1.slip)}), studded gentle ${fmt(r['S0.25'].t)} s (${fmt(r['S0.25'].slip)})`);
    check(r.S1.t < r.P1.t * 0.6, `${id}: studs get off the line on ice much faster at full throttle`);
    check(r['P0.25'].slip < r.P1.slip, `${id}: gentle throttle spins the tyres less on ice`);
  }
  // split-mu: left wheels on ice, right on packed snow; open diffs vs lockers, gentle throttle, 1st low
  const r = {};
  for (const lock of [false, true]) {
    const W = makeWorld([{ z0: -300, z1: 20, mat: MAT.ICE, x0: -40, x1: 0 }, { z0: -300, z1: 20, mat: MAT.SNOW, x0: 0, x1: 40 }]);
    const sp = structuredClone(specOf('taco')); delete sp.lsd; // an open-diff Pickup (no LSD) so the lockers are the only help
    const car = place(W, sp, 0);
    run(car, { throttle: 0, brake: 1, steer: 0 }, 1);
    car.dt.gear = 1; car.dt.range = 'high'; car.dt.fourWD = false; car.dt.lockR = lock;
    const z0 = pos(car).z;
    run(car, { throttle: 0.6, brake: 0, steer: 0 }, 8);
    r[lock] = z0 - pos(car).z;
    W.world.free();
  }
  console.log(`     split-mu (left ice, right packed snow), Pickup 2WD open rear 8 s at 60%: ${fmt(r.false)} m; rear locker: ${fmt(r.true)} m`);
  check(r.true > r.false * 1.5, 'split-mu: the rear locker gets the Pickup moving where the open diff spins the ice-side tyre');
}

// ---- 2. braking from 50 km/h
if (want(2)) {
  const res = {};
  const cases = [['tarmac', MAT.TARMAC, false, 1], ['snow', MAT.SNOW, false, 1], ['ice', MAT.ICE, false, 1], ['ice studs', MAT.ICE, true, 1], ...[0.07, 0.09, 0.11].map((b) => [`ice gentle ${b}`, MAT.ICE, false, b]), ...[0.2, 0.25, 0.3].map((b) => [`ice studs gentle ${b}`, MAT.ICE, true, b])];
  // (gentle: the best of a few steady pedal pressures, as a driver feeling for the edge of lock-up would brake)
  for (const id of quick ? ['lc70'] : ['lc70', 'wrx']) {
    for (const [name, mat, studs, brake] of cases) {
      // run-up on tarmac (z > 0), brake on the test surface from z = 0
      const W = makeWorld([{ z0: 0, z1: 400, mat: MAT.TARMAC }, { z0: -400, z1: 0, mat }]);
      const car = place(W, specOf(id, studs), 100);
      run(car, { throttle: 0, brake: 1, steer: 0 }, 1);
      car.dt.range = 'high'; car.dt.gear = 1;
      let shifted = 0;
      run(car, { throttle: 1, brake: 0, steer: 0 }, 60, () => {
        const kmh = car.speed() * 3.6;
        if (car.dt.rpm > car.spec.engine.redline * 0.75 && car.dt.gear < car.spec.gears.length && shifted <= 0) { car.dt.gear++; shifted = 0.4; }
        shifted -= H;
        return kmh >= 50 || pos(car).z < 6;
      });
      // coast to the line holding 50 km/h-ish
      car.dt.gear = 0;
      run(car, { throttle: 0, brake: 0, steer: 0 }, 30, () => pos(car).z <= 0);
      const v0 = car.speed() * 3.6, z0 = pos(car).z;
      const t = run(car, { throttle: 0, brake, steer: 0 }, 60, () => car.speed() < 0.05);
      res[`${id} ${name}`] = { d: (z0 - pos(car).z) * (50 / v0) ** 2, v0, t };
      W.world.free();
    }
    const R = (n) => res[`${id} ${n}`];
    for (const g of ['ice gentle', 'ice studs gentle']) { const k = Object.keys(res).filter((q) => q.startsWith(`${id} ${g} `)).sort((a, b) => res[a].d - res[b].d)[0]; res[`${id} ${g}`] = { ...res[k], pedal: k.split(' ').pop() }; }
    console.log(`     ${id} braking (from ${fmt(R("tarmac").v0)}-${fmt(R("ice").v0)} km/h, scaled to 50 km/h by v²): tarmac ${fmt(R('tarmac').d)} m, packed snow ${fmt(R('snow').d)} m, ice locked ${fmt(R('ice').d)} m, ice gentle (pedal ${R('ice gentle').pedal}) ${fmt(R('ice gentle').d)} m, ice studded locked ${fmt(R('ice studs').d)} m, studded gentle (pedal ${R('ice studs gentle').pedal}) ${fmt(R('ice studs gentle').d)} m`);
    check(R('ice').d > 4 * R('tarmac').d && R('ice').d > 100, `${id}: ice stops take over 100 m locked from 50 km/h, 4x tarmac`);
    check(R('ice studs').d < 0.5 * R('ice').d, `${id}: studs halve the stop on ice`);
    check(R('snow').d > 2 * R('tarmac').d && R('snow').d < R('ice').d, `${id}: packed snow between tarmac and ice`);
    check(R('ice gentle').d < R('ice').d, `${id}: on ice a gentle pedal (no lock-up) stops shorter than a locked one`);
  }
}

// ---- 3. parked on ice
if (want(3)) {
  const park = { throttle: 0, brake: 0, steer: 0, handbrake: true }, foot = { throttle: 0, brake: 1, steer: 0, handbrake: true };
  for (const id of quick ? ['lc70'] : ['lc70', 'taco', 'wrx']) {
    const out = [];
    const drift = (deg, side, studs, inp, secs = 20) => {
      const W = makeWorld([{ z0: -100, z1: 100, mat: MAT.ICE, x0: -100, x1: 100 }], { tilt: deg, side });
      const car = place(W, specOf(id, studs), 0);
      car.dt.gear = 0;
      run(car, inp, 3);
      const p0 = { ...pos(car) };
      let d = 0;
      run(car, inp, secs, (t) => { const p = pos(car); d = Math.max(d, Math.hypot(p.x - p0.x, p.z - p0.z)); return d > 3; });
      W.world.free();
      return d;
    };
    const flatP = drift(0, false, false, park), flatF = drift(0, false, false, foot), two = drift(2, false, false, park), twoS = drift(2, true, false, park);
    const tenF = drift(10, false, false, foot), tenFS = drift(10, false, true, foot), fifteenS = drift(15, false, true, foot);
    console.log(`     ${id} parked on ice, 20 s: flat park brake ${fmt(flatP * 1000)} mm, flat both brakes ${fmt(flatF * 1000)} mm, 2° nose up park brake ${fmt(two * 1000)} mm, 2° side-on ${fmt(twoS * 1000)} mm; 10° both brakes plain ${fmt(tenF, 2)} m, studded ${fmt(tenFS * 1000)} mm; 15° studded ${fmt(fifteenS * 1000)} mm`);
    check(flatP < 0.005 && flatF < 0.005, `${id}: parked on flat ice stays put (under 5 mm)`);
    check(two < 0.01 && twoS < 0.01, `${id}: 2° of ice holds on the parking brake`);
    check(tenF > 0.5, `${id}: 10° of ice is past plain tyres' grip: it slides`);
    check(tenFS < 0.01, `${id}: studded and braked it holds on 10° of ice`);
  }
}

// ---- 4. deep snow: parked sinkage
if (want(4)) {
  const res = {};
  for (const depth of [0.2, 0.35, 0.6]) for (const psi of ['road', 'trail', 'crawl']) {
    const W = makeWorld([{ z0: -50, z1: 50, mat: MAT.SNOW, depth }]);
    const sp = specOf('lc70'), car = place(W, sp, 0);
    car.tyre.set(car.tyre.P[psi]); // straight to that pressure
    run(car, { throttle: 0, brake: 1, steer: 0 }, 4);
    res[`${depth}${psi}`] = sinkOf(car);
    W.world.free();
  }
  console.log(`     Cruiser parked in snow, sinkage (32 / 18 / 10 psi): 0.20 m deep ${['road', 'trail', 'crawl'].map((p) => fmt(res[`0.2${p}`], 3)).join(' / ')}, 0.35 m ${['road', 'trail', 'crawl'].map((p) => fmt(res[`0.35${p}`], 3)).join(' / ')}, 0.60 m ${['road', 'trail', 'crawl'].map((p) => fmt(res[`0.6${p}`], 3)).join(' / ')}`);
  check(res['0.6road'] > res['0.35road'] && res['0.35road'] > res['0.2road'] * 0.99, 'deeper snow: deeper sinkage');
  check(res['0.35crawl'] < res['0.35road'] * 0.9 && res['0.6crawl'] < res['0.6road'] * 0.9, 'aired down floats: at least 10% less sinkage');
}

// ---- 5. deep snow: coasting, packing
if (want(5)) {
  const coast = (depth, passes = 1, id = 'lc70') => {
    const W = makeWorld([{ z0: -200, z1: 0, mat: MAT.SNOW, depth }, { z0: 0, z1: 200, mat: MAT.SNOW }]);
    const out = [];
    let car = place(W, specOf(id), 40);
    for (let k = 0; k < passes; k++) {
      if (k) { car.destroy(); car = place(W, specOf(id), 40); }
      run(car, { throttle: 0, brake: 1, steer: 0 }, 1);
      car.dt.range = 'high'; car.dt.gear = 1;
      let shifted = 0;
      run(car, { throttle: 0.8, brake: 0, steer: 0 }, 40, () => {
        if (car.dt.rpm > car.spec.engine.redline * 0.75 && car.dt.gear < 3 && shifted <= 0) { car.dt.gear++; shifted = 0.4; }
        shifted -= H; return car.speed() * 3.6 >= 20 || pos(car).z < 6;
      });
      car.dt.gear = 0;
      run(car, { throttle: 0, brake: 0, steer: 0 }, 20, () => pos(car).z <= 0);
      const v0 = car.speed() * 3.6, z0 = pos(car).z;
      let fr = 0, rr = 0, n = 0;
      run(car, { throttle: 0, brake: 0, steer: 0 }, 60, () => {
        const st = car.mudState || [];
        fr += ((st[0]?.N > 0 ? st[0].plough : 0) + (st[1]?.N > 0 ? st[1].plough : 0)) / 2; rr += ((st[2]?.N > 0 ? st[2].plough : 0) + (st[3]?.N > 0 ? st[3].plough : 0)) / 2; n++;
        return car.speed() < 0.05;
      });
      out.push({ d: z0 - pos(car).z, v0, front: fr / n, rear: rr / n, sink: sinkOf(car) });
    }
    W.world.free();
    return out;
  };
  const c0 = coast(0)[0], c2 = coast(0.2)[0], c4 = coast(0.4)[0], c6 = coast(0.6)[0];
  console.log(`     Cruiser coasting from ${fmt(c0.v0)} km/h in neutral: packed ${fmt(c0.d)} m, 0.2 m powder ${fmt(c2.d)} m, 0.4 m ${fmt(c4.d)} m, 0.6 m ${fmt(c6.d)} m`);
  check(c0.d > c2.d && c2.d > c4.d && c4.d > c6.d, 'rolling resistance grows with snow depth');
  const two = coast(0.4, 2);
  console.log(`     0.4 m powder, same line twice: pass 1 ${fmt(two[0].d)} m (compaction per tyre: front ${fmt(two[0].front, 0)} N, rear ${fmt(two[0].rear, 0)} N), pass 2 ${fmt(two[1].d)} m (front ${fmt(two[1].front, 0)} N, rear ${fmt(two[1].rear, 0)} N)`);
  check(two[1].d > two[0].d * 1.3, 'a packed track rolls further than virgin powder');
  check(two[0].rear < two[0].front * 0.5, 'the rear tyres in the front tyres\' tracks pay under half the compaction');
}

// ---- 6. a drift deeper than the belly
if (want(6)) {
  const res = {};
  for (const id of ['lc70', 'wrx']) {
    const W = makeWorld([{ z0: -200, z1: -10, mat: MAT.SNOW, depth: 0.7 }, { z0: -10, z1: 50, mat: MAT.SNOW }]);
    const car = place(W, specOf(id), 0);
    run(car, { throttle: 0, brake: 1, steer: 0 }, 1);
    car.dt.range = car.spec.ranges.low ? 'low' : 'high'; car.dt.gear = 1; car.dt.lockF = car.dt.lockR = true;
    const z0 = pos(car).z;
    run(car, { throttle: 0.7, brake: 0, steer: 0 }, 25);
    res[id] = { d: z0 - pos(car).z - 10, sink: sinkOf(car) };
    W.world.free();
  }
  console.log(`     0.7 m drift, 25 s at 70% (lockers, low range where fitted): Cruiser ${fmt(res.lc70.d)} m in, Rally Sedan ${fmt(res.wrx.d)} m in`);
  check(res.lc70.d > 3 * Math.max(1, res.wrx.d), 'the Cruiser ploughs on where the low Sedan bellies out');
}

// ---- 7. studs in the garage
if (want(7)) {
  for (const b of ['lc70', 'taco', 'wrx']) {
    const B = base(b), opts = buildOptions(B).flatMap((g) => g.items);
    check(opts.some((it) => it.key === 'studs' && it.choices.length === 2), `${b}: a Studs choice in the garage`);
    const s = applyBuild(B, { studs: true }), p = applyBuild(B, {});
    check(s.tire.studs === true && !p.tire.studs && s.tire.grip.ICE[0] > 2 && !p.tire.grip, `${b}: studs set the tyre's ice grip; stock has none`);
    check(sanitizeBuild(B, { studs: 'yes' }).studs === false && sanitizeBuild(B, { studs: true }).studs === true, `${b}: sanitizeBuild keeps true / false, drops anything else`);
    const mt = applyBuild(B, { tread: 'mt', studs: true });
    check(Math.abs(mt.tire.grip.MUD[0] - 1.22) < 1e-9 && Math.abs(mt.tire.grip.ROCK[0] - 0.95 * 0.94) < 1e-9, `${b}: studs stack on the tread's own multipliers`);
  }
}

console.log(fails ? `${fails} snow / ice check(s) failed` : 'snow / ice: all checks passed');
process.exit(fails ? 1 : 0);
