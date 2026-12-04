// The time of day on the scene (browser side of src/daynight/). One hour value (store.js clock)
// drives what each map already had: the pixel pipeline's stepped sky bands, the fog colour, the toon
// bands' light (gfx/toon.js setToonLook: key colour and shadow contrast), the key light's direction
// (the shadow-casting DirectionalLight, sun by day, moon by night), the distant backdrop's colour, the
// particles' tint, world emissive (signs), plus stars and a moon in the sky and the local truck's
// headlights as shader lamps. Nothing is rebuilt: every frame only writes uniforms and colours, and
// no light is added or removed, so no shader ever recompiles while driving.
//
//   const dn = new DayNight({ scene, sun, sunDir: SUN_DIR, pipeline: pixels, camera, mapId, map });
//   dn.frame(dt, running)       // once a frame (advances the clock while running, aims the key light)
//   dn.lampsFrom = () => view?.lamps   // whose shader lamps to light (the local truck's)
// The pipeline calls dn.apply(camera) itself just before it draws (pipeline.beforeRender).
import * as THREE from 'three';
import { paletteFor, sample, lightDir, moonDir, darkness, fmtClock } from './clock.js';
import { clock, tickSave } from './store.js';
import { setToonLook, DUST_KEY } from '../gfx/toon.js';

const _lp = [0, 0, 0], _md = [0, 0, 0];

export class DayNight {
  constructor({ scene, sun, sunDir, pipeline, camera, mapId, map = null }) {
    this.scene = scene; this.sun = sun; this.sunDir = sunDir; this.pipeline = pipeline; this.camera = camera;
    this.palette = paletteFor(mapId, map);
    this.look = sample(this.palette, clock.hour);
    this.lampsFrom = () => null;
    // the distant ranges: unlit flat colours, scaled by the palette's `hills`
    this.hills = [];
    scene.traverse((o) => {
      if (o.name !== 'backdrop') return;
      o.traverse((m) => { if (m.isMesh && m.material?.color) this.hills.push({ m: m.material, base: m.material.color.clone() }); });
    });
    // the scene's real lights: the toon bands ignore their brightness (toon.js), but the few materials
    // that are not toon-shaded (the island's water) are lit by them, so they dim with the key too
    this.lights = [];
    scene.traverse((o) => {
      if (o.isHemisphereLight) this.lights.push({ c: o.color, base: o.color.clone() }, { c: o.groundColor, base: o.groundColor.clone() });
      else if (o === sun) this.lights.push({ c: o.color, base: o.color.clone() });
    });
    this.sky = pipeline.post.uniforms.uSky.value;
    this.view = [0, 1, 2].map(() => ({ pos: new THREE.Vector3(), dir: new THREE.Vector3(), i: 0, cosOuter: 0, cosInner: 0, range: 1 }));
    pipeline.beforeRender = (cam) => this.apply(cam);
    this.frame(0, false);
  }

  get hour() { return clock.hour; }
  get clockText() { return fmtClock(clock.hour); }
  get dark() { return darkness(this.look); } // 0 day .. 1 night

  // dt: real seconds; running: the clock moves (driving, not paused)
  frame(dt, running) {
    if (running) { clock.advance(dt); tickSave(dt); }
    const L = sample(this.palette, clock.hour, this.look);
    lightDir(clock.hour, _lp);
    this.sunDir.set(_lp[0], _lp[1], _lp[2]); // main.js places the sun (and its shadow camera) along this
    const fog = this.scene.fog;
    if (fog) fog.color.setRGB(L.fog[0], L.fog[1], L.fog[2], THREE.SRGBColorSpace);
    if (this.scene.background?.isColor) this.scene.background.setRGB(L.sky[3][0], L.sky[3][1], L.sky[3][2], THREE.SRGBColorSpace);
    for (let i = 0; i < 5; i++) this.sky[i].setRGB(L.sky[i][0], L.sky[i][1], L.sky[i][2], THREE.SRGBColorSpace);
    // (hills and dust are seen-brightness multipliers, like the key: to linear)
    const hr = L.hills[0] ** 2.2, hg = L.hills[1] ** 2.2, hb = L.hills[2] ** 2.2;
    for (const h of this.hills) h.m.color.setRGB(h.base.r * hr, h.base.g * hg, h.base.b * hb);
    const kr = L.key[0] ** 2.2, kg = L.key[1] ** 2.2, kb = L.key[2] ** 2.2;
    for (const l of this.lights) l.c.setRGB(l.base.r * kr, l.base.g * kg, l.base.b * kb);
    DUST_KEY.value.setRGB(L.dust[0] ** 2.2, L.dust[1] ** 2.2, L.dust[2] ** 2.2);
    return L;
  }

  // just before the pipeline draws the scene: toon look, shader lamps (view space), stars and moon
  apply(camera) {
    const L = this.look;
    camera.updateMatrixWorld();
    const inv = camera.matrixWorldInverse;
    const lamps = this.lampsFrom();
    let views = null;
    if (lamps) {
      const S = lamps.slots();
      views = this.view;
      for (let i = 0; i < 3; i++) {
        const s = S[i], v = views[i];
        v.i = s ? s.i : 0;
        if (!v.i) continue;
        v.pos.copy(s.pos).applyMatrix4(inv); v.dir.copy(s.dir).transformDirection(inv);
        v.cosOuter = s.cosOuter; v.cosInner = s.cosInner; v.range = s.range;
      }
    }
    setToonLook(L, views);
    const u = this.pipeline.post.uniforms;
    moonDir(clock.hour, _md);
    u.uMoonDir.value.set(_md[0], _md[1], _md[2]);
    const fovY = THREE.MathUtils.degToRad(camera.fov || 60);
    u.uNight.value.set(L.stars, _md[1] > 0 ? Math.min(1, L.stars * 1.2) : 0, Math.max(100, (this.pipeline.h || 720) / fovY), 0);
  }
}
