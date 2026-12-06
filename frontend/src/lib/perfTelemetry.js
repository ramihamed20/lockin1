/**
 * Low-Cost Privacy-Safe Real User Measurement (RUM) — Optimization 3.0.
 *
 * Collects only coarse, non-identifying performance aggregates (cache hit/miss,
 * download size bucket, prepare/render duration ms, adaptive profile).
 *
 * Privacy & cost guarantees:
 *   - NEVER records student content, sheet titles, URLs, query strings, tokens,
 *     signed URLs, user IDs, or PII.
 *   - Sampled (default 10% when remote endpoint enabled via VITE_PERF_RUM_ENDPOINT).
 *   - NEVER sends network requests during page load or interactive scrolling:
 *     batched and dispatched only via sendBeacon on `pagehide` / `visibilitychange`.
 *   - Bounded in-memory ring buffer (max 60 events) for local diagnostics/benchmarks.
 */

const MAX_BUFFER = 60;
const DEFAULT_SAMPLE_RATE = 0.1;

const buffer = [];
let flushInstalled = false;
let sessionSampled = null;

function isRemoteEnabled() {
  const endpoint = import.meta.env?.VITE_PERF_RUM_ENDPOINT;
  return typeof endpoint === "string" && endpoint.startsWith("/") && !endpoint.startsWith("//");
}

function shouldSampleSession() {
  if (sessionSampled !== null) return sessionSampled;
  const rawRate = Number(import.meta.env?.VITE_PERF_RUM_SAMPLE_RATE);
  const rate = Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 1 ? rawRate : DEFAULT_SAMPLE_RATE;
  sessionSampled = Math.random() < rate;
  return sessionSampled;
}

export function sizeBucketForBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  if (n < 512 * 1024) return "<0.5MB";
  if (n < 2 * 1024 * 1024) return "0.5-2MB";
  if (n < 5 * 1024 * 1024) return "2-5MB";
  if (n < 15 * 1024 * 1024) return "5-15MB";
  if (n < 35 * 1024 * 1024) return "15-35MB";
  return ">35MB";
}

/** Allowlisted scalar fields only — drops arbitrary strings/URLs defensively. */
function sanitizePayload(event, fields = {}) {
  const safe = {
    event: String(event || "").slice(0, 48),
    ts: Math.round(typeof globalThis.performance !== "undefined" ? globalThis.performance.now() : Date.now())
  };
  const numericKeys = ["durationMs", "prepareMs", "downloadMs", "verifyMs", "saveMs", "firstPaintMs", "evictedCount", "retryCount"];
  for (const key of numericKeys) {
    if (Number.isFinite(fields[key])) safe[key] = Math.round(fields[key]);
  }
  const enumKeys = {
    outcome: ["cache_hit", "cache_miss", "cancelled", "failed", "access_denied", "storage_unavailable", "online_only", "resumed"],
    profile: ["constrained", "balanced", "capable"],
    sizeBucket: ["unknown", "<0.5MB", "0.5-2MB", "2-5MB", "5-15MB", "15-35MB", ">35MB"]
  };
  for (const [key, allowed] of Object.entries(enumKeys)) {
    if (allowed.includes(fields[key])) safe[key] = fields[key];
  }
  return safe;
}

function flushBuffer() {
  if (!buffer.length || !isRemoteEnabled() || !shouldSampleSession()) return;
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
  const endpoint = import.meta.env.VITE_PERF_RUM_ENDPOINT;
  const payload = JSON.stringify({ v: 1, events: buffer.splice(0, buffer.length) });
  try {
    navigator.sendBeacon(endpoint, new Blob([payload], { type: "application/json" }));
  } catch {
    // Telemetry failure is strictly silent.
  }
}

function ensureFlushHook() {
  if (flushInstalled) return;
  flushInstalled = true;
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushBuffer();
    });
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", flushBuffer);
  }
}

export function recordPerfMetric(event, fields = {}) {
  const entry = sanitizePayload(event, fields);
  if (buffer.length >= MAX_BUFFER) buffer.shift();
  buffer.push(entry);
  ensureFlushHook();
  return entry;
}

export function getRecordedPerfMetrics() {
  return [...buffer];
}

export function clearRecordedPerfMetrics() {
  buffer.length = 0;
  sessionSampled = null;
}
