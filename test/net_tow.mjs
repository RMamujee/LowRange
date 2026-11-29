// Winching another player's truck over the network, headless: two real trucks in two separate
// physics worlds (each "machine" simulates only its own truck), joined only by snapshots sent through
// the real encoder / decoder at 20 Hz over a link with delay, jitter, loss and reordering, and the
// real interpolation buffer. The winching truck (A) uses its own Winch hooked to a moving anchor on
// B's hook point; B gets a TowLink row towards A's fairlead (src/net/tow.js).
//   S1  A parked, winches in; B in neutral is pulled up the grade, smoothly (no launch, no energy
//       gained once the drum stops, settles), both ends' tension at or under the rated pull
//   S2  as S1 with B braked: a tug of war at the cap, stick-slip at most, never past the rated pull
//   S3  (ENV S3=1, diagnostic only, no pass / fail) A reverses away in 4-Low with the line held
//   S4  B's cap ignores a claimed pull above A's rating; a stale link goes slack
// Each case runs at 0 ms and at 150 ms +- 40 ms (5% loss); S1 also at 250 ms +- 60 ms.
// Env for tuning: ONLY=<ms> (one latency), CASE=S1|S2|S3, FREQ=<Hz>, TRACE=1 T0= T1= EVERY=.
//   node test/net_tow.mjs
process.env.MAP = 'park';
const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
const { generateRocks, generateTrees, buildTerrainPhysics, heightAt, ROADS, pathPoint } = await import('../src/terrain.js');
const { ALL_VEHICLES } = await import('../src/specs.js');
const { Vehicle } = await import('../src/vehicle.js');
const { Winch, surfaceProbe } = await import('../src/winch/winch.js');
const { newSnap, encodeState, decodeState, STATE_BYTES_HOOKED } = await import('../src/net/protocol.js');
const { SnapBuffer, newSample } = await import('../src/net/interp.js');
const { sampleTruck, pointOn } = await import('../src/net/sample.js');
const { TowLink, movingAnchor, setAnchor, hookLocal, ratedPull, TOW } = await import('../src/net/tow.js');
await RAPIER.init();
if (process.env.FREQ) TOW.FREQ = +process.env.FREQ;
const ONLY = process.env.ONLY || '';

const H = 1 / 200;
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const spec = (id) => structuredClone(ALL_VEHICLES.find((v) => v.id === id));
const rocks = generateRocks(), trees = generateTrees(rocks);

// a straight stretch of road that climbs all the way (every metre higher than the one before, 1.5-6% in
// all): B sits at the low end, so it can only come up it on the line, never roll in by itself
let R0 = null, S0 = null;
for (const road of ROADS) {
  for (let s = 30; s < road.length - 60 && S0 === null; s += 2) {
    const a = pathPoint(road, s), b = pathPoint(road, s + 30);
    let d = Math.atan2(a.tx, a.tz) - Math.atan2(b.tx, b.tz); d = Math.atan2(Math.sin(d), Math.cos(d));
    let ok = Math.abs(d) < 0.08;
    const h0 = heightAt(a.x, a.z), h1 = heightAt(b.x, b.z), g = Math.abs(h1 - h0) / 30;
    if (g < 0.015 || g > 0.06) ok = false;
    const sg = Math.sign(h1 - h0);
    for (let k = 1, prev = h0; k <= 30 && ok; k += 1) { const p = pathPoint(road, s + k), h = heightAt(p.x, p.z); if ((h - prev) * sg <= 0) ok = false; prev = h; }
    if (ok) { S0 = s; R0 = road; }
  }
  if (R0) break;
}
if (S0 === null) { console.log('FAIL no straight, even road found'); process.exit(1); }
const yawAlong = (p, dir = 1) => Math.atan2(-p.tx * dir, -p.tz * dir);
// B on the low end, so the line has to pull it up the road's slight grade (it can't roll in by itself)
const hAt = (s) => { const p = pathPoint(R0, s); return heightAt(p.x, p.z); };
const UP = hAt(S0 + 16) >= hAt(S0);
const SA = UP ? S0 + 16 : S0, SB = UP ? S0 : S0 + 16, DA = UP ? -1 : 1, DB = -DA;

function machine(id, s, dir) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = H; world.numSolverIterations = 8;
  const terrain = buildTerrainPhysics(RAPIER, world, rocks, trees);
  const sp = spec(id), p = pathPoint(R0, s);
  const car = new Vehicle(RAPIER, world, sp, terrain, { x: p.x, y: heightAt(p.x, p.z) + sp.tire.radius - sp.axleY + 0.15, z: p.z }, yawAlong(p, dir));
  return { world, terrain, car, probe: surfaceProbe(RAPIER, world) };
}

// one-way link: delay, jitter, loss; packets may arrive out of order
function link(delay, jitter, loss, seed) {
  let r = seed;
  const rnd = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 2 ** 32; };
  const q = [];
  return {
    send(bytes, now) { if (rnd() < loss) return; q.push({ at: now + delay + (rnd() * 2 - 1) * jitter, b: bytes.slice() }); },
    deliver(now, fn) { for (let i = q.length - 1; i >= 0; i--) if (q[i].at <= now) { fn(q[i].b, q[i].at); q.splice(i, 1); } },
  };
}

// run one scenario; opts: { delay, jitter, loss, secs, bBrake, aRev, cmdUntil, claim }
function run(opts) {
  const A = machine('lc70', SA, DA), B = machine('taco', SB, DB);
  const settle = (m) => { for (let i = 0; i < 300; i++) m.car.step({ throttle: 0, brake: 1, steer: 0, handbrake: true }, H); };
  settle(A); settle(B);
  const w = new Winch(A.car, A.probe); A.car.winch = w;
  const anchor = movingAnchor();
  const capA = ratedPull(A.car.spec);
  const tow = new TowLink(B.car, 'front', capA); B.car.tow = tow;
  const AtoB = link(opts.delay, opts.jitter, opts.loss, 7), BtoA = link(opts.delay, opts.jitter, opts.loss, 11);
  const bufBatA = new SnapBuffer({ radius: B.car.spec.tire.radius }), bufAatB = new SnapBuffer({ radius: A.car.spec.tire.radius });
  const sA = newSnap(), sB = newSnap(), scratch = newSnap(), sampA = newSample(), sampB = newSample();
  const buf = new Uint8Array(STATE_BYTES_HOOKED);
  const flA = w.ws.fl, hookB = hookLocal(B.car.spec, 'front');
  const P = { x: 0, y: 0, z: 0 }, V = { x: 0, y: 0, z: 0 };
  let hooked = false, seq = 0;
  const log = { peakA: 0, peakB: 0, vmaxB: 0, vmaxA: 0, tipB: 0, gap0: 0, gap: [], aMove: 0, endV: 0, pulls: 0 };
  const a0 = A.car.chassis.translation(), b0 = B.car.chassis.translation();
  const steps = Math.round(opts.secs / H);
  for (let i = 0; i < steps; i++) {
    const now = i * H * 1000;
    // network: every 50 ms each machine sends its own truck
    if (i % 10 === 0) {
      const lineA = w.hooked ? { anchor: { x: w.anchor.x, y: w.anchor.y, z: w.anchor.z }, L: w.L, taut: w.taut } : null;
      let n = encodeState(sampleTruck(A.car, sA, { cfg: 0, seq: seq, time: now, line: lineA }), buf); AtoB.send(buf.subarray(0, n), now);
      n = encodeState(sampleTruck(B.car, sB, { cfg: 0, seq: seq++, time: now, line: null }), buf); BtoA.send(buf.subarray(0, n), now);
    }
    AtoB.deliver(now, (b, at) => { if (decodeState(b, scratch)) bufAatB.push(scratch, at); });
    BtoA.deliver(now, (b, at) => { if (decodeState(b, scratch)) bufBatA.push(scratch, at); });
    // frames (~67 Hz): each machine updates its view of the other end
    if (i % 3 === 0) {
      if (bufBatA.predict(now, opts.delay, sampB)) {
        pointOn(sampB, hookB, P, V);
        setAnchor(anchor, P, V, sampB.stale < TOW.STALE, hooked ? 3 * H : 0);
        if (!hooked && now > 1500) { hooked = true; w.hook(anchor); log.gap0 = w.geo.d; }
      }
      if (bufAatB.predict(now, opts.delay, sampA) && (sampA.flags & 8)) {
        pointOn(sampA, flA, P, V);
        tow.setTarget(P, V, sampA.line, sampA.lineRate, opts.claim ?? capA, sampA.stale < TOW.STALE, 3 * H);
      } else tow.setTarget(P, V, 0, 0, 0, false);
    }
    if (hooked) { w.cmd = now < (opts.cmdUntil ?? 1e12) ? (opts.aRev ? 0 : 1) : 0; w.powered = true; }
    const aIn = opts.aRev && hooked && now > 2500 && now < 8500 ? { throttle: 0.2, brake: 0, steer: 0, handbrake: false } : { throttle: 0, brake: opts.aRev ? 0 : 1, steer: 0, handbrake: !opts.aRev };
    if (opts.aRev) { A.car.dt.gear = -1; A.car.dt.autoClutch = true; A.car.dt.range = 'low'; A.car.dt.fourWD = true; }
    A.car.step(aIn, H);
    B.car.step(opts.bBrake || !hooked ? { throttle: 0, brake: 1, steer: 0, handbrake: true } : { throttle: 0, brake: 0, steer: 0, handbrake: false }, H);
    if (hooked) {
      log.peakA = Math.max(log.peakA, w.T / w.cap()); log.peakB = Math.max(log.peakB, tow.T / capA);
      const vb = B.car.chassis.linvel(), va = A.car.chassis.linvel();
      const sb = Math.hypot(vb.x, vb.y, vb.z); if (sb > log.vmaxB) { log.vmaxB = sb; log.vmaxBt = now; } const sa = Math.hypot(va.x, va.y, va.z); if (sa > log.vmaxA) { log.vmaxA = sa; log.vmaxAt = now; log.vmaxAv = [va.x, va.y, va.z].map((x) => x.toFixed(2)).join(","); }
      const { pitch, roll } = B.car.attitude(); log.tipB = Math.max(log.tipB, Math.abs(pitch), Math.abs(roll));
      if (tow.T > 0) log.pulls++;
      if (process.env.TRACE && i % +(process.env.EVERY ?? 4) === 0 && now > +(process.env.T0 ?? 0) && now < +(process.env.T1 ?? 4000)) console.log(now, 'TA', Math.round(w.T), 'TB', Math.round(tow.T), 'L', w.L.toFixed(2), 'd', w.geo?.d.toFixed(2), 'tL', tow.target.L.toFixed(2), 'vA', A.car.chassis.linvel().z.toFixed(2), 'vB', vb.z.toFixed(2), 'live', tow.target.live);
      if (i % 20 === 0) { const pa = A.car.chassis.translation(), pb = B.car.chassis.translation(); log.gap.push({ t: now, d: Math.hypot(pa.x - pb.x, pa.z - pb.z), vb: Math.hypot(vb.x, vb.z) }); }
    }
  }
  const a1 = A.car.chassis.translation(), b1 = B.car.chassis.translation();
  log.aMove = Math.hypot(a1.x - a0.x, a1.z - a0.z); log.bMove = Math.hypot(b1.x - b0.x, b1.z - b0.z);
  const vb = B.car.chassis.linvel(); log.endV = Math.hypot(vb.x, vb.z);
  log.capB = tow.cap; log.capA = capA;
  return log;
}
const fmt = (l) => `(A max at ${((l.vmaxAt ?? 0) / 1000).toFixed(2)} s: ${l.vmaxAv}; B max at ${((l.vmaxBt ?? 0) / 1000).toFixed(2)} s) A peak ${(l.peakA * 100).toFixed(0)}%, B peak ${(l.peakB * 100).toFixed(0)}% of A's rating, B moved ${l.bMove.toFixed(2)} m, A moved ${l.aMove.toFixed(2)} m, B max ${l.vmaxB.toFixed(2)} m/s, tilt ${(l.tipB * 57.3).toFixed(1)} deg, end speed ${l.endV.toFixed(3)} m/s`;
// surge: how much the gap swings about its trend in the last stretch (m)
function surge(l, fromT) {
  const g = l.gap.filter((x) => x.t >= fromT);
  if (g.length < 5) return 0;
  let worst = 0;
  for (let i = 2; i < g.length - 2; i++) worst = Math.max(worst, Math.abs(g[i].d - (g[i - 2].d + g[i + 2].d) / 2));
  return worst;
}

console.log(`road ${R0.name} s=${S0}: A Cruiser parked facing B, B Pickup 16 m back and ${Math.abs(hAt(S0 + 16) - hAt(S0)).toFixed(2)} m lower`);
for (const [delay, jitter, loss] of (ONLY ? [[+ONLY, 40, 0.05]] : [[0, 0, 0], [150, 40, 0.05], [250, 60, 0.05]])) {
  const tag = `${delay} ms +-${jitter}${loss ? ', 5% loss' : ''}`;
  const CASE = process.env.CASE || "";
  if (!CASE || CASE === "S1") {
  const l = run({ delay, jitter, loss, secs: 24, cmdUntil: 13000 });
  console.log(`  S1 ${tag}: ${fmt(l)}`);
  check(l.bMove > 4, `S1 ${tag}: B pulled in (${l.bMove.toFixed(2)} m)`);
  check(l.peakA <= 1.001 && l.peakB <= 1.001, `S1 ${tag}: tension within the rated pull at both ends`);
  check(l.vmaxB < 1.6 && l.aMove < 0.6, `S1 ${tag}: no launch (B max ${l.vmaxB.toFixed(2)} m/s; parked A moved ${l.aMove.toFixed(2)} m)`);
  { const before = Math.max(...l.gap.filter((g) => g.t < 13000).map((g) => g.vb)), after = Math.max(...l.gap.filter((g) => g.t >= 13000).map((g) => g.vb));
    check(after <= before + 0.02, `S1 ${tag}: no energy gained once the drum stops (B fastest ${before.toFixed(2)} m/s winching, ${after.toFixed(2)} m/s after)`); }
  check(l.tipB < 0.26, `S1 ${tag}: B stays flat (${(l.tipB * 57.3).toFixed(1)} deg)`);
  check(l.endV < 0.15, `S1 ${tag}: settles after the drum stops (${l.endV.toFixed(3)} m/s)`);
  }
  if (delay > 200 || process.env.S1) continue;
  if (!CASE || CASE === "S2") {
  const l2 = run({ delay, jitter, loss, secs: 20, bBrake: true });
  console.log(`  S2 ${tag}: ${fmt(l2)}`);
  check(l2.peakA <= 1.001 && l2.peakB <= 1.001, `S2 ${tag}: braked B: tension at most the rated pull at both ends (A ${(l2.peakA * 100).toFixed(0)}%, B ${(l2.peakB * 100).toFixed(0)}%)`);
  check(l2.vmaxA < 2 && l2.vmaxB < 2 && l2.tipB < 0.26, `S2 ${tag}: braked B: no launch, stick-slip at most (A ${l2.vmaxA.toFixed(2)}, B ${l2.vmaxB.toFixed(2)} m/s)`);
  }
  if (!process.env.S3 && CASE !== 'S3') continue;
  // diagnostic only: on this graded road the trucks roll as much as they are towed, so it reads but
  // does not judge (see docs/HANDOFF.md, Multiplayer: not verified)
  const l3 = run({ delay, jitter, loss, secs: 24, aRev: true });
  console.log(`  S3 (diagnostic) ${tag}: ${fmt(l3)}, gap swing ${surge(l3, 12000).toFixed(3)} m`);
}
{
  const l = run({ delay: 150, jitter: 40, loss: 0.05, secs: 12, bBrake: true, claim: 1e9 });
  check(l.capB <= l.capA + 1e-6 && l.peakB <= 1.001, `S4: a claimed pull of 1e9 N is capped at A's rating (${Math.round(l.capA)} N), peak ${(l.peakB * 100).toFixed(0)}%`);
  const B = machine('taco', S0, 1);
  const tow = new TowLink(B.car, 'front', 1000);
  tow.setTarget({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1, 0, 1000, false);
  const extra = { rows: [] };
  tow.addRow(extra, B.car.chassis.translation(), B.car.chassis.rotation(), H);
  check(extra.rows.length === 0 && tow.T === 0, 'S4: a stale / not-live link adds no row');
  tow.setTarget({ x: 1e9, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1, 0, 1000, true);
  check(tow.broken(), 'S4: an other end far past the line length reads as broken (the session lets go)');
}
{ // S5: another player's truck is always among the anchors K offers, however many posts are better placed
  const { AnchorFinder } = await import('../src/winch/anchors.js');
  const A = machine('lc70', SA, DA);
  for (let i = 0; i < 300; i++) A.car.step({ throttle: 0, brake: 1, steer: 0, handbrake: true }, H);
  const w = new Winch(A.car, A.probe), F0 = w.fairlead(), h = A.car.attitude().heading, fx = -Math.sin(h), fz = -Math.cos(h);
  // 30 posts fanned out ahead at the ideal distance (they outscore everything), the truck 7 m dead ahead
  const posts = Array.from({ length: 30 }, (_, k) => { const a = (k / 29 - 0.5) * 1.2, d = 15 + (k % 3); const x = F0.x + (fx * Math.cos(a) - fz * Math.sin(a)) * d, z = F0.z + (fz * Math.cos(a) + fx * Math.sin(a)) * d; return { kind: 'post', x, z, ground: heightAt(x, z), r: 0.08, h: 0.75, i: k }; });
  const tx = F0.x + fx * 7, tz = F0.z + fz * 7, anc = movingAnchor();
  const rec = { kind: 'truck', label: 'Other truck', x: tx, z: tz, ground: heightAt(tx, tz), r: 1.6, h: 0.5, request: () => {}, attach: () => { setAnchor(anc, { x: tx, y: heightAt(tx, tz) + 0.6, z: tz }, { x: 0, y: 0, z: 0 }); return anc; } };
  const finder = new AnchorFinder(posts, { R: RAPIER, world: A.world, probe: A.probe, terrain: A.terrain });
  const without = finder.candidates(A.car, w.ws, F0);
  finder.dynamic = () => [rec];
  const withT = finder.candidates(A.car, w.ws, F0);
  check(without.length >= 8 && withT.some((c) => c.a === rec), `S5: with ${without.length} posts offered, the other player's truck is still offered (${withT.length} candidates, truck at #${withT.findIndex((c) => c.a === rec) + 1})`);
  finder.dynamic = null;
  check(JSON.stringify(finder.candidates(A.car, w.ws, F0).map((c) => c.a.i)) === JSON.stringify(without.map((c) => c.a.i)), 'S5: outside a room the anchor list is unchanged');
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
