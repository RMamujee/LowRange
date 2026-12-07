// Multiplayer hardening from the 2026-12-06 security review (docs/reviews/SECURITY.md), headless:
//  1. a snapshot's velocities are held to the limits an honest sender encodes (the i16 wire range is wider)
//  2. names: invisible fillers and the Arabic letter mark are stripped (blank or look-alike names)
//  3. room: a peer sending a new look / name in every message is applied at most INFO_RATE a second (each
//     one rebuilds its whole truck on our screen); the newest waits and is applied later, never lost
//  4. winch requests: Enter accepts only a prompt that has been up ASK.ARM ms and not an Enter another
//     handler used (the spawn list); repeats change nothing; a player turned down hears no for a while
//   node test/net_hostile.mjs
import { newSnap, encodeState, decodeState, STATE_BYTES_HOOKED, cleanName, cleanText, PROTO } from '../src/net/protocol.js';
import { Room, ROOM } from '../src/net/room.js';
import { AskGate, ASK } from '../src/net/tow.js';
import { VEHICLES } from '../src/specs.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const IDS = new Set(VEHICLES.map((v) => v.id));

// ---- 1. velocities
{
  const buf = new Uint8Array(STATE_BYTES_HOOKED), s = newSnap(), out = newSnap();
  s.v.x = 12.34; s.v.y = -3; s.v.z = 0.5; s.w.x = 1.5; s.w.y = -2; s.w.z = 0.25;
  const n = encodeState(s, buf);
  check(decodeState(buf.slice(0, n), out) && Math.abs(out.v.x - 12.34) < 0.006 && Math.abs(out.w.y + 2) < 0.002, 'an honest snapshot decodes as before');
  // the velocity fields start after type, cfg, seq, time, position and rotation: 1 + 1 + 2 + 4 + 12 + 7
  const dv = new DataView(buf.buffer, 0, n), V0 = 27, W0 = V0 + 6;
  for (let i = 0; i < 3; i++) { dv.setInt16(V0 + i * 2, i === 1 ? -32767 : 32767, true); dv.setInt16(W0 + i * 2, i === 2 ? -32767 : 32767, true); }
  check(decodeState(buf.slice(0, n), out), 'a snapshot at the edge of the wire range still decodes');
  check(Math.max(...['x', 'y', 'z'].map((k) => Math.abs(out.v[k]))) === 100, `linear velocity held to 100 m/s (got ${out.v.x}, ${out.v.y}, ${out.v.z})`);
  check(Math.max(...['x', 'y', 'z'].map((k) => Math.abs(out.w[k]))) === 60, `angular velocity held to 60 rad/s (got ${out.w.x}, ${out.w.y}, ${out.w.z})`);
}

// ---- 2. names
{
  const U = (c) => String.fromCharCode(c);
  check(cleanName(U(0x3164).repeat(5)) === 'Driver' && cleanName(U(0x115f) + U(0xffa0) + ' ' + U(0x2060)) === 'Driver', 'a name of invisible fillers only becomes Driver');
  check(cleanName('Bo' + U(0x00ad) + 'b' + U(0xfeff) + U(0x200d)) === 'Bob', 'soft hyphen, BOM and joiners are dropped (Bob, not a look-alike)');
  check(cleanText('abc' + U(0x061c) + 'def', 16) === 'abcdef', 'the Arabic letter mark (a bidi control) is dropped');
  check(cleanName('Ann ' + U(0x1f697)) === 'Ann ' + U(0x1f697) && cleanName('Zoë') === 'Zoë' && cleanName('Łukasz') === 'Łukasz', 'ordinary letters and emoji are kept');
}

// ---- 3. info rate
function fakeTransport() {
  const h = { join: [], leave: [], msg: [], state: [] }, sent = [];
  return {
    selfId: 'me', sent,
    onPeerJoin: (f) => h.join.push(f), onPeerLeave: (f) => h.leave.push(f), onMsg: (f) => h.msg.push(f), onState: (f) => h.state.push(f),
    sendMsg: (m, to) => sent.push({ m, to }), sendState: () => {}, ping: async () => 42, leave: async () => {}, health: () => ({ relays: -1 }),
    join: (id) => h.join.forEach((f) => f(id)), msg: (m, id) => h.msg.forEach((f) => f(m, id)),
  };
}
{
  let t = 1000; const T = fakeTransport(); let infos = 0, rebuilds = 0;
  const room = new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 } }), ids: IDS, now: () => t, on: { info: (p, ch) => { infos++; if (ch?.carChanged) rebuilds++; }, leave: () => {} } });
  room.start();
  T.join('x');
  const car = (cfg) => ({ id: cfg % 2 ? 'taco' : 'lc70', cfg: cfg & 255, paint: null });
  T.msg({ t: 'hello', v: PROTO, name: 'X0', map: 'park', car: car(0) }, 'x');
  const p = room.peers.get('x');
  check(p.state === 'ok' && infos === 1, 'the first hello is applied at once');
  rebuilds = 0; // (the first hello builds the truck)
  // a hostile peer: a new rig and name in each of 20 messages at one instant (inside the message bucket)
  for (let i = 1; i <= 20; i++) T.msg({ t: 'info', v: PROTO, name: 'X' + i, map: 'park', car: car(i) }, 'x');
  check(rebuilds <= ROOM.INFO_BURST, `20 look changes at once rebuild the truck at most ${ROOM.INFO_BURST} times (${rebuilds})`);
  check(p.name !== 'X20' && p.infoNext?.name === 'X20', 'the newest waits');
  room.tick(); check(p.name !== 'X20', '... not applied in the same instant');
  t += 1000 / ROOM.INFO_RATE + 1; room.tick();
  check(p.name === 'X20' && p.car.cfg === 20 && p.infoNext === null, 'the newest is applied at the next free slot (never lost)');
  // sustained: 8 a second for 10 s (the message rate) gives at most about INFO_RATE a second
  const r0 = rebuilds;
  for (let i = 0; i < 80; i++) { t += 125; T.msg({ t: 'info', v: PROTO, name: 'Y' + i, map: 'park', car: car(100 + i) }, 'x'); room.tick(); }
  const per = (rebuilds - r0) / 10;
  check(room.peers.has('x') && per <= ROOM.INFO_RATE + ROOM.INFO_BURST / 10, `sustained look changes: ${per.toFixed(1)} rebuilds a second (limit ${ROOM.INFO_RATE})`);
  t += 2000; room.tick();
  check(p.name === 'Y79', 'and the last one still lands');
  // an honest client: one garage change is applied at once
  t += 5000; const before = rebuilds;
  T.msg({ t: 'info', v: PROTO, name: 'Y79', map: 'park', car: car(7) }, 'x');
  check(rebuilds === before + 1 && p.car.cfg === 7, 'one honest look change is applied at once');
  // another version's hello is unaffected
  T.join('old'); T.msg({ t: 'hello', v: PROTO + 1, name: 'O' }, 'old');
  check(room.peers.get('old').state === 'version', 'another protocol version is still listed as such');
}

// ---- 4. winch requests
{
  const g = new AskGate();
  let now = 50000;
  check(g.offer('a', now, null, false) === 'show', 'an ask from a player shows the prompt');
  const req = { id: 'a', at: now };
  check(g.offer('a', now + 10, req, false) === 'same', 'a repeat of the request on screen changes nothing (no new prompt or note)');
  check(g.offer('b', now + 10, req, false) === 'no', 'another player is answered no while one request is up');
  check(g.offer('c', now, null, true) === 'no', 'no prompt while already on a line or not driving');
  const key = (o = {}) => ({ code: 'Enter', defaultPrevented: false, repeat: false, ...o });
  check(!g.canAccept(req, now + 100, key()), 'an Enter 0.1 s after the prompt appeared does not accept (a key meant for something else)');
  check(!g.canAccept(req, now + ASK.ARM + 100, key({ defaultPrevented: true })), 'an Enter the spawn list used does not accept');
  check(!g.canAccept(req, now + ASK.ARM + 100, key({ repeat: true })), 'a held Enter repeating does not accept');
  check(g.canAccept(req, now + ASK.ARM, key()), `an Enter once the prompt has been up ${ASK.ARM} ms accepts`);
  check(!g.canAccept(null, now + 5000, key()), 'no request: nothing to accept');
  g.refused('a', now += 1000);
  check(g.offer('a', now + 100, null, false) === 'no' && g.offer('a', now + ASK.COOL - 1, null, false) === 'no', `turned down: answered no for ${ASK.COOL / 1000} s`);
  check(g.offer('a', now + ASK.COOL, null, false) === 'show', '... then it may ask again');
  for (let i = 0; i < 1000; i++) g.refused('id' + i, now);
  check(g.cool.size <= ASK.KEEP, `the turned-down list stays bounded (${g.cool.size})`);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
