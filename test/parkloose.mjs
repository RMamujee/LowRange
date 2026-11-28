// A parked truck with tyres on LOOSE props (src/physics_props.js) must sit still, as it does on
// fixed ground, and the props under it must not jitter, creep or get squirted out.
// Each rig drives one or two tyres up onto loose stones (in-game size: 0.36 m across, the widest
// loose stone is 0.37 m), a loose log, or a loose stone beside a fixed one, stops, and is then
// held for SECS by the parking brake, the foot brake, or first gear with the engine off (clutch
// engaged, auto-clutch off), on the flat and on an 8 degree slope (tilted gravity, as in
// slopehold.mjs). The same set-up with the props fixed in place is the reference.
// Sampled every 0.1 s after a 2 s settle:
//   chassis drift  = furthest the chassis wanders from where it stood (mm), whole wait and last 10 s
//   prop drift     = the same for each loose prop under a tyre
//   late speed     = the props' fastest linear / angular speed in the last 10 s (energy must not grow)
// usage: node test/parkloose.mjs [ids=lc70,taco,wrx] [secs=35]
import RAPIER from '@dimforge/rapier3d-compat';
import { VEHICLES } from '../src/specs.js';
import { Vehicle } from '../src/vehicle.js';
import { GROUP_WORLD } from '../src/terrain.js';
import { PropPhysics } from '../src/physics_props.js';
await RAPIER.init();
const H = 1 / 200;
const ids = (process.argv[2] || 'lc70,taco,wrx').split(',');
const SECS = +(process.argv[3] || 35);
const mm = (x) => (x * 1000).toFixed(1);
const LIM = { drift: 0.005, late: 0.0015, prop: 0.003, propLate: 0.001, v: 0.01, w: 0.1 }; // m, m/s, rad/s

function rockPts(w, h, seed = 1) { // an irregular dome on a flat-ish base (as in props.mjs)
  let s = seed; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (let i = 0; i < 40; i++) {
    const u = R(), th = R() * Math.PI * 2, r = Math.sqrt(1 - u * u), k = 0.85 + R() * 0.15;
    out.push(Math.cos(th) * r * w / 2 * k, u * h * k, Math.sin(th) * r * w / 2 * k);
  }
  for (let i = 0; i < 6; i++) { const th = (i / 6) * Math.PI * 2 + 0.3; out.push(Math.cos(th) * w * 0.4, 0, Math.sin(th) * w * 0.4); }
  out.push(0, h, 0);
  return new Float32Array(out);
}
function logPts(d, L) { // 12-sided prism along X resting on y=0
  const out = [];
  for (const x of [-L / 2, L / 2]) for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; out.push(x, d / 2 + Math.cos(a) * d / 2, Math.sin(a) * d / 2); }
  return new Float32Array(out);
}
const yawQ = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
const WHEEL = { FL: 0, FR: 1, RL: 2, RR: 3 };

// c: { under: ['FL', ...] tyres on props, what: 'rock' | 'log', fixedFR: a fixed stone under FR
//      too, deg, side, mode: 'park' | 'foot' | 'gear', fixed: every prop fixed (the reference) }
function run(spec, c) {
  const a = (c.deg || 0) / 57.2958, gs = 9.81 * Math.sin(a);
  const world = new RAPIER.World({ x: c.side ? gs : 0, y: -9.81 * Math.cos(a), z: c.side ? 0 : gs }); // nose up: downhill is +z
  world.timestep = H; world.numSolverIterations = 8;
  const g = world.createCollider(RAPIER.ColliderDesc.cuboid(200, 1, 200).setTranslation(0, -1, 0).setFriction(1).setCollisionGroups(GROUP_WORLD));
  const terrain = { ground: g, rockHandles: new Set() };
  const props = new PropPhysics(RAPIER, world, terrain, { heightAt: () => 0 });
  // drive: the props lie 2.5 m ahead and the truck crawls up onto them; drop: the truck is set down
  // onto props placed right under its wheels (two props at once, and a round log, which a tyre
  // pushes along the ground instead of climbing)
  const drop = c.place === 'drop', ht = c.what === 'log' ? 0.24 : 0.17;
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: 0, y: spec.tire.radius - spec.axleY + 0.05 + (drop ? ht + 0.02 : 0), z: 0 }, 0);
  const wz = (w) => (w < 2 ? -spec.wheelbase / 2 : spec.wheelbase / 2), wx = (w) => (w % 2 ? spec.track / 2 : -spec.track / 2);
  const ahead = drop ? 0 : 2.5, items = [];
  c.under.forEach((name, k) => {
    const w = WHEEL[name], z = wz(w) - ahead;
    const it = c.what === 'log'
      ? props.add({ kind: 'log', pos: { x: wx(w), y: 0, z }, rot: yawQ(0.15), pts: logPts(0.24, 1.0) })
      : props.add({ kind: c.fixed ? 'boulder' : 'rock', pos: { x: wx(w), y: 0, z }, rot: yawQ(0.3 + k), pts: rockPts(0.36, 0.17, 11 + k) });
    if (c.what === 'log') it.dynamic = !c.fixed; // physics_props makes only stones loose; a loose log is built here
    items.push(it);
  });
  if (c.fixedFR) props.add({ kind: 'boulder', pos: { x: wx(1), y: 0, z: wz(1) - ahead }, rot: yawQ(0.8), pts: rockPts(0.36, 0.17, 21) });
  props.update(car.chassis.translation());
  for (let i = 0; i < (drop ? 4 : 0.5) / H; i++) { car.step({ throttle: 0, brake: 1, steer: 0 }, H); props.sync(); }
  if (!drop) { // crawl at 2 km/h until the first tyre stands on the top of its prop, then stop
    car.dt.range = spec.ranges.low ? 'low' : 'high'; car.dt.fourWD = true; car.dt.gear = 1;
    const lead = WHEEL[c.under[0]], top = items[0].body.translation().z + 0.02;
    for (let i = 0; i < 20 / H; i++) {
      const err = 2 / 3.6 - car.speed();
      car.step({ throttle: Math.max(0, Math.min(1, 0.25 + err * 0.8)), brake: err < -0.6 ? 0.3 : 0, steer: 0 }, H); props.sync();
      if (car.wheels[lead].translation().z < top) break;
    }
  }
  const inp = { throttle: 0, brake: c.mode === 'foot' ? 1 : 0, steer: 0, handbrake: c.mode === 'park' };
  for (let i = 0; i < 1 / H; i++) car.step({ throttle: 0, brake: 1, steer: 0, handbrake: c.mode === 'park' }, H);
  if (c.mode === 'gear') { car.dt.gear = 1; car.dt.autoClutch = false; car.dt.clutchPedal = 0; car.dt.running = false; car.dt.w[0] = 0; }
  else car.dt.gear = 0;
  for (let i = 0; i < 2 / H; i++) { car.step(inp, H); props.sync(); }
  const lift = c.under.map((n) => car.wheels[WHEEL[n]].translation().y - car.tyreR[WHEEL[n]]);
  const c0 = { ...car.chassis.translation() }, p0 = items.map((it) => ({ ...it.body.translation() }));
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
  let drift = 0, late = 0, prop = 0, propLate = 0, vLate = 0, wLate = 0, cL = null, pL = null, onProps = 0;
  const N = SECS / H, L0 = N - 10 / H;
  const dbg = process.env.PL_DEBUG ? items.map(() => ({ held: null, flips: [] })) : null;
  for (let i = 0; i < N; i++) {
    car.step(inp, H); props.sync();
    if (dbg) items.forEach((it, k) => {
      const inf = terrain.propInfo.get(it.collider.handle), hd = !!inf?.held;
      if (hd !== dbg[k].held) {
        const pts = car.patches.filter((p) => p.oh === it.collider.handle);
        dbg[k].flips.push(`${(i * H).toFixed(2)}s ${hd ? 'held' : 'LOOSE'} over ${inf?.over} movT ${inf?.movT?.toFixed(3)} v ${Math.hypot(...Object.values(it.body.linvel())).toFixed(3)} patches ${pts.map((p) => `w${p.wheel} N${p.N.toFixed(0)} F${(Math.hypot(p.imp, p.lat) / H).toFixed(0)} vp${Math.hypot(p.vp.x, p.vp.y, p.vp.z).toFixed(3)} sh${p.held ? 1 : 0}`).join(',')}`);
        dbg[k].held = hd;
      }
    });
    if (dbg) {
      const cp = car.chassis.translation();
      if (dbg.last && d(cp, dbg.last) > +(process.env.PL_STEP || 0.00005) && (dbg.ev = (dbg.ev || 0) + 1) < 25) {
        console.log(`    step ${i} (${(i * H).toFixed(3)} s) chassis moved ${mm(d(cp, dbg.last))} mm: ${car.patches.map((p) => `w${p.wheel}${p.held ? 'H' : '-'}${p.pr0 ? (p.pr0.held ? 'P' : 'L') : ''} N${p.N.toFixed(0)} n(${p.n.x.toFixed(2)},${p.n.y.toFixed(2)},${p.n.z.toFixed(2)}) L${(p.imp / H).toFixed(0)} [${(p.rowL.lo / H).toFixed(0)},${(p.rowL.hi / H).toFixed(0)}] A${(p.lat / H).toFixed(0)} [${(p.rowA.lo / H).toFixed(0)},${(p.rowA.hi / H).toFixed(0)}] v0 ${p.rowL.v0.toFixed(3)},${p.rowA.v0.toFixed(3)}`).join(' | ')}`);
      }
      dbg.last = { ...cp };
    }
    if (i >= L0) for (const it of items) { const lv = it.body.linvel(), av = it.body.angvel(); vLate = Math.max(vLate, Math.hypot(lv.x, lv.y, lv.z)); wLate = Math.max(wLate, Math.hypot(av.x, av.y, av.z)); }
    if (i % 20) continue;
    const cp = car.chassis.translation();
    if (dbg && i % 500 === 0) console.log(`    t ${(i * H).toFixed(1)} chassis ${mm(cp.x - c0.x)},${mm(cp.y - c0.y)},${mm(cp.z - c0.z)} mm; held ${car.patches.map((p) => `w${p.wheel}${p.held ? 'H' : '-'}${p.pr0 ? (p.pr0.held ? 'P' : 'L') : ''}`).join(' ')}`);
    if (i >= L0 && !cL) { cL = { ...cp }; pL = items.map((it) => ({ ...it.body.translation() })); }
    drift = Math.max(drift, d(cp, c0));
    items.forEach((it, k) => { prop = Math.max(prop, d(it.body.translation(), p0[k])); });
    if (cL) { late = Math.max(late, d(cp, cL)); items.forEach((it, k) => { propLate = Math.max(propLate, d(it.body.translation(), pL[k])); }); }
  }
  for (const pt of car.patches) if (items.some((it) => it.collider.handle === pt.oh)) onProps++;
  if (dbg) dbg.forEach((d, k) => console.log(`    prop ${k}: ${d.flips.length} changes\n      ${d.flips.slice(0, 12).join('\n      ')}`));
  world.free();
  return { lift, drift, late, prop, propLate, vLate, wLate, onProps, running: car.dt.running };
}

const CASES = [];
for (const mode of ['park', 'foot', 'gear']) CASES.push({ name: `FL on a stone, flat, ${mode}`, under: ['FL'], mode });
CASES.push({ name: 'FL + FR on stones, flat, park', under: ['FL', 'FR'], mode: 'park' });
for (const mode of ['park', 'foot', 'gear']) CASES.push({ name: `FL on a stone, 8 deg nose up, ${mode}`, under: ['FL'], mode, deg: 8 });
CASES.push({ name: 'FL on a stone, 8 deg side-on, park', under: ['FL'], mode: 'park', deg: 8, side: true });
CASES.push({ name: 'FL + RR on stones (set down), flat, park', under: ['FL', 'RR'], mode: 'park', place: 'drop' });
CASES.push({ name: 'FL + RR on stones (set down), 8 deg nose up, park', under: ['FL', 'RR'], mode: 'park', deg: 8, place: 'drop' });
CASES.push({ name: 'FL on a loose log (set down), flat, park', under: ['FL'], what: 'log', mode: 'park', place: 'drop' });
CASES.push({ name: 'FL on a loose log (set down), 8 deg nose up, foot', under: ['FL'], what: 'log', mode: 'foot', deg: 8, place: 'drop' });
CASES.push({ name: 'FL loose stone + FR fixed stone, flat, park', under: ['FL'], fixedFR: true, mode: 'park' });
CASES.push({ name: 'FL loose stone + FR fixed stone, 8 deg nose up, park', under: ['FL'], fixedFR: true, mode: 'park', deg: 8 });

let fails = 0;
for (const id of ids) {
  const spec = VEHICLES.find((v) => v.id === id);
  console.log(`${id} (${SECS} s each; loose | same props fixed)`);
  for (const c of CASES.filter((c) => !process.env.PL_CASE || c.name.includes(process.env.PL_CASE))) {
    const r = run(spec, c), f = run(spec, { ...c, fixed: true });
    // the truck: within LIM, or (where the same set-up on fixed props moves more) as on fixed props.
    // In gear with the engine off the truck is NOT held on fixed ground either (a stopped engine is
    // only inertia in the drivetrain solve: see HANDOFF, open problems): it rolls away 0.01-2.4 m,
    // over its prop, so those runs are printed for reference ('info') and not checked until that is fixed.
    const gear = c.mode === 'gear';
    const ok = r.lift.every((l) => l > 0.06) && r.onProps >= c.under.length
      && r.drift < Math.max(LIM.drift, f.drift + 0.001) && r.late < Math.max(LIM.late, f.late + 0.0005)
      && r.prop < LIM.prop && r.propLate < LIM.propLate && r.vLate < LIM.v && r.wLate < LIM.w;
    if (!ok && !gear) fails++;
    console.log(`  ${gear ? 'info' : ok ? 'ok  ' : 'FAIL'} ${c.name.padEnd(50)} up ${r.lift.map((l) => l.toFixed(2)).join('/')} m; chassis ${mm(r.drift)} mm, last 10 s ${mm(r.late)} (fixed ${mm(f.drift)}, ${mm(f.late)}); prop ${mm(r.prop)} mm, last 10 s ${mm(r.propLate)}, late max ${r.vLate.toFixed(3)} m/s ${r.wLate.toFixed(2)} rad/s${gear && r.running ? ' (engine restarted?)' : ''}`);
  }
}
console.log(fails ? `${fails} parked-on-loose case(s) FAILED` : 'parked on loose props: all checks passed');
process.exit(fails ? 1 : 0);
