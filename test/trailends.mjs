// One start and one finish per trail (src/trail_lookup.js runEnds: trails run one way, from their first
// point, the way their obstacles are built), and every consumer agrees on them. For every trail (and
// Gauntlet side course) on every crawl map:
//  - the big map's start / finish marks (src/hud/mapview.js trailEndMarks)
//  - the spawn points for that trail (src/spawns.js: the start one outside the start gate facing it,
//    the finish one past the finish gate; a staged course's stage 1 / START point before its start gate)
//  - Backspace's / Y's start pose (src/respawn.js trailStart)
//  - where the run clock really starts and stops: a gate trail driven from its start spawn along its
//    centre line (main.js updateTrails' GateRuns), a staged course driven through its gates (CrawlCourse)
// are all within a few metres of the start, and the finish ones of the finish. Driving a gate trail the
// wrong way (from its finish) never starts a run.
//   node test/trailends.mjs            (all crawl maps)     MAP=park|crawl|jungle|desert|snow node test/trailends.mjs
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (!process.env.MAP) {
  let failed = 0;
  for (const m of ['park', 'crawl', 'jungle', 'desert', 'snow']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, MAP: m }, stdio: 'inherit' });
    if (r.status !== 0) failed++;
  }
  console.log(failed ? `${failed} map(s) FAILED` : 'all maps passed');
  process.exit(failed ? 1 : 0);
}

const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)) };
const T = await import('../src/terrain.js');
const S = await import('../src/spawns.js');
const R = await import('../src/respawn.js');
const { runEnds, GateRuns, GATE_R } = await import('../src/trail_lookup.js');
const { trailEndMarks } = await import('../src/hud/mapview.js');
const { CrawlCourse } = await import('../src/crawl_course.js');
const { pathPoint, heightAt } = T;
let fails = 0, passes = 0;
const check = (ok, msg) => { if (!ok) { console.log('  FAIL', msg); fails++; } else passes++; return ok; };
console.log(`${T.MAP_NAME} (${T.MAP_ID})`);

const rocks = T.generateRocks(), trees = T.generateTrees(rocks);
const list = S.buildSpawnPoints({ rocks, trees, warn: () => {} });
const marks = trailEndMarks();
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const fwd = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];
const facing = (sp, g) => { const [fx, fz] = fwd(sp.yaw), d = dist(sp, g) || 1; return ((g.x - sp.x) * fx + (g.z - sp.z) * fz) / d; };
const f1 = (v) => v.toFixed(1);

const paths = [...T.TRAILS.map((t, i) => ({ t, who: { trail: i } })), ...T.COURSES.map((C) => ({ t: C, who: { course: C.id } }))];
for (const { t, who } of paths) {
  const E = runEnds(t), staged = !!t.stages, rows = [];
  // the built direction: the start is the trail's first point end
  check(dist(E.start, t.pts[0]) < dist(E.start, t.pts.at(-1)) && dist(E.finish, t.pts.at(-1)) < dist(E.finish, t.pts[0]), `${t.name}: the start is at its first point, the finish at its last`);
  // 1. the map's marks
  const mk = (kind) => marks.find((m) => m.kind === kind && (who.course ? m.course === who.course : m.trail === who.trail));
  const ms = mk('start'), mf = mk('finish');
  check(ms && dist(ms, E.start) < 0.5 && mf && dist(mf, E.finish) < 0.5, `${t.name}: map start mark ${ms ? f1(dist(ms, E.start)) : '-'} m from the start gate, finish mark ${mf ? f1(dist(mf, E.finish)) : '-'} m from the finish gate`);
  rows.push(`map S ${f1(dist(ms, E.start))} / F ${f1(dist(mf, E.finish))} m`);
  // 2. spawn points
  if (!staged) {
    const Rg = t.width / 2 + GATE_R;
    const ss = list.find((s) => s.kind === 'trail' && s.trail === who.trail && s.end === 0), sf = list.find((s) => s.kind === 'trail' && s.trail === who.trail && s.end === 1);
    if (check(!!ss, `${t.name}: has a start spawn point`)) {
      const d = dist(ss, E.start), fc = facing(ss, E.start);
      check(d < Rg + 16 && d < dist(ss, E.finish) && fc > 0.9 && ss.tag === 'START', `${t.name}: start spawn ${f1(d)} m from the start gate (reach ${f1(Rg)}), facing it (${fc.toFixed(2)}), tagged ${ss.tag}`);
      rows.push(`spawn START ${f1(d)} m`);
    }
    if (sf) {
      const d = dist(sf, E.finish), fc = facing(sf, E.finish);
      check(d < Rg + 16 && d < dist(sf, E.start) && fc < -0.9 && sf.tag === 'FINISH', `${t.name}: finish spawn ${f1(d)} m from the finish gate, facing away from it (${fc.toFixed(2)}), tagged ${sf.tag}`);
      rows.push(`spawn FINISH ${f1(d)} m`);
    } else console.log(`  (${t.name}: no finish spawn point: no safe spot past its finish)`);
  } else {
    const ss = who.course ? list.find((s) => s.kind === 'course' && s.course === who.course && s.stage === 1) : list.find((s) => s.kind === 'stage' && s.stage === 1);
    const sf = who.course ? list.find((s) => s.kind === 'course' && s.course === who.course && s.stage === 0) : list.find((s) => s.kind === 'summit');
    if (check(!!ss, `${t.name}: has a start spawn point`)) {
      const d = dist(ss, E.start), fc = facing(ss, E.start);
      check(d < 16 && d < dist(ss, E.finish) && fc > 0.9, `${t.name}: start spawn "${ss.name}" ${f1(d)} m before the start gate, facing it (${fc.toFixed(2)})`);
      rows.push(`spawn start ${f1(d)} m`);
    }
    if (check(!!sf, `${t.name}: has a finish / summit spawn point`)) {
      const d = dist(sf, E.finish);
      check(d < 16 && d < dist(sf, E.start), `${t.name}: finish spawn "${sf.name}" ${f1(d)} m from the finish gate`);
      rows.push(`spawn finish ${f1(d)} m`);
    }
  }
  // 3. Backspace / Y start pose: just inside a gate trail's start gate, just before a course's
  const tp = R.trailStart(t), dS = dist(tp, E.start);
  check(dS < 5 && dS < dist(tp, E.finish) && facing(tp, pathPoint(t, Math.min(t.length, (staged ? t.stages[0].gateS : R.START_IN) + 10))) > 0.8, `${t.name}: Backspace / Y start ${f1(dS)} m from the start gate, facing along the trail`);
  rows.push(`respawn ${f1(dS)} m`);
  // 4. the run clock
  if (!staged) {
    // drive from the start spawn (or straight in from the road) to the trail's first point, then along it
    const runs = new GateRuns(T.TRAILS, heightAt), at = (x, z) => ({ x, y: heightAt(x, z) + 0.9, z });
    const ss = list.find((s) => s.kind === 'trail' && s.trail === who.trail && s.end === 0) || { x: t.pts[0].x - pathPoint(t, 0).tx * 12, z: t.pts[0].z - pathPoint(t, 0).tz * 12 };
    let active = null, started = null, finished = null, others = 0;
    const step = (p) => {
      if (active) active.t += 0.5;
      const e = runs.update(p, active);
      if (!e) return;
      if (e.trail !== who.trail) { others++; return; }
      if (e.type === 'start' && !active) { active = { trail: e.trail, t: 0 }; started = started || p; }
      if (e.type === 'finish') { finished = p; active = null; }
    };
    const p0 = t.pts[0];
    for (let k = 0; k <= 40; k++) { const f = k / 40; step(at(ss.x + (p0.x - ss.x) * f, ss.z + (p0.z - ss.z) * f)); }
    for (let s = 0; s <= t.length; s += 0.5) { const p = pathPoint(t, s); step(at(p.x, p.z)); }
    const Rg = t.width / 2 + GATE_R + 0.6;
    check(started && dist(started, E.start) <= Rg && finished && dist(finished, E.finish) <= Rg, `${t.name}: driven from its start spawn, the clock starts ${started ? f1(dist(started, E.start)) : '-'} m from the start gate and stops ${finished ? f1(dist(finished, E.finish)) : '-'} m from the finish gate (reach ${f1(Rg)})${others ? ` (${others} other trails' gate events on the way)` : ''}`);
    rows.push(`clock start ${started ? f1(dist(started, E.start)) : '-'} / stop ${finished ? f1(dist(finished, E.finish)) : '-'} m`);
    // the wrong way: from the finish spawn into the trail and down it to the start
    const back = new GateRuns(T.TRAILS, heightAt), sf = list.find((s) => s.kind === 'trail' && s.trail === who.trail && s.end === 1);
    let wrongStart = null, wrongway = 0, act = null;
    const pN = t.pts.at(-1), from = sf || { x: pN.x + pathPoint(t, t.length).tx * 12, z: pN.z + pathPoint(t, t.length).tz * 12 };
    const stepB = (p) => { const e = back.update(p, act); if (!e || e.trail !== who.trail) return; if (e.type === 'start') { wrongStart = wrongStart || { p, d: dist(p, E.start) }; act = { trail: e.trail, t: 0 }; } if (e.type === 'wrongway') wrongway++; };
    for (let k = 0; k <= 40; k++) { const f = k / 40; stepB(at(from.x + (pN.x - from.x) * f, from.z + (pN.z - from.z) * f)); }
    for (let s = t.length; s >= t.length / 2; s -= 0.5) { const p = pathPoint(t, s); stepB(at(p.x, p.z)); }
    check(!wrongStart && wrongway === 1, `${t.name}: driven in from its finish, no run starts (${wrongStart ? 'a run started!' : 'none'}), one 'this is the finish' notice (${wrongway})`);
  } else {
    const c = new CrawlCourse(t, t.stages, { key: `trailends.${t.name}` });
    let started = null, finished = null;
    for (let s = Math.max(0, t.stages[0].s0 - 1.5); s <= t.length; s += 0.1) {
      const p = pathPoint(t, s);
      for (const e of c.update({ x: p.x, y: heightAt(p.x, p.z) + 0.9, z: p.z }, 0.05)) { if (e.type === 'start') started = p; if (e.type === 'finish') finished = p; }
    }
    check(started && dist(started, E.start) < 1 && finished && dist(finished, E.finish) < 1, `${t.name}: the run clock starts ${started ? f1(dist(started, E.start)) : '-'} m from the start gate and stops ${finished ? f1(dist(finished, E.finish)) : '-'} m from the finish gate`);
    rows.push(`clock start ${started ? f1(dist(started, E.start)) : '-'} / stop ${finished ? f1(dist(finished, E.finish)) : '-'} m`);
  }
  console.log(`  ${t.name}: ${rows.join(', ')}`);
}

console.log(`  ${passes} checks passed${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
