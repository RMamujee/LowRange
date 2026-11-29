// Graphics quality: the ladder of render levels and the Auto governor that walks it.
//
// Settings > Graphics is Auto (default), Low, Medium or High. High is the game's full look: the
// scene at the Pixel size setting (HD 1x: native resolution up to about 1600 rows, 4x MSAA on the
// geometry edges), 2048 shadow map, full draw distance and effects. Low and Medium are fixed rungs
// of the ladder below; Auto starts on High and moves along the ladder by the measured frame time:
//
//   - every window of WINDOW_S seconds of driving gives the median and 90th percentile frame interval;
//   - two slow windows in a row (median over SLOW_MS: under about 48 fps) step down one rung, one
//     very slow window (median over VERY_SLOW_MS: under 30 fps) steps down two;
//   - a rung is only tried again (one up) after UP_WAIT_S seconds of fast frames (median under
//     FAST_MS and p90 under FAST_P90_MS, i.e. holding 60 fps with room to spare), and each time a rung
//     has to be left again soon after it was tried, its wait doubles (up to MAX_WAIT_S): a machine that
//     sits on the edge settles instead of flickering between two looks;
//   - a step down has to make the next two windows at least 10% faster, else it is undone and Auto
//     holds that rung for a minute (doubling, up to ten): a machine held up by its CPU (draw calls,
//     physics) keeps the full picture instead of losing it for nothing;
//   - frames while paused, in the menu, in a hidden tab or just after a change (shadow map and render
//     targets are re-allocated) are not counted.
// A software WebGL renderer (no hardware acceleration: SwiftShader, llvmpipe, Microsoft Basic Render)
// starts Auto on the lowest rung, as the first second there would take many seconds.
//
// Pure logic: settings.js applies a rung (pipeline, shadow map, fog / far, effects budget).

// cost per rung, highest first. tier: the name the effects and the jungle view read (low | medium | high).
//   msaa: 4x MSAA at pixel scale 1 (HD 1x only, the most expensive single item: about half the GPU
//   time of a frame on a fill-rate bound GPU); up: game pixels this many device pixels bigger than the
//   Pixel size setting gives (at 1080p HD 1x: +1 = a quarter of the pixels to shade, +2 = a ninth);
//   shadow: shadow map size, 0 = no sun shadows (also saves the shadow pass, about a quarter of the
//   draw calls); fog / far: multipliers on the map's fog and camera far plane; thick: the bold
//   two-pixel near outline. Measured per rung: test/gpubench.mjs.
export const LADDER = [
  { id: 'high',    tier: 'high',   msaa: true,  up: 0, shadow: 2048, fog: 1,    far: 1,   thick: true },
  { id: 'high-aa', tier: 'high',   msaa: false, up: 0, shadow: 2048, fog: 1,    far: 1,   thick: true },
  { id: 'medium',  tier: 'medium', msaa: false, up: 1, shadow: 2048, fog: 0.85, far: 0.8, thick: true },
  { id: 'low',     tier: 'low',    msaa: false, up: 1, shadow: 1024, fog: 0.7,  far: 0.6, thick: false },
  { id: 'low-r',   tier: 'low',    msaa: false, up: 2, shadow: 1024, fog: 0.7,  far: 0.6, thick: false },
  { id: 'lowest',  tier: 'low',    msaa: false, up: 2, shadow: 0,    fog: 0.7,  far: 0.6, thick: false },
];
// the fixed choices in Settings > Graphics
export const FIXED = { high: 0, medium: 2, low: 3 };

export const WINDOW_S = 1;
export const SLOW_MS = 21, VERY_SLOW_MS = 34;
export const FAST_MS = 17.5, FAST_P90_MS = 20;
export const UP_WAIT_S = 8, MAX_WAIT_S = 300, SETTLE_S = 0.75;
export const GAIN = 0.9, BLOCK_S = 60, MAX_BLOCK_S = 600;
const RECENT_S = 12; // left again within this long after trying a rung: that rung was too much

export const isSoftwareGL = (name) => /swiftshader|llvmpipe|softpipe|basic render|software/i.test(String(name || ''));

export class QualityGovernor {
  // onChange(rungIndex): called when Auto moves; start: the first rung
  constructor({ onChange = () => {}, start = 0, now = 0 } = {}) {
    this.onChange = onChange;
    this.level = start;
    this.wait = LADDER.map(() => UP_WAIT_S); // seconds of fast frames before trying rung i (from i + 1)
    this.tried = LADDER.map(() => -Infinity);  // when each rung was last stepped up to
    this.buf = []; this.winT = 0; this.slowRuns = 0; this.fastT = 0; this.settle = SETTLE_S;
    this.t = now; this.moves = 0; this.last = null;
    this.check = null;                      // a step down being judged: { from, med, meds }
    this.floor = -1; this.floorUntil = -Infinity; this.block = BLOCK_S; // no stepping below `floor` until then
  }
  get state() { return { level: this.level, id: LADDER[this.level].id, moves: this.moves, last: this.last, floor: this.t < this.floorUntil ? this.floor : -1 }; }

  // ms: time since the previous frame; active: driving (not paused, menu or hidden)
  frame(ms, active = true) {
    const s = ms / 1000;
    if (!active || !(ms > 0) || ms > 1000) { this.buf.length = 0; this.winT = 0; return; } // a stall (tab away, load) says nothing
    this.t += s;
    if (this.settle > 0) { this.settle -= s; return; }
    this.buf.push(ms); this.winT += s;
    if (this.winT < WINDOW_S) return;
    const a = this.buf.sort((x, y) => x - y), med = a[a.length >> 1], p90 = a[Math.min(a.length - 1, Math.floor(a.length * 0.9))];
    const win = this.winT;
    this.buf = []; this.winT = 0;
    this.last = { med: Math.round(med * 10) / 10, p90: Math.round(p90 * 10) / 10 };
    // A step down must pay for itself: judged on the two windows after it. If the frames did not get
    // at least 10% faster (the machine is held up by something the rung does not change, e.g. the CPU
    // or the physics), it goes back up and Auto stays at or above that rung for a minute (doubling each
    // time, up to ten): no lower picture for nothing.
    if (this.check) {
      const c = this.check;
      c.meds.push(med);
      if (c.meds.length < 2) return;
      this.check = null;
      if (Math.min(...c.meds) > c.med * GAIN) {
        this.floor = c.from; this.floorUntil = this.t + this.block; this.block = Math.min(MAX_BLOCK_S, this.block * 2);
        this.set(c.from, false);
        return;
      }
    }
    if (med > VERY_SLOW_MS) { this.slowRuns = 0; this.fastT = 0; this.down(2, med); return; }
    if (med > SLOW_MS) { this.fastT = 0; if (++this.slowRuns >= 2) { this.slowRuns = 0; this.down(1, med); } return; }
    this.slowRuns = 0;
    if (med < FAST_MS && p90 < FAST_P90_MS) {
      this.fastT += win;
      if (this.level > 0 && this.fastT >= this.wait[this.level - 1]) { this.fastT = 0; this.set(this.level - 1, true); }
    } else this.fastT = 0;
  }

  down(n, med) {
    let to = Math.min(LADDER.length - 1, this.level + n);
    if (this.t < this.floorUntil) to = Math.min(to, Math.max(this.level, this.floor));
    if (to === this.level) return;
    // the rung being left was tried only a moment ago: wait twice as long before trying it again
    if (this.t - this.tried[this.level] < RECENT_S) this.wait[this.level] = Math.min(MAX_WAIT_S, this.wait[this.level] * 2);
    const from = this.level;
    this.set(to, false);
    this.check = { from, med, meds: [] };
  }
  set(i, up) {
    this.level = i; this.moves++; this.settle = SETTLE_S; this.fastT = 0; this.slowRuns = 0; this.buf = []; this.winT = 0;
    if (up) this.tried[i] = this.t;
    this.onChange(i);
  }
}
