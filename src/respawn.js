// Backspace: where a respawn puts the truck. No three.js and no DOM, so Node tests use it as is.
//
// The rule: back to the start of the crawl the driver most recently STARTED, if they started one
// since their last spawn and have neither finished it nor picked a spawn point since; otherwise back
// to the last place they spawned (the map's default spawn, or the last spawn point chosen with J).
//
// "Started a crawl":
// - a gate trail (Trail Park, Coralume Island, Sunfall Basin: entered through the gate at its start,
//   main.js updateTrails; trails run one way, src/trail_lookup.js runEnds): its run has begun at the
//   gate AND the truck has since been on that trail (inside its corridor by src/trail_lookup.js, or
//   within its tread of the centreline) at least COMMIT m along it from the start. Only tripping a
//   gate from the road beside it is not a start.
// - a staged course (The Gauntlet and its side courses, src/crawl_course.js): its 'start' event, i.e.
//   driving forward across the stage 1 gate on the course corridor. Joining at a later gate (a bypass
//   spur) is not a start.
// "Finished": the run's finish (the gate at the far end; a course's summit / finish gate). A finish,
// a new spawn (J, the pause menu, a rig change, a fresh start) forgets the crawl. A jungle tow out of
// the sea is not a spawn: it keeps both the spawn and the crawl.
//
// Trail starts are read from the map data through trailStart() only: a trail's centreline `pts`
// (x, z, s) and `length`, and for a staged course `stages[0].s0`. Both map data shapes (trailpark.js /
// crawl.js and widecrawl.js) give every trail those. The start rule also reads `width`, `pts[].h` and
// the corridor half widths (src/trail_lookup.js).
import { pathPoint } from './terrain.js';
import { TrailLookup } from './trail_lookup.js';

export const COMMIT = 10;     // m along a gate trail, from its start, that makes a run a started crawl
export const START_IN = 7;    // m in from a gate trail's first point where its start pose sits (the gate is at 3 m)

// The start pose of a trail: { x, z, yaw } facing along it, at its start (trails run one way, from
// their first point: src/trail_lookup.js runEnds). A gate trail's is START_IN m in, just past its start
// gate (inside it, so the run clock is going). A staged course starts 1.5 m before its stage 1 gate's
// stage begins (the Y restart spot), so driving forward crosses the gate and starts a new run.
export function trailStart(t) {
  const p = pathPoint(t, t.stages?.length ? Math.max(0.5, t.stages[0].s0 - 1.5) : START_IN);
  return { x: p.x, z: p.z, yaw: Math.atan2(-p.tx, -p.tz) };
}

// the trail point nearest (x, z): its arc length s, height h and distance d
export function nearestOn(t, x, z) {
  let b = t.pts[0], bd = Infinity;
  for (const q of t.pts) { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) { bd = d; b = q; } }
  return { s: b.s, h: b.h, d: Math.sqrt(bd) };
}

export class RespawnPlan {
  // trails: the map's TRAILS (gate trails)
  constructor(trails = []) { this.trails = trails; this.lookup = trails.length ? new TrailLookup(trails) : null; this.spawn = null; this.crawl = null; this.pending = null; }

  // a spawn (the map's default, a J spawn point, a fresh start): the place Backspace returns to; any crawl is forgotten
  spawned(sp) { this.spawn = sp; this.crawl = null; this.pending = null; }

  // a gate trail's run began at its start gate (trail index i): a candidate until the truck is COMMIT m in
  runStarted(i) { this.pending = { trail: i, from: 0 }; }

  // per frame, gate-trail maps: commits the pending run once the truck is far enough into its corridor
  update(p) {
    const q = this.pending;
    if (!q) return false;
    const t = this.trails[q.trail], n = nearestOn(t, p.x, p.z);
    // on it: inside its corridor (nearest centre line where corridors overlap), or within its tread of
    // the centreline
    const on = this.lookup.at(p.x, p.z, p.y) === q.trail || (n.d < t.width / 2 + 1 && Math.abs(p.y - n.h) < 4);
    if (!on || n.s < COMMIT) return false;
    this.crawl = { trail: q.trail, from: q.from, name: t.name }; this.pending = null;
    return true;
  }

  // a staged course's run started at its start gate (c: a CrawlCourse, c.trail its path)
  courseStarted(c) { this.crawl = { course: c, name: c.trail.name }; this.pending = null; }

  // a run finished: a gate trail (index i) or a staged course (c). Forgets the crawl if it was that one
  finished({ trail = null, course = null } = {}) {
    const k = this.crawl;
    if (k && ((course && k.course === course) || (trail !== null && k.trail === trail))) this.crawl = null;
    if (trail !== null && this.pending?.trail === trail) this.pending = null;
  }

  // where Backspace goes: { kind: 'crawl', x, z, yaw, name, trail?, from?, course? } or { kind: 'spawn', sp }
  target() {
    const k = this.crawl;
    if (k) {
      const pose = trailStart(k.course ? k.course.trail : this.trails[k.trail]);
      return { kind: 'crawl', ...pose, ...k };
    }
    return { kind: 'spawn', sp: this.spawn };
  }
}
