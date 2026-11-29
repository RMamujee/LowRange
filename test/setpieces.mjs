// The set-piece crawls (src/maps/setpieces.js): Widowmaker Falls (park), The Gauntlet and Cobble Gully
// (crawl). By the numbers, per trail and per piece:
//   - PASSABLE: the scout's line (src/maps/scout.js) gets through every piece (no wall of unclimbable or
//     too-tall rock across it); how many loose-sized rocks had their crowns knocked down for it
//   - NO LANE: along the scout's line the rock is as thick as across the rest of the piece (the line
//     is found through the rock, nothing was cleared for it): the share of the ground under rock within
//     1.2 m of the line is at least LANE x the share across the whole piece, and the line's tyres are on
//     rock for at least TYRE of its length
//   - NO REPEATED TEMPLATE: every piece on a trail is its own kind (ids unique), no kind is shared
//     between the three trails, and a square ledge feature ('ledge' rock) appears in at most two pieces
//     per trail
//   - VARIETY: rocks from under 0.4 m to over 3.5 m across, at least six rock kinds per trail
// (The driving proof is test/piecedrive.mjs: each piece, and each whole trail, with the Cruiser.)
// usage: node test/setpieces.mjs
import { rockFootprint } from '../src/maps/scout.js';
const LANE = 0.4, TYRE = 0.5;
let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const inHull = (H, x, z) => { for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; } return H.length > 2; };
const kindsBy = {};
for (const map of ['park', 'crawl']) {
  process.env.MAP = map;
  const T = await import(`../src/terrain.js?map=${map}`);
  const rocks = T.generateRocks();
  for (const t of [...T.TRAILS, ...T.COURSES].filter((q) => q.pieceList)) {
    const mine = rocks.filter((r) => r.crux?.trail === t.name && r.crux.piece);
    console.log(`${t.name} (${map}): ${t.length.toFixed(0)} m, ${t.pieceList.length} pieces, ${mine.length} rocks; scout: ${t.scout.walls.length} walls, ${t.scout.trimmed} crowns trimmed`);
    check(!t.scout.walls.length, `passable: the scout's line has no wall${t.scout.walls.length ? ` (at s=${t.scout.walls.slice(0, 6).join(', ')})` : ''}`);
    // rock footprints in a 2 m hash, for the coverage samples
    const G = new Map(), key = (i, j) => i * 100003 + j;
    for (const r of mine) { const fp = rockFootprint(r, T.heightAt); r._fp = fp; for (let i = Math.floor((r.x - fp.rad) / 2); i <= Math.floor((r.x + fp.rad) / 2); i++) for (let j = Math.floor((r.z - fp.rad) / 2); j <= Math.floor((r.z + fp.rad) / 2); j++) { const k = key(i, j); if (!G.has(k)) G.set(k, []); G.get(k).push(r); } }
    const onRock = (x, z) => (G.get(key(Math.floor(x / 2), Math.floor(z / 2))) || []).some((r) => inHull(r._fp.hull, x, z) && r._fp.top - T.heightAt(x, z) > 0.12);
    const hwAt = (s) => t.pts[Math.min(t.pts.length - 1, Math.max(0, t.pts.findIndex((p) => p.s >= s)))].w / 2;
    const ids = new Set();
    let ledgePieces = 0;
    for (const pc of t.pieceList) {
      const rs = mine.filter((r) => r.crux.piece === pc.name);
      const kinds = [...new Set(rs.map((r) => r.crux.kind))];
      if (kinds.includes('ledge')) ledgePieces++;
      ids.add(pc.id);
      kindsBy[pc.id] = (kindsBy[pc.id] || []).concat(t.name);
      // coverage near the line vs across the piece; tyres on rock along the line
      let nL = 0, cL = 0, nA = 0, cA = 0, tyreOn = 0, rows = 0;
      for (let s = pc.s0 + 1; s < pc.s1 - 1; s += 0.5) {
        const p = T.pathPoint(t, s), hw = hwAt(s) - 0.5, L = t.wayAt(0, s);
        for (let l = -hw; l <= hw; l += 0.3) { const c = onRock(p.x - p.tz * l, p.z + p.tx * l); nA++; cA += c; if (Math.abs(l - L) < 1.2) { nL++; cL += c; } }
        rows++; if ([-0.81, 0.81].some((o) => onRock(p.x - p.tz * (L + o), p.z + p.tx * (L + o)))) tyreOn++;
      }
      const fA = cA / nA, fL = cL / Math.max(1, nL), fT = tyreOn / rows;
      console.log(`    ${pc.name.padEnd(20)} ${rs.length.toString().padStart(4)} rocks, kinds ${kinds.join('/')}; under rock: line ${(fL * 100).toFixed(0)}% / piece ${(fA * 100).toFixed(0)}%, tyres on rock ${(fT * 100).toFixed(0)}%`);
      if (!(fL >= LANE * fA) || !(fT >= TYRE * fA)) check(false, `${pc.name}: the line is a lane (under rock ${(fL * 100).toFixed(0)}% vs ${(fA * 100).toFixed(0)}% across, tyres on rock ${(fT * 100).toFixed(0)}%)`);
    }
    check(ids.size === t.pieceList.length, `no repeated piece: ${ids.size} kinds for ${t.pieceList.length} pieces`);
    check(ledgePieces <= 2, `square ledges in at most two pieces: ${ledgePieces}`);
    const sizes = mine.map((r) => 2 * r._fp.rad * 0.75), kinds = new Set(mine.map((r) => r.crux.kind));
    const lo = Math.min(...sizes), hi = Math.max(...sizes);
    check(lo < 0.4 && hi > 3.5 && kinds.size >= 6, `variety: rocks ${lo.toFixed(2)}-${hi.toFixed(1)} m across, ${kinds.size} kinds (${[...kinds].join(', ')})`);
  }
}
const shared = Object.entries(kindsBy).filter(([, v]) => new Set(v).size > 1);
check(!shared.length, `no piece kind shared between trails${shared.length ? `: ${shared.map(([k, v]) => `${k} (${v.join(', ')})`).join('; ')}` : ''}`);
console.log(fails ? `${fails} check(s) failed` : 'all set-piece checks passed');
process.exitCode = fails ? 1 : 0;
