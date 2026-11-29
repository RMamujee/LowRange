// Widowmaker Falls (Trail Park, double black): a granite trail of distinct set pieces, built with the
// set-piece kit (src/maps/setpieces.js). The route is the park's switchback sector (src/maps/trailpark.js
// SECTOR_LEGS, with S-bends), so the ground already drops, climbs and turns; each piece is placed where
// the profile suits it (the descents on the steep downhills, the Falls on the long climb near the end).
// No lanes or cleared ways: every piece fills the corridor with its own kind of rock, and the driver picks
// a line through it. Unclimbable rock (crux kind 'block') keeps 3.1 m of clear ground between any two, so
// the rock never walls the corridor off; everything else can be climbed somewhere by a locked, aired-down
// Cruiser in low range (test/setpieces.mjs, test/trails.mjs prove it).
//
// PIECES: name, s range (m along the trail), what the problem is. Positions are for the trail as laid out
// in trailpark.js (491 m with its S-bends); the ground features are built when the trail is (bake) and
// the rocks in generateRocks, both from fixed seeds.
import { clamp, lerp, smooth, rng } from './common.js';
import { groundSet, mound, ridge, tilt, bank, rough, win, rockSet, scatter, frameAt } from './setpieces.js';

export const PIECES = [
  { id: 'knuckles', name: 'Knuckle Field', s0: 23, s1: 44, blurb: 'Rounded granite knuckles of every size packed wall to wall: tyres on top of them, diffs between them.' },
  { id: 'dropin', name: 'The Drop-in', s0: 46, s1: 71, blurb: 'Down a 25% pitch and off a broken lip, half a metre on one side, a metre on the other.' },
  { id: 'apron', name: 'Granite Apron', s0: 73, s1: 108, blurb: 'Up and round the hairpin on shingled granite slabs, each tilted its own way, cracks and steps between them.' },
  { id: 'whale', name: 'The Whaleback', s0: 111, s1: 141, blurb: 'A long dome of bedrock lying across the trail: up its flank, over a blind crest, potholes and gutters on its back.' },
  { id: 'notch', name: 'The Notch', s0: 144, s1: 166, blurb: 'A squeeze between rock walls, a V floor that tips you onto the walls, a chockstone in the middle.' },
  { id: 'cauldron', name: 'The Cauldron', s0: 168, s1: 199, blurb: 'Drop into a rock bowl full of potholes and humps, and climb out the far side.' },
  { id: 'shelf', name: 'Shelf Road', s0: 202, s1: 249, blurb: 'A climbing shelf that leans to 20 degrees above a drop, kickers under the high side.' },
  { id: 'slide', name: 'The Slide', s0: 252, s1: 287, blurb: 'Big tilted slabs down a 26% pitch: traction, a twist, and a lip at the bottom of each.' },
  { id: 'fins', name: 'Razorbacks', s0: 290, s1: 323, blurb: 'Fins of rock at every angle: straddle the low ones, climb the tall ones, never hang a diff.' },
  { id: 'corkscrew', name: 'The Corkscrew', s0: 326, s1: 353, blurb: 'The ground twists left, then right, round two bends, humps and holes lifting a wheel at a time.' },
  { id: 'choke', name: 'Boulder Choke', s0: 356, s1: 385, blurb: 'House-sized blocks with wedges and stacked rock between them; climb the pile, top the chockstone.' },
  { id: 'falls', name: 'Widowmaker Falls', s0: 388, s1: 433, blurb: 'The falls: eleven tiers of granite up a 25% climb, every tread its own height and angle, a diagonal seam where the tiers break.' },
  { id: 'tailrace', name: 'The Tailrace', s0: 436, s1: 461, blurb: 'Down the gutter below the falls: a V of rock with wedges on its walls that tip the truck onto its sidewall.' },
];
// the Falls' tiers: each lip `lip` m above the ground at it (+- scatter), the treads climbing `drop` m
// less per tier than the ground, so a lip stands about `drop` above the tread below (0.4 m: the
// Cruiser's square-ledge limit; the lips are rounded and the treads rolled, so some go, some don't)
export const FALLS = { lip: 0.45, scatter: 0.09, drop: 0.38, roll: 0.16 };
export const pieceAt =(s) => PIECES.find((p) => s >= p.s0 && s <= p.s1) || null;

// ---------------------------------------------------------------- the ground
// hw(s): the corridor's half width
export function widowmakerGround(t, hw) {
  const G = groundSet(), R = rng(70707);
  const P = Object.fromEntries(PIECES.map((p) => [p.id, p]));
  // apron: a lean that swaps sides, rough granite
  { const p = P.apron; G.add(tilt({ s0: p.s0, s1: p.s1, slope: (s) => lerp(0.1, -0.12, smooth(p.s0, p.s1, s)), e: 4 })); G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.14, freq: 0.4, seed: 1 })); }
  // drop-in: a broken lip across the pitch, skewed: 0.5 m on the left, 1.1 m on the right
  { const p = P.dropin, sL = 58;
    // (the ground below the lip takes the difference back over the next 10 m past the piece)
    G.add({ s0: sL - 6, s1: p.s1 + 10, dh: (s, l) => { const q = s - (sL + l * 0.35), h = lerp(0.5, 1.1, clamp((l + 7) / 14, 0, 1)); return -h * smooth(-0.6, 0.6, q) * smooth(p.s1 + 10, p.s1, s); } });
    G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.12, seed: 2 }));
  }
  // knuckle field: lumpy granite with hollows between the knuckles
  { const p = P.knuckles; G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.2, freq: 0.3, seed: 3 }));
    for (let i = 0; i < 6; i++) G.add(mound({ s: lerp(p.s0 + 3, p.s1 - 3, R()), lat: (R() * 2 - 1) * 5, len: 3 + R() * 3, wid: 2.5 + R() * 2, h: -(0.25 + R() * 0.3), yaw: R() * 3 }));
  }
  // whaleback: a dome of bedrock lying diagonally across, gutters and potholes on its back
  { const p = P.whale;
    G.add(ridge({ sA: p.s0 + 3, latA: -9.5, sB: p.s1 - 3, latB: 9.5, wid: 12, h: 1.35, endR: 2 }));
    G.add(ridge({ sA: 121, latA: 1.5, sB: 127, latB: -5, wid: 1.8, h: -0.32, endR: 0.5, prof: 'v' }));
    G.add(ridge({ sA: 130, latA: 5, sB: 135, latB: -1, wid: 1.6, h: -0.3, endR: 0.5, prof: 'v' }));
    for (const [s, l] of [[118, -3.5], [124.5, 2.6], [129, -0.5], [133.5, 4.2]]) G.add(mound({ s, lat: l, len: 2.0, wid: 1.6, h: -0.42, sharp: 1 }));
  }
  // the notch: walls both sides of a gap that kinks across, a V floor
  { const p = P.notch, c = (s) => lerp(-1.6, 1.2, smooth(148, 162, s)) + 0.35 * Math.sin((s - 144) * 0.45);
    G.add({ s0: p.s0 - 2, s1: p.s1 + 2, dh: (s, l) => { const d = Math.abs(l - c(s)); return 2.4 * smooth(2.15, 3.5, d) * win(p.s0 + 2, p.s1 - 2, 2.5, s) - 0.3 * Math.max(0, 1 - d / 2.1) * win(p.s0 + 3, p.s1 - 3, 2, s); } });
    P.notch.c = c;
  }
  // the cauldron: a rock bowl, humps and potholes in it
  { const p = P.cauldron, sc = (p.s0 + p.s1) / 2;
    G.add(mound({ s: sc, lat: 0.5, len: p.s1 - p.s0 + 2, wid: 15, h: -1.8, sharp: 1, flat: 0.85 }));
    for (let i = 0; i < 11; i++) { const up = i % 2 ? 1 : -1; G.add(mound({ s: lerp(p.s0 + 5, p.s1 - 5, R()), lat: (R() * 2 - 1) * 5.2, len: 2.2 + R() * 1.3, wid: 2 + R() * 1.2, h: up * (0.32 + R() * 0.16), yaw: R() * 3 })); }
    G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.1, seed: 4 }));
  }
  // shelf road: the corridor leans to 20 degrees, the low side (left) drops away past an uneven edge
  { const p = P.shelf;
    G.add(tilt({ s0: p.s0, s1: p.s1, slope: (s) => lerp(0.12, 0.3, smooth(p.s0, p.s0 + 26, s)), e: 5 }));
    G.add({ s0: p.s0 - 4, s1: p.s1 + 4, dh: (s, l) => -2.2 * smooth(4.4 + 1.1 * Math.sin(s * 0.33), 6.6 + 1.1 * Math.sin(s * 0.33), -l) * win(p.s0 + 3, p.s1 - 3, 4, s) });
    G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.1, seed: 5 }));
  }
  // the slide: smooth slab down the pitch that twists one way then the other; two diagonal gutters
  { const p = P.slide;
    G.add(tilt({ s0: p.s0, s1: p.s1, slope: (s) => 0.13 * Math.sin(((s - p.s0) / (p.s1 - p.s0)) * Math.PI * 2), e: 3 }));
    G.add(ridge({ sA: 262, latA: -7, sB: 267, latB: 7, wid: 1.5, h: -0.28, endR: 0.5, prof: 'v' }));
    G.add(ridge({ sA: 279, latA: 7, sB: 274, latB: -7, wid: 1.5, h: -0.3, endR: 0.5, prof: 'v' }));
  }
  // razorbacks: rough ground between the fins
  { const p = P.fins; G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.16, freq: 0.35, seed: 6 })); }
  // corkscrew: the lean swings from left-up to right-up and back, humps and holes all over
  { const p = P.corkscrew;
    G.add(tilt({ s0: p.s0, s1: p.s1, slope: (s) => 0.21 * Math.sin(((s - p.s0) / (p.s1 - p.s0)) * Math.PI * 2.2), e: 3 }));
    for (let i = 0; i < 16; i++) G.add(mound({ s: lerp(p.s0 + 2, p.s1 - 2, (i + R()) / 16), lat: (R() * 2 - 1) * 5.6, len: 2.4 + R() * 1.2, wid: 2.1 + R() * 0.9, h: (i % 2 ? 1 : -1) * (0.28 + R() * 0.12), yaw: R() * 3 }));
  }
  // boulder choke: heaped ground under the pile
  { const p = P.choke; G.add(rough({ s0: p.s0, s1: p.s1, amp: 0.22, freq: 0.25, seed: 7 }));
    G.add(mound({ s: 370, lat: -1, len: 10, wid: 9, h: 0.6, sharp: 1.2 }));
  }
  // the falls: a plunge pool at the foot
  { const p = P.falls; G.add(mound({ s: p.s0 + 2.5, lat: 1, len: 7, wid: 11, h: -0.55, sharp: 1 })); }
  // the tailrace: a winding V gutter
  { const p = P.tailrace, c = (s) => 1.6 * Math.sin((s - p.s0) * 0.22);
    G.add({ s0: p.s0 - 3, s1: p.s1 + 3, dh: (s, l) => { const d = Math.abs(l - c(s)); return -0.95 * Math.max(0, 1 - d / 3.4) * win(p.s0 + 2, p.s1 - 2, 3, s) + 0.5 * smooth(3.4, 6, d) * win(p.s0 + 2, p.s1 - 2, 3, s); } });
    P.tailrace.c = c;
  }
  return G;
}

// ---------------------------------------------------------------- the rock
// rocks for the trail, each tagged crux { trail, kind, s, lat, piece, top } with `climb` (the step a tyre
// meets onto it) and `block` (unclimbable); hw(s): the corridor's half width
export function widowmakerRocks(t, heightAt, hw) {
  const out = [], taken = new Map();
  const P = Object.fromEntries(PIECES.map((p) => [p.id, p]));
  // every piece its own random stream (tuning one leaves the others as they are)
  let R, K;
  const use = (id) => { R = rng(80808 + [...id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 100000); K = rockSet(R, heightAt); return P[id]; };
  const tk = (id) => { if (!taken.has(id)) taken.set(id, []); return taken.get(id); };
  const tag = (rec, piece, kind, s, lat, climb, block = false) => {
    if (!rec) return null;
    rec.crux = { trail: t.name, kind, s, lat, piece: piece.name, top: +climb.toFixed(2) };
    rec.climb = climb; rec.block = block; rec._o = [t, s];
    out.push(rec); return rec;
  };
  const within = (p, m = 0.4) => (s) => [-hw(s) + m, hw(s) - m];
  // makers for scatter(): each returns a spec { r, block, place(x, z, rotY, s, lat) }
  const boulderM = (piece, kind, size, top, { facets = null, block = false, tiltMax = 0.3, squash = 0 } = {}) => ({ R: rr, s, lat }) => {
    const sx = lerp(size[0], size[1], rr() ** 1.3), sz = sx * (0.65 + rr() * 0.6), tp = lerp(top[0], top[1], rr()), f = facets ?? (rr() < 0.5 ? 8 + Math.floor(rr() * 3) : 15 + Math.floor(rr() * 6));
    const rounded = f >= 12, isBlock = block || tp > (rounded ? 0.74 : 0.62);
    return { r: Math.max(sx, sz) * 0.5, block: isBlock, place: (x, z, rotY) => tag(K.boulder({ x, z, sx, sz, top: tp, facets: f, tx: (rr() - 0.5) * 2 * tiltMax, tz: (rr() - 0.5) * 2 * tiltMax, squash }), piece, isBlock ? 'block' : kind, s, lat, rounded ? tp * 0.8 : tp, isBlock) };
  };
  const slabM = (piece, len, wid, proud, gp, gr, yawJ = 0.6, gp0 = -gp) => ({ R: rr, s, lat }) => {
    const L = lerp(len[0], len[1], rr()), Wd = lerp(wid[0], wid[1], rr()), pr = lerp(proud[0], proud[1], rr()), a = lerp(gp0, gp, rr()), b = lerp(-gr, gr, rr());
    const climb = pr + Math.abs(a) * L / 2 + Math.abs(b) * Wd / 2;
    return { r: Math.hypot(L, Wd) * 0.42, overlap: 0.3, place: (x, z, rotY) => tag(K.slab({ x, z, rotY: rotY + (rr() - 0.5) * 2 * yawJ, len: L, wid: Wd, proud: pr, gp: a, gr: b }), piece, 'slab', s, lat, climb * 0.9, climb > 0.75) };
  };
  const rubbleM = (piece, size = [0.2, 0.45], top = [0.08, 0.24]) => boulderM(piece, 'rubble', size, top, { tiltMax: 0.4 });

  // ---- Granite Apron: shingled slabs every which way, a few blocks standing on them, rubble in the cracks
  { const p = use('apron');
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, 0.2), n: 6, taken: tk('apron'), mix: [{ w: 1, make: boulderM(p, 'block', [1.8, 2.8], [0.95, 1.6], { facets: 9, block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, -0.5), n: 48, taken: tk('apron'), mix: [{ w: 1, make: slabM(p, [2.2, 4.6], [1.8, 3.6], [0.05, 0.17], 0.09, 0.1, 0.35, 0.02) }] }); // (shingles: each rises uphill from a toe that meets the ground, its lip faces up the hill)
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 70, taken: tk('apron'), mix: [{ w: 1, make: rubbleM(p) }] });
  }
  // ---- The Drop-in: blocks above the lip, a rubble ramp under its low (left) end, a tilted slab
  // run-out below, knuckles all the way down
  { const p = use('dropin'), T = tk('dropin');
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 6, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.6], [0.9, 1.7], { block: true }) }] });
    // the ramp: rounded stones heaped at the foot of the lip's low end (still a drop, but a ramped one)
    for (let i = 0; i < 9; i++) { const s = 59.2 + R() * 2.6 - 0.35 * 4, l = -6 + R() * 4.5, f = frameAt(t, s, l), tp = 0.2 + R() * 0.25; tag(K.boulder({ x: f.x, z: f.z, sx: 0.7 + R() * 0.6, top: tp, facets: 16 }), p, 'crawl', s, l, tp * 0.8); T.push({ x: f.x, z: f.z, r: 0.5 }); }
    scatter({ R, t, s0: 61, s1: p.s1, lat: within(p, -0.3), n: 9, taken: T, mix: [{ w: 1, make: slabM(p, [3, 5.5], [2.4, 4], [0.14, 0.32], 0.1, 0.16) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 70, taken: T, mix: [{ w: 2, make: boulderM(p, 'crawl', [0.5, 1.4], [0.2, 0.5]) }, { w: 2, make: rubbleM(p) }] });
  }
  // ---- Knuckle Field: dense rounded granite of every size
  { const p = use('knuckles'), T = tk('knuckles');
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, 0), n: 8, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.7, 3.4], [0.95, 2.3], { facets: 18, block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 95, taken: T, mix: [{ w: 3, make: boulderM(p, 'crawl', [0.6, 1.7], [0.22, 0.56], { facets: 17, tiltMax: 0.25 }) }, { w: 1, make: boulderM(p, 'crawl', [0.5, 1.2], [0.25, 0.5], { facets: 9 }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 110, taken: T, mix: [{ w: 1, make: rubbleM(p, [0.25, 0.55], [0.1, 0.28]) }] });
  }
  // ---- The Whaleback: low slabs on its back (a crack between them), blocks at its low flanks, knuckles
  { const p = use('whale'), T = tk('whale');
    for (const [s, l, L, Wd, yaw] of [[116, -5.5, 3.6, 3, 0.5], [122, 0.5, 4.2, 3.2, -0.4], [127.5, 3.5, 3, 2.6, 0.9], [134, 6, 3.4, 2.8, 0.2]]) {
      const f = frameAt(t, s, l), pr = 0.2 + R() * 0.12; tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + yaw, len: L, wid: Wd, proud: pr, gp: (R() - 0.5) * 0.12, gr: (R() - 0.5) * 0.16 }), p, 'slab', s, l, pr + 0.15); T.push({ x: f.x, z: f.z, r: 1.8 });
    }
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, 0), n: 6, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.6], [0.9, 1.6], { block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 95, taken: T, mix: [{ w: 2, make: boulderM(p, 'crawl', [0.5, 1.3], [0.2, 0.48]) }, { w: 2, make: rubbleM(p) }] });
  }
  // ---- The Notch: big blocks crown the walls, a wedge leans on the left wall at the floor, the
  // chockstone in the middle, knuckles at both ends
  { const p = use('notch'), T = tk('notch'), c = p.c;
    for (let s = p.s0 + 3; s < p.s1 - 2; s += 2.3 + R() * 1.2) for (const sd of [-1, 1]) {
      if (R() < 0.25) continue;
      const sx = 1.5 + R() * 1.4, l = c(s) + sd * (2.6 + sx * 0.55), f = frameAt(t, s, l);
      tag(K.boulder({ x: f.x, z: f.z, sx, sz: sx * (0.7 + R() * 0.5), top: 1.0 + R() * 0.9, facets: 8 + Math.floor(R() * 3), tz: sd * 0.2 }), p, 'block', s, l, 1.2, true);
    }
    { const s = 151, l = c(s) - 1.0, f = frameAt(t, s, l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + 0.15, len: 2.6, wid: 1.4, proud: 0.32, gr: 0.32 }), p, 'slab', s, l, 0.5); }
    { const s = 156.5, l = c(s) + 0.25, f = frameAt(t, s, l); tag(K.boulder({ x: f.x, z: f.z, sx: 1.25, sz: 0.95, top: 0.42, facets: 10 }), p, 'crawl', s, l, 0.42); }
    { const s = 161, l = c(s) + 0.7, f = frameAt(t, s, l); tag(K.boulder({ x: f.x, z: f.z, sx: 0.9, sz: 0.8, top: 0.3, facets: 16 }), p, 'crawl', s, l, 0.26); }
    scatter({ R, t, s0: p.s0 + 3, s1: p.s1 - 3, lat: (s) => [c(s) - 1.7, c(s) + 1.7], n: 26, taken: T, mix: [{ w: 2, make: boulderM(p, 'crawl', [0.4, 0.9], [0.15, 0.34], { facets: 9 }) }, { w: 1, make: rubbleM(p) }] }); // (the notch's floor: broken rock)
    for (const [a, b] of [[p.s0, p.s0 + 4], [p.s1 - 3, p.s1]]) scatter({ R, t, s0: a, s1: b, lat: within(p), n: 16, taken: T, mix: [{ w: 1, make: boulderM(p, 'crawl', [0.5, 1.4], [0.2, 0.5]) }] });
  }
  // ---- The Cauldron: blocks on its rim, knuckles and rubble in it
  { const p = use('cauldron'), T = tk('cauldron');
    for (const [s, l] of [[171, -6], [176, 6.2], [190, -6.4], [196, 5.8]]) { const f = frameAt(t, s, l); tag(K.boulder({ x: f.x, z: f.z, sx: 2 + R(), top: 1.1 + R() * 0.6, facets: 10 }), p, 'block', s, l, 1.2, true); T.push({ x: f.x, z: f.z, r: 1.3, block: true }); }
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 85, taken: T, mix: [{ w: 2, make: boulderM(p, 'crawl', [0.6, 1.4], [0.28, 0.5], { facets: 16 }) }, { w: 1, make: boulderM(p, 'crawl', [0.6, 1.1], [0.25, 0.45], { facets: 8 }) }] });
    scatter({ R, t, s0: p.s0 + 6, s1: p.s1 - 6, lat: [-5, 5], n: 80, taken: T, mix: [{ w: 1, make: rubbleM(p, [0.2, 0.5], [0.08, 0.22]) }] });
  }
  // ---- Shelf Road: kickers under the high side, slabs leaning out over the drop, a few blocks uphill
  { const p = use('shelf'), T = tk('shelf');
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: (s) => [1, hw(s) - 0.2], n: 6, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.6], [0.95, 1.6], { facets: 9, block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: [-4, 5], n: 14, taken: T, mix: [{ w: 1, make: ({ R: rr, s, lat }) => { const L = 2.4 + rr() * 2, Wd = 1.8 + rr() * 1.4, pr = 0.16 + rr() * 0.16; return { r: 1.6, overlap: 0.5, place: (x, z, rotY) => tag(K.slab({ x, z, rotY: rotY + (rr() - 0.5), len: L, wid: Wd, proud: pr, gr: 0.12 + rr() * 0.12 }), p, 'slab', s, lat, pr + 0.2) }; } }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: [-4.4, 6.6], n: 110, taken: T, mix: [{ w: 3, make: boulderM(p, 'kicker', [0.6, 1.2], [0.18, 0.36], { facets: 17 }) }, { w: 2, make: rubbleM(p) }] });
  }
  // ---- The Slide: three big slabs down the pitch, lips at their low ends; blocks and rubble at the run-out
  { const p = use('slide'), T = tk('slide');
    for (const [s, l, L, Wd, yaw] of [[257, -2.5, 8.5, 6.2, 0.18], [263.5, 4, 7, 5, -0.25], [271, -1, 9, 7.5, 0.1], [279.5, 3.5, 6.5, 5.5, -0.3]]) {
      const f = frameAt(t, s, l), pr = 0.2 + R() * 0.1; tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + yaw, len: L, wid: Wd, proud: pr, gp: -0.03 - R() * 0.03, gr: (R() - 0.5) * 0.14, base: 0.9 }), p, 'slab', s, l, pr + 0.25); T.push({ x: f.x, z: f.z, r: 3.5, solo: true });
    }
    scatter({ R, t, s0: p.s1 - 8, s1: p.s1, lat: within(p, 0), n: 4, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.4], [0.9, 1.4], { block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 60, taken: T, mix: [{ w: 1, make: boulderM(p, 'crawl', [0.4, 1.0], [0.18, 0.4]) }, { w: 2, make: rubbleM(p) }] });
  }
  // ---- Razorbacks: fins at every angle, low ones to straddle, tall ones to climb
  { const p = use('fins'), T = tk('fins');
    scatter({ R, t, s0: p.s0 + 1, s1: p.s1 - 1, lat: within(p, 0.6), n: 22, taken: T, tries: 40, mix: [{ w: 1, make: ({ R: rr, s, lat }) => {
      const len = 3 + rr() * 4, w = 0.9 + rr() * 0.6, h = 0.26 + rr() * 0.42, yaw = (rr() < 0.5 ? -1 : 1) * (0.15 + rr() * 1.2);
      return { r: len * 0.5, solo: true, sep: 0.7, place: (x, z, rotY) => tag(K.fin({ x, z, rotY: rotY + yaw, len, w, h, h2: h * (0.6 + rr() * 0.6), lean: (rr() - 0.5) * 0.5 }), p, 'fin', s, lat, h * 0.85, h > 0.75) };
    } }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, 0), n: 3, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.4], [0.9, 1.5], { facets: 9, block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 170, taken: T, mix: [{ w: 2, make: rubbleM(p, [0.25, 0.6], [0.1, 0.3]) }, { w: 2, make: boulderM(p, 'crawl', [0.5, 1.1], [0.2, 0.4]) }] });
  }
  // ---- The Corkscrew: angular blocks tipped at angles, rubble
  { const p = use('corkscrew'), T = tk('corkscrew');
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p, 0), n: 4, taken: T, mix: [{ w: 1, make: boulderM(p, 'block', [1.6, 2.6], [0.9, 1.5], { facets: 8, block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 55, taken: T, mix: [{ w: 1, make: boulderM(p, 'crawl', [0.6, 1.3], [0.22, 0.46], { facets: 8, tiltMax: 0.45 }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 70, taken: T, mix: [{ w: 1, make: rubbleM(p) }] });
  }
  // ---- Boulder Choke: house-sized blocks, wedges leaning on them, stacked blocks, the chockstone
  { const p = use('choke'), T = tk('choke');
    const giants = [[360, -4.2, 4.2, 3.0], [366.5, 3.6, 4.6, 3.4], [374, -3.8, 3.8, 2.6], [380.5, 3.2, 3.6, 2.4]];
    for (const [s, l, sx, top] of giants) { const f = frameAt(t, s, l); tag(K.boulder({ x: f.x, z: f.z, sx, sz: sx * (0.75 + R() * 0.3), top, facets: 9 + Math.floor(R() * 3), tx: (R() - 0.5) * 0.3, tz: (R() - 0.5) * 0.3 }), p, 'block', s, l, top, true); T.push({ x: f.x, z: f.z, r: sx * 0.55, block: true }); }
    // wedges leaning against the giants' inner faces: ramps up the pile, or a tip onto the sidewall
    for (const [s, l, yaw, gr] of [[361.5, -1.4, 0.3, 0.28], [367, 0.6, -0.4, -0.3], [373, -1, 0.5, 0.3], [381.5, -0.4, -0.2, -0.26]]) { const f = frameAt(t, s, l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + yaw, len: 2.8, wid: 2, proud: 0.3 + R() * 0.1, gr, gp: (R() - 0.5) * 0.1 }), p, 'slab', s, l, 0.55); }
    // the chockstone: a flat-topped block wedged in the last gap, rounded stones heaped in front of it
    { const s = 377, l = 0, f = frameAt(t, s, l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + 0.25, len: 2.2, wid: 2.6, proud: 0.46, gp: -0.06, round: 0.3 }), p, 'chock', s, l, 0.46);
      for (let i = 0; i < 9; i++) { const ss = s - 1.8 - R() * 1.8, ll = (R() - 0.5) * 2.8, g = frameAt(t, ss, ll), tp = 0.2 + R() * 0.16; tag(K.boulder({ x: g.x, z: g.z, sx: 0.7 + R() * 0.4, top: tp, facets: 16 }), p, 'crawl', ss, ll, tp * 0.8); } }
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: within(p), n: 80, taken: T, mix: [{ w: 2, make: boulderM(p, 'crawl', [0.7, 1.5], [0.3, 0.58], { facets: 9, tiltMax: 0.35 }) }, { w: 2, make: rubbleM(p, [0.3, 0.6], [0.12, 0.3]) }] });
  }
  // ---- Widowmaker Falls: tiers of granite up the climb. Each tier is broken into blocks 2-4.5 m wide,
  // each its own lip (0.30-0.62 m above the tier below), tread roll and yaw; tiers on the two sides of
  // a diagonal seam are staggered by half a tier, so where they meet the rock breaks into a side step.
  { const p = use('falls'), D = 3.9, seam = (s) => lerp(-6, 6, (s - p.s0) / (p.s1 - p.s0));
    let k = 0;
    for (let s = p.s0 + 5; s < p.s1 - 4; s += D, k++) {
      for (const half of [-1, 1]) {
        const sT = s + (half > 0 ? D / 2 : 0);
        if (sT > p.s1 - 4) continue;
        // the treads climb FALLS.drop m per tier less than the ground does, so each lip stands about
        // that much above the tread below it (+- the lips' own scatter)
        const lo = -hw(sT) - 0.3, hi = hw(sT) + 0.3, sm = seam(sT);
        // the blocks of this half of the tier, between the corridor edge and the seam
        const a = half < 0 ? lo : sm, b = half < 0 ? sm : hi;
        for (let l = a; l < b - 0.6;) {
          const wd = Math.min(b - l, 2 + R() * 2.5), lm = l + wd / 2, lip = FALLS.lip + (R() - 0.5) * 2 * FALLS.scatter, f = frameAt(t, sT + (R() - 0.5) * 0.5, lm);
          const L = D + 0.7, gp = -FALLS.drop / D + (R() - 0.5) * 0.04;
          tag(K.slab({ x: f.x + f.tx * L / 2, z: f.z + f.tz * L / 2, rotY: f.rotY + (half * 0.28) + (R() - 0.5) * 0.25, len: L, wid: wd + 0.3, proud: lip + gp * (L / 2), gp, gr: (R() - 0.5) * FALLS.roll, base: 1.0, round: 0.12 }), p, 'ledge', sT, lm, lip - FALLS.lip + FALLS.drop, false);
          l += wd;
        }
      }
    }
    // boulders lodged on the tiers
    scatter({ R, t, s0: p.s0 + 4, s1: p.s1 - 3, lat: within(p, 0), n: 5, taken: tk('falls'), mix: [{ w: 1, make: boulderM(p, 'block', [1.4, 2.2], [0.9, 1.3], { block: true }) }] });
    scatter({ R, t, s0: p.s0, s1: p.s0 + 6, lat: within(p), n: 40, taken: tk('falls'), mix: [{ w: 1, make: boulderM(p, 'crawl', [0.4, 1.0], [0.15, 0.4], { facets: 16 }) }] });
  }
  // ---- The Tailrace: wedges on the gutter's walls (tipping), rubble in its bottom, blocks outside
  { const p = use('tailrace'), T = tk('tailrace'), c = p.c;
    for (let s = p.s0 + 3, k = 0; s < p.s1 - 2; s += 3 + R() * 1.6, k++) { const sd = k % 2 ? 1 : -1, l = c(s) + sd * (1.5 + R() * 0.6), f = frameAt(t, s, l); tag(K.slab({ x: f.x, z: f.z, rotY: f.rotY + (R() - 0.5) * 0.6, len: 1.8 + R() * 1.2, wid: 1.3 + R() * 0.6, proud: 0.22 + R() * 0.12, gr: sd * (0.2 + R() * 0.15) }), p, 'wedge', s, l, 0.45); T.push({ x: f.x, z: f.z, r: 1 }); }
    for (let s = p.s0 + 2; s < p.s1 - 1; s += 3.5 + R() * 2) for (const sd of [-1, 1]) { const l = c(s) + sd * (4.6 + R() * 1.2), f = frameAt(t, s, l); tag(K.boulder({ x: f.x, z: f.z, sx: 1.6 + R(), top: 0.9 + R() * 0.7, facets: 9 }), p, 'block', s, l, 1, true); }
    scatter({ R, t, s0: p.s0, s1: p.s1, lat: (s) => [c(s) - 1.6, c(s) + 1.6], n: 40, taken: T, mix: [{ w: 1, make: rubbleM(p, [0.25, 0.5], [0.1, 0.26]) }] });
  }
  // ---- between the pieces: rubble and a few knuckles (nothing is ever a clean breather)
  use('apron'); R = rng(90909); K = rockSet(R, heightAt);
  for (let i = 0; i < PIECES.length - 1; i++) {
    const a = PIECES[i].s1, b = PIECES[i + 1].s0, pc = { name: 'between' };
    scatter({ R, t, s0: a - 0.5, s1: b + 0.5, lat: within(pc), n: Math.round((b - a) * 7), taken: [], mix: [{ w: 3, make: rubbleM(pc, [0.25, 0.6], [0.1, 0.3]) }, { w: 1, make: boulderM(pc, 'crawl', [0.5, 1.1], [0.2, 0.4]) }] });
  }
  return out;
}
