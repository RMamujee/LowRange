// Physics cost of a map: build its world (heightfield, every rock, trees, props) and time the
// Rapier step with a Cruiser crawling through the rockiest part of each trail, then report the
// body / collider counts and the mean / p95 step time. A cost check for rock layouts.
// usage: MAP=park|crawl|jungle|desert node test/stepcost.mjs [steps per trail=600]
//   SEPARATE=1: every rock and tree on its own fixed body (how src/maps/common.js built them before
//   they shared one), for comparison
import RAPIER from '@dimforge/rapier3d-compat';
const T = await import('../src/terrain.js');
const { generateRocks, generateTrees, buildTerrainPhysics, heightAt, TRAILS, COURSES, pathPoint } = T;
const { ALL_VEHICLES } = await import('../src/specs.js');
const { Vehicle } = await import('../src/vehicle.js');
await RAPIER.init();
const H = 1 / 200, N = +(process.argv[2] || 600);
const t0 = performance.now();
const rocks = generateRocks(), trees = generateTrees();
const tGen = performance.now() - t0;
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = H; world.numSolverIterations = 8;
const t1 = performance.now();
let terrain;
if (process.env.SEPARATE === '1') {
  const { GROUP_WORLD } = await import('../src/maps/common.js');
  terrain = buildTerrainPhysics(RAPIER, world, [], []);
  for (const r of rocks) {
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(r.x, r.y, r.z).setRotation({ x: 0, y: Math.sin(r.rotY / 2), z: 0, w: Math.cos(r.rotY / 2) }));
    const d = RAPIER.ColliderDesc.convexHull(new Float32Array(r.pts)); if (!d) continue;
    terrain.rockHandles.add(world.createCollider(d.setFriction(1.0).setCollisionGroups(GROUP_WORLD), b).handle);
  }
  for (const t of trees) world.createCollider(RAPIER.ColliderDesc.cylinder(1.5, 0.22 * t.s).setFriction(0.8).setCollisionGroups(GROUP_WORLD), world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(t.x, t.y + 1.5, t.z)));
} else terrain = buildTerrainPhysics(RAPIER, world, rocks, trees);
const tBuild = performance.now() - t1;
let bodies = 0, colliders = 0;
world.forEachRigidBody(() => bodies++); world.forEachCollider(() => colliders++);
const spec = ALL_VEHICLES.find((v) => v.id === 'lc70');
// the rockiest 20 m of each trail / course: most rock hulls within 8 m of the centreline
const paths = [...TRAILS.filter((t) => t.graded !== false), ...COURSES];
const all = [];
for (const t of paths) {
  let bestS = 10, bestN = -1;
  for (let s = 10; s < t.length - 20; s += 5) {
    let n = 0;
    for (let q = s; q < s + 20; q += 4) { const p = pathPoint(t, q); for (const r of rocks) if (Math.abs(r.x - p.x) < 8 && Math.abs(r.z - p.z) < 8) n++; }
    if (n > bestN) { bestN = n; bestS = s; }
  }
  const p = pathPoint(t, bestS);
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: p.x, y: heightAt(p.x, p.z) + spec.tire.radius - spec.axleY + 0.4, z: p.z }, Math.atan2(-p.tx, -p.tz));
  const d = car.dt; d.range = 'low'; d.gear = 1; d.lockF = true; d.lockR = true;
  const ms = [];
  for (let i = 0; i < N; i++) { const a = performance.now(); car.step({ throttle: 0.5, brake: 0, steer: 0 }, H); ms.push(performance.now() - a); }
  car.destroy();
  ms.sort((a, b) => a - b);
  const mean = ms.slice(50).reduce((a, b) => a + b, 0) / (ms.length - 50);
  all.push(...ms.slice(50));
  console.log(`  ${t.name.padEnd(22)} at s=${String(bestS).padStart(3)} (${bestN} hull hits)  step mean ${mean.toFixed(3)} ms  p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(3)} ms`);
}
all.sort((a, b) => a - b);
const mean = all.reduce((a, b) => a + b, 0) / all.length;
const rockBodies = rocks.filter((r) => !r.embed).length;
console.log(`map ${T.MAP_ID}: rocks ${rocks.length} (embedded ${rocks.length - rockBodies}, others ${rockBodies}), trees ${trees.length}; bodies ${bodies}, colliders ${colliders}; generate ${tGen.toFixed(0)} ms, colliders built ${tBuild.toFixed(0)} ms`);
console.log(`all trails: vehicle + world step mean ${mean.toFixed(3)} ms, p50 ${all[Math.floor(all.length / 2)].toFixed(3)}, p95 ${all[Math.floor(all.length * 0.95)].toFixed(3)} ms`);
