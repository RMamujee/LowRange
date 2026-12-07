// Multiplayer wire protocol: the high-rate truck snapshot (compact binary, quantised) and the
// low-rate room messages (small JSON objects), with validation of everything received.
//
// Every incoming message is untrusted. decodeState never throws: it returns false for anything
// that is not exactly a snapshot (wrong size, wrong type byte, a quaternion that is not one) and
// writes only clamped, finite numbers into the caller's preallocated snapshot object. checkMsg
// returns a fresh, plain object holding only known fields of known types (strings length-capped,
// numbers clamped and finite, enums from fixed lists), or null.
// No DOM and no three.js: Node tests drive it (test/net_protocol.mjs).

export const PROTO = 1;              // bump on any wire change: peers on another version are refused politely
export const APP_ID = 'lowrange.vercel.app/net';
export const MAX_PEERS = 7;          // others in a room (8 players)
export const NAME_MAX = 16;
export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0 / O, 1 / I / L
export const ROOM_LEN = 6;

// ---------------------------------------------------------------- snapshot layout
// u8 type (1) | u8 cfg (the sender's car config number) | u16 seq | u32 time (sender ms)
// i32 x3 position (mm) | u8 + i16 x3 rotation (smallest three) | i16 x3 velocity (cm/s)
// i16 x3 angular velocity (2 mrad/s) | per wheel x4: i16 x3 chassis-local centre (0.5 mm),
// i16 steer (0.1 mrad), u16 spin (1/65536 turn) | per axle x2: i16 roll (0.1 mrad)
// u8 flags | [hooked: i32 x3 anchor (mm), u16 line out (cm)]
export const T_STATE = 1;
const BASE = 1 + 1 + 2 + 4 + 12 + 7 + 6 + 6 + 4 * 10 + 2 * 2 + 1; // 84
export const STATE_BYTES = BASE;
export const STATE_BYTES_HOOKED = BASE + 12 + 2;
// Two flags added after PROTO 1 shipped, same size, same version: a client from before them masks the
// flags byte to the six older bits and never sees either.
// [daynight] LIGHTS: headlights on (there, lights look off). Low or high beam is not in the byte: hello / info
// carry `hi` and a 'beam' message says when it changes (see checkMsg).
// [winch] REAR: the line comes out of the sender's rear winch (there, it is drawn from the front as before).
// The byte is now full.
export const F = { BRAKE: 1, REVERSE: 2, RUNNING: 4, HOOKED: 8, TAUT: 16, IN_RUN: 32, LIGHTS: 64, REAR: 128 };

const POS_LIM = 1000;            // m: every map is well inside this
const V_LIM = 100;               // m/s
const W_LIM = 60;                // rad/s
const LOCAL_LIM = 6;             // m: a wheel centre in the chassis frame
const ANG_LIM = 3;               // rad: steer / roll
const LINE_LIM = 600;            // m

const XYZ = ['x', 'y', 'z'];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const i16 = (v, s) => clamp(Math.round(fin(v) * s), -32767, 32767);

// A snapshot: plain fields and two small typed arrays, so a ring of them is allocated once.
export function newSnap() {
  return {
    cfg: 0, seq: 0, time: 0,
    p: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 }, v: { x: 0, y: 0, z: 0 }, w: { x: 0, y: 0, z: 0 },
    wl: new Float32Array(12), steer: new Float32Array(4), spin: new Float32Array(4), roll: new Float32Array(2),
    flags: 0, anchor: { x: 0, y: 0, z: 0 }, line: 0,
  };
}
export function copySnap(dst, s) {
  dst.cfg = s.cfg; dst.seq = s.seq; dst.time = s.time;
  Object.assign(dst.p, s.p); Object.assign(dst.q, s.q); Object.assign(dst.v, s.v); Object.assign(dst.w, s.w);
  dst.wl.set(s.wl); dst.steer.set(s.steer); dst.spin.set(s.spin); dst.roll.set(s.roll);
  dst.flags = s.flags; Object.assign(dst.anchor, s.anchor); dst.line = s.line;
  return dst;
}

// smallest-three quaternion: the largest component is dropped (sign made positive), the other three
// fit in +-1/sqrt(2)
const QS = 32767 / Math.SQRT1_2;
const QC = new Float64Array(4); // scratch: no allocation per packet
function putQuat(dv, o, q) {
  const x = fin(q.x), y = fin(q.y), z = fin(q.z), w = fin(q.w, 1);
  const n = Math.hypot(x, y, z, w) || 1;
  QC[0] = x / n; QC[1] = y / n; QC[2] = z / n; QC[3] = w / n;
  let k = 0; for (let i = 1; i < 4; i++) if (Math.abs(QC[i]) > Math.abs(QC[k])) k = i;
  const sg = QC[k] < 0 ? -1 : 1;
  dv.setUint8(o, k);
  let j = 0;
  for (let i = 0; i < 4; i++) if (i !== k) { dv.setInt16(o + 1 + j * 2, i16(QC[i] * sg, QS), true); j++; }
}
function getQuat(dv, o, out) {
  const k = dv.getUint8(o);
  if (k > 3) return false;
  let j = 0, s = 0;
  for (let i = 0; i < 4; i++) if (i !== k) { const v = dv.getInt16(o + 1 + j * 2, true) / QS; QC[i] = v; s += v * v; j++; }
  if (s > 1.0001) return false; // not a unit quaternion
  QC[k] = Math.sqrt(Math.max(0, 1 - s));
  const n = Math.hypot(QC[0], QC[1], QC[2], QC[3]);
  if (!(n > 0.5)) return false;
  out.x = QC[0] / n; out.y = QC[1] / n; out.z = QC[2] / n; out.w = QC[3] / n;
  return true;
}

// encode into `buf` (a Uint8Array of at least STATE_BYTES_HOOKED); returns the byte length
export function encodeState(s, buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const hooked = !!(s.flags & F.HOOKED);
  let o = 0;
  dv.setUint8(o, T_STATE); o += 1;
  dv.setUint8(o, s.cfg & 255); o += 1;
  dv.setUint16(o, s.seq & 0xffff, true); o += 2;
  dv.setUint32(o, (Math.round(fin(s.time)) >>> 0), true); o += 4;
  for (const k of XYZ) { dv.setInt32(o, Math.round(clamp(fin(s.p[k]), -POS_LIM, POS_LIM) * 1000), true); o += 4; }
  putQuat(dv, o, s.q); o += 7;
  for (const k of XYZ) { dv.setInt16(o, i16(clamp(fin(s.v[k]), -V_LIM, V_LIM), 100), true); o += 2; }
  for (const k of XYZ) { dv.setInt16(o, i16(clamp(fin(s.w[k]), -W_LIM, W_LIM), 500), true); o += 2; }
  for (let i = 0; i < 4; i++) {
    for (let a = 0; a < 3; a++) { dv.setInt16(o, i16(clamp(fin(s.wl[i * 3 + a]), -LOCAL_LIM, LOCAL_LIM), 2000), true); o += 2; }
    dv.setInt16(o, i16(clamp(fin(s.steer[i]), -ANG_LIM, ANG_LIM), 10000), true); o += 2;
    let sp = fin(s.spin[i]) % (2 * Math.PI); if (sp < 0) sp += 2 * Math.PI;
    dv.setUint16(o, Math.round((sp / (2 * Math.PI)) * 65536) & 0xffff, true); o += 2;
  }
  for (let a = 0; a < 2; a++) { dv.setInt16(o, i16(clamp(fin(s.roll[a]), -ANG_LIM, ANG_LIM), 10000), true); o += 2; }
  dv.setUint8(o, s.flags & 255); o += 1;
  if (hooked) {
    for (const k of XYZ) { dv.setInt32(o, Math.round(clamp(fin(s.anchor[k]), -POS_LIM, POS_LIM) * 1000), true); o += 4; }
    dv.setUint16(o, Math.round(clamp(fin(s.line), 0, LINE_LIM) * 100), true); o += 2;
  }
  return o;
}

// bytes: anything; out: a newSnap(). true when out holds a valid snapshot (out may be partly written
// when false: decode into a scratch snapshot and copy on success)
export function decodeState(bytes, out) {
  let u8;
  if (bytes instanceof Uint8Array) u8 = bytes;
  else if (bytes instanceof ArrayBuffer) u8 = new Uint8Array(bytes);
  else if (ArrayBuffer.isView(bytes)) u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  else return false;
  const n = u8.byteLength;
  if (n !== STATE_BYTES && n !== STATE_BYTES_HOOKED) return false;
  const dv = new DataView(u8.buffer, u8.byteOffset, n);
  let o = 0;
  if (dv.getUint8(o) !== T_STATE) return false; o += 1;
  out.cfg = dv.getUint8(o); o += 1;
  out.seq = dv.getUint16(o, true); o += 2;
  out.time = dv.getUint32(o, true); o += 4;
  for (const k of XYZ) { const v = dv.getInt32(o, true) / 1000; o += 4; if (v < -POS_LIM || v > POS_LIM) return false; out.p[k] = v; }
  if (!getQuat(dv, o, out.q)) return false; o += 7;
  // the wire range (i16) is a little wider than what an honest sender encodes: held to the same limits
  for (const k of XYZ) { out.v[k] = clamp(dv.getInt16(o, true) / 100, -V_LIM, V_LIM); o += 2; }
  for (const k of XYZ) { out.w[k] = clamp(dv.getInt16(o, true) / 500, -W_LIM, W_LIM); o += 2; }
  for (let i = 0; i < 4; i++) {
    for (let a = 0; a < 3; a++) { out.wl[i * 3 + a] = clamp(dv.getInt16(o, true) / 2000, -LOCAL_LIM, LOCAL_LIM); o += 2; }
    out.steer[i] = clamp(dv.getInt16(o, true) / 10000, -ANG_LIM, ANG_LIM); o += 2;
    out.spin[i] = (dv.getUint16(o, true) / 65536) * 2 * Math.PI; o += 2;
  }
  for (let a = 0; a < 2; a++) { out.roll[a] = clamp(dv.getInt16(o, true) / 10000, -ANG_LIM, ANG_LIM); o += 2; }
  out.flags = dv.getUint8(o); o += 1;
  const hooked = !!(out.flags & F.HOOKED);
  if (hooked !== (n === STATE_BYTES_HOOKED)) return false;
  if (hooked) {
    for (const k of XYZ) { const v = dv.getInt32(o, true) / 1000; o += 4; if (v < -POS_LIM || v > POS_LIM) return false; out.anchor[k] = v; }
    out.line = dv.getUint16(o, true) / 100; o += 2;
    if (out.line > LINE_LIM) return false;
  } else { out.anchor.x = out.anchor.y = out.anchor.z = 0; out.line = 0; }
  return true;
}

// ---------------------------------------------------------------- room messages
export const MSG_MAX_BYTES = 2048;   // a JSON room message larger than this is dropped
const MAPS_OK = new Set(['park', 'race', 'crawl', 'jungle', 'desert', 'snow']); // [snow] Brimfrost Valley (an older client shows a player there as on no map it knows)
const TOW_OPS = new Set(['ask', 'ok', 'no', 'hooked', 'unhook', 'release', 'cancel']);
const ENDS = new Set(['front', 'rear']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Display text: no control characters, no markup meaning (it is only ever set as textContent, but
// angle brackets are dropped anyway), collapsed spaces, capped length.
// control characters, zero-width and bidirectional marks (the Arabic letter mark too), line / paragraph
// separators, invisible fillers and joiners that would make a name look blank or like someone else's
// (soft hyphen, combining grapheme joiner, Hangul fillers, Khmer inherent vowels, Mongolian selectors,
// word joiner and invisible operators, the BOM), angle brackets
const BAD_CHARS = new RegExp('[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\uffa0<>]', 'g');
export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  let t = s.slice(0, max * 4).replace(BAD_CHARS, '').replace(/\s+/g, ' ').trim();
  t = [...t].slice(0, max).join('');
  return t;
}
export const cleanName = (s) => cleanText(s, NAME_MAX) || 'Driver';
export const isPeerId = (s) => typeof s === 'string' && ID_RE.test(s);
const num = (v, a, b) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : null);
const int = (v, a, b) => (Number.isInteger(v) && v >= a && v <= b ? v : null);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// vehicle look: the id of a rig plus the garage choices that change how it is drawn; the receiver
// checks the id against its own rig list and runs the rest through garage.sanitizeBuild
function checkCar(c, ids) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  if (typeof c.id !== 'string' || !ids.has(c.id)) return null;
  const out = { id: c.id, cfg: int(c.cfg, 0, 255) ?? 0, tyreSize: int(c.tyreSize, 0, 4) ?? 0, lift: int(c.lift, 0, 4) ?? 0, travel: c.travel === 'long' ? 'long' : 'stock', paint: null, rim: null };
  if (own(c, 'paint') && c.paint !== null) out.paint = int(c.paint, 0, 0xffffff);
  if (own(c, 'rim') && c.rim !== null) out.rim = int(c.rim, 0, 0xffffff);
  if (c.studs === true) out.studs = true; // [snow] studded tyres (only a literal true; anything else: none)
  return out;
}

// Mud on a truck (src/fx/mud_coat.js draws it from three numbers): the body coat, the tyres (the
// most caked one: the shader paints all four alike) and how far the mud has dried. On the wire as
// whole percent { b, w, d }: b, w 0..100, d 0..75. A 'mud' message carries the sender's own truck
// only (there is no field naming another); hello / info carry it too, for a late joiner. Added in
// a way older clients ignore (an unknown message type, an extra hello field), so PROTO is unchanged.
export const MUD_DRY_MAX = 0.75;
const pct = (v, max) => Math.round(clamp(fin(v), 0, max) * 100);
// local levels (0..1, 0..1, 0..0.75) -> the wire form, into out
export function mudWire(body, tyre, dry, out = {}) { out.b = pct(body, 1); out.w = pct(tyre, 1); out.d = pct(dry, MUD_DRY_MAX); return out; }
// the wire form -> levels { b, w, d } as fractions, or null (a missing or non-finite field)
export function checkMud(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const b = num(m.b, 0, 100), w = num(m.w, 0, 100), d = num(m.d, 0, MUD_DRY_MAX * 100);
  if (b === null || w === null || d === null) return null;
  return { b: Math.round(b) / 100, w: Math.round(w) / 100, d: Math.round(d) / 100 };
}

// raw: whatever arrived; ids: the set of rig ids this client knows. Returns a clean message or null.
export function checkMsg(raw, ids = new Set()) {
  let m = raw;
  if (typeof m === 'string') {
    if (m.length > MSG_MAX_BYTES) return null;
    try { m = JSON.parse(m); } catch { return null; }
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (Object.getPrototypeOf(m) !== Object.prototype && Object.getPrototypeOf(m) !== null) return null;
  let size = 0;
  try { size = JSON.stringify(m).length; } catch { return null; }
  if (size > MSG_MAX_BYTES) return null;
  const t = m.t;
  switch (t) {
    case 'hello': case 'info': {
      const v = int(m.v, 0, 1e6);
      if (v === null) return null;
      if (v !== PROTO) return { t, v }; // another version: only its version number is read
      const map = typeof m.map === 'string' && MAPS_OK.has(m.map) ? m.map : null;
      // rear: the sender's game knows the REAR snapshot flag (an older client sends no such field)
      return { t, v, name: cleanName(m.name), map, car: checkCar(m.car, ids), run: cleanText(m.run, 48), mud: checkMud(m.mud), rear: m.rear === true, hi: m.hi === true }; // hi: high beam (only a literal true)
    }
    case 'full': case 'bye': return { t };
    case 'bad': return { t, v: int(m.v, 0, 1e6) ?? 0 };
    case 'run': {
      const time = num(m.time, 0, 24 * 3600);
      const trail = cleanText(m.trail, 48);
      if (time === null || !time || !trail) return null;
      const map = typeof m.map === 'string' && MAPS_OK.has(m.map) ? m.map : null;
      return { t, trail, time, assisted: m.assisted === true, map };
    }
    case 'tow': {
      if (typeof m.op !== 'string' || !TOW_OPS.has(m.op)) return null;
      const out = { t, op: m.op };
      if (m.op === 'ask' || m.op === 'hooked') out.end = ENDS.has(m.end) ? m.end : 'front';
      if (m.op === 'hooked') out.cap = num(m.cap, 0, 2e5) ?? 0;
      return out;
    }
    case 'mud': { const mud = checkMud(m); return mud ? { t, ...mud } : null; }
    // [daynight] the sender's own headlights went to high beam (hi true) or off it; on / off rides in F.LIGHTS.
    // Added after PROTO 1 shipped: an older client drops an unknown type, so its view of the lights is unchanged.
    case 'beam': return typeof m.hi === 'boolean' ? { t, hi: m.hi } : null;
    case 'line': { // who a player's line is hooked to (for drawing it on everyone's screen)
      const target = m.target === null || m.target === undefined ? null : isPeerId(m.target) ? m.target : undefined;
      if (target === undefined) return null;
      return { t, target, end: ENDS.has(m.end) ? m.end : 'front' };
    }
    default: return null;
  }
}

// ---------------------------------------------------------------- room codes
export function newRoomCode(rand = Math.random) {
  let s = '';
  const cr = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(ROOM_LEN)) : null;
  for (let i = 0; i < ROOM_LEN; i++) s += ROOM_ALPHABET[(cr ? cr[i] : Math.floor(rand() * 2 ** 32)) % ROOM_ALPHABET.length];
  return s;
}
// what a player typed / a link carried -> a room code, or null
export function parseRoomCode(s) {
  if (typeof s !== 'string') return null;
  const t = s.slice(0, 64).toUpperCase().replace(/[\s-]/g, '');
  if (t.length !== ROOM_LEN) return null;
  for (const c of t) if (!ROOM_ALPHABET.includes(c)) return null;
  return t;
}

// ---------------------------------------------------------------- rate limiting
// A token bucket per peer and kind: rate per second, burst. take() is false when over.
export class Bucket {
  constructor(rate, burst) { this.rate = rate; this.burst = burst; this.tokens = burst; this.t = -1; this.dropped = 0; }
  take(now) {
    if (this.t < 0) this.t = now;
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.t) / 1000) * this.rate);
    this.t = now;
    if (this.tokens >= 1) { this.tokens -= 1; return true; }
    this.dropped++;
    return false;
  }
}
