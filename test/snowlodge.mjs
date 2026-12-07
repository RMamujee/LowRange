// Brimfrost Lodge's buildings (src/snow/props.js lodge, on MAP.PROPS of src/maps/snow.js), headless:
//  - each building's drawn log walls fill its box collider (no invisible wall, no drive-through wall);
//  - the gable ends under the roof face out: the dressing material is single-sided, so a gable wound
//    the other way is culled from outside and the attic shows through (it was, on all four buildings).
// Fast, no physics, no browser: node test/snowlodge.mjs
process.env.MAP = 'snow';
const T = await import('../src/terrain.js');
const THREE = await import('three');
const P = await import('../src/snow/props.js');

let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('  FAIL', msg); } return ok; };
const props = T.MAP.PROPS.filter((b) => b.kind.startsWith('lodge-'));
const g = P.lodge({ heightAt: T.visualHeightAt });
const groups = g.children.filter((o) => o.isGroup);
check(groups.length === props.length, `${groups.length} buildings drawn for ${props.length} lodge colliders`);
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
groups.forEach((o, k) => {
  const box = props[k], name = `${box.kind} at ${box.x}, ${box.z}`;
  // the collider: centre (x, y, z), half extents, turned rotY; the group stands at its foot
  check(Math.abs(o.position.x - box.x) < 1e-6 && Math.abs(o.position.z - box.z) < 1e-6 && Math.abs(o.position.y - (box.y - box.hy)) < 1e-6 && o.rotation.y === box.rotY, `${name}: drawn off its collider`);
  const p = o.children[0].geometry.attributes.position, W2 = box.hx, D2 = box.hz;
  let gables = 0, inward = 0, wallX = 0, wallZ = 0;
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
    n.subVectors(b, a).cross(e.subVectors(c, a)).normalize();
    // the walls reach the collider's faces
    for (const v of [a, b, c]) { wallX = Math.max(wallX, Math.abs(v.x) <= W2 + 1e-4 && v.y < box.hy * 2 ? Math.abs(v.x) : 0); wallZ = Math.max(wallZ, Math.abs(v.z) <= D2 + 1e-4 && v.y < box.hy * 2 ? Math.abs(v.z) : 0); }
    // a gable: a triangle in the end wall's plane (|x| = half width), above the walls
    if ([a, b, c].every((v) => Math.abs(Math.abs(v.x) - W2) < 1e-4) && Math.min(a.y, b.y, c.y) >= box.hy * 2 - 1e-4 && Math.abs(n.x) > 0.9) {
      gables++;
      if (n.x * a.x < 0) inward++;
    }
  }
  check(wallX > W2 - 0.01 && wallZ > D2 - 0.01, `${name}: walls reach ${wallX.toFixed(2)} x ${wallZ.toFixed(2)} of the collider's ${W2} x ${D2}`);
  check(gables === 2 && inward === 0, `${name}: ${gables} gable ends, ${inward} facing in`);
});
console.log(fails ? `snowlodge: ${fails} FAILED` : `snowlodge: ${groups.length} buildings on their colliders, gables facing out`);
process.exit(fails ? 1 : 0);
