// Frame cost of a 4-player room: one crawl map, the truck parked, frame times measured alone, then
// with three remote trucks driving circles round it (three in-page bots speaking the loopback
// transport's wire: hello, then 20 Hz snapshots through the real encoder), then alone again after
// leaving (teardown check: no remote meshes or sprites left). Alternates rounds to soak up machine noise.
//   CHROME=<chrome.exe> PORT=<dev server port> GPU=1 [NOVSYNC=1] [MAP=crawl] [SECS=8] [ROUNDS=2] [MUD=1] node test/net_perf.mjs
// MUD=1: the bots' trucks are muddy (each its own coat copies and uniforms) and send changing mud levels at 2 Hz
import { chromium } from 'playwright';
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'];
if (process.env.NOVSYNC !== '0') args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const MAP = process.env.MAP || 'crawl', SECS = +(process.env.SECS || 8), ROUNDS = +(process.env.ROUNDS || 2);
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${process.env.PORT || 5213}/?map=${MAP}&net=loop`);
await page.waitForFunction(() => window.__game?.car && window.__net, null, { timeout: 120000 });
await page.evaluate(() => document.getElementById('goBtn').click());
await new Promise((r) => setTimeout(r, 3000));
const measure = (secs) => page.evaluate((secs) => new Promise((res) => {
  const d = []; let last = performance.now();
  const end = last + secs * 1000;
  const f = (t) => { d.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else { d.sort((a, b) => a - b); res({ mean: d.reduce((a, b) => a + b, 0) / d.length, p50: d[d.length >> 1], p95: d[Math.floor(d.length * 0.95)], n: d.length }); } };
  requestAnimationFrame(f);
}), secs);
// start the room and the bots (in the page: BroadcastChannel reaches the game's loopback transport)
async function startBots() {
  await page.evaluate(async ([botR, mud]) => {
    window.__botR = botR;
    const s = await window.__net.open();
    document.querySelector('#lrNet [data-act=create]').click();
    for (let i = 0; i < 100 && !s.state.code; i++) await new Promise((r) => setTimeout(r, 100));
    document.querySelector('#lrNet [data-act=close]')?.click();
    const P = await import('/src/net/protocol.js'), V = await import('/src/specs.js'), T = await import('/src/terrain.js');
    const code = s.state.code, spec = V.VEHICLES.find((v) => v.id === 'lc70') || V.VEHICLES[0];
    const car = window.__game.car, c0 = car.chassis.translation();
    const bots = [0, 1, 2].map((k) => ({ id: 'bot' + k, ch: new BroadcastChannel('lowrange-net-room-' + code), k }));
    const snap = P.newSnap(), buf = new Uint8Array(P.STATE_BYTES_HOOKED);
    const hello = (b) => ({ k: 'm', from: b.id, d: { t: 'hello', v: P.PROTO, name: 'Bot ' + (b.k + 1), map: T.MAP_ID, car: { id: spec.id, cfg: 1, tyreSize: 0, lift: 0, travel: 'stock', paint: null, rim: null } } });
    for (const b of bots) {
      b.ch.onmessage = (e) => { const m = e.data; if (!m || m.from === b.id || (m.to && m.to !== b.id)) return; if (m.k === 'hi') b.ch.postMessage({ k: 'here', from: b.id, to: m.from }); if (m.k === 'ping') b.ch.postMessage({ k: 'pong', from: b.id, to: m.from, n: m.n }); };
      b.ch.postMessage({ k: 'hi', from: b.id });
    }
    await new Promise((r) => setTimeout(r, 300));
    for (const b of bots) b.ch.postMessage(mud ? { ...hello(b), d: { ...hello(b).d, mud: { b: 60, w: 90, d: 20 } } } : hello(b));
    let mudN = 0;
    const mudIv = mud ? setInterval(() => { mudN++; for (const b of bots) b.ch.postMessage({ k: 'm', from: b.id, d: { t: 'mud', b: 40 + ((mudN * 7 + b.k * 13) % 50), w: 90, d: mudN % 75 } }); }, 500) : 0;
    const t0 = performance.now();
    window.__bots = { stop: null };
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      for (const b of bots) {
        const R = +(window.__botR ?? 9) + b.k * 3, a = t * (2.5 / R) + b.k * 2.1;
        const x = c0.x + Math.cos(a) * R, z = c0.z + Math.sin(a) * R, vx = -Math.sin(a) * 2.5, vz = Math.cos(a) * 2.5, yaw = Math.atan2(-vx, -vz);
        snap.cfg = 1; snap.seq = (snap.seq + 1) & 0xffff; snap.time = performance.now();
        snap.p.x = x; snap.p.y = T.heightAt(x, z) + spec.tire.radius - spec.axleY + 0.05; snap.p.z = z;
        snap.q.x = 0; snap.q.y = Math.sin(yaw / 2); snap.q.z = 0; snap.q.w = Math.cos(yaw / 2);
        snap.v.x = vx; snap.v.y = 0; snap.v.z = vz; snap.w.x = 0; snap.w.y = -2.5 / R; snap.w.z = 0;
        for (let i = 0; i < 4; i++) { snap.wl[i * 3] = i % 2 ? spec.track / 2 : -spec.track / 2; snap.wl[i * 3 + 1] = spec.axleY; snap.wl[i * 3 + 2] = i < 2 ? -spec.wheelbase / 2 : spec.wheelbase / 2; snap.steer[i] = i < 2 ? 0.2 : 0; snap.spin[i] = ((-t * 2.5 / spec.tire.radius) % 6.283 + 6.283) % 6.283; }
        snap.roll[0] = snap.roll[1] = 0; snap.flags = P.F.RUNNING;
        const n = P.encodeState(snap, buf);
        b.ch.postMessage({ k: 's', from: b.id, d: buf.slice(0, n) });
      }
    };
    const iv = setInterval(tick, 50);
    window.__bots.stop = () => { clearInterval(iv); clearInterval(mudIv); for (const b of bots) { b.ch.postMessage({ k: 'bye', from: b.id }); b.ch.close(); } };
  }, [+(process.env.BOTR || 9), process.env.MUD === '1']);
  for (let i = 0; i < 60; i++) {
    const n = await page.evaluate((mud) => [...window.__net.session.debug().remotes.values()].filter((R) => R.shown && (!mud || R.view?.mudOwn.length)).length, process.env.MUD === '1');
    if (n === 3) return true; await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
async function stopBots() {
  await page.evaluate(async () => { window.__bots.stop(); await window.__net.session.leave(); });
  await new Promise((r) => setTimeout(r, 1500));
}
const sceneCount = () => page.evaluate(() => { let meshes = 0, sprites = 0; window.__game.gfx.scene.traverse((o) => { if (o.isMesh) meshes++; if (o.isSprite) sprites++; }); const { renderer, pixels, scene, camera, sun } = window.__game.gfx; renderer.info.reset(); renderer.info.autoReset = false; pixels.render(scene, camera, sun); const calls = renderer.info.render.calls; renderer.info.autoReset = true; return { meshes, sprites, calls, geos: renderer.info.memory.geometries, tex: renderer.info.memory.textures }; });
const fmt = (r) => `mean ${r.mean.toFixed(2)} ms, p50 ${r.p50.toFixed(2)}, p95 ${r.p95.toFixed(2)} (${r.n} frames)`;
const base0 = await sceneCount();
const res = { alone: [], room: [] };
for (let k = 0; k < ROUNDS; k++) {
  const a = await measure(SECS); res.alone.push(a); console.log(`round ${k + 1} alone:        ${fmt(a)}`);
  const ok = await startBots();
  if (!ok) { console.log('FAIL the three bot trucks did not show'); break; }
  await new Promise((r) => setTimeout(r, 1500));
  const withB = await sceneCount();
  await page.evaluate(() => { const s = window.__net.session, f = s.frame; window.__nf = { ms: 0, n: 0, f }; s.frame = (dt) => { const t = performance.now(); f(dt); window.__nf.ms += performance.now() - t; window.__nf.n++; }; });
  const b = await measure(SECS); res.room.push(b);
  const nf = await page.evaluate(() => { const r = window.__nf.ms / Math.max(1, window.__nf.n); window.__net.session.frame = window.__nf.f; return r; });
  b.net = nf; console.log(`  multiplayer work on the main thread (session.frame: snapshots, 3 trucks posed and drawn ready, tags, lines): ${nf.toFixed(2)} ms per frame`); console.log(`round ${k + 1} 4-player room: ${fmt(b)}  (scene meshes ${base0.meshes} -> ${withB.meshes}, draw calls ${base0.calls} -> ${withB.calls}, sprites ${withB.sprites})`);
  await stopBots();
  res.after = res.after || []; res.after.push(await sceneCount()); console.log(`  after leaving: ${JSON.stringify(res.after[res.after.length - 1])}`);
}
const after = await sceneCount();
const avg = (l, k) => l.reduce((s, r) => s + r[k], 0) / Math.max(1, l.length);
console.log(`${MAP}: alone mean ${avg(res.alone, 'mean').toFixed(2)} ms (p95 ${avg(res.alone, 'p95').toFixed(2)}), 4-player room mean ${avg(res.room, 'mean').toFixed(2)} ms (p95 ${avg(res.room, 'p95').toFixed(2)})`);
// GPU memory: the first room uploads the remote rig's shared art once (textures and a geometry the local rig had not used); a
// second room must add nothing more
const grew = res.after?.length > 1 && (res.after[res.after.length - 1].geos > res.after[0].geos || res.after[res.after.length - 1].tex > res.after[0].tex);
const leak = after.meshes !== base0.meshes || after.sprites !== base0.sprites || grew;
console.log(`${leak ? 'FAIL' : 'ok  '} teardown: scene meshes ${base0.meshes} -> ${after.meshes}, sprites ${base0.sprites} -> ${after.sprites}; GPU geometries ${base0.geos} -> ${after.geos}, textures ${base0.tex} -> ${after.tex}`);
console.log(`${errors.length ? 'FAIL' : 'ok  '} console / page errors: ${errors.length ? errors.slice(0, 5).join(' | ') : 'none'}`);
await browser.close();
process.exit(leak || errors.length ? 1 : 0);
