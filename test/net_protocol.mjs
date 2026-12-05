// Multiplayer protocol (src/net/protocol.js) and room rules (src/net/room.js), headless:
//  1. snapshot encode / decode round trip within the quantisation error, plain and hooked
//  2. fuzz: random bytes, truncated / padded / bit-flipped snapshots, hostile JSON: nothing throws,
//     everything that decodes is finite and inside its limits, every room message that passes is clean
//  3. room: rate limits, a flooding peer is ignored, the 8-player cap, another protocol version,
//     line targets that name nobody, names and trails capped and stripped
//  4. one peer can speak only for itself
//  5. mud levels: round trip within half a percent, hostile values, late join (hello), rate limit,
//     only the sender's own truck, an older client's hello without mud
//  6. rear winch: the REAR snapshot flag round trips, an older decoder (flags & 63) reads the same
//     packet as a front line, hello / info carry rear: true, an older client's hello reads rear false
//  7. headlight beam (low / high): hello / info carry hi, a 'beam' message changes only its sender, hostile
//     values dropped, counted against the message rate limit, an older client's hello reads low beam
//   node test/net_protocol.mjs
import { newSnap, encodeState, decodeState, STATE_BYTES, STATE_BYTES_HOOKED, F, checkMsg, cleanText, cleanName, PROTO, MAX_PEERS, Bucket, newRoomCode, parseRoomCode, ROOM_LEN, MSG_MAX_BYTES, mudWire, checkMud } from '../src/net/protocol.js';
import { Room, ROOM } from '../src/net/room.js';
import { VEHICLES } from '../src/specs.js';
import { applyBuild, sanitizeBuild } from '../src/garage.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const R = (a, b) => a + (b - a) * rnd();

// ---------------- 1. round trip
function randomSnap(hooked) {
  const s = newSnap();
  s.cfg = Math.floor(R(0, 255)); s.seq = Math.floor(R(0, 65535)); s.time = Math.floor(R(0, 2 ** 32 - 1));
  s.p = { x: R(-400, 400), y: R(-50, 150), z: R(-400, 400) };
  let q = { x: R(-1, 1), y: R(-1, 1), z: R(-1, 1), w: R(-1, 1) }; const n = Math.hypot(q.x, q.y, q.z, q.w); q = { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n }; s.q = q;
  s.v = { x: R(-30, 30), y: R(-10, 10), z: R(-30, 30) }; s.w = { x: R(-6, 6), y: R(-6, 6), z: R(-6, 6) };
  for (let i = 0; i < 12; i++) s.wl[i] = R(-2.5, 2.5);
  for (let i = 0; i < 4; i++) { s.steer[i] = R(-0.7, 0.7); s.spin[i] = R(0, Math.PI * 2); }
  for (let i = 0; i < 2; i++) s.roll[i] = R(-0.5, 0.5);
  s.flags = (rnd() < 0.5 ? F.BRAKE : 0) | (rnd() < 0.3 ? F.REVERSE : 0) | F.RUNNING | (hooked ? F.HOOKED | F.TAUT : 0) | (rnd() < 0.5 ? F.LIGHTS : 0);
  if (hooked) { s.anchor = { x: R(-400, 400), y: R(-50, 150), z: R(-400, 400) }; s.line = R(1.2, 28); }
  return s;
}
const buf = new Uint8Array(STATE_BYTES_HOOKED);
let worst = { p: 0, q: 0, v: 0, w: 0, wl: 0, st: 0, sp: 0, roll: 0, a: 0, L: 0 }, ok1 = true;
for (let k = 0; k < 2000; k++) {
  const hooked = k % 3 === 0, s = randomSnap(hooked), o = newSnap();
  const n = encodeState(s, buf);
  if (n !== (hooked ? STATE_BYTES_HOOKED : STATE_BYTES)) ok1 = false;
  if (!decodeState(buf.subarray(0, n), o)) { ok1 = false; continue; }
  const d3 = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z));
  const dot = Math.abs(s.q.x * o.q.x + s.q.y * o.q.y + s.q.z * o.q.z + s.q.w * o.q.w);
  const ang = 2 * Math.acos(Math.min(1, dot));
  worst.p = Math.max(worst.p, d3(s.p, o.p)); worst.q = Math.max(worst.q, ang); worst.v = Math.max(worst.v, d3(s.v, o.v)); worst.w = Math.max(worst.w, d3(s.w, o.w));
  for (let i = 0; i < 12; i++) worst.wl = Math.max(worst.wl, Math.abs(s.wl[i] - o.wl[i]));
  for (let i = 0; i < 4; i++) { worst.st = Math.max(worst.st, Math.abs(s.steer[i] - o.steer[i])); let d = Math.abs(s.spin[i] - o.spin[i]); d = Math.min(d, Math.PI * 2 - d); worst.sp = Math.max(worst.sp, d); }
  for (let i = 0; i < 2; i++) worst.roll = Math.max(worst.roll, Math.abs(s.roll[i] - o.roll[i]));
  if (hooked) { worst.a = Math.max(worst.a, d3(s.anchor, o.anchor)); worst.L = Math.max(worst.L, Math.abs(s.line - o.line)); }
  if (o.flags !== s.flags || o.cfg !== s.cfg || o.seq !== s.seq || o.time !== s.time) ok1 = false;
}
{ // [daynight] headlight bits: carried, same length, and a client from before them (flags & 63) still reads the rest
  const s = randomSnap(true); s.flags = F.BRAKE | F.RUNNING | F.HOOKED | F.LIGHTS;
  const o = newSnap(), n = encodeState(s, buf);
  check(n === STATE_BYTES_HOOKED && decodeState(buf.subarray(0, n), o) && o.flags === s.flags && (o.flags & 63) === (F.BRAKE | F.RUNNING | F.HOOKED) && F.LIGHTS === 64 && F.REAR === 128 && PROTO === 1,
    `the headlight flag (64) and the rear winch flag (128) ride in the old flags byte: same size, PROTO unchanged, the older six bits intact (${o.flags})`);
}
check(ok1, `2000 random snapshots encode to ${STATE_BYTES} / ${STATE_BYTES_HOOKED} bytes and decode with the same flags, config, sequence and time`);
check(worst.p <= 0.0005 && worst.a <= 0.0005, `position / anchor within 0.5 mm (worst ${(worst.p * 1000).toFixed(3)} / ${(worst.a * 1000).toFixed(3)} mm)`);
check(worst.q < 0.0003, `rotation within 0.3 mrad (worst ${(worst.q * 1000).toFixed(3)} mrad)`);
check(worst.v <= 0.005 && worst.w <= 0.001, `velocity within 5 mm/s, angular within 1 mrad/s (worst ${worst.v.toFixed(4)}, ${worst.w.toFixed(4)})`);
check(worst.wl <= 0.00025 + 1e-6 && worst.st <= 0.00005 + 1e-6 && worst.roll <= 0.00005 + 1e-6, `wheel centres within 0.25 mm, steer / roll within 0.05 mrad (worst ${(worst.wl * 1000).toFixed(3)} mm, ${(worst.st * 1000).toFixed(3)}, ${(worst.roll * 1000).toFixed(3)} mrad)`);
check(worst.sp <= Math.PI / 65536 + 1e-6 && worst.L <= 0.005 + 1e-6, `wheel spin within half a step of 1/65536 turn, line within 5 mm (worst ${worst.sp.toExponential(2)} rad, ${(worst.L * 1000).toFixed(2)} mm)`);
{
  const s = randomSnap(false); s.p.x = NaN; s.v.y = Infinity; s.q = { x: NaN, y: 0, z: 0, w: 0 }; s.wl[3] = -Infinity; s.spin[1] = NaN; s.line = NaN;
  const o = newSnap(), n = encodeState(s, buf);
  const okD = decodeState(buf.subarray(0, n), o);
  check(okD && Number.isFinite(o.p.x) && Number.isFinite(o.v.y) && Number.isFinite(o.q.w) && Math.abs(Math.hypot(o.q.x, o.q.y, o.q.z, o.q.w) - 1) < 1e-6, 'NaN / Infinity in: encodes as finite values (no NaN on the wire)');
}

// ---------------- 2. fuzz
const finiteSnap = (o) => [o.p.x, o.p.y, o.p.z, o.q.x, o.q.y, o.q.z, o.q.w, o.v.x, o.v.y, o.v.z, o.w.x, o.w.y, o.w.z, ...o.wl, ...o.steer, ...o.spin, ...o.roll, o.anchor.x, o.anchor.y, o.anchor.z, o.line].every(Number.isFinite)
  && Math.abs(Math.hypot(o.q.x, o.q.y, o.q.z, o.q.w) - 1) < 1e-6 && Math.abs(o.p.x) <= 1000 && Math.abs(o.p.y) <= 1000 && Math.abs(o.p.z) <= 1000
  && o.wl.every((v) => Math.abs(v) <= 6) && o.steer.every((v) => Math.abs(v) <= 3) && o.roll.every((v) => Math.abs(v) <= 3) && o.spin.every((v) => v >= 0 && v < 7) && o.line >= 0 && o.line <= 600 && (o.flags & ~255) === 0;
let threw = 0, accepted = 0, badAccepted = 0;
const inputs = [];
for (let k = 0; k < 20000; k++) {
  const kind = k % 5;
  let b;
  if (kind === 0) { b = new Uint8Array(Math.floor(R(0, 200))); for (let i = 0; i < b.length; i++) b[i] = Math.floor(R(0, 256)); }
  else if (kind === 1 || kind === 2) { // a valid snapshot with bytes flipped / random
    const n = encodeState(randomSnap(kind === 2), buf); b = buf.slice(0, n);
    for (let j = 0; j < 1 + Math.floor(R(0, 6)); j++) b[Math.floor(R(0, n))] = Math.floor(R(0, 256));
  } else if (kind === 3) { const n = encodeState(randomSnap(rnd() < 0.5), buf); b = buf.slice(0, Math.max(0, n + Math.floor(R(-6, 6)))); }
  else { b = new Uint8Array(rnd() < 0.5 ? STATE_BYTES : STATE_BYTES_HOOKED); for (let i = 0; i < b.length; i++) b[i] = Math.floor(R(0, 256)); b[0] = 1; }
  inputs.push(b);
}
for (const junk of [null, undefined, 0, 'string', {}, [], { byteLength: 85 }, new ArrayBuffer(85), new DataView(new ArrayBuffer(99)), new Float64Array(11), new Uint16Array(50)]) inputs.push(junk);
const o = newSnap();
for (const b of inputs) {
  try { if (decodeState(b, o)) { accepted++; if (!finiteSnap(o)) badAccepted++; } } catch { threw++; }
}
check(threw === 0, `fuzz: ${inputs.length} hostile / random / damaged snapshots: nothing throws (${threw})`);
check(badAccepted === 0, `fuzz: all ${accepted} that decode are finite, unit-rotation and inside their limits (${badAccepted} bad)`);

const IDS = new Set(['taco', 'lc70', 'wrx']);
const U = (...c) => String.fromCharCode(...c);
const hostile = [
  null, 1, 'x', '{', '[]', '{"t":"hello"}', { t: 'hello', v: PROTO, name: '<img src=x onerror=alert(1)>', map: 'park', car: { id: 'lc70', cfg: 1 } },
  { t: 'hello', v: PROTO, name: 'a'.repeat(5000) }, { t: 'hello', v: PROTO, name: U(0x202e) + 'evil' + U(0) + U(0x200b), map: '__proto__', car: { id: '__proto__' } },
  { t: 'info', v: PROTO, name: 'ok', map: 'park', car: { id: 'taco', cfg: 1e9, paint: -5, rim: 'red', lift: 7, tyreSize: NaN } },
  { t: 'run', trail: 'Widowmaker Falls', time: Infinity }, { t: 'run', trail: 'X', time: -3 }, { t: 'run', trail: '', time: 5 }, { t: 'run', trail: 'Bog Run', time: 1e12, assisted: 'yes' },
  { t: 'tow', op: 'explode' }, { t: 'tow', op: 'hooked', cap: 1e12, end: 'middle' }, { t: 'line', target: '../../etc' }, { t: 'line', target: { a: 1 } },
  { t: 'constructor' }, { t: '__proto__' }, JSON.parse('{"__proto__": {"polluted": 1}, "t": "bye"}'), { t: 'hello', v: 999 }, { t: 'hello', v: -1 }, { t: 'bad', v: 'x' },
  '{"t":"run","trail":"' + 'z'.repeat(MSG_MAX_BYTES) + '","time":1}', Object.create({ t: 'bye' }), new Date(), { t: 'run', trail: ['a'], time: 3 },
];
let mThrew = 0, mBad = 0;
const BADC = new RegExp('[<>' + U(0) + '-' + U(0x1f) + U(0x200b) + '-' + U(0x200f) + U(0x202a) + '-' + U(0x202e) + ']');
const cleanStr = (s, max) => typeof s === 'string' && [...s].length <= max && !BADC.test(s);
for (const m of hostile) {
  let r;
  try { r = checkMsg(m, IDS); } catch { mThrew++; continue; }
  if (!r) continue;
  if (Object.getPrototypeOf(r) !== Object.prototype) mBad++;
  if ('name' in r && !cleanStr(r.name, 16)) mBad++;
  if ('trail' in r && !cleanStr(r.trail, 48)) mBad++;
  if ('time' in r && !(Number.isFinite(r.time) && r.time > 0 && r.time <= 86400)) mBad++;
  if ('cap' in r && !(Number.isFinite(r.cap) && r.cap <= 2e5)) mBad++;
  if (r.car && (!IDS.has(r.car.id) || !(r.car.cfg >= 0 && r.car.cfg <= 255) || (r.car.paint !== null && !Number.isInteger(r.car.paint)) || (r.car.rim !== null && !Number.isInteger(r.car.rim)))) mBad++;
  if (r.map != null && !['park', 'race', 'crawl', 'jungle', 'desert', 'snow'].includes(r.map)) mBad++;
  if ('target' in r && r.target !== null && !/^[A-Za-z0-9_-]{1,64}$/.test(r.target)) mBad++;
}
// a finished run on one of the triple blacks (2026-12-04) is announced with its name as is
for (const name of ['Caldera Wall', 'Riptide Ravine']) { const r = checkMsg({ t: 'run', trail: name, time: 734.5 }, IDS); if (!r || r.trail !== name || r.time !== 734.5) { mBad++; console.log(`FAIL run on ${name} rejected or changed`); } }
check(mThrew === 0 && mBad === 0, `hostile room messages: none throws, every one let through is clean (${mThrew} threw, ${mBad} unclean)`);
{
  const ZW = String.fromCharCode(0x200b);
  const r = checkMsg({ t: 'hello', v: PROTO, name: '<b>Bob</b>\n\t  the' + ZW + ' man', map: 'park', car: { id: 'lc70', cfg: 3 } }, IDS);
  check(r && r.name === 'bBob/b the man' && r.car.id === 'lc70', `a name is stripped of markup characters and controls (${JSON.stringify(r?.name)})`);
  check(checkMsg({ t: 'hello', v: PROTO, name: 'x', car: { id: 'tank' } }, IDS)?.car === null, 'an unknown rig id gives no car (nothing is drawn)');
  check(checkMsg({ t: 'hello', v: PROTO + 1, name: 'x' }, IDS)?.name === undefined, 'another version: only the version number is read');
  // [snow] studded tyres and the snow map in a look; anything but a literal true is no studs
  const st = checkMsg({ t: 'hello', v: PROTO, name: 'x', map: 'snow', car: { id: 'lc70', cfg: 1, studs: true } }, IDS);
  check(st?.car?.studs === true && st.map === 'snow', `studs: true and map 'snow' are kept (${JSON.stringify(st?.car)}, ${st?.map})`);
  check(['yes', 1, {}, null].every((v) => checkMsg({ t: 'hello', v: PROTO, name: 'x', car: { id: 'lc70', studs: v } }, IDS)?.car?.studs === undefined), 'studs that are not literally true are dropped');
  {
    const base = VEHICLES.find((v) => v.id === 'lc70');
    const on = applyBuild(base, sanitizeBuild(base, { studs: true })), off = applyBuild(base, sanitizeBuild(base, { studs: 'x' }));
    check(on.tire.studs === true && !off.tire.studs, 'sanitizeBuild keeps studs: true and drops a bad value (an older build without the key: plain tyres)');
  }
  check(({}).polluted === undefined, 'no prototype pollution');
  let fz = 0, fzBad = 0;
  for (let k = 0; k < 20000; k++) {
    const keys = ['t', 'v', 'name', 'map', 'car', 'trail', 'time', 'op', 'end', 'cap', 'target', 'run', 'assisted'];
    const vals = [() => ['hello', 'info', 'run', 'tow', 'line', 'bye', 'full', 'bad'][Math.floor(R(0, 8))], () => PROTO, () => R(-1e9, 1e9), () => NaN, () => null, () => 'x'.repeat(Math.floor(R(0, 80))), () => ({ id: 'lc70', cfg: R(-5, 300) }), () => [1, 2], () => true, () => ['ask', 'ok', 'hooked'][Math.floor(R(0, 3))]];
    const m = {};
    for (let j = 0; j < 6; j++) m[keys[Math.floor(R(0, keys.length))]] = vals[Math.floor(R(0, vals.length))]();
    try { const r = checkMsg(rnd() < 0.3 ? JSON.stringify(m) : m, IDS); if (r && ('name' in r && !cleanStr(r.name, 16))) fzBad++; } catch { fz++; }
  }
  check(fz === 0 && fzBad === 0, `20000 random room messages: none throws, none unclean (${fz}, ${fzBad})`);
}
check(cleanName('') === 'Driver' && cleanText('a'.repeat(100), 16).length === 16, 'empty names become Driver; text is capped');
{ const codes = new Set(); let okc = true; for (let i = 0; i < 500; i++) { const c = newRoomCode(); codes.add(c); if (c.length !== ROOM_LEN || parseRoomCode(c) !== c || parseRoomCode(c.toLowerCase().replace(/(..)/, '$1-')) !== c) okc = false; }
  check(okc && codes.size > 490 && parseRoomCode('ABC') === null && parseRoomCode('ABCDE0') === null && parseRoomCode(null) === null && parseRoomCode('x'.repeat(1e6)) === null, 'room codes: 6 characters, typed loosely (case, spaces, dashes), junk refused'); }
{ const b = new Bucket(10, 5); let n = 0; for (let i = 0; i < 100; i++) if (b.take(1000)) n++; let m = 0; for (let t = 1000; t < 2000; t += 10) if (b.take(t)) m++;
  check(n === 5 && m >= 9 && m <= 11, `rate limit: a burst of 5, then 10 per second (${n}, ${m})`); }

// ---------------- 3. room rules (fake transport)
function fakeTransport() {
  const h = { join: [], leave: [], msg: [], state: [] }, sent = [];
  return {
    selfId: 'me', sent, h,
    onPeerJoin: (f) => h.join.push(f), onPeerLeave: (f) => h.leave.push(f), onMsg: (f) => h.msg.push(f), onState: (f) => h.state.push(f),
    sendMsg: (m, to) => sent.push({ m, to }), sendState: () => {}, ping: async () => 42, leave: async () => {}, health: () => ({ relays: -1 }),
    join: (id) => h.join.forEach((f) => f(id)), msg: (m, id) => h.msg.forEach((f) => f(m, id)), state: (b, id) => h.state.forEach((f) => f(b, id)), left: (id) => h.leave.forEach((f) => f(id)),
  };
}
{
  let t = 0; const T = fakeTransport(), ev = [];
  const room = new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 } }), ids: IDS, now: () => t, on: { join: () => ev.push('join'), leave: (p, why) => ev.push('leave:' + why), info: () => ev.push('info'), run: () => ev.push('run'), tow: () => ev.push('tow'), line: () => ev.push('line'), full: () => ev.push('full') } });
  room.start();
  T.join('peerA');
  check(T.sent.some((s) => s.m.t === 'hello' && s.to === 'peerA' && s.m.v === PROTO), 'a new peer is sent our hello');
  T.msg({ t: 'run', trail: 'X', time: 5 }, 'peerA');
  check(!ev.includes('run'), 'nothing but a hello is heard from a peer before its hello');
  T.msg({ t: 'hello', v: PROTO, name: 'Ann', map: 'park', car: { id: 'taco', cfg: 2 } }, 'peerA');
  const pA = room.peers.get('peerA');
  check(pA.state === 'ok' && pA.name === 'Ann' && ev.includes('info'), 'hello: the peer is in');
  const n0 = encodeState(Object.assign(randomSnap(false), { cfg: 2 }), buf);
  T.state(buf.slice(0, n0), 'peerA');
  check(pA.buf.size === 1, 'a snapshot of the right config is kept');
  const n1 = encodeState(Object.assign(randomSnap(false), { cfg: 9 }), buf);
  T.state(buf.slice(0, n1), 'peerA');
  check(pA.buf.size === 1, 'a snapshot for a look we have not been told about is dropped');
  T.msg({ t: 'line', target: 'nobody' }, 'peerA');
  check(pA.line === null, 'a line to someone not in the room is ignored');
  T.msg({ t: 'line', target: 'me', end: 'rear' }, 'peerA');
  check(pA.line?.target === 'me' && pA.line.end === 'rear', 'a line to us is noted');
  // flood: messages far past the rate, at one instant
  for (let i = 0; i < ROOM.FLOOD + 50; i++) T.msg({ t: 'run', trail: 'X', time: 5 }, 'peerA');
  check(!room.peers.has('peerA') && ev.includes('leave:ignored'), 'a peer flooding room messages is ignored for the session');
  T.join('peerA'); check(!room.peers.has('peerA'), '... and stays ignored when it reconnects');
  // version
  T.join('old'); T.msg({ t: 'hello', v: PROTO + 7, name: 'Old' }, 'old');
  check(room.peers.get('old').state === 'version' && T.sent.some((s) => s.m.t === 'bad' && s.to === 'old'), 'another version: told once (bad), listed, not heard');
  T.msg({ t: 'run', trail: 'X', time: 5 }, 'old');
  // cap
  for (let i = 0; i < MAX_PEERS + 3; i++) T.join('p' + i);
  check(room.peers.size === MAX_PEERS && T.sent.some((s) => s.m.t === 'full'), `room cap: ${MAX_PEERS} others, newcomers past that are told the room is full`);
  // silent peer
  t += ROOM.SILENT + 10; room.tick();
  check(room.peers.size === 0, 'peers silent for 20 s are dropped (tab killed, network gone)');
  // garbage of every kind through the room: nothing throws
  let rThrew = 0;
  T.join('fz'); T.msg({ t: 'hello', v: PROTO, name: 'F', map: 'park', car: { id: 'lc70', cfg: 0 } }, 'fz');
  for (const b of inputs.slice(0, 3000)) { t += 40; try { T.state(b, 'fz'); T.msg(b, 'fz'); } catch { rThrew++; } }
  for (const m of hostile) { try { T.msg(m, 'fz'); } catch { rThrew++; } }
  try { T.msg({ t: 'hello' }, 'ghost'); T.state(new Uint8Array(85), 'ghost'); T.left('ghost'); } catch { rThrew++; }
  check(rThrew === 0, 'room: fuzzed snapshots and messages from a peer, and from an unknown id: nothing throws');
}
// ---------------- 4. one peer can speak only for itself
{
  let t = 0; const T = fakeTransport(), ev = [];
  const mk = () => new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 } }), ids: IDS, now: () => t, on: { leave: (p, why) => ev.push(`leave:${p.id}:${why}`), info: () => {}, full: () => ev.push('full'), line: () => {}, tow: (p, m) => ev.push(`tow:${p.id}:${m.op}`), run: () => {} } });
  const hello = (id, name) => T.msg({ t: 'hello', v: PROTO, name, map: 'park', car: { id: 'taco', cfg: 1 } }, id);
  const room = mk(); room.start();
  T.join('good'); hello('good', 'Good'); T.join('evil'); hello('evil', 'Evil'); T.join('late');
  t += 1000;
  T.msg({ t: 'full' }, 'evil');
  check(!ev.includes('full') && room.peers.has('good') && room.peers.has('evil'), "an established peer's 'full' is ignored: we stay, and so does everyone");
  T.msg({ t: 'bad', v: 99 }, 'evil');
  check(room.peers.get('evil').state === 'ok' && room.peers.get('good').state === 'ok', "an established peer's 'bad' changes nobody's standing");
  T.msg({ t: 'bye', who: 'good' }, 'evil');
  check(!room.peers.has('evil') && room.peers.has('good') && room.peers.has('late') && ev.includes('leave:evil:left') && !ev.some((e) => e.startsWith('leave:good')), "'bye' removes only its sender");
  T.join('evil2'); hello('evil2', 'Evil');
  T.msg({ t: 'line', target: 'good' }, 'evil2');
  check(room.peers.get('evil2').line?.target === 'good' && room.peers.get('good').line === null, "a 'line' message only describes the sender's own line (it changes nothing about the peer it names)");
  T.msg({ t: 'tow', op: 'release' }, 'evil2');
  check(ev.includes('tow:evil2:release') && room.peers.has('good'), "a 'tow' message is handed on as from its sender only (the session acts on it only for a line with that sender)");
  T.msg({ t: 'full' }, 'late'); // not established yet, but we already have players in the room
  check(!ev.includes('full') && !room.peers.has('late') && ev.includes('leave:late:full') && room.peers.has('good'), "'full' from a peer still joining, while we have players: that peer is dropped, we stay");
  t += ROOM.JOIN_WINDOW;
  const r2 = mk(); const T0 = T; T0.h.join.length = T0.h.leave.length = T0.h.msg.length = T0.h.state.length = 0; ev.length = 0; r2.start();
  T.join('x'); T.msg({ t: 'full' }, 'x');
  check(ev.includes('full'), "'full' from the first peer right after we joined (no one else here): the room is full, we are turned away");
  t += ROOM.JOIN_WINDOW + 1; ev.length = 0; T.join('y'); T.msg({ t: 'full' }, 'y');
  check(!ev.includes('full') && ev.includes('leave:y:full'), "'full' long after we joined: only that peer is dropped");
}
// ---------------- 5. mud on a truck
{
  let worstMud = 0, okR = true;
  for (let k = 0; k < 5000; k++) {
    const body = R(0, 1), tyre = R(0, 1), dry = R(0, 0.75);
    const w = mudWire(body, tyre, dry);
    const r = checkMsg(JSON.stringify({ t: 'mud', ...w }), IDS);
    if (!r || r.t !== 'mud' || !Number.isInteger(w.b) || !Number.isInteger(w.w) || !Number.isInteger(w.d)) { okR = false; continue; }
    worstMud = Math.max(worstMud, Math.abs(r.b - body), Math.abs(r.w - tyre), Math.abs(r.d - dry));
  }
  check(okR && worstMud <= 0.005 + 1e-9, `mud levels round trip within half a percent (worst ${(worstMud * 100).toFixed(3)} %)`);
  const w0 = mudWire(NaN, Infinity, -Infinity), w1 = mudWire(7, -3, 9);
  check(w0.b === 0 && w0.w === 0 && w0.d === 0 && w1.b === 100 && w1.w === 0 && w1.d === 75, `out of range / NaN / Infinity in: on the wire clamped and finite (${JSON.stringify(w0)} ${JSON.stringify(w1)})`);
  const hostileMud = [{ t: 'mud' }, { t: 'mud', b: NaN, w: 0, d: 0 }, { t: 'mud', b: '50', w: 0, d: 0 }, { t: 'mud', b: null, w: 1, d: 1 }, { t: 'mud', b: [50], w: 1, d: 1 },
    { t: 'mud', b: 1e308, w: -1e308, d: 1e9 }, { t: 'mud', b: 50, w: 50, d: 50, id: 'good', peer: 'good', who: 'good' }, '{"t":"mud","b":1e999,"w":0,"d":0}', { t: 'mud', b: { valueOf: () => 5 }, w: 0, d: 0 },
    { t: 'hello', v: PROTO, name: 'M', map: 'park', car: { id: 'lc70', cfg: 1 }, mud: { b: Infinity, w: 0, d: 0 } }, { t: 'hello', v: PROTO, name: 'M', mud: 'dirty' }, { t: 'info', v: PROTO, name: 'M', mud: { b: 500, w: -5, d: 99 } },
    { t: 'mud', b: 50, w: 50, d: 50, __proto__: { polluted: 1 } }];
  const outs = hostileMud.map((m) => { try { return checkMsg(m, IDS); } catch { return 'threw'; } });
  const inRange = (r) => [r.b, r.w, r.d].every(Number.isFinite) && r.b >= 0 && r.b <= 1 && r.w >= 0 && r.w <= 1 && r.d >= 0 && r.d <= 0.75;
  check(outs.slice(0, 5).every((r) => r === null), `a mud message with a missing, non-number or non-finite field is dropped (${JSON.stringify(outs.slice(0, 5))})`);
  check(outs[5] && inRange(outs[5]) && outs[5].b === 1 && outs[5].w === 0 && outs[5].d === 0.75, `huge values are clamped (${JSON.stringify(outs[5])})`);
  check(outs[6] && Object.keys(outs[6]).sort().join() === 'b,d,t,w' && inRange(outs[6]), `extra fields (an id naming someone else) are not carried: ${JSON.stringify(outs[6])}`);
  check(outs[7] === null && outs[8] === null, 'JSON 1e999 (Infinity) and an object with valueOf are dropped');
  check(outs[9] && outs[9].mud === null && outs[9].name === 'M' && outs[10]?.mud === null, 'a hello with bad mud is still a hello, with no mud');
  check(outs[11]?.mud && outs[11].mud.b === 1 && outs[11].mud.w === 0 && outs[11].mud.d === 0.75, `info mud out of range is clamped: ${JSON.stringify(outs[11]?.mud)}`);
  check(outs[12] === null, 'a mud message object with another prototype is refused');
  check(outs.every((r) => r !== 'threw') && ({}).polluted === undefined, 'nothing throws, no prototype pollution');
  check(checkMud({ b: 12.4, w: 99.6, d: 30 })?.b === 0.12 && checkMud({ b: 12.4, w: 99.6, d: 30 }).w === 1, 'fractional percents are rounded');
  let fzThrew = 0, fzBad = 0;
  for (let k = 0; k < 20000; k++) {
    const vals = [() => R(-1e6, 1e6), () => NaN, () => Infinity, () => null, () => 'x', () => [1], () => ({}), () => true, () => Math.floor(R(0, 101))];
    const pick = () => vals[Math.floor(R(0, vals.length))]();
    const m = rnd() < 0.5 ? { t: 'mud', b: pick(), w: pick(), d: pick() } : { t: rnd() < 0.5 ? 'hello' : 'info', v: PROTO, name: 'z', mud: rnd() < 0.2 ? pick() : { b: pick(), w: pick(), d: pick() } };
    try { const r = checkMsg(rnd() < 0.3 ? JSON.stringify(m) : m, IDS); if (r) { const x = r.t === 'mud' ? r : r.mud; if (x && !inRange(x)) fzBad++; } } catch { fzThrew++; }
  }
  check(fzThrew === 0 && fzBad === 0, `20000 random mud / hello messages: none throws, every level let through is in range (${fzThrew}, ${fzBad})`);

  // room: late join, own truck only, rate limit (the newest is applied later, never lost)
  let t = 0; const T = fakeTransport(), ev = [];
  let mine = { b: 40, w: 90, d: 10 };
  const room = new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 }, mud: mine }), ids: IDS, now: () => t, on: { info: () => {}, leave: () => {}, mud: (p) => ev.push(p.id + ':' + p.mud.b) } });
  room.start();
  T.join('a'); T.join('b');
  const h = T.sent.find((s) => s.m.t === 'hello' && s.to === 'a');
  check(h && h.m.mud && h.m.mud.b === 40 && h.m.mud.w === 90 && checkMsg(JSON.parse(JSON.stringify(h.m)), IDS)?.mud?.b === 0.4, `a newcomer is sent our mud in the hello (${JSON.stringify(h?.m.mud)})`);
  T.msg({ t: 'mud', b: 50, w: 50, d: 0 }, 'a');
  check(room.peers.get('a').mud === null, 'mud from a peer before its hello is not heard');
  T.msg({ t: 'hello', v: PROTO, name: 'A', map: 'park', car: { id: 'taco', cfg: 1 }, mud: { b: 70, w: 20, d: 5 } }, 'a');
  T.msg({ t: 'hello', v: PROTO, name: 'B', map: 'park', car: { id: 'taco', cfg: 1 } }, 'b'); // an older client: no mud field
  const pa = room.peers.get('a'), pb = room.peers.get('b');
  check(pa.mud?.b === 0.7 && pa.mud.w === 0.2 && pa.mud.d === 0.05, `a late joiner's hello gives its mud (${JSON.stringify(pa.mud)})`);
  check(pb.state === 'ok' && pb.mud === null, 'a hello without mud (an older client) is fine: no mud, drawn clean');
  T.msg({ t: 'mud', b: 10, w: 0, d: 0, id: 'b' }, 'a');
  check(pa.mud.b === 0.1 && pb.mud === null, "a 'mud' message changes only its sender's truck");
  T.msg({ t: 'mud', b: 'NaN', w: 0, d: 0 }, 'a');
  check(pa.mud.b === 0.1, 'a bad mud message changes nothing');
  T.msg({ t: 'info', v: PROTO, name: 'A', map: 'park', car: { id: 'taco', cfg: 1 } }, 'a');
  check(pa.mud.b === 0.1, 'an info without mud leaves the mud as it was');
  ev.length = 0;
  t += 10000;
  for (let i = 0; i < 20; i++) T.msg({ t: 'mud', b: i + 1, w: 0, d: 0 }, 'a'); // 20 in one instant
  const applied = ev.length;
  check(applied <= ROOM.MUD_BURST && pa.mud.b < 0.2 && room.peers.has('a'), `20 mud messages at once: ${applied} applied now (burst ${ROOM.MUD_BURST}), the peer stays`);
  for (let k = 0; k < 20; k++) { t += 100; room.tick(); }
  check(pa.mud.b === 0.2 && ev.length === applied + 1, `... the newest one is applied at the next free slot and only it (b ${pa.mud.b}, ${ev.length} applied in all)`);
  let n2 = 0; ev.length = 0;
  for (let k = 0; k < 100; k++) { t += 50; T.msg({ t: 'mud', b: k % 100, w: 0, d: 0 }, 'a'); room.tick(); n2 = ev.length; }
  check(n2 <= ROOM.MUD_BURST + 5 * ROOM.MUD_RATE + 1, `5 s of mud at 20 a second: ${n2} applied (rate ${ROOM.MUD_RATE} / s, burst ${ROOM.MUD_BURST})`);
  mine = { b: 0, w: 0, d: 0 }; room.broadcastInfo();
  const inf = T.sent[T.sent.length - 1];
  check(inf.m.t === 'info' && inf.m.mud.b === 0 && inf.to === undefined, 'info (a new truck) carries the mud to everyone');
}
// ---------------- 6. rear winch (the REAR flag, added without a version bump)
{
  const s = randomSnap(true); s.flags |= F.REAR;
  const buf = new Uint8Array(STATE_BYTES_HOOKED), n = encodeState(s, buf), o = newSnap();
  check(n === STATE_BYTES_HOOKED && decodeState(buf, o) && (o.flags & F.REAR) && (o.flags & F.HOOKED), 'a line from the rear winch: same size, the REAR flag round trips');
  // an older client: the same decoder with its old mask (flags & 63) on the flag byte
  const flagAt = STATE_BYTES - 1, old = buf[flagAt] & 63;
  check(old === (s.flags & 63) && !(old & F.REAR) && (old & F.HOOKED), 'an older client masks the flag off and reads a hooked (front) line: the packet is still valid for it');
  const plain = randomSnap(false), n2 = encodeState(plain, buf), o2 = newSnap();
  check(n2 === STATE_BYTES && decodeState(buf.subarray(0, n2), o2) && !(o2.flags & F.REAR), 'no line: no REAR flag');
  let t = 0; const T = fakeTransport();
  const room = new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 } }), ids: IDS, now: () => t, on: {} });
  room.start(); T.join('new'); T.join('old');
  const h = T.sent.find((x) => x.m.t === 'hello' && x.to === 'new');
  check(h?.m.rear === true && checkMsg(JSON.parse(JSON.stringify(h.m)), IDS)?.rear === true, 'our hello says we read the REAR flag');
  T.msg({ t: 'hello', v: PROTO, name: 'N', map: 'park', car: { id: 'taco', cfg: 1 }, rear: true }, 'new');
  T.msg({ t: 'hello', v: PROTO, name: 'O', map: 'park', car: { id: 'taco', cfg: 1 } }, 'old');
  check(room.peers.get('new').rear === true && room.peers.get('old').rear === false && room.peers.get('old').state === 'ok', 'a peer that says rear is marked; an older client (no field) is in, marked not');
  check(checkMsg({ t: 'hello', v: PROTO, name: 'x', rear: 'yes' }, IDS)?.rear === false && checkMsg({ t: 'info', v: PROTO, name: 'x', rear: 1 }, IDS)?.rear === false, 'only rear: true counts');
}
// ---------------- 7. headlight beam (hi in hello / info and a 'beam' message, added without a version bump)
{
  check(checkMsg({ t: 'beam', hi: true }, IDS)?.hi === true && checkMsg(JSON.stringify({ t: 'beam', hi: false }), IDS)?.hi === false, "a 'beam' message carries hi true / false");
  const bad = [{ t: 'beam' }, { t: 'beam', hi: 1 }, { t: 'beam', hi: 'true' }, { t: 'beam', hi: null }, { t: 'beam', hi: [true] }, { t: 'beam', hi: { valueOf: () => true } }];
  check(bad.every((m) => checkMsg(m, IDS) === null), 'a beam message whose hi is not a boolean is dropped');
  const extra = checkMsg({ t: 'beam', hi: true, id: 'other', peer: 'other' }, IDS);
  check(extra && Object.keys(extra).join() === 't,hi', `extra fields (another player's id) are not passed on (${JSON.stringify(extra)})`);
  check(checkMsg({ t: 'hello', v: PROTO, name: 'x', hi: true }, IDS)?.hi === true && checkMsg({ t: 'info', v: PROTO, name: 'x', hi: 'yes' }, IDS)?.hi === false && checkMsg({ t: 'hello', v: PROTO, name: 'x' }, IDS)?.hi === false, 'hello / info: only hi: true is high beam; an older client (no field) reads low');
  let t = 0; const T = fakeTransport(), ev = [];
  let hi = true;
  const room = new Room({ transport: T, me: () => ({ name: 'Me', map: 'park', car: { id: 'lc70', cfg: 1 }, hi }), ids: IDS, now: () => t, on: { info: () => {}, leave: () => {}, beam: (p) => ev.push(p.id + ':' + p.hi) } });
  room.start(); T.join('a'); T.join('b');
  const h = T.sent.find((x) => x.m.t === 'hello' && x.to === 'a');
  check(h?.m.hi === true && checkMsg(JSON.parse(JSON.stringify(h.m)), IDS)?.hi === true, 'a newcomer is sent our beam in the hello');
  T.msg({ t: 'beam', hi: true }, 'a');
  check(room.peers.get('a').hi === false && ev.length === 0, 'a beam message from a peer before its hello is not heard');
  T.msg({ t: 'hello', v: PROTO, name: 'A', map: 'park', car: { id: 'taco', cfg: 1 }, hi: true }, 'a');
  T.msg({ t: 'hello', v: PROTO, name: 'B', map: 'park', car: { id: 'taco', cfg: 1 } }, 'b'); // an older client
  const pa = room.peers.get('a'), pb = room.peers.get('b');
  check(pa.hi === true && pb.hi === false && pb.state === 'ok', 'a late joiner says high beam in its hello; an older client is in, on low');
  T.msg({ t: 'beam', hi: false, id: 'b' }, 'a'); T.msg({ t: 'beam', hi: true, id: 'a' }, 'b');
  check(pa.hi === false && pb.hi === true && ev.join() === 'a:false,b:true', `a beam message changes only its sender's truck (${ev.join()})`);
  T.msg({ t: 'beam', hi: 'x' }, 'a');
  check(pa.hi === false, 'a bad beam message changes nothing');
  T.msg({ t: 'info', v: PROTO, name: 'A', map: 'park', car: { id: 'taco', cfg: 1 }, hi: true }, 'a');
  check(pa.hi === true, 'an info carries the beam too');
  // rate limit: a burst of beam messages at one instant is cut at the message bucket
  ev.length = 0; t += 10000;
  for (let i = 0; i < 40; i++) T.msg({ t: 'beam', hi: i % 2 === 0 }, 'b');
  check(ev.length > 0 && ev.length <= 24, `40 beam messages at once: ${ev.length} heard (the message bucket's burst is 24)`);
  hi = false; room.broadcastInfo();
  check(T.sent.at(-1)?.m.t === 'info' && T.sent.at(-1).m.hi === false, 'our info carries the beam as it is now');
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
