// Boot maps in a headless browser, report console / page errors and the trail markers each one
// builds (one marker kind per trail: src/art/trail_markers.js), and take screenshots of the markers:
// from the driver's chase camera at a trail's start and part way along it, and from overhead.
//   CHROME=<chrome.exe> PORT=<dev server port> node test/markershots.mjs <outdir> [maps=park,race,crawl,jungle,desert] [shots=1]
// shots=0: boot and count only. GPU=1 asks for the real GPU.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] || 'test/shots/markers';
const maps = (process.argv[3] || 'park,race,crawl,jungle,desert').split(',');
const shots = process.argv[4] !== '0';
mkdirSync(out, { recursive: true });
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
let bad = 0;
for (const map of maps) {
  const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=${map}`, { waitUntil: 'load' });
  try { await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 120000 }); } catch (e) { errors.push('never became drivable: ' + e.message); }
  const loadS = ((Date.now() - t0) / 1000).toFixed(1);
  const info = await page.evaluate(async () => {
    const g = window.__game; if (!g) return null;
    document.getElementById('goBtn')?.click();
    await new Promise((r) => setTimeout(r, 1500));
    const T = await import('/src/terrain.js');
    const marks = {};
    let posts = 0;
    g.gfx.scene.traverse((o) => { if (o.isInstancedMesh && /^marker-(green|blue|black|dblack|tblack)$/.test(o.name)) marks[o.name.slice(7)] = (marks[o.name.slice(7)] || 0) + o.count; if (o.name === 'marker-posts') posts += o.count; });
    return { map: T.MAP_ID, trails: [...T.TRAILS, ...T.COURSES].map((t) => `${t.name} (${t.diff}, ${t.length.toFixed(0)} m)`), marks, posts };
  });
  console.log(map, `loaded in ${loadS} s`, JSON.stringify(info));
  if (shots && info && map !== 'race') {
    const T = await page.evaluate(async () => { const T = await import('/src/terrain.js'); return [...T.TRAILS.map((t, i) => ({ k: 'trail', i, name: t.name, diff: t.diff, L: t.length })), ...T.COURSES.map((t, i) => ({ k: 'course', i, name: t.name, diff: t.diff, L: t.length }))]; });
    const seen = new Set();
    for (const t of T) {
      // one trail of each rating per map (all of them when SHOTS_ALL=1)
      if (seen.has(t.diff) && !process.env.SHOTS_ALL) continue;
      seen.add(t.diff);
      const slug = `${map}_${t.diff}_${t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      for (const [tag, frac, cam] of [['start', 0, 'chase'], ['mid', 0.4, 'chase'], ['over', 0.4, 'over']]) {
        await page.evaluate(async ({ t, frac, cam }) => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const T = await import('/src/terrain.js');
          const path = t.k === 'trail' ? T.TRAILS[t.i] : T.COURSES[t.i];
          const s = Math.max(10, frac * path.length), p = T.pathPoint(path, s), c = window.__game.car;
          c.reset({ x: p.x, y: T.heightAt(p.x, p.z) + 2.2, z: p.z }, Math.atan2(-p.tx, -p.tz));
          const cs = window.__game.cam;
          cs.yaw = 0; cs.pitch = cam === 'over' ? 1.25 : 0.32; cs.dist = cam === 'over' ? 42 : 11; cs.lastDrag = 1e9;
          await sleep(2200);
        }, { t, frac, cam });
        await page.screenshot({ path: `${out}/${slug}_${tag}.png` });
      }
    }
  }
  console.log(`  errors: ${errors.length ? errors.slice(0, 6).join(' | ') : 'none'}`);
  if (errors.length) bad++;
  await page.close();
}
await browser.close();
if (bad) { console.log(`${bad} map(s) with errors`); process.exitCode = 1; }
