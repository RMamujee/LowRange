// The HUD's cached boards / parchment / plates (src/hud/px.js) give the same pixels as drawing them
// a pixel at a time, at every size and seed the HUD uses, on the GPU and the software canvas.
//   CHROME=<chromium.exe> PORT=<vite dev port> node test/hudcache.mjs
import { chromium } from 'playwright';
let fails = 0;
for (const [name, args] of [['gpu', ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']], ['software', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-accelerated-2d-canvas']]]) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
  const page = await browser.newPage();
  await page.goto(`http://localhost:${process.env.PORT || 5199}/src/hud/tinyfont.js`);
  const r = await page.evaluate(async () => {
    const px = await import('/src/hud/px.js');
    const sizes = [[283, 77, 4], [216, 62, 6], [136, 46, 14], [120, 166, 8], [120, 46, 17], [112, 46, 17], [436, 242, 9], [97, 24, 12], [301, 34, 12], [40, 21, 31]];
    const cases = [];
    for (const [w, h, seed] of sizes) {
      cases.push(['board', w, h, (g, x, y) => px.board(g, x, y, w, h, { seed }), (g, x, y) => px.boardPixels(g, x, y, w, h, seed, 9, true)]);
      cases.push(['board plank 30 no nails', w, h, (g, x, y) => px.board(g, x, y, w, h, { seed, plankH: 30, nails: false }), (g, x, y) => px.boardPixels(g, x, y, w, h, seed, 30, false)]);
      cases.push(['paper', w - 8, h - 8, (g, x, y) => px.paper(g, x, y, w - 8, h - 8, seed), (g, x, y) => px.paperPixels(g, x, y, w - 8, h - 8, seed)]);
      cases.push(['plate', 22, 40, (g, x, y) => px.plate(g, x, y, 22, 40, { screws: seed % 2 === 0 }), (g, x, y) => px.platePixels(g, x, y, 22, 40, seed % 2 === 0)]);
    }
    const out = [];
    for (const [kind, w, h, cached, direct] of cases) {
      const A = px.mk(w + 10, h + 10), B = px.mk(w + 10, h + 10);
      cached(A.g, 5, 3); cached(A.g, 5, 3); // the second call is the one from the cache
      direct(B.g, 5, 3);
      const a = A.g.getImageData(0, 0, A.w, A.h).data, b = B.g.getImageData(0, 0, B.w, B.h).data;
      let diff = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
      out.push({ kind, w, h, diff });
    }
    // timing: the driving HUD's backgrounds, direct vs cached
    const C = px.mk(300, 170), t0 = performance.now();
    for (let i = 0; i < 20; i++) { px.boardPixels(C.g, 0, 0, 283, 77, 4); px.boardPixels(C.g, 0, 0, 216, 62, 6); px.boardPixels(C.g, 0, 0, 120, 166, 8, 9, false); px.paperPixels(C.g, 4, 4, 112, 36, 11); }
    C.g.getImageData(0, 0, 1, 1);
    const t1 = performance.now();
    for (let i = 0; i < 20; i++) { px.board(C.g, 0, 0, 283, 77, { seed: 4 }); px.board(C.g, 0, 0, 216, 62, { seed: 6 }); px.board(C.g, 0, 0, 120, 166, { seed: 8, nails: false }); px.paper(C.g, 4, 4, 112, 36, 11); }
    C.g.getImageData(0, 0, 1, 1);
    const t2 = performance.now();
    return { out, directMs: (t1 - t0) / 20, cachedMs: (t2 - t1) / 20 };
  });
  const bad = r.out.filter((c) => c.diff);
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${name} canvas: ${r.out.length} cases identical${bad.length ? `, except ${bad.map((c) => `${c.kind} ${c.w}x${c.h} (${c.diff} bytes)`).join(', ')}` : ''}; one HUD redraw's backgrounds ${r.directMs.toFixed(2)} ms -> ${r.cachedMs.toFixed(2)} ms`);
  if (bad.length) fails++;
  await browser.close();
}
console.log(fails ? 'FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
