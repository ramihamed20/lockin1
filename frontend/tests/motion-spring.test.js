import test from "node:test";
import assert from "node:assert/strict";
import { createSpringChannel, createSpringGroup, SPRING_PRESETS, stepSpring } from "../src/lib/motionSpring.js";

test("stepSpring is deterministic, refresh-rate invariant, and converges cleanly without endless oscillation", () => {
  // Simulate the exact same 400ms interval at 60Hz (16.67ms) vs 120Hz (8.33ms).
  let state60 = { value: 0, velocity: 0, done: false };
  for (let i = 0; i < 24; i += 1) {
    state60 = stepSpring(state60.value, state60.velocity, 120, SPRING_PRESETS.functional, 1 / 60);
  }
  let state120 = { value: 0, velocity: 0, done: false };
  for (let i = 0; i < 48; i += 1) {
    state120 = stepSpring(state120.value, state120.velocity, 120, SPRING_PRESETS.functional, 1 / 120);
  }
  // Sub-stepped integration keeps 60Hz and 120Hz trajectories within 0.5px.
  assert.ok(Math.abs(state60.value - state120.value) < 0.5, `60Hz (${state60.value}) vs 120Hz (${state120.value})`);
  assert.ok(state60.value > 115 && state60.value <= 120.5);

  // Continues to exact rest and snaps cleanly to destination.
  let settled = state60;
  for (let i = 0; i < 120 && !settled.done; i += 1) {
    settled = stepSpring(settled.value, settled.velocity, 120, SPRING_PRESETS.functional, 1 / 60);
  }
  assert.equal(settled.done, true);
  assert.equal(settled.value, 120);
  assert.equal(settled.velocity, 0);
});

test("createSpringChannel preserves C0 position and C1 velocity across mid-flight retargeting and 12 rapid reversals", () => {
  let clock = 0;
  let nextId = 1;
  /** @type {Map<number, FrameRequestCallback>} */
  const queue = new Map();
  const samples = [];

  const spring = createSpringChannel(0, {
    config: SPRING_PRESETS.snappy,
    now: () => clock,
    schedule: (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelSchedule: (id) => {
      queue.delete(id);
    },
    isReduced: () => false,
    onUpdate: (value, velocity) => {
      samples.push({ t: clock, value, velocity });
    }
  });

  const advanceFrames = (count, frameMs = 16.67) => {
    for (let i = 0; i < count; i += 1) {
      clock += frameMs;
      const entries = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of entries) cb(clock);
    }
  };

  spring.setTarget(200);
  advanceFrames(4); // mid-flight with strong positive velocity
  const beforeRetarget = spring.getState();
  assert.ok(beforeRetarget.value > 20 && beforeRetarget.value < 190, `expected mid-flight position, got ${beforeRetarget.value}`);
  assert.ok(beforeRetarget.velocity > 200, `expected positive velocity before reversal, got ${beforeRetarget.velocity}`);

  // Retarget in reverse mid-flight: position MUST NOT jump (0px immediate delta) and velocity MUST NOT reset to 0!
  spring.setTarget(0);
  const rightAfterRetarget = spring.getState();
  assert.equal(rightAfterRetarget.value, beforeRetarget.value, "C0 position must remain identical at retarget instant");
  assert.equal(rightAfterRetarget.velocity, beforeRetarget.velocity, "C1 velocity must not reset to zero on retarget");

  // Next single frame should still reflect momentum decelerating smoothly, not teleporting backwards.
  advanceFrames(1);
  const oneFrameLater = spring.getState();
  assert.ok(oneFrameLater.value > beforeRetarget.value - 20, "smooth momentum deceleration, no sudden snap");

  // Perform 12 rapid reversals and verify zero jumps > max physical displacement per frame and clean rest.
  for (let i = 0; i < 12; i += 1) {
    const prev = spring.getState();
    spring.setTarget(i % 2 === 0 ? 180 : 10);
    const immediate = spring.getState();
    assert.equal(immediate.value, prev.value, `C0 jump detected on reversal #${i}`);
    assert.equal(immediate.velocity, prev.velocity, `C1 velocity reset detected on reversal #${i}`);
    advanceFrames(3);
  }

  // Let it settle to exact final target and verify zero lingering RAF callbacks.
  advanceFrames(120);
  const finalState = spring.getState();
  assert.equal(finalState.moving, false);
  assert.equal(finalState.value, 10);
  assert.equal(finalState.velocity, 0);
  assert.equal(queue.size, 0, "no idle RAF loop may remain after rest");

  spring.destroy();
});

test("createSpringGroup settles immediately on reduced motion and leaks zero frames over 200 lifecycle cycles", () => {
  let reduced = false;
  let clock = 0;
  let nextId = 1;
  const queue = new Map();

  for (let cycle = 0; cycle < 200; cycle += 1) {
    let rested = false;
    const group = createSpringGroup(
      { x: 0, y: 0, width: 80, height: 36 },
      {
        config: SPRING_PRESETS.snappy,
        now: () => clock,
        schedule: (cb) => { const id = nextId++; queue.set(id, cb); return id; },
        cancelSchedule: (id) => { queue.delete(id); },
        isReduced: () => reduced,
        onRest: () => { rested = true; }
      }
    );
    group.setTarget({ x: 120, y: 0, width: 100, height: 36 });
    clock += 16.67;
    for (const [id, cb] of Array.from(queue.entries())) {
      queue.delete(id);
      cb(clock);
    }
    if (cycle === 50) {
      reduced = true;
      group.setTarget({ x: 240, y: 0, width: 90, height: 36 });
      assert.equal(rested, true);
      assert.equal(group.getState().values.x, 240);
      assert.equal(group.getState().moving, false);
      reduced = false;
    }
    group.destroy();
  }
  assert.equal(queue.size, 0, "zero leaked RAF handles after 200 spring lifecycles");
});

test("analytical stepSpring preserves wall-clock duration across 60/90/120/144Hz and irregular 33/50/100/200ms frame delays", () => {
  const presets = [
    ["functional (overdamped)", SPRING_PRESETS.functional],
    ["snappy (overdamped)", SPRING_PRESETS.snappy],
    ["sheet (critically damped)", SPRING_PRESETS.sheet],
    ["expressive (underdamped)", SPRING_PRESETS.expressive]
  ];

  const evaluateSequence = (preset, frameStepsMs) => {
    let state = { value: 0, velocity: 0, done: false };
    for (const ms of frameStepsMs) {
      state = stepSpring(state.value, state.velocity, 200, preset, ms / 1000);
    }
    return state;
  };

  for (const [label, preset] of presets) {
    // Exact same 200ms elapsed wall-clock interval evaluated across different cadences:
    const at60Hz = evaluateSequence(preset, Array(12).fill(200 / 12));
    const at90Hz = evaluateSequence(preset, Array(18).fill(200 / 18));
    const at120Hz = evaluateSequence(preset, Array(24).fill(200 / 24));
    const at144Hz = evaluateSequence(preset, Array(29).fill(200 / 29));
    // Irregular heavy frame stalls totaling the exact same 200ms wall-clock time:
    const irregular = evaluateSequence(preset, [33, 50, 17, 100]);
    const single200ms = evaluateSequence(preset, [200]);

    for (const [name, sample] of [["90Hz", at90Hz], ["120Hz", at120Hz], ["144Hz", at144Hz], ["irregular 33/50/17/100ms", irregular], ["single 200ms gap", single200ms]]) {
      assert.ok(
        Math.abs(sample.value - at60Hz.value) < 0.001,
        `${label}: ${name} value (${sample.value}) drifted from 60Hz (${at60Hz.value})`
      );
      assert.ok(
        Math.abs(sample.velocity - at60Hz.velocity) < 0.01,
        `${label}: ${name} velocity (${sample.velocity}) drifted from 60Hz (${at60Hz.velocity})`
      );
    }

    // Wake from long background/sleep gap (1.5s) settles cleanly without explosion or NaN.
    const afterSleep = stepSpring(0, 450, 200, preset, 1.5);
    assert.equal(afterSleep.done, true, `${label}: long gap must settle cleanly`);
    assert.equal(afterSleep.value, 200);
    assert.equal(afterSleep.velocity, 0);
  }
});

test("createSpringChannel handles first-frame vsync timestamp earlier than start time without stalling", () => {
  let clock = 100;
  let nextId = 1;
  const queue = new Map();
  const updates = [];

  const spring = createSpringChannel(0, {
    config: SPRING_PRESETS.snappy,
    now: () => clock,
    schedule: (cb) => { const id = nextId++; queue.set(id, cb); return id; },
    cancelSchedule: (id) => { queue.delete(id); },
    isReduced: () => false,
    onUpdate: (value, velocity) => updates.push({ value, velocity })
  });

  spring.setTarget(150);
  // Simulate a browser passing a vsync timestamp 2ms earlier than performance.now() on frame 1.
  clock = 104;
  for (const [id, cb] of Array.from(queue.entries())) {
    queue.delete(id);
    cb(98);
  }
  assert.equal(updates.length, 1);
  assert.ok(updates[0].value > 0 && updates[0].velocity > 0, "frame 1 must advance cleanly even if vsync timestamp precedes start time");
  spring.destroy();
  assert.equal(queue.size, 0);
});

