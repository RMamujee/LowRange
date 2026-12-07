// Time of day, pure (no DOM, no three.js; test/daynight.mjs drives it in Node).
//
// One number drives everything: the hour, 0..24. The clock advances it (a full day takes
// `dayMinutes` real minutes, the night hours run NIGHT_PACE times faster), sample() turns it into
// the frame's look by interpolating the map's palette (src/daynight/palettes.js), and lightDir()
// says where the key light comes from: the sun from 6:00 to 18:00, the moon (opposite the sun)
// otherwise. Palettes bring the shadow contrast to 0 at those two SWAP hours, so the key light can
// jump from the western horizon to the eastern one without the shadows visibly jumping.
import { PALETTES, DEFAULT_PALETTE } from './palettes.js';

export const SWAP = [6, 18];            // sunrise, sunset: the key light changes between sun and moon here
export const DAY_MINUTES = 24;          // default real minutes for a whole day (Settings > Day length)
export const DAY_LENGTHS = [12, 24, 48, 96]; // the choices offered in Settings
export const START_HOUR = 10;           // a fresh page starts in the morning
export const NIGHT = [19.5, 4.5];       // the dark hours, which pass NIGHT_PACE times faster
export const NIGHT_PACE = 2;
// The sun's arc: rises along -E (east is the far side of the noon direction's azimuth), peaks at
// NOON_DIR (the fixed sun the game always had: main.js SUN_DIR), sets along +E. The light never
// comes lower than MIN_ELEV (radians) so flat ground keeps a readable band and shadows stay short
// enough for the shadow camera.
export const NOON_DIR = norm([-0.45, 0.8, 0.35]);
export const MIN_ELEV = 0.26; // about 15 degrees

function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
export const wrap24 = (h) => ((h % 24) + 24) % 24;

// '7:05', '21:40' (24 h)
export function fmtClock(h) {
  const m = Math.floor(wrap24(h) * 60 + 1e-6) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
// '7:05' / '7' / '19.5' -> hours, or null
export function parseClock(s) {
  if (s == null) return null;
  const t = String(s).trim();
  let h = null;
  const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (m) h = m[2] && +m[2] > 59 ? null : +m[1] + (m[2] ? +m[2] / 60 : 0); // (minutes 0-59: '12:75' is no time)
  else if (/^\d+(\.\d+)?$/.test(t)) h = +t;
  if (h == null || !Number.isFinite(h) || h < 0 || h > 24) return null;
  return wrap24(h);
}

// game hours per real second at hour h
export function rate(h, dayMinutes = DAY_MINUTES) {
  const base = 24 / (Math.max(1, dayMinutes) * 60);
  const x = wrap24(h);
  const night = x >= NIGHT[0] || x < NIGHT[1];
  return night ? base * NIGHT_PACE : base;
}
// Real seconds a full day takes with the night pace (for the settings label and tests).
export function dayRealSeconds(dayMinutes = DAY_MINUTES) {
  const nightH = 24 - NIGHT[0] + NIGHT[1];
  return ((24 - nightH) + nightH / NIGHT_PACE) / (24 / (dayMinutes * 60));
}

// The clock: hour, running or stopped, day length. advance(dt) in real seconds.
export class DayClock {
  constructor({ hour = START_HOUR, running = true, dayMinutes = DAY_MINUTES } = {}) {
    this.hour = wrap24(hour); this.running = running; this.dayMinutes = dayMinutes;
  }
  advance(dt) {
    if (!this.running || !(dt > 0)) return this.hour;
    // in at most 1 s steps, so a step across the night boundary uses the right pace
    let left = Math.min(dt, 3600);
    while (left > 0) {
      const s = Math.min(left, 1);
      this.hour = wrap24(this.hour + rate(this.hour, this.dayMinutes) * s);
      left -= s;
    }
    return this.hour;
  }
  set(h) { this.hour = wrap24(h); }
}

// --- palette sampling ----------------------------------------------------------------------
const hexRgb = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]; // sRGB 0..1
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// a palette checked and pre-split into numbers (cached per palette array)
const PREP = new WeakMap();
export function checkPalette(P) {
  const errs = [];
  if (!Array.isArray(P) || P.length < 2) return ['a palette needs at least two keyframes'];
  for (let i = 0; i < P.length; i++) {
    const k = P[i], at = `keyframe ${i} (h ${k?.h})`;
    if (!(k.h >= 0 && k.h < 24)) errs.push(`${at}: h outside 0..24`);
    if (i && !(k.h > P[i - 1].h)) errs.push(`${at}: hours not increasing`);
    if (!Array.isArray(k.sky) || k.sky.length !== 5) errs.push(`${at}: sky needs five colours`);
    for (const f of ['key', 'hills', 'dust']) if (!Array.isArray(k[f]) || k[f].length !== 3 || k[f].some((v) => !(v >= 0 && v <= 2))) errs.push(`${at}: ${f} needs three multipliers`);
    for (const f of ['contrast', 'stars', 'glow']) if (!(k[f] >= 0 && k[f] <= 2)) errs.push(`${at}: ${f} missing`);
    if (!Number.isInteger(k.fog)) errs.push(`${at}: fog colour missing`);
  }
  return errs;
}
function prep(P) {
  let p = PREP.get(P);
  if (p) return p;
  p = P.map((k) => ({ h: k.h, sky: k.sky.map(hexRgb), fog: hexRgb(k.fog), key: k.key, contrast: k.contrast, hills: k.hills, stars: k.stars, glow: k.glow, dust: k.dust }));
  PREP.set(P, p);
  return p;
}

// The palette for a map: the map module's own DAYNIGHT export, else PALETTES[id], else the default.
export function paletteFor(id, mapModule = null) {
  if (mapModule && Array.isArray(mapModule.DAYNIGHT)) return mapModule.DAYNIGHT;
  return PALETTES[id] || DEFAULT_PALETTE;
}

// The look at hour h: { sky: 5 x [r,g,b] (sRGB 0..1), fog, key, contrast, hills, stars, glow, dust }.
// out: an object from a previous call (reused: no allocation once warm).
export function sample(P, h, out = null) {
  const K = prep(P), n = K.length, x = wrap24(h);
  let i = n - 1;
  for (let j = 0; j < n; j++) if (K[j].h <= x) i = j;
  const a = K[i], b = K[(i + 1) % n];
  let span = b.h - a.h; if (span <= 0) span += 24;
  let d = x - a.h; if (d < 0) d += 24;
  const t = span > 0 ? Math.min(1, d / span) : 0;
  const o = out || { sky: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], fog: [0, 0, 0], key: [0, 0, 0], hills: [0, 0, 0], dust: [0, 0, 0] };
  for (let s = 0; s < 5; s++) for (let c = 0; c < 3; c++) o.sky[s][c] = lerp(a.sky[s][c], b.sky[s][c], t);
  for (const f of ['fog', 'key', 'hills', 'dust']) for (let c = 0; c < 3; c++) o[f][c] = lerp(a[f][c], b[f][c], t);
  o.contrast = lerp(a.contrast, b.contrast, t); o.stars = lerp(a.stars, b.stars, t); o.glow = lerp(a.glow, b.glow, t);
  o.hour = x;
  return o;
}

// 0 at full day .. 1 at full night (the key light's brightness, inverted): headlight hints, tests
export function darkness(look) {
  const l = 0.2126 * look.key[0] + 0.7152 * look.key[1] + 0.0722 * look.key[2];
  return Math.min(1, Math.max(0, (1 - l) / 0.78));
}

// --- sun, moon and the key light --------------------------------------------------------------
const UP = [0, 1, 0];
const H = norm([NOON_DIR[0], 0, NOON_DIR[2]]);             // noon azimuth (horizontal)
const E = norm([H[2], 0, -H[0]]);                           // the sun sets towards +E
const ELEV_NOON = Math.asin(NOON_DIR[1]);
// where the sun really is at hour h (unit vector towards it; below the horizon at night)
export function sunDir(h, out = [0, 0, 0]) {
  const th = (Math.PI * (wrap24(h) - 6)) / 12; // 0 at 6:00, pi/2 at noon, pi at 18:00
  const c = Math.cos(th), s = Math.sin(th), ce = Math.cos(ELEV_NOON), se = Math.sin(ELEV_NOON);
  out[0] = -E[0] * c + (H[0] * ce + UP[0] * se) * s;
  out[1] = (H[1] * ce + UP[1] * se) * s;
  out[2] = -E[2] * c + (H[2] * ce + UP[2] * se) * s;
  return out;
}
// the moon: opposite the sun (a full moon, every night)
export function moonDir(h, out = [0, 0, 0]) { sunDir(h, out); out[0] = -out[0]; out[1] = -out[1]; out[2] = -out[2]; return out; }
export const isDay = (h) => { const x = wrap24(h); return x >= SWAP[0] && x < SWAP[1]; };
// The direction the key (shadow-casting) light comes from: the sun by day, the moon by night,
// lifted to at least MIN_ELEV over the horizon. out: [x, y, z] unit, pointing towards the light.
export function lightDir(h, out = [0, 0, 0]) {
  (isDay(h) ? sunDir : moonDir)(h, out);
  const hz = Math.hypot(out[0], out[2]) || 1;
  if (out[1] < Math.sin(MIN_ELEV)) {
    const ce = Math.cos(MIN_ELEV);
    out[0] = (out[0] / hz) * ce; out[2] = (out[2] / hz) * ce; out[1] = Math.sin(MIN_ELEV);
  }
  return out;
}
