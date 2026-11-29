// The remote-truck interpolation buffer (src/net/interp.js), headless. A sender drives a known path
// (a circle at 6 m/s with a turning body, spinning wheels and a line paying in); its 20 Hz snapshots
// go through the real encoder / decoder and a link with delay, jitter, loss and reordering; the
// receiver samples every 16 ms. Checks the drawn pose against where the truck truly was at the
// render time, under: clean, jitter, 10% loss, heavy reordering, a late join, a stall then
// recovery, a teleport (snap, no slide), a sender clock that drifts, plus physics prediction.
//   node test/net_interp.mjs
import { newSnap, encodeState, decodeState, STATE_BYTES_HOOKED, F } from '../src/net/protocol.js';
import { SnapBuffer, newSample, INTERP } from '../src/net/interp.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const RAD = 30, SPEED = 6, WR = 0.4;
// the true state at sender time t (ms)
function truth(t, s, teleportAt = Infinity) {
  const a = (t / 1000) * (SPEED / RAD), jump = t >= teleportAt ? 200 : 0;
  s.p.x = Math.cos(a) * RAD + jump; s.p.y = 2 + Math.sin(t / 700) * 0.3; s.p.z = Math.sin(a) * RAD;
  const vx = -Math.sin(a) * SPEED, vz = Math.cos(a) * SPEED;
  s.v.x = vx; s.v.y = Math.cos(t / 700) * 0.3 / 0.7; s.v.z = vz;
  // heading: the chassis -Z axis along the velocity
  const yaw = Math.atan2(-vx, -vz);
  s.q.x = 0; s.q.y = Math.sin(yaw / 2); s.q.z = 0; s.q.w = Math.cos(yaw / 2);
  s.w.x = 0; s.w.y = -SPEED / RAD; s.w.z = 0; // the heading turns clockwise seen from above as a grows
  for (let i = 0; i < 4; i++) { s.wl[i * 3] = i % 2 ? 0.8 : -0.8; s.wl[i * 3 + 1] = -0.3 + 0.05 * Math.sin(t / 300 + i); s.wl[i * 3 + 2] = i < 2 ? -1.4 : 1.4; }
  for (let i = 0; i < 4; i++) { s.steer[i] = i < 2 ? 0.15 : 0; let sp = (-(SPEED / WR) * (t / 1000)) % (2 * Math.PI); if (sp < 0) sp += 2 * Math.PI; s.spin[i] = sp; }
  s.roll[0] = 0.1 * Math.sin(t / 500); s.roll[1] = -s.roll[0];
  s.flags = F.RUNNING | F.HOOKED; s.anchor.x = 0; s.anchor.y = 0; s.anchor.z = 0; s.line = 20 - (t / 1000) * 0.5;
  return s;
}
function run({ delay = 80, jitter = 0, loss = 0, reorder = 0, secs = 12, startAt = 0, stall = null, teleportAt = Infinity, drift = 0, seed = 1 } = {}) {
  let r = seed; const rnd = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 2 ** 32; };
  const buf = new SnapBuffer({ radius: WR }), q = [], s = newSnap(), d = newSnap(), out = newSample(), tr = newSnap();
  const bytes = new Uint8Array(STATE_BYTES_HOOKED);
  const clockOff = 123456789; // the sender's clock reads differently
  let errMax = 0, errSum = 0, n = 0, angMax = 0, spinMax = 0, holes = 0, slideMax = 0, lineErr = 0, predErr = 0;
  for (let t = 0; t < secs * 1000; t += 1) {
    if (t % 50 === 0 && t >= startAt && !(stall && t >= stall[0] && t < stall[1])) {
      truth(t, s, teleportAt); s.time = (t * (1 + drift) + clockOff) >>> 0; s.seq = t / 50;
      const len = encodeState(s, bytes);
      if (rnd() >= loss) {
        let at = t + delay + (rnd() * 2 - 1) * jitter;
        if (reorder && rnd() < reorder) at += 60 + rnd() * 80; // held back past later packets
        q.push({ at, b: bytes.slice(0, len) });
      }
    }
    for (let i = q.length - 1; i >= 0; i--) if (q[i].at <= t) { if (decodeState(q[i].b, d)) buf.push(d, t); q.splice(i, 1); }
    if (t % 16 === 0 && t > startAt + 1500) {
      if (!buf.sample(t, out)) { holes++; continue; }
      // where was the truck at the render time (sender clock -> true t)?
      const tt = ((out.time - clockOff) / (1 + drift));
      truth(tt, tr, teleportAt);
      const e = Math.hypot(out.p.x - tr.p.x, out.p.y - tr.p.y, out.p.z - tr.p.z);
      if (out.mode !== 'snap') { errMax = Math.max(errMax, e); errSum += e; n++; }
      const dq = Math.abs(out.q.x * tr.q.x + out.q.y * tr.q.y + out.q.z * tr.q.z + out.q.w * tr.q.w);
      angMax = Math.max(angMax, 2 * Math.acos(Math.min(1, dq)));
      for (let i = 0; i < 4; i++) { let ds = Math.abs(out.spin[i] - tr.spin[i]) % (2 * Math.PI); ds = Math.min(ds, 2 * Math.PI - ds); spinMax = Math.max(spinMax, ds); }
      lineErr = Math.max(lineErr, Math.abs(out.line - tr.line));
      // near a teleport: never drawn half way between the two places
      if (teleportAt < Infinity) { const dOld = Math.hypot(out.p.x - (tr.p.x - (tt >= teleportAt ? 200 : 0)), out.p.z - tr.p.z), dNew = Math.hypot(out.p.x - (tr.p.x + (tt >= teleportAt ? 0 : 200)), out.p.z - tr.p.z); slideMax = Math.max(slideMax, Math.min(dOld, dNew)); }
      // physics prediction: the newest snapshot carried forward to the sender's present
      if (t > startAt + 3000 && !(stall && t >= stall[0] && t < stall[1] + 600) && !(t > teleportAt - 400 && t < teleportAt + 600)) {
        const pr = newSample(); buf.predict(t, delay, pr); truth(t, tr, teleportAt);
        predErr = Math.max(predErr, Math.hypot(pr.p.x - tr.p.x, pr.p.z - tr.p.z));
      }
    }
  }
  return { errMax, errMean: errSum / Math.max(1, n), angMax, spinMax, holes, slideMax, lineErr, predErr, kept: buf.size };
}
const show = (r) => `pos max ${(r.errMax * 100).toFixed(1)} cm (mean ${(r.errMean * 100).toFixed(1)}), rot max ${(r.angMax * 57.3).toFixed(2)} deg, wheel spin max ${(r.spinMax * 57.3).toFixed(1)} deg, line ${(r.lineErr * 100).toFixed(1)} cm, predicted ${(r.predErr * 100).toFixed(1)} cm`;

{ const r = run(); console.log('  clean 80 ms:', show(r)); check(r.errMax < 0.03 && r.angMax < 0.01 && r.spinMax < 0.05 && r.lineErr < 0.01, 'clean link: the drawn truck is where it was (Hermite position, slerped rotation, wheel spin with the right turn count)'); }
{ const r = run({ delay: 150, jitter: 40 }); console.log('  150 +- 40 ms:', show(r)); check(r.errMax < 0.06 && r.angMax < 0.02 && r.holes === 0, 'jitter 40 ms: within 6 cm, no gaps'); }
{ const r = run({ delay: 120, jitter: 30, loss: 0.1 }); console.log('  10% loss:', show(r)); check(r.errMax < 0.25 && r.errMean < 0.04, 'one packet in ten lost: within 25 cm at worst, 4 cm on average'); }
{ const r = run({ delay: 100, jitter: 50, reorder: 0.3 }); console.log('  30% reordered:', show(r)); check(r.errMax < 0.3 && r.errMean < 0.05, 'packets out of order: put back in order, within 30 cm at worst'); }
{ const r = run({ delay: 100, startAt: 4000 }); console.log('  late join:', show(r)); check(r.errMax < 0.03 && r.holes === 0, 'a late joiner sees the truck at once and correctly'); }
{ const r = run({ delay: 100, stall: [5000, 6500] }); console.log('  1.5 s stall:', show(r)); check(r.holes === 0 && r.kept <= INTERP.N, `a 1.5 s stall: holds still after ${INTERP.EXTRAP} ms of extrapolation, recovers, no unbounded growth (${r.kept} kept)`); }
{ const r = run({ delay: 100, teleportAt: 6000 }); console.log('  teleport:', show(r), `slide ${r.slideMax.toFixed(2)} m`); check(r.slideMax < 0.5, 'a teleport snaps: never drawn sliding between the two places'); }
{ const r = run({ delay: 100, drift: 0.0002 }); console.log('  clock drift 200 ppm:', show(r)); check(r.errMax < 0.06, 'a sender clock running 200 ppm fast is followed'); }
{ const r = run({ delay: 150, jitter: 40 }); check(r.predErr < 0.6, `physics prediction (no interpolation delay): within ${(r.predErr * 100).toFixed(0)} cm of the true present on a 6 m/s turn`); }
{ // hostile ordering of sender times: nothing breaks, buffer stays bounded
  const buf = new SnapBuffer(), s = newSnap(), out = newSample(); let threw = 0;
  for (let k = 0; k < 5000; k++) { s.time = (Math.random() * 2 ** 32) >>> 0; s.p.x = Math.random() * 100; try { buf.push(s, k); buf.sample(k, out); } catch { threw++; } }
  check(threw === 0 && buf.size <= INTERP.N && Number.isFinite(out.p.x), `random sender clocks: nothing throws, the buffer stays at most ${INTERP.N}`);
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
