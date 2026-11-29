// Settings > Graphics (Auto / Low / Medium / High) in the game: defaults, saving, the old-save
// migration, what each choice does to the pipeline and the sun's shadow, and Auto's start on a
// software renderer. Run against a dev server or a production preview.
//   CHROME=<chromium.exe> PORT=<port> node test/qualitybrowser.mjs
import { chromium } from 'playwright';
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const KEY = 'lowrange.settings.v1';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], SW = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

async function open(args, saved, { w = 1600, h = 900 } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.removeItem('lowrange.quality.auto.v1'); if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } }, [KEY, saved]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=park`);
  await page.waitForFunction(() => window.__game && window.__game.car && !document.getElementById('loading'), null, { timeout: 300000, polling: 200 });
  const state = () => page.evaluate(() => { const g = window.__game, px = g.gfx.pixels, sun = g.gfx.sun; return { q: g.quality, scale: px.scale, msaa: px.rt.samples, shadow: sun.castShadow ? sun.shadow.mapSize.x : 0, far: g.gfx.camera.far, fog: g.gfx.scene.fog.far, thick: px.post.uniforms.uThick.value.x, saved: JSON.parse(localStorage.getItem('lowrange.settings.v1') || '{}'), on: [...document.querySelectorAll('#lrSettings [data-k=quality] button.on')].map((b) => b.dataset.v), now: document.querySelector('#lrSettings [data-qnow]')?.textContent }; });
  return { browser, page, errors, state };
}

{ // fresh: Auto, on High, the full look
  const { browser, page, errors, state } = await open(GPU, null);
  let s = await state();
  check(s.q.mode === 'auto' && s.q.id === 'high' && s.scale === 1 && s.msaa === 4 && s.shadow === 2048 && s.far === 900 && s.fog === 520 && s.thick > 0, `fresh start: Auto on High (scale ${s.scale}, msaa ${s.msaa}, shadow ${s.shadow}, far ${s.far}, fog ${s.fog})`);
  await page.keyboard.press('F10');
  s = await state();
  check(s.on.length === 1 && s.on[0] === 'auto' && /High/.test(s.now), `settings shows AUTO lit and "${s.now}"`);
  await page.click('#lrSettings [data-k=quality] [data-v=low]');
  s = await state();
  check(s.q.mode === 'low' && s.scale === 2 && s.msaa === 0 && s.shadow === 1024 && s.far === 540 && s.thick === 0 && s.saved.quality === 'low' && s.saved.qv === 2 && s.now === '', `Low: pixel scale 2, no MSAA, shadow 1024, far ${s.far}, saved (${JSON.stringify({ quality: s.saved.quality, qv: s.saved.qv })})`);
  await page.click('#lrSettings [data-k=quality] [data-v=medium]');
  s = await state();
  check(s.q.mode === 'medium' && s.scale === 2 && s.shadow === 2048 && s.far === 720, `Medium: pixel scale 2, shadow 2048, far ${s.far}`);
  await page.click('#lrSettings [data-k=quality] [data-v=high]');
  s = await state();
  check(s.q.mode === 'high' && s.scale === 1 && s.msaa === 4 && s.shadow === 2048 && s.far === 900, `High: the full look again`);
  await page.reload();
  await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 300000 });
  s = await state();
  check(s.q.mode === 'high', `High is kept over a reload (qv 2 save is not migrated)`);
  await page.evaluate(() => window.__setRung(5));
  s = await state();
  check(s.shadow === 0 && s.scale === 3, `lowest rung: no sun shadows, pixel scale 3`);
  await page.evaluate(() => window.__setRung(null));
  s = await state();
  check(s.shadow === 2048 && s.scale === 1, `and back`);
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`);
  await browser.close();
}
{ // a save from before Auto (every key stored, quality 'high' = the old default) moves to Auto; Low stays
  for (const [saved, want] of [[{ quality: 'high', pixelSize: 1, volume: 0.5, mute: false, showFps: false, look: 'soft' }, 'auto'], [{ quality: 'low', volume: 0.5 }, 'low'], [{ quality: 'ultra' }, 'auto']]) {
    const { browser, state } = await open(GPU, JSON.stringify(saved));
    const s = await state();
    check(s.q.mode === want, `old save quality '${saved.quality}' -> '${s.q.mode}'`);
    await browser.close();
  }
}
{ // software GL: Auto starts on the lowest rung
  const { browser, state } = await open(SW, null, { w: 1280, h: 720 });
  const s = await state();
  check(s.q.mode === 'auto' && s.q.id === 'lowest', `SwiftShader: Auto starts on '${s.q.id}' (scale ${s.scale})`);
  await browser.close();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
