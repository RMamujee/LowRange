// Procedural props for Brimfrost Valley (src/maps/snow.js), in the src/art/props.js style: a template
// is a list of parts { geometry, material, castShadow }, vertex-coloured (facets picked from small
// ramps for the pixel-art look) on the shared flat-shaded dressing material. Snow lies on every
// upward face: the trees' tiers, the roofs, the woodpile. No brand names or logos.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { propMaterial, rng, hash } from '../art/props.js';
import { fitFace, signpost, faceYaw } from '../art/signs.js';
import { MAP, ROADS, TRAILS, pathPoint } from '../terrain.js';

const C = new THREE.Color();
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const tone = (hex, k) => [Math.min(1, ((hex >> 16) & 255) / 255 * k), Math.min(1, ((hex >> 8) & 255) / 255 * k), Math.min(1, (hex & 255) / 255 * k)];
function prep(geo, fn) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  // per face: the vertex colour function also gets the face's normal y (upward faces carry snow)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const ny = b.clone().sub(a).cross(c.clone().sub(a)).normalize().y;
    for (let j = 0; j < 3; j++) {
      const v = fn(p.getX(i + j), p.getY(i + j), p.getZ(i + j), i / 3, ny);
      if (typeof v === 'number') C.setHex(v); else C.setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace);
      col[(i + j) * 3] = C.r; col[(i + j) * 3 + 1] = C.g; col[(i + j) * 3 + 2] = C.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('normal'); g.computeVertexNormals();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  g.clearGroups();
  return g;
}
const part = (geos, castShadow = true) => ({ geometry: mergeGeometries(geos), material: propMaterial(), castShadow });

const NEEDLE = [0x3f6b55, 0x325a48, 0x284a3c, 0x1f3b31]; // cold blue-green conifer
const SNOW = [0xf3f6f9, 0xe2e9f0, 0xcdd7e2];
const BARK = [0x7a6656, 0x5f4f43, 0x4a3d34];
const LOG = 0x8a6a4c, LOG_DARK = 0x5e4632, ROOF = 0x5a4a42, STONE = 0x8d8f96, GLASS = 0x5d7487, DOOR = 0x4d3a2c, TRIM = 0xb4a58f;
const snowy = (ny, f, i, seed, share) => ny > 0.25 && hash(f, i, seed) < share + ny * 0.35;

// ---- conifers: tiers of cones, snow on the tiers' upper faces; a fir (broad) and a spruce (narrow, taller)
function conifer(variant, spruce) {
  const R = rng(1500 + variant + (spruce ? 50 : 0)), geos = [];
  const H = spruce ? 9 : 7.5, base = spruce ? 1.5 : 2.1, N = spruce ? 6 : 5;
  const trunk = new THREE.CylinderGeometry(0.13, 0.24, 2.2, 6); trunk.translate(0, 0.9, 0);
  geos.push(prep(trunk, (x, y) => tone(BARK[1], 0.75 + 0.3 * clamp01(y / 2))));
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const r = base * (1 - f * 0.72) * (0.9 + R() * 0.2), h = (spruce ? 2.2 : 2.3) - f * 0.7, y = 1.3 + i * ((H - 2.4) / N) + h / 2;
    const c = new THREE.ConeGeometry(r, h, 8, 1); c.rotateY(i * 0.5 + R()); c.translate(0, y, 0);
    geos.push(prep(c, (x, yy, z, fc, ny) => (snowy(ny, fc, i, 31 + variant, 0.35 - f * 0.1) ? tone(SNOW[(fc + i) % 3], 1) : tone(NEEDLE[(fc + i) % 3], 0.75 + 0.35 * clamp01((yy - (y - h / 2)) / h)))));
  }
  return [part(geos)];
}
export const firTemplates = () => [0, 1, 2].map((v) => conifer(v, false));
export const spruceTemplates = () => [0, 1].map((v) => conifer(v, true));
// a dead snag: a grey trunk with a few bare stubs, a little snow on them
export function snagTemplates() {
  return [0, 1].map((v) => {
    const R = rng(1700 + v), geos = [];
    const t = new THREE.CylinderGeometry(0.1, 0.22, 6, 5); t.translate(0, 3, 0);
    geos.push(prep(t, (x, y) => tone(0x8f8a85, 0.7 + 0.3 * clamp01(y / 6))));
    for (let k = 0; k < 4; k++) {
      const b = new THREE.CylinderGeometry(0.03, 0.07, 1.2 + R(), 4); b.translate(0, 0.6, 0); b.rotateZ(1.0 + R() * 0.5); b.rotateY(R() * 6.28); b.translate(0, 2.5 + k * 0.8, 0);
      geos.push(prep(b, (x, y, z, f, ny) => (ny > 0.4 ? SNOW[1] : 0x7f7a75)));
    }
    return [part(geos)];
  });
}
// a small snow-covered bush poking out of the snow
export function shrubTemplate(variant) {
  const R = rng(1800 + variant), geos = [];
  for (let k = 0; k < 3; k++) {
    const s = new THREE.IcosahedronGeometry(0.35 + R() * 0.25, 0); s.scale(1, 0.7, 1); s.translate((R() - 0.5) * 0.7, 0.2 + R() * 0.15, (R() - 0.5) * 0.7);
    geos.push(prep(s, (x, y, z, f, ny) => (ny > 0.35 ? SNOW[f % 3] : tone(NEEDLE[f % 3], 0.9))));
  }
  return [part(geos)];
}
// a snow mound / small drift heap (no collider: visual only, off the paths)
export function moundTemplate(variant) {
  const g = new THREE.SphereGeometry(1, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1.6 + variant * 0.5, 0.45, 1.1);
  return [part([prep(g, (x, y, z, f) => SNOW[(f + variant) % 2])], false)];
}

// ---- the lodge, the cabins and the shed (on their box colliders, MAP.PROPS) ----
const box = (w, h, d, x, y, z, hex, k = 1) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return prep(g, (px, py, pz, f, ny) => tone(hex, k * (ny > 0.5 ? 1.08 : ny < -0.5 ? 0.7 : 0.92))); };
// log walls: horizontal log courses in two tones
function logWalls(W, H, D) {
  const geos = [], n = Math.max(4, Math.round(H / 0.3));
  for (let k = 0; k < n; k++) {
    const y = (k + 0.5) * (H / n), hex = k % 2 ? LOG : LOG_DARK;
    geos.push(box(W, H / n * 0.96, D, 0, y, 0, hex));
  }
  return geos;
}
// a pitched roof along x, eaves over the walls, snow on top (the slopes face up)
function roof(W, D, H0, pitch, over = 0.5) {
  const geos = [], half = D / 2 + over, rise = half * pitch, L = Math.hypot(half, rise);
  for (const sd of [-1, 1]) {
    const g = new THREE.BoxGeometry(W + over * 2, 0.22, L); g.rotateX(sd * Math.atan2(rise, half)); g.translate(0, H0 + rise / 2, -sd * half / 2);
    geos.push(prep(g, (x, y, z, f, ny) => (ny > 0.3 ? SNOW[f % 2] : ROOF)));
    const s = new THREE.BoxGeometry(W + over * 2 + 0.05, 0.14, L * 0.98); s.rotateX(sd * Math.atan2(rise, half)); s.translate(0, H0 + rise / 2 + 0.17, -sd * half / 2);
    geos.push(prep(s, (x, y, z, f, ny) => (ny > 0.2 ? SNOW[(f + 1) % 3] : SNOW[2])));
  }
  // gable ends
  for (const sx of [-1, 1]) {
    const tri = new THREE.BufferGeometry(), x = sx * W / 2, z0 = sx > 0 ? D / 2 : -D / 2; // (wound to face out)
    tri.setAttribute('position', new THREE.Float32BufferAttribute([x, H0, -z0, x, H0, z0, x, H0 + D / 2 * pitch, 0], 3));
    geos.push(prep(tri, () => LOG));
  }
  return geos;
}
export function lodge({ heightAt }) {
  const g = new THREE.Group(); g.name = 'lodge';
  for (const b of MAP.PROPS) {
    if (!b.kind.startsWith('lodge-')) continue;
    const o = new THREE.Group(); o.position.set(b.x, b.y - b.hy, b.z); o.rotation.y = b.rotY;
    const W = b.hx * 2, Hh = b.hy * 2, D = b.hz * 2, geos = [];
    if (b.kind === 'lodge-shed') {
      geos.push(...logWalls(W, Hh, D), ...roof(W, D, Hh, 0.5, 0.3));
      // a woodpile against the front: log ends, snow on top
      for (let k = 0; k < 9; k++) { const c = new THREE.CylinderGeometry(0.12, 0.12, 1.0, 6); c.rotateX(Math.PI / 2); c.translate(-W / 2 + 0.25 + (k % 5) * 0.26, 0.14 + Math.floor(k / 5) * 0.22, -D / 2 - 0.55); geos.push(prep(c, (x, y, z, f, ny) => (ny > 0.6 ? SNOW[0] : Math.abs(ny) < 0.2 ? LOG_DARK : 0xc9a77f))); }
    } else {
      const big = b.kind === 'lodge-main';
      geos.push(box(W + 0.3, 0.5, D + 0.3, 0, 0.25, 0, STONE)); // stone footing
      geos.push(...logWalls(W, Hh - 0.5, D).map((q) => q.translate(0, 0.5, 0)));
      geos.push(...roof(W, D, Hh, big ? 0.75 : 0.65, big ? 0.7 : 0.5));
      // door, windows (warm glass), a porch and a stone chimney
      geos.push(box(1.0, 2.0, 0.08, -W * 0.18, 1.5, -D / 2 - 0.04, DOOR));
      for (const sx of big ? [-0.4, 0.15, 0.38] : [0.22]) geos.push(box(0.9, 0.75, 0.06, W * sx, 1.7, -D / 2 - 0.03, GLASS), box(1.0, 0.1, 0.1, W * sx, 2.12, -D / 2 - 0.05, TRIM));
      if (big) {
        geos.push(box(W * 0.6, 0.18, 1.8, -W * 0.1, 0.4, -D / 2 - 0.9, LOG)); // porch deck
        for (const sx of [-0.38, 0.18]) geos.push(box(0.22, 2.4, 0.22, W * sx, 1.6, -D / 2 - 1.7, LOG_DARK));
        const pr = new THREE.BoxGeometry(W * 0.66, 0.16, 2.2); pr.rotateX(-0.25); pr.translate(-W * 0.1, 2.95, -D / 2 - 0.95); geos.push(prep(pr, (x, y, z, f, ny) => (ny > 0.3 ? SNOW[f % 2] : ROOF)));
      }
      geos.push(box(0.9, Hh + (big ? 3.4 : 2.4), 0.9, W / 2 - 0.9, (Hh + (big ? 3.4 : 2.4)) / 2, D * 0.15, STONE, 0.95));
    }
    const m = new THREE.Mesh(mergeGeometries(geos), propMaterial()); m.castShadow = true; m.receiveShadow = true;
    o.add(m);
    o.userData.camBlock = true; // (src/cam_clear.js keeps the camera out of it)
    g.add(o);
  }
  // a split-rail fence round the north of the lot, posts and rails capped with snow
  const th = MAP.TRAILHEAD, geos = [];
  let prev = null;
  for (let a = Math.PI + 0.25; a <= 2 * Math.PI - 0.25; a += 2.8 / (th.r + 12)) {
    const x = th.x + Math.cos(a) * (th.r + 12), z = th.z + Math.sin(a) * (th.r + 12), y = heightAt(x, z);
    geos.push(box(0.16, 1.3, 0.16, x, y + 0.5, z, LOG_DARK), box(0.2, 0.08, 0.2, x, y + 1.18, z, SNOW[0]));
    if (prev) for (const hh of [0.5, 0.95]) { const dx = x - prev.x, dz = z - prev.z, L = Math.hypot(dx, dz), r = new THREE.BoxGeometry(L + 0.2, 0.1, 0.07); r.rotateZ(Math.atan2(y - prev.y, L)); r.rotateY(-Math.atan2(dz, dx)); r.translate((x + prev.x) / 2, (y + prev.y) / 2 + hh, (z + prev.z) / 2); geos.push(prep(r, (px, py, pz, f, ny) => (ny > 0.5 ? SNOW[1] : LOG))); }
    prev = { x, y, z };
  }
  if (geos.length) { const m = new THREE.Mesh(mergeGeometries(geos), propMaterial()); m.castShadow = true; g.add(m); }
  return g;
}

// Road signs at the junctions (plank signposts, src/art/signs.js) and at the named places
export function roadSigns({ clear }) {
  const g = new THREE.Group(); g.name = 'road-signs';
  for (const sg of MAP.SIGNS ?? []) {
    const road = ROADS.find((r) => r.name === sg.road) || TRAILS.find((r) => r.name === sg.road);
    if (!road) continue;
    const p = pathPoint(road, sg.s < 0 ? road.length + sg.s : sg.s);
    const face = fitFace({ title: sg.title, sub: sg.sub }, { m: 0.05 });
    const side = sg.side ?? 1, off = road.width / 2 + 2.6 + face.w / 2; // (beyond the plow berm)
    const x = p.x - p.tz * off * side, z = p.z + p.tx * off * side;
    if (!clear(x, z, 0.4)) continue;
    const dir = sg.facing === 'back' ? [p.tx, p.tz] : [-p.tx, -p.tz];
    g.add(signpost(x, z, faceYaw(dir, x, z, p.x, p.z, 0.25), face));
  }
  for (const pl of MAP.PLACES) {
    if (!pl.sign) continue;
    const [x, z] = pl.sign;
    const face = fitFace({ title: pl.name.split(':')[0], sub: pl.signSub ?? '' }, { m: 0.055 });
    g.add(signpost(x, z, Math.atan2(pl.x - x, pl.z - z), face));
  }
  return g;
}
