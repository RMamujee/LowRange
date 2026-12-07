// A room: the other players, what they told us, their snapshots, and the rules for what we accept
// from them. Sits on a transport (src/net/transport.js); knows nothing about three.js or the DOM.
//
// Untrusted input: every message goes through a per-peer rate limit (token buckets), then
// protocol.checkMsg / decodeState; anything else is dropped. A peer that keeps flooding is ignored for
// the rest of the session. Peers are keyed by the transport's id (one data channel each, so a peer
// cannot speak for another). At most MAX_PEERS others: newcomers past that get 'full'. A peer on
// another protocol version gets 'bad' once and is listed, not heard.
import { PROTO, MAX_PEERS, checkMsg, decodeState, newSnap, Bucket, STATE_BYTES_HOOKED } from './protocol.js';
import { SnapBuffer } from './interp.js';

export const ROOM = {
  PING_EVERY: 2000,     // ms
  SILENT: 20000,        // ms without anything from a peer: it is gone (tab killed, network lost)
  HELLO_WAIT: 8000,     // ms after connecting without a hello: listed as not answering
  STATE_RATE: 30, STATE_BURST: 45,   // snapshots per second a peer may send us
  MSG_RATE: 8, MSG_BURST: 24,        // room messages per second
  MUD_RATE: 4, MUD_BURST: 6,         // of those, mud levels applied per second (a sender keeps to 2; the newest waiting one is applied later)
  // of those, info (a name, map or look change after the first hello) applied per second: a new look rebuilds that
  // player's whole truck and a new name its tag, so a peer sending a new one every message could stall our frames.
  // An honest client sends one per garage change; over the rate the newest waits and is applied at the next free slot.
  INFO_RATE: 1, INFO_BURST: 4,
  FLOOD: 400,           // messages dropped by the limiter before a peer is ignored for good
  JOIN_WINDOW: 20000,   // ms after we joined in which a 'full' from a peer we are still waiting on can turn us away
};

export class Room {
  // transport: from createTransport; me(): { name, map, car, run }; ids: Set of rig ids we can draw;
  // on: { join(p), leave(p), info(p), run(p, m), tow(p, m), line(p, m), mud(p), beam(p), full(), error(e) }
  // me() may also give mud: the local truck's mud in the wire form (protocol.mudWire), sent in hello / info;
  // and hi: the local headlights are on high beam ([daynight]; older clients ignore the field)
  constructor({ transport, me, ids, on = {}, now = () => performance.now() }) {
    this.t = transport; this.me = me; this.ids = ids; this.on = on; this.now = now;
    this.peers = new Map();
    this.ignored = new Set();
    this.scratch = newSnap();
    this.lastPing = 0;
    this.left = false;
    this.joinedAt = now();
  }
  get selfId() { return this.t.selfId; }

  start() {
    const t = this.t;
    t.onPeerJoin((id) => this.peerJoin(id));
    t.onPeerLeave((id) => this.peerLeave(id, 'left'));
    t.onMsg((raw, id) => this.gotMsg(raw, id));
    t.onState((raw, id) => this.gotState(raw, id));
  }

  // rear: we read the REAR snapshot flag (a line from a rear winch); older clients ignore the field
  hello(kind = 'hello') { const m = this.me(); return { t: kind, v: PROTO, name: m.name, map: m.map, car: m.car, run: m.run || '', mud: m.mud, rear: true, hi: m.hi === true }; }
  // our name / map / truck changed
  broadcastInfo() { if (!this.left) this.t.sendMsg(this.hello('info')); }

  peerJoin(id) {
    if (this.left || this.peers.has(id) || typeof id !== 'string') return;
    if (this.ignored.has(id)) return;
    if (this.peers.size >= MAX_PEERS) { this.t.sendMsg({ t: 'full' }, id); return; }
    const now = this.now();
    const p = {
      id, name: '', map: null, car: null, v: null, state: 'connecting', ping: null, joinedAt: now, lastSeen: now,
      buf: new SnapBuffer(), bState: new Bucket(ROOM.STATE_RATE, ROOM.STATE_BURST), bMsg: new Bucket(ROOM.MSG_RATE, ROOM.MSG_BURST),
      line: null, run: '', pinging: false, snaps: 0, hi: false, // hi: its headlights are on high beam ([daynight])
      mud: null, mudNext: null, bMud: new Bucket(ROOM.MUD_RATE, ROOM.MUD_BURST), // its truck's mud { b, w, d } (null: never told: drawn clean)
      infoNext: null, bInfo: new Bucket(ROOM.INFO_RATE, ROOM.INFO_BURST), // a hello / info over the info rate, waiting
    };
    this.peers.set(id, p);
    this.t.sendMsg(this.hello(), id);
    this.on.join?.(p);
  }

  peerLeave(id, why) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.buf.clear();
    this.on.leave?.(p, why);
  }

  flooded(p) {
    if (p.bState.dropped + p.bMsg.dropped < ROOM.FLOOD) return false;
    this.ignored.add(p.id);
    this.peerLeave(p.id, 'ignored');
    return true;
  }

  gotMsg(raw, id) {
    const p = this.peers.get(id);
    if (!p || this.left) return;
    if (!p.bMsg.take(this.now())) { this.flooded(p); return; }
    const m = checkMsg(raw, this.ids);
    if (!m) return;
    p.lastSeen = this.now();
    if (m.t === 'hello' || m.t === 'info') {
      p.v = m.v;
      if (m.v !== PROTO) {
        if (p.state !== 'version') { p.state = 'version'; this.t.sendMsg({ t: 'bad', v: PROTO }, id); this.on.info?.(p); }
        return;
      }
      if (p.state === 'ok' && !p.bInfo.take(this.now())) { p.infoNext = m; return; } // over the info rate: the newest waits (tick)
      this.applyInfo(p, m);
      return;
    }
    // A peer can speak only for itself. 'bad' (it runs another version) and 'full' (its room is full) count only
    // from a peer that has not said hello yet; 'full' turns us away only right after we joined and while we
    // have no one else in the room, otherwise it just drops that peer. 'bye' removes the sender, no one else.
    if (m.t === 'bad' || m.t === 'full') {
      if (p.state === 'ok') return; // an established peer: nothing it says changes us or anyone else
      if (m.t === 'bad') { if (p.state !== 'version') { p.state = 'version'; p.v = m.v; this.on.info?.(p); } return; }
      const others = [...this.peers.values()].some((q) => q !== p && q.state === 'ok');
      if (!others && this.now() - this.joinedAt < ROOM.JOIN_WINDOW) this.on.full?.();
      else this.peerLeave(id, 'full');
      return;
    }
    if (m.t === 'bye') { this.peerLeave(id, 'left'); return; }
    if (p.state !== 'ok') return;
    if (m.t === 'beam') { p.hi = m.hi; this.on.beam?.(p); return; } // (each counts against the peer's message bucket)
    if (m.t === 'mud') { p.mudNext = { b: m.b, w: m.w, d: m.d }; this.applyMud(p, this.now()); return; }
    if (m.t === 'run') this.on.run?.(p, m);
    else if (m.t === 'tow') this.on.tow?.(p, m);
    else if (m.t === 'line') {
      // a line target must be someone in this room (or us), never an arbitrary id
      if (m.target !== null && m.target !== this.selfId && !this.peers.has(m.target)) m.target = null;
      p.line = m.target === null ? null : { target: m.target, end: m.end };
      this.on.line?.(p, m);
    }
  }

  // a checked hello / info on our protocol version: the peer's name, map, truck and its look
  applyInfo(p, m) {
    p.infoNext = null;
    const first = p.state !== 'ok';
    const carChanged = JSON.stringify(p.car) !== JSON.stringify(m.car);
    p.state = 'ok'; p.name = m.name; p.map = m.map; p.car = m.car; p.run = m.run; p.rear = m.rear === true; p.hi = m.hi === true;
    if (m.mud) { p.mud = m.mud; p.mudNext = null; } // (an older client sends none: its truck stays as it was, clean)
    if (carChanged || first) p.buf.clear();
    if (m.t === 'hello' && first) this.t.sendMsg(this.hello('info'), p.id); // answer a late joiner's hello with ours
    this.on.info?.(p, { first, carChanged });
  }

  gotState(raw, id) {
    const p = this.peers.get(id);
    if (!p || this.left) return;
    const now = this.now();
    if (!p.bState.take(now)) { this.flooded(p); return; }
    if (p.state !== 'ok') return;
    const n = raw && (raw.byteLength ?? raw.length);
    if (!(n > 0 && n <= STATE_BYTES_HOOKED)) return;
    if (!decodeState(raw, this.scratch)) return;
    if (p.car && this.scratch.cfg !== p.car.cfg) return; // a snapshot of a truck we don't have the look of yet
    p.lastSeen = now; p.snaps++;
    p.buf.push(this.scratch, now);
  }

  // the newest mud levels a peer sent, if its mud bucket allows (else tick() tries again: never lost, never faster)
  applyMud(p, now) {
    if (!p.mudNext || !p.bMud.take(now)) return;
    p.mud = p.mudNext; p.mudNext = null;
    this.on.mud?.(p);
  }

  sendState(bytes) { if (!this.left) this.t.sendState(bytes); }
  send(m, id) { if (!this.left) this.t.sendMsg(m, id); }

  // per frame: pings, silent peers
  tick() {
    const now = this.now();
    for (const p of this.peers.values()) {
      if (now - p.lastSeen > ROOM.SILENT) { this.peerLeave(p.id, 'lost'); continue; }
      if (p.state === 'connecting' && now - p.joinedAt > ROOM.HELLO_WAIT) p.state = 'silent';
      if (p.mudNext) this.applyMud(p, now);
      if (p.infoNext && p.bInfo.take(now)) this.applyInfo(p, p.infoNext);
    }
    if (now - this.lastPing > ROOM.PING_EVERY) {
      this.lastPing = now;
      for (const p of this.peers.values()) {
        if (p.pinging || p.state === 'version') continue;
        p.pinging = true;
        Promise.resolve().then(() => this.t.ping(p.id)).then((ms) => { if (Number.isFinite(ms)) { p.ping = Math.max(0, Math.round(ms)); p.lastSeen = this.now(); } }).catch(() => {}).finally(() => { p.pinging = false; });
      }
    }
  }

  async leave() {
    if (this.left) return;
    try { this.t.sendMsg({ t: 'bye' }); } catch { /* closing anyway */ }
    this.left = true;
    for (const id of [...this.peers.keys()]) this.peerLeave(id, 'left');
    try { await this.t.leave(); } catch { /* already closed */ }
  }
}
