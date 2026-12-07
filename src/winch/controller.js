// The winch in the game: keys and HUD buttons, picking an anchor, the line's commands, the rules.
//
// Keys (edge-detected from main.js's held-key set each frame):
//   K       tap: show the best anchor ahead (marker + line preview); tap again: the next one;
//           hold (HOLD_K s): hook up to the one shown
//   U       hold: winch in        O  hold: pay out        L  unhook and stow the line
//   ;       front / rear winch (only while the line in use is stowed: one line out at a time); read on
//           its keydown in src/winch/index.js, which calls swap()
// HUD buttons on the winch board do the same (NEXT, HOOK, the other end's name, IN and OUT latch
// on / off, OFF). A rig with a rear winch (spec winch.rear) has two Winch objects; only the one in
// use is car.winch, so only it can add a row to the physics, play the motor or carry a line.
// The motor runs only with the engine running. The truck may be in neutral or in gear with the
// driver helping with the wheels: the line and the tyres are solved together (src/winch/winch.js).
//
// Rules: a new truck (teleport, restart, repair, rig change) has its line stowed; a run (trail,
// Gauntlet, side course, race lap) during which the line pulled is marked assisted (assist()).
// No three.js and no DOM.
import { Winch, winchSpec, surfaceProbe, quietAudio, WINCH_AUDIO } from './winch.js';
import { AnchorFinder } from './anchors.js';

export const CTRL = { HOLD_K: 0.45, REFRESH: 0.25 };

export class WinchController {
  // anchors: buildAnchors(...); toast(msg, secs)
  constructor({ R, world, terrain, anchors, toast = () => {} }) {
    this.R = R; this.world = world; this.toast = toast;
    this.probe = surfaceProbe(R, world);
    this.finder = new AnchorFinder(anchors, { R, world, probe: this.probe, terrain });
    this.anchors = anchors;
    this.car = null; this.w = null;
    this.pair = { front: null, rear: null }; this.end = 'front'; // the winch in use: kept across respawns and rig changes
    this.aiming = false; this.cands = []; this.sel = 0; this.refreshT = 0;
    this.kDown = -1; this.kStart = false; this.latch = 0;
    this.prev = new Set();
    this.audio = WINCH_AUDIO;
    this.hint = null; this.hintT = 0;
  }

  get winch() { return this.w; }
  get has() { return !!this.w; }

  // a new truck: its line is stowed (teleport, restart, repair, rig change, map start), quietly: the
  // respawn's own toast says what happened and a winch toast the next frame would cover it
  attach(car) {
    if (car === this.car && (!car || car.chassis === this.chassis)) return;
    if (car === this.car) { this.chassis = car.chassis; if (this.w?.hooked) { this.w.unhook(); this.latch = 0; quietAudio(); } return; } // rebuilt in place (Vehicle.reset / repair)
    if (this.car && this.car.winch) this.car.winch = null;
    this.car = car; this.chassis = car?.chassis ?? null; this.w = null; this.aiming = false; this.cands = []; this.latch = 0; this.kDown = -1;
    this.pair = { front: null, rear: null };
    quietAudio();
    if (car && winchSpec(car.spec, car.mass)) {
      this.pair.front = new Winch(car, this.probe);
      if (winchSpec(car.spec, car.mass, 'rear')) this.pair.rear = new Winch(car, this.probe, 'rear');
      this.w = (this.end === 'rear' && this.pair.rear) || this.pair.front;
      car.winch = this.w;
    }
  }

  // change to the other winch (front <-> rear); only while the one in use is stowed
  swap() {
    const w = this.w, other = w && this.pair[w.ws.end === 'rear' ? 'front' : 'rear'];
    if (!w) { this.toast(`No winch on the ${this.car?.spec.name ?? 'truck'}`, 2); return; }
    if (!other) { this.toast(`No rear winch on the ${this.car.spec.name}`, 2); return; }
    if (w.hooked) { this.toast(`The ${w.ws.end} line is hooked: L unhooks it before you change winch`, 2.4); return; }
    w.cmd = 0;
    this.aiming = false; this.cands = []; this.latch = 0; this.kDown = -1;
    this.w = other; this.end = other.ws.end; this.car.winch = other;
    quietAudio();
    this.toast(`${this.end === 'rear' ? 'Rear' : 'Front'} winch: K picks an anchor ${this.end === 'rear' ? 'behind' : 'ahead'}`, 2);
  }

  candidate() { return this.aiming ? this.cands[this.sel] ?? null : null; }

  refresh(keep = true) {
    const w = this.w; if (!w) return;
    const prev = keep ? this.candidate()?.a : null;
    this.cands = this.finder.candidates(this.car, w.ws, w.fairlead());
    const k = prev ? this.cands.findIndex((c) => c.a === prev) : -1;
    this.sel = k >= 0 ? k : 0;
  }

  aim() {
    if (!this.w) { this.toast(`No winch on the ${this.car?.spec.name ?? 'truck'}`); return; }
    if (this.w.hooked) { this.toast('Already hooked up: L unhooks the line', 2); return; }
    if (!this.aiming) {
      this.aiming = true; this.refresh(false);
      if (!this.cands.length) { this.aiming = false; this.toast(this.w.ws.end === 'rear' ? `No anchor behind within ${Math.round(this.w.ws.line)} m: back towards a tree, a big rock or a recovery post` : `No anchor ahead within ${Math.round(this.w.ws.line)} m: face a tree, a big rock or a recovery post`, 3); return; }
      this.say();
    } else this.next();
  }
  next() {
    if (!this.aiming) { this.aim(); return; }
    this.refresh(true);
    if (!this.cands.length) { this.aiming = false; this.toast('No anchor in reach any more', 2); return; }
    this.sel = (this.sel + 1) % this.cands.length;
    this.say();
  }
  say() {
    const c = this.candidate(); if (!c) return;
    const name = c.a.label ?? (c.a.kind === 'post' ? 'Recovery post' : c.a.kind === 'tree' ? 'Tree' : 'Rock'); // [net] label: another player's truck
    this.toast(`${name}, ${c.d.toFixed(0)} m${this.cands.length > 1 ? ` (${this.sel + 1} of ${this.cands.length})` : ''}. Hold K to ${c.a.request ? 'ask to hook up' : 'hook up'}, tap K for the next`, 2.4);
  }
  hook() {
    if (!this.w || this.w.hooked) return;
    if (!this.aiming) { this.aim(); if (!this.aiming) return; }
    this.refresh(true);
    const c = this.candidate();
    if (!c) { this.aiming = false; this.toast('That anchor is out of reach now', 2); return; }
    if (c.a.request) { this.aiming = false; this.cands = []; c.a.request(c); return; } // [net] another player's truck: they accept first (src/net/session.js)
    this.w.hook(c.A);
    this.aiming = false; this.cands = []; this.latch = 0;
    this.toast(`Hooked to the ${c.a.kind === 'post' ? 'recovery post' : c.a.kind}. Hold U to winch in, O to pay out, L to unhook`, 3);
  }
  unhook() {
    if (this.aiming && (!this.w || !this.w.hooked)) { this.aiming = false; this.cands = []; return; }
    if (!this.w || !this.w.hooked) return;
    this.w.unhook(); this.latch = 0; quietAudio();
    this.toast('Line unhooked and stowed', 1.6);
  }

  // HUD / gamepad actions; returns true when the name was a winch action
  action(name) {
    switch (name) {
      case 'winchNext': this.next(); return true;
      case 'winchHook': this.hook(); return true;
      case 'winchIn': this.latch = this.latch === 1 ? 0 : 1; if (!this.w?.hooked) { this.latch = 0; this.toast('Hook up first (K)', 1.6); } return true;
      case 'winchOut': this.latch = this.latch === -1 ? 0 : -1; if (!this.w?.hooked) { this.latch = 0; this.toast('Hook up first (K)', 1.6); } return true;
      case 'winchOff': this.unhook(); return true;
      case 'winchSwap': this.swap(); return true;
      default: return false;
    }
  }

  // per frame while driving: keys = main.js's held-key set
  update(car, dt, keys) {
    this.attach(car);
    const w = this.w;
    const down = (c) => keys.has(c) && !this.prev.has(c), up = (c) => !keys.has(c) && this.prev.has(c);
    if (down('KeyK')) { if (!this.aiming) { this.aim(); this.kStart = true; } else this.kStart = false; this.kDown = 0; }
    if (this.kDown >= 0) {
      this.kDown += dt;
      if (this.kDown >= CTRL.HOLD_K && this.aiming) { this.hook(); this.kDown = -1; }
      else if (up('KeyK')) { if (!this.kStart && this.aiming) this.next(); this.kDown = -1; }
      else if (!keys.has('KeyK')) this.kDown = -1;
    }
    if (down('KeyL')) this.unhook();
    if (down('KeyU') || down('KeyO')) { this.latch = 0; if (!w?.hooked) this.toast(w ? 'Hook up first: K picks an anchor' : `No winch on the ${car.spec.name}`, 2); }
    this.prev = new Set(keys);
    if (!w) return;
    // the anchor list follows the truck while aiming
    if (this.aiming && (this.refreshT -= dt) <= 0) { this.refreshT = CTRL.REFRESH; this.refresh(true); if (!this.cands.length) this.aiming = false; }
    if (!w.hooked) { w.cmd = 0; return; }
    const held = keys.has('KeyU') ? 1 : keys.has('KeyO') ? -1 : 0;
    const cmd = held || this.latch;
    const powered = car.dt.running;
    if (cmd && !powered && w.cmd !== cmd) this.toast('Start the engine (I) to run the winch', 2);
    if (cmd > 0 && w.L <= 1.21 && w.cmd > 0) { this.latch = 0; this.toast('Line is all the way in', 1.6); }
    if (cmd < 0 && w.L >= w.ws.line - 1e-3 && w.cmd < 0) { this.latch = 0; this.toast('All the line is out', 1.6); }
    w.cmd = cmd; w.powered = powered;
  }

  // the rules: a run during which the line pulled is assisted (it still counts, but as its own record)
  assist(game, courses, race) {
    const f = this.pair.front, r = this.pair.rear;
    if (!(f?.used || r?.used)) return false;
    if (f) f.used = false;
    if (r) r.used = false;
    if (game?.active) game.active.assisted = true;
    if (courses) for (const c of courses.all) if (c.running) c.assisted = true;
    if (race && race.racing && race.started) race.assisted = true;
    return true;
  }

  // snapshot for the HUD board
  info(runAssisted = false) {
    const w = this.w;
    if (!w) return { has: false };
    const c = this.candidate();
    return {
      has: true, kind: w.ws.kind, end: w.ws.end, rear: !!this.pair.rear, state: this.aiming && !w.hooked ? 'AIMING' : w.state, out: w.hooked ? w.L : 0, line: w.ws.line,
      load: w.hooked ? Math.min(1, w.load) : 0, tension: w.T, pull: w.ws.pull, latch: this.latch, powered: w.powered,
      cand: c ? { kind: c.a.kind, d: c.d, n: this.cands.length, i: this.sel } : null, assisted: runAssisted,
    };
  }
}
