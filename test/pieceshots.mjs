// Screenshots of every set piece on the set-piece crawls (src/maps/setpieces.js: Widowmaker Falls on
// the Trail Park, The Gauntlet's stages and Cobble Gully on ?map=crawl): per piece a driver's view (the
// chase camera low behind the truck, parked a few metres before the piece on the scout's line, facing
// along the trail) and an overhead view over the piece's middle. Needs a dev server.
//   CHROME=<chrome.exe> PORT=<port> node test/pieceshots.mjs <outdir> [maps=park,crawl] [filter]
// GPU=1 asks for the real GPU.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] || 'test/shots/pieces';
const maps = (process.argv[3] || 'park,crawl').split(',');
const filter = (process.argv[4] || '').toLowerCase();
mkdirSync(out, { recursive: true });
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
let bad = 0;
for (const map of maps) {
  const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 180000 });
  const list = await page.evaluate(async () => {
    document.getElementById('goBtn')?.click();
    await new Promise((r) => setTimeout(r, 1500));
    const T = await import('/src/terrain.js');
    const out = [];
    [...T.TRAILS.map((t, i) => ['trail', i, t]), ...T.COURSES.map((t, i) => ['course', i, t])].forEach(([k, i, t]) => {
      for (const p of t.pieceList || []) out.push({ k, i, trail: t.name, name: p.name, s0: p.s0, s1: p.s1 });
    });
    return out;
  });
  for (const pc of list) {
    if (filter && !`${pc.trail} ${pc.name}`.toLowerCase().includes(filter)) continue;
    const slug = `${map}_${pc.trail}_${pc.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    for (const [tag, cam] of [['driver', 'chase'], ['over', 'over']]) {
      await page.evaluate(async ({ pc, cam }) => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const T = await import('/src/terrain.js');
        const path = pc.k === 'trail' ? T.TRAILS[pc.i] : T.COURSES[pc.i];
        const s = cam === 'over' ? (pc.s0 + pc.s1) / 2 : Math.max(2, pc.s0 - 5), p = T.pathPoint(path, s);
        const lat = path.wayAt ? path.wayAt(0, s) : path.lineAt ? path.lineAt('mid', s) : 0;
        const x = p.x - p.tz * lat, z = p.z + p.tx * lat, c = window.__game.car;
        c.reset({ x, y: T.heightAt(x, z) + 2.2, z }, Math.atan2(-p.tx, -p.tz));
        const cs = window.__game.cam;
        cs.yaw = 0; cs.pitch = cam === 'over' ? 1.3 : 0.2; cs.dist = cam === 'over' ? Math.max(30, (pc.s1 - pc.s0) * 1.25) : 9; cs.lastDrag = 1e9;
        await sleep(2500);
      }, { pc, cam });
      await page.screenshot({ path: `${out}/${slug}_${tag}.png` });
    }
    console.log(`${map} ${pc.trail}: ${pc.name} (${pc.s0}-${pc.s1})`);
  }
  console.log(`${map} errors: ${errors.length ? errors.slice(0, 6).join(' | ') : 'none'}`);
  if (errors.length) bad++;
  await page.close();
}
await browser.close();
if (bad) process.exitCode = 1;
