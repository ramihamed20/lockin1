import test from "node:test";
import assert from "node:assert/strict";
import { applyRubberBand, computeRecentVelocity, shouldDismissSheet } from "../src/lib/motionGestures.js";

test("computeRecentVelocity measures only the bounded recent 100ms window, not total hold duration", () => {
  // User dragged slowly for 1000ms (0 -> 20px), paused, then flicked quickly 20 -> 95px in 50ms.
  const samples = [
    { y: 0, t: 0 },
    { y: 15, t: 500 },
    { y: 20, t: 1000 },
    { y: 55, t: 1025 },
    { y: 95, t: 1050 }
  ];
  const recentVelocity = computeRecentVelocity(samples, 1050);
  // Total average would have been 95/1050 = 0.09 px/ms (missed flick!),
  // while recent window sees (95 - 20) / 50 = 1.5 px/ms.
  assert.ok(recentVelocity > 1.2, `expected fast recent flick velocity > 1.2 px/ms, got ${recentVelocity}`);

  // User dragged down 120px then reversed back upward in the last 60ms -> negative velocity.
  const reversedSamples = [
    { y: 0, t: 0 },
    { y: 120, t: 200 },
    { y: 105, t: 230 },
    { y: 80, t: 260 }
  ];
  const reverseVelocity = computeRecentVelocity(reversedSamples, 260);
  assert.ok(reverseVelocity < -0.4, `expected negative upward reversal velocity, got ${reverseVelocity}`);
});

test("shouldDismissSheet honors distance/velocity, rejects upward reversal and rejects pointercancel", () => {
  // Short fast downward flick dismisses.
  assert.equal(shouldDismissSheet({ offset: 40, velocityPxPerMs: 0.9 }), true);
  // Slow long drag past threshold dismisses.
  assert.equal(shouldDismissSheet({ offset: 96, velocityPxPerMs: 0.05 }), true);
  // Slow short drag returns.
  assert.equal(shouldDismissSheet({ offset: 45, velocityPxPerMs: 0.1 }), false);
  // Dragging down then pulling back up NEVER dismisses even past distance threshold.
  assert.equal(shouldDismissSheet({ offset: 110, velocityPxPerMs: -0.4 }), false);
  // Pointer cancellation NEVER dismisses regardless of offset or velocity.
  assert.equal(shouldDismissSheet({ offset: 180, velocityPxPerMs: 2.0, cancelled: true }), false);
});

test("applyRubberBand damps upward overscroll asymptotically within limit without inverting downward travel", () => {
  assert.equal(applyRubberBand(42), 42);
  assert.equal(applyRubberBand(0), 0);
  const mild = applyRubberBand(-20, 18);
  const strong = applyRubberBand(-300, 18);
  assert.ok(mild < 0 && mild > -18, `mild rubber-band out of range: ${mild}`);
  assert.ok(strong < mild && strong > -18, `strong rubber-band must stay bounded by -18px: ${strong}`);
});
