// Backspace respawn (src/respawn.js), headless. Per map, with the spawn list built as the game builds
// it and the trucks placed exactly as main.js does (surfaceAt + liftFor through respawnFresh):
//  - a fresh drive: Backspace goes back to the map's default spawn;
//  - after a J spawn point: back to that point;
//  - tripping a trail gate from outside is not a start; driving into the trail (gate trails) or across
//    the start gate (The Gauntlet and its side courses) is, and a damaged truck there goes back to that
//    trail's start, upright, at rest, with zero damage, at the same pose Y uses;
//  - after finishing the trail, or picking another spawn point, the trail start is forgotten;
//  - every trail start (both ends of a gate trail, every course start) takes a settled truck.
// Placement is checked as test/spawns.mjs checks spawn points: 3 s on the parking brake in neutral.
// usage: MAP=park|race|crawl|jungle|desert node test/respawn.mjs [rigs=taco,lc70]   (no MAP: all five)
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (!process.env.MAP) {
  let failed = 0;
  for (const m of ['park', 'race', 'crawl', 'jungle', 'desert']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, MAP: m }, stdio: 'inherit' });
    if (r.status !== 0) failed++;
  }
  console.log(failed ? `${failed} map(s) FAILED` : 'all maps passed');
  process.exit(failed ? 1 : 0);
}

const ls = new Map(); // a localStorage stand-in (course bests, the saved spawn point)
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)) };

const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
const T = await import('../src/terrain.js');
const S = await import('../src/spawns.js');
const R = await import('../src/respawn.js');
const { CrawlCourse, CourseSet } = await import('../src/crawl_course.js');
const { VEHICLES } = await import('../src/specs.js');
const { Vehicle } = await import('../src/vehicle.js');
await RAPIER.init();

const rigs = (process.argv[2] || 'taco,lc70').split(',');
let fails = 0, passes = 0;
const check = (ok, msg) => { if (!ok) { console.log('  FAIL', msg); fails++; } else passes++; return ok; };
const isCrawl = T.MAP_ID === 'crawl', isRace = T.MAP_KIND === 'race';
console.log(`${T.MAP_NAME} (${T.MAP_ID})`);

const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = 1 / 200; world.numSolverIterations = 8;
const rocks = T.generateRocks(), trees = T.generateTrees(rocks);
const terrain = T.buildTerrainPhysics(RAPIER, world, rocks, trees);
world.step();
const list = S.buildSpawnPoints({ rocks, trees, warn: () => {} });
const def = S.defaultSpawn(list);

const hold = { throttle: 0, brake: 0, steer: 0, handbrake: true };
const healthy = (car) => { const h = car.health; return h.engine === 1 && h.body === 1 && h.tire.every((x) => x === 1) && h.susp.every((x) => x === 1) && !car.broken.some(Boolean) && car.dents.length === 0 && !car.dt.dead; };
// main.js respawnFresh: a new Vehicle at surfaceAt + tyre radius - axleY + lift, lift = liftFor(pose)
function place(spec, pose) {
  const y = T.surfaceAt(pose.x, pose.z) + spec.tire.radius - spec.axleY + S.liftFor(pose, spec);
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: pose.x, y, z: pose.z }, pose.yaw);
  car.dt.gear = 0;
  return car;
}
// settle on the parking brake and report as test/spawns.mjs does
function settled(car, pose, label) {
  for (let i = 0; i < 500; i++) car.step(hold, 1 / 200);
  const p0 = { ...car.chassis.translation() };
  for (let i = 0; i < 100; i++) car.step(hold, 1 / 200);
  const p1 = car.chassis.translation(), v = car.chassis.linvel(), att = car.attitude();
  const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z), speed = Math.hypot(v.x, v.y, v.z), grounded = car.wheelState.filter((w) => w.grounded).length;
  const drift = Math.hypot(p1.x - pose.x, p1.z - pose.z);
  const dy = Math.atan2(Math.sin(att.heading - pose.yaw), Math.cos(att.heading - pose.yaw));
  // trail starts can sit on a pitch (Y has always put trucks there): the truck must lie on the ground's
  // slope along it (within 6 degrees), and no start may be steeper than 26 degrees
  const fx = -Math.sin(pose.yaw), fz = -Math.cos(pose.yaw), hw = car.spec.wheelbase / 2;
  const slope = Math.atan2(T.surfaceAt(pose.x + fx * hw, pose.z + fz * hw) - T.surfaceAt(pose.x - fx * hw, pose.z - fz * hw), 2 * hw);
  const pitchOk = Math.abs(Math.abs(att.pitch) - Math.abs(slope)) < 0.105 && Math.abs(att.pitch) < 0.45;
  if (Math.abs(att.pitch) > 0.3) console.log(`  note: ${label} sits on a ${(slope * 57.3).toFixed(1)}° pitch`);
  return check(!car.upsideDown() && Math.abs(att.roll) < 0.3 && pitchOk && moved < 0.015 && speed < 0.08 && grounded === 4 && drift < 1.0 && Math.abs(dy) < 0.15 && healthy(car) && car.dt.running,
    `${label}: roll ${(att.roll * 57.3).toFixed(1)}° pitch ${(att.pitch * 57.3).toFixed(1)}° moved ${moved.toFixed(3)} m, speed ${speed.toFixed(3)}, wheels ${grounded}/4, ${drift.toFixed(2)} m / ${(dy * 57.3).toFixed(1)}° off the pose, ${healthy(car) ? 'no damage' : 'DAMAGED ' + JSON.stringify(car.health)}, engine ${car.dt.running ? 'running' : 'OFF'}`);
}
// a damaged truck: dropped 7 m onto its wheels at the spot (no spawn grace)
function wreck(spec, x, z) {
  const car = new Vehicle(RAPIER, world, spec, terrain, { x, y: T.surfaceAt(x, z) + spec.tire.radius - spec.axleY + 7, z }, 0);
  car.grace = 0;
  for (let i = 0; i < 600; i++) car.step(hold, 1 / 200);
  return car;
}
// Backspace in main.js: destroy the truck, place a new one at the plan's target
function backspace(plan, old, spec) {
  const tg = plan.target();
  const pose = tg.kind === 'spawn' ? tg.sp : tg;
  old?.destroy();
  return { tg, pose, car: place(spec, pose) };
}

const spec = VEHICLES.find((v) => v.id === rigs[0]);
const plan = new R.RespawnPlan(isCrawl || isRace ? [] : T.TRAILS);
plan.spawned(def); // main.js spawn(): a fresh drive

// 1. fresh drive: back to the default spawn
{
  let car = wreck(spec, def.x + 2, def.z + 2);
  check(!healthy(car), `the 7 m drop damages the ${spec.id} (${JSON.stringify(car.health)})`);
  const b = backspace(plan, car, spec);
  check(b.tg.kind === 'spawn' && b.tg.sp === def, `fresh drive: Backspace goes to the default spawn "${def.name}" (got ${b.tg.kind} ${b.tg.sp?.name ?? b.tg.name})`);
  settled(b.car, def, `${spec.id} back at ${def.name}`);
  b.car.destroy();
}
// 2. a J spawn point: back there
const pick = list.find((s) => !s.default && s.kind !== 'stage') || list.find((s) => !s.default);
if (check(!!pick, 'the map has a spawn point besides the default')) {
  plan.spawned(pick);
  const b = backspace(plan, null, spec);
  check(b.tg.kind === 'spawn' && b.tg.sp === pick, `after the J spawn "${pick.name}": Backspace goes back there`);
  settled(b.car, pick, `${spec.id} back at ${pick.name}`);
  b.car.destroy();
}

// 3-5: started a crawl, then finished it / picked a spawn point
if (!isCrawl && !isRace && T.TRAILS.length) {
  const cases = T.TRAILS.map((t, i) => ({ t, i, from: 0 }));
  cases.push({ t: T.TRAILS.at(-1), i: T.TRAILS.length - 1, from: 1 }); // and one from its far end
  for (const { t, i, from } of cases) {
    const at = (d) => { const p = T.pathPoint(t, from ? t.length - d : d); return { x: p.x, y: T.heightAt(p.x, p.z) + 0.9, z: p.z }; };
    plan.spawned(pick);
    plan.runStarted(i, from); // the truck in the gate (main.js updateTrails)
    plan.update(at(3)); plan.update(at(6));
    check(plan.target().kind === 'spawn', `${t.name} (from ${from ? 'far end' : 'start'}): through the gate but only 6 m in: not started yet, Backspace still goes to ${pick.name}`);
    const d = Math.min(30, t.length / 2);
    for (let s = 6; s <= d; s += 1) plan.update(at(s));
    const tg = plan.target(), want = R.trailStart(t, from);
    check(tg.kind === 'crawl' && tg.trail === i && tg.from === from, `${t.name}: ${d.toFixed(0)} m in, the run is a started crawl`);
    // Y's pose (main.js restartTrail before this change): pathPoint 7 m in, facing along
    const p7 = T.pathPoint(t, from ? t.length - 7 : 7), yawY = from ? Math.atan2(p7.tx, p7.tz) : Math.atan2(-p7.tx, -p7.tz);
    check(Math.hypot(want.x - p7.x, want.z - p7.z) < 1e-6 && Math.abs(want.yaw - yawY) < 1e-9, `${t.name}: the start pose is Y's restart pose`);
    const car = wreck(spec, def.x + 2, def.z + 2); // (where it is wrecked doesn't matter: the plan already has the crawl; a bog cushions a drop)
    check(!healthy(car), `${t.name}: the truck is damaged before Backspace`);
    const b = backspace(plan, car, spec);
    check(b.tg.kind === 'crawl' && Math.hypot(b.pose.x - want.x, b.pose.z - want.z) < 1e-6, `${t.name}: Backspace goes to the trail's start`);
    settled(b.car, want, `${spec.id} back at the start of ${t.name}${from ? ' (far end)' : ''}`);
    b.car.destroy();
    // finish: forgotten
    plan.finished({ trail: i });
    check(plan.target().kind === 'spawn' && plan.target().sp === pick, `${t.name}: after the finish, Backspace goes to ${pick.name} again`);
    // started again, then a spawn point: forgotten
    plan.runStarted(i, from); for (let s = 3; s <= d; s += 1) plan.update(at(s));
    const other = list.find((s) => s !== pick && !s.default) || def;
    plan.spawned(other);
    check(plan.target().kind === 'spawn' && plan.target().sp === other, `${t.name}: started, then the spawn point "${other.name}": Backspace goes there`);
  }
  // a gate tripped from the road: the truck never gets into the corridor
  const t = T.TRAILS[0], g = T.pathPoint(t, 3), m = T.pathPoint(t, 0);
  plan.spawned(pick); plan.runStarted(0, 0);
  for (let k = 0; k <= 30; k++) { const x = m.x - m.tx * k, z = m.z - m.tz * k; plan.update({ x, y: T.heightAt(x, z), z }); }
  plan.update({ x: g.x, y: g.h, z: g.z });
  check(plan.target().kind === 'spawn', `${t.name}: in the gate and back out onto the road: not a start`);
  // the finish of another trail does not forget this one
  if (T.TRAILS.length > 1) {
    plan.runStarted(0, 0); for (let s = 3; s <= 30; s += 1) { const p = T.pathPoint(t, s); plan.update({ x: p.x, y: p.h, z: p.z }); }
    plan.finished({ trail: 1 });
    check(plan.target().kind === 'crawl' && plan.target().trail === 0, `finishing ${T.TRAILS[1].name} keeps ${t.name} as the crawl to go back to`);
  }
}

if (isCrawl) {
  // the game's glue (main.js updateCrawl): 'start' -> courseStarted, 'finish' -> finished
  const gauntlet = new CrawlCourse(T.TRAILS[0], T.TRAILS[0].stages);
  const sides = T.COURSES.map((C) => new CrawlCourse(C, C.stages, { key: `lowrange.course.${C.id}`, unit: 'Section', finish: 'FINISH', id: C.id }));
  const set = new CourseSet(gauntlet, sides);
  set.setRig('respawn-test');
  const atC = (C, s) => { const p = T.pathPoint(C, Math.max(0, Math.min(C.length, s))); const ext = s < 0 ? s : s > C.length ? s - C.length : 0; const x = p.x + p.tx * ext, z = p.z + p.tz * ext; return { x, y: T.heightAt(x, z) + 0.9, z }; };
  const drive = (C, s0, s1) => { for (let s = s0; s <= s1; s += 0.1) for (const e of set.update(atC(C, s), 0.05)) { if (e.type === 'start') plan.courseStarted(e.course); else if (e.type === 'finish') plan.finished({ course: e.course }); } };
  for (const c of set.all) {
    const C = c.trail, g0 = C.stages[0].gateS, name = C.name;
    plan.spawned(pick); set.spawnAt(pick);
    drive(C, g0 - 6, g0 - 0.5);
    check(plan.target().kind === 'spawn', `${name}: up to the start gate: not started, Backspace goes to ${pick.name}`);
    drive(C, g0 - 0.5, g0 + 20);
    const tg = plan.target(), want = R.trailStart(C);
    check(tg.kind === 'crawl' && tg.course === c && c.running, `${name}: across the start gate: a started crawl`);
    // the same spot as Y in the first stage (CrawlCourse.restartPose), within a path point
    const ry = new CrawlCourse(C, C.stages).restartPose(); // (a course not yet past its first gate: Y goes to its start)
    check(Math.hypot(ry.x - want.x, ry.z - want.z) < 1.0 && Math.abs(Math.atan2(Math.sin(ry.yaw - want.yaw), Math.cos(ry.yaw - want.yaw))) < 0.2, `${name}: the start pose is Y's stage 1 restart spot (${Math.hypot(ry.x - want.x, ry.z - want.z).toFixed(2)} m apart)`);
    const car = wreck(spec, def.x + 2, def.z + 2);
    check(!healthy(car), `${name}: the truck is damaged before Backspace`);
    const b = backspace(plan, car, spec);
    check(b.tg.kind === 'crawl' && b.tg.name === name, `${name}: Backspace goes to its start`);
    settled(b.car, want, `${spec.id} back at the start of ${name}`);
    b.car.destroy();
    // after Backspace (main.js: courses.reset()): driving forward from the pose crosses the gate and starts a new run
    set.reset();
    let started = false;
    for (let s = C.stages[0].s0 - 1.5; s <= g0 + 2; s += 0.1) for (const e of set.update(atC(C, s), 0.05)) if (e.type === 'start' && e.course === c) started = true;
    check(started, `${name}: from the start pose, driving forward crosses the start gate and starts a new run`);
    // finish: forgotten
    drive(C, g0 + 2, C.stages.at(-1).gateS + 2);
    check(c.done && plan.target().kind === 'spawn' && plan.target().sp === pick, `${name}: after the finish, Backspace goes to ${pick.name} again`);
    // started, then a spawn point: forgotten
    set.reset(); drive(C, g0 - 3, g0 + 5);
    const other = list.find((s) => s !== pick && !s.default) || def;
    plan.spawned(other); set.spawnAt(other);
    check(plan.target().kind === 'spawn' && plan.target().sp === other, `${name}: started, then the spawn point "${other.name}": Backspace goes there`);
  }
}

// every trail start takes a settled truck, every rig
const starts = isRace ? [] : isCrawl ? [T.TRAILS[0], ...T.COURSES].map((C) => ({ name: C.name, pose: R.trailStart(C) }))
  : T.TRAILS.flatMap((t) => [0, 1].map((e) => ({ name: `${t.name}${e ? ' (far end)' : ''}`, pose: R.trailStart(t, e) })));
for (const id of rigs) {
  const sp = VEHICLES.find((v) => v.id === id);
  for (const s of starts) { const car = place(sp, s.pose); settled(car, s.pose, `${id} at the start of ${s.name}`); car.destroy(); }
}
if (isRace) check(R.RespawnPlan && plan.target().kind === 'spawn', 'race: no crawls, Backspace always goes to the last spawn');

console.log(`  ${passes} checks passed${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
