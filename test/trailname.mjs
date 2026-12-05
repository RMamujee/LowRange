// Which trail the HUD names (src/trail_lookup.js TrailLookup, read by main.js / hud.js / respawn.js and
// the Gauntlet's CourseSet): for every trail (and side course) on every crawl map, points along its
// centre line and across its corridor (centre, half way to each edge, 85% of the way) at the ground's
// height must be named as that trail. The only exceptions allowed are points that really are inside
// another trail's corridor too (two trails sharing ground: a junction, a crossing); they are printed.
// Also checks the naming rule for a run in progress (namedTrail): a run keeps its trail in its own
// corridor or in none, and gives way to the trail whose corridor the truck is in.
//   node test/trailname.mjs            (all crawl maps)     MAP=park|crawl|jungle|desert|snow node test/trailname.mjs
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

const T = await import('../src/terrain.js');
const { TrailLookup, namedTrail } = await import('../src/trail_lookup.js');
const { halfWidths } = await import('../src/trail_marks.js');
const { pathPoint, heightAt } = T;
let fails = 0, passes = 0;
const check = (ok, msg) => { if (!ok) { console.log('  FAIL', msg); fails++; } else passes++; return ok; };
console.log(`${T.MAP_NAME} (${T.MAP_ID})`);

// the paths named on this map: its trails, and on The Gauntlet's map its side courses (CourseSet)
const paths = [...T.TRAILS, ...T.COURSES];
const L = new TrailLookup(paths);
// brute force: is (x, z) inside path q's corridor (distance to its centre line against its half width)?
function inside(q, x, z, margin = 0.6) {
  const P = q.pts;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez;
    if (!L2) continue;
    const f = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / L2)), dx = x - a.x - ex * f, dz = z - a.z - ez * f, d = Math.hypot(dx, dz);
    if (d > 30) continue;
    const hw = halfWidths(q, a.s + (b.s - a.s) * f), w = -dx * ez + dz * ex >= 0 ? hw.pos : hw.neg;
    if (d <= w + margin) return true;
  }
  return false;
}

const FR = [0, 0.5, -0.5, 0.85, -0.85]; // of the half width, + = the +lat side
for (const [k, t] of paths.entries()) {
  let n = 0, ok = 0;
  const shared = new Map(), wrong = [];
  for (let s = 0; s <= t.length; s += 1) {
    const p = pathPoint(t, s), hw = halfWidths(t, s);
    for (const f of FR) {
      const off = f * (f >= 0 ? hw.pos : hw.neg), x = p.x - p.tz * off, z = p.z + p.tx * off;
      const y = heightAt(x, z) + 0.9; // a truck's chassis over the ground there
      const got = L.at(x, z, y);
      n++;
      if (got === k) { ok++; continue; }
      if (got >= 0 && inside(paths[got], x, z)) { const nm = paths[got].name, r = shared.get(nm) || { n: 0, s0: s, s1: s }; r.n++; r.s1 = s; shared.set(nm, r); continue; }
      wrong.push({ s, f, got: got < 0 ? 'none' : paths[got].name });
    }
  }
  const sh = [...shared].map(([nm, r]) => `${nm} x${r.n} (s ${r.s0}-${r.s1})`).join(', ');
  const line = `${t.name}: ${ok}/${n} points named ${t.name}${sh ? `; shared ground with ${sh}` : ''}${wrong.length ? `; WRONG at ${wrong.length}: ${wrong.slice(0, 6).map((w) => `s ${w.s} lat ${w.f} -> ${w.got}`).join(', ')}` : ''}`;
  if (check(wrong.length === 0, line)) console.log('  ' + line);
  if (sh) console.log(`  (allowed: ${t.name} shares ground with ${sh})`);
  // the centre line itself is never given to another trail
  let cl = 0;
  for (let s = 0; s <= t.length; s += 1) { const p = pathPoint(t, s); if (L.at(p.x, p.z, heightAt(p.x, p.z) + 0.9) === k) cl++; }
  const cn = Math.floor(t.length) + 1;
  check(cl >= cn - 2, `${t.name}: centre line named ${t.name} at ${cl}/${cn} m`);
}

// the naming rule with a run going (main.js trailUnderTruck, hud.js guidance, CourseSet)
if (paths.length > 1) {
  const a = 0, b = 1, pb = pathPoint(paths[b], paths[b].length / 2);
  const hereB = L.at(pb.x, pb.z, heightAt(pb.x, pb.z) + 0.9);
  check(hereB === b && namedTrail(hereB, a) === b, `a run on ${paths[a].name}, the truck in ${paths[b].name}'s corridor: named ${paths[b].name}`);
  const pa = pathPoint(paths[a], paths[a].length / 2), hereA = L.at(pa.x, pa.z, heightAt(pa.x, pa.z) + 0.9);
  check(namedTrail(hereA, a) === a, `a run on ${paths[a].name}, the truck in its corridor: named ${paths[a].name}`);
  check(namedTrail(-1, a) === a && namedTrail(-1, -1) === -1, 'a run keeps its trail when the truck is in no corridor; no run, no corridor: none');
  // far off every trail (outside the map's paths) nothing is named
  check(L.at(T.SIZE * 0.49, T.SIZE * 0.49, 0) === -1 || paths.some((q) => inside(q, T.SIZE * 0.49, T.SIZE * 0.49)), 'a map corner off every corridor: no trail');
}

// cost: a frame's query, no allocation (a rough timing over random points)
{
  const t0 = performance.now(), N = 100000;
  for (let i = 0; i < N; i++) L.at((Math.random() - 0.5) * T.SIZE, (Math.random() - 0.5) * T.SIZE, 20);
  const us = ((performance.now() - t0) * 1000) / N;
  check(us < 20, `lookup cost ${us.toFixed(2)} us per query`);
}

console.log(`  ${passes} checks passed${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
