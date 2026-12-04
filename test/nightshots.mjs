// Day / night screenshots: each map at the given hours with the headlights off, low and high, from
// behind the truck (the beam on the trail) and from a front three-quarter view (the lit lenses),
// plus a mud-caked truck at night. Prints what the game reports for each shot (clock, darkness,
// lamp state) and any console errors.
//   CHROME=<chrome.exe> PORT=5263 node test/nightshots.mjs <outdir> [maps] [hours] [lights] [views]
//     maps   park,race,crawl,jungle,desert   hours  12,0 (also 6.2, 18.3, ...)   lights 0,1,2
//     views  chase,front                      MUD=1 also coats the truck in mud for every shot
// Writes <outdir>/<map>_<hhmm>_L<lights>_<view>.png
import { chromium } from 'playwright';
import fs from 'fs';
const out = process.argv[2] || 'test/shots/night';
const maps = (process.argv[3] || 'park,race,crawl,jungle,desert').split(',');
const hours = (process.argv[4] || '12,0').split(',').map(Number);
const lights = (process.argv[5] || '0,1,2').split(',').map(Number);
const views = (process.argv[6] || 'chase,front').split(',');
const VIEW = { chase: { yaw: 0, pitch: 0.16, dist: 7.5 }, front: { yaw: Math.PI - 0.65, pitch: 0.1, dist: 6.5 } };
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
const errors = [];
for (const map of maps) {
  const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) } });
  page.on('pageerror', (e) => errors.push(`${map}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${map}: ${m.text()}`); });
  await page.goto(`http://localhost:${process.env.PORT || 5263}/?map=${map}&time=12`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 120000 });
  await page.evaluate(async (rig) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const menu = document.getElementById('menu');
    if (menu && menu.classList.contains('hidden')) { dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' })); dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape' })); await sleep(200); }
    document.querySelectorAll('.card')[rig]?.click();
    document.getElementById('goBtn').click();
    await sleep(2000);
  }, +(process.env.RIG || 0));
  for (const h of hours) {
    for (const L of lights) {
      for (const v of views) {
        const res = await page.evaluate(async ({ h, L, cam, mud }) => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const st = await import('/src/daynight/store.js');
          st.setHour(h); st.setRunning(false);
          const g = window.__game;
          g.input.lights = L;
          if (mud) { g.fx.bodyMud = 1; g.fx.tyreMud.fill(1); }
          const c = g.cam; c.yaw = cam.yaw; c.pitch = cam.pitch; c.dist = cam.dist; c.lastDrag = 1e9;
          await sleep(700);
          if (mud) { g.fx.bodyMud = 1; g.fx.tyreMud.fill(1); await sleep(100); }
          const dn = g.dayNight;
          return { clock: dn.clockText, dark: +dn.dark.toFixed(2), lamps: g.view.lamps.state(), rig: g.car.spec.id };
        }, { h, L, cam: VIEW[v], mud: process.env.MUD === '1' });
        const hhmm = String(Math.floor(h)).padStart(2, '0') + String(Math.round((h % 1) * 60)).padStart(2, '0');
        await page.screenshot({ path: `${out}/${map}_${hhmm}_L${L}_${v}${process.env.MUD === '1' ? '_mud' : ''}.png` });
        console.log(JSON.stringify({ map, h, L, v, ...res }));
      }
    }
  }
  await page.close();
}
console.log('errors:', errors.length ? errors.slice(0, 12) : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
