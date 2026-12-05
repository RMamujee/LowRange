// Time-of-day palettes, one per map (pure data, no three.js). src/daynight/clock.js interpolates them;
// src/daynight/sky.js applies the result to the scene every frame.
//
// A palette is a list of keyframes round the clock (hours 0..24, in order; the list wraps from the
// last back to the first). Every keyframe has every field:
//   h         the hour this keyframe is at
//   sky       five sRGB hex colours, horizon .. zenith (the pixel pipeline's stepped sky bands; the
//             horizon band is also what the fog leans towards, so keep it equal to `fog`)
//   fog       sRGB hex: the haze colour far ground leans towards (scene.fog.color)
//   key       [r, g, b] multipliers on every lit surface (the toon bands' shade / lit / highlight).
//             1, 1, 1 is the map as it always looked at noon; night is a dark blue, around 0.2
//   contrast  0..1: how deep the shade band sits below the lit one (1 = the normal toon shade;
//             0 = no shadow or band visible). It must reach 0 at the two hours the key light swaps
//             between the sun and the moon (SWAP in clock.js: 6:00 and 18:00), or the shadows jump
//   hills     [r, g, b] multipliers on the distant backdrop silhouettes (unlit, unfogged meshes)
//   stars     0..1: stars and the moon in the sky
//   glow      0..1+: world emissive (sign faces, reflectors, lantern caps) relative to their day glow
//   dust      [r, g, b] multipliers on tyre dust / mud particles (they are not toon lit)
//
// A new map: add an entry keyed by its id below, or export `DAYNIGHT` (a palette) from the map
// module (src/maps/<map>.js), which wins. Copy the closest palette and change colours; keep the
// noon keyframe's sky / fog equal to the map's own day sky (gfx/palette.js SKY_BANDS / FOG, or
// whatever the map sets) so noon looks exactly as the map did before the cycle existed.

const WHITE = [1, 1, 1];

// Trail Park, Race Track: the temperate default. Noon = gfx/palette.js SKY_BANDS / FOG exactly.
const TEMPERATE = [
  { h: 0,    sky: [0x1d2642, 0x19213b, 0x151c34, 0x11172d, 0x0d1226], fog: 0x1d2642, key: [0.2, 0.235, 0.36], contrast: 0.75, hills: [0.17, 0.2, 0.3], stars: 1, glow: 0.45, dust: [0.24, 0.27, 0.38] },
  { h: 4.6,  sky: [0x232c4a, 0x1d2643, 0x18203a, 0x131a32, 0x0f152a], fog: 0x232c4a, key: [0.21, 0.24, 0.36], contrast: 0.75, hills: [0.18, 0.21, 0.31], stars: 1, glow: 0.45, dust: [0.25, 0.28, 0.38] },
  { h: 5.6,  sky: [0xc88a78, 0x8f7a92, 0x5f6690, 0x3c4b7c, 0x2a386a], fog: 0xb08a86, key: [0.44, 0.4, 0.5], contrast: 0.12, hills: [0.46, 0.42, 0.52], stars: 0.35, glow: 0.6, dust: [0.5, 0.46, 0.56] },
  { h: 6,    sky: [0xf0b48a, 0xd4a49a, 0x9aa0b8, 0x6f8cb8, 0x5a7cb4], fog: 0xe6b494, key: [0.62, 0.52, 0.5], contrast: 0, hills: [0.7, 0.6, 0.62], stars: 0.05, glow: 0.7, dust: [0.68, 0.6, 0.6] },
  { h: 7,    sky: [0xf2d0a4, 0xdcd6c4, 0xb4cfdc, 0x92c2e0, 0x7cb4e0], fog: 0xf0d0a8, key: [0.94, 0.82, 0.68], contrast: 0.85, hills: [0.92, 0.84, 0.8], stars: 0, glow: 0.9, dust: [0.94, 0.86, 0.78] },
  { h: 8.5,  sky: [0xe6dcc2, 0xd4e2d6, 0xb6d8e4, 0x9ecee8, 0x88c2e6], fog: 0xe6dcc2, key: [0.99, 0.96, 0.92], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 12,   sky: [0xe4dcc0, 0xd2e4d8, 0xb6d9e6, 0x9fcfe8, 0x88c2e6], fog: 0xe4dcc0, key: WHITE, contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 15.5, sky: [0xe6dabc, 0xd4e0d2, 0xb8d6e2, 0xa0cce6, 0x8ac0e4], fog: 0xe6dabc, key: [1, 0.98, 0.94], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 17.2, sky: [0xf4cc96, 0xe8d0a8, 0xc4ccc8, 0x9cbcd8, 0x80acd6], fog: 0xf0c898, key: [1, 0.86, 0.66], contrast: 0.9, hills: [0.96, 0.84, 0.72], stars: 0, glow: 1, dust: [1, 0.88, 0.74] },
  { h: 18,   sky: [0xf09a6c, 0xd88c80, 0x9a86a6, 0x6a76a8, 0x4c5e98], fog: 0xe8987a, key: [0.66, 0.48, 0.46], contrast: 0, hills: [0.7, 0.52, 0.56], stars: 0.05, glow: 0.8, dust: [0.7, 0.54, 0.54] },
  { h: 18.7, sky: [0x9a6a7c, 0x6c5e86, 0x4a4c7c, 0x313a68, 0x222b56], fog: 0x8a6680, key: [0.4, 0.36, 0.48], contrast: 0.35, hills: [0.4, 0.36, 0.48], stars: 0.4, glow: 0.6, dust: [0.44, 0.4, 0.52] },
  { h: 19.6, sky: [0x2a3150, 0x232a48, 0x1c233f, 0x161c36, 0x10162d], fog: 0x2a3150, key: [0.22, 0.245, 0.37], contrast: 0.7, hills: [0.19, 0.22, 0.32], stars: 0.95, glow: 0.48, dust: [0.26, 0.29, 0.4] },
];

// The Gauntlet: a rock basin, cooler and greyer at both ends of the day, a slate-blue night.
const ROCK = [
  { h: 0,    sky: [0x1e2540, 0x1a2039, 0x161b32, 0x12172b, 0x0e1224], fog: 0x1e2540, key: [0.2, 0.23, 0.35], contrast: 0.8, hills: [0.17, 0.19, 0.29], stars: 1, glow: 0.45, dust: [0.24, 0.27, 0.37] },
  { h: 4.6,  sky: [0x242b48, 0x1e2540, 0x181f38, 0x131931, 0x0f1429], fog: 0x242b48, key: [0.21, 0.235, 0.35], contrast: 0.8, hills: [0.18, 0.2, 0.3], stars: 1, glow: 0.45, dust: [0.25, 0.28, 0.37] },
  { h: 5.6,  sky: [0xb08a8a, 0x82789a, 0x586490, 0x3a4a7a, 0x2a3868], fog: 0x9e8890, key: [0.42, 0.4, 0.5], contrast: 0.12, hills: [0.44, 0.42, 0.52], stars: 0.35, glow: 0.6, dust: [0.48, 0.46, 0.56] },
  { h: 6,    sky: [0xe0aa90, 0xc8a2a2, 0x96a0bc, 0x6c8cbc, 0x587cb6], fog: 0xd6aa98, key: [0.6, 0.52, 0.52], contrast: 0, hills: [0.66, 0.6, 0.64], stars: 0.05, glow: 0.7, dust: [0.66, 0.6, 0.62] },
  { h: 7,    sky: [0xecceaa, 0xd8d6c8, 0xb4cfdc, 0x92c2e0, 0x7cb4e0], fog: 0xeacca8, key: [0.92, 0.82, 0.72], contrast: 0.85, hills: [0.9, 0.84, 0.82], stars: 0, glow: 0.9, dust: [0.92, 0.86, 0.8] },
  { h: 8.5,  sky: [0xe6dcc2, 0xd4e2d6, 0xb6d8e4, 0x9ecee8, 0x88c2e6], fog: 0xe6dcc2, key: [0.99, 0.97, 0.94], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 12,   sky: [0xe4dcc0, 0xd2e4d8, 0xb6d9e6, 0x9fcfe8, 0x88c2e6], fog: 0xe4dcc0, key: WHITE, contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 15.5, sky: [0xe4d8c0, 0xd2ded4, 0xb6d4e2, 0x9ecae6, 0x88bee4], fog: 0xe4d8c0, key: [0.99, 0.97, 0.95], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 17.2, sky: [0xeac8a0, 0xdcccb0, 0xbcc8cc, 0x98bad8, 0x7eaad4], fog: 0xe6c6a2, key: [0.98, 0.86, 0.72], contrast: 0.9, hills: [0.92, 0.84, 0.76], stars: 0, glow: 1, dust: [0.98, 0.88, 0.78] },
  { h: 18,   sky: [0xd89a80, 0xc08c8e, 0x8e86aa, 0x6476a8, 0x4a5e96], fog: 0xd29a86, key: [0.62, 0.5, 0.5], contrast: 0, hills: [0.64, 0.54, 0.58], stars: 0.05, glow: 0.8, dust: [0.66, 0.56, 0.58] },
  { h: 18.7, sky: [0x86687e, 0x625c86, 0x464a7a, 0x303966, 0x222a54], fog: 0x7c6680, key: [0.38, 0.36, 0.48], contrast: 0.35, hills: [0.38, 0.36, 0.48], stars: 0.4, glow: 0.6, dust: [0.42, 0.4, 0.52] },
  { h: 19.6, sky: [0x283050, 0x222947, 0x1c223e, 0x161b35, 0x10152c], fog: 0x283050, key: [0.215, 0.24, 0.36], contrast: 0.75, hills: [0.19, 0.21, 0.31], stars: 0.95, glow: 0.48, dust: [0.26, 0.29, 0.39] },
];

// Coralume Island: humid. Pink-gold dawns over the sea, a hot violet dusk, a teal-blue moonlit night.
const TROPIC = [
  { h: 0,    sky: [0x183044, 0x15293d, 0x122336, 0x0f1d2f, 0x0c1828], fog: 0x183044, key: [0.18, 0.25, 0.34], contrast: 0.75, hills: [0.15, 0.22, 0.3], stars: 1, glow: 0.5, dust: [0.22, 0.29, 0.37] },
  { h: 4.6,  sky: [0x1d3650, 0x182f47, 0x14283f, 0x102237, 0x0d1c30], fog: 0x1d3650, key: [0.19, 0.26, 0.35], contrast: 0.75, hills: [0.16, 0.23, 0.31], stars: 1, glow: 0.5, dust: [0.23, 0.3, 0.38] },
  { h: 5.6,  sky: [0xe0928e, 0xa47e9e, 0x6a6c9a, 0x404e84, 0x2c3a70], fog: 0xd0908e, key: [0.46, 0.4, 0.5], contrast: 0.12, hills: [0.5, 0.42, 0.54], stars: 0.35, glow: 0.65, dust: [0.52, 0.46, 0.56] },
  { h: 6,    sky: [0xf8b49a, 0xe2a8a8, 0xa0a4c4, 0x6c94c4, 0x5684c0], fog: 0xf0b49e, key: [0.66, 0.54, 0.54], contrast: 0, hills: [0.74, 0.62, 0.66], stars: 0.05, glow: 0.75, dust: [0.72, 0.62, 0.62] },
  { h: 7,    sky: [0xf6d4ae, 0xdedac8, 0xb2d4de, 0x8ec6e4, 0x76b8e4], fog: 0xf2d2b0, key: [0.96, 0.84, 0.72], contrast: 0.85, hills: [0.94, 0.86, 0.82], stars: 0, glow: 0.9, dust: [0.96, 0.88, 0.8] },
  { h: 8.5,  sky: [0xe6dcc2, 0xd2e4d8, 0xb4d8e6, 0x9ccee8, 0x86c2e6], fog: 0xe6dcc2, key: [0.99, 0.97, 0.93], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 12,   sky: [0xe4dcc0, 0xd2e4d8, 0xb6d9e6, 0x9fcfe8, 0x88c2e6], fog: 0xe4dcc0, key: WHITE, contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 15.5, sky: [0xe8dabe, 0xd2e2d4, 0xb4d6e4, 0x9cccea, 0x86c0e8], fog: 0xe8dabe, key: [1, 0.98, 0.93], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 17.2, sky: [0xf8c48e, 0xf0c2a2, 0xccbec8, 0x9eb0d6, 0x7e9ed4], fog: 0xf6c292, key: [1, 0.82, 0.62], contrast: 0.9, hills: [0.98, 0.8, 0.7], stars: 0, glow: 1, dust: [1, 0.86, 0.72] },
  { h: 18,   sky: [0xf48a62, 0xe07a86, 0xa874ae, 0x6c68ac, 0x4a5298], fog: 0xec8a70, key: [0.7, 0.44, 0.48], contrast: 0, hills: [0.74, 0.48, 0.58], stars: 0.05, glow: 0.8, dust: [0.72, 0.5, 0.56] },
  { h: 18.7, sky: [0xa45a7c, 0x7a5288, 0x52467e, 0x343a6a, 0x232c58], fog: 0x965a7e, key: [0.42, 0.34, 0.5], contrast: 0.35, hills: [0.42, 0.34, 0.5], stars: 0.4, glow: 0.65, dust: [0.46, 0.38, 0.54] },
  { h: 19.6, sky: [0x203a56, 0x1b334e, 0x172c46, 0x12253d, 0x0e1f34], fog: 0x203a56, key: [0.2, 0.26, 0.36], contrast: 0.7, hills: [0.17, 0.23, 0.32], stars: 0.95, glow: 0.52, dust: [0.24, 0.31, 0.39] },
];

// Sunfall Basin: dry and clear. Long apricot and red light at both ends, a vivid orange-to-indigo
// dusk, and a cold, very clear, starry night. Noon = the desert's own sky (src/maps/desert.js).
const DESERT = [
  { h: 0,    sky: [0x1a1f3a, 0x161b34, 0x12172d, 0x0e1326, 0x0a0f20], fog: 0x1a1f3a, key: [0.21, 0.22, 0.36], contrast: 0.8, hills: [0.18, 0.19, 0.31], stars: 1, glow: 0.45, dust: [0.25, 0.26, 0.38] },
  { h: 4.6,  sky: [0x22253f, 0x1c2039, 0x171b32, 0x12162b, 0x0e1224], fog: 0x22253f, key: [0.22, 0.23, 0.36], contrast: 0.8, hills: [0.19, 0.2, 0.31], stars: 1, glow: 0.45, dust: [0.26, 0.27, 0.38] },
  { h: 5.6,  sky: [0xd4826a, 0x9a6c86, 0x625a88, 0x3c4278, 0x283066], fog: 0xc08070, key: [0.48, 0.38, 0.46], contrast: 0.12, hills: [0.52, 0.4, 0.48], stars: 0.35, glow: 0.6, dust: [0.54, 0.44, 0.5] },
  { h: 6,    sky: [0xf6a676, 0xe09a86, 0xa494aa, 0x6e86b4, 0x5676b0], fog: 0xf0a47c, key: [0.72, 0.52, 0.44], contrast: 0, hills: [0.8, 0.58, 0.54], stars: 0.05, glow: 0.7, dust: [0.78, 0.6, 0.52] },
  { h: 7,    sky: [0xf6cc9e, 0xe6d0b8, 0xc2d2d8, 0x9cc8e2, 0x82bae2], fog: 0xf4caa0, key: [1, 0.82, 0.64], contrast: 0.85, hills: [0.98, 0.82, 0.72], stars: 0, glow: 0.9, dust: [1, 0.86, 0.72] },
  { h: 8.5,  sky: [0xe8d6be, 0xdedacb, 0xc0d8e0, 0x9fcfe8, 0x88c2e6], fog: 0xe8d6be, key: [1, 0.96, 0.9], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 12,   sky: [0xe6d6bf, 0xdcdccd, 0xbfd8e0, 0x9fcfe8, 0x86c0e6], fog: 0xe6d6bf, key: WHITE, contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 15.5, sky: [0xe8d4b8, 0xdedac6, 0xc0d4dc, 0xa0cae4, 0x88bee4], fog: 0xe8d4b8, key: [1, 0.97, 0.9], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 17.2, sky: [0xfab47c, 0xf0bc96, 0xd0bcb8, 0xa4b0cc, 0x86a2cc], fog: 0xf8b27e, key: [1, 0.78, 0.56], contrast: 0.9, hills: [1, 0.76, 0.62], stars: 0, glow: 1, dust: [1, 0.82, 0.64] },
  { h: 18,   sky: [0xf87a4a, 0xe46a62, 0xae6890, 0x6c5e9e, 0x464c8e], fog: 0xf07a54, key: [0.76, 0.42, 0.36], contrast: 0, hills: [0.82, 0.46, 0.46], stars: 0.05, glow: 0.8, dust: [0.78, 0.48, 0.44] },
  { h: 18.7, sky: [0xa04e5e, 0x744874, 0x4c3e74, 0x2e3262, 0x1e2550], fog: 0x924e62, key: [0.44, 0.3, 0.42], contrast: 0.35, hills: [0.44, 0.3, 0.42], stars: 0.45, glow: 0.6, dust: [0.48, 0.34, 0.46] },
  { h: 19.6, sky: [0x24284a, 0x1e2242, 0x181c3a, 0x131732, 0x0e122a], fog: 0x24284a, key: [0.22, 0.23, 0.37], contrast: 0.75, hills: [0.19, 0.2, 0.32], stars: 1, glow: 0.48, dust: [0.26, 0.27, 0.39] },
];

// Brimfrost Valley: cold and bright. Pale rose alpenglow at both ends (the snow takes the colour),
// a short violet dusk, then a moonlit blue night: the key a little brighter than the other maps'
// (moonlight off snow) but still too dark to drive without headlights. Noon = the snow map's own
// sky (src/maps/snow.js SKY_BANDS splice; ATMOS.haze is its horizon band).
const SNOW = [
  { h: 0,    sky: [0x26324e, 0x212c48, 0x1b2540, 0x161f38, 0x111930], fog: 0x26324e, key: [0.25, 0.29, 0.43], contrast: 0.7, hills: [0.22, 0.26, 0.38], stars: 1, glow: 0.45, dust: [0.3, 0.34, 0.46] },
  { h: 4.6,  sky: [0x2c3854, 0x26314d, 0x1f2a45, 0x19233d, 0x141c34], fog: 0x2c3854, key: [0.26, 0.3, 0.43], contrast: 0.7, hills: [0.23, 0.27, 0.39], stars: 1, glow: 0.45, dust: [0.31, 0.35, 0.46] },
  { h: 5.6,  sky: [0xc8a0a8, 0x9a8ca8, 0x6c76a0, 0x485a8a, 0x324676], fog: 0xb89ca8, key: [0.46, 0.44, 0.56], contrast: 0.12, hills: [0.5, 0.48, 0.6], stars: 0.35, glow: 0.6, dust: [0.52, 0.5, 0.6] },
  { h: 6,    sky: [0xf0c0b4, 0xd8b4bc, 0xa8aec8, 0x7c9ac4, 0x6488be], fog: 0xe8bcb4, key: [0.66, 0.58, 0.6], contrast: 0, hills: [0.74, 0.66, 0.7], stars: 0.05, glow: 0.7, dust: [0.72, 0.66, 0.68] },
  { h: 7,    sky: [0xf2d8cc, 0xdedcdc, 0xbcd2e2, 0x9cc4e4, 0x84b6e2], fog: 0xf0d6cc, key: [0.95, 0.86, 0.82], contrast: 0.85, hills: [0.94, 0.88, 0.88], stars: 0, glow: 0.9, dust: [0.95, 0.9, 0.88] },
  { h: 8.5,  sky: [0xe2e6ec, 0xd6e0ea, 0xc0d4e8, 0xa6c6e4, 0x8ebae0], fog: 0xe2e6ec, key: [0.98, 0.97, 0.96], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 12,   sky: [0xe2e8ef, 0xd6e1ec, 0xc1d6ea, 0xa6c8e6, 0x8ebbe2], fog: 0xe2e8ef, key: WHITE, contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 15.5, sky: [0xe4e6ea, 0xd8e0e8, 0xc2d4e6, 0xa8c6e2, 0x90b8de], fog: 0xe4e6ea, key: [1, 0.98, 0.96], contrast: 1, hills: WHITE, stars: 0, glow: 1, dust: WHITE },
  { h: 17.2, sky: [0xf4d4bc, 0xe8d4c8, 0xc8cad4, 0xa2b8d6, 0x86a8d2], fog: 0xf0d2bc, key: [1, 0.88, 0.78], contrast: 0.9, hills: [0.96, 0.86, 0.8], stars: 0, glow: 1, dust: [1, 0.9, 0.84] },
  { h: 18,   sky: [0xe8a4a0, 0xd096a4, 0x9a8cb4, 0x6c7cb0, 0x50649e], fog: 0xe0a2a2, key: [0.68, 0.54, 0.6], contrast: 0, hills: [0.72, 0.58, 0.66], stars: 0.05, glow: 0.8, dust: [0.7, 0.58, 0.64] },
  { h: 18.7, sky: [0x8e6e8c, 0x6a6290, 0x4c5286, 0x343f72, 0x253060], fog: 0x846c8c, key: [0.42, 0.4, 0.54], contrast: 0.35, hills: [0.42, 0.4, 0.54], stars: 0.4, glow: 0.6, dust: [0.46, 0.44, 0.56] },
  { h: 19.6, sky: [0x2e3a58, 0x283351, 0x212b49, 0x1b2440, 0x151d37], fog: 0x2e3a58, key: [0.27, 0.3, 0.44], contrast: 0.68, hills: [0.24, 0.27, 0.39], stars: 0.95, glow: 0.48, dust: [0.32, 0.35, 0.47] },
];

export const PALETTES = { park: TEMPERATE, race: TEMPERATE, crawl: ROCK, jungle: TROPIC, desert: DESERT, snow: SNOW };
export const DEFAULT_PALETTE = TEMPERATE;
