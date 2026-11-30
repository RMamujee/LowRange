// The README's images (docs/readme/*.webp): the three rigs side by side, and real in-game shots of the
// maps, a crawl with the HUD, mud, the winch and a multiplayer room. Everything is the game's own
// renderer on the real maps and trucks; the trucks are posed with the game's own calls (a reset onto a
// trail, then the physics settles them; mud and the winch line come from actually driving and winching).
// Needs a dev server and Chrome:
//   CHROME=<chrome.exe> PORT=<port> GPU=1 node test/readmeshots.mjs [outdir=docs/readme] [names,...]
// GPU=1 (recommended) asks for the real GPU. Each shot is rendered large and 16:9 (2560x1440, or 3200x1800
// for shots with the HUD, so the pixel HUD halves exactly), then downscaled in the browser and saved as
// WebP (the canvas encoder writes no metadata). KEEP=1 also keeps the full-size PNGs under test/shots/readme/.
// P_<name>='{"fov":30}' overrides a shot's parameters (for framing experiments).
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { installReadmeHelpers } from './lib/readme_page.js';

const PORT = process.env.PORT || 5199;
const out = process.argv[2] || 'docs/readme';
const only = (process.argv[3] || '').split(',').filter(Boolean);
const KEEP = process.env.KEEP === '1';
mkdirSync(out, { recursive: true });
if (KEEP) mkdirSync('test/shots/readme', { recursive: true });
const args = [...(process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--enable-unsafe-swiftshader']),
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// garage paints (src/garage.js PAINTS)
const RED = 0xb33a2b, ORANGE = 0xe46a1e, YELLOW = 0xe8a020, TEAL = 0x3f7f8f, BLUE = 0x1f4fa8, CREAM = 0xe9e4d4;
const BIG = { w: 2560, h: 1440 }, HUD = { w: 3200, h: 1800 };

// ---------------------------------------------------------------- the shots
// run(P) is evaluated in the page with the game loaded and driving (window.__rs: test/lib/readme_page.js)
const SHOTS = [
  {
    // the three rigs at Eagle Point on Redwall Mesa, the basin and the dunes behind
    name: 'lineup', map: 'desert', size: BIG, outW: 1920,
    P: { sp: 'eagle-point', dyaw: 1.3, off: 3, spacing: 4.8, stagger: 2.0, ca: -0.62, D: 17, H: 2.2, ly: 1.3, fov: 28, rigs: [['taco', RED], ['lc70', TEAL], ['wrx', CREAM]] },
    async run(P) {
      const rs = window.__rs, g = window.__game, T = await rs.T();
      const s0 = g.spawns.find((s) => s.id === P.sp), yaw = s0.yaw + P.dyaw;
      const f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)];
      const sp = { x: s0.x + r[0] * (P.off || 0), z: s0.z + r[1] * (P.off || 0) }; // the middle of the line-up
      const slots = [[-P.spacing, -P.stagger], [0, 0], [P.spacing, P.stagger]];
      const at = [];
      for (let k = 0; k < 3; k++) {
        const [id, paint] = P.rigs[k], [lat, fwd] = slots[k];
        await rs.rig(id, { paint });
        at.push(await rs.place(sp.x + r[0] * lat + f[0] * fwd, sp.z + r[1] * lat + f[1] * fwd, yaw));
        if (k < 2) await rs.freeze(); // a display-only copy stays; the next rig is driven
      }
      const cx = sp.x + (f[0] * Math.cos(P.ca) + r[0] * Math.sin(P.ca)) * P.D, cz = sp.z + (f[1] * Math.cos(P.ca) + r[1] * Math.sin(P.ca)) * P.D;
      const gy = T.heightAt(sp.x, sp.z);
      rs.setCam({ pos: [cx, Math.max(T.heightAt(cx, cz), gy) + P.H, cz], look: [sp.x, gy + P.ly, sp.z], fov: P.fov });
      return at.map((a) => `y ${a.y.toFixed(2)} at rest ${a.speed < 0.05}`).join(', ');
    },
  },
  {
    // the Cruiser twisted up on The Spine, a double-black stage of The Gauntlet
    name: 'articulation', map: 'crawl', size: BIG,
    P: { rig: 'lc70', paint: TEAL, trail: 'The Gauntlet', s: 469.4, lat: 1.5, cam: [0.75, 0.1, 8.5, 0.4, 42] },
    async run(P) {
      const rs = window.__rs;
      await rs.rig(P.rig, { paint: P.paint }); rs.crawlSetup(true);
      const r = await rs.bestTwist(P.trail, P.s, P.s, 1, { lat: P.lat });
      const [az, el, d, up, fov] = P.cam;
      await rs.orbit(az, el, d, { up, fov });
      return `twist ${r.now.twist.toFixed(2)} m, roll ${r.now.roll.toFixed(0)}, pitch ${r.now.pitch.toFixed(0)}`;
    },
  },
  {
    // the Pickup on Basalt Garden (Coralume Island), from the game's chase camera, HUD on
    name: 'hud', map: 'jungle', size: HUD, hud: true,
    P: { rig: 'taco', paint: RED, trail: 'Basalt Garden', s0: 60, s1: 340, n: 14, chase: [0.7, 0.3, 9] },
    async run(P) {
      const rs = window.__rs;
      await rs.rig(P.rig, { paint: P.paint }); rs.crawlSetup();
      const r = await rs.bestTwist(P.trail, P.s0, P.s1, P.n);
      rs.chase(...P.chase);
      return `s ${r.best.s.toFixed(0)}, twist ${r.now.twist.toFixed(2)} m (${r.tries})`;
    },
  },
  {
    // the Cruiser after driving into Bog Run (Trail Park): ruts and a mud coat from the game's own mud
    name: 'mud', map: 'park', size: BIG,
    P: { rig: 'lc70', paint: YELLOW, trail: 'Bog Run', from: -6, drive: 15000, cam: [0.85, 0.2, 8.5, 0.5, 42] },
    async run(P) {
      const rs = window.__rs, g = window.__game, T = await rs.T();
      await rs.rig(P.rig, { paint: P.paint }); rs.crawlSetup(true);
      const path = T.TRAILS.find((t) => t.name === P.trail);
      let first = -1;
      for (let s = 0; s < path.length && first < 0; s += 2) { const a = await rs.along(P.trail, s); if (T.materialAt(a.x, a.z) === 3) first = s; } // MAT.MUD
      const a = await rs.along(P.trail, first + P.from);
      await rs.place(a.x, a.z, a.yaw);
      await rs.tap('KeyP'); await rs.sleep(200); // parking brake off
      await rs.tap('ArrowUp'); await rs.sleep(200); // first gear (4-Low)
      const s1 = await rs.drive(P.trail, first + P.from, P.drive);
      rs.key('keydown', 'KeyS'); await rs.sleep(1500); rs.key('keyup', 'KeyS');
      const [az, el, d, up, fov] = P.cam;
      await rs.orbit(az, el, d, { up, fov });
      return `bog from s ${first}, drove to ${s1.toFixed(0)}, body mud ${g.fx.bodyMud.toFixed(2)}`;
    },
  },
  {
    // the Pickup winching itself up the granite tiers of Widowmaker Falls (Trail Park)
    name: 'winch', map: 'park', size: BIG,
    P: { rig: 'taco', paint: BLUE, trail: 'Widowmaker Falls', s: 395, pull: 4000, side: 1, D: 4, H: 4.2, back: 10.5, mid: 0.45, fov: 44 },
    async run(P) {
      const rs = window.__rs, g = window.__game, T = await rs.T();
      await rs.rig(P.rig, { paint: P.paint }); rs.crawlSetup();
      const a = await rs.along(P.trail, P.s);
      await rs.place(a.x, a.z, a.yaw);
      const ctl = g.winch.ctl;
      ctl.aim(); ctl.hook(); // the best anchor the game offers ahead
      if (!ctl.w?.hooked) throw new Error('winch: no anchor');
      g.winch.action('winchIn');
      await rs.sleep(P.pull);
      const w = ctl.w, A = w.anchor, p = g.car.chassis.translation();
      const dx = A.x - p.x, dz = A.z - p.z, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
      // behind the truck and off to one side, looking up the line
      const mx = p.x + dx * P.mid, mz = p.z + dz * P.mid, my = p.y + (A.y - p.y) * P.mid;
      const cx = p.x - ux * P.back - uz * P.side * P.D, cz = p.z - uz * P.back + ux * P.side * P.D;
      rs.setCam({ pos: [cx, Math.max(p.y + P.H, T.heightAt(cx, cz) + 1), cz], look: [mx, my, mz], fov: P.fov });
      return `${A.kind ?? 'anchor'} ${L.toFixed(1)} m away, load ${(g.winch.audio.load * 100).toFixed(0)}%, ${w.state}`;
    },
  },
  {
    // the Cruiser in the granite tors of Tortoise Domes (Sunfall Basin), the trail's sign behind
    name: 'desert', map: 'desert', size: BIG,
    P: { rig: 'lc70', paint: CREAM, trail: 'Tortoise Domes', s0: 56, s1: 78, n: 8, cam: [0.8, 0.35, 12, 0.5, 44] },
    async run(P) {
      const rs = window.__rs;
      await rs.rig(P.rig, { paint: P.paint }); rs.crawlSetup(true);
      const r = await rs.bestTwist(P.trail, P.s0, P.s1, P.n);
      const [az, el, d, up, fov] = P.cam;
      await rs.orbit(az, el, d, { up, fov });
      return `s ${r.best.s.toFixed(0)}, twist ${r.now.twist.toFixed(2)} m (${r.tries})`;
    },
  },
  { name: 'multiplayer', multi: true },
];

// ---------------------------------------------------------------- the browser
const browser = await chromium.launch({ executablePath: process.env.CHROME, args });
const errors = [];
let bad = 0;

async function newGamePage(b, size, { net = '', name = null, map = 'park', bridge = null } = {}) {
  const ctx = await b.newContext({ viewport: { width: size.w, height: size.h } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${map}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(`${map}: ${m.text()}`); });
  if (bridge) await bridge(page);
  await page.addInitScript(installReadmeHelpers);
  if (name) await page.addInitScript((n) => localStorage.setItem('lowrange.net.name', n), name);
  await page.goto(`http://localhost:${PORT}/?map=${map}${net}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.car && window.__rs, null, { timeout: 180000 });
  return page;
}
async function drive(page, hud) {
  await page.evaluate(async (hud) => {
    document.getElementById('goBtn').click();
    await window.__rs.sleep(1500);
    window.__setRung?.(0); // High, held (Auto would not step down on this machine anyway)
    window.__rs.hud(hud);
  }, hud);
}

// downscale a PNG in the browser and encode it as WebP (as small as it can go above a quality floor)
async function encode(png, w, h, file) {
  const page = await browser.newPage();
  const res = await page.evaluate(async ({ b64, w, h }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    // halve while more than twice the target (a box filter at each step), then one smooth step
    let src = img, sw = img.width, sh = img.height;
    while (sw / 2 >= w * 1.0 && sw / 2 >= w) { const c = new OffscreenCanvas(sw / 2, sh / 2), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, sw / 2, sh / 2); src = c; sw /= 2; sh /= 2; }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h);
    const tries = [];
    for (const q of [0.9, 0.86, 0.82, 0.78, 0.74, 0.7]) {
      const blob = await new Promise((r) => c.toBlob(r, 'image/webp', q));
      tries.push({ q, size: blob.size });
      if (blob.size <= 380 * 1024 || q === 0.7) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return { b64: btoa(s), q, tries };
      }
    }
  }, { b64: png.toString('base64'), w, h });
  await page.close();
  const buf = Buffer.from(res.b64, 'base64');
  writeFileSync(file, buf);
  return { q: res.q, kb: Math.round(buf.length / 1024) };
}

async function save(name, png, outW = 1600) {
  if (KEEP) writeFileSync(`test/shots/readme/${name}.png`, png);
  const outH = Math.round(outW * 9 / 16);
  const r = await encode(png, outW, outH, `${out}/${name}.webp`);
  console.log(`  ${out}/${name}.webp ${outW}x${outH}, ${r.kb} KB (WebP q ${r.q})`);
}

async function single(S) {
  const page = await newGamePage(browser, S.size, { map: S.map });
  await drive(page, !!S.hud);
  const P = { ...S.P, ...JSON.parse(process.env[`P_${S.name}`] || '{}') }; // P_<name>='{...}': try other values
  const note = await page.evaluate(S.run, P);
  await sleep(2500); // the camera and the effects settle
  const png = await page.screenshot({ type: 'png' });
  console.log(`${S.name} (${S.map}): ${note}`);
  await save(S.name, png, S.outW);
  await page.context().close();
}

// Two players in one room over the loopback transport (?net=loop: a BroadcastChannel, bridged between two
// browser processes by this script as test/net_browser.mjs does, so each page renders at full rate).
// A creates the room from the Multiplayer panel, B joins with the invite link; both drive. B parks beside A;
// the shot is A's screen with the HUD: B's truck with its name tag, B's pip on the minimap.
async function multiplayer() {
  const browserB = await chromium.launch({ executablePath: process.env.CHROME, args });
  const pages = [];
  const bridge = async (page) => {
    pages.push(page);
    await page.exposeBinding('__bcSend', async (src, name, data) => {
      for (const p of pages) if (p !== page) p.evaluate(([n, d]) => window.__bcDeliver?.(n, d), [name, data]).catch(() => {});
    });
    await page.addInitScript(() => {
      const chans = [];
      const pack = (d) => (d && d.d instanceof Uint8Array ? { ...d, d: { u8: Array.from(d.d) } } : d);
      const unpack = (d) => (d && d.d && Array.isArray(d.d.u8) ? { ...d, d: new Uint8Array(d.d.u8) } : d);
      window.BroadcastChannel = class {
        constructor(name) { this.name = name; this.onmessage = null; this.closed = false; chans.push(this); }
        postMessage(d) { if (!this.closed) window.__bcSend(this.name, pack(d)); }
        close() { this.closed = true; }
      };
      window.__bcDeliver = (name, d) => { for (const c of chans) if (c.name === name && !c.closed && c.onmessage) c.onmessage({ data: unpack(d) }); };
    });
  };
  const map = 'jungle';
  const P = { trail: 'Cliffside Ledge', sA: 30, sB: 40, latB: -2.6, A: ['taco', ORANGE], B: ['wrx', BLUE], chase: [1.0, 0.24, 10] };
  const A = await newGamePage(browser, HUD, { net: '&net=loop', name: 'Sam', map, bridge });
  await A.click('#netBtn');
  await A.waitForSelector('#lrNet [data-act=create]', { timeout: 30000 });
  await A.click('#lrNet [data-act=create]');
  await A.waitForFunction(() => window.__net.session?.state.code, null, { timeout: 60000 });
  const code = await A.evaluate(() => window.__net.session.state.code);
  await A.keyboard.press('Escape');
  const B = await newGamePage(browserB, { w: 1280, h: 720 }, { net: `&room=${code}&net=loop`, name: 'Alex', map, bridge });
  await B.waitForFunction(() => window.__net?.session && document.querySelector('#lrNet [data-act=join-offer]'), null, { timeout: 120000 });
  await B.click('#lrNet [data-act=join-offer]');
  await B.waitForFunction(() => window.__net.session.state.code, null, { timeout: 60000 });
  await B.keyboard.press('Escape');
  await drive(A, true); await drive(B, false);
  const pose = (page, rig, s, lat) => page.evaluate(async ({ rig, trail, s, lat }) => {
    const rs = window.__rs;
    await rs.rig(rig[0], { paint: rig[1] }); rs.crawlSetup();
    const a = await rs.along(trail, s, lat);
    return rs.place(a.x, a.z, a.yaw);
  }, { rig, trail: P.trail, s, lat });
  await pose(A, P.A, P.sA, 0);
  await pose(B, P.B, P.sB, P.latB);
  let seen = false;
  for (let i = 0; i < 60 && !seen; i++) { seen = await A.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown)); if (!seen) await sleep(500); }
  if (!seen) throw new Error('multiplayer: A never drew B');
  await A.evaluate((c) => window.__rs.chase(...c), P.chase);
  await sleep(3000);
  const png = await A.screenshot({ type: 'png' });
  console.log(`multiplayer (${map}): room ${code}, B drawn on A's screen`);
  await save('multiplayer', png);
  await browserB.close();
}

for (const S of SHOTS) {
  if (only.length && !only.includes(S.name)) continue;
  try {
    if (S.multi) await multiplayer(); else await single(S);
  } catch (e) { console.log(`FAIL ${S.name}: ${e.message}`); bad++; }
}
await browser.close();
const errs = [...new Set(errors)];
console.log(errs.length ? `console / page errors:\n  ${errs.slice(0, 10).join('\n  ')}` : 'no console or page errors');
process.exit(bad || errs.length ? 1 : 0);
