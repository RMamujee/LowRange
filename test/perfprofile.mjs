// Frame-time profile of the running game while the truck drives: frame interval distribution,
// time per frame split into physics (prePhysics / world.step / postPhysics, the drivetrain solve
// inside it), vehicle view, HUD, effects and the pixel pipeline's render call, physics substeps per
// frame, simulated time against wall time (slow motion), JS heap churn, draw calls / triangles /
// render-target sizes, and load time + bytes. Serve a production build first (npx vite preview).
//
//   CHROME=<chromium.exe> PORT=4173 node test/perfprofile.mjs [maps] [variants] > out.json
//     maps:     park,race,crawl,jungle,desert,snow (default all)
//     variants: comma list of name=WxH@dpr/cpuRate[/quality]   e.g. 1x=1600x900@1/1,4x=1600x900@1/4
//               (quality: auto | low | medium | high | none = the build's default)
//   GPU=1 asks for the real GPU (D3D11); default is the tests' SwiftShader software GL, whose GPU
//   numbers are a CPU rasteriser's (fill-rate bound; trust ratios and draw-call / pixel counts, not ms).
//   SECS=10 measuring time after a 4 s warm-up; HEADED=1 runs a visible window. QS='&time=0&lights=2'
//   adds to the page's query (time of day, headlights).
import { chromium } from 'playwright';

const PORT = process.env.PORT || 4173;
const SECS = +(process.env.SECS || 10);
const maps = (process.argv[2] || 'park,race,crawl,jungle,desert,snow').split(',');
const variants = (process.argv[3] || '1x=1600x900@1/1,4x=1600x900@1/4,6x=1600x900@1/6,dpr2=1600x900@2/1,4k=3840x2160@1/1')
  .split(',').map((s) => {
    const [name, spec] = s.split('=');
    const m = /^(\d+)x(\d+)@([\d.]+)\/([\d.]+)(?:\/(\w+))?$/.exec(spec);
    if (!m) throw new Error('bad variant ' + s);
    return { name, w: +m[1], h: +m[2], dpr: +m[3], cpu: +m[4], quality: m[5] || 'none' };
  });
const args = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync', '--disable-frame-rate-limit'];
// vsync / frame-rate limit off: rAF runs as fast as the frame allows, so frame time = cost, not 16.7 ms
if (process.env.VSYNC === '1') args.splice(-2, 2);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: process.env.HEADED !== '1', args });

// installed before any page script: times every requestAnimationFrame callback, grouped per frame
const INIT = () => {
  const P = (window.__perf = { on: false, frames: [], cur: null, t0: performance.now(), marks: [] });
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((ts) => {
    if (P.on) {
      if (!P.cur || P.cur.ts !== ts) {
        if (P.cur) P.frames.push(P.cur);
        P.cur = { ts, js: 0, phys: 0, pre: 0, wstep: 0, post: 0, dt: 0, steps: 0, render: 0, hud: 0, view: 0, fx: 0, props: 0, winch: 0, map: 0, heap: performance.memory ? performance.memory.usedJSHeapSize : 0, calls: 0, tris: 0, gpu: -1 };
      }
      const a = performance.now();
      cb(ts);
      P.cur.js += performance.now() - a;
    } else cb(ts);
  });
};

function wrapAll() {
  const g = window.__game, P = window.__perf;
  const wrap = (obj, name, key) => {
    const f = obj[name];
    if (!f || f.__w) return;
    const w = function (...a) { const t = performance.now(); try { return f.apply(this, a); } finally { if (P.cur && P.on) P.cur[key] += performance.now() - t; } };
    w.__w = true; obj[name] = w;
  };
  const V = Object.getPrototypeOf(g.car);
  const st = V.step;
  V.step = function (...a) { const t = performance.now(); try { return st.apply(this, a); } finally { if (P.cur && P.on) { P.cur.phys += performance.now() - t; P.cur.steps++; } } };
  wrap(V, 'prePhysics', 'pre'); wrap(V, 'postPhysics', 'post');
  wrap(g.world, 'step', 'wstep');
  wrap(Object.getPrototypeOf(g.car.dt), 'step', 'dt');
  wrap(g.gfx.pixels, 'render', 'render');
  wrap(g.hud, 'update', 'hud');
  wrap(Object.getPrototypeOf(g.view), 'update', 'view');
  wrap(g.fx, 'update', 'fx'); wrap(g.fx, 'wheels', 'fx');
  if (window.__props) { wrap(window.__props, 'update', 'props'); wrap(window.__props, 'sync', 'props'); }
  wrap(g.winch, 'frame', 'winch');
  const r = g.gfx.renderer;
  r.info.autoReset = false;
  const render = g.gfx.pixels.render;
  // GPU time of the pipeline, when the timer-query extension is exposed (real GPU only)
  const gl = r.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const pend = [];
  g.gfx.pixels.render = function (...a) {
    r.info.reset();
    let q = null;
    if (tq && P.on && pend.length < 4) { q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); }
    const out = render.apply(this, a);
    if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); pend.push([q, P.cur]); }
    for (let i = pend.length - 1; i >= 0; i--) {
      const [qq, fr] = pend[i];
      if (gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT) && fr) fr.gpu = gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(qq); pend.splice(i, 1);
      }
    }
    if (P.cur) { P.cur.calls = r.info.render.calls; P.cur.tris = r.info.render.triangles; }
    return out;
  };
  return !!tq;
}

const q = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r2 = (v) => Math.round(v * 100) / 100;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

const out = [];
for (const map of maps) {
  for (const v of variants) {
    const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, deviceScaleFactor: v.dpr });
    if (v.quality !== 'none') await ctx.addInitScript((qq) => localStorage.setItem('lowrange.settings.v1', JSON.stringify({ quality: qq, qv: 2 })), v.quality);
    await ctx.addInitScript(INIT);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    let bytes = 0;
    cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
    if (v.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: v.cpu });
    const t0 = Date.now();
    await page.goto(`http://localhost:${PORT}/?map=${map}&go=1${process.env.QS || ''}`);
    await page.waitForFunction(() => window.__game && window.__game.car && !document.getElementById('loading'), null, { timeout: 300000, polling: 100 });
    const loadMs = Date.now() - t0;
    const hasTq = await page.evaluate(wrapAll);
    // drive: parking brake off, first gear, throttle, steering swapped every 2.5 s
    await page.keyboard.press('KeyP');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.down('KeyW');
    const steer = async (secs) => {
      const end = Date.now() + secs * 1000; let k = 0;
      while (Date.now() < end) {
        const key = k++ % 2 ? 'KeyA' : 'KeyD';
        await page.keyboard.down(key); await page.waitForTimeout(Math.max(0, Math.min(1200, end - Date.now())));
        await page.keyboard.up(key); await page.waitForTimeout(Math.max(0, Math.min(1300, end - Date.now())));
      }
    };
    await steer(4);
    await page.evaluate(() => { window.__perf.frames = []; window.__perf.cur = null; window.__perf.on = true; window.__perf.wall0 = performance.now(); window.__perf.sim0 = window.__game.car ? 0 : 0; });
    await steer(SECS);
    const res = await page.evaluate(() => {
      const P = window.__perf; P.on = false; if (P.cur) P.frames.push(P.cur);
      const g = window.__game, px = g.gfx.pixels, r = g.gfx.renderer, sun = g.gfx.sun;
      return {
        frames: P.frames, wall: performance.now() - P.wall0,
        canvas: [r.domElement.width, r.domElement.height], internal: [px.w, px.h, px.scale, px.rt.samples], shadow: sun.shadow.mapSize.x,
        speed: Math.abs(g.car.speed() * 3.6), dpr: devicePixelRatio,
        gpuName: (() => { const gl = r.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?'; })(),
        quality: (() => { try { return JSON.parse(localStorage.getItem('lowrange.settings.v1') || '{}').quality ?? 'default'; } catch { return '?'; } })(),
        gov: (() => { const q = window.__game.quality; return q ? { mode: q.mode, rung: q.id, moves: q.auto.moves } : null; })(),
        paused: g.paused, menu: !document.getElementById('menu').classList.contains('hidden'),
      };
    });
    await page.keyboard.up('KeyW');
    const F = res.frames.slice(1);
    const iv = []; for (let i = 1; i < F.length; i++) iv.push(F[i].ts - F[i - 1].ts);
    let heapUp = 0, gcs = 0;
    for (let i = 1; i < F.length; i++) { const d = F[i].heap - F[i - 1].heap; if (d > 0) heapUp += d; else if (d < -2e5) gcs++; }
    const steps = F.map((f) => f.steps).reduce((a, b) => a + b, 0);
    const row = {
      map, variant: v.name, viewport: `${v.w}x${v.h}@${v.dpr}`, cpu: v.cpu, quality: res.quality, gpu: res.gpuName.replace(/\s*\(.*$/, '').slice(0, 40),
      loadMs, loadMB: r2(bytes / 1e6), frames: F.length, fps: r2(F.length / (res.wall / 1000)),
      frameMs: { med: r2(q(iv, 0.5)), p95: r2(q(iv, 0.95)), p99: r2(q(iv, 0.99)), worst: r2(Math.max(0, ...iv)), over33: iv.filter((x) => x > 33.4).length, over50: iv.filter((x) => x > 50).length },
      jsMs: r2(avg(F.map((f) => f.js))),
      split: Object.fromEntries(['phys', 'pre', 'wstep', 'post', 'dt', 'render', 'hud', 'view', 'fx', 'props', 'winch'].map((k) => [k, r2(avg(F.map((f) => f[k])))])),
      stepsPerFrame: r2(steps / F.length), simRate: r2((steps / 200) / (res.wall / 1000)),
      gpuMs: (() => { const g = F.map((f) => f.gpu).filter((x) => x >= 0); return g.length ? r2(q(g, 0.5)) : null; })(),
      calls: Math.round(avg(F.map((f) => f.calls))), tris: Math.round(avg(F.map((f) => f.tris))),
      canvas: res.canvas.join('x'), internal: `${res.internal[0]}x${res.internal[1]} /${res.internal[2]} msaa${res.internal[3]}`, shadow: res.shadow,
      heapMBps: r2(heapUp / 1e6 / (res.wall / 1000)), gcs, kmh: Math.round(res.speed), gov: res.gov, paused: res.paused, menu: res.menu, timerQuery: hasTq, errors: errors.slice(0, 3),
    };
    console.error(JSON.stringify(row));
    out.push(row);
    await ctx.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
