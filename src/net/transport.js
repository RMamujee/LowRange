// Transports: how the room's messages get between browsers. The rest of src/net/ only sees this
// interface, so the signalling strategy is swapped here and nowhere else:
//
//   const t = await createTransport(kind, { roomId, password, onError })
//   t.selfId                          this browser's id in the room
//   t.onPeerJoin(fn(peerId)) / t.onPeerLeave(fn(peerId))
//   t.onState(fn(bytes, peerId))      the high-rate binary truck snapshot
//   t.onMsg(fn(obj, peerId))          room messages (small JSON objects)
//   t.sendState(bytes, peerId?)       to one peer, or to all
//   t.sendMsg(obj, peerId?)
//   t.ping(peerId) -> Promise<ms>
//   t.health() -> { relays: open signalling connections, or -1 when not applicable }
//   t.leave() -> Promise
//
// 'p2p' (default): WebRTC data channels with Trystero's Nostr strategy: the offer / answer goes over
// public Nostr relays (the eight in electron/relays.json, all at once, end-to-end encrypted with the room code as the password), then
// browsers talk directly. No server of our own, no account, no cost. Trystero opens one reliable,
// ordered data channel per peer (it has no unreliable option), so the 20 Hz snapshot rides on it too.
// Public STUN servers find each browser's public address; there is no TURN relay (none is free), so
// two players both behind strict NAT can't connect: Trystero reports 'peer-connect-failed' and the
// menu says so.
//
// 'loop': a BroadcastChannel between tabs of one browser profile, for tests and offline debugging
// (?net=loop), optionally with artificial delay / jitter / loss (?netlag=150&netjit=40&netloss=0.05).
// Same interface and the same message checks downstream.
import { APP_ID, MAX_PEERS } from './protocol.js';
import RELAY_LIST from '../../electron/relays.json' with { type: 'json' };

// free public STUN (address discovery only; nothing is relayed through them)
export const ICE = [
  { urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.nextcloud.com:443' },
];
// The signalling relays: exactly these, all at once (Trystero's own default list is never contacted). One
// list in electron/relays.json, also what the desktop shell allows and puts in its CSP.
export const RELAYS = Object.freeze(RELAY_LIST.relays.map((h) => `wss://${h}`));
export const MAX_RECEIVE = 64 * 1024; // bytes a peer may push at us in one message (Trystero enforces it)

export async function createTransport(kind, o) {
  return kind === 'loop' ? loopTransport(o) : trysteroTransport(o);
}

async function trysteroTransport({ roomId, password, onError }) {
  const { joinRoom, getRelaySockets } = await import('trystero'); // the Nostr strategy (package 'trystero' = @trystero-p2p/nostr)
  const room = joinRoom({
    appId: APP_ID, password, identity: 'none', maxUsers: MAX_PEERS + 1, maxReceiveBytes: MAX_RECEIVE,
    rtcConfig: { iceServers: ICE }, relayConfig: { urls: [...RELAYS], warnOnRelayFailure: false },
  }, roomId);
  room.onError?.((e) => onError?.({ code: String(e?.code ?? 'error'), message: String(e?.message ?? '').slice(0, 200), peerId: e?.peerId }));
  await room.ready;
  const self = await room.getSelf();
  const state = room.makeAction('s'), msg = room.makeAction('m');
  return {
    kind: 'p2p', selfId: self.peerId,
    onPeerJoin: (fn) => room.onPeerJoin((e) => fn(e.peerId)),
    onPeerLeave: (fn) => room.onPeerLeave((e) => fn(e.peerId)),
    // handlers get (payload, { peerId, userId, ... })
    onState: (fn) => state.onMessage((data, from) => fn(data, typeof from === 'string' ? from : from?.peerId)),
    onMsg: (fn) => msg.onMessage((data, from) => fn(data, typeof from === 'string' ? from : from?.peerId)),
    sendState: (bytes, peerId) => state.send(bytes, peerId ? { target: peerId } : {}).catch(() => {}),
    sendMsg: (obj, peerId) => msg.send(obj, peerId ? { target: peerId } : {}).catch(() => {}),
    ping: (peerId) => room.ping(peerId),
    health: () => { try { return { relays: Object.values(getRelaySockets()).filter((s) => s && s.readyState === 1).length }; } catch { return { relays: -1 }; } },
    leave: () => room.leave(),
  };
}

function loopTransport({ roomId }) {
  const q = new URLSearchParams(location.search);
  const lag = Math.max(0, +q.get('netlag') || 0), jit = Math.max(0, +q.get('netjit') || 0), loss = Math.min(0.9, Math.max(0, +q.get('netloss') || 0));
  const id = 'L' + Math.random().toString(36).slice(2, 12);
  const ch = new BroadcastChannel('lowrange-net-' + roomId);
  const h = { join: [], leave: [], state: [], msg: [] };
  const peers = new Set();
  const timers = new Set();
  let open = true;
  const post = (m) => { if (open) ch.postMessage({ ...m, from: id }); };
  const later = (fn) => {
    if (loss && Math.random() < loss) return;
    const d = lag + (Math.random() * 2 - 1) * jit;
    if (d <= 0) { fn(); return; }
    const t = setTimeout(() => { timers.delete(t); fn(); }, d); timers.add(t);
  };
  const pings = new Map();
  ch.onmessage = (e) => {
    const m = e.data;
    if (!open || !m || typeof m !== 'object' || m.from === id || typeof m.from !== 'string') return;
    if (m.to && m.to !== id) return;
    const from = m.from;
    if (m.k === 'hi' || m.k === 'here') {
      if (m.k === 'hi') post({ k: 'here', to: from });
      if (!peers.has(from)) { peers.add(from); h.join.forEach((f) => f(from)); }
      return;
    }
    if (!peers.has(from)) return;
    if (m.k === 'bye') { peers.delete(from); h.leave.forEach((f) => f(from)); return; }
    if (m.k === 'ping') { later(() => post({ k: 'pong', to: from, n: m.n })); return; }
    if (m.k === 'pong') { const p = pings.get(m.n); if (p) { pings.delete(m.n); p(); } return; }
    later(() => { if (!open || !peers.has(from)) return; (m.k === 's' ? h.state : h.msg).forEach((f) => f(m.d, from)); });
  };
  const bye = () => post({ k: 'bye' });
  addEventListener('pagehide', bye);
  queueMicrotask(() => post({ k: 'hi' }));
  let pn = 0;
  return {
    kind: 'loop', selfId: id,
    onPeerJoin: (fn) => h.join.push(fn), onPeerLeave: (fn) => h.leave.push(fn),
    onState: (fn) => h.state.push(fn), onMsg: (fn) => h.msg.push(fn),
    sendState: (bytes, to) => later(() => post({ k: 's', d: bytes, to })),
    sendMsg: (obj, to) => later(() => post({ k: 'm', d: obj, to })),
    ping: (to) => new Promise((res, rej) => {
      const n = ++pn, t0 = performance.now();
      const tm = setTimeout(() => { pings.delete(n); rej(new Error('timeout')); }, 5000);
      pings.set(n, () => { clearTimeout(tm); res(performance.now() - t0); });
      later(() => post({ k: 'ping', to, n }));
    }),
    health: () => ({ relays: -1 }),
    leave: async () => { bye(); open = false; removeEventListener('pagehide', bye); for (const t of timers) clearTimeout(t); timers.clear(); ch.close(); peers.clear(); },
  };
}
