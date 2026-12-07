// The winch drums on the bumpers (src/winch/view.js mount / drum): each truck's drums get materials
// of their own, and those are disposed when the next truck is mounted and when the view goes, never
// ones another drum or the next truck still uses. Fast (no physics): node test/winchview.mjs
import * as THREE from 'three';
import { WinchView } from '../src/winch/view.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const ws = (end) => ({ kind: 'standard', end, fl: { x: 0, y: 0.4, z: end === 'rear' ? 2.2 : -2.2 } });
const truck = () => ({ body: new THREE.Group() });
const mats = (g) => { const s = new Set(); g?.traverse((o) => { if (o.isMesh) s.add(o.material); }); return s; };
const spy = (set) => { const d = new Set(); for (const m of set) m.addEventListener('dispose', () => d.add(m)); return d; };

const scene = new THREE.Scene();
const wv = new WinchView(scene, { posts: [] });
const a = truck();
wv.mount(a, ws('front'), ws('rear'));
const fA = mats(wv.mounted.group), rA = mats(wv.mounted.rear);
check(fA.size > 0 && rA.size > 0 && [...fA].every((m) => !rA.has(m)), `front and rear drums have materials of their own (${fA.size} + ${rA.size}, none shared)`);
const own = new Set([...mats(wv.rope), ...mats(wv.preview), ...mats(wv.hook), ...mats(wv.strap), ...mats(wv.mark)]);
const goneA = spy(new Set([...fA, ...rA])), goneOwn = spy(own);
wv.mount(a, ws('front'), ws('rear'));
check(goneA.size === 0, 'the same truck again: nothing disposed');
const b = truck();
wv.mount(b, ws('front'), ws('rear'));
const fB = mats(wv.mounted.group), rB = mats(wv.mounted.rear);
check([...fB, ...rB].every((m) => !fA.has(m) && !rA.has(m)), 'the next truck gets new drum materials');
check(goneA.size === fA.size + rA.size, `the last truck's drum materials are disposed when the next is mounted (${goneA.size} of ${fA.size + rA.size})`);
const goneB = spy(new Set([...fB, ...rB]));
check(goneB.size === 0 && goneOwn.size === 0, "and nothing the new truck or the line uses is disposed with them");
wv.dispose();
check(goneB.size === fB.size + rB.size, `dispose() frees the mounted drums' materials (${goneB.size} of ${fB.size + rB.size})`);

console.log(fails ? `${fails} FAILURES` : 'winchview: all checks passed');
process.exit(fails ? 1 : 0);
