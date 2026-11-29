// Cobble Gully (The Gauntlet's double-black side course, src/maps/crawl_courses.js): a creek gully that
// zig-zags down the hillside east of the summit in four legs and three hairpins, then climbs out. Each
// section is one set piece built with the set-piece kit (src/maps/setpieces.js): river-rounded cobble
// and boulders, logs, gully walls, braided channels, polished slickrock. No lanes and no cleared ways:
// the driver picks a line through each; unclimbable rock (crux kind 'block') keeps 3.1 m clear of any
// other. The kinds differ from Widowmaker Falls' and The Gauntlet's: this one is about rounded rock
// that rolls the truck about, logs, and the gully itself.
//
// GULLY_PIECES[section name] -> { id, blurb } and the ground / rock builders below; u is metres past a
// section's gate, s = st.s0 + u along the course.
import { lerp, smooth, rng } from './common.js';
import { mound, ridge, tilt, bank, rough, stepDown, win, rockSet, scatter, frameAt } from './setpieces.js';

const hash = (str) => [...str].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 1000003, 23);

// ground for every section with a `piece`: G a groundSet in the course's s, hw(s) its half width
export function gullyGround(G, C, hw) {
  for (const st of C.stages) {
    if (!st.piece) continue;
    const R = rng(hash('g' + st.piece)), S = (u) => st.s0 + u, a = S(7), b = S(st.len - 7);
    const walls = (h, from = 0.2) => { G.add(bank({ s0: a + 3, s1: b + 2, side: 1, from: hw(S(st.len / 2)) + from, run: 3, h })); G.add(bank({ s0: a + 3, s1: b + 2, side: -1, from: hw(S(st.len / 2)) + from, run: 3, h })); };
    switch (st.piece) {
      case 'pourover':
        walls(1.3);
        G.add(rough({ s0: a, s1: b, amp: 0.05, seed: 21 }));
        // the pour-over: a slanting lip near the bottom of the chute, a scoured hollow under it
        G.add({ s0: S(26), s1: S(st.len - 6.5), dh: (s, l) => { const q = s - (S(30) + l * 0.25); return -0.75 * smooth(-0.5, 0.5, q) * smooth(S(st.len - 6.6), S(st.len - 9.5), s); } });
        G.add(mound({ s: S(33.5), lat: 0.5, len: 5, wid: 8, h: -0.45, sharp: 1 }));
        break;
      case 'cobbles': walls(1.4); G.add(rough({ s0: a, s1: b, amp: 0.12, freq: 0.3, seed: 22 })); break;
      case 'logjam': walls(1.0); G.add(rough({ s0: a, s1: b, amp: 0.1, seed: 23 })); break;
      case 'chute':
        // the chute: walls close in to 8 m between them, 2 m high
        G.add({ s0: a - 3, s1: b + 3, dh: (s, l) => 2.0 * smooth(3.6, 5.6, Math.abs(l)) * win(a, b, 3, s) });
        G.add(rough({ s0: a, s1: b, amp: 0.08, seed: 24 }));
        break;
      case 'undercut':
        // the cut bank on the right, the creek's low side dropping away on the left, the lean between
        G.add(tilt({ s0: a, s1: b, slope: (s) => 0.2 * smooth(a, a + 8, s), e: 4 }));
        G.add(bank({ s0: a, s1: b, side: 1, from: 4.2, run: 2.5, h: 2.2 }));
        G.add(bank({ s0: a, s1: b, side: -1, from: 4.6, run: 2.5, h: -1.3 }));
        break;
      case 'bar': walls(0.9); G.add(rough({ s0: a, s1: b, amp: 0.14, freq: 0.25, seed: 25 })); break;
      case 'braid':
        // channels winding diagonally across, gravel bars between them
        for (const [u0, l0, u1, l1] of [[8, -6, 20, 6], [18, 6, 32, -6], [27, -6, 39, 5]]) G.add(ridge({ sA: S(u0), latA: l0, sB: S(u1), latB: l1, wid: 2.8, h: -0.55, endR: 2 }));
        walls(0.8);
        break;
      case 'slick':
        G.add(tilt({ s0: a, s1: b, slope: (s) => 0.16 * Math.sin(((s - a) / (b - a)) * Math.PI * 2), e: 3 }));
        for (let i = 0; i < 5; i++) G.add(mound({ s: lerp(a + 3, b - 3, (i + R()) / 5), lat: (R() * 2 - 1) * 2.5, len: 4 + R() * 2, wid: 3.5 + R() * 2, h: 0.35 + R() * 0.25, yaw: R() * 3 }));
        break;
      case 'climbout':
        // a rib of rock up the climb, the lean swapping sides
        G.add(ridge({ sA: S(9), latA: -3, sB: S(st.len - 10), latB: 2.5, wid: 3.4, h: 0.5, endR: 2 }));
        G.add(tilt({ s0: a, s1: b, slope: (s) => 0.14 * Math.sin(((s - a) / (b - a)) * Math.PI * 3), e: 3 }));
        G.add(rough({ s0: a, s1: b, amp: 0.1, seed: 26 }));
        break;
    }
  }
}

export function gullyRocks(C, heightAt, hw) {
  const out = [];
  let R, K;
  const tag = (rec, st, kind, s, lat, climb, block = false) => { if (!rec) return null; rec.crux = { trail: C.name, kind, s, lat, piece: st.name, top: +climb.toFixed(2) }; rec.climb = climb; rec.block = block; if (kind === 'cobble' || kind === 'rubble') rec.cobble = { course: C.id, stage: st.n }; out.push(rec); return rec; };
  const cobbleM = (st, kind, size, top, { block = false, facets = 16, tiltMax = 0.15 } = {}) => ({ R: rr, s, lat }) => {
    const sx = lerp(size[0], size[1], rr() ** 1.2), sz = sx * (0.7 + rr() * 0.45), tp = lerp(top[0], top[1], rr()), isBlock = block || tp > 0.74;
    return { r: Math.max(sx, sz) * 0.5, block: isBlock, place: (x, z) => tag(K.boulder({ x, z, sx, sz, top: tp, facets: facets + Math.floor(rr() * 5), tx: (rr() - 0.5) * 2 * tiltMax, tz: (rr() - 0.5) * 2 * tiltMax, sink: 0.4 }), st, isBlock ? 'block' : kind, s, lat, isBlock ? tp : tp * 0.8, isBlock) };
  };
  const logM = (st, len, d) => ({ R: rr, s, lat }) => { const L = lerp(len[0], len[1], rr()), D = lerp(d[0], d[1], rr()); return { r: L * 0.5, solo: true, sep: 0.4, place: (x, z, rotY) => tag(K.log({ x, z, rotY: rotY + (rr() - 0.5) * 1.6, len: L, d: D, bend: (rr() - 0.5) * 0.4 }), st, 'log', s, lat, D * 0.67) }; };
  for (const st of C.stages) {
    if (!st.piece) continue;
    R = rng(hash('r' + st.piece)); K = rockSet(R, heightAt);
    const S = (u) => st.s0 + u, a = S(7), b = S(st.len - 7), taken = [];
    const within = (m = 0.4) => (s) => [-hw(s) + m, hw(s) - m];
    const sc = (n, mix, o = {}) => scatter({ R, t: C, s0: o.s0 ?? a, s1: o.s1 ?? b, lat: o.lat ?? within(o.m ?? 0.4), n, taken, mix, gap: 3.1, tries: o.tries ?? 14 });
    const small = (n, o) => sc(n, [{ w: 1, make: cobbleM(st, 'rubble', [0.25, 0.55], [0.1, 0.26]) }], o);
    switch (st.piece) {
      case 'pourover':
        // the chute's slab sheets, then cobbles heaped in the hollow under the lip
        for (const [u, l, L, Wd] of [[11, -2.5, 7, 5], [16, 3, 6, 4.5], [22.5, -0.5, 7.5, 6]]) { const f = frameAt(C, S(u), l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5) * 0.4, len: L, wid: Wd, proud: 0.12 + R() * 0.06, gr: (R() - 0.5) * 0.12, gp: -0.02, base: 0.9 }), st, 'slab', S(u), l, 0.24); taken.push({ x: f.x, z: f.z, r: 2.6 }); }
        sc(36, [{ w: 1, make: cobbleM(st, 'cobble', [0.5, 1.1], [0.2, 0.45]) }], { s0: S(30.5), s1: b });
        small(30);
        sc(2, [{ w: 1, make: cobbleM(st, 'block', [1.6, 2.2], [0.9, 1.3], { block: true }) }], { m: 0 });
        break;
      case 'cobbles':
        // river cobble packed wall to wall: you drive on top of it
        sc(4, [{ w: 1, make: cobbleM(st, 'block', [1.6, 2.4], [0.9, 1.4], { block: true }) }], { m: 0 });
        sc(128, [{ w: 3, make: cobbleM(st, 'cobble', [0.5, 1.2], [0.2, 0.46]) }, { w: 1, make: cobbleM(st, 'cobble', [0.9, 1.4], [0.35, 0.52]) }], { tries: 6 });
        small(90);
        break;
      case 'logjam':
        // logs thrown across at every angle, some on top of others, root wads, cobbles between
        sc(9, [{ w: 1, make: logM(st, [4, 7.5], [0.32, 0.5]) }], { tries: 30 });
        for (let i = 0; i < 3; i++) { const s = lerp(a + 3, b - 3, R()), l = (R() * 2 - 1) * 3, f = frameAt(C, s, l); tag(K.log({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5) * 2, len: 3 + R() * 2, d: 0.3 + R() * 0.12 }), st, 'log', s, l, 0.35); }
        sc(4, [{ w: 1, make: cobbleM(st, 'block', [1.4, 2.0], [0.8, 1.2], { block: true, facets: 10 }) }], { m: 0 });
        sc(60, [{ w: 1, make: cobbleM(st, 'cobble', [0.4, 1.0], [0.18, 0.42]) }]);
        small(40);
        break;
      case 'chute':
        sc(3, [{ w: 1, make: cobbleM(st, 'block', [1.4, 2.0], [0.85, 1.2], { block: true }) }], { lat: [-3, 3] });
        // a broken step of slab half way down
        for (const [l, wd] of [[-2.2, 2.6], [0.6, 2.4], [2.9, 2]]) { const f = frameAt(C, S(19), l); tag(K.slab({ x: f.x + f.tx * 1.4, z: f.z + f.tz * 1.4, rotY: f.rotY + (R() - 0.5) * 0.4, len: 2.8, wid: wd, proud: 0.26 + R() * 0.14, gp: -0.12, gr: (R() - 0.5) * 0.2 }), st, 'ledge', S(19), l, 0.38); }
        sc(90, [{ w: 2, make: cobbleM(st, 'cobble', [0.5, 1.1], [0.2, 0.46]) }, { w: 1, make: cobbleM(st, 'rubble', [0.3, 0.55], [0.1, 0.25]) }], { lat: [-3.5, 3.5] });
        break;
      case 'undercut':
        // the undercut: a slab overhanging from the cut bank; wedges tipping you off the shelf; cobbles
        for (const u of [14, 30]) { const f = frameAt(C, S(u), 3.6); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + Math.PI / 2 + (R() - 0.5) * 0.3, len: 2.6, wid: 3.4, proud: 0.45, under: 0.6, gr: 0.05, base: 1.2 }), st, 'undercut', S(u), 3.6, 0.5); taken.push({ x: f.x, z: f.z, r: 1.6 }); }
        for (let u = 10, k = 0; u < st.len - 8; u += 4 + R() * 2, k++) { const l = -1.5 + R() * 4, f = frameAt(C, S(u), l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5), len: 1.8 + R(), wid: 1.4 + R() * 0.6, proud: 0.2 + R() * 0.1, gr: -0.12 - R() * 0.1 }), st, 'wedge', S(u), l, 0.42); taken.push({ x: f.x, z: f.z, r: 1.0 }); }
        sc(80, [{ w: 2, make: cobbleM(st, 'cobble', [0.45, 1.0], [0.18, 0.42]) }, { w: 1, make: cobbleM(st, 'rubble', [0.3, 0.55], [0.1, 0.25]) }], { lat: [-4.4, 4] });
        break;
      case 'bar':
        // giant river-rounded boulders round the bend, cobble packed between them
        sc(5, [{ w: 1, make: cobbleM(st, 'block', [2.2, 3.4], [1.2, 2.2], { block: true, facets: 20 }) }], { m: -0.5, tries: 30, s0: a + 2, s1: b - 6 }); // (clear of the mouths, where the corridor narrows to the gates)
        sc(85, [{ w: 2, make: cobbleM(st, 'cobble', [0.5, 1.1], [0.2, 0.4]) }, { w: 1, make: cobbleM(st, 'rubble', [0.3, 0.55], [0.1, 0.25]) }], { tries: 6 });
        break;
      case 'braid':
        // cobble bars between the channels, driftwood, rubble in the channel beds
        sc(5, [{ w: 1, make: logM(st, [3.5, 6], [0.3, 0.45]) }], { tries: 30, s0: a + 3, s1: b - 4 });
        sc(5, [{ w: 1, make: cobbleM(st, 'block', [1.6, 2.4], [0.9, 1.4], { block: true }) }], { m: 0 });
        sc(140, [{ w: 2, make: cobbleM(st, 'cobble', [0.45, 1.1], [0.18, 0.45]) }, { w: 1, make: cobbleM(st, 'rubble', [0.25, 0.5], [0.08, 0.24]) }], { tries: 6 });
        break;
      case 'slick':
        // polished slickrock sheets with step-downs off their low edges, a few cobbles in the cracks
        sc(8, [{ w: 1, make: ({ R: rr, s, lat }) => { const L = 4 + rr() * 3, Wd = 3 + rr() * 2.5, pr = 0.16 + rr() * 0.14; return { r: Math.hypot(L, Wd) * 0.4, solo: true, sep: 0.2, place: (x, z, rotY) => tag(K.slab({ x, z, rotY: rotY + (rr() - 0.5) * 1.2, len: L, wid: Wd, proud: pr, gp: (rr() - 0.5) * 0.12, gr: (rr() - 0.5) * 0.2, round: 0.3 }), st, 'slab', s, lat, pr + 0.15) }; } }], { tries: 40, s0: a + 3, s1: b - 3 }); // (off the benches: spawn points wait there)
        sc(2, [{ w: 1, make: cobbleM(st, 'block', [1.5, 2.2], [0.9, 1.3], { block: true }) }], { m: 0 });
        sc(60, [{ w: 1, make: cobbleM(st, 'cobble', [0.4, 0.9], [0.16, 0.38]) }]);
        break;
      case 'climbout':
        // steps of boulder and slab up the climb, each its own height; cobbles all over
        for (const [u, l, lip] of [[12, -2, 0.32], [16, 2.5, 0.4], [23, 0.5, 0.36], [30, -3, 0.42], [36, 3, 0.34], [43, -0.5, 0.38], [48, 2, 0.36]]) { const f = frameAt(C, S(u), l), L = 2.6 + R(); tag(K.slab({ x: f.x + f.tx * L / 2, z: f.z + f.tz * L / 2, rotY: f.rotY + (R() - 0.5) * 0.7, len: L, wid: 2.4 + R() * 1.4, proud: lip - 0.1, gp: -0.08, gr: (R() - 0.5) * 0.24, round: 0.22 }), st, 'ledge', S(u), l, lip); taken.push({ x: f.x, z: f.z, r: 1.5 }); }
        sc(3, [{ w: 1, make: cobbleM(st, 'block', [1.5, 2.2], [0.9, 1.3], { block: true }) }], { m: 0 });
        sc(100, [{ w: 2, make: cobbleM(st, 'cobble', [0.45, 1.0], [0.18, 0.44]) }, { w: 1, make: cobbleM(st, 'rubble', [0.3, 0.55], [0.1, 0.24]) }]);
        break;
    }
  }
  return out;
}
