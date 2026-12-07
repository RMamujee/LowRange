// Time of day, pure logic (src/daynight/clock.js, palettes.js): no browser.
//   node test/daynight.mjs
// Checks every map's palette, that noon is the sky each map always had, that night is dark but
// not black, the clock's pace, the key light's path (continuous, never below MIN_ELEV, sun and moon
// swapping at 6:00 and 18:00 with the shadow contrast at 0 there), sample() wrapping round
// midnight, and the clock text helpers.
import { PALETTES, DEFAULT_PALETTE } from '../src/daynight/palettes.js';
import { checkPalette, sample, paletteFor, lightDir, sunDir, moonDir, isDay, darkness, rate, dayRealSeconds, DayClock, fmtClock, parseClock, wrap24, SWAP, NIGHT, NIGHT_PACE, DAY_MINUTES, MIN_ELEV, NOON_DIR } from '../src/daynight/clock.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const hex = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
const near = (a, b, e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) <= e);
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// ---------------- palettes
const MAPS = ['park', 'race', 'crawl', 'jungle', 'desert', 'snow'];
for (const id of MAPS) {
  const P = PALETTES[id];
  check(!!P, `${id}: has a palette`);
  if (!P) continue;
  const errs = checkPalette(P);
  check(errs.length === 0, `${id}: palette well formed${errs.length ? ': ' + errs.join('; ') : ''}`);
  // contrast 0 at the sun / moon swaps (no visible shadow jump)
  for (const h of SWAP) check(Math.abs(sample(P, h).contrast) < 1e-9, `${id}: shadow contrast 0 at ${fmtClock(h)} (key light swaps sun / moon)`);
  // day bright, night dark but readable
  const noon = sample(P, 12), mid = sample(P, 0);
  check(near(noon.key, [1, 1, 1], 0.05) && noon.contrast > 0.9 && noon.stars === 0 && noon.glow <= 1.01, `${id}: noon is the full day look (key ${noon.key.map((v) => v.toFixed(2))}, contrast ${noon.contrast.toFixed(2)})`);
  check(darkness(mid) > 0.85 && lum(mid.key) > 0.12, `${id}: midnight dark (darkness ${darkness(mid).toFixed(2)}) but not black (key luminance ${lum(mid.key).toFixed(3)} > 0.12)`);
  check(mid.stars > 0.8, `${id}: stars at midnight`);
  // monotone-ish: darkness never jumps between neighbouring minutes
  let worst = 0;
  for (let m = 0; m < 1440; m++) worst = Math.max(worst, Math.abs(darkness(sample(P, m / 60)) - darkness(sample(P, (m + 1) / 60))));
  check(worst < 0.02, `${id}: no jumps in brightness minute to minute (worst ${worst.toFixed(4)})`);
}
check(paletteFor('nowhere') === DEFAULT_PALETTE, 'unknown map: the default palette');
const own = [{ ...PALETTES.park[0] }, { ...PALETTES.park[6] }];
check(paletteFor('park', { DAYNIGHT: own }) === own, "a map module's own DAYNIGHT export wins over the table");
// noon is exactly the sky each map always had (gfx/palette.js SKY_BANDS / FOG_COL, desert/view.js splice)
const SKY_PARK = [0xe4dcc0, 0xd2e4d8, 0xb6d9e6, 0x9fcfe8, 0x88c2e6], SKY_DESERT = [0xe6d6bf, 0xdcdccd, 0xbfd8e0, 0x9fcfe8, 0x86c0e6];
const SKY_SNOW = [0xe2e8ef, 0xd6e1ec, 0xc1d6ea, 0xa6c8e6, 0x8ebbe2]; // src/maps/snow.js SKY_BANDS splice; ATMOS.haze 0xe2e8ef
for (const [id, sky, fog] of [['park', SKY_PARK, 0xe4dcc0], ['race', SKY_PARK, 0xe4dcc0], ['jungle', SKY_PARK, 0xe4dcc0], ['crawl', SKY_PARK, 0xe4dcc0], ['desert', SKY_DESERT, 0xe6d6bf], ['snow', SKY_SNOW, 0xe2e8ef]]) {
  const L = sample(PALETTES[id], 12);
  check(L.sky.every((c, i) => near(c, hex(sky[i]), 1 / 255)) && near(L.fog, hex(fog), 1 / 255), `${id}: noon sky and fog are the map's own (unchanged by day)`);
}
// the desert is not the island: their dusk differs
{
  const a = sample(PALETTES.desert, 18.2), b = sample(PALETTES.jungle, 18.2);
  check(!near(a.sky[0], b.sky[0], 0.02), 'desert and island dusk horizons differ');
}
// the snow map's night: moonlight off snow reads a little brighter than the other maps', still dark
{
  const s = lum(sample(PALETTES.snow, 0).key), others = ['park', 'crawl', 'jungle', 'desert'].map((id) => lum(sample(PALETTES[id], 0).key));
  check(s > Math.max(...others) * 1.1 && s < Math.max(...others) * 1.5 && darkness(sample(PALETTES.snow, 0)) > 0.85,
    `snow: midnight key a little brighter than the other maps' (${s.toFixed(3)} vs at most ${Math.max(...others).toFixed(3)}), still dark`);
}
// sample() wraps round midnight and reuses its output object
{
  const P = PALETTES.park, out = sample(P, 23.9), again = sample(P, 0.1, out);
  check(again === out && near(sample(P, 24.0).key, sample(P, 0).key) && near(sample(P, -1).key, sample(P, 23).key), 'sample wraps 24 h and reuses its output');
  const last = P[P.length - 1], first = P[0];
  const mid = sample(P, (last.h + (first.h + 24)) / 2 % 24);
  check(mid.key.every((v, i) => Math.abs(v - (last.key[i] + first.key[i]) / 2) < 1e-6), 'sample interpolates across midnight');
}

// ---------------- clock
{
  const base = 24 / (DAY_MINUTES * 60);
  check(Math.abs(rate(12) - base) < 1e-12 && Math.abs(rate(0) - base * NIGHT_PACE) < 1e-12 && Math.abs(rate(NIGHT[0] + 0.01) - base * NIGHT_PACE) < 1e-12, `pace: ${DAY_MINUTES} real minutes a day, night ${NIGHT_PACE}x faster`);
  const c = new DayClock({ hour: 10, running: true, dayMinutes: DAY_MINUTES });
  let t = 0; while (t < dayRealSeconds() - 1e-6) { c.advance(1 / 60); t += 1 / 60; }
  check(Math.abs(wrap24(c.hour - 10 + 12) - 12) < 0.02, `a whole day passes in ${(dayRealSeconds() / 60).toFixed(1)} real minutes (back at ${fmtClock(c.hour)})`);
  const s = new DayClock({ hour: 21, running: false }); s.advance(500);
  check(s.hour === 21, 'stopped clock stays put');
  const big = new DayClock({ hour: 12 }); big.advance(60);
  check(Math.abs(big.hour - (12 + 60 * rate(12))) < 1e-9, 'one long frame advances by the same amount as small ones');
  c.set(25.5); check(c.hour === 1.5, 'set wraps');
}
check(fmtClock(0) === '0:00' && fmtClock(21 + 40 / 60) === '21:40' && fmtClock(23.9999) === '23:59' && fmtClock(24) === '0:00', 'fmtClock');
check(parseClock('21:30') === 21.5 && parseClock('7') === 7 && parseClock('19.25') === 19.25 && parseClock('24') === 0 && parseClock('25') === null && parseClock('x') === null && parseClock(null) === null && Math.abs(parseClock('7:5') - (7 + 5 / 60)) < 1e-9, 'parseClock');
check(parseClock('12:75') === null && parseClock('12:60') === null && parseClock('6:99') === null && parseClock('24:30') === null && Math.abs(parseClock('12:59') - (12 + 59 / 60)) < 1e-9 && parseClock('24:00') === 0 && parseClock('0:00') === 0, `parseClock rejects minutes of 60 and over (?time=12:75 was ${parseClock('12:75')})`);

// ---------------- key light
{
  const n = sunDir(12);
  check(near(n, NOON_DIR, 1e-9), 'the sun at noon is where it always was (main.js SUN_DIR)');
  check(sunDir(6)[1] < 1e-9 && sunDir(18)[1] < 1e-9 && sunDir(0)[1] < -0.5, 'sun on the horizon at 6:00 and 18:00, below at midnight');
  check(near(moonDir(3), sunDir(3).map((v) => -v), 1e-12), 'moon opposite the sun');
  check(isDay(12) && !isDay(0) && isDay(SWAP[0]) && !isDay(SWAP[1]), 'isDay');
  let lowest = 1, jump = 0, prev = lightDir(0);
  for (let m = 1; m <= 1440; m++) {
    const h = m / 60, d = lightDir(h);
    lowest = Math.min(lowest, d[1]);
    const step = Math.hypot(d[0] - prev[0], d[1] - prev[1], d[2] - prev[2]);
    const atSwap = SWAP.some((s) => Math.abs(h - s) < 1.5 / 60);
    if (!atSwap) jump = Math.max(jump, step);
    prev = d;
  }
  check(lowest >= Math.sin(MIN_ELEV) - 1e-9, `key light never below ${(MIN_ELEV * 180 / Math.PI).toFixed(0)} degrees (lowest elevation ${(Math.asin(lowest) * 180 / Math.PI).toFixed(1)})`);
  check(jump < 0.02, `key light moves smoothly away from the two swaps (largest step a minute ${jump.toFixed(4)})`);
  const l = lightDir(12); check(Math.abs(Math.hypot(...l) - 1) < 1e-9, 'key light direction is unit length');
}

console.log(fails ? `daynight: ${fails} FAILED` : 'daynight: all passed');
process.exit(fails ? 1 : 0);
