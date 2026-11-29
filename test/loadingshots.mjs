// The HD loading screen for every shot at several screen shapes (needs a dev server):
//   node test/loadingshots.mjs [outDir] [port]
// Checks that the art plate and its settle sheet load (no failed requests, no page errors), that the overlay
// canvas is an integer upscale, and saves <shot>-<size>.png.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const out = process.argv[2] || 'test/shots/loadingshots';
const port = process.argv[3] || '5599';
mkdirSync(out, { recursive: true });
const SIZES = [
  { name: '1920x1080', viewport: { width: 1920, height: 1080 } },
  { name: '2560x1440', viewport: { width: 2560, height: 1440 } },
  { name: '3440x1440', viewport: { width: 3440, height: 1440 } },
  { name: '3840x1080', viewport: { width: 3840, height: 1080 } },   // 32:9: the Cruiser needs edge extension here
  { name: 'phone-390x844@3x', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
];
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
let bad = 0;
for (const shot of ['lc70', 'taco', 'wrx']) {
  for (const sz of SIZES) {
    const { name, ...opts } = sz;
    const page = await browser.newPage(opts);
    const errors = [], art = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.url().includes('/loading/')) art.push(`${r.status()} ${r.url().split('/loading/')[1]}`); });
    await page.goto(`http://localhost:${port}/?loader&shot=${shot}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => document.querySelector('#lr-load canvas.ui'), null, { timeout: 15000 });
    await page.waitForTimeout(2500);
    const info = await page.evaluate(() => {
      const [a, u] = document.querySelectorAll('#lr-load canvas');
      const dpr = devicePixelRatio;
      return { dpr, art: [a.width, a.height], ui: [u.width, u.height], uiScale: (parseFloat(u.style.width) * dpr) / u.width };
    });
    const file = `${out}/${shot}-${name}.png`;
    await page.screenshot({ path: file });
    const okArt = art.length >= 1 && art.every((s) => s.startsWith('200') || s.startsWith('304'));
    const okScale = Math.abs(info.uiScale - Math.round(info.uiScale)) < 1e-6;
    if (!okArt || !okScale || errors.length) bad++;
    console.log(shot, name, `art ${info.art.join('x')} ui ${info.ui.join('x')} x${info.uiScale}`, art.join(', '),
      errors.length ? `ERRORS ${errors.slice(0, 3)}` : '', okArt && okScale ? '' : 'FAIL');
    await page.close();
  }
}
await browser.close();
console.log(bad ? `${bad} FAILED` : 'all ok');
process.exit(bad ? 1 : 0);
