// The Gauntlet's stages as set pieces (src/maps/crawl.js keeps the course: its stages, gates, widths,
// grades, the bog, the ford, the bypass and spurs). Each stage from 2 to 11 is one distinct obstacle,
// built with the set-piece kit (src/maps/setpieces.js), escalating as the course climbs; no lanes and no
// cleared ways: the rock fills each stage irregularly and the driver picks a line through it.
// Unclimbable rock (crux kind 'block') keeps 3.1 m clear of any other, so no stage is walled off.
// The kinds differ from Widowmaker Falls' (src/maps/widowmaker.js) and Cobble Gully's: this trail is
// a test course, so each stage isolates one problem.
//
// STAGE_PIECES[n] (stage number) -> { id, name, blurb, ground(G, st, ctx), rocks(K, st, ctx) }: u is
// metres past the stage gate, s = st.s0 + u along The Gauntlet.
import { clamp, lerp, smooth, rng } from './common.js';
import { mound, ridge, tilt, bank, rough, win, rockSet, scatter, frameAt } from './setpieces.js';

// The Slot's three squeezes: [u, centre lat, gap at the boulders' feet, kind] (9 m apart: room to swing
// a truck from one gap into the next)
const SLOT = [[43.5, -1.0, 2.75, 'chock'], [52.5, 1.1, 2.8, 'lean'], [61, -0.4, 2.65, 'under']];
const hash = (str) => [...str].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 1000003, 17);

export const STAGE_PIECES = {
  2: { id: 'twister', name: 'Twister Flats', blurb: 'Humps and holes thrown all over the flat, diagonal ditches between them: every line lifts a wheel.' },
  3: { id: 'stairs', name: 'Crooked Stairs', blurb: 'Four tiers of broken slab up a gentle climb, every tread its own height, tilt and angle.' },
  4: { id: 'sheets', name: 'Leaning Sheets', blurb: 'Round the bend across sheets of rock that lean downhill, gaps and rubble between them.' },
  5: { id: 'talus', name: 'Talus Run', blurb: 'A slope of broken, angular blocks of every size, tipped every which way.' },
  6: { id: 'domes', name: 'Dome Climb', blurb: 'Up the steep slab past bedrock domes and cracks, zig-zagging between them, then loose gravel.' },
  7: { id: 'spine', name: 'The Spine', blurb: 'A long spine of rock up the middle with wedges either side: straddle it, ride it or tip off it.' },
  9: { id: 'slot', name: 'The Slot', blurb: 'Three squeezes between giant boulders: a chockstone, a leaning wall, an undercut. Rubble on the hairpins.' },
  10: { id: 'pan', name: 'Pothole Pan', blurb: 'Water-worn bedrock full of deep potholes and rims, boulders lodged in some of them.' },
  11: { id: 'chimney', name: 'Chockstone Chimney', blurb: 'The steep gully to the summit, walls either side, big chockstones wedged across it.' },
  8: { id: 'creek', name: 'Bog & Rock Creek', blurb: 'Soft bog, then a creek full of river boulders, deep all the way across.' },
};

// ---------------------------------------------------------------- ground
// G: a groundSet in The Gauntlet's s; hw(s) its half width
export function gauntletGround(G, STAGES, hw) {
  for (const st of STAGES) {
    const P = STAGE_PIECES[st.n];
    if (!P) continue;
    const R = rng(hash('g' + P.id)), S = (u) => st.s0 + u, a = S(9), b = S(st.len - 6);
    switch (P.id) {
      case 'twister':
        // a field of humps and holes, irregular, and diagonal ditches between them
        for (let i = 0; i < 26; i++) G.add(mound({ s: lerp(a, b, (i + R()) / 26), lat: (R() * 2 - 1) * 6.2, len: 2.2 + R() * 1.6, wid: 1.9 + R() * 1.2, h: (R() < 0.5 ? 1 : -1) * (0.3 + R() * 0.18), yaw: R() * 3, sharp: 1.3 }));
        for (let i = 0; i < 5; i++) { const s = lerp(a + 4, b - 4, (i + R() * 0.6) / 5), l = (R() * 2 - 1) * 2, an = (R() < 0.5 ? 1 : -1) * (0.5 + R() * 0.4); G.add(ridge({ sA: s - Math.cos(an) * 5, latA: l - Math.sin(an) * 5, sB: s + Math.cos(an) * 5, latB: l + Math.sin(an) * 5, wid: 1.7, h: -(0.28 + R() * 0.12), endR: 1 })); }
        break;
      case 'stairs': G.add(rough({ s0: a, s1: b, amp: 0.06, seed: 11 })); break;
      case 'sheets':
        // the hillside leans (right side up), 10 degrees
        G.add(tilt({ s0: a, s1: b, slope: (s) => 0.18 * smooth(a, a + 10, s), e: 5 }));
        G.add(rough({ s0: a, s1: b, amp: 0.1, seed: 12 }));
        break;
      case 'talus': G.add(rough({ s0: a, s1: b, amp: 0.2, freq: 0.3, seed: 13 })); for (let i = 0; i < 6; i++) G.add(mound({ s: lerp(a, b, R()), lat: (R() * 2 - 1) * 5, len: 4 + R() * 3, wid: 3 + R() * 2, h: 0.3 + R() * 0.3, yaw: R() * 3 })); break;
      case 'domes':
        // diagonal cracks across the slab, potholes on the steep part
        for (const [u, l0, l1] of [[24, -6, 6], [36, 6, -5], [46, -5, 6]]) G.add(ridge({ sA: S(u), latA: l0, sB: S(u + 5), latB: l1, wid: 1.4, h: -0.26, endR: 0.5, prof: 'v' }));
        for (let i = 0; i < 6; i++) G.add(mound({ s: S(28 + R() * 14), lat: (R() * 2 - 1) * 5, len: 1.6, wid: 1.4, h: -0.3, sharp: 1 }));
        break;
      case 'spine': {
        // the spine: a ridge of bedrock up the stage, slightly diagonal, a V either side of it
        const l = (u) => lerp(-1.6, 1.8, (u - 10) / (st.len - 18)) + 0.8 * Math.sin(u * 0.16);
        for (let u = 10; u < st.len - 9; u += 4) G.add(ridge({ sA: S(u), latA: l(u), sB: S(u + 4.2), latB: l(u + 4.2), wid: 3.2, h: 0.55, endR: 0.3, prof: 'v' }));
        G.add(rough({ s0: a, s1: b, amp: 0.12, seed: 14 }));
        P.line = l;
        break;
      }
      case 'creek': break; // (the bog and the ford are crawl.js's own)
      case 'slot': {
        // the squeezes: walls built up round each gap in the wide middle
        for (const [u, c, gap] of SLOT) G.add({ s0: S(u - 4), s1: S(u + 4), dh: (s, lat) => 1.2 * smooth(gap / 2 + 0.3, gap / 2 + 2.2, Math.abs(lat - c)) * win(S(u - 1.2), S(u + 1.2), 1.8, s) });
        G.add(tilt({ s0: S(51.5), s1: S(54.5), slope: -0.16, e: 2.5, reach: 4 })); // (the leaning squeeze tips you towards its low wall)
        G.add(rough({ s0: a, s1: b, amp: 0.14, seed: 15 }));
        break;
      }
      case 'pan':
        for (let i = 0; i < 22; i++) {
          const s = lerp(a, b, (i + R()) / 22), l = (R() * 2 - 1) * 6, r = 0.9 + R() * 0.7, d = 0.45 + R() * 0.35;
          G.add(mound({ s, lat: l, len: r * 2, wid: r * 2 * (0.8 + R() * 0.3), h: -d, sharp: 0.7 }));   // the pothole (steep walled)
          G.add(mound({ s, lat: l, len: r * 2 + 1.4, wid: r * 2 + 1.2, h: 0.16, sharp: 2 }));        // its rim
        }
        break;
      case 'chimney':
        // the gully walls
        G.add({ s0: S(6), s1: S(st.len - 4), dh: (s, lat) => 2.2 * smooth(4.4, 7.2, Math.abs(lat)) * win(S(10), S(st.len - 8), 3, s) });
        G.add(rough({ s0: a, s1: b, amp: 0.08, seed: 16 }));
        break;
    }
  }
}

// ---------------------------------------------------------------- rock
// rocks tagged crux { trail, kind, s, lat, piece, top }, `climb`, `block`
export function gauntletRocks(T, STAGES, heightAt, hw) {
  const out = [];
  let R, K;
  const tag = (rec, P, kind, s, lat, climb, block = false) => { if (!rec) return null; rec.crux = { trail: T.name, kind, s, lat, piece: P.name, top: +climb.toFixed(2) }; rec.climb = climb; rec.block = block; out.push(rec); return rec; };
  const boulderM = (P, kind, size, top, { facets = null, block = false, tiltMax = 0.3 } = {}) => ({ R: rr, s, lat }) => {
    const sx = lerp(size[0], size[1], rr() ** 1.3), sz = sx * (0.65 + rr() * 0.6), tp = lerp(top[0], top[1], rr()), f = facets ?? (rr() < 0.5 ? 8 + Math.floor(rr() * 3) : 15 + Math.floor(rr() * 6));
    const rounded = f >= 12, isBlock = block || tp > (rounded ? 0.74 : 0.62);
    return { r: Math.max(sx, sz) * 0.5, block: isBlock, place: (x, z) => tag(K.boulder({ x, z, sx, sz, top: tp, facets: f, tx: (rr() - 0.5) * 2 * tiltMax, tz: (rr() - 0.5) * 2 * tiltMax }), P, isBlock ? 'block' : kind, s, lat, rounded ? tp * 0.8 : tp, isBlock) };
  };
  const slabM = (P, kind, len, wid, proud, gp, gr, yawJ = 0.6) => ({ R: rr, s, lat }) => {
    const L = lerp(len[0], len[1], rr()), Wd = lerp(wid[0], wid[1], rr()), pr = lerp(proud[0], proud[1], rr()), a = lerp(gp[0], gp[1], rr()), b = lerp(gr[0], gr[1], rr());
    const climb = pr + Math.abs(a) * L / 2 + Math.abs(b) * Wd / 2;
    return { r: Math.hypot(L, Wd) * 0.42, overlap: 0.3, place: (x, z, rotY) => tag(K.slab({ x, z, rotY: rotY + (rr() - 0.5) * 2 * yawJ, len: L, wid: Wd, proud: pr, gp: a, gr: b }), P, kind, s, lat, climb * 0.9) };
  };
  const rubbleM = (P, size = [0.2, 0.45], top = [0.08, 0.24]) => boulderM(P, 'rubble', size, top, { tiltMax: 0.4 });
  for (const st of STAGES) {
    const P = STAGE_PIECES[st.n];
    if (!P) continue;
    R = rng(hash('r' + P.id)); K = rockSet(R, heightAt);
    const S = (u) => st.s0 + u, a = S(8), b = S(st.len - 6.5), taken = [];
    const within = (m = 0.4) => (s) => [-hw(s) + m, hw(s) - m];
    const sc = (n, mix, o = {}) => scatter({ R, t: T, s0: o.s0 ?? a, s1: o.s1 ?? b, lat: o.lat ?? within(o.m ?? 0.4), n, taken, mix, gap: 3.1, tries: o.tries ?? 12 });
    switch (P.id) {
      case 'twister':
        sc(3, [{ w: 1, make: boulderM(P, 'block', [1.5, 2.2], [0.9, 1.3], { block: true, facets: 9 }) }], { m: 0 });
        sc(75, [{ w: 2, make: rubbleM(P, [0.25, 0.6], [0.1, 0.28]) }, { w: 1, make: boulderM(P, 'crawl', [0.5, 1.0], [0.2, 0.36], { facets: 8 }) }, { w: 1, make: slabM(P, 'slab', [1.4, 2.4], [1.0, 1.8], [0.12, 0.26], [-0.1, 0.1], [-0.2, 0.2], 1.5) }]);
        break;
      case 'stairs': {
        // four tiers, each broken into blocks: lip 0.28-0.46 m over the ground, tread pitch and roll
        // of their own (the ground behind each tier is carried up by the course's own grade)
        const tiers = [14, 23.5, 33, 43];
        tiers.forEach((u, k) => {
          const rot = (k % 2 ? 1 : -1) * (0.2 + R() * 0.2);
          for (let l = -hw(S(u)) - 0.3; l < hw(S(u)) + 0.3;) {
            const wd = 1.8 + R() * 2.4, lm = l + wd / 2, lip = 0.28 + R() * 0.18, f = frameAt(T, S(u + Math.tan(rot) * lm), lm), L = 4 + R() * 2.5, gp = (R() - 0.5) * 0.12, gr = (R() - 0.5) * 0.36;
            tag(K.slab({ x: f.x + f.tx * L / 2, z: f.z + f.tz * L / 2, rotY: f.rotY + rot + (R() - 0.5) * 0.3, len: L, wid: wd + 0.25, proud: lip + gp * L / 2, gp, gr, base: 0.9, round: 0.14 }), P, 'ledge', S(u), lm, lip + Math.abs(gr) * wd / 2);
            l += wd;
          }
        });
        sc(70, [{ w: 1, make: rubbleM(P) }, { w: 1, make: boulderM(P, 'crawl', [0.4, 0.9], [0.18, 0.34]) }]);
        break;
      }
      case 'sheets':
        // big rock sheets leaning downhill (to the left: the ground leans right side up)
        sc(9, [{ w: 1, make: slabM(P, 'slab', [5, 8], [3.5, 5.5], [0.14, 0.28], [-0.04, 0.04], [0.1, 0.22], 0.4) }], { tries: 30 });
        sc(4, [{ w: 1, make: boulderM(P, 'block', [1.5, 2.4], [0.9, 1.4], { block: true, facets: 9 }) }], { m: 0 });
        sc(95, [{ w: 2, make: rubbleM(P) }, { w: 1, make: boulderM(P, 'kicker', [0.5, 1.0], [0.18, 0.34]) }]);
        break;
      case 'talus':
        sc(6, [{ w: 1, make: boulderM(P, 'block', [1.6, 2.6], [0.9, 1.6], { block: true, facets: 8, tiltMax: 0.4 }) }], { m: 0 });
        sc(140, [{ w: 3, make: boulderM(P, 'crawl', [0.5, 1.6], [0.2, 0.52], { facets: 8, tiltMax: 0.5 }) }, { w: 1, make: slabM(P, 'slab', [1.2, 2.2], [0.9, 1.6], [0.12, 0.3], [-0.2, 0.2], [-0.25, 0.25], 1.5) }]);
        sc(130, [{ w: 1, make: rubbleM(P, [0.2, 0.5], [0.08, 0.26]) }]);
        break;
      case 'domes':
        for (const [u, l, A, B, h] of [[13, -2.5, 7, 5.5, 0.75], [19, 3.5, 6, 5, 0.65], [52, -2, 8, 6.5, 0.9], [60, 3, 7, 6, 0.8]]) { const f = frameAt(T, S(u), l); tag(K.dome({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5), a: A, b: B, h, lean: (R() - 0.5) * 0.8 }), P, 'dome', S(u), l, h * 0.45); taken.push({ x: f.x, z: f.z, r: B * 0.45 }); }
        sc(4, [{ w: 1, make: boulderM(P, 'block', [1.5, 2.2], [0.9, 1.3], { block: true }) }], { m: 0, s0: S(48), s1: b });
        sc(120, [{ w: 2, make: rubbleM(P) }, { w: 1, make: boulderM(P, 'crawl', [0.5, 1.0], [0.18, 0.36], { facets: 16 }) }]);
        break;
      case 'spine': {
        const l = P.line;
        for (let u = 11; u < st.len - 10; u += 3.2 + R() * 1.2) { const f = frameAt(T, S(u), l(u)), h = 0.25 + R() * 0.3; tag(K.fin({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5) * 0.3, len: 2.6 + R() * 1.2, w: 1.0, h, lean: (R() - 0.5) * 0.4 }), P, 'fin', S(u), l(u), h); taken.push({ x: f.x, z: f.z, r: 1.4, solo: true }); }
        // wedges either side, tipping you towards or away from the spine
        for (let u = 12, k = 0; u < st.len - 10; u += 3.4 + R() * 2, k++) { const sd = k % 2 ? 1 : -1, ll = l(u) + sd * (2.6 + R() * 1.8), f = frameAt(T, S(u), ll); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5) * 0.8, len: 1.8 + R() * 1.2, wid: 1.4 + R() * 0.6, proud: 0.22 + R() * 0.12, gr: -sd * (0.2 + R() * 0.15) }), P, 'wedge', S(u), ll, 0.45); taken.push({ x: f.x, z: f.z, r: 1.0 }); }
        sc(4, [{ w: 1, make: boulderM(P, 'block', [1.5, 2.2], [0.9, 1.4], { block: true }) }], { m: 0 });
        sc(115, [{ w: 2, make: rubbleM(P) }, { w: 1, make: boulderM(P, 'crawl', [0.5, 1.0], [0.2, 0.38]) }]);
        sc(45, [{ w: 1, make: boulderM(P, 'crawl', [0.5, 1.1], [0.2, 0.4], { facets: 9 }) }, { w: 1, make: rubbleM(P) }], { lat: (s) => { const u = s - st.s0; return [l(u) - 3.2, l(u) + 3.2]; } }); // (broken rock heaped along the spine's flanks)
        break;
      }
      case 'creek': {
        // river boulders in the ford (rounded, submerged), a rock bar at its far bank
        const f0 = S(st.ford.from + 1), f1 = S(st.ford.to - 1);
        sc(50, [{ w: 2, make: boulderM(P, 'crawl', [0.6, 1.4], [0.22, 0.5], { facets: 18, tiltMax: 0.15 }) }, { w: 1, make: rubbleM(P, [0.3, 0.6], [0.12, 0.28]) }], { s0: f0, s1: f1 });
        sc(2, [{ w: 1, make: boulderM(P, 'block', [1.6, 2.2], [0.9, 1.2], { block: true, facets: 18 }) }], { s0: f0, s1: f1, m: 0 });
        break;
      }
      case 'slot': {
        // the three squeezes, each a pair of giants round its gap, each with its own twist
        for (const [u, c, gap, kind] of SLOT) {
          // (squared to the trail, so the gap is the gap; on the 'lean' squeeze one wall is low and
          // the ground under the gap tips towards it)
          for (const sd of [-1, 1]) { const sx = 2.4 + R() * 0.8, l = c + sd * (gap / 2 + sx * 0.5 + 0.1), f = frameAt(T, S(u), l); tag(K.boulder({ x: f.x, z: f.z, rotY: f.rotY, sx, sz: sx * (0.7 + R() * 0.3), top: kind === 'lean' && sd > 0 ? 0.85 : 1.6 + R() * 0.8, facets: 9 }), P, 'block', S(u), l, 1.2, true); taken.push({ x: f.x, z: f.z, r: sx * 0.5, block: true }); }
          // and the rest of the width shut by more giants out to the edges
          for (const sd of [-1, 1]) for (let l = c + sd * (gap / 2 + 3.4 + 1.6); Math.abs(l) < hw(S(u)) + 1; l += sd * 3.2) { const f = frameAt(T, S(u + (R() - 0.5)), l); tag(K.boulder({ x: f.x, z: f.z, sx: 2.6 + R() * 0.6, top: 1.4 + R() * 0.8, facets: 9 }), P, 'block', S(u), l, 1.2, true); }
          const fc = frameAt(T, S(u), c);
          if (kind === 'chock') { const g = frameAt(T, S(u), c + 0.55); tag(K.boulder({ x: g.x, z: g.z, sx: 1.2, sz: 1.0, top: 0.38, facets: 10 }), P, 'chock', S(u), c + 0.55, 0.38); }
          if (kind === 'under') tag(K.slab({ x: fc.x + fc.tx * 1.4, z: fc.z + fc.tz * 1.4, rotY: fc.rotY, len: 2.4, wid: gap + 0.6, proud: 0.36, under: 0.35, round: 0.1 }), P, 'undercut', S(u), c, 0.38);
        }
        sc(4, [{ w: 1, make: boulderM(P, 'block', [1.6, 2.4], [0.9, 1.5], { block: true, facets: 9 }) }], { s0: S(7), s1: S(36), m: 0 });
        sc(3, [{ w: 1, make: boulderM(P, 'block', [1.6, 2.4], [0.9, 1.5], { block: true, facets: 9 }) }], { s0: S(68), s1: S(st.len - 5), m: 0 });
        sc(115, [{ w: 3, make: rubbleM(P) }, { w: 2, make: boulderM(P, 'crawl', [0.5, 1.2], [0.2, 0.42], { facets: 8 }) }, { w: 1, make: slabM(P, 'wedge', [1.4, 2.4], [1.0, 1.6], [0.15, 0.26], [-0.1, 0.1], [-0.2, 0.2], 1.5) }], { s0: S(7), s1: S(st.len - 5) });
        break;
      }
      case 'pan':
        // water-worn bedrock sheets, low and rounded, between and over the potholes' rims
        sc(16, [{ w: 1, make: slabM(P, 'slab', [3, 5.5], [2.4, 4], [0.12, 0.24], [-0.06, 0.06], [-0.1, 0.1], 1.5) }], { tries: 30 });
        sc(18, [{ w: 1, make: boulderM(P, 'crawl', [0.9, 1.4], [0.3, 0.5], { facets: 18, tiltMax: 0.1 }) }]);
        sc(3, [{ w: 1, make: boulderM(P, 'block', [1.5, 2.2], [0.9, 1.3], { block: true, facets: 18 }) }], { m: 0 });
        sc(100, [{ w: 1, make: rubbleM(P, [0.3, 0.6], [0.1, 0.28]) }]);
        break;
      case 'chimney': {
        // chockstones wedged across the gully: each a pair of flat-topped blocks, a gap between them
        for (const [u, c] of [[13, 1.2], [21, -1.5], [29, 0.6], [36.5, -0.8]]) {
          for (const sd of [-1, 1]) { const w = 2.8 + R() * 1.2, l = c + sd * (0.3 + w / 2), f = frameAt(T, S(u), l), lip = 0.34 + R() * 0.14, L = 2.2 + R() * 0.8; tag(K.slab({ x: f.x + f.tx * L / 2, z: f.z + f.tz * L / 2, rotY: f.rotY + (R() - 0.5) * 0.3, len: L, wid: w, proud: lip - 0.1, gp: -0.09, gr: (R() - 0.5) * 0.1, base: 1.0, round: 0.25 }), P, 'chock', S(u), l, lip); }
          for (let i = 0; i < 5; i++) { const ss = S(u - 1 - R() * 2), ll = c + (R() - 0.5) * 3, f = frameAt(T, ss, ll), tp = 0.18 + R() * 0.16; tag(K.boulder({ x: f.x, z: f.z, sx: 0.6 + R() * 0.4, top: tp, facets: 16 }), P, 'crawl', ss, ll, tp * 0.8); }
        }
        // blocks against the walls
        for (let u = 10; u < st.len - 8; u += 3 + R() * 2) for (const sd of [-1, 1]) { const l = sd * (4.6 + R() * 1.2), f = frameAt(T, S(u), l); tag(K.boulder({ x: f.x, z: f.z, sx: 1.6 + R() * 0.8, top: 1.0 + R() * 0.6, facets: 9 }), P, 'block', S(u), l, 1, true); }
        sc(80, [{ w: 2, make: rubbleM(P, [0.25, 0.5], [0.1, 0.24]) }, { w: 1, make: boulderM(P, 'crawl', [0.5, 1.0], [0.2, 0.4], { facets: 9 }) }]);
        break;
      }
    }
  }
  return out;
}
