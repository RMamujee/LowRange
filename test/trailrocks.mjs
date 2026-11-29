// The Trail Park's crawls by the numbers (src/maps/trailpark.js): one rating per trail, the whole
// width at that rating, no clean way round. Per trail:
//   - length, corridor width, sections, rock counts by kind
//   - the clear ways (t.ways) really are clear: no tall boulder ('block') within the rating's `clear`
//     half width of any way at any metre (so there are always several ways through)
//   - crawl rocks stand within the rating's crawl range; ledge pieces within its ledge range (or the
//     grade cap below it); nothing in the corridor is taller than a boulder should be
//   (a set-piece trail, t.pieces: Widowmaker Falls, src/maps/widowmaker.js: there are no laid-out ways and
//   no rating ranges per rock kind; test/setpieces.mjs checks it piece by piece. Here: its scout line is
//   passable and the no-clean-way check below, at SET_MIN m)
//   - NO CLEAN WAY: in every 30 m window of the rocky part (past the mouths, bog excepted), no route of the Cruiser's
//     wheels (two axles 3 m apart, each two 0.4 m tracks 1.62 m apart, turning at most 14 degrees off
//     the trail's line) gets through without a tyre meeting a rock at least as tall as the rating's
//     smallest crawl rock, or dropping into one of the cross-axle holes (t.holes)
// usage: node test/trailrocks.mjs   (MAP defaults to park)
process.env.MAP ||= 'park';
const T = await import('../src/terrain.js');
const { TRAILS, generateRocks, heightAt, pathPoint } = T;
let fails = 0;
const SET_MIN = 0.3; // (set-piece trails: the rock a tyre must meet in every window, m)
const check = (ok, msg) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const rocks = generateRocks();
// each rock: centre, horizontal reach, top above the ground
for (const r of rocks) { let m = 0, top = -1e9; for (let i = 0; i < r.pts.length; i += 3) { m = Math.max(m, Math.hypot(r.pts[i], r.pts[i + 2])); top = Math.max(top, r.pts[i + 1]); } r.rad = m; r.topH = r.y + top - heightAt(r.x, r.z); }
for (const t of TRAILS.filter((q) => q.ways)) {
  const R = t.rating, mine = rocks.filter((r) => r.crux?.trail === t.name), kinds = {};
  for (const r of mine) kinds[r.crux.kind] = (kinds[r.crux.kind] || 0) + 1;
  const wmax = Math.max(...t.pts.map((p) => p.w));
  console.log(`${t.name} (${t.diff}): ${t.length.toFixed(0)} m, corridor ${t.width}-${wmax.toFixed(1)} m, sections ${t.sections.map((c) => `${c.type} ${(c.s1 - c.s0).toFixed(0)}`).join(', ')}`);
  console.log(`  rocks: ${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  if (t.pieces) check(!t.scout.walls.length, `set pieces: the scout's line gets through (${t.scout.walls.length} walls, ${t.scout.trimmed} loose-sized rocks' crowns knocked down to clear a diff)`);
  // ways clear of tall boulders (a set-piece trail has none: its one way is the scout's line through the rock)
  if (!t.pieces) {
  const blocks = mine.filter((r) => r.crux.kind === 'block');
  let worst = Infinity, at = null;
  for (let k = 0; k < t.ways.length; k++) for (let s = 0; s <= t.length; s += 1) {
    const p = pathPoint(t, s), o = t.wayAt(k, s), x = p.x - p.tz * o, z = p.z + p.tx * o;
    for (const b of blocks) { if (Math.abs(b.x - x) > 4 || Math.abs(b.z - z) > 4) continue; const d = Math.hypot(b.x - x, b.z - z) - b.rad; if (d < worst) { worst = d; at = [k, s]; } }
  }
  check(worst >= R.clear * 0.9 - 0.05, `ways clear of tall boulders: nearest ${worst.toFixed(2)} m from a way (rating clear ${R.clear} m; way ${at?.[0]} at s=${at?.[1]})`);
  // heights
  const crawl = mine.filter((r) => r.crux.kind === 'crawl'), ledges = mine.filter((r) => r.crux.kind === 'ledge');
  const cmax = Math.max(...crawl.map((r) => r.crux.top)), cmin = Math.min(...crawl.map((r) => r.crux.top));
  check(cmax <= R.crawl[1] + 1e-6 && cmin >= R.crawl[0] - 1e-6, `crawl rocks ${crawl.length}: tops ${cmin.toFixed(2)}-${cmax.toFixed(2)} m (rating ${R.crawl[0]}-${R.crawl[1]})`);
  if (ledges.length) {
    const lmax = Math.max(...ledges.map((r) => r.crux.rise)), lmin = Math.min(...ledges.map((r) => r.crux.rise));
    check(lmax <= R.ledge[1] + 1e-6, `ledge pieces ${ledges.length}: rises ${lmin.toFixed(2)}-${lmax.toFixed(2)} m (rating ${R.ledge[0]}-${R.ledge[1]}, lower only under the grade cap)`);
  }
  }
  // no clean way: a (s, lat) grid of where the vehicle's centre would put a tyre on a rock
  const minTop = t.pieces ? SET_MIN : R.crawl[0], DS = 0.5, DL = 0.25, TR = 1.62 / 2, TW = 0.2;
  const obstacles = rocks.filter((r) => r.topH >= minTop && (r.crux?.trail === t.name || !r.crux)); // (embedded rock counts where it stands that tall: the slabs' ribs)
  const s0 = 26, s1 = t.length - 26, ns = Math.ceil((s1 - s0) / DS); // (the first and last 26 m: the gate and the narrow mouth it opens out of)
  const hwMax = wmax / 2 + 1, nl = Math.ceil((2 * hwMax) / DL) + 1;
  const tyre = new Uint8Array(ns * nl); // a tyre pair (one axle) centred at row i, lateral j, meets a rock
  for (let i = 0; i < ns; i++) {
    const s = s0 + i * DS, p = pathPoint(t, s), hw = (pathPoint(t, s), t.pts.find((q) => q.s >= s)?.w ?? t.width) / 2;
    const near = obstacles.filter((r) => Math.abs(r.x - p.x) < hw + 4 && Math.abs(r.z - p.z) < hw + 4);
    // the cross-axle holes (t.holes): a tyre dropping into one is as much an obstacle as a rock on top
    for (const h of t.holes ?? []) if (h.depth >= minTop * 0.8 && Math.abs(h.s - s) < 1.5) { const hp = pathPoint(t, h.s); near.push({ x: hp.x - hp.tz * h.lat, z: hp.z + hp.tx * h.lat, rad: 0.75 }); }
    for (let j = 0; j < nl; j++) {
      const lat = -hwMax + j * DL;
      if (Math.abs(lat) > hw - 1.0) { tyre[i * nl + j] = 1; continue; } // (the truck stays inside the corridor)
      let hit = false;
      for (const sd of [-1, 1]) {
        const o = lat + sd * TR, x = p.x - p.tz * o, z = p.z + p.tx * o;
        for (const r of near) if (Math.hypot(r.x - x, r.z - z) < r.rad * 0.8 + TW) { hit = true; break; }
        if (hit) break;
      }
      if (hit) tyre[i * nl + j] = 1;
    }
  }
  // the truck at row i: its front axle 1.5 m ahead, its rear 1.5 m behind (the Cruiser's wheelbase is
  // 3.24 m), both on the same line
  const bad = new Uint8Array(ns * nl);
  for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) bad[i * nl + j] = tyre[Math.min(ns - 1, i + 3) * nl + j] | tyre[Math.max(0, i - 3) * nl + j];
  const mud = (s) => t.mud && s / t.length > t.mud[0] - 0.03 && s / t.length < t.mud[1] + 0.03;
  let clean = 0, windows = 0, cleanAt = [];
  for (let w0 = 0; w0 + 60 <= ns; w0 += 20) {
    const sA = s0 + w0 * DS, sB = sA + 30;
    if (mud(sA) || mud(sB) || mud((sA + sB) / 2)) continue;
    windows++;
    // reachable lateral cells, row by row; it may move one lateral cell (0.25 m) every other row (1 m):
    // about 14 degrees off the trail's line, as a long truck threading rocks does
    let row = new Uint8Array(nl); for (let j = 0; j < nl; j++) row[j] = bad[w0 * nl + j] ? 0 : 1;
    for (let i = w0 + 1; i < w0 + 60 && row.some((v) => v); i++) {
      const nx = new Uint8Array(nl);
      const side = i % 2 === 0;
      for (let j = 0; j < nl; j++) if (!bad[i * nl + j] && (row[j] || (side && ((j && row[j - 1]) || (j < nl - 1 && row[j + 1]))))) nx[j] = 1;
      row = nx;
    }
    if (row.some((v) => v)) { clean++; cleanAt.push(sA.toFixed(0)); }
  }
  check(clean === 0, `no clean way: ${windows} windows of 30 m, ${clean} with a route no tyre meets a rock of ${minTop} m+ on${clean ? ` (from s=${cleanAt.slice(0, 8).join(', ')})` : ''}`);
}
console.log(fails ? `${fails} check(s) failed` : 'all trail rock checks passed');
process.exitCode = fails ? 1 : 0;
