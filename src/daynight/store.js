// The one clock of this page, its settings and their saving (no three.js). Read by the sky
// (src/daynight/sky.js), the Settings page (src/settings.js) and the HUD (src/hud/hud.js).
//
// Saved in localStorage ('lowrange.daynight.v1'): day length, running or stopped, and the hour
// (written every few seconds and when the page hides, so a map switch, which reloads the page,
// keeps the time of day). URL: ?time=21:30 (or 21.5) starts at that hour with the clock stopped
// (tests, screenshots); add &clock=run to let it run from there. ?lights=0|1|2 starts with the
// headlights off / low / high.
import { DayClock, DAY_MINUTES, DAY_LENGTHS, START_HOUR, parseClock } from './clock.js';

const KEY = 'lowrange.daynight.v1';
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
function load() {
  try {
    const s = JSON.parse(ls()?.getItem(KEY) || '{}');
    return {
      dayMinutes: DAY_LENGTHS.includes(s.dayMinutes) ? s.dayMinutes : DAY_MINUTES,
      running: typeof s.running === 'boolean' ? s.running : true,
      hour: Number.isFinite(s.hour) && s.hour >= 0 && s.hour < 24 ? s.hour : START_HOUR,
    };
  } catch { return { dayMinutes: DAY_MINUTES, running: true, hour: START_HOUR }; }
}
const saved = load();
const q = globalThis.location ? new URLSearchParams(globalThis.location.search) : new URLSearchParams();
const urlHour = parseClock(q.get('time'));
export const clock = new DayClock({
  hour: urlHour ?? saved.hour,
  running: urlHour != null ? q.get('clock') === 'run' : saved.running,
  dayMinutes: saved.dayMinutes,
});
// the headlights a page starts with (URL only; otherwise off)
export const startLights = (() => { const v = q.get('lights'); return v === '1' || v === '2' ? +v : 0; })();

const listeners = new Set();
export const onClockChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
let urlDriven = urlHour != null; // a page started by ?time= saves nothing until the player changes the clock
function changed() { urlDriven = false; save(); for (const fn of listeners) fn(clock); }
export function save() {
  if (urlDriven) return;
  try { ls()?.setItem(KEY, JSON.stringify({ dayMinutes: clock.dayMinutes, running: clock.running, hour: +clock.hour.toFixed(3) })); } catch { /* storage blocked: keep in memory */ }
}
export function setHour(h) { clock.set(h); changed(); }
export function setRunning(on) { clock.running = !!on; changed(); }
export function setDayMinutes(m) { if (DAY_LENGTHS.includes(m)) { clock.dayMinutes = m; changed(); } }

// written every few seconds of game time passing, and when the page hides
let since = 0;
export function tickSave(dt) { if (!clock.running) return; since += dt; if (since > 5) { since = 0; save(); } }
if (globalThis.addEventListener) globalThis.addEventListener('pagehide', save);
