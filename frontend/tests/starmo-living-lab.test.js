import test from "node:test";
import assert from "node:assert/strict";
import { createLivingLabMotion, LIVING_STATES, nextLivingState, safeTrack } from "../src/lib/starmoLivingLabMotion.js";
test("experimental poses remain finite for both original characters", () => {
  for (const character of ["boy", "girl"]) {
    const m = createLivingLabMotion(character);
    for (const state of LIVING_STATES) {
      assert.equal(m.setState(state), true);
      for (let i=0;i<120;i++) assert.ok(Object.values(m.step(1/60)).every(Number.isFinite));
    }
    assert.equal(m.setState("invalid"), false);
  }
});
test("idle, wake and quiet behavior are deterministic", () => {
  assert.equal(nextLivingState({idleSeconds:25}), "sitting");
  assert.equal(nextLivingState({idleSeconds:90}), "sleeping");
  assert.equal(nextLivingState({state:"sleeping",event:"tap"}), "wake");
  assert.equal(nextLivingState({event:"recommendation",quiet:true}), "idle");
  assert.equal(nextLivingState({event:"exam"}), "idle");
});
test("safe track stays inside the preview even at small sizes", () => {
  assert.deepEqual(safeTrack(360,108), {min:12,max:240});
  assert.deepEqual(safeTrack(60,108), {min:0,max:0});
});
