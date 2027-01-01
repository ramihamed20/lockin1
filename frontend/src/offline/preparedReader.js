import { hasActiveReaderLoads, readOfflinePdfBytesByUrl } from "./downloads.js";
import { isOfflinePdfUrl, offlinePdfItemId } from "./pdfUrl.js";
import { readOfflinePdfBytes } from "./downloads.js";
import { captureOfflineSession } from "./sessionScope.js";

/**
 * Single-slot account-scoped Instant Reader preparation.
 *
 * Prepares at most ONE most-likely locally stored PDF ahead of opening:
 * - Warms PDF.js + its shared worker
 * - Reads and SHA-256 verifies the local bytes
 * - Parses the document and measures only the target visible page geometry
 *
 * Strict memory and iOS/iPadOS safety:
 * - Never keeps more than one prepared document in memory
 * - Destroys previous unclaimed document immediately on navigation/new target
 * - Auto-evicts after 45s idle or when tab becomes hidden
 * - Skips preparation on low-memory devices, Save-Data, or active reader gestures
 * - Strictly fenced to the active account session (cleared on logout/switch)
 */

export const PREPARED_TTL_MS = 45_000;

let preparedSlot = null;
let evictTimer = null;
let readerGestureDepth = 0;
let visibilityBound = false;

export function setReaderGestureActive(active) {
  if (active) {
    readerGestureDepth += 1;
  } else {
    readerGestureDepth = Math.max(0, readerGestureDepth - 1);
  }
}

export function isReaderGestureActive() {
  return readerGestureDepth > 0;
}

export function canPrepareReaderOnDevice() {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  const nav = /** @type {any} */ (globalThis.navigator);
  if (nav?.connection?.saveData) return false;
  if (Number(nav?.deviceMemory) > 0 && Number(nav.deviceMemory) <= 2) return false;
  return true;
}

function clearEvictTimer() {
  if (evictTimer !== null) {
    globalThis.clearTimeout(evictTimer);
    evictTimer = null;
  }
}

function destroySlot(slot) {
  if (!slot) return;
  slot.cancelled = true;
  if (slot.loadingTask) {
    void slot.loadingTask.destroy().catch(() => undefined);
    slot.loadingTask = null;
  }
  slot.documentProxy = null;
}

export function clearPreparedReader(reason = "clear") {
  clearEvictTimer();
  const prev = preparedSlot;
  preparedSlot = null;
  if (prev) {
    prev.evictReason = reason;
    destroySlot(prev);
  }
}

function bindVisibilityCleanup() {
  if (visibilityBound || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  visibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") clearPreparedReader("hidden");
  });
}

function scheduleEviction(slot) {
  clearEvictTimer();
  evictTimer = globalThis.setTimeout(() => {
    if (preparedSlot === slot) clearPreparedReader("ttl");
  }, PREPARED_TTL_MS);
  /** @type {any} */ (evictTimer)?.unref?.();
}

async function measureEssentialPages(pdfDocument, targetPage, isCancelled) {
  const total = pdfDocument.numPages;
  const clamped = Math.max(1, Math.min(total, Math.round(targetPage || 1)));
  const pagesToMeasure = clamped === 1 ? [1] : [clamped, 1];
  const geometry = new Map();
  for (const pageNumber of pagesToMeasure) {
    if (isCancelled()) return geometry;
    const page = await pdfDocument.getPage(pageNumber);
    if (isCancelled()) return geometry;
    const viewport = page.getViewport({ scale: 1 });
    geometry.set(pageNumber, { width: viewport.width, height: viewport.height });
  }
  return geometry;
}

/**
 * Prepare a single likely-next PDF document in the background.
 * Only parses locally stored PDFs (never starts speculative network PDF fetches).
 * If the PDF is not yet local, still warms PDF.js + its shared worker.
 * @param {{ userId?: string, pdfUrl?: string, targetPage?: number, onlineOnly?: boolean, onlineAuthorized?: boolean, loadPdfAdapter?: (() => Promise<any>) | null }} [options]
 */
export async function prepareReaderDocument({
  userId = "",
  pdfUrl = "",
  targetPage = 1,
  onlineOnly = false,
  onlineAuthorized = true,
  loadPdfAdapter = null,
} = {}) {
  if (!userId || !pdfUrl || onlineOnly) return null;
  if (!canPrepareReaderOnDevice() || isReaderGestureActive() || hasActiveReaderLoads()) return null;
  bindVisibilityCleanup();

  const uid = String(userId);
  if (
    preparedSlot
    && preparedSlot.userId === uid
    && preparedSlot.pdfUrl === pdfUrl
    && !preparedSlot.cancelled
    && preparedSlot.assertCurrent.isCurrent()
    && Date.now() - preparedSlot.createdAt < PREPARED_TTL_MS
  ) {
    return preparedSlot.promise;
  }

  let assertCurrent;
  try {
    assertCurrent = captureOfflineSession(uid);
  } catch {
    return null;
  }

  // Strictly enforce single-slot memory bound: destroy any previous prepared PDF.
  clearPreparedReader("replaced");

  const slot = {
    userId: uid,
    pdfUrl,
    targetPage: Math.max(1, Math.round(targetPage || 1)),
    assertCurrent,
    cancelled: false,
    createdAt: Date.now(),
    loadingTask: null,
    documentProxy: null,
    geometry: null,
    totalPages: 0,
    timing: { storageMs: 0, integrityMs: 0, libraryMs: 0, parseMs: 0, geometryMs: 0 },
    promise: null,
  };
  preparedSlot = slot;
  const isCancelled = () => slot.cancelled || preparedSlot !== slot || !assertCurrent.isCurrent();

  slot.promise = (async () => {
    const perf = globalThis.performance;
    try {
      const tLib0 = perf ? perf.now() : 0;
      const adapter = loadPdfAdapter
        ? await loadPdfAdapter()
        : await import("../workspace/catalog/pdfJsAdapter.js");
      const pdfjs = await adapter.loadPdfLibrary();
      if (isCancelled()) return null;
      const worker = typeof adapter.getSharedPdfWorker === "function" ? adapter.getSharedPdfWorker(pdfjs) : undefined;
      if (perf) slot.timing.libraryMs = Math.round(perf.now() - tLib0);

      // Only prepare PDFs that are already stored locally on device.
      const bytes = isOfflinePdfUrl(pdfUrl)
        ? await readOfflinePdfBytes(uid, offlinePdfItemId(pdfUrl), { timing: slot.timing }).catch(() => null)
        : await readOfflinePdfBytesByUrl(uid, pdfUrl, { onlineAuthorized, timing: slot.timing }).catch(() => null);
      if (!bytes || isCancelled()) {
        if (preparedSlot === slot) clearPreparedReader("not-local");
        return null;
      }

      if (isReaderGestureActive() || hasActiveReaderLoads()) {
        if (preparedSlot === slot) clearPreparedReader("yield");
        return null;
      }

      const tParse0 = perf ? perf.now() : 0;
      const docParams = worker ? { data: bytes, worker } : { data: bytes };
      const loadingTask = adapter.openPdfDocument ? adapter.openPdfDocument(pdfjs, docParams) : pdfjs.getDocument(docParams);
      slot.loadingTask = loadingTask;
      const nextDocument = await loadingTask.promise;
      if (isCancelled()) {
        void loadingTask.destroy().catch(() => undefined);
        return null;
      }
      if (perf) slot.timing.parseMs = Math.round(perf.now() - tParse0);

      const tGeom0 = perf ? perf.now() : 0;
      const geometry = await measureEssentialPages(nextDocument, slot.targetPage, isCancelled);
      if (isCancelled()) {
        void loadingTask.destroy().catch(() => undefined);
        return null;
      }
      if (perf) slot.timing.geometryMs = Math.round(perf.now() - tGeom0);

      slot.documentProxy = nextDocument;
      slot.geometry = geometry;
      slot.totalPages = nextDocument.numPages;
      slot.createdAt = Date.now();
      scheduleEviction(slot);
      return slot;
    } catch {
      if (preparedSlot === slot) clearPreparedReader("error");
      return null;
    }
  })();

  return slot.promise;
}

/**
 * Atomically claim the prepared document if it matches the active user and URL.
 * Ownership of loadingTask.destroy() transfers to the caller on hit.
 */
export async function claimPreparedReaderDocument(userId, pdfUrl) {
  const slot = preparedSlot;
  if (!slot || !userId || !pdfUrl) return null;
  if (slot.userId !== String(userId) || slot.pdfUrl !== pdfUrl || slot.cancelled) return null;
  if (!slot.assertCurrent.isCurrent()) {
    clearPreparedReader("session-changed");
    return null;
  }
  const ready = slot.documentProxy ? slot : await slot.promise;
  if (!ready || preparedSlot !== slot || slot.cancelled || !slot.documentProxy) return null;
  if (!slot.assertCurrent.isCurrent() || Date.now() - slot.createdAt > PREPARED_TTL_MS) {
    clearPreparedReader("expired");
    return null;
  }
  clearEvictTimer();
  preparedSlot = null;
  return {
    loadingTask: slot.loadingTask,
    documentProxy: slot.documentProxy,
    geometry: slot.geometry,
    totalPages: slot.totalPages,
    targetPage: slot.targetPage,
    timing: { ...slot.timing },
  };
}

/** Inspection helper for tests and diagnostics. */
export function getPreparedReaderState() {
  if (!preparedSlot) return null;
  return {
    userId: preparedSlot.userId,
    pdfUrl: preparedSlot.pdfUrl,
    ready: Boolean(preparedSlot.documentProxy),
    totalPages: preparedSlot.totalPages,
    targetPage: preparedSlot.targetPage,
  };
}
