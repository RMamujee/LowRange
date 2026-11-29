// Screenshots of every set piece on the set-piece trails (src/maps/wide_setpieces.js: the double blacks
// on the island and the desert): the driver's view (hood camera) from just before the piece, the chase
// camera from further back, and an overhead view with the truck parked in the middle of the piece
// (for scale). Also reports console / page errors.
//   CHROME=<chrome.exe> PORT=<dev server port> MAP=jungle|desert node test/setpieceshots.mjs <outdir> [trail name filter] [piece name filter]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] || 'test/shots/setpieces';
const tf = (process.argv[3] || '').toLowerCase(), pf = (process.argv[4] || '').toLowerCase();
mkdirSync(out, { recursive: true });
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const map = process.env.MAP || 'jungle';
await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=${map}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 180000 });
await page.evaluate(async () => { document.getElementById('goBtn')?.click(); await new Promise((r) => setTimeout(r, 1500)); });
const list = await page.evaluate(async () => { const T = await import('/src/terrain.js'); return T.TRAILS.map((t, i) => ({ i, name: t.name, pieces: (t.pieces || []).map((c) => ({ name: c.name, type: c.type, s0: c.s0, s1: c.s1 })) })).filter((t) => t.pieces.length); });
for (const t of list) {
  if (tf && !t.name.toLowerCase().includes(tf)) continue;
  for (const [k, c] of t.pieces.entries()) {
    if (pf && !c.name.toLowerCase().includes(pf)) continue;
    const slug = `${map}_${t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}_${String(k + 1).padStart(2, '0')}_${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    for (const [tag, ds, mode, pitch, dist] of [['driver', -3.5, 1, 0, 0], ['chase', -7, 0, 0.3, 10], ['over', 'mid', 0, 1.32, 34]]) {
      await page.evaluate(async ({ ti, c, ds, mode, pitch, dist }) => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const T = await import('/src/terrain.js'), g = window.__game, t = T.TRAILS[ti];
        const s = ds === 'mid' ? (c.s0 + c.s1) / 2 : Math.max(4, c.s0 + ds), p = T.pathPoint(t, s);
        g.car.reset({ x: p.x, y: T.heightAt(p.x, p.z) + 2.4, z: p.z }, Math.atan2(-p.tx, -p.tz));
        const cs = g.cam; cs.mode = mode; cs.yaw = 0; cs.pitch = pitch; cs.dist = dist || 10; cs.lastDrag = 1e9;
        await sleep(2600);
      }, { ti: t.i, c, ds, mode, pitch, dist });
      await page.screenshot({ path: `${out}/${slug}_${tag}.png` });
    }
    console.log(`${t.name} ${k + 1} ${c.name} (${c.type}) s ${c.s0.toFixed(0)}-${c.s1.toFixed(0)}`);
  }
}
await page.evaluate(() => { window.__game.cam.mode = 0; });
console.log(errors.length ? `console / page errors (${errors.length}):\n  ${errors.slice(0, 10).join('\n  ')}` : 'no console or page errors');
await browser.close();
