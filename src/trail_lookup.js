// Which trail the truck is on, and where each trail's run starts and finishes. Pure (no three.js, no
// DOM, no map import), so Node tests use it as is.
//
// TrailLookup: the trail whose corridor contains a point, judged by distance to the trail's centre
// line against its half width there (nearest centre line wins where corridors overlap). It works from
// what every map's trails have: a centre line (`pts` with x, z, s, and h when known) and a half width
// at s (src/trail_marks.js halfWidths: `t.halfWidthAt(s)` as { left, right } or a number, per-point
// `w`, else `width / 2`). The baked GRID.path labels can't answer this: they hold one path per cell
// (where corridors meet one wins), some routes are not labelled at all (the desert's dune route) and
// set-piece ground reaches past the labelled tread.
//
// Cheap enough to run every frame: a coarse grid of cells, each listing the centre-line segments whose
// corridor reaches it; a query looks at one cell's segments and allocates nothing.
//
// runEnds(t): THE start and finish of a trail's run, in its built driving direction (its points run
// start to finish; the obstacles are designed that way). A gate trail's start gate is GATE_IN m in
// from its first point and its finish gate GATE_IN m in from its last; a staged course (The Gauntlet,
// its side courses) starts at its stage 1 gate and finishes at its last stage's gate. Every consumer
// (gates and signs in the world, the map, the spawn list, the HUD, the run clock, Backspace / Y)
// reads its ends from here.
import { pathPoint } from './maps/common.js';
import { halfWidths } from './trail_marks.js';

export const GATE_IN = 3; // m in from a gate trail's end where its gate stands

export function runEnds(t) {
  if (t.stages?.length) {
    const a = t.stages[0], b = t.stages.at(-1);
    return { start: { ...pathPoint(t, a.gateS), s: a.gateS }, finish: { ...pathPoint(t, b.gateS), s: b.gateS } };
  }
  const sa = Math.min(GATE_IN, t.length / 2), sb = Math.max(t.length - GATE_IN, t.length / 2);
  return { start: { ...pathPoint(t, sa), s: sa }, finish: { ...pathPoint(t, sb), s: sb } };
}

// The trail to name for a truck whose corridor lookup says `here` (-1: no trail's corridor) while the
// run on trail `active` is going (-1: no run): an active run keeps its trail only while the truck is
// in that trail's corridor or in no trail's corridor at all; otherwise the trail it is in.
export const namedTrail = (here, active) => (active >= 0 && (here < 0 || here === active) ? active : here);

// A gate trail's run clock (park, island, desert; main.js updateTrails): the gate at the trail's start
// starts a run, the gate at its finish ends it. One direction: the far end's gate is a finish only.
// A gate is "reached" within width / 2 + 2.5 m of it and 4 m of its height (the run's own gates only).
export const GATE_R = 2.5;
export class GateRuns {
  constructor(trails, heightAt) {
    this.trails = trails;
    this.ends = trails.map(runEnds);
    this.gh = this.ends.map((e) => [heightAt(e.start.x, e.start.z), heightAt(e.finish.x, e.finish.z)]);
    this.inFinish = new Uint8Array(trails.length); // in a finish gate's reach (for a once-per-visit 'wrongway')
  }
  near(i, end, p) {
    const t = this.trails[i], e = end ? this.ends[i].finish : this.ends[i].start;
    return Math.hypot(e.x - p.x, e.z - p.z) < t.width / 2 + GATE_R && Math.abs(this.gh[i][end] - p.y) < 4;
  }
  // p: the truck; active: the run going ({ trail, t }) or null. Returns null or one event:
  // { type: 'start' | 'finish' | 'wrongway', trail } ('wrongway': into a finish gate with no run on that trail)
  update(p, active) {
    let ev = null;
    for (let i = 0; i < this.trails.length; i++) {
      const inF = this.near(i, 1, p);
      if (inF && active && active.trail === i && active.t > 4) ev = ev || { type: 'finish', trail: i };
      else if (inF && !this.inFinish[i] && !(active && active.trail === i)) ev = ev || { type: 'wrongway', trail: i };
      this.inFinish[i] = inF ? 1 : 0;
      if (!ev && (!active || active.trail !== i) && this.near(i, 0, p)) ev = { type: 'start', trail: i };
    }
    return ev;
  }
}

export class TrailLookup {
  // paths: trails (and side courses); opts: cell (m), margin (m past the half width still counted
  // inside: the truck's centre over the corridor's edge), dy (m of height off the centre line still
  // counted, plus slope * |lat| for cambered corridors)
  constructor(paths, { cell = 8, margin = 0.6, dy = 3, slope = 0.6 } = {}) {
    this.paths = paths; this.cell = cell; this.margin = margin; this.dy = dy; this.slope = slope;
    // flat segment arrays: a (x, z, s, h, half widths +lat / -lat) and the segment's path index
    const segs = [];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    paths.forEach((t, pi) => {
      const P = t.pts;
      const hw = P.map((p) => halfWidths(t, p.s ?? 0));
      for (let i = 1; i < P.length; i++) {
        const a = P[i - 1], b = P[i];
        if (a.x === b.x && a.z === b.z) continue;
        const r = Math.max(hw[i - 1].pos, hw[i - 1].neg, hw[i].pos, hw[i].neg) + margin;
        segs.push({ pi, a, b, ha: hw[i - 1], hb: hw[i], r });
        x0 = Math.min(x0, a.x - r, b.x - r); x1 = Math.max(x1, a.x + r, b.x + r);
        z0 = Math.min(z0, a.z - r, b.z - r); z1 = Math.max(z1, a.z + r, b.z + r);
      }
    });
    const n = segs.length;
    this.n = n;
    this.ax = new Float64Array(n); this.az = new Float64Array(n); this.bx = new Float64Array(n); this.bz = new Float64Array(n);
    this.ah = new Float64Array(n); this.bh = new Float64Array(n);
    this.apos = new Float64Array(n); this.aneg = new Float64Array(n); this.bpos = new Float64Array(n); this.bneg = new Float64Array(n);
    this.pi = new Int32Array(n);
    segs.forEach((g, k) => {
      this.ax[k] = g.a.x; this.az[k] = g.a.z; this.bx[k] = g.b.x; this.bz[k] = g.b.z;
      this.ah[k] = Number.isFinite(g.a.h) ? g.a.h : NaN; this.bh[k] = Number.isFinite(g.b.h) ? g.b.h : NaN;
      this.apos[k] = g.ha.pos; this.aneg[k] = g.ha.neg; this.bpos[k] = g.hb.pos; this.bneg[k] = g.hb.neg;
      this.pi[k] = g.pi;
    });
    // cells: start offsets + a flat list of segment indices (CSR)
    if (!n) { x0 = z0 = 0; x1 = z1 = 1; }
    this.x0 = x0; this.z0 = z0;
    this.nx = Math.max(1, Math.ceil((x1 - x0) / cell)); this.nz = Math.max(1, Math.ceil((z1 - z0) / cell));
    const cells = Array.from({ length: this.nx * this.nz }, () => []);
    segs.forEach((g, k) => {
      const i0 = Math.max(0, Math.floor((Math.min(g.a.x, g.b.x) - g.r - x0) / cell)), i1 = Math.min(this.nx - 1, Math.floor((Math.max(g.a.x, g.b.x) + g.r - x0) / cell));
      const j0 = Math.max(0, Math.floor((Math.min(g.a.z, g.b.z) - g.r - z0) / cell)), j1 = Math.min(this.nz - 1, Math.floor((Math.max(g.a.z, g.b.z) + g.r - z0) / cell));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells[i * this.nz + j].push(k);
    });
    this.start = new Int32Array(cells.length + 1);
    let tot = 0; cells.forEach((c, i) => { this.start[i] = tot; tot += c.length; }); this.start[cells.length] = tot;
    this.list = new Int32Array(tot);
    cells.forEach((c, i) => this.list.set(c, this.start[i]));
    this.d = Infinity; // distance to the winning trail's centre line, after at()
  }

  // index (into paths) of the trail whose corridor holds (x, z), or -1. y: the truck's height (skip
  // the height test when undefined)
  at(x, z, y) {
    this.d = Infinity;
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    const c = i * this.nz + j, e = this.start[c + 1];
    let best = -1, bd = Infinity;
    for (let q = this.start[c]; q < e; q++) {
      const k = this.list[q];
      const ax = this.ax[k], az = this.az[k], ex = this.bx[k] - ax, ez = this.bz[k] - az, L2 = ex * ex + ez * ez;
      let f = ((x - ax) * ex + (z - az) * ez) / L2;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      const dx = x - ax - ex * f, dz = z - az - ez * f, d = Math.sqrt(dx * dx + dz * dz);
      if (d >= bd) continue;
      // which side: +lat is (-tz, tx) (src/trail_marks.js)
      const lat = -dx * ez + dz * ex;
      const hw = lat >= 0 ? this.apos[k] + (this.bpos[k] - this.apos[k]) * f : this.aneg[k] + (this.bneg[k] - this.aneg[k]) * f;
      if (d > hw + this.margin) continue;
      if (y !== undefined) {
        const h = this.ah[k] + (this.bh[k] - this.ah[k]) * f;
        if (h === h && Math.abs(y - h) > this.dy + this.slope * d) continue; // (NaN h: no height known)
      }
      best = this.pi[k]; bd = d;
    }
    this.d = bd;
    return best;
  }
}
