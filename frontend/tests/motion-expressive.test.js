import test from "node:test";
import assert from "node:assert/strict";
import {
  APPROVED_MOTION, expressiveSpring, routeOffsets,
  scheduleExpressiveFrame, cancelExpressiveFrame
} from "../src/lib/expressiveMotion.js";

test("the global preset uses the approved lab timescale, thresholds and unit mass", () => {
  assert.deepEqual(APPROVED_MOTION, { variant: "C", duration: 390, stiffness: 305, damping: 30, slow: false });
  const factor = 390 / 340;
  assert.deepEqual(expressiveSpring(), {
    mass: 1, stiffness: 305 / factor ** 2, damping: 30 / factor, restDelta: 0.018, restVelocity: 0.15
  });
  assert.deepEqual(routeOffsets(500, true), { enter: 410, exit: -110, enterOpacity: 1, exitOpacity: 0.92 });
  assert.deepEqual(routeOffsets(500, false, -1), { enter: 110, exit: -410, enterOpacity: 0.92, exitOpacity: 1 });
});

test("active tracks share a frame, and a cancelled track never paints", () => {
  const previous = globalThis.window;
  const raf = new Map();
  let sequence = 0;
  globalThis.window = {
    requestAnimationFrame(callback) { raf.set(++sequence, callback); return sequence; },
    cancelAnimationFrame(id) { raf.delete(id); }
  };
  try {
    const painted = [];
    scheduleExpressiveFrame(now => {
      painted.push(now);
      scheduleExpressiveFrame(next => painted.push(next));
    });
    const cancelled = scheduleExpressiveFrame(() => assert.fail("cancelled track painted"));
    scheduleExpressiveFrame(now => painted.push(now));
    cancelExpressiveFrame(cancelled);
    assert.equal(raf.size, 1);
    const tick = (id, time) => {
      const client = raf.get(id);
      raf.delete(id);
      client(time);
    };
    tick(1, 16);
    assert.deepEqual(painted, [16, 16]);
    assert.equal(raf.size, 1);
    tick(2, 32);
    assert.deepEqual(painted, [16, 16, 32]);
    assert.equal(raf.size, 0);
  } finally { globalThis.window = previous; }
});
