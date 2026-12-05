// The local truck as a snapshot (read-only: nothing here touches the physics), and points on a remote
// truck from its interpolated snapshot. No DOM, no three.js.
import { F } from './protocol.js';

// q^-1 * a (unit quaternions), into out
function qmulConj(a, b, out) { // out = conj(a) * b
  const ax = -a.x, ay = -a.y, az = -a.z, aw = a.w;
  out.x = aw * b.x + ax * b.w + ay * b.z - az * b.y;
  out.y = aw * b.y - ax * b.z + ay * b.w + az * b.x;
  out.z = aw * b.z + ax * b.y - ay * b.x + az * b.w;
  out.w = aw * b.w - ax * b.x - ay * b.y - az * b.z;
  return out;
}
// rotate p by q, into out
export function qrotInto(q, px, py, pz, out) {
  const { x, y, z, w } = q;
  const ix = w * px + y * pz - z * py, iy = w * py + z * px - x * pz;
  const iz = w * pz + x * py - y * px, iw = -x * px - y * py - z * pz;
  out.x = ix * w + iw * -x + iy * -z - iz * -y; out.y = iy * w + iw * -y + iz * -x - ix * -z; out.z = iz * w + iw * -z + ix * -y - iy * -x;
  return out;
}
const _r = { x: 0, y: 0, z: 0, w: 1 }, _v = { x: 0, y: 0, z: 0 }, _ci = { x: 0, y: 0, z: 0, w: 1 };

// car: a Vehicle; s: a newSnap() (filled in); extra: { cfg, seq, time, brake, reverse, running, inRun,
// line: null | { anchor {x,y,z}, L, taut, rear (from the rear winch) } }
export function sampleTruck(car, s, extra) {
  const c = car.chassis, p = c.translation(), q = c.rotation(), lv = c.linvel(), av = c.angvel();
  s.cfg = extra.cfg | 0; s.seq = extra.seq | 0; s.time = extra.time;
  s.p.x = p.x; s.p.y = p.y; s.p.z = p.z; s.q.x = q.x; s.q.y = q.y; s.q.z = q.z; s.q.w = q.w;
  s.v.x = lv.x; s.v.y = lv.y; s.v.z = lv.z; s.w.x = av.x; s.w.y = av.y; s.w.z = av.z;
  _ci.x = -q.x; _ci.y = -q.y; _ci.z = -q.z; _ci.w = q.w;
  for (let i = 0; i < 4; i++) {
    const wp = car.wheels[i].translation();
    qrotInto(_ci, wp.x - p.x, wp.y - p.y, wp.z - p.z, _v);
    s.wl[i * 3] = _v.x; s.wl[i * 3 + 1] = _v.y; s.wl[i * 3 + 2] = _v.z;
    const ax = car.axles[i >> 1];
    const parentQ = ax.body ? ax.body.rotation() : q;
    const kq = car.knuckles[i].rotation();
    qmulConj(parentQ, kq, _r); s.steer[i] = 2 * Math.atan2(_r.y, _r.w);
    qmulConj(kq, car.wheels[i].rotation(), _r); s.spin[i] = 2 * Math.atan2(_r.x, _r.w);
  }
  for (let a = 0; a < 2; a++) {
    const ax = car.axles[a];
    if (!ax.body) { s.roll[a] = 0; continue; }
    qmulConj(q, ax.body.rotation(), _r); s.roll[a] = 2 * Math.atan2(_r.z, _r.w);
  }
  let f = 0;
  if (extra.brake) f |= F.BRAKE;
  if (extra.reverse) f |= F.REVERSE;
  if (extra.running) f |= F.RUNNING;
  if (extra.inRun) f |= F.IN_RUN;
  if (extra.lights) f |= F.LIGHTS; // [daynight]
  if (extra.line) { f |= F.HOOKED; if (extra.line.taut) f |= F.TAUT; if (extra.line.rear) f |= F.REAR; s.anchor.x = extra.line.anchor.x; s.anchor.y = extra.line.anchor.y; s.anchor.z = extra.line.anchor.z; s.line = extra.line.L; }
  else { s.anchor.x = s.anchor.y = s.anchor.z = 0; s.line = 0; }
  s.flags = f;
  return s;
}

// A chassis-local point on a remote truck at its sampled pose: world position and velocity (v + w x r)
export function pointOn(s, local, outP, outV) {
  qrotInto(s.q, local.x, local.y, local.z, _v);
  outP.x = s.p.x + _v.x; outP.y = s.p.y + _v.y; outP.z = s.p.z + _v.z;
  if (outV) {
    const w = s.w;
    outV.x = s.v.x + (w.y * _v.z - w.z * _v.y); outV.y = s.v.y + (w.z * _v.x - w.x * _v.z); outV.z = s.v.z + (w.x * _v.y - w.y * _v.x);
  }
  return outP;
}
