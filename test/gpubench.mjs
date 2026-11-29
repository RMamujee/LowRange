// GPU-side cost of each graphics quality rung (src/gfx/quality.js LADDER): times the pixel pipeline's
// render with a 1 px readback after each frame (so the GPU work is inside the time), for every rung,
// on one map and window size. The default renderer is SwiftShader (software GL: fill-rate bound like a
// weak integrated GPU, so the ratios between rungs mean something, the absolute ms do not); GPU=1 uses
// the real GPU. Also reports internal resolution, MSAA samples and draw calls per rung.
//   CHROME=<chromium.exe> PORT=<preview port> [GPU=1] [W=1920 H=1080 DPR=1] node test/gpubench.mjs [map]
import { chromium } from 'playwright';
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
const W = +(process.env.W || 1920), Hh = +(process.env.H || 1080), DPR = +(process.env.DPR || 1);
const ctx = await browser.newContext({ viewport: { width: W, height: Hh }, deviceScaleFactor: DPR });
await ctx.addInitScript(() => localStorage.setItem('lowrange.settings.v1', JSON.stringify({ quality: 'high', qv: 2 })));
const page = await ctx.newPage();
await page.goto(`http://localhost:${process.env.PORT}/?map=${process.argv[2] || 'park'}&go=1`);
await page.waitForFunction(() => window.__game && window.__game.car && !document.getElementById('loading'), null, { timeout: 600000, polling: 250 });
await page.waitForTimeout(1500);
const r = await page.evaluate(async (N) => {
  const g = window.__game, { renderer, pixels, scene, camera, sun } = g.gfx;
  const gl = renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const out = [];
  const set = window.__setRung; // installed by settings.js for tests
  for (let i = 0; i < 6; i++) {
    set(i);
    for (let k = 0; k < 3; k++) pixels.render(scene, camera, sun);
    sync();
    renderer.info.autoReset = false; renderer.info.reset(); pixels.render(scene, camera, sun); const calls = renderer.info.render.calls; renderer.info.autoReset = true;
    const t0 = performance.now();
    for (let k = 0; k < N; k++) { pixels.render(scene, camera, sun); sync(); }
    out.push({ rung: g.quality.id, ms: +((performance.now() - t0) / N).toFixed(2), internal: `${pixels.w}x${pixels.h}`, scale: pixels.scale, msaa: pixels.rt.samples, shadow: sun.shadow.mapSize.x, calls });
  }
  set(null);
  return { canvas: `${renderer.domElement.width}x${renderer.domElement.height}`, out };
}, +(process.env.N || 8));
console.log(`${process.argv[2] || 'park'} canvas ${r.canvas} (${process.env.GPU === '1' ? 'GPU' : 'SwiftShader'})`);
for (const o of r.out) console.log(`  ${o.rung.padEnd(9)} ${String(o.ms).padStart(8)} ms   internal ${o.internal.padEnd(10)} x${o.scale} msaa ${o.msaa} shadow ${o.shadow} calls ${o.calls}`);
await browser.close();
