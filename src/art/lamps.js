// Rear lamps on the vehicle view: brake / tail lamps and reverse (backup) lamps.
//
// The reverse lamps are small white lenses added in code to whichever body the view shows (the
// glTF Body or the procedural fallback), placed from that body's own rear lamp clusters: every
// island of a lamp material (TailLight, amber Lamp) at the rear corners is found, grouped per
// side, and the lens goes where REVERSE (below) says relative to that cluster, then onto the body
// surface found by casting rays at it from behind. So the lamps follow the model; nothing here
// knows a rig's coordinates. The .glb files are not touched.
//
// Lenses are meshes in view.body with a material named 'ReverseLamp', so the crash damage view
// (src/damage/body_view.js) treats them like every other lamp: they dent with the body and go dark
// when broken. They opt out of the outline pass (outline id 0): a lens a few game pixels big at
// Chunky 4x would otherwise be all outline.
//
// Light: the lens face glows, plus a pool of light from the tail down behind the truck. The pool is
// a shader lamp (gfx/toon.js uLamp*, a slot the time of day fills for the local truck only), not a
// three.js light: no light in the scene, so nothing ever changes the light count or recompiles. A
// lamp only lifts a surface to its own stepped level, so by day it shows as a stepped pool in shade
// and is invisible on sunlit ground; at night it is the light you see by.
//
// [daynight] Headlights (HeadLamps below, the same view): the body's own front lamps (every island
// of a lamp material at the front, glTF or procedural) get a lens: a copy of those triangles 4 mm
// proud of them, in a material of this truck's own (a clone of the lamp's, so it looks exactly like
// the lamp when off and glows when on). Two beams from the left and right lamps are shader lamps,
// low or high beam. The tail lamps glow at a middle level with the headlights on. Every truck gets
// its own lamp materials (glTF materials are otherwise one instance shared by every truck of that
// rig, so one truck's brake or head lamps would light another's).
import * as THREE from 'three';

// Where each body style carries its reverse lamps, relative to the rear lamp cluster on each side.
// A spec may override with spec.lamps.reverse. Fractions are of the cluster's width / height.
//   band:  across the cluster, between y fractions [y0, y1] (pickup: the white middle band)
//   inner: the inboard end of the cluster, x fraction w of its width (sedan boot-lid lamps)
//   below: under the cluster, h metres tall (wagon: the white section under red and amber)
export const REVERSE = {
  taco: { at: 'band', y0: 0.38, y1: 0.6 },
  wrx: { at: 'inner', w: 0.3, y0: 0.12, y1: 0.88 },
  lc70: { at: 'below', h: 0.09, gap: 0.006 },
  default: { at: 'below', h: 0.08, gap: 0.006 },
};

const LENS_T = 0.012;           // lens thickness
const LENS_OFF = 0.004;         // gap from the surface behind it (no z-fighting at any distance)
const REVERSE_ON = 1.5, TAIL_ON = 1.6, TAIL_IDLE = 0.15, TAIL_LIT = 0.7;
// the reverse pool: shader lamp intensity, range (m), cone half angle (rad), soft share, aim point behind
const POOL = { intensity: 1.4, distance: 7.5, angle: 0.8, penumbra: 0.7, reach: 3.2 };
// [daynight] headlight beams (per beam, two beams): intensity, range m, cone half angle, soft share,
// aim below level (rad). Low: a wide pool to about 25 m; high: narrower and level, out to 60 m.
export const BEAM = {
  low: { i: 1.25, range: 34, angle: 0.62, soft: 0.6, aim: 0.045 },
  high: { i: 1.7, range: 62, angle: 0.42, soft: 0.65, aim: 0.012 },
};
const HEAD_GLOW = { off: null, low: 1.6, high: 2.4 }; // lens emissive intensity (off: the lamp's own idle glow)
const HEAD_LENS_OFF = 0.004; // lens copy stands this far proud of the lamp

const isLampMat = (m) => m && /lamp|light/i.test(m.name || '') && !/glass/i.test(m.name) && m.name !== 'ReverseLamp';

// Lamp islands (connected triangles, welded by position) of every visible lamp mesh, in body space.
function lampIslands(body) {
  const out = [];
  body.updateMatrixWorld(true);
  const inv = body.matrixWorld.clone().invert();
  body.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position) return;
    for (let p = o; p && p !== body; p = p.parent) if (!p.visible) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.some(isLampMat)) return;
    const m = o.matrixWorld.clone().premultiply(inv);
    const g = o.geometry, pos = g.attributes.position, idx = g.index;
    const n = pos.count, key = new Map(), wid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
      let w = key.get(k); if (w === undefined) { w = key.size; key.set(k, w); } wid[i] = w;
    }
    const par = Int32Array.from({ length: key.size }, (_, i) => i);
    const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    const tc = idx ? idx.count : n;
    // only triangles drawn with a lamp material (a multi-material mesh keeps its groups)
    const groups = g.groups.length ? g.groups : [{ start: 0, count: tc, materialIndex: 0 }];
    const used = new Uint8Array(n);
    for (const gr of groups) {
      if (!isLampMat(mats[gr.materialIndex ?? 0] ?? mats[0])) continue;
      for (let t = gr.start; t < gr.start + gr.count; t += 3) {
        const a = idx ? idx.getX(t) : t;
        used[a] = 1;
        for (let k = 1; k < 3; k++) { const b = idx ? idx.getX(t + k) : t + k; used[b] = 1; const ra = find(wid[a]), rb = find(wid[b]); if (ra !== rb) par[rb] = ra; }
      }
    }
    const boxes = new Map(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      if (!used[i]) continue;
      const r = find(wid[i]);
      let b = boxes.get(r); if (!b) boxes.set(r, (b = new THREE.Box3()));
      b.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m));
    }
    out.push(...boxes.values());
  });
  return out;
}

// One rear lamp cluster per side: the union of the lamp islands at the rear corners.
export function rearClusters(body, width) {
  const isl = lampIslands(body);
  if (!isl.length) return [];
  const rearZ = Math.max(...isl.map((b) => b.max.z));
  const c = new THREE.Vector3();
  const sides = [-1, 1].map((s) => {
    const box = new THREE.Box3();
    for (const b of isl) {
      b.getCenter(c);
      if (b.max.z < rearZ - 0.3 || c.x * s < width * 0.22) continue; // not at the rear corners (a cab-top brake lamp, the front)
      box.union(b);
    }
    return box.isEmpty() ? null : { side: s, box };
  });
  return sides.filter(Boolean);
}

// The lens rectangle (body space, x / y extents) for a cluster.
function lensRect(cl, st) {
  const { min, max } = cl.box, w = max.x - min.x, h = max.y - min.y;
  if (st.at === 'band') return { x0: min.x + w * 0.08, x1: max.x - w * 0.08, y0: min.y + h * st.y0, y1: min.y + h * st.y1 };
  if (st.at === 'inner') {
    const inner = cl.side > 0 ? min.x : max.x, ww = w * st.w;
    return { x0: Math.min(inner, inner + cl.side * ww), x1: Math.max(inner, inner + cl.side * ww), y0: min.y + h * st.y0, y1: min.y + h * st.y1 };
  }
  const top = min.y - st.gap;
  return { x0: min.x + w * 0.08, x1: max.x - w * 0.08, y0: top - st.h, y1: top };
}

// 'below': the first flat stretch under the cluster with room for the lens. Scans down the
// cluster's centre line from behind in 1 cm steps; a step in depth (a bumper standing proud of the
// panel above it) starts a new stretch, so a lens never hangs off the edge of one.
function belowRect(r, targets, zFrom) {
  const ray = new THREE.Raycaster(), dir = new THREE.Vector3(0, 0, -1), o = new THREE.Vector3();
  const xs = [r.x0 + 0.1 * (r.x1 - r.x0), (r.x0 + r.x1) / 2, r.x1 - 0.1 * (r.x1 - r.x0)];
  const h = r.y1 - r.y0;
  let runTop = null, lastZ = null;
  for (let y = r.y1; y > r.y1 - 0.45; y -= 0.01) {
    // depth across the lens width: all three hits within 1.5 cm of each other, or it is no seat
    let zMin = Infinity, zMax = -Infinity;
    for (const x of xs) {
      ray.set(o.set(x, y, zFrom), dir);
      const hit = ray.intersectObjects(targets, false)[0];
      const z = hit ? hit.point.z : -Infinity;
      zMin = Math.min(zMin, z); zMax = Math.max(zMax, z);
    }
    const flat = zMax - zMin < 0.015 && zMin > -Infinity;
    if (!flat) runTop = null;
    else if (runTop === null || Math.abs(zMax - lastZ) > 0.015) runTop = y === r.y1 ? y : y - 0.01; // a new stretch (keep 1 cm off its top edge)
    lastZ = zMax;
    if (runTop !== null && runTop - y >= h) return { ...r, y1: runTop, y0: runTop - h };
  }
  return r;
}

// Put a lens on the body surface behind the rectangle: rays from behind at its centre and
// corners; the lens plane faces the centre hit's normal, just proud of the rearmost hit.
function placeLens(body, targets, r, zFrom) {
  const ray = new THREE.Raycaster();
  const dir = new THREE.Vector3(0, 0, -1);
  const pts = [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]];
  let normal = null, front = -Infinity, centre = null;
  for (const [u, v] of pts) {
    const o = new THREE.Vector3(r.x0 + (r.x1 - r.x0) * u, r.y0 + (r.y1 - r.y0) * v, zFrom);
    ray.set(o, dir);
    const hit = ray.intersectObjects(targets, false)[0];
    if (!hit) continue;
    if (!centre) {
      centre = hit.point.clone();
      normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 0, 1);
      if (normal.z < 0.5) normal.set(0, 0, 1);
    }
    front = Math.max(front, hit.point.z);
  }
  if (!centre) return null;
  // the plane through the rearmost hit, along the normal; centred over the rectangle
  const c = new THREE.Vector3((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, front);
  c.addScaledVector(normal, LENS_T / 2 + LENS_OFF);
  return { centre: c, normal };
}

// [daynight] The front lamps of a body: every island of a lamp material whose front sits within
// FRONT_BAND of the frontmost lamp. Returns, per source material, the islands' triangles in body
// space (non-indexed: position, normal, uv when the source has one) pushed HEAD_LENS_OFF out along
// each triangle's normal, and the islands' centres (for the beams' origins).
const FRONT_BAND = 0.45;
function frontLamps(body) {
  body.updateMatrixWorld(true);
  const inv = body.matrixWorld.clone().invert();
  const found = []; // { mat, tris: [{ p: [3 x Vector3], n: Vector3, uv: [3 x Vector2] | null }], box }
  body.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position) return;
    for (let p = o; p && p !== body; p = p.parent) if (!p.visible) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.some(isLampMat)) return;
    const m = o.matrixWorld.clone().premultiply(inv);
    const g = o.geometry, pos = g.attributes.position, uvA = g.attributes.uv, idx = g.index;
    const n = pos.count, key = new Map(), wid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
      let w = key.get(k); if (w === undefined) { w = key.size; key.set(k, w); } wid[i] = w;
    }
    const par = Int32Array.from({ length: key.size }, (_, i) => i);
    const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    const tc = idx ? idx.count : n;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: tc, materialIndex: 0 }];
    const tris = []; // [a, b, c, mat]
    for (const gr of groups) {
      const mat = mats[gr.materialIndex ?? 0] ?? mats[0];
      if (!isLampMat(mat)) continue;
      for (let t = gr.start; t + 2 < gr.start + gr.count; t += 3) {
        const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
        tris.push([a, b, c, mat]);
        for (const v of [b, c]) { const ra = find(wid[a]), rv = find(wid[v]); if (ra !== rv) par[rv] = ra; }
      }
    }
    const isl = new Map(); // root -> { mat, tris, box }
    const v = new THREE.Vector3();
    for (const [a, b, c, mat] of tris) {
      const r = find(wid[a]);
      let I = isl.get(r); if (!I) isl.set(r, (I = { mat, tris: [], box: new THREE.Box3() }));
      const P = [a, b, c].map((i) => v.fromBufferAttribute(pos, i).applyMatrix4(m).clone());
      const nn = new THREE.Vector3().subVectors(P[1], P[0]).cross(new THREE.Vector3().subVectors(P[2], P[0]));
      if (nn.lengthSq() < 1e-14) continue;
      nn.normalize();
      for (const p of P) I.box.expandByPoint(p);
      I.tris.push({ p: P, n: nn, uv: uvA ? [a, b, c].map((i) => new THREE.Vector2(uvA.getX(i), uvA.getY(i))) : null });
    }
    found.push(...[...isl.values()].filter((I) => I.tris.length));
  });
  if (!found.length) return { byMat: new Map(), centres: [] };
  const frontZ = Math.min(...found.map((I) => I.box.min.z));
  const front = found.filter((I) => I.box.min.z < frontZ + FRONT_BAND);
  const byMat = new Map();
  for (const I of front) { let L = byMat.get(I.mat); if (!L) byMat.set(I.mat, (L = [])); L.push(...I.tris); }
  const c = new THREE.Vector3();
  return { byMat, centres: front.map((I) => I.box.getCenter(c).clone()), frontZ };
}
function lensGeometry(tris) {
  const n = tris.length * 3, P = new Float32Array(n * 3), N = new Float32Array(n * 3), hasUv = tris.every((t) => t.uv), U = hasUv ? new Float32Array(n * 2) : null;
  // each corner moves out along the mean normal of every triangle meeting at that point, so corners
  // that were one point stay one point (the lens keeps the lamp's islands: one pane per lamp)
  const key = (p) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
  const avg = new Map();
  for (const t of tris) for (const p of t.p) { const k = key(p); const a = avg.get(k); if (a) a.add(t.n); else avg.set(k, t.n.clone()); }
  for (const a of avg.values()) a.normalize();
  tris.forEach((t, k) => {
    for (let j = 0; j < 3; j++) {
      const o = (k * 3 + j) * 3, p = t.p[j], a = avg.get(key(p));
      P[o] = p.x + a.x * HEAD_LENS_OFF; P[o + 1] = p.y + a.y * HEAD_LENS_OFF; P[o + 2] = p.z + a.z * HEAD_LENS_OFF;
      N[o] = t.n.x; N[o + 1] = t.n.y; N[o + 2] = t.n.z;
      if (U) { U[(k * 3 + j) * 2] = t.uv[j].x; U[(k * 3 + j) * 2 + 1] = t.uv[j].y; }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (U) g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  return g;
}
// a beam slot (body space): origin, unit direction; world / view filled per frame
const beamSlot = () => ({ o: new THREE.Vector3(), d: new THREE.Vector3(0, 0, -1), pos: new THREE.Vector3(), dir: new THREE.Vector3(), i: 0, cosOuter: 0.8, cosInner: 0.9, range: 1 });
const setCone = (s, angle, soft) => { s.cosOuter = Math.cos(angle); s.cosInner = Math.cos(angle * (1 - soft)); };

export class RearLamps {
  // view: the VehicleView (its body already final: glTF swapped in, before BodyDamage is built)
  constructor(view, spec) {
    this.view = view; this.v = view.v; this.spec = spec;
    const body = view.body;
    const L = body.userData.lights || (body.userData.lights = {});
    this.own = []; // materials made here (disposed with the view)
    // glTF TailLight materials: this truck's own copies (the originals are shared by every truck of the rig)
    if (view.tailMats.length) {
      const copies = new Map();
      body.traverse((o) => {
        if (!o.isMesh) return;
        const swap = (m) => { if (!view.tailMats.includes(m)) return m; let c = copies.get(m); if (!c) { c = m.clone(); copies.set(m, c); this.own.push(c); } return c; };
        o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
      });
      view.tailMats.splice(0, view.tailMats.length, ...copies.values());
    }
    this.tailMats = view.tailMats; // glTF TailLight materials (the procedural one is L.tail)
    this.L = L;
    const mat = this.mat = new THREE.MeshStandardMaterial({ color: 0xc4c2bb, emissive: 0xfff2d8, emissiveIntensity: 0, roughness: 0.25, flatShading: true, name: 'ReverseLamp' });
    mat.userData.outlineId = 0; // no outline round a lens a few pixels big
    this.own.push(mat);
    L.reverse = mat; // (src/fx/mud_coat.js keeps userData.lights materials shared: the view drives their glow)
    const width = spec.chassis.size[0];
    const st = { ...REVERSE.default, ...(REVERSE[spec.body] || {}), ...(spec.lamps?.reverse || {}) };
    const clusters = rearClusters(body, width);
    const targets = [];
    body.updateMatrixWorld(true);
    body.traverse((o) => {
      if (!o.isMesh) return;
      for (let p = o; p && p !== body; p = p.parent) if (!p.visible) return;
      targets.push(o);
    });
    this.lenses = [];
    const zFrom = Math.max(...clusters.map((c) => c.box.max.z), 0) + 2;
    for (const cl of clusters) {
      let r = lensRect(cl, st);
      if (st.at === 'below') r = belowRect(r, targets, zFrom);
      const at = placeLens(body, targets, r, zFrom);
      if (!at) continue;
      const lens = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, r.y1 - r.y0, LENS_T), mat);
      lens.name = 'ReverseLamp';
      lens.position.copy(at.centre);
      lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), at.normal);
      lens.userData.side = cl.side; lens.userData.size = [r.x1 - r.x0, r.y1 - r.y0];
      lens.castShadow = false; lens.receiveShadow = false;
      body.add(lens);
      this.lenses.push(lens);
    }
    // the pool of light on the ground behind the truck: a shader lamp slot (no shadow)
    const pool = this.pool = beamSlot();
    pool.range = POOL.distance; setCone(pool, POOL.angle, POOL.penumbra);
    if (this.lenses.length) {
      const y = this.lenses.reduce((a, l) => a + l.position.y, 0) / this.lenses.length;
      const z = Math.max(...this.lenses.map((l) => l.position.z)) + 0.08;
      pool.o.set(0, y, z);
      pool.d.set(0, spec.axleY - spec.tire.radius - y, POOL.reach).normalize();
    }
    this.on = { reverse: false, brake: false, lights: 0 };
    this.buildHead(body, width);
  }

  // [daynight] head lamp lenses and the two beams (see the top of the file)
  buildHead(body, width) {
    const { byMat, centres } = frontLamps(body);
    this.headMats = []; this.headLenses = []; this.headIdle = new Map();
    for (const [src, tris] of byMat) {
      const m = src.clone();
      m.name = 'HeadLamp';
      m.userData = { ...src.userData };
      // off: exactly the lamp's own look; on: the same glow (its emissive map's texel colours, white
      // lamps white and amber corners amber, or its emissive colour) turned up. A lamp with no glow
      // of its own glows in its base colour.
      if (m.emissive.getHex() === 0) { m.emissive.copy(m.color); this.headIdle.set(m, 0); } else this.headIdle.set(m, src.emissiveIntensity);
      m.emissiveIntensity = this.headIdle.get(m);
      this.own.push(m); this.headMats.push(m);
      const lens = new THREE.Mesh(lensGeometry(tris), m);
      lens.name = 'HeadLamp'; lens.castShadow = false; lens.receiveShadow = false;
      body.add(lens);
      this.headLenses.push(lens);
    }
    // (listed in body.userData.lights so src/fx/mud_coat.js keeps them: the view drives their glow)
    this.headMats.forEach((m, k) => { this.L['headLens' + k] = m; });
    // beams: from the left and right front lamps (mirrored if one side has none), a little ahead
    const left = centres.filter((c) => c.x < -0.05), right = centres.filter((c) => c.x > 0.05);
    const mean = (A) => A.reduce((a, c) => a.add(c), new THREE.Vector3()).multiplyScalar(1 / A.length);
    let l = left.length ? mean(left) : null, r = right.length ? mean(right) : null;
    if (!l && !r) { const c = centres.length ? mean(centres) : new THREE.Vector3(0, 0.3, -2); l = c.clone().setX(-width * 0.3); r = c.clone().setX(width * 0.3); }
    if (!l) l = r.clone().setX(-r.x); if (!r) r = l.clone().setX(-l.x);
    const y = (l.y + r.y) / 2, z = Math.min(l.z, r.z) - 0.06;
    this.beams = [beamSlot(), beamSlot()];
    this.beams[0].o.set(l.x, y, z); this.beams[1].o.set(r.x, y, z);
  }

  // [daynight] headlights: 0 off, 1 low, 2 high (the view sets them from input.lights)
  setHead(mode) {
    const lit = this.panes((m) => this.headMats.includes(m));
    const k = lit.total ? lit.intact / lit.total : 1;
    for (const m of this.headMats) m.emissiveIntensity = mode ? (mode === 2 ? HEAD_GLOW.high : HEAD_GLOW.low) : this.headIdle.get(m);
    const B = mode === 2 ? BEAM.high : BEAM.low;
    for (const b of this.beams) {
      b.i = mode && this.headMats.length ? B.i * k : 0;
      b.range = B.range; setCone(b, B.angle, B.soft);
      b.d.set(0, -Math.sin(B.aim), -Math.cos(B.aim));
    }
    this.on.lights = mode;
  }

  // The local truck's shader lamps for this frame, in world space: [left beam, right beam, reverse
  // pool] (each { pos, dir, i, cosOuter, cosInner, range }; i 0 when off). src/daynight/sky.js
  // moves them into view space for the toon shader.
  slots() {
    const M = this.view.body.matrixWorld;
    for (const s of [...this.beams, this.pool]) { s.pos.copy(s.o).applyMatrix4(M); s.dir.copy(s.d).transformDirection(M); }
    return [this.beams[0], this.beams[1], this.pool];
  }

  dispose() { for (const m of this.own) m.dispose(); this.own.length = 0; }

  // Panes of the given materials as the crash damage view sees them: { total, intact }.
  panes(test) {
    let total = 0, intact = 0;
    const meshes = this.view.damage ? this.view.damage.meshes : [];
    for (const r of meshes) {
      if (!r.panes) continue;
      const m = Array.isArray(r.mesh.material) ? r.mesh.material[0] : r.mesh.material;
      if (!test(m)) continue;
      for (const p of r.panes) { total++; if (!p.state) intact++; }
    }
    return { total, intact };
  }

  // input: the driver's controls (null in the garage preview / menu: every lamp off)
  update(input) {
    const d = this.v.dt;
    const reverse = !!input && d.gear < 0 && d.running && !d.dead;
    const brake = !!input && (input.brake > 0.05 || !!input.handbrake);
    if (reverse !== this.on.reverse) {
      this.on.reverse = reverse;
      this.mat.emissiveIntensity = reverse ? REVERSE_ON : 0;
    }
    // the pool follows the lenses that are still whole
    let pool = 0;
    if (reverse && this.lenses.length) {
      const p = this.panes((m) => m === this.mat);
      pool = p.total ? p.intact / p.total : 1;
    }
    this.pool.i = POOL.intensity * pool;
    this.on.brake = brake;
    const lights = input ? input.lights | 0 : 0; // [daynight] 0 off, 1 low, 2 high
    if (lights !== this.on.lights || lights) this.setHead(lights); // (on: re-read each frame, a broken lens dims its beam)
    const k = brake ? TAIL_ON : lights ? TAIL_LIT : TAIL_IDLE;
    if (this.L.tail) this.L.tail.emissiveIntensity = k;
    for (const m of this.tailMats) { if (m.emissive && m.emissive.getHex() === 0) m.emissive.set(0xff1a1a); m.emissiveIntensity = k; }
  }

  // What the lamps show now (tests, screenshots): lamps lit = commanded on and not broken.
  state() {
    const rev = this.panes((m) => m === this.mat);
    const tail = this.panes((m) => m && m.name === 'TailLight');
    return {
      reverse: this.on.reverse && rev.intact > 0, reverseLit: this.on.reverse ? rev.intact : 0, reverseLenses: this.lenses.length,
      brake: this.on.brake && tail.intact > 0, brakeLit: this.on.brake ? tail.intact : 0, tailPanes: tail.total,
      pool: +this.pool.i.toFixed(2),
      lights: this.on.lights, headLenses: this.headLenses.length, beam: +this.beams[0].i.toFixed(2),
      headLit: this.on.lights ? this.panes((m) => this.headMats.includes(m)).intact : 0, headPanes: this.panes((m) => this.headMats.includes(m)).total,
    };
  }
}
