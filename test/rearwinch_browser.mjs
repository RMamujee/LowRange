// The rear winch in the game (src/winch/): ; swaps front <-> rear, the board's title and its Rear /
// Front key, anchors offered behind the truck, hold K hooks the rear line, U winches in (the rope leaves
// from the rear fairlead), no swap while hooked, L unhooks, the board key swaps back, no console errors.
// A recovery post is put 12 m behind the truck (through the finder's extra-anchor hook, as multiplayer
// adds trucks) so the check does not depend on where the spawn is.
// Usage: CHROME=... PORT=5241 [QS='?map=snow'] node test/rearwinch_browser.mjs [shotdir]
import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
let fails = 0;
const check = (ok, msg) => { console.log(ok ? '  ok  ' : '  FAIL', msg); if (!ok) fails++; };
const base = `http://localhost:${process.env.PORT || 5199}/`;
const shots = process.argv[2];

const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + (process.env.QS || ''), { waitUntil: 'load' });
await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 180000 });
await page.evaluate(async () => { document.querySelectorAll('.card')[0].click(); document.getElementById('goBtn').click(); await new Promise((r) => setTimeout(r, 2500)); });
const sleep = (ms) => page.evaluate((ms) => new Promise((r) => setTimeout(r, ms)), ms);
const info = () => page.evaluate(() => window.__game.winch.ctl.info());
const end = () => page.evaluate(() => window.__game.car.winch?.ws.end);
// held for a few frames: K / U / O / L are read from the held-key set once a frame (src/winch/controller.js)
const frames = (n) => page.evaluate((n) => new Promise((r) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : r()); f(); }), n);
const press = async (code) => { await page.keyboard.down(code); await frames(3); await page.keyboard.up(code); await frames(2); };

check(await end() === 'front' && (await info()).rear === true, 'starts on the front winch; the rig has a rear one');
await press('Semicolon');
check(await end() === 'rear' && (await info()).end === 'rear', '; swaps to the rear winch');
check(await page.evaluate(() => window.__game.winch.board.hits.some((h) => h.act === 'winchSwap')), 'the board shows a swap key');
if (shots) await page.locator('canvas.hud-winch').screenshot({ path: `${shots}/rearwinch_board_rear.png` });

// a post 12 m behind the truck, fed through the finder's extra-anchor hook
await page.evaluate(() => {
  const g = window.__game, c = g.car.chassis, p = c.translation(), q = c.rotation();
  const bx = 2 * (q.x * q.z + q.w * q.y), bz = 1 - 2 * (q.x * q.x + q.y * q.y); // chassis +z (the tail) in world
  const n = Math.hypot(bx, bz), x = p.x + (bx / n) * 12, z = p.z + (bz / n) * 12;
  const post = { kind: 'post', x, z, ground: p.y - 0.9, r: 0.08, h: 0.75, test: true };
  window.__rearPost = post;
  g.winch.ctl.finder.dynamic = () => [post];
});
const d = await page.evaluate(() => { const g = window.__game, d = g.car.dt; if (!d.running) d.startEngine(); return d.running; });
await sleep(1500);
await press('KeyK');
const aim = await page.evaluate(() => {
  const g = window.__game, ctl = g.winch.ctl, c = g.car.chassis, p = c.translation(), q = c.rotation();
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return { aiming: ctl.aiming, n: ctl.cands.length, behind: ctl.cands.map((k) => (k.a.x - p.x) * fx + (k.a.z - p.z) * fz < 0), hasPost: ctl.cands.some((k) => k.a === window.__rearPost) };
});
check(aim.aiming && aim.n > 0 && aim.behind.every(Boolean) && aim.hasPost, `K with the rear winch: ${aim.n} anchor(s) on offer, all behind the truck, the post among them`);
// hold K on the post
await page.evaluate(() => { const ctl = window.__game.winch.ctl; ctl.sel = Math.max(0, ctl.cands.findIndex((k) => k.a === window.__rearPost)); });
// held until it hooks (the game clamps a slow frame's dt, so a headless browser needs longer than 0.45 s)
await page.keyboard.down('KeyK');
await page.waitForFunction(() => window.__game.car.winch.hooked, null, { timeout: 15000 }).catch(() => {});
await page.keyboard.up('KeyK'); await sleep(100);
const hk = await page.evaluate(() => { const w = window.__game.car.winch; return { hooked: w.hooked, post: w.anchor?.anchor === window.__rearPost, end: w.ws.end }; });
check(hk.hooked && hk.post && hk.end === 'rear', 'hold K hooks the rear line to the post behind');
await press('Semicolon');
check(await end() === 'rear' && (await page.evaluate(() => window.__game.car.winch.hooked)), 'no swap while the line is out');
const p0 = await page.evaluate(() => ({ ...window.__game.car.chassis.translation() }));
await page.keyboard.down('KeyU');
// held until the truck has come 0.5 m (or 40 s: a headless browser runs the game slowly)
await page.waitForFunction((p0) => { const p = window.__game.car.chassis.translation(); return Math.hypot(p.x - p0.x, p.z - p0.z) > 0.5; }, p0, { timeout: 40000 }).catch(() => {});
const pull = await page.evaluate(() => {
  const g = window.__game, w = g.car.winch, v = g.winch.view, F = w.fairlead(), m = new (v.rope.matrixWorld.constructor)();
  v.rope.getMatrixAt(0, m); const e = m.elements; // the first segment's centre, half a segment from the fairlead
  return { state: w.state, L: w.L, ropes: v.rope.count, seg0: Math.hypot(e[12] - F.x, e[13] - F.y, e[14] - F.z), audio: { ...g.winch.audio } };
});
await page.keyboard.up('KeyU'); await sleep(100);
const p1 = await page.evaluate(() => ({ ...window.__game.car.chassis.translation() }));
const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
console.log(`     with U held: state ${pull.state}, line ${pull.L.toFixed(1)} m, moved ${moved.toFixed(2)} m, rope ${pull.ropes} segments, first segment ${pull.seg0.toFixed(2)} m from the rear fairlead, motor ${JSON.stringify(pull.audio)}`);
check(pull.ropes > 0 && pull.seg0 < 1, 'the rope is drawn from the rear fairlead');
check(moved > 0.3 && /PULLING|STALLED/.test(pull.state) && pull.audio.running, 'U winches the truck in towards the post behind, the motor runs');
if (shots) await page.screenshot({ path: `${shots}/rearwinch_pull.png` });
await press('KeyL');
check(!(await page.evaluate(() => window.__game.car.winch.hooked)), 'L unhooks the rear line');
// click the board's swap key
const clicked = await page.evaluate(() => {
  const b = window.__game.winch.board, h = b.hits.find((q) => q.act === 'winchSwap'); if (!h) return null;
  const r = b.cv.getBoundingClientRect(), [W, H] = [b.cv.width, b.cv.height];
  return { x: r.left + ((h.x + h.w / 2) * r.width) / W, y: r.top + ((h.y + h.h / 2) * r.height) / H };
});
if (clicked) await page.mouse.click(clicked.x, clicked.y);
await sleep(150);
check(clicked && await end() === 'front', 'the board key swaps back to the front winch');
if (shots) await page.locator('canvas.hud-winch').screenshot({ path: `${shots}/rearwinch_board_front.png` });
check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
