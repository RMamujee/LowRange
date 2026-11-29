// Backspace respawn in the game (src/respawn.js through main.js), in a headless browser on every map.
// Needs a dev server:   npx vite --port <port> --strictPort   then   CHROME=<chrome.exe> PORT=<port> node test/respawnbrowser.mjs [maps]
// Per map: Backspace on a fresh drive goes to the default spawn; then (not on the race track) a trail is
// started by moving the truck through its start gate and into it, the truck is wrecked by a drop, and
// Backspace must put a new, undamaged truck at rest at the trail's start with the toast saying so; on
// the race track a checkpoint spawn point is picked and Backspace returns there. No console errors.
import { chromium } from 'playwright';
const PORT = process.env.PORT || 5199;
const maps = (process.argv[2] || 'park,race,crawl,jungle,desert').split(',');
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
let fails = 0;
const check = (ok, msg) => { console.log(ok ? '  ok  ' : '  FAIL', msg); if (!ok) fails++; };
const key = (page, code) => page.evaluate((c) => { dispatchEvent(new KeyboardEvent('keydown', { code: c, cancelable: true })); dispatchEvent(new KeyboardEvent('keyup', { code: c })); }, code);
const wait = (page, ms) => page.waitForTimeout(ms);

// in the page: the truck's state, and moving it (all its bodies, no rotation) to a ground point
const STATE = () => {
  const g = window.__game, c = g.car, p = c.chassis.translation(), v = c.chassis.linvel(), a = c.attitude(), h = c.health;
  return { x: p.x, y: p.y, z: p.z, speed: Math.hypot(v.x, v.y, v.z), roll: a.roll, pitch: a.pitch, heading: a.heading, up: !c.upsideDown(),
    healthy: h.engine === 1 && h.body === 1 && h.tire.every((q) => q === 1) && h.susp.every((q) => q === 1) && !c.broken.some(Boolean) && c.dents.length === 0,
    health: h, running: c.dt.running, gear: c.dt.gear, park: g.parkBrake, toast: g.hud.debug().lastToast, active: g.activeTrail ? { ...g.activeTrail } : null };
};

for (const map of maps) {
  console.log(`map ${map}`);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/?map=${map}&go=1`, { waitUntil: 'load' });
  const booted = await page.waitForFunction(() => window.__game && window.__game.car && !document.getElementById('loading') && document.getElementById('menu').classList.contains('hidden'), null, { timeout: 120000 }).then(() => true, () => false);
  check(booted, 'loaded and driving');
  if (!booted) { await page.close(); fails++; continue; }
  await page.evaluate(async () => {
    window.__T = await import('/src/terrain.js'); window.__R = await import('/src/respawn.js');
    window.__move = (x, z, lift = 0) => {
      const c = window.__game.car, p = c.chassis.translation(), T = window.__T;
      const dy = T.surfaceAt(x, z) - T.surfaceAt(p.x, p.z) + lift;
      for (const b of c.allBodies) { const q = b.translation(); b.setTranslation({ x: q.x + x - p.x, y: q.y + dy, z: q.z + z - p.z }, true); b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true); }
    };
  });
  await wait(page, 2500);
  const state = () => page.evaluate(STATE);
  const def = await page.evaluate(() => { const s = window.__game.spawns.find((q) => q.default); return { name: s.name, x: s.x, z: s.z }; });

  // 1. fresh drive: Backspace -> the default spawn
  await page.evaluate(() => window.__move(window.__game.car.chassis.translation().x + 25, window.__game.car.chassis.translation().z + 10, 0.5));
  await wait(page, 1500);
  await key(page, 'Backspace'); await wait(page, 2500);
  let s = await state();
  check(Math.hypot(s.x - def.x, s.z - def.z) < 1.0 && s.toast.startsWith(`Back to ${def.name}`), `fresh drive: Backspace -> ${def.name} (${Math.hypot(s.x - def.x, s.z - def.z).toFixed(2)} m off; toast "${s.toast}")`);

  if (map === 'race') {
    // 2. a checkpoint spawn point: Backspace comes back to it
    const cp = await page.evaluate(() => { const g = window.__game, sp = g.spawns.find((q) => q.kind === 'checkpoint'); g.spawnAt(sp); return { name: sp.name, x: sp.x, z: sp.z }; });
    await wait(page, 1500);
    await page.evaluate(() => window.__move(window.__game.car.chassis.translation().x + 6, window.__game.car.chassis.translation().z, 0.3));
    await wait(page, 1500);
    await key(page, 'Backspace'); await wait(page, 2500);
    s = await state();
    check(Math.hypot(s.x - cp.x, s.z - cp.z) < 1.0 && s.toast.startsWith(`Back to ${cp.name}`) && s.healthy && s.speed < 0.1, `after the J spawn ${cp.name}: Backspace -> there (${Math.hypot(s.x - cp.x, s.z - cp.z).toFixed(2)} m off; toast "${s.toast}")`);
  } else {
    // 2. start a crawl: from its J spawn point move the truck through the gate and 25 m in, a frame or two per metre
    const info = await page.evaluate(() => {
      const g = window.__game, T = window.__T, crawl = g.map === 'crawl', t = T.TRAILS[0];
      const sp = crawl ? g.spawns.find((q) => q.kind === 'stage' && q.stage === 1) : g.spawns.find((q) => q.kind === 'trail' && q.trail === 0 && q.end === 0);
      g.spawnAt(sp);
      const s0 = crawl ? t.stages[0].gateS - 4 : 0, start = window.__R.trailStart(t, 0);
      return { name: t.name, sp: sp.name, s0, start };
    });
    await wait(page, 1500);
    for (let k = 0; k <= 30; k++) {
      await page.evaluate((s) => { const T = window.__T, p = T.pathPoint(T.TRAILS[0], s); window.__move(p.x, p.z, 0.05); }, info.s0 + k);
      await wait(page, 60);
    }
    await wait(page, 600);
    s = await state();
    check(!!s.active, `${info.name}: a run is going after driving through the gate (${JSON.stringify(s.active)})`);
    // 3. wreck it: an 8 m drop with no spawn grace
    await page.evaluate(() => { window.__game.car.grace = 0; window.__move(window.__game.car.chassis.translation().x, window.__game.car.chassis.translation().z, 8); });
    await wait(page, 3500);
    s = await state();
    check(!s.healthy, `the truck is damaged before Backspace (${JSON.stringify(s.health)})`);
    await key(page, 'Backspace'); await wait(page, 3000);
    s = await state();
    const off = Math.hypot(s.x - info.start.x, s.z - info.start.z), dyaw = Math.atan2(Math.sin(s.heading - info.start.yaw), Math.cos(s.heading - info.start.yaw));
    check(off < 1.0 && Math.abs(dyaw) < 0.15, `Backspace -> the start of ${info.name}: ${off.toFixed(2)} m, ${(dyaw * 57.3).toFixed(1)}° off`);
    check(s.healthy && s.up && Math.abs(s.roll) < 0.3 && s.speed < 0.1 && s.running && s.gear === 0 && s.park, `repaired, upright, at rest, engine running, neutral, parking brake on (speed ${s.speed.toFixed(3)}, roll ${(s.roll * 57.3).toFixed(1)}°, pitch ${(s.pitch * 57.3).toFixed(1)}°)`);
    check(s.toast === `Back to the start of ${info.name}, repaired`, `toast "${s.toast}"`);
    if (map === 'crawl') {
      // the stage toast is delayed 1.2 s: a Backspace right after a stage gate must drop it (HANDOFF: stale Gauntlet toasts)
      const g1 = await page.evaluate(() => window.__T.TRAILS[0].stages[0].gateS);
      for (let k = 0; k <= 8; k++) { await page.evaluate((q) => { const T = window.__T, p = T.pathPoint(T.TRAILS[0], q); window.__move(p.x, p.z, 0.05); }, g1 - 4 + k); await wait(page, 60); }
      const g2 = await page.evaluate(() => window.__T.TRAILS[0].stages[1].gateS);
      for (let k = 0; k <= 8; k++) { await page.evaluate((q) => { const T = window.__T, p = T.pathPoint(T.TRAILS[0], q); window.__move(p.x, p.z, 0.05); }, g2 - 4 + k); await wait(page, 60); }
      await wait(page, 150);
      const before = (await state()).toast;
      await key(page, 'Backspace'); await wait(page, 2500);
      s = await state();
      check(s.toast === `Back to the start of ${info.name}, repaired`, `a Backspace right after the stage 2 gate: the delayed stage toast never shows (last toast "${s.toast}", before the key "${before}")`);
    }
    // 4. a spawn point picked: the trail start is forgotten
    const other = await page.evaluate(() => { const g = window.__game, sp = g.spawns.filter((q) => !q.default).at(-1); g.spawnAt(sp); return { name: sp.name, x: sp.x, z: sp.z }; });
    await wait(page, 1500);
    await key(page, 'Backspace'); await wait(page, 2500);
    s = await state();
    check(Math.hypot(s.x - other.x, s.z - other.z) < 1.0 && s.toast.startsWith(`Back to ${other.name}`), `after the spawn point ${other.name}: Backspace -> there, not the trail (toast "${s.toast}")`);
  }
  check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await page.close();
}
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
