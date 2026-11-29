// Multiplayer in real browsers. Needs a dev server (npx vite --port <port>).
//   CHROME=<chrome.exe> PORT=<port> node test/net_browser.mjs          two pages over the loopback transport
//                                                                     (?net=loop: BroadcastChannel, same interface)
//   CHROME=<chrome.exe> PORT=<port> REAL=1 node test/net_browser.mjs   two separate browser contexts over the real
//                                                                     public signalling (Trystero / Nostr relays) and WebRTC
// Loop: A creates a room from the Multiplayer panel, B arrives with the invite link (?room=); both drive;
// each sees the other's truck where the other reports it, with the right name; A's trail finish is
// announced to B and lands in B's best list; A winches B in (B accepts with Enter); B leaves and its truck
// disappears from A; no console errors. LAG=150 JIT=40: the loop link delays and jitters every message.
// REAL: how long two contexts take to see each other, and the drawn-vs-reported error, honestly reported.
import { chromium } from 'playwright';

const PORT = process.env.PORT || 5213, REAL = process.env.REAL === '1';
const LAG = +(process.env.LAG || 0), JIT = +(process.env.JIT || 0);
const args = [...(process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader']), '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Two browser processes: a page that is not the front tab of its browser renders at a few frames a
// second (headless with the GPU), so each player gets its own browser. The loopback transport's
// BroadcastChannel is bridged between them through this script (a stand-in installed before the page
// loads; the game's transport code is unchanged).
const browserA = await chromium.launch({ executablePath: process.env.CHROME, args });
const browserB = await chromium.launch({ executablePath: process.env.CHROME, args });
const ctxA = await browserA.newContext({ viewport: { width: 960, height: 600 } });
const ctxB = await browserB.newContext({ viewport: { width: 960, height: 600 } });
const errors = { A: [], B: [] };
const watch = (page, tag) => {
  page.on('pageerror', (e) => errors[tag].push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors[tag].push(m.text()); });
};
const pages = [];
async function bridge(page) {
  if (REAL) return;
  pages.push(page);
  await page.exposeBinding('__bcSend', async (src, name, data) => {
    for (const p of pages) if (p !== page) p.evaluate(([n, d]) => window.__bcDeliver?.(n, d), [name, data]).catch(() => {});
  });
  await page.addInitScript(() => {
    const chans = [];
    const pack = (d) => (d && d.d instanceof Uint8Array ? { ...d, d: { u8: Array.from(d.d) } } : d);
    const unpack = (d) => (d && d.d && Array.isArray(d.d.u8) ? { ...d, d: new Uint8Array(d.d.u8) } : d);
    window.BroadcastChannel = class {
      constructor(name) { this.name = name; this.onmessage = null; this.closed = false; chans.push(this); }
      postMessage(d) { if (!this.closed) window.__bcSend(this.name, pack(d)); }
      close() { this.closed = true; }
    };
    window.__bcDeliver = (name, d) => { for (const c of chans) if (c.name === name && !c.closed && c.onmessage) c.onmessage({ data: unpack(d) }); };
  });
}
const net = REAL ? '' : `&net=loop${LAG ? `&netlag=${LAG}&netjit=${JIT}` : ''}`;
const A = await ctxA.newPage(); watch(A, 'A'); await bridge(A);
await A.addInitScript(() => localStorage.setItem('lowrange.net.name', 'Alice'));
await A.goto(`http://localhost:${PORT}/?map=park${net}`);
await A.waitForFunction(() => window.__game?.car && window.__net, null, { timeout: 120000 });
// A: Multiplayer button, create a room
await A.click('#netBtn');
await A.waitForSelector('#lrNet [data-act=create]', { timeout: 30000 });
await A.click('#lrNet [data-act=create]');
await A.waitForFunction(() => window.__net.session?.state.code, null, { timeout: 60000 });
const code = await A.evaluate(() => window.__net.session.state.code);
check(/^[A-Z2-9]{6}$/.test(code), `A created room ${code}`);
const before = await A.evaluate(() => document.querySelector('#lrNet .soft')?.textContent);
check(/IP address/.test(before || ''), `the panel says players see each other's IP addresses ("${before}")`);
await A.keyboard.press('Escape');
// B: arrives with the invite link
const B = await ctxB.newPage(); watch(B, 'B'); await bridge(B);
await B.addInitScript(() => { if (!sessionStorage.getItem('nameSet')) { localStorage.setItem('lowrange.net.name', 'Bob'); sessionStorage.setItem('nameSet', '1'); } });
// count every outside connection the page opens (relay WebSockets, peer connections, loopback channels)
await B.addInitScript(() => {
  window.__conn = { ws: 0, pc: 0, bc: 0 };
  const W = window.WebSocket; window.WebSocket = class extends W { constructor(...a) { if (!/^wss?:\/\/localhost[:/]/.test(String(a[0]))) window.__conn.ws++; super(...a); } }; // (not the dev server's own reload socket)
  const P = window.RTCPeerConnection; if (P) window.RTCPeerConnection = class extends P { constructor(...a) { window.__conn.pc++; super(...a); } };
  const C = window.BroadcastChannel; window.BroadcastChannel = class extends C { constructor(...a) { if (String(a[0]).startsWith('lowrange-net')) window.__conn.bc++; super(...a); } };
});
const tJoin = Date.now();
// an invite link: the panel opens with the code; nothing connects before the player says so
await B.goto(`http://localhost:${PORT}/?map=park&room=${code}${net}`);
await B.waitForFunction(() => window.__game?.car && window.__net?.session && document.querySelector('#lrNet [data-act=join-offer]'), null, { timeout: 120000 });
await sleep(2500);
const pre = await B.evaluate(() => ({ conn: window.__conn, room: !!window.__net.session.debug().S.room, label: document.querySelector('#lrNet [data-act=join-offer]').textContent, ip: [...document.querySelectorAll('#lrNet p')].some((p) => /IP address/.test(p.textContent)), focused: document.activeElement?.dataset?.act }));
check(!pre.room && pre.conn.ws === 0 && pre.conn.pc === 0 && pre.conn.bc === 0, `invite link: no room, no relay or peer connection before the player agrees (${JSON.stringify(pre.conn)})`);
check(pre.label === `Join room ${code}` && pre.ip && pre.focused === 'join-offer', `the panel offers "${pre.label}" (focused: ${pre.focused}) and says players see each other's IP address`);
await B.keyboard.press('Enter'); // keyboard: the focused Join button
await B.waitForFunction(() => window.__net.session.state.code, null, { timeout: 60000 });
const tInRoom = Date.now(); // B in the room (signalling started)
await B.keyboard.press('Escape');
// both drive
for (const P of [A, B]) await P.evaluate(() => { document.getElementById('goBtn').click(); });
const seeEach = async () => {
  for (let i = 0; i < (REAL ? 240 : 60); i++) {
    const a = await A.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown));
    const b = await B.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown));
    if (a && b) return true;
    await sleep(500);
  }
  return false;
};
const saw = await seeEach();
const joinS = `${((Date.now() - tJoin) / 1000).toFixed(1)} s from B opening the link, ${((Date.now() - tInRoom) / 1000).toFixed(1)} s after B joined the room`;
check(saw, `each page draws the other's truck (${joinS}${REAL ? ', real signalling' : ''})`);
if (!saw) { console.log('A state', JSON.stringify(await A.evaluate(() => window.__net.session.state))); console.log('B state', JSON.stringify(await B.evaluate(() => window.__net.session.state))); }
if (saw) {
  // names
  const names = await A.evaluate(() => [...window.__net.session.debug().remotes.values()].map((R) => R.view?.name));
  const namesB = await B.evaluate(() => [...window.__net.session.debug().remotes.values()].map((R) => R.view?.name));
  check(names.includes('Bob') && namesB.includes('Alice'), `name tags: A sees ${JSON.stringify(names)}, B sees ${JSON.stringify(namesB)}`);
  const list = await A.evaluate(() => window.__net.session.state.players.map((p) => `${p.name} ${p.where} ${p.ping ?? '-'} ms`));
  console.log('  A player list:', JSON.stringify(list));
  // A drives forward for a while (B watches), then stops; compare where B draws A with where A is
  
  await A.evaluate(() => { window.__game.input; window.__game.car.dt.gear = 1; window.__game.car.dt.autoClutch = true; });
  // parking brake off (P toggles it: press only if it is on, whatever state the spawn left it in)
  if (await A.evaluate(() => window.__game.parkBrake)) await A.keyboard.press('KeyP');
  check(!(await A.evaluate(() => window.__game.parkBrake)), 'A released its parking brake');
  await A.keyboard.down('KeyW'); await sleep(3500);
  // while moving: B's drawn A against A's own track (wall clock: Date.now() on both pages)
  const track = [];
  for (let i = 0; i < 12; i++) {
    const a = await A.evaluate(() => { const p = window.__game.car.chassis.translation(); return { t: Date.now(), x: p.x, z: p.z }; });
    const b = await B.evaluate(() => { const R = [...window.__net.session.debug().remotes.values()][0]; return { t: Date.now(), x: R.sample.p.x, z: R.sample.p.z }; });
    track.push({ a, b }); await sleep(120);
  }
  await A.keyboard.up('KeyW');
  // B's drawn A at time t should be on A's own path near t - (delay + latency): nearest point on the recorded path
  let worstMoving = 0;
  // (distance to the polyline through A's own samples, so the sample spacing does not count as error)
  const segDist = (p, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; const u = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2)) : 0; return Math.hypot(a.x + dx * u - p.x, a.z + dz * u - p.z); };
  for (const { b } of track.slice(4)) { let best = Infinity; for (let k = 1; k < track.length; k++) best = Math.min(best, segDist(b, track[k - 1].a, track[k].a)); worstMoving = Math.max(worstMoving, best); }
  const speed = await A.evaluate(() => Math.abs(window.__game.car.speed()));
  await A.keyboard.down('KeyS'); await sleep(2500); await A.keyboard.up('KeyS'); if (!(await A.evaluate(() => window.__game.parkBrake))) await A.keyboard.press('KeyP');
  await sleep(1500);
  const pa = await A.evaluate(() => { const p = window.__game.car.chassis.translation(); return { x: p.x, y: p.y, z: p.z }; });
  const pb = await B.evaluate(() => { const R = [...window.__net.session.debug().remotes.values()][0]; return { x: R.sample.p.x, y: R.sample.p.y, z: R.sample.p.z }; });
  const err = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
  const moved = Math.hypot(track[track.length - 1].a.x - track[0].a.x, track[track.length - 1].a.z - track[0].a.z);
  check(moved > 2, `A drove ${moved.toFixed(1)} m (top ${(speed * 3.6).toFixed(0)} km/h)`);
  check(worstMoving < 0.25, `while A drives, B draws it on A's own path (worst ${(worstMoving * 100).toFixed(0)} cm off it)`);
  check(err < 0.05, `stopped: B draws A within ${(err * 100).toFixed(1)} cm of where A reports it`);
  // a trail finish on A (the passive watch: game.active then game.finishGate) reaches B
  if (!REAL) {
    await A.evaluate(async () => {
      // the real finish: a run on trail 1 under way for a while (the game ticks its clock), then the truck reaches
      // that trail's finish gate (src/trail_lookup.js runEnds: trails are one-way, the run ends at the far gate)
      const T = await import('/src/terrain.js'), { runEnds } = await import('/src/trail_lookup.js'), t = T.TRAILS[1], f = runEnds(t).finish, c = window.__game.car;
      const g = window.__net.session.debug().ctx.game;
      g.active = { trail: 1, from: 0, t: 83 };
      await new Promise((r) => setTimeout(r, 400));
      c.reset({ x: f.x, y: T.heightAt(f.x, f.z) + 1.5, z: f.z }, Math.atan2(-f.tx, -f.tz));
      await new Promise((r) => setTimeout(r, 600));
    });
    await sleep(1500 + LAG * 2);
    const bests = await B.evaluate(() => window.__net.session.state.bests);
    const feed = await B.evaluate(() => [...document.querySelectorAll('#lrNetFeed div')].map((d) => d.textContent));
    check(bests.some((b) => b.who === 'Alice' && /1:23\.4/.test(b.time)), `run result announced: B's best list ${JSON.stringify(bests)}`);
    check(feed.some((f) => /Alice finished .* in 1:23\.4/.test(f)), `B's feed: ${JSON.stringify(feed)}`);
  }
  // winch: B parks 13 m in front of A, A asks, B accepts, A winches in
  const place = await A.evaluate(() => { const c = window.__game.car, p = c.chassis.translation(), h = c.attitude().heading; return { x: p.x - Math.sin(h) * 13, z: p.z - Math.cos(h) * 13, yaw: h + Math.PI }; });
  await B.evaluate(async (pl) => {
    const T = await import('/src/terrain.js'), c = window.__game.car;
    c.reset({ x: pl.x, y: T.heightAt(pl.x, pl.z) + 1.2, z: pl.z }, pl.yaw);
  }, place);
  await sleep(2500 + LAG * 2);
  // B keeps its parking brake on: the line has to drag it, so both ends' rows must carry the load
  await B.evaluate(() => { window.__game.car.dt.gear = 0; });
  
  // K offers the anchors in reach, best placed first (a recovery post may come before the truck); tapping K
  // steps through them, as a player would, to B's truck
  await A.keyboard.press('KeyK'); await sleep(400);
  const offered = await A.evaluate(() => window.__game.winch.ctl.cands.map((c) => c.a.kind + ' ' + c.d.toFixed(1) + ' m'));
  console.log('  K offers:', JSON.stringify(offered));
  for (let i = 0; i < 9; i++) {
    if (await A.evaluate(() => window.__game.winch.ctl.candidate()?.a.kind === 'truck')) break;
    await A.keyboard.press('KeyK'); await sleep(300);
  }
  const cand = await A.evaluate(() => { const c = window.__game.winch.ctl.candidate(); return c ? { kind: c.a.kind, label: c.a.label, d: c.d } : null; });
  check(cand?.kind === 'truck', `K (tapped through the list) reaches B's truck as an anchor: ${JSON.stringify(cand)}`);
  await A.keyboard.down('KeyK'); await sleep(700); await A.keyboard.up('KeyK');
  await sleep(800 + LAG * 2);
  const prompt = await B.evaluate(() => document.getElementById('lrNetPrompt')?.textContent);
  check(/Alice wants to winch your truck/.test(prompt || ''), `B is asked: "${prompt}"`);
  await B.keyboard.press('Enter');
  await sleep(1200 + LAG * 2);
  const hooked = await A.evaluate(() => { const w = window.__game.winch.ctl.w; return { hooked: w.hooked, kind: w.anchor?.kind }; });
  check(hooked.hooked && hooked.kind === 'truck', `A is hooked to B's truck (${JSON.stringify(hooked)})`);
  const b0 = await B.evaluate(() => { const p = window.__game.car.chassis.translation(); return { x: p.x, z: p.z }; });
  const fps = (P) => P.evaluate(() => new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
  console.log('  frame rates: A', await fps(A), 'B', await fps(B), 'fps');
  await A.keyboard.down('KeyU');
  let peakB = 0, peakA = 0;
  for (let i = 0; i < 14; i++) {
    await sleep(500);
    peakB = Math.max(peakB, await B.evaluate(() => window.__game.car.tow?.load ?? 0));
    peakA = Math.max(peakA, await A.evaluate(() => window.__game.winch.ctl.w.load));
    if (process.env.DEBUG) console.log('   ', JSON.stringify(await A.evaluate(() => { const w = window.__game.winch.ctl.w; return { L: +w.L.toFixed(2), d: +(w.geo?.d ?? 0).toFixed(2), T: Math.round(w.T), live: w.anchor?.live, cmd: w.cmd, pw: w.powered, run: window.__game.car.dt.running, st: w.state }; })), JSON.stringify(await B.evaluate(() => { const t = window.__game.car.tow; const R = [...window.__net.session.debug().remotes.values()][0]; return t ? { live: t.target.live, L: +t.target.L.toFixed(2), T: Math.round(t.T), stale: Math.round(R.phys.stale), pL: +R.phys.line.toFixed(2), sL: +R.sample.line.toFixed(2), n: R.view && window.__net.session.debug().S.room.peers.values().next().value.snaps } : null; })));
  }
  await A.keyboard.up('KeyU');
  const b1 = await B.evaluate(() => { const p = window.__game.car.chassis.translation(); return { x: p.x, z: p.z }; });
  const pulled = Math.hypot(b1.x - b0.x, b1.z - b0.z);
  check(peakA > 0.3 && peakB > 0.3, `both ends pull: peak load A ${(peakA * 100).toFixed(0)}%, B ${(peakB * 100).toFixed(0)}% (B dragged ${pulled.toFixed(2)} m)`);
  check(peakA <= 1.001 && peakB <= 1.001, 'line load at most the rated pull at both ends');
  // B lets go (L): A's line comes off
  await B.keyboard.press('KeyL'); await sleep(1000 + LAG * 2);
  const off = await A.evaluate(() => !window.__game.winch.ctl.w.hooked);
  const towGone = await B.evaluate(() => !window.__game.car.tow);
  check(off && towGone, 'B pressed L: B is off the line and A\'s winch is unhooked');
  // the one case that rejoins without asking: this tab joined the room itself, then reloaded (a map switch)
  await B.reload();
  const back = await B.waitForFunction(() => window.__net?.session?.state.code, null, { timeout: 120000 }).then(() => true).catch(() => false);
  check(back && !(await B.evaluate(() => !!document.querySelector('#lrNet [data-act=join-offer]'))), 'a reload in the tab that joined the room goes straight back in (no second ask)');
  for (let i = 0; i < 40; i++) { if (await A.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown))) break; await sleep(500); }
  // B leaves: its truck disappears from A
  await B.evaluate(() => window.__net.session.leave());
  let gone = false;
  for (let i = 0; i < 30 && !gone; i++) { await sleep(500); gone = await A.evaluate(() => window.__net.session.debug().remotes.size === 0 && !window.__game.gfx.scene.children.some((o) => o.isSprite)); }
  check(gone, 'B left: A removes its truck and name tag');
  const ln = await A.evaluate(() => window.__net.session.state.players.length);
  check(ln === 0, `A's player list is empty again (${ln})`);
}
await A.evaluate(() => window.__net.session?.leave());
const relayErr = (e) => /^WebSocket connection to 'wss:///.test(e); // a public relay that is down: the browser logs it, the others carry on
const relayFails = [...errors.A, ...errors.B].filter(relayErr).length;
if (relayFails) console.log(`  (${relayFails} console errors from public relays refusing a WebSocket: not the game's; ignored)`);
const errs = [...errors.A.filter((e) => !relayErr(e)).map((e) => 'A: ' + e), ...errors.B.filter((e) => !relayErr(e)).map((e) => 'B: ' + e)];
check(errs.length === 0, `no console or page errors${errs.length ? ': ' + errs.slice(0, 6).join(' | ') : ''}`);
await browserA.close(); await browserB.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
