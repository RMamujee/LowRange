// Remote truck snapshots in, a smooth pose out: a small ring buffer per player, sampled a fixed
// delay behind the newest data (so jitter and a lost packet or two never show), with Hermite
// position (uses the sent velocities), slerped rotation, short extrapolation when data is late, and
// a snap (no slide across the map) when the sender teleported.
//
// Clock: the sender stamps its own ms clock; offset = arrival - stamp, kept as a slowly rising
// minimum (the least-delayed packet sets it, and it creeps up 0.5 ms/s so a drifting clock or a
// route change is followed). Render time = now - offset - delay, in the sender's clock.
// No allocation per push or per sample after construction. No DOM, no three.js (test/net_interp.mjs).
import { newSnap, copySnap, F } from './protocol.js';

export const INTERP = {
  DELAY: 120,         // ms behind the newest data
  EXTRAP: 250,        // ms of extrapolation at most, then the truck holds still
  TELEPORT: 8,        // m between two snapshots beyond what their speed explains: a teleport
  DRIFT: 0.0005,      // offset creep (ms per ms)
  N: 32,              // snapshots kept
  OLD: 2000,          // ms: a snapshot older than the render time by this much is dropped
};

const TAU = Math.PI * 2;
const wrap = (a) => a - TAU * Math.floor((a + Math.PI) / TAU); // -> [-pi, pi)

function slerp(a, b, t, out) {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let c = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (c < 0) { c = -c; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let k0, k1;
  if (c > 0.9995) { k0 = 1 - t; k1 = t; } else {
    const th = Math.acos(Math.min(1, c)), s = Math.sin(th);
    k0 = Math.sin((1 - t) * th) / s; k1 = Math.sin(t * th) / s;
  }
  out.x = a.x * k0 + bx * k1; out.y = a.y * k0 + by * k1; out.z = a.z * k0 + bz * k1; out.w = a.w * k0 + bw * k1;
  const n = Math.hypot(out.x, out.y, out.z, out.w) || 1;
  out.x /= n; out.y /= n; out.z /= n; out.w /= n;
}
// rotate q by world angular velocity w over dt seconds: out = exp(w dt / 2) * q
function spinQuat(q, w, dt, out) {
  const ax = w.x * dt, ay = w.y * dt, az = w.z * dt, ang = Math.hypot(ax, ay, az);
  let dx = 0, dy = 0, dz = 0, dw = 1;
  if (ang > 1e-9) { const s = Math.sin(ang / 2) / ang; dx = ax * s; dy = ay * s; dz = az * s; dw = Math.cos(ang / 2); }
  const x = dw * q.x + dx * q.w + dy * q.z - dz * q.y;
  const y = dw * q.y - dx * q.z + dy * q.w + dz * q.x;
  const z = dw * q.z + dx * q.y - dy * q.x + dz * q.w;
  const ww = dw * q.w - dx * q.x - dy * q.y - dz * q.z;
  const n = Math.hypot(x, y, z, ww) || 1;
  out.x = x / n; out.y = y / n; out.z = z / n; out.w = ww / n;
}

export class SnapBuffer {
  constructor(opts = {}) {
    this.o = { ...INTERP, ...opts };
    this.slots = Array.from({ length: this.o.N }, () => ({ s: newSnap(), t: 0 })); // t: sender time, unwrapped
    this.order = [];          // slot indices sorted by t (oldest first); its length never passes N
    this.free = this.slots.map((_, i) => i).reverse();
    this.off = null;          // clock offset estimate (ms)
    this.lastLocal = 0;       // local time of the newest arrival
    this.lastT = null;        // newest unwrapped sender time
    this.received = 0; this.dropped = 0;
    this.radius = opts.radius ?? 0.4; // wheel radius: picks the right turn count for a fast-spinning wheel
  }

  clear() { this.free = this.slots.map((_, i) => i).reverse(); this.order.length = 0; this.off = null; this.lastT = null; }
  get size() { return this.order.length; }
  newest() { return this.order.length ? this.slots[this.order[this.order.length - 1]].s : null; }

  // snap: a decoded snapshot (copied in); now: local ms. Returns false when it was dropped.
  push(snap, now) {
    // unwrap the sender's u32 ms stamp around the newest one we have
    let t = snap.time;
    if (this.lastT !== null) { let d = (snap.time - (this.lastT >>> 0)) | 0; t = this.lastT + d; }
    if (this.lastT !== null && Math.abs(t - this.lastT) > 600000) { this.clear(); t = snap.time; } // a new clock: start again
    const off = now - t;
    if (this.off === null) this.off = off;
    else this.off = Math.min(this.off + (now - this.lastLocal) * this.o.DRIFT, off);
    this.lastLocal = now;
    // too old to ever be shown, or a duplicate: drop
    const render = now - this.off - this.o.DELAY;
    if (t < render - this.o.OLD) { this.dropped++; return false; }
    for (let i = this.order.length - 1; i >= 0; i--) { const st = this.slots[this.order[i]].t; if (st === t) { this.dropped++; return false; } if (st < t) break; }
    let k = this.free.pop();
    if (k === undefined) k = this.order.shift(); // full: overwrite the oldest
    const slot = this.slots[k];
    copySnap(slot.s, snap); slot.t = t;
    // insert sorted (reordered packets land in their place)
    const ord = this.order;
    ord.push(k);
    for (let i = ord.length - 1; i > 0 && this.slots[ord[i - 1]].t > t; i--) { ord[i] = ord[i - 1]; ord[i - 1] = k; }
    if (this.lastT === null || t > this.lastT) this.lastT = t;
    this.received++;
    return true;
  }

  // For physics (the line between two trucks), not drawing: the newest snapshot carried forward to
  // the sender's present, now - offset + ahead (ahead: the one-way trip, half the ping), from its
  // velocities and the line's rate between the newest two. No interpolation delay. Same out fields.
  predict(now, ahead, out) {
    const ord = this.order, n = ord.length;
    if (!n) return false;
    const L = this.slots[ord[n - 1]], s = L.s;
    const dt = Math.max(0, Math.min(this.o.EXTRAP + 150, now - this.off + ahead - L.t)) / 1000;
    copySnap(out, s);
    out.p.x = s.p.x + s.v.x * dt; out.p.y = s.p.y + s.v.y * dt; out.p.z = s.p.z + s.v.z * dt;
    spinQuat(s.q, s.w, dt, out.q);
    let rate = 0;
    if (n > 1) {
      const K = this.slots[ord[n - 2]], T = (L.t - K.t) / 1000;
      if (T > 0 && (K.s.flags & F.HOOKED) && (s.flags & F.HOOKED)) rate = Math.max(-2, Math.min(2, (s.line - K.s.line) / T));
    }
    out.lineRate = rate; out.line = Math.max(0, s.line + rate * dt);
    out.stale = now - this.lastLocal; out.mode = 'predict';
    return true;
  }

  // out: a newSnap() plus { lineRate, stale, mode } written in place. now: local ms. Returns false
  // when there is nothing to show yet.
  sample(now, out) {
    const ord = this.order, n = ord.length;
    if (!n) return false;
    const render = now - this.off - this.o.DELAY;
    // drop snapshots no longer needed (keep one before the render time)
    while (ord.length > 2 && this.slots[ord[1]].t <= render - this.o.OLD) this.free.push(ord.shift());
    out.stale = now - this.lastLocal;
    const first = this.slots[ord[0]], last = this.slots[ord[ord.length - 1]];
    if (render <= first.t) { copySnap(out, first.s); out.lineRate = 0; out.mode = 'hold'; return true; }
    if (render >= last.t) {
      // extrapolate from the newest, a little
      const dt = Math.min(render - last.t, this.o.EXTRAP) / 1000, s = last.s;
      copySnap(out, s);
      out.p.x = s.p.x + s.v.x * dt; out.p.y = s.p.y + s.v.y * dt; out.p.z = s.p.z + s.v.z * dt;
      spinQuat(s.q, s.w, dt, out.q);
      // the wheels keep rolling at the truck's forward speed
      const fx = -2 * (s.q.x * s.q.z + s.q.w * s.q.y), fz = -(1 - 2 * (s.q.x * s.q.x + s.q.y * s.q.y));
      const turn = -((s.v.x * fx + s.v.z * fz) / Math.max(0.1, this.radius)) * dt;
      for (let i = 0; i < 4; i++) out.spin[i] = s.spin[i] + turn;
      out.lineRate = 0; out.time = last.t + dt * 1000; out.mode = render - last.t > this.o.EXTRAP ? 'hold' : 'extrap';
      return true;
    }
    // bracket
    let j = 1;
    while (j < ord.length && this.slots[ord[j]].t < render) j++;
    const A = this.slots[ord[j - 1]], B = this.slots[ord[j]];
    const a = A.s, b = B.s, T = (B.t - A.t) / 1000, u = T > 0 ? (render - A.t) / (B.t - A.t) : 1;
    const jump = Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y, b.p.z - a.p.z);
    const vmax = Math.max(Math.hypot(a.v.x, a.v.y, a.v.z), Math.hypot(b.v.x, b.v.y, b.v.z));
    if (jump > this.o.TELEPORT + vmax * T * 1.5) { copySnap(out, u < 1 ? a : b); out.lineRate = 0; out.mode = 'snap'; return true; }
    // Hermite position with the snapshots' velocities
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    out.p.x = h00 * a.p.x + h10 * T * a.v.x + h01 * b.p.x + h11 * T * b.v.x;
    out.p.y = h00 * a.p.y + h10 * T * a.v.y + h01 * b.p.y + h11 * T * b.v.y;
    out.p.z = h00 * a.p.z + h10 * T * a.v.z + h01 * b.p.z + h11 * T * b.v.z;
    slerp(a.q, b.q, u, out.q);
    out.v.x = a.v.x + (b.v.x - a.v.x) * u; out.v.y = a.v.y + (b.v.y - a.v.y) * u; out.v.z = a.v.z + (b.v.z - a.v.z) * u;
    out.w.x = a.w.x + (b.w.x - a.w.x) * u; out.w.y = a.w.y + (b.w.y - a.w.y) * u; out.w.z = a.w.z + (b.w.z - a.w.z) * u;
    for (let i = 0; i < 12; i++) out.wl[i] = a.wl[i] + (b.wl[i] - a.wl[i]) * u;
    for (let i = 0; i < 4; i++) out.steer[i] = a.steer[i] + (b.steer[i] - a.steer[i]) * u;
    for (let i = 0; i < 2; i++) out.roll[i] = a.roll[i] + (b.roll[i] - a.roll[i]) * u;
    // wheel spin: how far the wheel should have turned at the truck's forward speed picks the turn count
    const fx = -2 * (a.q.x * a.q.z + a.q.w * a.q.y), fz = -(1 - 2 * (a.q.x * a.q.x + a.q.y * a.q.y)); // chassis -Z in world
    const fwd = (a.v.x * fx + a.v.z * fz + b.v.x * fx + b.v.z * fz) / 2;
    const expect = -(fwd / Math.max(0.1, this.radius)) * T; // rolling forward turns the wheel about -X (the game's sign)
    for (let i = 0; i < 4; i++) {
      const d = expect + wrap(b.spin[i] - a.spin[i] - expect);
      out.spin[i] = a.spin[i] + d * u;
    }
    out.flags = u < 0.5 ? a.flags : b.flags;
    out.cfg = b.cfg; out.seq = b.seq; out.time = render;
    const hooked = (a.flags & F.HOOKED) && (b.flags & F.HOOKED);
    if (hooked) {
      out.anchor.x = a.anchor.x + (b.anchor.x - a.anchor.x) * u; out.anchor.y = a.anchor.y + (b.anchor.y - a.anchor.y) * u; out.anchor.z = a.anchor.z + (b.anchor.z - a.anchor.z) * u;
      out.line = a.line + (b.line - a.line) * u; out.lineRate = T > 0 ? (b.line - a.line) / T : 0;
    } else { const s = u < 0.5 ? a : b; Object.assign(out.anchor, s.anchor); out.line = s.line; out.lineRate = 0; }
    out.mode = 'interp';
    return true;
  }
}

export function newSample() { const s = newSnap(); s.lineRate = 0; s.stale = 0; s.mode = 'none'; return s; }
