// Rapier's JS World.step() runs the physics pipeline (the WASM solve) and then, every step, a
// bookkeeping pass over the JS handle maps: it walks every collider and rigid body handle through a
// WASM -> JS callback, builds an array of every mapped object and asks WASM about each one, to pick up
// objects created or removed inside the step. Nothing is created or removed inside a step here (bodies
// and colliders come and go through world.create* / world.remove*, which update the maps themselves),
// so the pass finds nothing, but it costs time and garbage in proportion to the map's collider count:
// measured 0.5-2.8 ms per step (1,900 colliders in Trail Park, 5,600 on Coralume Island; 200 steps a
// second) and about 230 KB of garbage per step, the game's largest source of GC pauses.
//
// leanStep(world) makes world.step() run the same pipeline call with the same arguments and skip the
// pass, so the simulation is bit-for-bit the same (test/leanstep.mjs steps two worlds side by side and
// compares every body). world.syncHandles() runs the pass on demand. If the Rapier build does not have
// the expected shape, the world is left as it was.
export function leanStep(world) {
  const p = world.physicsPipeline;
  if (!p || typeof p.step !== 'function' || typeof world.mapNewSoftBodies !== 'function' || world.__lean) return false;
  world.step = function step(eventQueue, hooks) {
    this.physicsPipeline.step(this.gravity, this.integrationParameters, this.islands, this.broadPhase, this.narrowPhase,
      this.bodies, this.colliders, this.softBodies, this.impulseJoints, this.multibodyJoints, this.ccdSolver, eventQueue, hooks);
  };
  world.syncHandles = function syncHandles() { this.mapNewSoftBodies(); };
  world.__lean = true;
  return true;
}
