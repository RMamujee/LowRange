// Cost of a map's rock: rock counts, collider / body counts, generateRocks and physics build
// times, and the physics step time with a Cruiser crawling into each rated trail (the slow part
// of a frame among many rocks: broad phase and contacts).
// usage: MAP=jungle|desert node test/wideperf.mjs [steps per trail]
//        SRC=<dir holding an older src/> to measure that copy instead (it must sit inside this
//        checkout so node_modules resolves, e.g. test/shots/old/src)
import RAPIER from '@dimforge/rapier3d-compat';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = process.env.SRC ? pathToFileURL(path.resolve(process.env.SRC) + '/').href : new URL('../src/', import.meta.url).href;
const t0 = performance.now();
const T = await import(root + 'terrain.js');
const tBake = performance.now() - t0;
const { ALL_VEHICLES } = await import(root + 'specs.js');
const { Vehicle } = await import(root + 'vehicle.js');
await RAPIER.init();
const H = 1 / 200, N = +(process.argv[2] || 1200);
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = H; world.numSolverIterations = 8;
let t1 = performance.now();
const rocks = T.generateRocks();
const tRocks = performance.now() - t1;
const trees = T.generateTrees(rocks);
t1 = performance.now();
const terrain = T.buildTerrainPhysics(RAPIER, world, rocks, trees);
const tPhys = performance.now() - t1;
let bodies = 0, colliders = 0; world.bodies.forEach(() => bodies++); world.colliders.forEach(() => colliders++);
const embedded = rocks.filter((r) => r.embed).length, ledges = rocks.filter((r) => r.ledge).length;
let tris = 0; for (const r of rocks) tris += 2 * (r.pts.length / 3) - 4; // (a convex hull of n points has at most 2n - 4 faces)
console.log(`${T.MAP_NAME}: module bake ${tBake.toFixed(0)} ms, generateRocks ${tRocks.toFixed(0)} ms, physics build ${tPhys.toFixed(0)} ms`);
console.log(`  rocks ${rocks.length} (embedded ${embedded}, ledges / steps ${ledges}, other ${rocks.length - embedded - ledges}), rock hull faces <= ${tris}, bodies ${bodies}, colliders ${colliders}`);
const spec = ALL_VEHICLES.find((v) => v.id === 'lc70');
const all = [];
for (const t of T.TRAILS.filter((q) => q.graded !== false && q.wide)) {
  const p0 = T.pathPoint(t, 4);
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: p0.x, y: T.heightAt(p0.x, p0.z) + spec.tire.radius - spec.axleY + 0.5, z: p0.z }, Math.atan2(-p0.tx, -p0.tz));
  car.airedDown = true; const d = car.dt; d.range = 'low'; d.gear = 1; d.lockF = true; d.lockR = true;
  const inp = { throttle: 0.5, brake: 0, steer: 0 }, times = [];
  for (let i = 0; i < N; i++) {
    if (i % 20 === 0) {
      const p = car.chassis.translation(); let bs = 0, bd = 1e9;
      for (let q = 0; q < Math.min(t.length, 80); q += 0.5) { const pp = T.pathPoint(t, q), dd = Math.hypot(pp.x - p.x, pp.z - p.z); if (dd < bd) { bd = dd; bs = q; } }
      const lk = T.pathPoint(t, Math.min(t.length, bs + 6)), { heading } = car.attitude();
      let err = Math.atan2(-(lk.x - p.x), -(lk.z - p.z)) - heading; err = Math.atan2(Math.sin(err), Math.cos(err));
      inp.steer = Math.max(-1, Math.min(1, err * 2.2)); inp.throttle = car.speed() < 0.5 ? 0.8 : car.speed() > 1.5 ? 0.1 : 0.5;
    }
    const a = performance.now(); car.step(inp, H); times.push(performance.now() - a);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  all.push(mean);
  console.log(`  ${t.name.padEnd(22)} step mean ${mean.toFixed(3)} ms, p50 ${times[Math.floor(times.length / 2)].toFixed(3)}, p95 ${times[Math.floor(times.length * 0.95)].toFixed(3)}, max ${times.at(-1).toFixed(2)} ms`);
  car.destroy();
}
console.log(`  all trails: step mean ${(all.reduce((a, b) => a + b, 0) / all.length).toFixed(3)} ms (one 1/200 s physics step with the Cruiser)`);
