// Another player's truck on screen: the game's own VehicleView (the same procedural / glTF models,
// suspension links and lamps as the local truck) driven by a puppet: body poses rebuilt from the
// interpolated snapshot instead of Rapier bodies. Display only: no collider, no physics cost.
// Built once per player and rig (geometry shared with the art, cloned once like any truck); nothing
// is allocated per frame here. Plus a name tag (a sprite drawn once per name) and, for lines that
// are not our own winch's, a straight rope segment.
//
// Mud: the owner's three coat levels (src/fx/mud_coat.js: body, tyres, dryness) arrive a couple of
// times a second (src/net/room.js p.mud) and are eased towards here. A truck that has never been
// muddy keeps the shared materials; the first mud gives it its own copies of them (as the local truck
// gets, coatMaterials) reading a uniform set of its own, so the same shader and the same object-space
// blotches as on the owner's screen. The copies are disposed with the truck (a player leaving or
// changing rig); textures and geometry stay shared, and the coat's two programs are the local truck's.
import * as THREE from 'three';
import { VehicleView } from '../vehicle_view.js';
import { CrashModel } from '../damage/crash.js';
import { coatMaterials, mudUniforms, mudLine, mudColour } from '../fx/mud_coat.js';

class PBody {
  constructor() { this.t = { x: 0, y: 0, z: 0 }; this.r = { x: 0, y: 0, z: 0, w: 1 }; }
  translation() { return this.t; }
  rotation() { return this.r; }
}
function qmulInto(a, b, out) {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
  const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  out.x = x; out.y = y; out.z = z; out.w = w; return out;
}
function axisQ(ax, ang, out) { const s = Math.sin(ang / 2); out.x = ax === 0 ? s : 0; out.y = ax === 1 ? s : 0; out.z = ax === 2 ? s : 0; out.w = Math.cos(ang / 2); return out; }
function rotInto(q, px, py, pz, out) {
  const { x, y, z, w } = q;
  const ix = w * px + y * pz - z * py, iy = w * py + z * px - x * pz, iz = w * pz + x * py - y * px, iw = -x * px - y * py - z * pz;
  out.x = ix * w + iw * -x + iy * -z - iz * -y; out.y = iy * w + iw * -y + iz * -x - ix * -z; out.z = iz * w + iw * -z + ix * -y - iy * -x;
  return out;
}

// the minimum of the Vehicle interface VehicleView (and its damage / lamp views) reads
class Puppet {
  constructor(spec) {
    this.spec = spec;
    this.chassis = new PBody();
    this.wheels = [0, 1, 2, 3].map(() => new PBody());
    this.knuckles = [0, 1, 2, 3].map(() => new PBody());
    const ind = spec.independent || [false, false];
    this.axles = [0, 1].map((a) => ({ localZ: a === 0 ? -spec.wheelbase / 2 : spec.wheelbase / 2, body: ind[a] ? null : new PBody(), independent: !!ind[a] }));
    this.health = { tire: [1, 1, 1, 1], susp: [1, 1, 1, 1], engine: 1, body: 1 };
    this.broken = [false, false, false, false];
    this.dents = [];
    this.dt = { gear: 0, running: true, dead: false };
    this.crash = new CrashModel(this); // pristine: remote damage is not shared
    this._q = { x: 0, y: 0, z: 0, w: 1 }; this._r = { x: 0, y: 0, z: 0, w: 1 }; this._v = { x: 0, y: 0, z: 0 };
  }
  // pose every body from a sample (src/net/interp.js)
  pose(s) {
    const C = this.chassis, q = s.q;
    C.t.x = s.p.x; C.t.y = s.p.y; C.t.z = s.p.z; C.r.x = q.x; C.r.y = q.y; C.r.z = q.z; C.r.w = q.w;
    for (let i = 0; i < 4; i++) {
      const W = this.wheels[i], K = this.knuckles[i];
      rotInto(q, s.wl[i * 3], s.wl[i * 3 + 1], s.wl[i * 3 + 2], this._v);
      W.t.x = K.t.x = s.p.x + this._v.x; W.t.y = K.t.y = s.p.y + this._v.y; W.t.z = K.t.z = s.p.z + this._v.z;
    }
    for (let a = 0; a < 2; a++) {
      const ax = this.axles[a];
      let parent = C.r;
      if (ax.body) {
        const B = ax.body, w0 = this.wheels[a * 2].t, w1 = this.wheels[a * 2 + 1].t;
        B.t.x = (w0.x + w1.x) / 2; B.t.y = (w0.y + w1.y) / 2; B.t.z = (w0.z + w1.z) / 2;
        qmulInto(q, axisQ(2, s.roll[a], this._q), B.r);
        parent = B.r;
      }
      for (let k = 0; k < 2; k++) {
        const i = a * 2 + k;
        qmulInto(parent, axisQ(1, s.steer[i], this._q), this.knuckles[i].r);
        qmulInto(this.knuckles[i].r, axisQ(0, s.spin[i], this._r), this.wheels[i].r);
      }
    }
  }
}

// name tag: a sprite of fixed screen size, drawn once per name
function tagTexture(name, color) {
  const c = document.createElement('canvas');
  const font = "18px LowRangePixel, 'Segoe UI', sans-serif";
  const g = c.getContext('2d'); g.font = font;
  const w = Math.ceil(g.measureText(name).width) + 16;
  c.width = w; c.height = 28;
  g.font = font; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(42,26,20,0.82)'; g.fillRect(0, 2, w, 24);
  g.fillStyle = color; g.fillRect(0, 24, w, 2);
  g.fillStyle = '#f8e8b8'; g.fillText(name, 8, 15); // textContent-equivalent: canvas text is never parsed as markup
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.SRGBColorSpace;
  return { t, aspect: w / 28 };
}

function putPose(obj, b) { const t = b.t, r = b.r; obj.position.set(t.x, t.y, t.z); obj.quaternion.set(r.x, r.y, r.z, r.w); }
const RIG_NEAR = 20; // m from the camera: inside (and in view), the full suspension rig is drawn and animated
const _sph = new THREE.Sphere(new THREE.Vector3(), 4);
const _m = new THREE.Matrix4();
const MUD_EASE = 0.3; // s: time constant of the eased coat (a wash or respawn fades out in about a second)
// the camera's view volume, into f (once per frame for all remote trucks)
export const newFrustum = () => new THREE.Frustum();
export function viewFrustum(camera, f) { camera.updateMatrixWorld(); _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); return f.setFromProjectionMatrix(_m); }
export const PLAYER_COLORS = ['#ffb347', '#5fd4c4', '#ff7a8a', '#9ad45f', '#b08cff', '#ffd866', '#5fa8ff'];

export class RemoteTruck {
  // scene; spec: the built spec (applyBuild of the peer's rig and look); noOutline(obj)
  constructor(scene, spec, { noOutline = () => {}, color = PLAYER_COLORS[0] } = {}) {
    this.scene = scene; this.spec = spec; this.color = color;
    this.puppet = new Puppet(spec);
    this.view = new VehicleView(scene, this.puppet);
    // lamps: remote trucks show glowing lenses only (brake, reverse, [daynight] headlights). The light
    // pools and beams are shader lamps lit for the local truck alone (src/daynight/sky.js), so a remote
    // truck adds no light.
    this.lamps = { brake: 0, handbrake: false, lights: 0 };
    this.hi = false; // [daynight] high beam, from the peer's hello / info and 'beam' messages (session.js)
    this.tag = null; this.name = '';
    this.tagY = (spec.chassis.size[1] / 2) + 1.9;
    this.noOutline = noOutline;
    this.visible = true;
    // Level of detail: the suspension rig (links, springs, shocks, axle housings, hubs: about 250 small
    // meshes) is drawn only near the camera; further out the truck is its body and wheels. The rig's
    // little parts never cast shadows on a remote truck (the shadow pass would draw them all again).
    const keep = new Set([this.view.body, ...this.view.wheels]);
    this.rig = this.view.root.children.filter((o) => !keep.has(o));
    for (const o of this.rig) o.traverse((m) => { if (m.isMesh) m.castShadow = false; });
    this.near = true;
    this.mud = { b: 0, w: 0, d: 0 }; this.mudTo = { b: 0, w: 0, d: 0 }; // drawn, target
    this.mudU = null; this.mudOwn = [];
  }
  // m: { b, w, d } (src/net/protocol.js checkMud) or null (clean); snap: no easing (a new truck)
  setMud(m, snap = false) {
    const T = this.mudTo;
    T.b = m ? m.b : 0; T.w = m ? m.w : 0; T.d = m ? m.d : 0;
    if (snap) { this.mud.b = T.b; this.mud.w = T.w; this.mud.d = T.d; }
  }
  updateMud(dt) {
    const M = this.mud, T = this.mudTo, k = 1 - Math.exp(-Math.max(0, dt) / MUD_EASE);
    M.b += (T.b - M.b) * k; M.w += (T.w - M.w) * k; M.d += (T.d - M.d) * k;
    if (Math.abs(T.b - M.b) < 0.002) M.b = T.b;
    if (Math.abs(T.w - M.w) < 0.002) M.w = T.w;
    if (Math.abs(T.d - M.d) < 0.002) M.d = T.d;
    if (!this.mudU) {
      if (M.b <= 0 && M.w <= 0) return; // clean so far: shared materials, nothing to do
      this.mudU = mudUniforms();
      mudLine(this.spec, this.mudU.uMudLine.value);
      coatMaterials(this.view, this.mudOwn, this.mudU);
    }
    const U = this.mudU, body = this.view.body;
    U.uMudBody.value = M.b; U.uMudTyre.value = M.w;
    mudColour(M.d, U.uMudCol.value);
    // world -> chassis from the pose just set (the root stays at the origin)
    if (this.visible) U.uMudInv.value.compose(body.position, body.quaternion, body.scale).invert();
  }
  setName(name) {
    if (name === this.name) return;
    this.name = name;
    if (this.tag) { this.scene.remove(this.tag); this.tag.material.map.dispose(); this.tag.material.dispose(); }
    const { t, aspect } = tagTexture(name, this.color);
    const m = new THREE.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true, fog: false });
    this.tag = new THREE.Sprite(m);
    this.tag.scale.set(0.034 * aspect, 0.034, 1);
    this.tag.renderOrder = 10;
    this.noOutline(this.tag);
    this.scene.add(this.tag);
  }
  setVisible(v) {
    if (v === this.visible) return;
    this.visible = v; this.view.root.visible = v; if (this.tag) this.tag.visible = v;
  }
  // s: a sample; camera for the tag fade
  // frustum: the camera's view volume this frame (a truck outside it gets no rig update)
  // dt: s since the last frame (for the eased mud)
  update(s, camera, frustum = null, dt = 0) {
    this.puppet.pose(s);
    const d = this.puppet.dt;
    d.gear = s.flags & 2 ? -1 : 0; d.running = !!(s.flags & 4);
    this.lamps.brake = s.flags & 1 ? 1 : 0;
    this.lamps.lights = s.flags & 64 ? (this.hi ? 2 : 1) : 0; // [daynight] F.LIGHTS on / off; low or high from this.hi
    const cp = camera?.position;
    const dist = cp ? Math.hypot(cp.x - s.p.x, cp.y - s.p.y, cp.z - s.p.z) : 0;
    _sph.center.set(s.p.x, s.p.y, s.p.z);
    const near = dist < RIG_NEAR && (!frustum || frustum.intersectsSphere(_sph));
    if (near !== this.near) { this.near = near; for (const o of this.rig) o.visible = near; }
    if (near) this.view.update(this.lamps);
    else {
      // far: body and wheels only (what VehicleView.update would place for them), lamps
      const v = this.view, P = this.puppet;
      putPose(v.body, P.chassis); for (let i = 0; i < 4; i++) putPose(v.wheels[i], P.wheels[i]);
      v.lamps.update(this.lamps);
    }
    this.updateMud(dt);
    if (this.tag) {
      this.tag.position.set(s.p.x, s.p.y + this.tagY, s.p.z);
      this.tag.visible = this.visible && dist < 220;
      this.tag.material.opacity = dist > 140 ? Math.max(0, 1 - (dist - 140) / 80) : 1;
    }
  }
  dispose() {
    this.view.dispose();
    for (const m of this.mudOwn) m.dispose(); // (the shared originals are left alone)
    this.mudOwn.length = 0; this.mudU = null;
    if (this.tag) { this.scene.remove(this.tag); this.tag.material.map.dispose(); this.tag.material.dispose(); this.tag = null; }
  }
}

// a winch line between two points that is not the local winch's (another player's line): one thin box
export class RopeLine {
  constructor(scene, noOutline = () => {}) {
    this.scene = scene;
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 1), new THREE.MeshStandardMaterial({ color: 0xb0503a, roughness: 1, metalness: 0 }));
    this.mesh.visible = false; this.mesh.frustumCulled = false;
    noOutline(this.mesh);
    scene.add(this.mesh);
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._z = new THREE.Vector3(0, 0, 1);
  }
  set(a, b) {
    if (!a || !b) { this.mesh.visible = false; return; }
    this._a.set(a.x, a.y, a.z); this._b.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const L = this._b.length();
    if (L < 0.05 || L > 80) { this.mesh.visible = false; return; }
    this.mesh.position.copy(this._a).addScaledVector(this._b, 0.5);
    this.mesh.quaternion.setFromUnitVectors(this._z, this._b.divideScalar(L));
    this.mesh.scale.set(1, 1, L);
    this.mesh.visible = true;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
