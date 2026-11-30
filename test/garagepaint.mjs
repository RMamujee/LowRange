// Garage paint and wheel colour in a real browser, every rig: a body / wheel swatch picked by mouse and by
// keyboard shows as selected, the garage preview takes the colour, the truck driven afterwards has it,
// and it stays through a respawn (Backspace), a restart (Y, on The Gauntlet), a vehicle switch and back,
// a reload and a map switch. The colour is read from what is drawn: the share of the body's visible paint
// surface whose texel is a shade of the chosen colour (test/lib/paint_share.js).
//   CHROME=<chrome.exe> PORT=<dev server> node test/garagepaint.mjs [outdir]   (outdir: screenshots)
import { chromium } from 'playwright';
import { installPaintShare } from './lib/paint_share.js';

const PORT = process.env.PORT || 5199, out = process.argv[2];
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(installPaintShare);
const sleep = (ms) => page.waitForTimeout(ms);
const boot = async (map = 'park') => {
  await page.goto(`http://localhost:${PORT}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 120000 });
};
await boot();
await page.evaluate(() => localStorage.clear());
await boot();
const RIGS = await page.evaluate(async () => (await import('/src/specs.js')).VEHICLES.map((v) => v.id));
const hexs = (c) => '#' + c.toString(16).padStart(6, '0');
// what is drawn: the driven truck's and the garage preview's body
const shareTruck = (c) => page.evaluate((c) => window.__paintShare(window.__game.view.body, c), c);
const sharePreview = (c) => page.evaluate((c) => window.__paintShare(window.__game.garage.view.body, c), c);
// the wheel colour: the glTF wheel's rim faces are a child mesh with a recoloured texture (vehicle_view.js tintWheelRim);
// whether its most used texel is a shade of the chosen colour (chromaticity within 0.1)
const rimOf = (which, color) => page.evaluate(([which, color]) => {
  const v = which === 'preview' ? window.__game.garage.view : window.__game.view;
  let m = null; v.wheels[0].traverse((o) => { if (o.name === 'WheelRim' && o.visible) m = o.material; });
  if (!m?.map?.image) return null;
  const img = m.map.image, cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
  const px = cx.getImageData(0, 0, cv.width, cv.height).data, hist = new Map();
  for (let o = 0; o < px.length; o += 4) { const k = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2]; hist.set(k, (hist.get(k) || 0) + 1); }
  const top = [...hist].sort((a, b) => b[1] - a[1])[0][0];
  const lum = (r, g, b) => Math.max(1, 0.3 * r + 0.59 * g + 0.11 * b), ch = (k) => { const r = (k >> 16) & 255, g = (k >> 8) & 255, b = k & 255, l = lum(r, g, b); return [r / l, g / l, b / l]; };
  const a = ch(top), b = ch(color);
  return { name: m.name, top: '#' + top.toString(16).padStart(6, '0'), match: Math.max(...a.map((x, i) => Math.abs(x - b[i]))) <= 0.1 };
}, [which, color]);
const openGarage = async (i) => {
  if (await page.evaluate(() => !window.__game.paused && document.getElementById('menu').classList.contains('hidden'))) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.evaluate((i) => { document.querySelectorAll('.card')[i].click(); document.getElementById('garageBtn').click(); }, i);
  await page.waitForFunction(() => window.__game.garage.isOpen && window.__game.garage.view, null, { timeout: 20000 });
};
const swatch = (key, color) => `#gOpts .chip.swatch[data-key="${key}"][title="${color === null ? 'Stock' : hexs(color)}"]`;
const selected = (key) => page.evaluate((key) => [...document.querySelectorAll(`#gOpts .chip.swatch[data-key="${key}"]`)].filter((c) => c.classList.contains('on') && c.getAttribute('aria-pressed') === 'true').map((c) => c.title), key);
const drive = async () => { await page.click('#gDrive'); await page.waitForFunction(() => !window.__game.garage.isOpen && !window.__game.paused, null, { timeout: 20000 }); await sleep(600); };
const shot = async (name) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };

const RED = 0xb33a2b, TEAL = 0x3f7f8f, CREAM = 0xe9e4d4, GOLD = 0xc9a43a;
for (let i = 0; i < RIGS.length; i++) {
  const id = RIGS[i];
  await openGarage(i);
  const stock = await sharePreview(RED);
  // mouse: body red, wheels gold
  await page.click(swatch('paint', RED));
  await sleep(300);
  const selM = await selected('paint'), prevRed = await sharePreview(RED);
  check(selM.length === 1 && selM[0] === hexs(RED), `${id}: a body swatch clicked is the one shown selected (${JSON.stringify(selM)})`);
  check(prevRed > 0.3 && stock < 0.15, `${id}: the garage preview turns ${hexs(RED)} (${(stock * 100).toFixed(0)}% -> ${(prevRed * 100).toFixed(0)}% of the paint surface)`);
  await page.click(swatch('rim', GOLD)); await sleep(300);
  const selR = await selected('rim'), rimP = await rimOf('preview', GOLD);
  check(selR.length === 1 && selR[0] === hexs(GOLD) && rimP?.match, `${id}: a wheel swatch clicked is shown selected and the preview's rims are ${hexs(GOLD)} (${JSON.stringify(selR)}, rim texel ${rimP?.top})`);
  // keyboard: focus another body swatch, Enter
  await page.focus(swatch('paint', i === 1 ? TEAL : CREAM));
  await page.keyboard.press('Enter'); await sleep(300);
  const want = i === 1 ? TEAL : CREAM;
  const selK = await selected('paint'), focusK = await page.evaluate(() => document.activeElement?.title);
  const prevK = await sharePreview(want);
  check(selK.length === 1 && selK[0] === hexs(want) && focusK === hexs(want), `${id}: keyboard (focus + Enter) selects ${hexs(want)}, shown selected, focus stays on it (${JSON.stringify(selK)}, focus ${focusK})`);
  check(prevK > 0.3, `${id}: ... and the preview turns ${hexs(want)} (${(prevK * 100).toFixed(0)}%)`);
  // back to red for the drive
  await page.click(swatch('paint', RED)); await sleep(200);
  await drive();
  const onTrail = await shareTruck(RED), rimT = await rimOf('truck', GOLD);
  check(onTrail > 0.3, `${id}: the truck driven after the garage is ${hexs(RED)} (${(onTrail * 100).toFixed(0)}%)`);
  check(rimT?.match, `${id}: ... with ${hexs(GOLD)} rims (rim texel ${rimT?.top})`);
  await page.evaluate(() => { const g = window.__game; g.cam.yaw = 1.2; g.cam.pitch = 0.2; g.cam.dist = 7; g.cam.lastDrag = 1e9; });
  await sleep(500); await shot(`paint_${id}`);
  // respawn (Backspace): a new, repaired truck keeps the paint
  await page.keyboard.press('Backspace'); await sleep(1200);
  check(await shareTruck(RED) > 0.3, `${id}: Backspace (respawn, repaired) keeps the paint`);
}
// the stock swatch puts the stock look back
await openGarage(0);
await page.click(swatch('paint', null)); await sleep(300);
check((await selected('paint'))[0] === 'Stock' && (await sharePreview(RED)) < 0.15, 'the Stock swatch puts the stock body back');
await page.click(swatch('paint', RED)); await sleep(300);
await drive();
// vehicle switch and back
await page.keyboard.press('Escape'); await sleep(300);
await page.evaluate(() => document.querySelectorAll('.card')[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); await sleep(1500);
const other = await page.evaluate(() => window.__game.car.spec.id);
await page.keyboard.press('Escape'); await sleep(300);
await page.evaluate(() => document.querySelectorAll('.card')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); await sleep(1500);
check(await page.evaluate(() => window.__game.car.spec.id) === RIGS[0] && other === RIGS[1] && (await shareTruck(RED)) > 0.3, `switch to ${other} and back to ${RIGS[0]}: still ${hexs(RED)}`);
// reload
await boot();
await page.evaluate(() => { document.querySelectorAll('.card')[0].click(); document.getElementById('goBtn').click(); }); await sleep(1500);
check(await shareTruck(RED) > 0.3, 'after a reload (saved build): still painted');
// map switch: The Gauntlet, and Y (restart the stage) there
await boot('crawl');
await page.evaluate(() => { document.querySelectorAll('.card')[0].click(); document.getElementById('goBtn').click(); }); await sleep(1500);
check(await shareTruck(RED) > 0.3, 'on another map (The Gauntlet): still painted');
await page.keyboard.press('KeyY'); await sleep(1500);
check(await shareTruck(RED) > 0.3, 'Y (restart, repaired) on The Gauntlet: still painted');
const errs = errors.filter((e) => !/favicon/.test(e));
check(errs.length === 0, `no console or page errors${errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''}`);
await page.evaluate(() => localStorage.clear());
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
