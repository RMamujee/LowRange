// Settings: graphics preset, pixel size, picture look (Soft / Standard / Vivid) with brightness,
// contrast and saturation sliders, master / engine / effects volume and mute, fullscreen, FPS counter.
// Self-contained: persists to localStorage, owns a small overlay (F10, or openSettings()),
// and applies itself through initSettings({ renderer, scene, sun, camera, audio, pipeline }).
//
// main.js needs only:
//   import { initSettings } from './settings.js';
//   initSettings({ renderer, scene, sun, camera, audio });   // after those exist

import { setDisplayGrade } from './gfx/pipeline.js';
import { LADDER, FIXED, QualityGovernor, isSoftwareGL } from './gfx/quality.js';
import { clock as dayClock, setHour, setRunning, setDayMinutes, onClockChange } from './daynight/store.js'; // [daynight]
import { DAY_LENGTHS, fmtClock } from './daynight/clock.js';

const KEY = 'lowrange.settings.v1';

// Graphics: Auto (default) lets the governor in src/gfx/quality.js pick a rung of its LADDER from the
// measured frame time; Low / Medium / High are fixed rungs (FIXED). A rung's fog / far multiply whatever
// fog and camera far the scene was built with, so retuning the world's look elsewhere doesn't fight them.
// pixelRatio is only used when there is no pipeline.
export const PRESETS = {
  auto:   { label: 'Auto',   pixelRatio: 1.5 },
  low:    { label: 'Low',    pixelRatio: 1.0 },
  medium: { label: 'Medium', pixelRatio: 1.25 },
  high:   { label: 'High',   pixelRatio: 1.75 },
};
// Pixel size of the pixel-art frame (src/gfx/pipeline.js): device pixels per game pixel on a
// 1080-tall screen, scaled in proportion on others. Separate from the quality preset. HD 1x (the
// default) draws the scene at native resolution with anti-aliased geometry edges while the
// pixel-art textures keep the Fine 2x texel size (HD-2D style); the others are hard-pixel upscales.
export const PIXEL_SIZES = { 4: 'CHUNKY 4x', 3: '3x', 2: 'FINE 2x', 1: 'HD 1x' };

// Picture comfort (src/gfx/pipeline.js display grade). A look sets the three sliders plus a soft
// shoulder on the brightest values (knee), a small black lift and a vignette; moving a slider keeps
// the look's extras. Soft is tuned for long sessions: calmer peaks, gentler contrast, a step less
// saturation (the world materials are graded back further still, gfx/toon.js uWorldGrade).
export const LOOKS = {
  soft:     { label: 'SOFT',     brightness: 0.98, contrast: 0.95, saturation: 1.0, knee: 0.8, lift: 0.01, vignette: 0.07 },
  standard: { label: 'STANDARD', brightness: 1.0,  contrast: 1.0, saturation: 1.0,  knee: 0.9,  lift: 0.01,  vignette: 0.06 },
  vivid:    { label: 'VIVID',    brightness: 1.02, contrast: 1.08, saturation: 1.14, knee: 0.92, lift: 0,     vignette: 0.06 },
};
export const SLIDER = { min: 0.7, max: 1.3 }; // brightness / contrast / saturation range

const DEFAULTS = { quality: 'auto', pixelSize: 1, volume: 0.8, engineVolume: 1, effectsVolume: 1, mute: false, showFps: false, look: 'soft',
  brightness: LOOKS.soft.brightness, contrast: LOOKS.soft.contrast, saturation: LOOKS.soft.saturation };
const GRADE_KEYS = ['brightness', 'contrast', 'saturation'];
const VOL_KEYS = ['volume', 'engineVolume', 'effectsVolume'];
const vol = (v, d) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const slider = (v, d) => (Number.isFinite(v) ? Math.min(SLIDER.max, Math.max(SLIDER.min, v)) : d);

const desktop = () => (typeof window !== 'undefined' && window.lowrange && window.lowrange.isDesktop) ? window.lowrange : null;

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    const L = LOOKS[Object.hasOwn(LOOKS, s.look) ? s.look : DEFAULTS.look];
    // a full save from before the picture settings (every save then stored all keys) holding the
    // old Fine 2x default moves to the new HD 1x default; any other choice is kept
    if (!('look' in s) && 'volume' in s && +s.pixelSize === 2) delete s.pixelSize;
    // saves from before Auto existed stored every key, so 'high' there was the old default, not a
    // choice: they move to the new Auto default once (qv marks a save made with Auto on offer)
    if (s.qv !== 2 && s.quality === 'high') s.quality = 'auto';
    return {
      quality: Object.hasOwn(PRESETS, s.quality) ? s.quality : DEFAULTS.quality,
      pixelSize: Object.hasOwn(PIXEL_SIZES, s.pixelSize) ? +s.pixelSize : DEFAULTS.pixelSize,
      volume: vol(s.volume, DEFAULTS.volume),
      engineVolume: vol(s.engineVolume, DEFAULTS.engineVolume),
      effectsVolume: vol(s.effectsVolume, DEFAULTS.effectsVolume),
      mute: typeof s.mute === 'boolean' ? s.mute : DEFAULTS.mute,
      showFps: typeof s.showFps === 'boolean' ? s.showFps : DEFAULTS.showFps,
      look: Object.hasOwn(LOOKS, s.look) ? s.look : DEFAULTS.look,
      brightness: slider(s.brightness, L.brightness),
      contrast: slider(s.contrast, L.contrast),
      saturation: slider(s.saturation, L.saturation),
      qv: 2,
    };
  } catch {
    return { ...DEFAULTS, qv: 2 };
  }
}

const state = load();
const listeners = new Set();
let ctx = null;   // { renderer, scene, sun, camera, audio }
let base = null;  // the scene's own fog/far, captured at init

export function getSettings() { return { ...state }; }

// ---- graphics quality: the rung in use (fixed, or Auto's) ----
const AUTO_KEY = 'lowrange.quality.auto.v1'; // the rung Auto last settled on: the next load starts there
const savedAuto = (() => { try { const v = +localStorage.getItem(AUTO_KEY); return Number.isInteger(v) && v >= 0 && v < LADDER.length ? v : 0; } catch { return 0; } })();
const governor = new QualityGovernor({
  start: savedAuto,
  onChange: (i) => {
    try { localStorage.setItem(AUTO_KEY, String(i)); } catch { /* blocked: start on High next time */ }
    if (state.quality === 'auto') { applyGraphics(ctx || {}); for (const fn of listeners) fn(getSettings()); syncUi(); }
  },
});
let forcedRung = null; // tests and screenshots: window.__setRung(i) pins a rung, __setRung(null) lets go
export const qualityRung = () => forcedRung ?? (state.quality === 'auto' ? governor.level : FIXED[state.quality] ?? 0);
if (typeof window !== 'undefined') window.__setRung = (i) => { forcedRung = i == null ? null : Math.max(0, Math.min(LADDER.length - 1, i | 0)); applyGraphics(ctx || {}); };
// what effects density and level-of-detail read: 'low' | 'medium' | 'high'
export const qualityLevel = () => LADDER[qualityRung()].tier;
export const qualityState = () => ({ mode: state.quality, rung: qualityRung(), ...LADDER[qualityRung()], auto: governor.state });
// main.js, once a frame: the time since the last frame, and whether the player is driving
export function qualityFrame(ms, active) { if (state.quality === 'auto') governor.frame(ms, active && !isSettingsOpen()); }

export function setSetting(key, value) {
  if (!(key in DEFAULTS)) return;
  if (key === 'quality' && !Object.hasOwn(PRESETS, value)) return;
  if (key === 'pixelSize') { if (!Object.hasOwn(PIXEL_SIZES, value)) return; value = +value; }
  if (VOL_KEYS.includes(key)) value = Math.min(1, Math.max(0, Number(value) || 0));
  if (key === 'mute') value = !!value;
  if (key === 'showFps') value = !!value;
  if (key === 'look') { if (!Object.hasOwn(LOOKS, value)) return; for (const k of GRADE_KEYS) state[k] = LOOKS[value][k]; }
  if (GRADE_KEYS.includes(key)) value = slider(Number(value), state[key]);
  state[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full/blocked: keep in memory */ }
  apply();
  for (const fn of listeners) fn(getSettings());
  syncUi();
}

export function onSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---- hooks: each can be called on its own ----
export function applyGraphics({ renderer, scene, sun, camera, pipeline } = ctx || {}) {
  const p = Object.hasOwn(PRESETS, state.quality) ? PRESETS[state.quality] : PRESETS.high;
  const q = LADDER[qualityRung()];
  const L = LOOKS[state.look] || LOOKS.soft;
  setDisplayGrade({ brightness: state.brightness, contrast: state.contrast, saturation: state.saturation, knee: L.knee, lift: L.lift, vignette: L.vignette });
  if (pipeline) { // owns pixel ratio and canvas size
    pipeline.setQuality({ msaa: q.msaa, up: q.up, thick: q.thick });
    pipeline.setPixelSize(state.pixelSize);
  } else if (renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.pixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  if (sun && sun.shadow) {
    sun.castShadow = q.shadow > 0; // (the lowest rung only: no sun shadows)
    if (sun.shadow.mapSize.x !== q.shadow && q.shadow) {
      sun.shadow.mapSize.set(q.shadow, q.shadow);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } // re-allocated on next render
    }
  }
  if (base && scene && scene.fog && base.fog) { scene.fog.near = base.fog.near * q.fog; scene.fog.far = base.fog.far * q.fog; }
  if (base && camera && base.far) { camera.far = base.far * q.far; camera.updateProjectionMatrix(); }
}

export function applyAudio(audio = ctx && ctx.audio) {
  if (audio && typeof audio.setVolume === 'function') audio.setVolume(state.volume);
  if (audio && typeof audio.setMix === 'function') audio.setMix({ engine: state.engineVolume, effects: state.effectsVolume, mute: state.mute });
}

function apply() {
  if (!ctx) return;
  applyGraphics(ctx);
  applyAudio(ctx.audio);
  fpsEl.style.display = state.showFps ? 'block' : 'none';
}

export async function toggleFullscreen() {
  const d = desktop();
  if (d) { await d.toggleFullscreen(); return; }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { /* not allowed here */ }
}

export function initSettings(c) {
  ctx = c;
  // no hardware acceleration: Auto starts on the lowest rung (the first window there would take seconds)
  try {
    const gl = c.renderer && c.renderer.getContext(), d = gl && gl.getExtension('WEBGL_debug_renderer_info');
    if (d && isSoftwareGL(gl.getParameter(d.UNMASKED_RENDERER_WEBGL))) governor.level = LADDER.length - 1;
  } catch { /* no info: start where Auto left off */ }
  base = {
    fog: c.scene && c.scene.fog ? { near: c.scene.fog.near, far: c.scene.fog.far } : null,
    far: c.camera ? c.camera.far : 0,
  };
  mount();
  apply();
}

// ---------------- overlay ----------------
const CSS = `
#lrSettings { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: rgba(8,7,6,.6); font-family: var(--font, 'Segoe UI', system-ui, sans-serif); color: var(--ink, #e9e4d8); }
#lrSettings.hidden { display: none; }
#lrSettings .box { width: min(480px, 94vw); max-height: 94vh; overflow-y: auto; padding: 18px 20px; background: rgba(18,17,15,.94); border: 1px solid rgba(255,220,160,.16); border-radius: 6px; }
#lrSettings h2 { margin: 0 0 14px; font-size: 13px; letter-spacing: .2em; font-weight: 600; color: var(--amber, #ffb340); }
#lrSettings .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 0; font-size: 14px; }
#lrSettings .seg { display: flex; gap: 4px; }
#lrSettings button { font-family: inherit; font-size: 12px; letter-spacing: .08em; padding: 5px 12px; color: var(--muted, #9a9384); background: rgba(255,255,255,.03); border: 1px solid rgba(255,220,160,.16); border-radius: 3px; cursor: pointer; }
#lrSettings button:hover { color: var(--ink, #e9e4d8); border-color: var(--amber, #ffb340); }
#lrSettings button.on { color: #1a1206; background: var(--amber, #ffb340); border-color: var(--amber, #ffb340); }
#lrSettings input[type=range] { width: 170px; accent-color: var(--amber, #ffb340); }
#lrSettings input[type=checkbox] { width: 16px; height: 16px; accent-color: var(--amber, #ffb340); }
#lrSettings .foot { display: flex; justify-content: space-between; align-items: center; margin-top: 16px; font-size: 11px; color: var(--muted, #9a9384); }
#lrFps { position: fixed; top: 6px; left: 50%; transform: translateX(-50%); z-index: 41; font: 12px/1 ui-monospace, Consolas, monospace; color: #e9e4d8; background: rgba(0,0,0,.45); padding: 3px 7px; border-radius: 3px; pointer-events: none; display: none; }
`;

let root = null, fpsEl = null, fsBtn = null;

function mount() {
  if (root) return;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  fpsEl = document.createElement('div'); fpsEl.id = 'lrFps'; document.body.appendChild(fpsEl);

  root = document.createElement('div'); root.id = 'lrSettings'; root.className = 'hidden';
  root.innerHTML = `
    <div class="box" role="dialog" aria-label="Settings">
      <h2>SETTINGS</h2>
      <div class="row"><span>Graphics <b data-qnow></b></span><span class="seg" data-k="quality">
        ${Object.entries(PRESETS).map(([k, p]) => `<button data-v="${k}">${p.label.toUpperCase()}</button>`).join('')}
      </span></div>
      <div class="row"><span>Pixel size</span><span class="seg" data-k="pixelSize">
        ${Object.entries(PIXEL_SIZES).map(([k, l]) => `<button data-v="${k}">${l}</button>`).join('')}
      </span></div>
      <div class="row"><span>Picture</span><span class="seg" data-k="look">
        ${Object.entries(LOOKS).map(([k, l]) => `<button data-v="${k}">${l.label}</button>`).join('')}
      </span></div>
      ${GRADE_KEYS.map((k) => `<div class="row"><span>${k[0].toUpperCase() + k.slice(1)} <b data-gv="${k}"></b></span><input type="range" min="${SLIDER.min * 100}" max="${SLIDER.max * 100}" step="1" data-k="${k}"></div>`).join('')}
      <div class="row"><span>Time of day <b data-tod></b></span><input type="range" min="0" max="95" step="1" data-k="hour"></div>
      <div class="row"><span>Day length</span><span class="seg" data-k="dayLen">
        ${DAY_LENGTHS.map((m) => `<button data-v="${m}">${m} MIN</button>`).join('')}<button data-v="stop">STOP</button>
      </span></div>
      <div class="row"><span>Master volume <b data-vol="volume"></b></span><input type="range" min="0" max="100" step="1" data-k="volume"></div>
      <div class="row"><span>Engine volume <b data-vol="engineVolume"></b></span><input type="range" min="0" max="100" step="1" data-k="engineVolume"></div>
      <div class="row"><span>Effects volume <b data-vol="effectsVolume"></b></span><input type="range" min="0" max="100" step="1" data-k="effectsVolume"></div>
      <div class="row"><span>Mute sound</span><input type="checkbox" data-k="mute"></div>
      <div class="row"><span>Fullscreen</span><button data-fs>TOGGLE</button></div>
      <div class="row"><span>Show FPS</span><input type="checkbox" data-k="showFps"></div>
      <div class="foot"><span>F10 or Esc to close${desktop() ? ' &middot; F11 / Alt+Enter fullscreen' : ''}</span><button data-close>CLOSE</button></div>
    </div>`;
  document.body.appendChild(root);
  fsBtn = root.querySelector('[data-fs]');

  root.querySelectorAll('[data-k=quality] button').forEach((b) => b.addEventListener('click', () => setSetting('quality', b.dataset.v)));
  root.querySelectorAll('[data-k=pixelSize] button').forEach((b) => b.addEventListener('click', () => setSetting('pixelSize', +b.dataset.v)));
  root.querySelectorAll('[data-k=look] button').forEach((b) => b.addEventListener('click', () => setSetting('look', b.dataset.v)));
  for (const k of GRADE_KEYS) root.querySelector(`[data-k=${k}]`).addEventListener('input', (e) => setSetting(k, e.target.value / 100));
  for (const k of VOL_KEYS) root.querySelector(`[data-k=${k}]`).addEventListener('input', (e) => setSetting(k, e.target.value / 100));
  // [daynight] the hour in quarter hours; a day length starts the clock, STOP holds it
  root.querySelector('[data-k=hour]').addEventListener('input', (e) => setHour(e.target.value / 4));
  root.querySelectorAll('[data-k=dayLen] button').forEach((b) => b.addEventListener('click', () => { if (b.dataset.v === 'stop') setRunning(false); else { setDayMinutes(+b.dataset.v); setRunning(true); } }));
  onClockChange(() => syncUi());
  root.querySelector('[data-k=mute]').addEventListener('change', (e) => setSetting('mute', e.target.checked));
  root.querySelector('[data-k=showFps]').addEventListener('change', (e) => setSetting('showFps', e.target.checked));
  fsBtn.addEventListener('click', () => toggleFullscreen());
  root.querySelector('[data-close]').addEventListener('click', closeSettings);
  root.addEventListener('mousedown', (e) => { if (e.target === root) closeSettings(); });

  // capture phase so the game never sees keys while the overlay is open
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F10') { e.preventDefault(); e.stopImmediatePropagation(); toggleSettings(); return; }
    if (!isSettingsOpen()) return;
    e.stopImmediatePropagation();
    if (e.code === 'Escape') { e.preventDefault(); closeSettings(); }
  }, true);
  window.addEventListener('wheel', (e) => { if (isSettingsOpen()) e.stopImmediatePropagation(); }, { capture: true, passive: true });

  window.addEventListener('resize', () => { if (ctx && ctx.renderer) applyGraphics(ctx); });
  const d = desktop();
  if (d) d.onFullscreenChange(syncUi); else document.addEventListener('fullscreenchange', syncUi);

  // FPS: frames presented per second, sampled twice a second
  let frames = 0, t0 = performance.now();
  const tick = (t) => {
    frames++;
    if (t - t0 >= 500) { if (state.showFps) fpsEl.textContent = Math.round((frames * 1000) / (t - t0)) + ' FPS'; frames = 0; t0 = t; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  syncUi();
}

async function syncUi() {
  if (!root) return;
  root.querySelectorAll('[data-k=quality] button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.quality));
  // Auto: which rung it is on now
  root.querySelector('[data-qnow]').textContent = state.quality === 'auto' ? `(now ${LADDER[governor.level].tier[0].toUpperCase() + LADDER[governor.level].tier.slice(1)})` : '';
  root.querySelectorAll('[data-k=pixelSize] button').forEach((b) => b.classList.toggle('on', +b.dataset.v === state.pixelSize));
  // a look button is lit while the sliders still match it (moving a slider makes it custom)
  const L = LOOKS[state.look];
  const pure = L && GRADE_KEYS.every((k) => Math.abs(state[k] - L[k]) < 0.005);
  root.querySelectorAll('[data-k=look] button').forEach((b) => b.classList.toggle('on', pure && b.dataset.v === state.look));
  for (const k of GRADE_KEYS) {
    root.querySelector(`[data-k=${k}]`).value = Math.round(state[k] * 100);
    root.querySelector(`[data-gv=${k}]`).textContent = Math.round(state[k] * 100) + '%';
  }
  for (const k of VOL_KEYS) {
    root.querySelector(`[data-k=${k}]`).value = Math.round(state[k] * 100);
    root.querySelector(`[data-vol=${k}]`).textContent = Math.round(state[k] * 100) + '%';
  }
  root.querySelector('[data-k=hour]').value = Math.floor(dayClock.hour * 4) % 96; // [daynight]
  root.querySelector('[data-tod]').textContent = fmtClock(dayClock.hour);
  root.querySelectorAll('[data-k=dayLen] button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'stop' ? !dayClock.running : dayClock.running && +b.dataset.v === dayClock.dayMinutes));
  root.querySelector('[data-k=mute]').checked = state.mute;
  root.querySelector('[data-k=showFps]').checked = state.showFps;
  const d = desktop();
  const fs = d ? await d.isFullscreen() : !!document.fullscreenElement;
  fsBtn.textContent = fs ? 'ON' : 'OFF';
  fsBtn.classList.toggle('on', fs);
}

export function isSettingsOpen() { return !!root && !root.classList.contains('hidden'); }
export function openSettings() { if (!root) mount(); root.classList.remove('hidden'); syncUi(); }
export function closeSettings() { if (root) root.classList.add('hidden'); }
export function toggleSettings() { if (isSettingsOpen()) closeSettings(); else openSettings(); }
