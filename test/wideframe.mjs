// Frame cost on the wide crawls in a real browser: load time to a drivable truck, then for each
// rated trail the truck is put on it (at 40% of its length, facing along it) and the frame time
// (requestAnimationFrame deltas, the game's own loop: physics + render), draw calls and triangles
// are measured over 3 s. Run against a dev server (any port).
//   CHROME=<chrome.exe> PORT=<port> [GPU=1] [NOVSYNC=1] MAP=jungle|desert node test/wideframe.mjs [shotdir]
// shotdir: a driver-camera screenshot per trail (frame_<map>_<trail>.png)
import { chromium } from 'playwright';
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'];
// NOVSYNC=1: frames as fast as they render (frame time = cost, not the display's refresh interval)
if (process.env.NOVSYNC === '1') args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
const page = await browser.newPage({ viewport: { width: +(process.env.W || 1600), height: +(process.env.H || 900) } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const t0 = Date.now();
await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=${process.env.MAP || 'jungle'}`);
await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 120000 });
const load = (Date.now() - t0) / 1000;
const res = await page.evaluate(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  document.getElementById('goBtn')?.click();
  await sleep(2500);
  const T = await import('/src/terrain.js'), g = window.__game, out = [];
  for (const t of T.TRAILS.filter((q) => q.wide)) {
    const p = T.pathPoint(t, t.length * 0.4);
    g.car.reset({ x: p.x, y: T.heightAt(p.x, p.z) + 1.6, z: p.z }, Math.atan2(-p.tx, -p.tz));
    await sleep(2500);
    const info = g.gfx.renderer.info, d = [];
    let last = performance.now();
    await new Promise((res) => { const f = (now) => { d.push(now - last); last = now; if (d.length < 180) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    d.sort((a, b) => a - b);
    out.push({ trail: t.name, mean: d.reduce((a, b) => a + b, 0) / d.length, p50: d[d.length >> 1], p95: d[Math.floor(d.length * 0.95)], calls: info.render.calls, tris: info.render.triangles });
  }
  return out;
});
console.log(`${process.env.MAP}: load to a drivable truck ${load.toFixed(1)} s`);
for (const r of res) console.log(`  ${r.trail.padEnd(22)} frame mean ${r.mean.toFixed(1)} ms, p50 ${r.p50.toFixed(1)}, p95 ${r.p95.toFixed(1)}; draw calls ${r.calls}, triangles ${(r.tris / 1e6).toFixed(2)} M`);
if (process.argv[2]) {
  for (const [i, r] of res.entries()) {
    await page.evaluate(async (i) => { const T = await import('/src/terrain.js'), g = window.__game, t = T.TRAILS.filter((q) => q.wide)[i], p = T.pathPoint(t, t.length * 0.4); g.car.reset({ x: p.x, y: T.heightAt(p.x, p.z) + 1.6, z: p.z }, Math.atan2(-p.tx, -p.tz)); await new Promise((r) => setTimeout(r, 2000)); }, i);
    await page.screenshot({ path: `${process.argv[2]}/frame_${process.env.MAP}_${r.trail.toLowerCase().replace(/[^a-z]+/g, '_')}.png` });
  }
}
console.log(errors.length ? `console / page errors (${errors.length}):\n  ${errors.slice(0, 10).join('\n  ')}` : 'no console or page errors');
await browser.close();
