// Winching another player's truck: the line between two trucks on two machines.
//
// Each client simulates only its own truck, so the rope force is applied at both ends separately:
//  - the winching player (A): its own Winch (src/winch/winch.js) hooked to a moving anchor, the
//    other truck's hook point as A sees it (interpolated), with that point's velocity and the softer
//    player-line spring (TOW.FREQ). The drum, the cap and the HUD are the normal winch's.
//  - the player being pulled (B): a TowLink on B's own truck, one more row in B's drivetrain solve
//    (Vehicle.postPhysics `this.tow`), the same one-sided soft line between B's hook point and A's
//    fairlead (interpolated), with the line length A reports. Only while B has accepted, and never
//    harder than what A's winch is rated to pull (checked here from A's rig, not taken from A).
// The spring is soft (1.2 Hz) and damped on the relative speed along the line, so 100-200 ms of delay
// at each end cannot pump energy into the pair (test/net_tow.mjs drives two real trucks through a
// delayed, jittery, lossy link). Slack lines add no row: nothing changes for a truck not on a line.
// No DOM and no three.js.
import { winchSpec } from '../winch/winch.js';

export const TOW = {
  FREQ: 1.2,          // Hz: player line + mounts, softer than a line to a fixed anchor (2.5)
  ZETA: 1.0,
  SLACK_SKIP: 0.5,    // m of slack beyond which no row is added
  BREAK: 8,           // m past the line's length: the trucks are no longer where the line says (teleport, desync): let go
  STALE: 1500,        // ms without data from the other end: the line goes slack
  EASE: 0.12,         // s: how fast a corrected report of the other end is taken up
};

const v3 = (x, y, z) => ({ x, y, z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
function qrot(q, p) {
  const { x, y, z, w } = q;
  const ix = w * p.x + y * p.z - z * p.y, iy = w * p.y + z * p.x - x * p.z;
  const iz = w * p.z + x * p.y - y * p.x, iw = -x * p.x - y * p.y - z * p.z;
  return v3(ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x);
}

// the mass Vehicle uses (src/vehicle.js `get mass`), from a spec alone
export const rigMass = (s) => s.chassis.mass + 2 * s.axleMass * 1.15 + 4 * (s.tire.mass + 25);
// a rig's first-layer rated pull (N): the most its winch ever pulls; 0 without a winch
export function ratedPull(spec) { const w = winchSpec(spec, rigMass(spec)); return w ? w.pull : 0; }
// where a line is tied on a truck, chassis-local: the winch fairlead at the front, a tow point on the
// rear bumper at the back
export function hookLocal(spec, end) {
  const w = winchSpec(spec, rigMass(spec));
  const f = w ? w.fl : v3(0, 0, -spec.chassis.size[2] / 2 - 0.1);
  if (end === 'front') return v3(f.x, f.y, f.z);
  return v3(0, f.y, spec.chassis.size[2] / 2 + 0.12);
}
// which end of a truck at pose (p, q) faces a point F
export function nearEnd(spec, p, q, F) {
  const a = hookLocal(spec, 'front'), b = hookLocal(spec, 'rear');
  const A = qrot(q, a), B = qrot(q, b);
  const da = Math.hypot(p.x + A.x - F.x, p.y + A.y - F.y, p.z + A.z - F.z), db = Math.hypot(p.x + B.x - F.x, p.y + B.y - F.y, p.z + B.z - F.z);
  return da <= db ? 'front' : 'rear';
}

// The pulled end (B): a row on the local truck towards the other truck's fairlead.
export class TowLink {
  // car: the local Vehicle; end: 'front' | 'rear' (where the line is tied on this truck);
  // capMax: the other rig's rated pull (N)
  constructor(car, end, capMax) {
    this.car = car; this.end = end; this.body = car.chassis;
    this.local = hookLocal(car.spec, end);
    this.capMax = capMax;
    this.cap = capMax;
    this.target = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, L: 0, Ldot: 0, live: false };
    this.row = null; this.T = 0; this.load = 0; this.peakT = 0; this.taut = false;
    this.freq = TOW.FREQ;
  }
  // world point of this truck's end of the line
  point() { const c = this.car.chassis, q = c.rotation(), p = c.translation(), r = qrot(q, this.local); return v3(p.x + r.x, p.y + r.y, p.z + r.z); }
  // per frame: the other end, as this machine sees it (interpolated), and the line out it reports
  // dt: the frame time; the reported point and line length are eased in over TOW.EASE s, so a
  // corrected prediction (a new packet) moves the line's end smoothly instead of in a step
  setTarget(P, V, L, Ldot, cap, live = true, dt = 0) {
    const t = this.target;
    const k = !t.live || !live || !(dt > 0) ? 1 : 1 - Math.exp(-dt / TOW.EASE);
    // between frames the end moved on at its speed (addRow); ease what is left towards the new report
    t.x += (P.x - t.x) * k; t.y += (P.y - t.y) * k; t.z += (P.z - t.z) * k;
    t.vx = V.x; t.vy = V.y; t.vz = V.z;
    t.L += (Math.max(0, L) - t.L) * k; t.Ldot = Number.isFinite(Ldot) ? Math.max(-2, Math.min(2, Ldot)) : 0;
    t.live = !!live;
    this.cap = Math.max(0, Math.min(this.capMax, Number.isFinite(cap) && cap > 0 ? cap : this.capMax));
  }
  // too far apart for the line to be real any more
  broken() { const P = this.point(), t = this.target; return t.live && Math.hypot(t.x - P.x, t.y - P.y, t.z - P.z) > t.L + TOW.BREAK; }

  addRow(extra, com, inv, h) {
    this.row = null;
    const t = this.target;
    if (!t.live || this.car.chassis !== this.body) { this.T = 0; this.load = 0; this.taut = false; return; }
    // the other end moves on within the frame at the speed it was seen moving
    t.x += t.vx * h; t.y += t.vy * h; t.z += t.vz * h; t.L = Math.max(0, t.L + t.Ldot * h);
    const car = this.car, P = this.point();
    const Dx = t.x - P.x, Dy = t.y - P.y, Dz = t.z - P.z, d = Math.hypot(Dx, Dy, Dz);
    if (d < 1e-3) { this.T = 0; this.load = 0; return; }
    const n = v3(Dx / d, Dy / d, Dz / d);
    const C = d - t.L;
    this.taut = C > -0.01;
    if (C < -TOW.SLACK_SKIP) { this.T = 0; this.load = 0; return; }
    const M = car.mass, w = 2 * Math.PI * this.freq, k = M * w * w, c = 2 * TOW.ZETA * M * w;
    const gamma = 1 / (h * (c + h * k)), beta = (h * k) / (c + h * k);
    const bias = C > 0 ? (beta * C) / h : C / h;
    const r = v3(P.x - com.x, P.y - com.y, P.z - com.z);
    const tq = qrot(inv, v3(r.y * n.z - r.z * n.y, r.z * n.x - r.x * n.z, r.x * n.y - r.y * n.x));
    const vP = car.chassis.velocityAtPoint(P);
    const vt = -t.Ldot; // the line winding in shortens it: that closing speed is the line's own
    const v0 = dot(vP, n) - (t.vx * n.x + t.vy * n.y + t.vz * n.z) - vt - bias;
    if (v0 >= 0) { this.T = 0; this.load = 0; return; }
    const cap = this.cap;
    this.row = { pairs: [7, n.x, 8, n.y, 9, n.z, 10, tq.x, 11, tq.y, 12, tq.z], v0, lo: 0, hi: cap * h, cfm: gamma, n, F: P, cap };
    extra.rows.push(this.row);
  }
  applyRow(h) {
    const r = this.row;
    if (!r) return;
    const imp = Math.max(0, Math.min(r.hi, r.imp ?? 0));
    if (imp > 0) this.car.chassis.applyImpulseAtPoint(v3(r.n.x * imp, r.n.y * imp, r.n.z * imp), r.F, true);
    this.T = imp / h; this.load = r.cap > 0 ? this.T / r.cap : 0; this.peakT = Math.max(this.peakT, this.T);
    this.row = null;
  }
}

// Consent to be winched: another player's 'ask' shows a prompt, Enter accepts. Enter is also the spawn list's key
// (and a peer can send an ask at any moment), so an Enter only accepts a request that has been on screen for
// ASK.ARM ms, was not a key another handler already used (the spawn list prevents its default), and was not a
// held key's repeat. A peer whose ask was turned down (L, or no answer in time) is answered no for ASK.COOL ms,
// and a repeat of the request already on screen changes nothing, so asks can't be used to flood the prompt.
export const ASK = { ARM: 600, COOL: 5000, KEEP: 64 };
export class AskGate {
  constructor() { this.cool = new Map(); }
  // an 'ask' from peer id at now; pending: the request on screen ({ id, at } or null); busy: we can't take a line
  // now (already on one, not driving). 'show': a new prompt; 'same': theirs is already up; 'no': answer no
  offer(id, now, pending, busy) {
    if (pending && pending.id === id) return 'same';
    if (busy || pending || now < (this.cool.get(id) ?? -Infinity)) return 'no';
    return 'show';
  }
  // the request from id was turned down or timed out
  refused(id, now) {
    this.cool.delete(id); this.cool.set(id, now + ASK.COOL);
    if (this.cool.size > ASK.KEEP) this.cool.delete(this.cool.keys().next().value); // oldest first: bounded
  }
  // may this key event accept the request on screen?
  canAccept(pending, now, e) { return !!pending && now - pending.at >= ASK.ARM && !e?.defaultPrevented && !e?.repeat; }
}

// The winching end (A): a moving anchor for the local Winch, kept on the other truck's hook point.
// The Winch reads x, y, z, v (velocity), freq, r; `anchor` is left unset so no strap is drawn and the
// line's ground test ignores the last r + 0.35 m around the hook.
export function movingAnchor() {
  return { kind: 'truck', x: 0, y: 0, z: 0, r: 0.9, v: v3(0, 0, 0), freq: TOW.FREQ, moving: true, live: false };
}
// dt > 0: ease towards the new report as TowLink.setTarget does (0: jump there, as when hooking up)
export function setAnchor(A, P, V, live = true, dt = 0) {
  const k = !A.live || !live || !(dt > 0) ? 1 : 1 - Math.exp(-dt / TOW.EASE);
  A.x += (P.x - A.x) * k; A.y += (P.y - A.y) * k; A.z += (P.z - A.z) * k;
  A.v.x = V.x; A.v.y = V.y; A.v.z = V.z; A.live = !!live;
  if (!live) { A.v.x = A.v.y = A.v.z = 0; }
}
