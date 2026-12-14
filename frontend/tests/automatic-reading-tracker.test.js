import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";

import {
  createReadingTrackingAccumulator,
  READING_IDLE_TIMEOUT_MS
} from "../src/hooks/useAutomaticReadingTracker.js";

test("inactive tabs and idle sessions do not accrue active reading time", () => {
  let clock = 1_700_000_000_000;
  const acc = createReadingTrackingAccumulator({
    idleTimeoutMs: READING_IDLE_TIMEOUT_MS,
    now: () => clock
  });

  // Active visible reading on page 1
  acc.recordInteraction(1);
  for (let i = 0; i < 25; i += 1) {
    clock += 1000;
    assert.equal(acc.tick({ physicalPage: 1, visible: true, paneActive: true }), true);
  }

  // Background tab -> must pause immediately
  clock += 1000;
  assert.equal(acc.tick({ physicalPage: 1, visible: false, paneActive: true }), false);

  // Idle beyond 60s without interaction -> must pause immediately
  clock += READING_IDLE_TIMEOUT_MS + 5000;
  assert.equal(acc.tick({ physicalPage: 1, visible: true, paneActive: true }), false);

  const payload = acc.drainPayload({
    contentVersionId: "11111111-1111-1111-1111-111111111111",
    sourceFileId: "22222222-2222-2222-2222-222222222222",
    edition: "university",
    deviceId: "dev-1"
  });
  assert.ok(payload);
  assert.equal(payload.pages.length, 1);
  assert.equal(payload.pages[0].physical_page, 1);
  assert.equal(payload.pages[0].active_seconds, 25);
});

test("split-screen inactive pane and blank virtual pages never double-count time", () => {
  let clock = 1_700_000_000_000;
  const acc = createReadingTrackingAccumulator({ now: () => clock });

  acc.recordInteraction(3);
  // Active pane ticks
  clock += 1000;
  assert.equal(acc.tick({ physicalPage: 3, visible: true, paneActive: true }), true);

  // Inactive split-screen pane does NOT tick
  clock += 1000;
  assert.equal(acc.tick({ physicalPage: 3, visible: true, paneActive: false }), false);

  // Virtual/blank page (physicalPage = 0) is ignored
  clock += 1000;
  assert.equal(acc.tick({ physicalPage: 0, visible: true, paneActive: true }), false);

  const payload = acc.drainPayload({
    contentVersionId: "11111111-1111-1111-1111-111111111111",
    edition: "lockin"
  });
  assert.equal(payload.edition, "lockin");
  assert.equal(payload.pages.length, 1);
  assert.equal(payload.pages[0].active_seconds, 1);
});

test("rapid scroll coalesces interactions and accumulator overhead stays sub-millisecond", () => {
  let clock = 1_700_000_000_000;
  const acc = createReadingTrackingAccumulator({ now: () => clock });

  const start = performance.now();
  // Simulate 10,000 scroll/pointer events and 600 ticks across 15 pages
  for (let i = 0; i < 10_000; i += 1) {
    clock += 50;
    const page = (Math.floor(i / 20) % 15) + 1;
    acc.recordInteraction(page);
    if (i % 20 === 0) {
      acc.tick({ physicalPage: page, visible: true, paneActive: true });
    }
  }
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 150, `Expected <150ms for 10,000 events, got ${elapsedMs.toFixed(2)}ms`);

  const payload = acc.drainPayload({
    contentVersionId: "11111111-1111-1111-1111-111111111111"
  });
  assert.equal(payload.pages.length, 15);
  assert.equal(acc.hasPending(), false);
});
