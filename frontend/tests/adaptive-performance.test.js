import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPerformanceProfile,
  evaluateAdaptiveProfile,
  getAdaptivePolicy,
  PERFORMANCE_PROFILES,
  recordMainThreadLongTask,
  UPGRADE_HYSTERESIS_MS,
  __testing as adaptiveTesting
} from "../src/lib/adaptivePerformance.js";
import {
  clearRecordedPerfMetrics,
  getRecordedPerfMetrics,
  recordPerfMetric,
  sizeBucketForBytes
} from "../src/lib/perfTelemetry.js";

test.afterEach(() => {
  adaptiveTesting.reset();
  clearRecordedPerfMetrics();
});

test("Adaptive Performance Engine classifies constrained, balanced, and capable profiles conservatively", () => {
  assert.equal(classifyPerformanceProfile({ saveData: true, downlink: 20, deviceMemory: 8 }), PERFORMANCE_PROFILES.CONSTRAINED);
  assert.equal(classifyPerformanceProfile({ effectiveType: "3g", downlink: 1.5, deviceMemory: 4 }), PERFORMANCE_PROFILES.CONSTRAINED);
  assert.equal(classifyPerformanceProfile({ effectiveType: "4g", downlink: 10, deviceMemory: 2 }), PERFORMANCE_PROFILES.CONSTRAINED);
  assert.equal(classifyPerformanceProfile({ online: false, deviceMemory: 8 }), PERFORMANCE_PROFILES.CONSTRAINED);
  assert.equal(classifyPerformanceProfile({ longTaskEwmaMs: 180, downlink: 15, deviceMemory: 8 }), PERFORMANCE_PROFILES.CONSTRAINED);

  // iOS Safari / Firefox without Network Information or deviceMemory stay conservative ("balanced")
  assert.equal(classifyPerformanceProfile({}), PERFORMANCE_PROFILES.BALANCED);
  assert.equal(classifyPerformanceProfile({ online: true }), PERFORMANCE_PROFILES.BALANCED);

  // Capable requires positive network AND hardware AND healthy main thread
  assert.equal(classifyPerformanceProfile({
    online: true,
    effectiveType: "4g",
    downlink: 12,
    rtt: 40,
    deviceMemory: 8,
    hardwareConcurrency: 8
  }), PERFORMANCE_PROFILES.CAPABLE);
});

test("Adaptive Performance Engine downgrades immediately and applies upward hysteresis to prevent flapping", () => {
  const capable = { online: true, effectiveType: "4g", downlink: 15, rtt: 30, deviceMemory: 8, hardwareConcurrency: 8 };
  const constrained = { online: true, effectiveType: "3g", downlink: 1.2, rtt: 280, deviceMemory: 4, hardwareConcurrency: 4 };

  assert.equal(evaluateAdaptiveProfile(1000, capable), PERFORMANCE_PROFILES.CAPABLE);
  // Downgrade happens immediately
  assert.equal(evaluateAdaptiveProfile(1100, constrained), PERFORMANCE_PROFILES.CONSTRAINED);
  // Brief recovery spike does NOT upgrade before hysteresis window
  assert.equal(evaluateAdaptiveProfile(2000, capable), PERFORMANCE_PROFILES.CONSTRAINED);
  assert.equal(evaluateAdaptiveProfile(2000 + UPGRADE_HYSTERESIS_MS - 100, capable), PERFORMANCE_PROFILES.CONSTRAINED);
  // Sustained recovery across UPGRADE_HYSTERESIS_MS promotes cleanly
  assert.equal(evaluateAdaptiveProfile(2000 + UPGRADE_HYSTERESIS_MS, capable), PERFORMANCE_PROFILES.CAPABLE);
});

test("Sustained long tasks downgrade adaptive profile and constrain prefetch/split-screen concurrency", () => {
  const capable = { online: true, effectiveType: "4g", downlink: 15, rtt: 30, deviceMemory: 8, hardwareConcurrency: 8 };
  assert.equal(evaluateAdaptiveProfile(1000, capable), PERFORMANCE_PROFILES.CAPABLE);
  recordMainThreadLongTask(220, 1100);
  recordMainThreadLongTask(240, 1200);
  assert.equal(evaluateAdaptiveProfile(1300, capable), PERFORMANCE_PROFILES.CONSTRAINED);
  const policy = getAdaptivePolicy();
  assert.equal(policy.allowRoutePrefetch, false);
  assert.equal(policy.splitScreenMaxConcurrentDownloads, 1);
  assert.equal(policy.keptWorkspacePanes, 2);
});

test("Low-cost RUM perfTelemetry sanitizes payloads and never leaks URLs, tokens, or PII", () => {
  assert.equal(sizeBucketForBytes(250 * 1024), "<0.5MB");
  assert.equal(sizeBucketForBytes(1.5 * 1024 * 1024), "0.5-2MB");
  assert.equal(sizeBucketForBytes(10 * 1024 * 1024), "5-15MB");

  const entry = recordPerfMetric("smart_sheet_prepare", {
    outcome: "cache_hit",
    profile: "constrained",
    sizeBucket: "2-5MB",
    prepareMs: 142.8,
    // Adversarial fields that must be stripped:
    pdfUrl: "/api/v1/files/secret-uuid/view?token=abc",
    title: "Confidential Student Sheet",
    userId: "user-123",
    token: "Bearer super-secret"
  });

  assert.equal(entry.outcome, "cache_hit");
  assert.equal(entry.profile, "constrained");
  assert.equal(entry.prepareMs, 143);
  assert.equal("pdfUrl" in entry, false);
  assert.equal("title" in entry, false);
  assert.equal("userId" in entry, false);
  assert.equal("token" in entry, false);
  assert.equal(getRecordedPerfMetrics().length, 1);
});
