// Page-side helpers for test/readmeshots.mjs (installed with page.addInitScript before the game loads).
// Nothing here changes the game: it poses the truck through the same calls the other screenshot
// scripts use (car.reset, the chase camera's state), adds display-only copies of a settled truck
// (the multiplayer RemoteTruck view, posed from the real truck's bodies) and, for a free camera,
// places the camera just before the pixel pipeline draws the frame.
export function installReadmeHelpers() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rs = {
    cam: null,     // { pos: [x, y, z], look: [x, y, z], fov } or null (the game's own camera)
    frozen: [],
    sleep,
    async T() { return import('/src/terrain.js'); },
    hud(show) {
      for (const id of ['hud', 'help']) { const el = document.getElementById(id); if (el) el.style.visibility = show ? '' : 'hidden'; }
    },
    // the free camera: wrap the pipeline's render once
    hookCamera() {
      const px = window.__game.gfx.pixels;
      if (px.__rsHooked) return;
      const orig = px.render;
      px.render = function (scene, camera, sun) {
        const c = rs.cam;
        if (c) {
          camera.position.set(...c.pos);
          camera.lookAt(...c.look);
          if (c.fov && camera.fov !== c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
          camera.updateMatrixWorld();
        }
        return orig.call(this, scene, camera, sun);
      };
      px.__rsHooked = true;
    },
    setCam(c) {
      rs.hookCamera();
      const camera = window.__game.gfx.camera;
      if (!c && rs.baseFov) { camera.fov = rs.baseFov; camera.updateProjectionMatrix(); }
      if (c && !rs.baseFov) rs.baseFov = camera.fov;
      rs.cam = c;
    },
    // a free camera round the truck: az (rad) from straight ahead of it (positive: to its right), el (rad)
    // above level, dist (m), aimed at the truck's middle raised by up (m) and moved along its nose by ahead (m)
    async orbit(az, el, dist, { up = 0.6, ahead = 0, side = 0, fov = 40, minClear = 0.5 } = {}) {
      const T = await rs.T(), c = window.__game.car, p = c.chassis.translation(), q = c.chassis.rotation();
      // the truck's heading on the ground (its nose is -z in its own frame)
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
      const n = Math.hypot(fx, fz) || 1, f = [fx / n, fz / n], r = [-f[1], f[0]];
      const tx = p.x + f[0] * ahead + r[0] * side, tz = p.z + f[1] * ahead + r[1] * side, ty = p.y + up;
      const dx = f[0] * Math.cos(az) + r[0] * Math.sin(az), dz = f[1] * Math.cos(az) + r[1] * Math.sin(az);
      const cx = tx + dx * dist * Math.cos(el), cz = tz + dz * dist * Math.cos(el);
      const cy = Math.max(ty + dist * Math.sin(el), T.heightAt(cx, cz) + minClear);
      rs.setCam({ pos: [cx, cy, cz], look: [tx, ty, tz], fov });
      return { cam: [cx, cy, cz], look: [tx, ty, tz] };
    },
    // the chase camera's orbit (yaw relative to the truck's heading, pitch, distance), held there
    chase(yaw, pitch, dist) {
      const cs = window.__game.cam;
      cs.mode = 0; cs.yaw = yaw; cs.pitch = pitch; cs.dist = dist; cs.lastDrag = 1e9;
    },
    // a point on a trail or a course (by name): s along it, lat to the right of travel
    async along(name, s, lat = 0) {
      const T = await rs.T();
      const path = [...T.TRAILS, ...T.COURSES, ...(T.ROADS || []), T.TRACK].find((t) => t && t.name === name);
      if (!path) throw new Error('no path ' + name);
      const p = T.pathPoint(path, s);
      return { x: p.x - p.tz * lat, z: p.z + p.tx * lat, yaw: Math.atan2(-p.tx, -p.tz), tx: p.tx, tz: p.tz, h: T.heightAt(p.x - p.tz * lat, p.z + p.tx * lat) };
    },
    async pieces(name) {
      const T = await rs.T();
      const path = [...T.TRAILS, ...T.COURSES].find((t) => t.name === name);
      return (path.pieceList || path.cruxes || []).map((p) => ({ name: p.name, s0: p.s0, s1: p.s1 }));
    },
    // put the truck down at (x, z) facing yaw, let it settle with the parking brake on
    async place(x, z, yaw, { lift = 0.6, settle = 3000 } = {}) {
      const T = await rs.T(), c = window.__game.car;
      c.reset({ x, y: T.surfaceAt(x, z) + c.spec.tire.radius - c.spec.axleY + lift, z }, yaw);
      await sleep(settle);
      const p = c.chassis.translation();
      return { x: p.x, y: p.y, z: p.z, ground: T.heightAt(p.x, p.z), up: c.upsideDown ? !c.upsideDown() : true, speed: Math.abs(c.speed()) };
    },
    // how the truck sits now: cross-axle twist (m: front wheels' height difference against the rear's,
    // in the chassis frame), chassis roll and pitch (deg), speed
    measure() {
      const c = window.__game.car, P = c.chassis.translation(), q = c.chassis.rotation();
      const inv = { x: -q.x, y: -q.y, z: -q.z, w: q.w };
      const rot = (v, r) => { // v by quaternion r
        const ix = r.w * v.x + r.y * v.z - r.z * v.y, iy = r.w * v.y + r.z * v.x - r.x * v.z, iz = r.w * v.z + r.x * v.y - r.y * v.x, iw = -r.x * v.x - r.y * v.y - r.z * v.z;
        return { x: ix * r.w + iw * -r.x + iy * -r.z - iz * -r.y, y: iy * r.w + iw * -r.y + iz * -r.x - ix * -r.z, z: iz * r.w + iw * -r.z + ix * -r.y - iy * -r.x };
      };
      const ly = c.wheels.map((w) => { const t = w.translation(); return rot({ x: t.x - P.x, y: t.y - P.y, z: t.z - P.z }, inv).y; });
      const up = rot({ x: 0, y: 1, z: 0 }, q), fwd = rot({ x: 0, y: 0, z: -1 }, q);
      return {
        twist: Math.abs((ly[0] - ly[1]) - (ly[2] - ly[3])), droop: Math.max(...ly) - Math.min(...ly),
        roll: Math.asin(Math.max(-1, Math.min(1, rot({ x: 1, y: 0, z: 0 }, q).y))) * 57.3, pitch: Math.asin(Math.max(-1, Math.min(1, fwd.y))) * 57.3,
        upright: up.y > 0.5, speed: Math.abs(c.speed()), x: P.x, y: P.y, z: P.z,
      };
    },
    // try n spots along a trail between s0 and s1 (on its scout / easy line when it has one, plus lat),
    // settle the truck on each and keep the one where it is most twisted (upright, at rest, not too
    // steep); the truck is left there
    async bestTwist(name, s0, s1, n = 10, { lat = 0, maxRoll = 24, maxPitch = 26, settle = 2600, yawOff = 0 } = {}) {
      const T = await rs.T();
      const path = [...T.TRAILS, ...T.COURSES].find((t) => t.name === name);
      const tries = [];
      for (let k = 0; k < n; k++) {
        const s = s0 + (s1 - s0) * (n === 1 ? 0.5 : k / (n - 1));
        const l = (path.wayAt ? path.wayAt(0, s) : path.lineAt ? path.lineAt('mid', s) : 0) + lat;
        const a = await rs.along(name, s, l);
        await rs.place(a.x, a.z, a.yaw + yawOff, { settle });
        const m = rs.measure();
        const ok = m.upright && Math.abs(m.roll) < maxRoll && Math.abs(m.pitch) < maxPitch && m.speed < 0.05;
        tries.push({ s, l, yaw: a.yaw + yawOff, ok, ...m });
      }
      const good = tries.filter((t) => t.ok).sort((a, b) => b.twist - a.twist);
      const best = good[0] || tries[0];
      const a = await rs.along(name, best.s, best.l);
      await rs.place(a.x, a.z, best.yaw, { settle });
      return { best, now: rs.measure(), tries: tries.map((t) => `${t.s.toFixed(0)}:${t.twist.toFixed(2)}${t.ok ? '' : 'x'}`).join(' ') };
    },
    key(type, code) { window.dispatchEvent(new KeyboardEvent(type, { code, key: code })); },
    async tap(code, ms = 120) { rs.key('keydown', code); await sleep(ms); rs.key('keyup', code); },
    // drive along a trail with the keyboard (W held, A / D to keep to the line lat m right of its centre)
    // for ms milliseconds, starting near s; returns the s reached
    async drive(name, s, ms, { lat = 0, look = 6, throttle = 'KeyW', shift = false } = {}) {
      const T = await rs.T(), c = window.__game.car;
      const path = [...T.TRAILS, ...T.COURSES, ...(T.ROADS || []), T.TRACK].find((t) => t && t.name === name);
      let shifted = 0;
      const t0 = performance.now();
      let held = null;
      const steer = (k) => { if (held === k) return; if (held) rs.key('keyup', held); held = k; if (k) rs.key('keydown', k); };
      rs.key('keydown', throttle);
      while (performance.now() - t0 < ms) {
        const p = c.chassis.translation(), q = c.chassis.rotation();
        let best = s, bd = 1e9;
        for (let u = s - 4; u <= s + 16; u += 0.5) { const a = T.pathPoint(path, path.closed ? (u + path.length) % path.length : Math.max(0, u)); const d = (a.x - p.x) ** 2 + (a.z - p.z) ** 2; if (d < bd) { bd = d; best = u; } }
        s = best;
        const a = T.pathPoint(path, path.closed ? (s + look) % path.length : s + look), tx = a.x - a.tz * lat, tz = a.z + a.tx * lat;
        const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
        const dx = tx - p.x, dz = tz - p.z, side = (dx * -fz + dz * fx) / (Math.hypot(dx, dz) || 1);
        steer(side > 0.06 ? 'KeyD' : side < -0.06 ? 'KeyA' : null);
        // up a gear near the redline (the gearbox is manual)
        if (shift && performance.now() - shifted > 700 && c.dt.rpm > c.spec.engine.redline * 0.85 && c.dt.gear < c.spec.gears.length) { shifted = performance.now(); await rs.tap('ArrowUp', 60); }
        await sleep(50);
      }
      steer(null); rs.key('keyup', throttle);
      return s;
    },
    // a display-only copy of the truck as it stands now (the multiplayer view of another player's truck)
    async freeze() {
      const { RemoteTruck } = await import('/src/net/remote_view.js');
      const g = window.__game, car = g.car;
      const rt = new RemoteTruck(g.gfx.scene, car.spec);
      const P = rt.puppet;
      const cp = (dst, body) => { const t = body.translation(), r = body.rotation(); Object.assign(dst.t, { x: t.x, y: t.y, z: t.z }); Object.assign(dst.r, { x: r.x, y: r.y, z: r.z, w: r.w }); };
      cp(P.chassis, car.chassis);
      for (let i = 0; i < 4; i++) { cp(P.wheels[i], car.wheels[i]); cp(P.knuckles[i], car.knuckles[i]); }
      for (let a = 0; a < 2; a++) if (P.axles[a].body && car.axles[a].body) cp(P.axles[a].body, car.axles[a].body);
      rt.view.update(rt.lamps);
      rs.frozen.push(rt);
      return car.spec.id;
    },
    // drive another rig (its menu card, as a double-click does), with a garage look ({ paint, rim })
    // saved for it first; the truck arrives at the map's spawn
    async rig(id, look = null) {
      const S = await import('/src/specs.js'), G = await import('/src/garage.js');
      const i = S.VEHICLES.findIndex((v) => v.id === id), base = S.VEHICLES[i];
      if (look) G.saveBuild(base, { ...G.loadBuild(base), ...look });
      document.querySelectorAll('.card')[i].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(1500);
      return window.__game.car.spec.id;
    },
    // crawl set-up, as a player would have it: tyres at crawl pressure, rear locker (front too when asked)
    crawlSetup(front = false) {
      const c = window.__game.car;
      c.tyre.set(c.tyre.P.crawl); c.dt.lockR = true; if (front) c.dt.lockF = true;
    },
    clearFrozen() { for (const rt of rs.frozen) rt.dispose(); rs.frozen.length = 0; },
  };
  window.__rs = rs;
}
