// Map box props (MAP.PROPS: the snow lodge, the desert camp, the race track's walls, the island's
// bridge rails) against the drivable network, on every map: no prop's box collider stands on the
// tread of a road, trail or track (a solid wall across the road: Brimfrost Lodge stood across the
// Valley Loop), and no tree trunk stands inside one. Fast, no physics:
//   node test/mapprops.mjs            (every map, one process each: the map is picked at import)
//   MAP=snow node test/mapprops.mjs
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (!process.env.MAP) {
  let failed = 0;
  for (const map of ['park', 'race', 'crawl', 'jungle', 'desert', 'snow']) {
    try { process.stdout.write(execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, MAP: map }, encoding: 'utf8' })); }
    catch (e) { failed++; process.stdout.write(e.stdout || ''); console.log(`  FAIL ${map}: ${e.message.split('\n')[0]}`); }
  }
  console.log(failed ? `${failed} MAP(S) FAILED` : 'mapprops: all checks passed on every map');
  process.exit(failed ? 1 : 0);
}

const T = await import('../src/terrain.js');
const { MAP_ID, PROPS, ROADS, TRAILS, TRACK, pathPoint } = T;
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log(`  FAIL [${MAP_ID}]`, msg); } return ok; };

// signed distance (m) from (x, z) to a prop's box footprint (rotY as the collider and the view use it)
function boxDist(b, x, z) {
  const c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0), dx = x - b.x, dz = z - b.z;
  const u = dx * c - dz * s, v = dx * s + dz * c, ex = Math.abs(u) - b.hx, ez = Math.abs(v) - b.hz;
  return Math.hypot(Math.max(ex, 0), Math.max(ez, 0)) + Math.min(Math.max(ex, ez), 0);
}

// every 0.5 m of every road, trail and the race track: the centre line and its tread half width
const tread = [];
for (const p of [...ROADS, ...TRAILS, ...(TRACK ? [TRACK] : [])]) {
  if (!p.length || !p.pts) continue;
  const hw = (p.width ?? 8) / 2;
  for (let s = 0; s <= p.length; s += 0.5) { const q = pathPoint(p, s); tread.push({ x: q.x, z: q.z, hw, name: p.name ?? 'track', s }); }
}
for (const b of PROPS) {
  if (b.kind === 'deck') continue; // (the island's bridge and dock planks: built to be driven on)
  let worst = null;
  for (const q of tread) {
    if (Math.abs(q.x - b.x) > 40 || Math.abs(q.z - b.z) > 40) continue;
    const d = boxDist(b, q.x, q.z) - q.hw; // < 0: the box reaches onto the tread
    if (!worst || d < worst.d) worst = { d, q };
  }
  if (worst) check(worst.d > -0.25, `${b.kind ?? 'prop'} at ${b.x.toFixed(1)}, ${b.z.toFixed(1)} stands ${(-worst.d).toFixed(2)} m onto the tread of ${worst.q.name} (s ${worst.q.s})`);
}
const trees = T.generateTrees(T.generateRocks());
for (const t of trees) for (const b of PROPS) check(boxDist(b, t.x, t.z) > 0.3, `a ${t.kind ?? 'tree'} trunk at ${t.x.toFixed(1)}, ${t.z.toFixed(1)} inside ${b.kind ?? 'prop'} at ${b.x.toFixed(1)}, ${b.z.toFixed(1)}`);

console.log(`  ${MAP_ID}: ${PROPS.length} props, ${trees.length} trees: ${fails ? fails + ' failures' : 'ok'}`);
process.exit(fails ? 1 : 0);
