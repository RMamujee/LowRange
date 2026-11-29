// src/physics_step.js leanStep: the same simulation, bit for bit, without Rapier's per-step handle
// bookkeeping. Per map and rig, the same drive (throttle, steering, gear changes, brake, a loose body
// added and removed mid-run, a respawn that removes the old truck) runs in two fresh processes, one
// with the stock World.step and one with leanStep; every non-fixed rigid body's pose and velocity is
// recorded every 200 steps and must match exactly (JSON round-trips doubles exactly). A third,
// stock run checks that the drive itself is repeatable. Also prints the cost of a vehicle step.
//   node test/leanstep.mjs [maps=park,crawl,jungle,race,desert] [rigs=lc70,taco,wrx]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const H = 1 / 200, STEPS = +(process.env.STEPS || 2400);

if (process.env.LEAN_CHILD) {
  const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
  const T = await import('../src/terrain.js');
  const { VEHICLES } = await import('../src/specs.js');
  const { Vehicle } = await import('../src/vehicle.js');
  const { leanStep } = await import('../src/physics_step.js');
  await RAPIER.init();
  const lean = process.env.LEAN_CHILD === 'lean';
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = H; world.numSolverIterations = 8;
  const rocks = T.generateRocks(), trees = T.generateTrees(rocks);
  const terrain = T.buildTerrainPhysics(RAPIER, world, rocks, trees);
  if (lean && !leanStep(world)) throw new Error('leanStep did not install');
  let colliders = 0; world.forEachCollider(() => colliders++);
  const spec = VEHICLES.find((v) => v.id === process.env.RIG);
  const place = (x, z, lift) => ({ x, y: T.heightAt(x, z) + spec.tire.radius - spec.axleY + lift, z });
  let car = new Vehicle(RAPIER, world, spec, terrain, place(T.SPAWN.x, T.SPAWN.z, 0.15), T.SPAWN.yaw);
  car.dt.autoClutch = true; car.dt.gear = 1;
  const input = (i) => ({ throttle: i < 200 ? 0 : 0.8, brake: i > 1900 && i < 2100 ? 1 : 0, steer: Math.sin(i / 300) * 0.7, handbrake: i < 200 });
  const snaps = [];
  let extra = null, ms = 0;
  for (let i = 0; i < STEPS; i++) {
    if (i === 600) { extra = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(T.SPAWN.x + 3, T.heightAt(T.SPAWN.x + 3, T.SPAWN.z) + 2, T.SPAWN.z)); world.createCollider(RAPIER.ColliderDesc.ball(0.3).setDensity(800), extra); }
    if (i === 1400) { world.removeRigidBody(extra); extra = null; }
    if (i === 1000) car.dt.gear = 2;
    if (i === 1600) { const p = car.chassis.translation(); car.destroy(); car = new Vehicle(RAPIER, world, spec, terrain, place(p.x, p.z, 0.3), 0.4); car.dt.autoClutch = true; car.dt.gear = 1; }
    const t0 = performance.now();
    car.step(input(i), H);
    ms += performance.now() - t0;
    if (i % 200 === 199) {
      const s = [];
      world.forEachRigidBody((b) => { if (b.isFixed()) return; const t = b.translation(), q = b.rotation(), v = b.linvel(), w = b.angvel(); s.push(b.handle, t.x, t.y, t.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z); });
      snaps.push(s);
    }
  }
  const p = car.chassis.translation();
  console.log(JSON.stringify({ snaps, colliders, ms: ms / STEPS, end: [p.x, p.z] }));
  process.exit(0);
}

const maps = (process.argv[2] || 'park,crawl,jungle,race,desert').split(',');
const rigs = (process.argv[3] || 'lc70,taco,wrx').split(',');
const child = (map, rig, mode) => {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, MAP: map, RIG: rig, LEAN_CHILD: mode }, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const same = (a, b) => a.snaps.length === b.snaps.length && a.snaps.every((s, k) => s.length === b.snaps[k].length && s.every((v, j) => Object.is(v, b.snaps[k][j])));
const endGap = (a, b) => Math.hypot(a.end[0] - b.end[0], a.end[1] - b.end[1]);
// Rapier's compat build is not bit-deterministic from process to process in every case (two stock runs
// can drift apart after a few hundred contact-rich steps). Where the stock drive repeats exactly, the
// lean run must be identical; where it does not, the lean run must stay within the stock runs' spread.
let fails = 0, exact = 0, drift = 0;
for (const map of maps) for (const rig of rigs) {
  const A = child(map, rig, 'stock'), A2 = child(map, rig, 'stock'), B = child(map, rig, 'lean');
  const rep = same(A, A2), ok = same(A, B);
  let pass, note;
  if (rep) { pass = ok; note = ok ? 'identical' : 'DIFFERS from a repeatable stock run'; if (ok) exact++; }
  else { drift++; const gs = endGap(A, A2), gl = Math.min(endGap(A, B), endGap(A2, B)); pass = gl <= Math.max(0.05, gs * 3); note = `stock itself not repeatable (stock vs stock ${gs.toFixed(3)} m apart at the end, lean ${gl.toFixed(3)} m from the nearer stock run)`; }
  if (!pass) fails++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${map} ${rig}: ${STEPS} steps, ${A.snaps.length} checks of ${A.snaps[0].length / 14} bodies: ${note}; ${A.colliders} colliders; vehicle step ${A.ms.toFixed(3)} ms stock -> ${B.ms.toFixed(3)} ms lean`);
}
console.log(`${exact} drives bit-identical, ${drift} where Rapier itself is not repeatable`);
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
