// A multiplayer session in the game: joins a room, sends the local truck 20 times a second, draws the
// other players' trucks, runs the player-to-player winch line, announces run times and keeps the
// session's best list, and owns the Multiplayer panel. Loaded only when the player opens the
// Multiplayer menu or arrives with ?room= (src/net/entry.js imports it on demand), so none of this,
// nor the networking library, runs in a single-player game.
//
// The local truck's physics is never driven from here except through the winch line the local player
// accepted (src/net/tow.js), capped at the other rig's rated pull.
import { createTransport } from './transport.js';
import { Room } from './room.js';
import { newSnap, encodeState, STATE_BYTES_HOOKED, F, cleanName, parseRoomCode, newRoomCode, mudWire } from './protocol.js';
import { newSample } from './interp.js';
import { sampleTruck, pointOn } from './sample.js';
import { TowLink, movingAnchor, setAnchor, hookLocal, nearEnd, ratedPull, rigMass, TOW, AskGate } from './tow.js';
import { winchSpec } from '../winch/winch.js';
import { RemoteTruck, RopeLine, PLAYER_COLORS, newFrustum, viewFrustum } from './remote_view.js';
import { NetUi } from './ui.js';
import { VEHICLES } from '../specs.js';
import { applyBuild, sanitizeBuild } from '../garage.js';
import { TRAILS } from '../terrain.js';
import { PEER_MARKS } from '../hud/mapview.js';

const NAME_KEY = 'lowrange.net.name';
const ROOM_KEY = 'lowrange.net.room';        // sessionStorage: stay in the room across a map switch (page reload) in this tab
const SEND_EVERY = 0.05;                     // s: 20 Hz
const BEAM_EVERY = 250;                       // ms between 'beam' messages at most ([daynight]; the newest state goes out after)
const MUD_EVERY = 500, MUD_FAST = 100;       // ms between mud messages: 2 Hz while it changes; a wash / respawn goes out at once
const WEB_URL = 'https://lowrange.vercel.app/'; // invite links from the desktop app point at the web build
const fmtTime = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const IDS = new Set(VEHICLES.map((v) => v.id));

function loadName() {
  let n = '';
  try { n = localStorage.getItem(NAME_KEY) || ''; } catch { /* storage blocked */ }
  return cleanName(n || `Driver ${100 + Math.floor(Math.random() * 900)}`);
}

export function createSession(ctx) {
  // ctx: { game, courses, toast, scene, camera, getCar, getInput, isDriving, mapId, maps, winch, noOutline, getMud }
  const mapName = (id) => ctx.maps.find((m) => m.id === id)?.name ?? id;
  const S = {
    name: loadName(), code: null, room: null, transport: null, busy: false, status: '', error: '', copied: false,
    remotes: new Map(), colors: new Map(), nextColor: 0, bests: new Map(),
    sendAcc: 0, seq: 0, cfg: 0, carKey: '', snap: newSnap(), buf: new Uint8Array(STATE_BYTES_HOOKED),
    ask: null, line: null, req: null, gate: new AskGate(), tow: null, uiT: 0, healthAt: 0, watch: null, frustum: newFrustum(),
    mudRaw: { body: 0, tyre: 0, dry: 0 }, mudQ: { b: 0, w: 0, d: 0 }, mudSent: { b: 0, w: 0, d: 0 }, mudAt: -1e9, hiSent: false, hiAt: -1e9,
  };

  // ---------------- the local truck's look, as sent
  function myCar() {
    const car = ctx.getCar();
    if (!car) return null;
    const s = car.spec, b = s.build || {};
    const key = s.id + JSON.stringify([b.tyreSize, b.lift, b.travel, b.paint, b.rim, !!b.studs]);
    if (key !== S.carKey) { S.carKey = key; S.cfg = (S.cfg + 1) & 255; }
    return { id: s.id, cfg: S.cfg, tyreSize: b.tyreSize | 0, lift: b.lift | 0, travel: b.travel === 'long' ? 'long' : 'stock', paint: b.paint ?? null, rim: b.rim ?? null, ...(b.studs ? { studs: true } : {}) }; // [snow] studs: sent only when fitted (an older client drops the field and draws plain tyres)
  }
  // the local truck's mud as drawn (main.js getMud), in the wire form (hello / info carry the current levels)
  function myMud() {
    const r = ctx.getMud?.(S.mudRaw);
    return r ? mudWire(r.body, r.tyre, r.dry, S.mudQ) : null;
  }
  // [daynight] the local headlights on high beam
  function myHi() { const inp = ctx.getInput?.(); return !!inp && (inp.lights | 0) === 2; }
  function me() {
    const q = myMud();
    // hi: hello / info carry the beam as it is now (S.hiSent is left alone: a 'beam' still goes out to the others)
    return { name: S.name, map: ctx.mapId, car: myCar(), run: '', mud: q ? { b: q.b, w: q.w, d: q.d } : undefined, hi: myHi() };
  }
  // [daynight] per frame: a 'beam' message when the local beam goes to or off high, at most 4 a second
  function sendBeam(room, now) {
    const hi = myHi();
    if (hi === S.hiSent || now - S.hiAt < BEAM_EVERY) return;
    S.hiSent = hi; S.hiAt = now;
    room.send({ t: 'beam', hi });
  }
  // per frame: a 'mud' message when the levels changed (by a whole percent), at most 2 a second, or
  // within 0.1 s when the truck was cleaned (a wash, a respawn, a new truck)
  function sendMud(room, now) {
    const q = myMud(), s = S.mudSent;
    if (!q || (q.b === s.b && q.w === s.w && q.d === s.d)) return;
    const big = q.b < s.b - 10 || q.w < s.w - 10 || (q.b === 0 && s.b > 0) || (q.w === 0 && s.w > 0);
    if (now - S.mudAt < (big ? MUD_FAST : MUD_EVERY)) return;
    s.b = q.b; s.w = q.w; s.d = q.d; S.mudAt = now;
    room.send({ t: 'mud', b: q.b, w: q.w, d: q.d });
  }
  // a peer's rig as we draw it: its id from our list, its look through the garage's own checks
  function specOf(car) {
    const base = VEHICLES.find((v) => v.id === car.id);
    if (!base) return null;
    return applyBuild(base, sanitizeBuild(base, { tyreSize: car.tyreSize, lift: car.lift, travel: car.travel, paint: car.paint, rim: car.rim, studs: car.studs === true }));
  }
  function colorOf(id) { if (!S.colors.has(id)) S.colors.set(id, PLAYER_COLORS[S.nextColor++ % PLAYER_COLORS.length]); return S.colors.get(id); }

  // ---------------- ui
  const ui = new NetUi({
    create: () => join(newRoomCode(), true),
    join: (raw) => { const c = parseRoomCode(raw); if (!c) { S.error = 'A room code is 6 letters and digits, like K7PQ2M.'; ui.render(); return; } join(c, false); },
    leave: () => leave(true),
    setName: (n) => { S.name = cleanName(n); try { localStorage.setItem(NAME_KEY, S.name); } catch { /* session only */ } S.room?.broadcastInfo(); ui.render(); },
    copyInvite,
    switchMap: (id) => switchMap(id),
    state: () => uiState(),
  });
  function uiState() {
    const players = [];
    for (const p of S.room?.peers.values() ?? []) {
      let where = '';
      if (p.state === 'connecting') where = 'connecting';
      else if (p.state === 'silent') where = 'not answering';
      else if (p.state === 'version') where = 'other game version';
      else if (p.map && p.map !== ctx.mapId) where = `on ${mapName(p.map)}`;
      else where = mapName(ctx.mapId);
      players.push({ name: p.name || 'Joining...', where, ping: p.ping, color: colorOf(p.id), otherMap: p.state === 'ok' && p.map && p.map !== ctx.mapId ? p.map : null, otherMapName: p.map ? mapName(p.map) : '' });
    }
    const bests = [...S.bests.values()].sort((a, b) => a.trail.localeCompare(b.trail)).map((b) => ({ trail: b.map === ctx.mapId ? b.trail : `${b.trail} (${mapName(b.map)})`, who: b.who, time: fmtTime(b.time) + (b.assisted ? ' W' : '') }));
    return { name: S.name, code: S.code, offer: S.code ? null : S.offer, busy: S.busy, status: S.status, error: S.error, copied: S.copied, players, bests, mapName: mapName(ctx.mapId) };
  }
  const note = (t, secs) => ui.note(t, secs);

  // ---------------- join / leave
  async function join(code, created) {
    if (S.busy) return;
    if (S.room) await leave(false);
    S.offer = null;
    S.busy = true; S.error = ''; S.status = created ? 'Opening a room...' : `Joining room ${code}...`; ui.render();
    try {
      await window.lowrange?.enableNetwork?.(); // desktop app: the shell lets the signalling connections out only after this
      const kind = new URLSearchParams(location.search).get('net') === 'loop' ? 'loop' : 'p2p';
      const t = await createTransport(kind, { roomId: 'room-' + code, password: 'lowrange-' + code, onError });
      S.transport = t; S.code = code;
      S.room = new Room({ transport: t, me, ids: IDS, on: { join: onJoin, leave: onLeave, info: onInfo, run: onRun, tow: onTow, line: () => {}, mud: onMud, beam: onBeam, full: onFull } });
      S.room.start();
      S.healthAt = performance.now() + 9000;
      S.status = 'In the room. Waiting for players: send them the code or the invite link.';
      try { sessionStorage.setItem(ROOM_KEY, code); } catch { /* no session storage */ }
      setRoomParam(code);
      if (ctx.winch?.ctl?.finder) ctx.winch.ctl.finder.dynamic = () => dynamicAnchors();
      addEventListener('keydown', onKey);
      addEventListener('pagehide', onPageHide);
      note(`Room ${code}: ${created ? 'created' : 'joined'}`);
    } catch (e) {
      S.error = `Could not open the room: ${String(e?.message || e).slice(0, 120)}`;
      S.room = null; S.transport = null; S.code = null;
      await window.lowrange?.disableNetwork?.();
    }
    S.busy = false; ui.render();
  }
  async function leave(user) {
    const room = S.room;
    if (!room) return;
    dropTow(null, true); unhookMine(true);
    S.room = null; S.code = null; S.transport = null;
    for (const R of S.remotes.values()) disposeRemote(R);
    S.remotes.clear();
    PEER_MARKS.length = 0;
    if (ctx.winch?.ctl?.finder) ctx.winch.ctl.finder.dynamic = null;
    removeEventListener('keydown', onKey);
    removeEventListener('pagehide', onPageHide);
    ui.setPrompt(null);
    S.req = null; S.ask = null; S.status = ''; S.error = ''; S.copied = false;
    if (user) { try { sessionStorage.removeItem(ROOM_KEY); } catch { /* no session storage */ } setRoomParam(null); }
    await room.leave();
    await window.lowrange?.disableNetwork?.(); // desktop app: nothing may leave the machine again
    if (user) note('Left the room');
    ui.render();
  }
  function onPageHide() { S.room?.leave(); }
  function setRoomParam(code) {
    const q = new URLSearchParams(location.search);
    if (code) q.set('room', code); else q.delete('room');
    const s = q.toString();
    history.replaceState(null, '', s ? '?' + s : location.pathname);
  }
  function inviteUrl() {
    const base = window.lowrange?.isDesktop ? WEB_URL : location.origin + location.pathname;
    return `${base}?map=${encodeURIComponent(ctx.mapId)}&room=${encodeURIComponent(S.code)}`;
  }
  async function copyInvite() {
    if (!S.code) return;
    const url = inviteUrl();
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { /* no permission (desktop shell): fall back */ }
    if (!ok) {
      const ta = document.createElement('textarea'); ta.value = url; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    S.copied = ok; S.status = ok ? 'Invite link copied.' : `Copy this link: ${url}`;
    ui.render();
    setTimeout(() => { S.copied = false; ui.render(); }, 2500);
  }
  function switchMap(id) {
    if (!ctx.maps.some((m) => m.id === id) || !S.code) return;
    const car = ctx.getCar(), i = Math.max(0, VEHICLES.findIndex((v) => v.id === car?.spec.id));
    try { sessionStorage.setItem(ROOM_KEY, S.code); } catch { /* the link carries it */ }
    location.search = new URLSearchParams({ map: id, car: String(i), go: '1', room: S.code }).toString();
  }

  // ---------------- room events
  function onError(e) {
    if (e.code === 'peer-connect-failed') {
      S.error = 'Could not connect to a player. Both of you may be behind a strict NAT or firewall: there is no relay server for that case. A different network (a phone hotspot) often works.';
      note('A player could not connect (strict NAT / firewall)', 6);
    } else if (e.code === 'relay-failed') {
      S.error = 'Could not reach the public signalling relays. Check the internet connection, or a firewall blocking secure WebSockets.';
    } else if (e.code === 'room-full') { S.error = 'That room is full (8 players).'; }
    ui.render();
  }
  function onFull() { S.error = 'That room is full (8 players).'; note('The room is full', 5); leave(true); }
  function onJoin() { ui.render(); }
  function onInfo(p, ch) {
    if (ch?.first) note(`${p.name} joined${p.map && p.map !== ctx.mapId ? ` (on ${mapName(p.map)})` : ''}`);
    if (p.state === 'version' && !p.warned) { p.warned = true; note('A player is on another game version: reload both games to update', 6); }
    const R = S.remotes.get(p.id);
    if (R && ch?.carChanged) { disposeView(R); }
    if (R?.view) { R.view.setName(p.name); R.view.setMud(p.mud); R.view.hi = !!p.hi; }
    ui.render();
  }
  function onMud(p) { S.remotes.get(p.id)?.view?.setMud(p.mud); }
  function onBeam(p) { const v = S.remotes.get(p.id)?.view; if (v) v.hi = p.hi; } // [daynight]
  function onLeave(p, why) {
    if (p.name) note(`${p.name} ${why === 'lost' ? 'lost connection' : why === 'ignored' ? 'was ignored (flooding)' : why === 'full' ? 'could not join (room full)' : 'left'}`);
    if (S.tow?.id === p.id) dropTow(null, true);
    if (S.line?.id === p.id) unhookMine(true);
    if (S.req?.id === p.id) { S.req = null; ui.setPrompt(null); }
    if (S.ask?.id === p.id) S.ask = null;
    const R = S.remotes.get(p.id);
    if (R) { disposeRemote(R); S.remotes.delete(p.id); }
    ui.render();
  }
  function onRun(p, m) {
    note(`${p.name} finished ${m.trail} in ${fmtTime(m.time)}${m.assisted ? ', winch assisted' : ''}`, 6);
    addBest(m.map ?? p.map ?? ctx.mapId, m.trail, p.name, m.time, m.assisted);
  }
  function addBest(map, trail, who, time, assisted) {
    const k = map + '|' + trail;
    const b = S.bests.get(k);
    if (S.bests.size > 64 && !b) return;
    if (!b || (b.assisted && !assisted) || (b.assisted === assisted && time < b.time)) S.bests.set(k, { map, trail, who, time, assisted });
    ui.render();
  }

  // ---------------- remote trucks
  function remoteOf(p) {
    let R = S.remotes.get(p.id);
    if (!R) {
      R = { id: p.id, view: null, carKey: '', sample: newSample(), phys: newSample(), rope: null, shown: false, P: { x: 0, y: 0, z: 0 }, V: { x: 0, y: 0, z: 0 }, Q: { x: 0, y: 0, z: 0 } };
      R.anc = movingAnchor();
      R.rec = { kind: 'truck', label: 'Truck', x: 0, z: 0, ground: 0, r: 1.6, h: 0.5, peer: p.id, request: (c) => askTow(p.id, c), attach: (Fp) => attachTo(p.id, Fp) };
      S.remotes.set(p.id, R);
    }
    return R;
  }
  function disposeView(R) { if (R.view) { R.view.dispose(); R.view = null; R.carKey = ''; } }
  function disposeRemote(R) { disposeView(R); if (R.rope) { R.rope.dispose(); R.rope = null; } }
  function updateRemote(p, now, dt) {
    const R = remoteOf(p);
    const here = p.state === 'ok' && p.map === ctx.mapId && !!p.car;
    if (!here) { if (R.view) disposeView(R); R.shown = false; return; }
    const key = JSON.stringify(p.car);
    if (R.carKey !== key) {
      disposeView(R);
      const spec = specOf(p.car);
      if (!spec) { R.shown = false; return; }
      R.spec = spec; R.carKey = key;
      R.view = new RemoteTruck(ctx.scene, spec, { noOutline: ctx.noOutline, color: colorOf(p.id) });
      R.view.setName(p.name);
      R.view.hi = !!p.hi; // [daynight] high beam as last told
      R.view.setMud(p.mud, true); // a truck drawn for the first time (a late join, a new rig) shows its mud as it is
      R.fl = hookLocal(spec, 'front');
      R.rl = winchSpec(spec, rigMass(spec), 'rear')?.fl ?? R.fl; // [winch] its rear winch's fairlead (a line with the REAR flag)
      p.buf.radius = spec.tire.radius;
    }
    R.rec.label = `${p.name}'s truck`;
    const ok = p.buf.sample(now, R.sample) && R.sample.stale < 8000;
    R.shown = ok;
    R.view.setVisible(ok);
    if (!ok) return;
    R.view.update(R.sample, ctx.camera, S.frustum, dt);
    R.rec.x = R.sample.p.x; R.rec.z = R.sample.p.z; R.rec.ground = R.sample.p.y - 0.9;
    p.buf.predict(now, Math.min(300, (p.ping ?? 100) / 2), R.phys);
  }
  const dynList = [];
  function dynamicAnchors() {
    dynList.length = 0;
    // [winch] from our rear winch only a player whose game reads the REAR flag: an older one would pull its
    // truck towards our front fairlead, the far end of our truck from the line
    const rear = ctx.winch?.ctl?.w?.ws.end === 'rear';
    for (const R of S.remotes.values()) { const p = S.room?.peers.get(R.id); if (R.shown && R.view && p?.state === 'ok' && (!rear || p.rear)) dynList.push(R.rec); }
    return dynList;
  }

  // ---------------- the winch line between two players
  function attachTo(id, Fp) {
    const R = S.remotes.get(id);
    if (!R || !R.spec) return R?.anc ?? movingAnchor();
    const end = nearEnd(R.spec, R.phys.p, R.phys.q, Fp);
    R.anc.end = end;
    pointOn(R.phys, hookLocal(R.spec, end), R.P, R.V);
    setAnchor(R.anc, R.P, R.V, true);
    return R.anc;
  }
  function askTow(id, c) {
    const p = S.room?.peers.get(id), R = S.remotes.get(id);
    if (!p || !R) return;
    if (S.ask && performance.now() < S.ask.until) { ctx.toast(`Waiting for ${S.room.peers.get(S.ask.id)?.name ?? 'the other player'} to answer`, 2); return; }
    const end = c?.A?.end ?? R.anc.end ?? 'front';
    S.ask = { id, end, until: performance.now() + 20000 };
    S.room.send({ t: 'tow', op: 'ask', end }, id);
    ctx.toast(`Asked ${p.name} to take your line. They press Enter to accept`, 3);
  }
  function onTow(p, m) {
    const now = performance.now();
    switch (m.op) {
      case 'ask': { // someone wants to winch us (AskGate: a repeat changes nothing, a player just turned down hears no)
        const v = S.gate.offer(p.id, now, S.req, !!S.tow || !ctx.isDriving());
        if (v === 'same') return;
        if (v === 'no') { S.room.send({ t: 'tow', op: 'no' }, p.id); return; }
        S.req = { id: p.id, end: m.end, until: now + 15000, at: now, name: p.name };
        ui.setPrompt(`${p.name} wants to winch your truck: Enter accepts, L says no`);
        note(`${p.name} wants to hook a winch line to your truck`, 5);
        return;
      }
      case 'cancel': if (S.req?.id === p.id) { S.req = null; ui.setPrompt(null); } return;
      case 'ok': { // they accepted: hook up
        if (!S.ask || S.ask.id !== p.id) return;
        S.ask = null;
        const w = ctx.winch?.ctl?.w, R = S.remotes.get(p.id);
        if (!w || w.hooked || !R?.shown) { S.room.send({ t: 'tow', op: 'unhook' }, p.id); return; }
        attachTo(p.id, w.fairlead());
        w.hook(R.anc);
        ctx.winch.ctl.aiming = false; ctx.winch.ctl.cands = []; ctx.winch.ctl.latch = 0;
        S.line = { id: p.id, end: R.anc.end };
        S.room.send({ t: 'tow', op: 'hooked', end: R.anc.end, cap: w.ws.pull }, p.id);
        S.room.send({ t: 'line', target: p.id, end: R.anc.end });
        ctx.toast(`Hooked to ${p.name}'s truck. Hold U to winch in, O to pay out, L to unhook`, 3);
        return;
      }
      case 'no': if (S.ask?.id === p.id) { S.ask = null; ctx.toast(`${p.name} did not take the line`, 2.5); } return;
      case 'hooked': if (S.tow?.id === p.id) S.tow.cap = Math.min(S.tow.capMax, m.cap || S.tow.capMax); return;
      case 'unhook': if (S.tow?.id === p.id) dropTow(`${p.name} unhooked the line`); return;
      case 'release': if (S.line?.id === p.id) { unhookMine(false); ctx.toast(`${p.name} let go of your line`, 2.5); } return;
    }
  }
  function acceptTow() {
    const r = S.req, car = ctx.getCar(), p = S.room?.peers.get(r?.id), R = S.remotes.get(r?.id);
    S.req = null;
    if (!r || !car || !p || !R?.spec) { ui.setPrompt(null); return; }
    const capMax = ratedPull(R.spec);
    const link = new TowLink(car, r.end, capMax);
    car.tow = link;
    S.tow = { id: r.id, link, car, capMax, cap: capMax, name: p.name };
    S.room.send({ t: 'tow', op: 'ok' }, r.id);
    ui.setPrompt(`On ${p.name}'s winch line: L lets go`);
  }
  // we stop being pulled (L, a respawn, they left / unhooked); tell them unless they did it
  function dropTow(msg, quiet = false) {
    const t = S.tow;
    if (!t) return;
    S.tow = null;
    if (t.car.tow === t.link) delete t.car.tow;
    if (!quiet || msg === null) { /* fallthrough */ }
    if (msg) ctx.toast(msg, 2.5);
    ui.setPrompt(null);
  }
  function releaseTow() { const t = S.tow; if (!t) return; S.room?.send({ t: 'tow', op: 'release' }, t.id); dropTow('Let go of the line', false); }
  // our own winch let go of another player's truck
  function unhookMine(sendIt) {
    const l = S.line;
    if (!l) return;
    S.line = null;
    const ctl = ctx.winch?.ctl, R = S.remotes.get(l.id);
    if (ctl?.w?.hooked && R && ctl.w.anchor === R.anc) ctl.unhook();
    if (sendIt !== false) S.room?.send({ t: 'tow', op: 'unhook' }, l.id);
    S.room?.send({ t: 'line', target: null });
  }
  function onKey(e) {
    if (!ctx.isDriving() || e.repeat) return;
    // Enter accepts only a prompt that has been up a moment, and not an Enter the spawn list already took (AskGate)
    if (e.code === 'Enter' && S.req) { if (S.gate.canAccept(S.req, performance.now(), e)) { e.preventDefault(); acceptTow(); } return; }
    if (e.code === 'KeyL' && S.req) { S.room?.send({ t: 'tow', op: 'no' }, S.req.id); S.gate.refused(S.req.id, performance.now()); S.req = null; ui.setPrompt(null); return; }
    if (e.code === 'KeyL' && S.tow) releaseTow();
  }
  function updateLines(now, dt) {
    const car = ctx.getCar();
    // we are pulling someone
    if (S.line) {
      const w = ctx.winch?.ctl?.w, R = S.remotes.get(S.line.id);
      if (!w || !w.hooked || !R || w.anchor !== R.anc) unhookMine(true); // L, a respawn, a new truck
      else {
        pointOn(R.phys, hookLocal(R.spec, S.line.end), R.P, R.V);
        setAnchor(R.anc, R.P, R.V, R.shown && R.phys.stale < TOW.STALE, dt);
        const F0 = w.fairlead();
        if (Math.hypot(R.P.x - F0.x, R.P.y - F0.y, R.P.z - F0.z) > w.L + TOW.BREAK) { unhookMine(true); ctx.toast('The line came off', 2); }
      }
    }
    // someone is pulling us
    if (S.tow) {
      const t = S.tow, p = S.room?.peers.get(t.id), R = S.remotes.get(t.id);
      if (!p || !R) dropTow('The line came off');
      else if (car !== t.car) { S.room.send({ t: 'tow', op: 'release' }, t.id); dropTow(null); }
      else {
        const hooked = (R.phys.flags & F.HOOKED) && p.line?.target === S.room.selfId;
        pointOn(R.phys, (R.phys.flags & F.REAR) ? R.rl : R.fl, R.P, R.V); // [winch] their rear winch: the line runs to its fairlead
        t.link.setTarget(R.P, R.V, R.phys.line, R.phys.lineRate, t.cap, !!hooked && R.shown && R.phys.stale < TOW.STALE, dt);
        if (t.link.broken()) releaseTow();
      }
    }
    if (S.req && now > S.req.until) { S.room?.send({ t: 'tow', op: 'no' }, S.req.id); S.gate.refused(S.req.id, now); S.req = null; ui.setPrompt(null); }
    if (S.ask && now > S.ask.until) { S.ask = null; }
    // draw other players' lines (our own winch line is drawn by the winch view)
    for (const R of S.remotes.values()) {
      const p = S.room?.peers.get(R.id);
      let a = null, b = null;
      if (p && R.shown && (R.sample.flags & F.HOOKED)) {
        a = pointOn(R.sample, (R.sample.flags & F.REAR) ? R.rl : R.fl, R.Q); // [winch] from the rear winch when the flag says so
        const tg = p.line?.target;
        if (tg && tg === S.room.selfId) b = S.tow?.id === R.id ? S.tow.link.point() : null;
        else if (tg) { const T = S.remotes.get(tg); b = T?.shown ? pointOn(T.sample, hookLocal(T.spec, p.line.end), T.P) : null; }
        else b = R.sample.anchor;
      }
      if (a && b && !R.rope) R.rope = new RopeLine(ctx.scene, ctx.noOutline);
      R.rope?.set(a, b);
    }
  }

  // ---------------- run results: watched, not hooked into the game's run code
  function watchRuns() {
    // gate trails: main.js records each finish as game.finished { trail, t, assisted, n }
    const g = ctx.game, W = S.watch || (S.watch = { fin: g.finished?.n ?? 0, done: new Map(), lap: 0, raceA: false });
    const f = g.finished;
    if (f && f.n !== W.fin) {
      W.fin = f.n;
      if (TRAILS[f.trail]) announce(TRAILS[f.trail].name, f.t, f.assisted);
    }
    if (ctx.courses) for (const c of ctx.courses.all) {
      const was = W.done.get(c) ?? c.done;
      if (c.done && !was && c.clean) announce(c.trail.name, c.t, !!c.assisted);
      W.done.set(c, c.done);
    }
    const race = ctx.getRace?.();
    if (race) {
      if (race.lap > W.lap && W.lap > 0 && race.last) announce('Race lap', race.last, W.raceA);
      W.lap = race.lap; W.raceA = !!race.assisted;
    }
  }
  function announce(trail, time, assisted) {
    if (!(time > 0)) return;
    S.room?.send({ t: 'run', trail, time, assisted, map: ctx.mapId });
    addBest(ctx.mapId, trail, S.name, time, assisted);
    note(`You finished ${trail} in ${fmtTime(time)}`, 5);
  }

  // ---------------- per frame (main.js calls it before the render)
  function frame(dt) {
    const room = S.room;
    if (!room) { if (ui.isOpen && (S.uiT += dt) > 1) { S.uiT = 0; ui.render(); } return; }
    const now = performance.now();
    room.tick();
    const car = ctx.getCar();
    if (car && (S.sendAcc += dt) >= SEND_EVERY) {
      S.sendAcc = Math.min(S.sendAcc - SEND_EVERY, SEND_EVERY);
      const inp = ctx.getInput(), d = car.dt, w = ctx.winch?.ctl?.w;
      const line = w?.hooked && w.anchor ? (S.lineX || (S.lineX = { anchor: null, L: 0, taut: false, rear: false })) : null;
      if (line) { line.anchor = w.anchor; line.L = w.L; line.taut = w.taut; line.rear = w.ws.end === 'rear'; }
      const n = encodeState(sampleTruck(car, S.snap, {
        cfg: S.cfg, seq: S.seq++, time: now, brake: inp && (inp.brake > 0.05 || inp.handbrake), reverse: d.gear < 0 && d.running && !d.dead,
        running: d.running, inRun: !!ctx.game.active, line, lights: inp ? inp.lights | 0 : 0, // [daynight]
      }), S.buf);
      room.sendState(S.buf.slice(0, n));
    }
    myCar(); // notices a rig / look change
    if (S.lastCfg !== S.cfg) { S.lastCfg = S.cfg; room.broadcastInfo(); }
    else { sendMud(room, now); sendBeam(room, now); }
    PEER_MARKS.length = 0;
    viewFrustum(ctx.camera, S.frustum);
    for (const p of room.peers.values()) {
      updateRemote(p, now, dt);
      const R = S.remotes.get(p.id);
      if (R?.shown) PEER_MARKS.push({ x: R.sample.p.x, z: R.sample.p.z, color: colorOf(p.id) });
    }
    updateLines(now, dt);
    watchRuns();
    if (now > S.healthAt && S.healthAt) {
      S.healthAt = 0;
      const h = S.transport?.health?.();
      if (h && h.relays === 0 && !room.peers.size) { S.error = 'Could not reach any public signalling relay. Check the internet connection, or a firewall blocking secure WebSockets.'; note('No signalling relay reachable', 6); }
    }
    if (ui.isOpen && (S.uiT += dt) > 1) { S.uiT = 0; ui.render(); }
  }

  return {
    frame, open: () => ui.open(),
    // an invite link: the panel opens with the code, and nothing connects until the player presses Join
    offer: (c) => { const k = parseRoomCode(c); if (!k || S.room) return; S.offer = k; ui.codeDraft = k; ui.open(); },
    join: (c) => { const k = parseRoomCode(c); return k ? join(k, false) : Promise.resolve(); }, leave: () => leave(true), get state() { return uiState(); },
    // tests / console
    debug: () => ({ S, ui, remotes: S.remotes, ctx }),
  };
}
