import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { getAdaptivePolicy } from "../lib/adaptivePerformance.js";
import { recordPerfMetric, sizeBucketForBytes } from "../lib/perfTelemetry.js";
import { prioritizePdfRead, setStoredPdfAccess } from "./downloads.js";
import { offlineAccessStatus } from "./lease.js";
import { authorizeCachedPdf, clearStagedPdfBytes, stagePreparedPdfBytes } from "./pdfSource.js";
import { isOfflinePdfUrl } from "./pdfUrl.js";
import { loadReaderDocument } from "./readerDocument.js";
import { captureOfflineSession, currentOfflineUserId, onOfflineSessionInvalidated } from "./sessionScope.js";
import {
  findCachedSheetRecord,
  hasValidPdfSignature,
  isLocalSheetStorageSupported,
  readVerifiedCachedSheet,
  smartSheetItemId,
  storeVerifiedSmartSheet
} from "./smartSheetCache.js";
import {
  SMART_SHEET_RESUME_MAX_BYTES,
  SMART_SHEET_RETRY_BASE_MS,
  SMART_SHEET_RETRY_MAX_ATTEMPTS
} from "./smartSheetConfig.js";

/**
 * Smart Sheet Loading & Secure Local Cache — Core State Machine & Transfer Engine.
 *
 * Explicit states:
 *   idle | checking_access | downloading | verifying | saving | ready | cached |
 *   paused | interrupted | cancelled | access_denied | storage_unavailable | failed
 *
 * Guarantees:
 *   - Real byte-based progress (received / total) throttled to 120–180ms; switches
 *     to indeterminate whenever Content-Length is missing/0 or Content-Encoding is
 *     compressed (never fakes percentage progress).
 *   - High-priority foreground transfer (`priority: "high"`), pausing background
 *     offline downloads for the same URL via `prioritizePdfRead`.
 *   - Double-click coalescing (clicking the same sheet while preparing shares the
 *     active promise) and switch-sheet / cancel intent guards (a cancelled or
 *     superseded sheet can NEVER auto-open).
 *   - RFC 9110 ETag + If-Range + 206 Content-Range resumable downloads with clean
 *     restart from byte 0 if the server returns 200 or an ETag/version mismatch.
 *   - Strict authorization before downloading AND before opening cached sheets;
 *     respects online-only policies; zero cross-account leakage.
 *   - Split-screen queue capping concurrent full downloads via Adaptive Performance.
 */

export const SMART_SHEET_STATES = Object.freeze({
  IDLE: "idle",
  CHECKING_ACCESS: "checking_access",
  DOWNLOADING: "downloading",
  VERIFYING: "verifying",
  SAVING: "saving",
  READY: "ready",
  CACHED: "cached",
  PAUSED: "paused",
  INTERRUPTED: "interrupted",
  CANCELLED: "cancelled",
  ACCESS_DENIED: "access_denied",
  STORAGE_UNAVAILABLE: "storage_unavailable",
  FAILED: "failed"
});

const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

/** @type {Map<string, { intentId: number, sheetKey: string, controller: AbortController, promise: Promise<any>, listeners: Set<(snap: any) => void>, snapshot: any }>} */
const activeTasks = new Map();
/** @type {Map<string, { userId: string, pdfUrl: string, etag: string, totalBytes: number, chunks: Uint8Array[], receivedBytes: number, assertCurrent: any }>} */
const resumeBuffers = new Map();
let activeForegroundIntentId = 0;
let activeForegroundSheetKey = "";

// Split-screen priority queue
const splitQueue = [];
let splitInFlight = 0;

function nowMs() {
  return typeof globalThis.performance !== "undefined" ? globalThis.performance.now() : Date.now();
}

function concatChunks(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function parseContentRange(header) {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(header || "").trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? null : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
  if (total !== null && (!Number.isSafeInteger(total) || total <= end)) return null;
  return { start, end, total };
}

function isCompressedResponse(headers) {
  const encoding = String(headers?.get?.("content-encoding") || "").trim().toLowerCase();
  return Boolean(encoding && encoding !== "identity");
}

function createAbortError(message = "Sheet loading was cancelled.") {
  return Object.assign(new Error(message), { name: "AbortError", code: "cancelled" });
}

function isAccessDeniedError(error) {
  const status = Number(error?.status);
  return status === 401 || status === 403 || error?.code === "subscription_required" || error?.locked === true;
}

function isStorageFailure(error) {
  return error?.name === "QuotaExceededError"
    || error?.code === "storage_unavailable"
    || /quota|storage/i.test(String(error?.message || ""));
}

export function buildSheetKey({ materialSlug = "", sheetSlug = "", edition = "", pdfUrl = "" } = {}) {
  if (materialSlug && sheetSlug) {
    return `${materialSlug}/${sheetSlug}${edition ? `#${edition}` : ""}`;
  }
  return String(pdfUrl || "sheet");
}

function defaultWarmReader() {
  // Warm both the workspace route chunk and PDF.js adapter in parallel so
  // download-complete -> first-page-paint has minimal JS parse latency.
  return Promise.all([
    import("../pages/CatalogFocusWorkspace.jsx").catch(() => undefined),
    import("../workspace/catalog/pdfJsAdapter.js").then(({ loadPdfLibrary }) => loadPdfLibrary()).catch(() => undefined)
  ]);
}

function isForegroundIntentCurrent(intentId, background) {
  return background || intentId === activeForegroundIntentId;
}

/**
 * Cancel an active sheet preparation task by key (or cancel the current foreground task).
 */
export function cancelSmartSheetLoad(sheetKey = activeForegroundSheetKey) {
  if (!sheetKey) return false;
  const task = activeTasks.get(sheetKey);
  if (!task) return false;
  if (activeForegroundSheetKey === sheetKey) {
    activeForegroundIntentId += 1;
    activeForegroundSheetKey = "";
  }
  task.controller.abort(createAbortError());
  return true;
}

/** Cancel all active tasks and wipe in-memory resume/staged buffers (called on logout / account switch). */
export function resetSmartSheetSession(userId = "") {
  activeForegroundIntentId += 1;
  activeForegroundSheetKey = "";
  for (const task of activeTasks.values()) {
    task.controller.abort(createAbortError("Session changed."));
  }
  activeTasks.clear();
  resumeBuffers.clear();
  clearStagedPdfBytes(userId);
}

onOfflineSessionInvalidated(() => resetSmartSheetSession());

export function getActiveSmartSheetSnapshot(sheetKey) {
  return activeTasks.get(sheetKey)?.snapshot || null;
}

/**
 * Download PDF bytes with real chunked progress, idle timeout, and safe
 * ETag / If-Range / 206 resume support.
 */
function isTransientDownloadError(error) {
  if (!error) return false;
  if (error.name === "AbortError" || error.code === "cancelled" || error.code === "too_large_for_device" || error.code === "integrity") {
    return false;
  }
  if (isAccessDeniedError(error)) return false;
  const status = Number(error.status);
  if (status === 404 || status === 400 || status === 410) return false;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return error.code === "interrupted"
    || error.name === "TimeoutError"
    || /network|failed to fetch|load failed|timeout|socket|reset/i.test(String(error.message || ""));
}

function waitWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || createAbortError());
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(signal.reason || createAbortError());
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

async function downloadPdfWithProgress({
  userId,
  sheetKey,
  pdfUrl,
  signal,
  assertCurrent,
  fetchImpl = globalThis.fetch,
  throttleMs = 140,
  maxFullPrepareBytes = 0,
  onProgress
}) {
  const resumeKey = `${userId}|${sheetKey}|${pdfUrl}`;
  const prior = resumeBuffers.get(resumeKey);
  const canResume = Boolean(
    prior
    && prior.etag
    && prior.receivedBytes > 0
    && prior.receivedBytes < SMART_SHEET_RESUME_MAX_BYTES
    && prior.assertCurrent?.isCurrent?.()
  );

  const headers = new Headers();
  if (canResume) {
    headers.set("Range", `bytes=${prior.receivedBytes}-`);
    headers.set("If-Range", prior.etag);
  }

  let idleTimer = null;
  const controller = new AbortController();
  const relayAbort = () => controller.abort(signal.reason || createAbortError());
  if (signal.aborted) relayAbort();
  else signal.addEventListener("abort", relayAbort, { once: true });

  const bumpIdle = () => {
    globalThis.clearTimeout(idleTimer);
    idleTimer = globalThis.setTimeout(() => {
      controller.abort(Object.assign(new Error("Download stalled."), { name: "TimeoutError", code: "interrupted" }));
    }, DOWNLOAD_IDLE_TIMEOUT_MS);
  };

  let chunks = canResume ? [...prior.chunks] : [];
  let received = canResume ? prior.receivedBytes : 0;
  let totalBytes = canResume ? prior.totalBytes : 0;
  let etag = canResume ? prior.etag : "";
  let resumed = false;

  try {
    assertCurrent();
    bumpIdle();
    const response = await fetchImpl(pdfUrl, {
      credentials: "include",
      cache: "no-store",
      priority: "high",
      headers,
      signal: controller.signal
    });
    assertCurrent();
    if (!response.ok && response.status !== 206) {
      throw Object.assign(new Error(`Sheet download failed (${response.status}).`), { status: response.status });
    }

    const responseEtag = String(response.headers?.get?.("etag") || "").trim();
    const compressed = isCompressedResponse(response.headers);
    const contentLengthHeader = Number(response.headers?.get?.("content-length"));
    const hasLength = !compressed && Number.isSafeInteger(contentLengthHeader) && contentLengthHeader > 0;

    if (canResume && response.status === 206) {
      const range = parseContentRange(response.headers?.get?.("content-range"));
      const etagMatches = !responseEtag || responseEtag === prior.etag;
      if (range && range.start === prior.receivedBytes && etagMatches) {
        resumed = true;
        totalBytes = range.total || (prior.receivedBytes + (hasLength ? contentLengthHeader : 0));
        etag = responseEtag || prior.etag;
      } else {
        // Mismatched range or version: discard partial chunks and restart cleanly.
        resumeBuffers.delete(resumeKey);
        chunks = [];
        received = 0;
        totalBytes = 0;
        etag = responseEtag;
        // Must re-request from byte 0 if server sent an unexpected slice.
        if (range && range.start !== 0) {
          controller.abort();
          return downloadPdfWithProgress({
            userId, sheetKey, pdfUrl, signal, assertCurrent, fetchImpl, throttleMs, maxFullPrepareBytes, onProgress
          });
        }
      }
    } else {
      // Server returned 200 (fresh download, version changed under If-Range, or Range ignored).
      resumeBuffers.delete(resumeKey);
      chunks = [];
      received = 0;
      totalBytes = hasLength ? contentLengthHeader : 0;
      etag = responseEtag;
    }

    // Never risk OOM on constrained devices for oversized PDFs; fall back cleanly to authorized streaming.
    if (maxFullPrepareBytes > 0 && totalBytes > maxFullPrepareBytes) {
      resumeBuffers.delete(resumeKey);
      chunks.length = 0;
      controller.abort();
      throw Object.assign(
        new Error("This sheet is too large for full local caching on this device."),
        { code: "too_large_for_device", sizeBytes: totalBytes, limitBytes: maxFullPrepareBytes }
      );
    }

    const indeterminate = totalBytes <= 0;
    let lastEmit = 0;
    const emitProgress = (force = false) => {
      const t = nowMs();
      if (!force && t - lastEmit < throttleMs) return;
      lastEmit = t;
      const percent = indeterminate ? null : Math.min(100, Math.round((received / totalBytes) * 100));
      onProgress({ receivedBytes: received, totalBytes: indeterminate ? 0 : totalBytes, percent, indeterminate, resumed });
    };

    emitProgress(true);
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          if (controller.signal.aborted) throw controller.signal.reason || createAbortError();
          assertCurrent();
          const { value, done } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          const chunk = (value.byteOffset === 0 && value.byteLength === value.buffer.byteLength)
            ? value
            : value.slice();
          chunks.push(chunk);
          received += chunk.byteLength;
          if (maxFullPrepareBytes > 0 && received > maxFullPrepareBytes) {
            resumeBuffers.delete(resumeKey);
            chunks.length = 0;
            throw Object.assign(
              new Error("This sheet is too large for full local caching on this device."),
              { code: "too_large_for_device", sizeBytes: received, limitBytes: maxFullPrepareBytes }
            );
          }
          bumpIdle();
          emitProgress(false);
        }
      } finally {
        void reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    } else {
      const buf = new Uint8Array(await response.arrayBuffer());
      if (maxFullPrepareBytes > 0 && buf.byteLength > maxFullPrepareBytes) {
        resumeBuffers.delete(resumeKey);
        throw Object.assign(
          new Error("This sheet is too large for full local caching on this device."),
          { code: "too_large_for_device", sizeBytes: buf.byteLength, limitBytes: maxFullPrepareBytes }
        );
      }
      if (buf.byteLength) {
        chunks.push(buf);
        received += buf.byteLength;
      }
    }

    assertCurrent();
    globalThis.clearTimeout(idleTimer);
    resumeBuffers.delete(resumeKey);
    emitProgress(true);

    const bytes = chunks.length === 1 ? chunks[0] : concatChunks(chunks, received);
    // Release intermediate chunk references immediately before verification & storage writes.
    chunks.length = 0;
    return {
      bytes,
      expectedBytes: totalBytes,
      etag,
      resumed,
      acceptsRanges: String(response.headers?.get?.("accept-ranges") || "").toLowerCase().includes("bytes")
    };
  } catch (error) {
    // Preserve partial chunks in memory for safe ETag+If-Range resume ONLY on
    // transient network interruption (never on explicit cancel, 401/403, or oversized buffer).
    const acceptsResume = Boolean(etag) && received > 0 && received < SMART_SHEET_RESUME_MAX_BYTES;
    const isManualCancel = error?.code === "cancelled" || signal.aborted;
    const isTooLarge = error?.code === "too_large_for_device";
    if (acceptsResume && !isManualCancel && !isTooLarge && !isAccessDeniedError(error) && assertCurrent.isCurrent()) {
      resumeBuffers.set(resumeKey, {
        userId,
        pdfUrl,
        etag,
        totalBytes,
        chunks,
        receivedBytes: received,
        assertCurrent
      });
    } else {
      resumeBuffers.delete(resumeKey);
      chunks.length = 0;
    }
    throw error;
  } finally {
    globalThis.clearTimeout(idleTimer);
    signal.removeEventListener("abort", relayAbort);
  }
}

/**
 * Prepare a sheet for opening:
 *   1. Coalesce duplicate clicks for the same sheet; cancel any superseded foreground sheet.
 *   2. Verify server access & version (or signed offline lease when offline).
 *   3. Warm hit -> authorize & stage bytes -> instant `cached` -> `ready` (0 PDF network bytes).
 *   4. Cold miss -> high-priority download with real progress -> verify -> atomic cache save -> `ready`.
 *
 * @param {{
 *   userId: string,
 *   materialSlug?: string,
 *   sheetSlug?: string,
 *   edition?: string,
 *   title?: string,
 *   pdfUrl?: string,
 *   checksum?: string,
 *   onlineOnly?: boolean,
 *   background?: boolean,
 *   resolveDocument?: () => Promise<any>,
 *   fetchImpl?: typeof fetch,
 *   warmReader?: () => Promise<any>,
 *   onStateChange?: (snapshot: any) => void
 * }} options
 */
export function prepareSheetForOpen(options) {
  const {
    userId,
    materialSlug = "",
    sheetSlug = "",
    edition = "",
    title = "",
    pdfUrl: initialPdfUrl = "",
    checksum: initialChecksum = "",
    onlineOnly: initialOnlineOnly = false,
    background = false,
    resolveDocument = null,
    fetchImpl = globalThis.fetch,
    warmReader = defaultWarmReader,
    maxAutoRetries = SMART_SHEET_RETRY_MAX_ATTEMPTS,
    retryBaseMs = SMART_SHEET_RETRY_BASE_MS,
    onStateChange = () => {}
  } = options;

  const sheetKey = buildSheetKey({ materialSlug, sheetSlug, edition, pdfUrl: initialPdfUrl });

  // Double-click coalescing: attach listener and share the active promise.
  const existing = activeTasks.get(sheetKey);
  if (existing && !existing.controller.signal.aborted) {
    existing.listeners.add(onStateChange);
    onStateChange(existing.snapshot);
    return {
      sheetKey,
      promise: existing.promise,
      cancel: () => cancelSmartSheetLoad(sheetKey),
      unsubscribe: () => existing.listeners.delete(onStateChange)
    };
  }

  // Switching to a different foreground sheet cancels the previous foreground sheet
  // so an abandoned download can NEVER auto-open after the student moved on.
  if (!background && activeForegroundSheetKey && activeForegroundSheetKey !== sheetKey) {
    cancelSmartSheetLoad(activeForegroundSheetKey);
  }

  const intentId = ++activeForegroundIntentId;
  if (!background) activeForegroundSheetKey = sheetKey;

  const controller = new AbortController();
  const listeners = new Set([onStateChange]);
  const task = {
    intentId,
    sheetKey,
    controller,
    listeners,
    snapshot: {
      sheetKey,
      state: SMART_SHEET_STATES.CHECKING_ACCESS,
      percent: 0,
      indeterminate: false,
      receivedBytes: 0,
      totalBytes: 0,
      cached: false,
      resumed: false,
      onlineOnly: Boolean(initialOnlineOnly),
      pdfUrl: initialPdfUrl,
      error: "",
      canStreamFallback: false
    },
    promise: null
  };
  activeTasks.set(sheetKey, task);

  const emit = (patch) => {
    task.snapshot = { ...task.snapshot, ...patch };
    for (const listener of task.listeners) {
      try { listener(task.snapshot); }
      catch { /* never break loader on listener failure */ }
    }
  };
  emit({});

  const startedAt = nowMs();

  task.promise = (async () => {
    let releasePriority = () => {};
    try {
      if (!userId || currentOfflineUserId() !== String(userId)) {
        emit({ state: SMART_SHEET_STATES.ACCESS_DENIED, error: "Sign in to open this sheet." });
        return { opened: false, state: SMART_SHEET_STATES.ACCESS_DENIED };
      }
      const assertCurrent = captureOfflineSession(userId);
      const policy = getAdaptivePolicy();
      const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;

      // Step 1: Resolve authoritative metadata & access.
      let pdfUrl = initialPdfUrl;
      let expectedChecksum = initialChecksum;
      let onlineOnly = Boolean(initialOnlineOnly);
      let resolvedTitle = title;
      let documentMeta = null;

      if (!pdfUrl && (resolveDocument || (materialSlug && sheetSlug))) {
        try {
          const resolvedPayload = resolveDocument
            ? await resolveDocument()
            : await loadReaderDocument(
              userId,
              { materialSlug, sheetSlug, view: "study" },
              () => catalogWorkspaceApi.resolve(materialSlug, sheetSlug, { signal: controller.signal, view: "study" })
            );
          documentMeta = resolvedPayload?.document || resolvedPayload;
        } catch (error) {
          if (controller.signal.aborted || error?.name === "AbortError") {
            emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
            return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
          }
          if (isAccessDeniedError(error)) {
            if (pdfUrl) await setStoredPdfAccess(userId, pdfUrl, false).catch(() => undefined);
            emit({ state: SMART_SHEET_STATES.ACCESS_DENIED, error: error.message || "Access denied." });
            recordPerfMetric("smart_sheet_prepare", { outcome: "access_denied", profile: policy.profile, prepareMs: nowMs() - startedAt });
            return { opened: false, state: SMART_SHEET_STATES.ACCESS_DENIED };
          }
          throw error;
        }
        if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) {
          emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
          return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
        }
        assertCurrent();
        if (documentMeta?.is_locked || documentMeta?.locked) {
          emit({ state: SMART_SHEET_STATES.ACCESS_DENIED, error: "Subscription required." });
          recordPerfMetric("smart_sheet_prepare", { outcome: "access_denied", profile: policy.profile, prepareMs: nowMs() - startedAt });
          return { opened: false, state: SMART_SHEET_STATES.ACCESS_DENIED };
        }
        pdfUrl = documentMeta?.viewUrl || documentMeta?.pdf?.view_url || documentMeta?.pdfUrl || documentMeta?.view_url || "";
        expectedChecksum = documentMeta?.checksum || documentMeta?.checksum_sha256 || documentMeta?.pdf?.checksum_sha256 || expectedChecksum;
        onlineOnly = Boolean(onlineOnly || documentMeta?.onlineOnly || documentMeta?.online_only);
        resolvedTitle = documentMeta?.title || resolvedTitle;
      }

      if (!pdfUrl) {
        // Sheet has no PDF (e.g. text/virtual sheet) — ready immediately.
        emit({ state: SMART_SHEET_STATES.READY, percent: 100, cached: false });
        return { opened: isForegroundIntentCurrent(intentId, background), state: SMART_SHEET_STATES.READY, pdfUrl: "", documentMeta };
      }

      // Respect online-only policy strictly: never write online-only PDFs to local cache.
      if (onlineOnly) {
        if (policy.parallelReaderWarmup) void warmReader();
        emit({ state: SMART_SHEET_STATES.READY, percent: 100, onlineOnly: true, pdfUrl });
        recordPerfMetric("smart_sheet_prepare", { outcome: "online_only", profile: policy.profile, prepareMs: nowMs() - startedAt });
        return { opened: isForegroundIntentCurrent(intentId, background), state: SMART_SHEET_STATES.READY, pdfUrl, onlineOnly: true, documentMeta };
      }

      // Step 2: Check verified local cache (offline lease checked when offline; online auth verified above).
      const onlineAuthorized = !offlineNow;
      if (offlineNow) {
        const lease = await offlineAccessStatus(userId).catch(() => ({ available: false }));
        if (!lease.available) {
          emit({ state: SMART_SHEET_STATES.ACCESS_DENIED, error: "Connect online to verify access." });
          return { opened: false, state: SMART_SHEET_STATES.ACCESS_DENIED };
        }
      }

      const cachedHit = await readVerifiedCachedSheet(userId, {
        pdfUrl,
        sheetKey,
        expectedChecksum,
        onlineAuthorized
      });

      if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) {
        emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
        return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
      }
      assertCurrent();

      if (cachedHit?.bytes) {
        if (onlineAuthorized && !isOfflinePdfUrl(pdfUrl)) {
          authorizeCachedPdf(userId, pdfUrl);
        }
        stagePreparedPdfBytes(userId, pdfUrl, cachedHit.bytes);
        if (policy.parallelReaderWarmup) await warmReader();
        emit({
          state: SMART_SHEET_STATES.CACHED,
          percent: 100,
          receivedBytes: cachedHit.bytes.byteLength,
          totalBytes: cachedHit.bytes.byteLength,
          cached: true,
          pdfUrl
        });
        emit({ state: SMART_SHEET_STATES.READY, cached: true, pdfUrl });
        recordPerfMetric("smart_sheet_prepare", {
          outcome: "cache_hit",
          profile: policy.profile,
          sizeBucket: sizeBucketForBytes(cachedHit.bytes.byteLength),
          prepareMs: nowMs() - startedAt
        });
        return {
          opened: isForegroundIntentCurrent(intentId, background),
          state: SMART_SHEET_STATES.READY,
          cached: true,
          pdfUrl,
          record: cachedHit.record,
          documentMeta
        };
      }

      if (offlineNow) {
        emit({ state: SMART_SHEET_STATES.FAILED, error: "Offline and this sheet is not cached on this device." });
        return { opened: false, state: SMART_SHEET_STATES.FAILED };
      }

      // Step 3: Cold download — pause background automatic downloads, warm reader in parallel so
      // download-done -> first-page-paint does not stall sequentially on slow mobile connections.
      releasePriority = prioritizePdfRead(userId, pdfUrl);
      const readerWarmupPromise = policy.warmReaderDuringDownload !== false ? warmReader() : Promise.resolve();
      const downloadStartedAt = nowMs();

      emit({
        state: SMART_SHEET_STATES.DOWNLOADING,
        percent: 0,
        indeterminate: false,
        receivedBytes: 0,
        totalBytes: 0,
        pdfUrl,
        error: ""
      });

      let downloaded = null;
      const maxAttempts = 1 + Math.max(0, Number(maxAutoRetries) || 0);
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          downloaded = await downloadPdfWithProgress({
            userId,
            sheetKey,
            pdfUrl,
            signal: controller.signal,
            assertCurrent,
            fetchImpl,
            throttleMs: policy.progressThrottleMs,
            maxFullPrepareBytes: policy.maxFullPrepareBytes || 0,
            onProgress: ({ receivedBytes, totalBytes, percent, indeterminate, resumed }) => {
              if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) return;
              emit({
                state: SMART_SHEET_STATES.DOWNLOADING,
                receivedBytes,
                totalBytes,
                percent: percent ?? 0,
                indeterminate,
                resumed
              });
            }
          });
          break;
        } catch (attemptError) {
          const canRetry = attempt + 1 < maxAttempts
            && !controller.signal.aborted
            && isForegroundIntentCurrent(intentId, background)
            && assertCurrent.isCurrent()
            && (typeof navigator === "undefined" || navigator.onLine !== false)
            && isTransientDownloadError(attemptError);
          if (!canRetry) throw attemptError;
          const baseDelay = Math.max(0, Number(retryBaseMs) || 0);
          const backoffMs = Math.min(5_000, baseDelay * Math.pow(3, attempt));
          if (backoffMs > 0) {
            await waitWithAbort(backoffMs, controller.signal);
          }
        }
      }

      if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) {
        emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
        return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
      }
      assertCurrent();

      const downloadMs = nowMs() - downloadStartedAt;

      // Step 4: Verify integrity (PDF header signature, size, optional SHA-256).
      const verifyStartedAt = nowMs();
      emit({
        state: SMART_SHEET_STATES.VERIFYING,
        percent: 100,
        indeterminate: false,
        receivedBytes: downloaded.bytes.byteLength,
        totalBytes: downloaded.bytes.byteLength
      });

      if (!downloaded.bytes.byteLength || !hasValidPdfSignature(downloaded.bytes)) {
        throw Object.assign(new Error("Downloaded PDF failed integrity verification."), { code: "integrity" });
      }
      if (downloaded.expectedBytes > 0 && downloaded.bytes.byteLength !== downloaded.expectedBytes) {
        throw Object.assign(new Error("Downloaded PDF was truncated."), { code: "integrity" });
      }
      if (expectedChecksum && globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest("SHA-256", downloaded.bytes);
        const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
        if (actual !== expectedChecksum.toLowerCase()) {
          throw Object.assign(new Error("Downloaded PDF checksum mismatch."), { code: "integrity" });
        }
      }
      const verifyMs = nowMs() - verifyStartedAt;

      if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) {
        emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
        return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
      }
      assertCurrent();

      // Step 5: Atomic save into account-scoped Cache Storage + IndexedDB.
      const saveStartedAt = nowMs();
      emit({ state: SMART_SHEET_STATES.SAVING, percent: 100, indeterminate: false });

      // Stage in-memory bytes immediately so even if storage is unavailable, the
      // user can opt into opening the already-downloaded sheet without re-fetching!
      authorizeCachedPdf(userId, pdfUrl);
      stagePreparedPdfBytes(userId, pdfUrl, downloaded.bytes);

      let storedRecord = null;
      if (!isLocalSheetStorageSupported()) {
        emit({
          state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
          error: "Local storage is unavailable on this browser.",
          canStreamFallback: true,
          pdfUrl
        });
        recordPerfMetric("smart_sheet_prepare", {
          outcome: "storage_unavailable",
          profile: policy.profile,
          sizeBucket: sizeBucketForBytes(downloaded.bytes.byteLength),
          downloadMs,
          verifyMs,
          prepareMs: nowMs() - startedAt
        });
        return {
          opened: false,
          state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
          canStreamFallback: true,
          pdfUrl,
          documentMeta
        };
      }

      try {
        const existingRecord = await findCachedSheetRecord(userId, { pdfUrl, sheetKey });
        storedRecord = await storeVerifiedSmartSheet(userId, {
          itemId: existingRecord?.id || smartSheetItemId(sheetKey),
          sheetKey,
          pdfUrl,
          bytes: downloaded.bytes,
          etag: downloaded.etag,
          checksum: expectedChecksum,
          title: resolvedTitle,
          materialSlug,
          sheetSlug,
          edition,
          source: "smart"
        }, assertCurrent);
      } catch (storageError) {
        if (isStorageFailure(storageError)) {
          emit({
            state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
            error: "Device storage is full or restricted.",
            canStreamFallback: true,
            pdfUrl
          });
          recordPerfMetric("smart_sheet_prepare", {
            outcome: "storage_unavailable",
            profile: policy.profile,
            sizeBucket: sizeBucketForBytes(downloaded.bytes.byteLength),
            downloadMs,
            verifyMs,
            prepareMs: nowMs() - startedAt
          });
          return {
            opened: false,
            state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
            canStreamFallback: true,
            pdfUrl,
            documentMeta
          };
        }
        throw storageError;
      }

      const saveMs = nowMs() - saveStartedAt;
      await readerWarmupPromise;

      if (controller.signal.aborted || !isForegroundIntentCurrent(intentId, background)) {
        emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
        return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
      }

      emit({ state: SMART_SHEET_STATES.READY, percent: 100, cached: false, pdfUrl });
      recordPerfMetric("smart_sheet_prepare", {
        outcome: downloaded.resumed ? "resumed" : "cache_miss",
        profile: policy.profile,
        sizeBucket: sizeBucketForBytes(downloaded.bytes.byteLength),
        downloadMs,
        verifyMs,
        saveMs,
        prepareMs: nowMs() - startedAt
      });
      return {
        opened: isForegroundIntentCurrent(intentId, background),
        state: SMART_SHEET_STATES.READY,
        cached: false,
        resumed: downloaded.resumed,
        pdfUrl,
        record: storedRecord,
        documentMeta
      };
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError" || error?.code === "cancelled") {
        emit({ state: SMART_SHEET_STATES.CANCELLED, error: "" });
        recordPerfMetric("smart_sheet_prepare", { outcome: "cancelled", prepareMs: nowMs() - startedAt });
        return { opened: false, state: SMART_SHEET_STATES.CANCELLED };
      }
      if (error?.code === "too_large_for_device") {
        emit({
          state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
          reason: "too_large_for_device",
          error: error.message || "This sheet is too large for full local caching on this device.",
          canStreamFallback: true,
          pdfUrl: task.snapshot.pdfUrl || ""
        });
        recordPerfMetric("smart_sheet_prepare", { outcome: "too_large_for_device", prepareMs: nowMs() - startedAt });
        return {
          opened: false,
          state: SMART_SHEET_STATES.STORAGE_UNAVAILABLE,
          reason: "too_large_for_device",
          canStreamFallback: true,
          pdfUrl: task.snapshot.pdfUrl || ""
        };
      }
      if (isAccessDeniedError(error)) {
        if (task.snapshot.pdfUrl) await setStoredPdfAccess(userId, task.snapshot.pdfUrl, false).catch(() => undefined);
        emit({ state: SMART_SHEET_STATES.ACCESS_DENIED, error: error.message || "Access denied." });
        recordPerfMetric("smart_sheet_prepare", { outcome: "access_denied", prepareMs: nowMs() - startedAt });
        return { opened: false, state: SMART_SHEET_STATES.ACCESS_DENIED };
      }
      const interrupted = error?.code === "interrupted"
        || error?.name === "TimeoutError"
        || (typeof navigator !== "undefined" && navigator.onLine === false)
        || /network|failed to fetch|load failed|aborted/i.test(String(error?.message || ""));
      const nextState = interrupted ? SMART_SHEET_STATES.INTERRUPTED : SMART_SHEET_STATES.FAILED;
      emit({ state: nextState, error: error?.message || "Could not load this sheet." });
      recordPerfMetric("smart_sheet_prepare", { outcome: "failed", prepareMs: nowMs() - startedAt });
      return { opened: false, state: nextState, error };
    } finally {
      releasePriority();
      if (activeTasks.get(sheetKey) === task) activeTasks.delete(sheetKey);
      if (!background && activeForegroundSheetKey === sheetKey) activeForegroundSheetKey = "";
    }
  })();

  return {
    sheetKey,
    promise: task.promise,
    cancel: () => cancelSmartSheetLoad(sheetKey),
    unsubscribe: () => task.listeners.delete(onStateChange)
  };
}

/**
 * Priority queue for Split Screen multi-sheet preparation so weak devices never
 * saturate bandwidth with 4 simultaneous multi-MB PDF downloads.
 */
export function enqueueSplitSheetLoad(options) {
  return new Promise((resolve, reject) => {
    splitQueue.push({ options: { ...options, background: true }, resolve, reject });
    drainSplitQueue();
  });
}

function drainSplitQueue() {
  const limit = getAdaptivePolicy().splitScreenMaxConcurrentDownloads || 1;
  while (splitInFlight < limit && splitQueue.length > 0) {
    const entry = splitQueue.shift();
    splitInFlight += 1;
    const handle = prepareSheetForOpen(entry.options);
    handle.promise
      .then(entry.resolve, entry.reject)
      .finally(() => {
        splitInFlight = Math.max(0, splitInFlight - 1);
        drainSplitQueue();
      });
  }
}

export const __testing = Object.freeze({
  reset() {
    resetSmartSheetSession();
    splitQueue.length = 0;
    splitInFlight = 0;
  },
  resumeBufferCount: () => resumeBuffers.size,
  activeTaskCount: () => activeTasks.size
});
