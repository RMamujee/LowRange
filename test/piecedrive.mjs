// Drive each set piece of a set-piece crawl on its own (src/maps/setpieces.js): the truck starts on the
// scout's line a few metres before the piece (4-Low, lockers, aired down), follows the line (as
// test/trails.mjs: a 20 s hold backs it up and it tries 0.7 m either side) and must get 3 m past the
// piece's end. Per piece: done / stuck, time, back-ups, the worst pitch and roll. The proof that every
// obstacle can be driven, piece by piece, without driving the whole trail each time.
//   MAP=park|crawl node test/piecedrive.mjs [rig=lc70] [trail / course name filter] [piece filter] [secs=300]
//   JOBS=n: run the pieces in n child processes
import RAPIER from '@dimforge/rapier3d-compat';
import { spawnSync, spawn } from 'node:child_process';
const T = await import('../src/terrain.js');
const { generateRocks, generateTrees, buildTerrainPhysics, heightAt, TRAILS, COURSES, pathPoint } = T;
const { ALL_VEHICLES } = await import('../src/specs.js');
const { Vehicle } = await import('../src/vehicle.js');
const rig = process.argv[2] || 'lc70', tf = (process.argv[3] || '').toLowerCase(), pf = (process.argv[4] || '').toLowerCase(), SECS = +(process.argv[5] || 300);
const H = 1 / 200;
const paths = [...TRAILS, ...COURSES].filter((t) => t.pieceList && (!tf || t.name.toLowerCase().includes(tf)));
const jobs = [];
// piece filter 'whole': the whole trail / course end to end in one run (its time is the trail's time)
for (const t of paths) {
  if (pf === 'whole') { jobs.push({ t, pc: { id: 'whole', name: 'whole', s0: 7, s1: t.length - 5 } }); continue; }
  for (const pc of t.pieceList) if (!pf || pc.name.toLowerCase().includes(pf) || pc.id === pf) jobs.push({ t, pc });
}
if (+(process.env.JOBS || 1) > 1 && jobs.length > 1) {
  // fan out: one child per piece, n at a time
  const n = +process.env.JOBS, queue = [...jobs], lines = [];
  const run = () => new Promise((res) => {
    const j = queue.shift(); if (!j) return res();
    const ch = spawn(process.execPath, [process.argv[1], rig, j.t.name, j.pc.id, String(SECS)], { env: { ...process.env, JOBS: '1' } });
    let o = ''; ch.stdout.on('data', (d) => { o += d; }); ch.stderr.on('data', (d) => { o += d; });
    ch.on('close', () => { lines.push(o.split('\n').filter((l) => l.startsWith('  ')).join('\n')); run().then(res); });
  });
  await Promise.all([...Array(n)].map(run));
  console.log(lines.sort().join('\n'));
  process.exit(0);
}
await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = H; world.numSolverIterations = 8;
const rocks = generateRocks();
const terrain = buildTerrainPhysics(RAPIER, world, rocks, generateTrees());
const spec = ALL_VEHICLES.find((v) => v.id === rig);
for (const { t, pc } of jobs) {
  const way = (q) => (t.wayAt ? t.wayAt(0, q) : t.lineAt ? t.lineAt('mid', q) : 0);
  const sA = Math.max(1, pc.s0 - 6), sEnd = Math.min(t.length - 1, pc.s1 + 3);
  const p0 = pathPoint(t, sA), l0 = way(sA), x0 = p0.x - p0.tz * l0, z0 = p0.z + p0.tx * l0;
  const car = new Vehicle(RAPIER, world, spec, terrain, { x: x0, y: heightAt(x0, z0) + spec.tire.radius - spec.axleY + 0.6, z: z0 }, Math.atan2(-p0.tx, -p0.tz));
  car.airedDown = true; const d = car.dt; d.range = spec.ranges.low ? 'low' : 'high'; d.gear = 1; d.fourWD = true; d.lockF = !!spec.lockers.front; d.lockR = !!spec.lockers.rear;
  const inp = { throttle: 0, brake: 0, steer: 0 };
  const splits = {};
  let s = sA, best = sA, gainT = 0, rec = 0, tries = 0, lastRec = -1e9, off = 0, flips = 0, doneT = null, maxP = 0, maxR = 0, el = 0;
  for (let i = 0; el < SECS; i++) {
    el = i * H;
    if (i % 20 === 0) {
      const p = car.chassis.translation();
      let bs = s, bd = 1e9; for (let q = Math.max(0, s - 6); q < Math.min(t.length, s + 12); q += 0.25) { const pp = pathPoint(t, q), dd = Math.hypot(pp.x - p.x, pp.z - p.z); if (dd < bd) { bd = dd; bs = q; } }
      s = bs; if (s > best + 0.3) { best = s; gainT = el; for (const q of t.pieceList) if (splits[q.name] == null && best >= q.s1) splits[q.name] = el; }
      if (best >= sEnd) { doneT = el; break; }
      if (el - gainT > 90) break;
      const a = car.attitude(); maxP = Math.max(maxP, Math.abs(a.pitch)); maxR = Math.max(maxR, Math.abs(a.roll));
      if (process.env.PATHLOG && i % 400 === 0) { const pp = pathPoint(t, s); console.log(`    t=${el.toFixed(0)} s=${s.toFixed(1)} lat ${((p.x - pp.x) * -pp.tz + (p.z - pp.z) * pp.tx).toFixed(2)} line ${(way(s) + off).toFixed(2)} v ${car.speed().toFixed(2)} thr ${inp.throttle.toFixed(2)} pitch ${(a.pitch * 57.3).toFixed(0)} roll ${(a.roll * 57.3).toFixed(0)}`); }
      if (rec > 0) {
        rec -= 20 * H;
        if (rec > 2.6) { inp.throttle = 0; inp.brake = 1; inp.steer = 0; } else { d.gear = -1; inp.brake = 0; inp.throttle = 0.6; inp.steer = 0; }
        if (rec <= 0) { inp.throttle = 0; inp.brake = 1; d.gear = 1; off = [0.7, -0.7, 0, 1.2, -1.2][tries % 5]; }
        car.step(inp, H); continue;
      }
      if (el - gainT > 18 && el - lastRec > 22 && tries < (pc.id === 'whole' ? 60 : 12)) { tries++; lastRec = el; rec = 3.4; car.step(inp, H); continue; }
      const sl = Math.min(t.length, s + 3 + spec.wheelbase), lk = pathPoint(t, sl), o = off + way(sl);
      const want = Math.atan2(-(lk.x - lk.tz * o - p.x), -(lk.z + lk.tx * o - p.z));
      let err = want - a.heading; err = Math.atan2(Math.sin(err), Math.cos(err));
      inp.steer = Math.max(-1, Math.min(1, err * 2.2));
      const v = car.speed(), floor = Math.min(0.7, 0.05 + Math.max(0, Math.sin(a.pitch)) * 0.7);
      inp.brake = 0;
      inp.throttle = v < 0.25 ? Math.min(1, inp.throttle + 0.02) : v < 0.5 ? Math.min(0.6, inp.throttle + 0.02) : v > 1.2 ? Math.max(floor, inp.throttle - 0.05) : inp.throttle;
      if (v > 1.8) { inp.throttle = Math.min(inp.throttle, floor * 0.6); inp.brake = 0.4; }
      if (car.upsideDown()) { flips++; break; }
    }
    car.step(inp, H);
  }
  if (process.env.TRACE && doneT == null) {
    const p = car.chassis.translation(), pp = pathPoint(t, s), a = car.attitude();
    console.log(`    at s=${s.toFixed(1)} lat ${((p.x - pp.x) * -pp.tz + (p.z - pp.z) * pp.tx).toFixed(2)} (line ${way(s).toFixed(2)}) pitch ${(a.pitch * 57.3).toFixed(0)} roll ${(a.roll * 57.3).toFixed(0)} wheels ${car.wheelState.map((w) => (w.grounded ? 'g' : '-') + ' N' + ((w.load ?? 0) / 1000).toFixed(1) + ' slip' + (w.slip ?? 0).toFixed(1)).join(', ')}`);
    for (const [nm, b] of [['chassis', car.chassis], ['frontAxle', car.axles[0]?.body], ['rearAxle', car.axles[1]?.body]].filter((q) => q[1])) for (let k = 0; k < b.numColliders(); k++) {
      const col = b.collider(k);
      world.contactPairsWith(col, (o) => world.contactPair(col, o, (m) => { let n = 0; for (let q = 0; q < m.numContacts(); q++) if (m.contactDist(q) < 0.02) n++; if (n) console.log(`    contact ${nm}#${k} with ${terrain.rockGroups?.get(o.handle)?.kind ?? (o.handle === terrain.ground.handle ? 'ground' : 'other')}`); }));
    }
  }
  if (pc.id === 'whole') console.log('    splits (s past each piece): ' + Object.entries(splits).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', '));
  console.log(`  ${t.name} | ${pc.name.padEnd(20)} ${doneT != null ? `done ${doneT.toFixed(0).padStart(4)} s` : `STUCK at s=${best.toFixed(1)} (${(best - pc.s0).toFixed(1)} m in)`}${tries ? ` backups ${tries}` : ''}${flips ? ' FLIPPED' : ''}  max pitch ${(maxP * 57.3).toFixed(0)} roll ${(maxR * 57.3).toFixed(0)}`);
  car.destroy();
}
