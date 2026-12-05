// Trail markers in the world: one kind per trail, the trail's rating on a post either side of the
// corridor (green circle, blue square, black diamond, double black two diamonds, triple black three
// smaller diamonds in a row, each on a cream
// rim so the black ones read against rock and shade). Where they stand: src/trail_marks.js.
// Instanced: one mesh for every post on the map, one per rating for the plates and one per shape
// for the rims, whatever the number of trails. Visual only (no colliders), like every marker post.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DIFF } from '../maps/common.js';
import { allMarkerSpots, rockClear } from '../trail_marks.js';

const POST_H = 1.3, PLATE = 0.24; // plate "radius" (m): the symbol is about 0.45 m across (two diamonds 0.9 m, three 1.15 m)
const RIM = 1.22;                  // rim: the symbol's shape grown by this
const COLOR = { green: DIFF.green.hex, blue: DIFF.blue.hex, black: 0x1a1a1a, dblack: 0x1a1a1a, tblack: 0x1a1a1a };
const RIM_COLOR = 0xf4ead2, POST_COLOR = 0x6b5a44;

// the symbol's outline in the plate's plane (x across, y up), r = its half size
function shapeGeo(diff, r) {
  if (diff === 'green') return new THREE.CircleGeometry(r * 0.92, 20);
  if (diff === 'blue') return new THREE.PlaneGeometry(r * 1.6, r * 1.6);
  const dia = (ox, k = 1) => { const g = new THREE.PlaneGeometry(r * 1.42 * k, r * 1.42 * k); g.rotateZ(Math.PI / 4); g.translate(ox, 0, 0); return g; };
  if (diff === 'black') return dia(0);
  if (diff === 'tblack') return mergeGeometries([dia(-r * 1.6, 0.8), dia(0, 0.8), dia(r * 1.6, 0.8)]); // (about 1.15 m across)
  return mergeGeometries([dia(-r * 0.98), dia(r * 0.98)]);
}
// both faces of a plate: the symbol a hair in front of the rim on each side
function plateGeo(diff, r, z) {
  const a = shapeGeo(diff, r); a.translate(0, 0, z);
  const b = shapeGeo(diff, r); b.rotateY(Math.PI); b.translate(0, 0, -z);
  return mergeGeometries([a, b]);
}

// paths: the rated trails / courses to mark (each with pts, length, diff and a width); roads: paths
// markers must keep off; heightAt(x, z): the ground the posts stand on; skip(x, z) / skipS(t, s): spots
// / stations to leave out (src/trail_marks.js markerSpots); rocks: the map's fixed rocks, so no post
// stands inside one (a spot in a rock moves out from the corridor or along the trail)
export function buildTrailMarkers({ paths, roads = [], heightAt, skip = null, skipS = null, spots = null, rocks = null }) {
  const root = new THREE.Group(); root.name = 'trail-markers';
  const clear = rocks ? rockClear(rocks, heightAt) : null;
  const per = spots ?? allMarkerSpots(paths.filter((t) => DIFF[t.diff]), { roads, skip, skipS, clear });
  const byDiff = {};
  for (const { t, spots: S } of per) for (const sp of S) (byDiff[t.diff] ||= []).push(sp);
  const all = Object.values(byDiff).flat();
  if (!all.length) return root;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
  const place = (sp, y) => { q.setFromAxisAngle(up, sp.yaw); return m4.compose(v.set(sp.x, y, sp.z), q, one); };
  const ground = (sp) => heightAt(sp.x, sp.z);
  // posts: every marker on the map in one mesh
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, POST_H + 0.2, 0.11), new THREE.MeshStandardMaterial({ color: POST_COLOR, flatShading: true }), all.length);
  all.forEach((sp, i) => posts.setMatrixAt(i, place(sp, ground(sp) + (POST_H + 0.2) / 2 - 0.2)));
  posts.castShadow = true; posts.name = 'marker-posts';
  root.add(posts);
  // rims by shape (black, double and triple black share none: one, two or three diamonds) and plates by rating
  for (const [diff, list] of Object.entries(byDiff)) {
    const y = (sp) => ground(sp) + POST_H + PLATE * 0.95;
    const rim = new THREE.InstancedMesh(plateGeo(diff, PLATE * RIM, 0), new THREE.MeshStandardMaterial({ color: RIM_COLOR, side: THREE.DoubleSide }), list.length);
    const sym = new THREE.InstancedMesh(plateGeo(diff, PLATE, 0.012), new THREE.MeshStandardMaterial({ color: COLOR[diff], emissive: COLOR[diff], emissiveIntensity: COLOR[diff] === 0x1a1a1a ? 0 : 0.12 }), list.length);
    list.forEach((sp, i) => { const M = place(sp, y(sp)); rim.setMatrixAt(i, M); sym.setMatrixAt(i, M); });
    rim.name = `marker-rim-${diff}`; sym.name = `marker-${diff}`;
    rim.userData.diff = sym.userData.diff = diff;
    root.add(rim, sym);
  }
  root.userData.count = all.length;
  return root;
}
