// Brimfrost Valley (src/maps/snow.js): the snow map's own set dressing, sky and light, snow caps
// on the rocks, the ice glaze on the glazed rocks, tyre tracks in the snow and falling snow.
// main.js builds it instead of the generic dressing (src/art/dressing.js: meadow trees, flowering
// bushes and grass tufts don't belong here), through MAP_VIEWS.
//
// Cost: the dressing is instanced in spatial chunks like the desert's; the tracks are one ring
// buffer (one draw, src/desert/sandmarks.js); the falling snow is one Points draw whose flakes
// move in the vertex shader (no per-frame CPU work but one uniform); the glaze is one merged mesh.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAP, SIZE, RES, GRID, MAT, ROADS, TRAILS, TRAILHEAD, heightAt, visualHeightAt, materialAt, pathPoint } from '../terrain.js';
import { rng, instance, pebbleTemplate } from '../art/props.js';
import { gridClearance } from '../art/dressing.js';
import { cullBeyond, noOutline } from '../gfx/pipeline.js';
import { rockMaterial } from '../gfx/terrain_look.js';
import { RAMP } from '../gfx/palette.js';
import { coatLook } from '../fx/mud_coat.js';
import { DUST_KEY } from '../gfx/toon.js'; // the day / night tint the particles use (src/daynight/sky.js)
import { SandMarks } from '../desert/sandmarks.js';
import * as P from './props.js';

// Map view hooks (main.js): buildDressing(trees, { scene, camera, sun }) returns the 'dressing'
// root (it also sets the sky, haze and light); update(camera, t, car, dt) each frame; clear() on
// a fresh attempt (start, restart, teleport): the tracks go
let view = null;
export function buildDressing(trees, { scene, camera, sun }) { view = buildSnowView({ scene, camera, trees, sun }); return view.dressing; }
export function update(camera, t, car, dt) { view?.update(camera, car, dt); }
export function clear() { view?.clearMarks(); }

// [snow] sky, haze and light from MAP.ATMOS (src/maps/snow.js), in one place: the day/night cycle
// can take this over
export function applyAtmosphere({ scene, camera, sun }, A = MAP.ATMOS) {
  if (scene.fog) { scene.fog.near = A.fog[0]; scene.fog.far = A.fog[1]; scene.fog.color.set(A.haze); }
  camera.far = A.far; camera.updateProjectionMatrix();
  if (sun) { sun.color.set(A.sun); sun.intensity *= A.sunK; }
  scene.traverse((o) => { if (o.isHemisphereLight) { o.color.set(A.sky); o.groundColor.set(A.bounce); } });
}

export function buildSnowView({ scene, camera, trees, sun }) {
  applyAtmosphere({ scene, camera, sun });
  // caked snow on the truck instead of mud (src/fx/mud_coat.js): white, going a little grey with age
  coatLook(RAMP.snow[1], RAMP.snow[3]);
  snowCaps();

  const root = new THREE.Group(); root.name = 'dressing';
  const R = rng(7171);
  const lim = SIZE / 2 - 30;
  const clear = gridClearance({ size: SIZE, res: RES, path: GRID.path }, TRAILHEAD);
  const H = (x, z) => visualHeightAt(x, z);
  const slope = (x, z) => Math.hypot(heightAt(x + 1.5, z) - heightAt(x - 1.5, z), heightAt(x, z + 1.5) - heightAt(x, z - 1.5)) / 3;
  const scatter = (n, test, tries = 12) => {
    const out = [];
    for (let k = 0; k < n * tries && out.length < n; k++) {
      const x = (R() * 2 - 1) * lim, z = (R() * 2 - 1) * lim;
      if (test(x, z)) out.push({ x, z });
    }
    return out;
  };

  // ---- trees on their colliders (the trunk base sits on the firm ground, under the snow) ----
  const kinds = { fir: P.firTemplates(), spruce: P.spruceTemplates(), snag: P.snagTemplates() };
  const byKind = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.map(() => [])]));
  trees.forEach((t, i) => { const L = byKind[t.kind] || byKind.fir; L[i % L.length].push({ x: t.x, y: t.y - 0.1, z: t.z, ry: R() * 6.28, s: t.s }); });
  for (const k of Object.keys(kinds)) kinds[k].forEach((tpl, v) => root.add(instance(tpl, byKind[k][v], { name: 'plants' })));

  // ---- small things: snowy bushes poking out, snow mounds, stones by the roads ----
  const shrubV = [0, 1].map((v) => P.shrubTemplate(v)), shrubs = shrubV.map(() => []);
  scatter(1400, (x, z) => materialAt(x, z) === MAT.SNOW && slope(x, z) < 0.45 && clear(x, z, 1.6)).forEach((p, i) => shrubs[i % 2].push({ x: p.x, y: H(p.x, p.z) - 0.15, z: p.z, ry: R() * 6.28, s: 0.6 + R() * 0.8 }));
  shrubV.forEach((tpl, v) => root.add(instance(tpl, shrubs[v], { name: 'bushes' })));
  const moundV = [0, 1].map((v) => P.moundTemplate(v)), mounds = moundV.map(() => []);
  scatter(500, (x, z) => materialAt(x, z) === MAT.SNOW && slope(x, z) < 0.3 && clear(x, z, 3)).forEach((p, i) => mounds[i % 2].push({ x: p.x, y: H(p.x, p.z) - 0.12, z: p.z, ry: R() * 6.28, s: 0.6 + R() * 0.9 }));
  moundV.forEach((tpl, v) => root.add(instance(tpl, mounds[v], { name: 'tufts', shadows: false })));
  const stoneV = [0, 1, 2].map((v) => pebbleTemplate(v)), stones = stoneV.map(() => []);
  for (let k = 0; k < 500; k++) {
    const p = ROADS[Math.floor(R() * ROADS.length)], s = R() * p.length, q = pathPoint(p, s);
    const lat = (R() < 0.5 ? -1 : 1) * (p.width / 2 + 3 + R() * 8), x = q.x - q.tz * lat, z = q.z + q.tx * lat;
    if (materialAt(x, z) !== MAT.SNOW || !clear(x, z, 0.6)) continue;
    stones[k % 3].push({ x, y: H(x, z) - 0.06, z, ry: R() * 6.28, s: (0.2 + R() * 0.2) / 0.7, color: [0xffffff, 0xe6e8ee, 0xd6dae2][k % 3] });
  }
  stoneV.forEach((tpl, v) => root.add(instance(tpl, stones[v], { name: 'stones' })));

  // ---- the lodge and cabins (Brimfrost Lodge), signs ----
  root.add(P.lodge({ heightAt: H }));
  root.add(P.roadSigns({ clear }));
  root.add(glaze());

  calmDistant(root);

  // ---- tyre tracks in the snow (one draw); falling snow (one draw) ----
  const marks = new SandMarks(scene, { mat: MAT.SNOW, color: 0x7a8aa3, life: 600, alpha: 0.26, keep: 0.4, name: 'snow-marks' });
  const fall = MAP.ATMOS.snowfall ? snowfall(scene) : null;
  return {
    dressing: root,
    update(cam, car, dt) { marks.update(car, dt); fall?.update(cam, dt); },
    clearMarks() { marks.clear(); },
  };
}

// Snow caps on the rocks: the shared rock material (gfx/terrain_look.js) gets, on this map only,
// a snow layer on its upward faces, with a pixel-stepped ragged edge. Applied before the first frame
// compiles it; a cache key of its own so it never shares a program with the other maps' rock.
function snowCaps() {
  const m = rockMaterial(), prev = m.onBeforeCompile, col = new THREE.Color(RAMP.snow[1]);
  m.onBeforeCompile = (shader, r) => {
    prev.call(m, shader, r);
    shader.uniforms.uCapCol = { value: col };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCapCol;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `{
        float jag = pxNoise(floor(vWPos.xz * 8.0) * 0.37) - 0.5;
        float cap = step(0.62, vWNrm.y + jag * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, uCapCol, cap);
      }
      #include <emissivemap_fragment>`);
  };
  m.customProgramCacheKey = () => 'pixel_rock_snow';
  m.needsUpdate = true;
}

// The glazed rocks (rock.ice on the crawls) get a thin clear-ice shell: their hulls a few cm
// larger, glossy blue-white, merged into one mesh (one draw), no shadow of its own.
function glaze() {
  const geos = [];
  for (const r of MAP.builtRocks?.() || []) {
    if (!r.ice) continue;
    const pts = [];
    let cx = 0, cy = 0, cz = 0; const n = r.pts.length / 3;
    for (let i = 0; i < r.pts.length; i += 3) { cx += r.pts[i] / n; cy += r.pts[i + 1] / n; cz += r.pts[i + 2] / n; }
    for (let i = 0; i < r.pts.length; i += 3) {
      const dx = r.pts[i] - cx, dy = r.pts[i + 1] - cy, dz = r.pts[i + 2] - cz, L = Math.hypot(dx, dy, dz) || 1, k = 1 + 0.035 / L;
      pts.push(new THREE.Vector3(cx + dx * k, cy + dy * k, cz + dz * k));
    }
    let g; try { g = new ConvexGeometry(pts); } catch { continue; }
    g.rotateY(r.rotY); g.translate(r.x, r.y, r.z);
    g.deleteAttribute('uv');
    geos.push(g);
  }
  const grp = new THREE.Group(); grp.name = 'glaze';
  if (!geos.length) return grp;
  const mat = new THREE.MeshStandardMaterial({ color: 0xcfe8f5, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.55, depthWrite: false });
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.receiveShadow = true; mesh.name = 'ice-glaze';
  noOutline(mesh);
  grp.add(mesh);
  return grp;
}

// Falling snow: N flakes in a box that travels with the camera; each flake's position is a
// function of time in the vertex shader (fall, a little drift and sway, wrapped round the box),
// so the CPU only sets two uniforms a frame. One draw, depth-tested, no outline.
const FLAKES = 2600, BOX = 60;
function snowfall(scene) {
  const pos = new Float32Array(FLAKES * 3), seed = new Float32Array(FLAKES);
  const R = rng(4242);
  for (let i = 0; i < FLAKES; i++) { pos[i * 3] = R() * BOX; pos[i * 3 + 1] = R() * BOX; pos[i * 3 + 2] = R() * BOX; seed[i] = R(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const u = { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uH: { value: 720 }, uDustKey: DUST_KEY }; // flakes darken at night like the tyre puffs
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, fog: false,
    vertexShader: /* glsl */ `
      uniform float uT; uniform vec3 uCam; uniform float uH;
      attribute float seed;
      varying float vA;
      void main() {
        float B = ${BOX.toFixed(1)};
        vec3 p = position;
        p.y -= uT * (0.9 + seed * 0.7);                    // falling, 0.9-1.6 m/s
        p.x += uT * 0.35 + sin(uT * 0.8 + seed * 40.0) * 0.4; // a light breeze and a sway
        p.z += sin(uT * 0.6 + seed * 70.0) * 0.4;
        // wrap round a box centred on the camera
        p = mod(p - uCam + B * 0.5, B) + uCam - B * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        vA = smoothstep(1.0, 3.0, d) * (1.0 - smoothstep(B * 0.3, B * 0.5, d));
        gl_PointSize = max(1.0, (0.045 + 0.03 * seed) * projectionMatrix[1][1] * uH * 0.5 / max(d, 0.5)); // flake 4.5-7.5 cm
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uDustKey;
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        if (max(abs(q.x), abs(q.y)) > 0.5) discard; // square flakes: pixel art
        gl_FragColor = vec4(vec3(0.96, 0.97, 1.0) * uDustKey, 0.85 * vA);
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.name = 'snowfall'; pts.renderOrder = 5;
  noOutline(pts);
  // the target's height in pixels (the pixel pipeline may draw into a smaller target)
  const sz = new THREE.Vector2();
  pts.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); u.uH.value = rt ? rt.height : renderer.getDrawingBufferSize(sz).y; };
  scene.add(pts);
  let t = 0;
  return {
    update(cam, dt) {
      t += Math.min(dt, 0.1);
      u.uT.value = t % 3600; u.uCam.value.copy(cam.position);
    },
  };
}

// Small scatter fades out and is culled with distance by its size (as the desert does)
function calmDistant(root) {
  const clones = new Map();
  root.traverse((o) => {
    if (!o.isInstancedMesh || !o.parent || !['bushes', 'tufts', 'stones'].includes(o.parent.name)) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const S = 2 * o.geometry.boundingSphere.radius, fade = [90 * S, 150 * S];
    const key = `${o.material.uuid}|${S.toFixed(2)}`;
    if (!clones.has(key)) { const m = o.material.clone(); m.userData.fade = fade; clones.set(key, m); }
    o.material = clones.get(key);
    cullBeyond(o, fade[1]);
  });
}
