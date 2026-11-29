// Auto graphics quality governor (src/gfx/quality.js): simulated machines, each rung a frame cost.
//   node test/quality.mjs
import { QualityGovernor, LADDER, isSoftwareGL } from '../src/gfx/quality.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };

// run `secs` of frames; cost(level, t) -> frame ms; returns the governor and the level history
function run(cost, secs, { start = 0, active = () => true, jitter = 0.03 } = {}) {
  const g = new QualityGovernor({ start });
  let t = 0, seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const hist = [];
  while (t < secs) {
    const ms = cost(g.level, t) * (1 + (rnd() - 0.5) * 2 * jitter);
    g.frame(ms, active(t));
    t += ms / 1000;
    if (!hist.length || hist[hist.length - 1][1] !== g.level) hist.push([+t.toFixed(1), g.level]);
  }
  return { g, hist };
}
const N = LADDER.length;

{ // a good machine at 60 Hz vsync: never moves
  const { g } = run(() => 16.7, 300);
  check(g.level === 0 && g.moves === 0, `60 fps machine stays on High (level ${g.level}, ${g.moves} moves)`);
}
{ // a good machine on a 144 Hz panel
  const { g } = run(() => 6.9, 120);
  check(g.level === 0 && g.moves === 0, `144 fps machine stays on High`);
}
{ // 50 fps flat (20 ms): between slow and fast, stays where it is
  const { g } = run(() => 20, 300);
  check(g.level === 0 && g.moves === 0, `50 fps machine is left alone`);
}
{ // a laptop: High costs 40 ms, each rung cheaper; settles where it holds ~55-60 fps, without flicker
  const cost = [40, 33, 27, 16.4, 12, 9];
  const { g, hist } = run((l) => cost[l], 600);
  const firstAt = hist.find(([, l]) => l === 3)?.[0];
  check(g.level === 3, `laptop settles on rung 3 (${LADDER[3].id}): ${g.level}`);
  check(firstAt !== undefined && firstAt < 6, `  gets there within 6 s (${firstAt} s)`);
  check(g.moves <= 16, `  ${g.moves} moves in 10 min (tries rung 2 rarely: waits ${g.wait.map((w) => Math.round(w)).join('/')} s)`);
}
{ // rung 2 is borderline (24 ms): tried again with growing waits, not every few seconds
  const cost = [40, 33, 24, 15, 12, 9];
  const { g, hist } = run((l) => cost[l], 900);
  const ups = hist.filter(([, l], i) => i && l < hist[i - 1][1]).length;
  check(g.level === 3 && ups <= 8, `borderline rung: ends on 3, ${ups} tries up in 15 min (${hist.slice(0, 12).map(([t, l]) => `${t}s:${l}`).join(' ')})`);
}
{ // the load gets lighter (a busy scene left behind): it climbs back up
  const { g } = run((l, t) => (t < 60 ? [40, 33, 27, 16, 12, 9][l] : 15), 200);
  check(g.level === 0, `climbs back to High once the frames are fast (level ${g.level})`);
}
{ // menu / paused frames are not counted
  const { g } = run(() => 80, 60, { active: () => false });
  check(g.level === 0 && g.moves === 0, `paused or in the menu: no change`);
}
{ // a very slow GPU-bound machine drops fast
  const { g, hist } = run((l) => [90, 70, 45, 40, 28, 22][l], 15);
  check(g.level === N - 1, `90 ms frames, every rung cheaper: lowest rung in 15 s (${hist.map(([t, l]) => `${t}s:${l}`).join(' ')})`);
}
{ // CPU-bound: no rung helps, so the picture stays (one probe, then longer and longer holds)
  const { g, hist } = run(() => 30, 600);
  const below = hist.reduce((acc, [t, l], i) => acc + (l > 0 ? ((hist[i + 1]?.[0] ?? 600) - t) : 0), 0);
  check(g.level === 0, `CPU-bound at 30 ms on every rung: back on High (${hist.slice(0, 8).map(([t, l]) => `${t}s:${l}`).join(' ')})`);
  check(below < 30 && g.moves <= 12, `  ${below.toFixed(1)} s of 600 below High, ${g.moves} moves`);
}
{ // a step that does not pay is undone, but a later, cheaper rung is not reached through it: stays put
  const { g } = run((l) => [30, 29.5, 29, 29, 18, 16][l], 120);
  check(g.level === 0, `steps that gain under 10% are undone (level ${g.level})`);
}
{ // a one-off hitch (a 300 ms GC / shader compile) does not move it
  const { g } = run((l, t) => (Math.abs(t - 20) < 0.02 ? 300 : 16.7), 60);
  check(g.level === 0 && g.moves === 0, `a single hitch does not lower the quality`);
}
check(isSoftwareGL('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)') && isSoftwareGL('llvmpipe (LLVM 15.0.7, 256 bits)') && !isSoftwareGL('ANGLE (AMD, AMD Radeon RX 6800 Direct3D11 vs_5_0 ps_5_0, D3D11)') && !isSoftwareGL('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'software renderers recognised, hardware ones not');
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
