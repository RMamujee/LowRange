// Another player's truck, in one page and with no network: what the newer wire bits and look fields
// draw. A hello whose car has studs goes through checkMsg (as room.js reads it) and the garage path
// session.js's specOf takes; a snapshot of the local truck with the headlights on and a taut line from
// the rear winch goes through encodeState / decodeState; a RemoteTruck draws the result beside the
// local truck. Checks: studs survive the checks and are on the remote truck's wheels, the flag byte
// carries F.LIGHTS (64) and F.REAR (128) at the same size, an older client's mask (63) keeps the old
// bits, the remote truck's head lenses light, brighter on high beam (rt.hi, set from the peer's
// hello / 'beam' message), no console errors. RemoteTruck / sampleTruck / the
// protocol are the game's; only the room plumbing (test/net_browser.mjs) is left out.
//   CHROME=<chrome.exe> PORT=<port> node test/net_look.mjs [shotdir]     (a dev server; ?map=snow at midnight)
import { chromium } from 'playwright';
const shots = process.argv[2];
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${process.env.PORT || 5199}/?map=snow&time=0`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game && window.__game.car, null, { timeout: 180000, polling: 250 });
await page.evaluate(async () => { document.querySelectorAll('.card')[1].click(); document.getElementById('goBtn').click(); await new Promise((r) => setTimeout(r, 2500)); });
const r = await page.evaluate(async () => {
  const P = await import('/src/net/protocol.js'), Sm = await import('/src/net/sample.js'), RV = await import('/src/net/remote_view.js');
  const { VEHICLES } = await import('/src/specs.js'), { applyBuild, sanitizeBuild } = await import('/src/garage.js');
  const g = window.__game, car = g.car, ids = new Set(VEHICLES.map((v) => v.id));
  const look = (studs) => ({ id: 'lc70', cfg: 0, tyreSize: 0, lift: 0, travel: 'stock', paint: null, rim: null, ...(studs === undefined ? {} : { studs }) });
  const hello = (car) => P.checkMsg({ t: 'hello', v: P.PROTO, id: 'abc', name: 'Remote', map: 'snow', car, rear: true }, ids);
  // session.js specOf, as written there
  const specOf = (c) => { const base = VEHICLES.find((v) => v.id === c.id); return applyBuild(base, sanitizeBuild(base, { tyreSize: c.tyreSize, lift: c.lift, travel: c.travel, paint: c.paint, rim: c.rim, studs: c.studs === true })); };
  const h = hello(look(true)), spec = specOf(h.car);
  const notTrue = [hello(look('yes')), hello(look(1)), hello(look())].map((m) => !!specOf(m.car).tire.studs);
  // our truck's snapshot: headlights on (high beam), a taut line from the rear winch
  const s = Sm.sampleTruck(car, P.newSnap(), { running: true, lights: 2, line: { rear: true, taut: true, anchor: { x: 0, y: 0, z: 0 }, L: 10 } });
  const buf = new Uint8Array(P.STATE_BYTES_HOOKED + 16), n = P.encodeState(s, buf), o = P.newSnap();
  const ok = P.decodeState(buf.subarray(0, n), o);
  o.p.x += 6;
  const rt = new RV.RemoteTruck(g.gfx.scene, spec, { color: '#5fd4c4' });
  window.__rt = rt; window.__rs = o;
  for (let i = 0; i < 5; i++) rt.update(o, g.gfx.camera, null, 0.016);
  let studs = 0; rt.view.root.traverse((m) => { if (m.isMesh && m.material?.metalness === 0.7 && m.material.color?.getHex() === 0xd9dee4) studs++; });
  const lit = rt.view.lamps?.state?.() ?? {};
  // lights off: the bit clears
  const s2 = Sm.sampleTruck(car, P.newSnap(), { running: true, lights: 0 }), o2 = P.newSnap(), n2 = P.encodeState(s2, buf); P.decodeState(buf.subarray(0, n2), o2);
  rt.update(o2, g.gfx.camera, null, 0.016); const off = rt.lamps.lights; rt.update(o, g.gfx.camera, null, 0.016);
  // [daynight] low / high beam: from the peer's hello / 'beam' message (session.js sets rt.hi), not the flag byte
  const glow = () => Math.max(...rt.view.lamps.headMats.map((m) => m.emissiveIntensity));
  rt.hi = false; rt.update(o, g.gfx.camera, null, 0.016); const low = { lights: rt.lamps.lights, glow: glow() };
  rt.hi = true; rt.update(o, g.gfx.camera, null, 0.016); const high = { lights: rt.lamps.lights, glow: glow() };
  rt.hi = false; rt.update(o, g.gfx.camera, null, 0.016);
  return { hasStuds: h.car.studs === true && !!spec.tire.studs, notTrue, n, hookedSize: P.STATE_BYTES_HOOKED, ok, flags: o.flags, F: P.F, old: o.flags & 63, lights: rt.lamps.lights, off, headLit: lit.headLit, headPanes: lit.headPanes, studs, low, high };
});
check(r.hasStuds, 'a hello with studs: checkMsg keeps them and the remote spec has studded tyres');
check(r.notTrue.every((v) => !v), `studs that are not a literal true (or absent) draw plain tyres (${r.notTrue})`);
check(r.studs >= 4, `the remote truck's wheels carry the stud meshes (${r.studs})`);
check(r.ok && r.n === r.hookedSize, `a hooked snapshot is the same size as before (${r.n} bytes) and decodes`);
check((r.flags & r.F.LIGHTS) && (r.flags & r.F.REAR) && (r.flags & r.F.HOOKED) && (r.flags & r.F.TAUT) && (r.flags & r.F.RUNNING), `headlights (64) and a rear line (128) ride in the flag byte with the older bits (flags ${r.flags})`);
check(r.old === (r.F.HOOKED | r.F.TAUT | r.F.RUNNING), `an older client's mask (63) reads a running truck on a taut line, lights off (${r.old})`);
check(r.lights === 1 && r.off === 0, `the remote truck's lamps follow the flag: on with it (${r.lights}), off without (${r.off})`);
check(r.low.lights === 1 && r.high.lights === 2 && r.high.glow > r.low.glow, `told high beam, its lenses glow brighter than on low (${r.low.glow} -> ${r.high.glow})`);
check(r.headLit > 0 && r.headLit === r.headPanes, `its head lenses light (${r.headLit} of ${r.headPanes})`);
if (shots) {
  await page.evaluate(async () => {
    const g = window.__game; g.input.lights = 1;
    const tick = () => { window.__rt.update(window.__rs, g.gfx.camera, null, 0.016); requestAnimationFrame(tick); }; tick();
    const c = g.cam; c.yaw = Math.PI - 0.9; c.pitch = 0.12; c.dist = 11; c.lastDrag = 1e9;
    await new Promise((res) => setTimeout(res, 1200));
  });
  await page.screenshot({ path: `${shots}/net_look_night.png` });
}
check(errors.length === 0, `no console or page errors${errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''}`);
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
