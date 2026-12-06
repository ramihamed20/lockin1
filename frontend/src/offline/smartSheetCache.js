import { offlineDatabase } from "./database.js";
import { clearOfflineDownloads, offlineDownloadStats, readOfflinePdfBytes, removeOfflineItem } from "./downloads.js";
import { offlineAccessStatus } from "./lease.js";
import { captureOfflineSession, currentOfflineUserId, mutateOfflineCache } from "./sessionScope.js";
import { SMART_SHEET_MAX_CACHE_BYTES, SMART_SHEET_MIN_HEADROOM_BYTES, SMART_SHEET_QUOTA_SHARE } from "./smartSheetConfig.js";

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const SMART_ITEM_PREFIX = "smart:";

function downloadRecordKey(itemId) {
  return `download:${itemId}`;
}

function pdfCacheName(userId) {
  return `lock-in-private-offline-v1-${userId}`;
}

const storedOfflineDownloads = offlineDownloadStats;

/** Pinned active sheets that LRU eviction must never discard while open. */
const pinnedSheetIds = new Map(); // userId -> Map<itemId, refCount>

let storageEstimateOverride = null;

export function smartSheetItemId(sheetKey) {
  return `${SMART_ITEM_PREFIX}${encodeURIComponent(String(sheetKey || ""))}`;
}

export function isSmartSheetItemId(itemId) {
  return String(itemId || "").startsWith(SMART_ITEM_PREFIX);
}

export function smartCacheUrl(userId, itemId, versionKey = "") {
  const origin = globalThis.location?.origin || "http://lockin.local";
  const suffix = versionKey ? `/${encodeURIComponent(String(versionKey))}` : "";
  return new URL(`/__lockin_offline__/${encodeURIComponent(String(userId))}/${encodeURIComponent(String(itemId))}${suffix}`, origin).href;
}

export function hasValidPdfSignature(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < PDF_SIGNATURE.length) return false;
  for (let i = 0; i < PDF_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PDF_SIGNATURE[i]) return false;
  }
  return true;
}

/** Pin an active open sheet (e.g. reader or Split Screen pane) against LRU eviction. */
export function pinActiveSheet(userId, itemId) {
  if (!userId || !itemId) return () => {};
  const uid = String(userId);
  const key = String(itemId);
  let userPins = pinnedSheetIds.get(uid);
  if (!userPins) {
    userPins = new Map();
    pinnedSheetIds.set(uid, userPins);
  }
  userPins.set(key, (userPins.get(key) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = pinnedSheetIds.get(uid);
    if (!current) return;
    const next = (current.get(key) || 0) - 1;
    if (next <= 0) current.delete(key);
    else current.set(key, next);
    if (current.size === 0) pinnedSheetIds.delete(uid);
  };
}

export function getPinnedSheetIds(userId) {
  const userPins = pinnedSheetIds.get(String(userId || ""));
  return new Set(userPins ? userPins.keys() : []);
}

export function clearPinnedSheets(userId = "") {
  if (!userId) {
    pinnedSheetIds.clear();
    return;
  }
  pinnedSheetIds.delete(String(userId));
}

/**
 * Compute dynamic local PDF cache budget:
 *   min(200 MiB, 20% of estimated available storage after reserving 50 MiB headroom).
 * Falls back conservatively to 200 MiB cap when StorageManager.estimate() is unavailable.
 */
export async function computeSmartCacheBudgetBytes() {
  try {
    const estimate = storageEstimateOverride
      ? await storageEstimateOverride()
      : (typeof navigator !== "undefined" && navigator.storage?.estimate
        ? await navigator.storage.estimate()
        : null);
    if (estimate && Number.isFinite(estimate.quota) && estimate.quota > 0) {
      const usage = Number.isFinite(estimate.usage) ? Math.max(0, estimate.usage) : 0;
      const available = Math.max(0, estimate.quota - usage);
      if (available <= SMART_SHEET_MIN_HEADROOM_BYTES) {
        return Math.min(SMART_SHEET_MAX_CACHE_BYTES, Math.floor(available * SMART_SHEET_QUOTA_SHARE));
      }
      const usableAfterHeadroom = available - SMART_SHEET_MIN_HEADROOM_BYTES;
      return Math.min(SMART_SHEET_MAX_CACHE_BYTES, Math.floor(usableAfterHeadroom * SMART_SHEET_QUOTA_SHARE));
    }
  } catch {
    // Safari / restricted contexts without storage.estimate fall back to the fixed cap.
  }
  return SMART_SHEET_MAX_CACHE_BYTES;
}

/** Return true if Cache Storage and IndexedDB are usable for local sheet storage. */
export function isLocalSheetStorageSupported() {
  return typeof globalThis.caches !== "undefined" && typeof globalThis.caches.open === "function";
}

/**
 * Find any stored download record (offline manifest OR smart cache) matching
 * either a pdfUrl or a smartSheetItemId.
 */
export async function findCachedSheetRecord(userId, { itemId = "", pdfUrl = "", sheetKey = "" } = {}) {
  if (!userId) return null;
  if (itemId) {
    const direct = await offlineDatabase.get(userId, downloadRecordKey(itemId)).catch(() => null);
    if (direct?.complete && direct.cacheKey) return direct;
  }
  if (sheetKey) {
    const smartId = smartSheetItemId(sheetKey);
    const smart = await offlineDatabase.get(userId, downloadRecordKey(smartId)).catch(() => null);
    if (smart?.complete && smart.cacheKey) return smart;
  }
  if (pdfUrl) {
    const summary = await storedOfflineDownloads(userId).catch(() => ({ items: [] }));
    const match = summary.items.find((record) =>
      record?.complete && record.cacheKey && (record.pdfUrl === pdfUrl || record.downloadUrl === pdfUrl)
    );
    if (match) return match;
  }
  return null;
}

/** Touch lastAccessedAt for accurate LRU eviction ordering. */
export async function touchCachedSheetRecord(userId, itemId, assertCurrent = captureOfflineSession(userId)) {
  if (!userId || !itemId) return;
  try {
    const key = downloadRecordKey(itemId);
    const record = await offlineDatabase.get(userId, key);
    if (!record || !record.complete) return;
    await offlineDatabase.putScoped(userId, key, {
      ...record,
      lastAccessedAt: Date.now()
    }, assertCurrent);
  } catch {
    // Non-fatal metadata update.
  }
}

/**
 * Read and verify a locally cached PDF (either manifest or smart-cached) for `userId`.
 * Enforces:
 *   - active account session scope
 *   - online authorization OR valid Ed25519 offline lease
 *   - optional ETag / checksum / version match
 *   - non-empty bytes with valid `%PDF-` header signature
 * Automatically removes corrupted/empty entries so the caller cleanly redownloads.
 */
export async function readVerifiedCachedSheet(userId, {
  itemId = "",
  pdfUrl = "",
  sheetKey = "",
  expectedEtag = "",
  expectedChecksum = "",
  onlineAuthorized = false
} = {}) {
  if (!userId || currentOfflineUserId() !== String(userId)) return null;
  if (!isLocalSheetStorageSupported()) return null;

  const record = await findCachedSheetRecord(userId, { itemId, pdfUrl, sheetKey });
  if (!record || !record.complete || !record.cacheKey) return null;

  // Enforce version consistency when server provided ETag or SHA-256 checksum.
  const storedSha = record.sha256 || (isSmartSheetItemId(record.id) ? "" : record.checksum);
  if (expectedChecksum && storedSha && storedSha.toLowerCase() !== expectedChecksum.toLowerCase()) {
    return null;
  }
  if (expectedEtag && record.etag && record.etag !== expectedEtag) {
    return null;
  }

  // Enforce authorization before touching cached bytes.
  if (!onlineAuthorized) {
    const access = await offlineAccessStatus(userId).catch(() => ({ available: false }));
    if (!access.available) return null;
  }

  // If this is a standard manifest item (non-smart), reuse downloads.js reader for full consistency.
  if (!isSmartSheetItemId(record.id) && record.checksum) {
    const bytes = await readOfflinePdfBytes(userId, record.id, { onlineAuthorized }).catch(() => null);
    if (bytes && hasValidPdfSignature(bytes)) {
      void touchCachedSheetRecord(userId, record.id).catch(() => undefined);
      return { bytes, record };
    }
    return null;
  }

  try {
    const cache = await globalThis.caches.open(pdfCacheName(userId));
    const response = await cache.match(record.cacheKey);
    if (!response) {
      await removeOfflineItem(userId, record.id).catch(() => undefined);
      return null;
    }
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (!bytes.byteLength || !hasValidPdfSignature(bytes) || (record.storedSize && bytes.byteLength !== record.storedSize)) {
      await removeOfflineItem(userId, record.id).catch(() => undefined);
      return null;
    }
    void touchCachedSheetRecord(userId, record.id).catch(() => undefined);
    return { bytes, record };
  } catch {
    return null;
  }
}

/**
 * Evict least-recently-used unpinned PDF entries until `used + neededBytes <= budget`.
 * Prefers evicting auto/smart-cached sheets before explicitly user-saved offline sheets,
 * and NEVER touches annotations, highlights, notes, bookmarks, or study progress.
 */
export async function ensureSmartCacheCapacity(userId, neededBytes, {
  pinnedIds = null,
  assertCurrent = captureOfflineSession(userId)
} = {}) {
  assertCurrent();
  const budget = await computeSmartCacheBudgetBytes();
  if (budget <= 0 || neededBytes > budget) {
    return { ok: false, evicted: 0, budgetBytes: budget };
  }
  const summary = await storedOfflineDownloads(userId);
  const pinned = new Set([...getPinnedSheetIds(userId), ...(pinnedIds || [])]);
  let used = summary.bytes;
  if (used + neededBytes <= budget) {
    return { ok: true, evicted: 0, budgetBytes: budget };
  }

  // Sort candidates: unpinned only; smart-cached sheets first, then oldest lastAccessedAt/downloadedAt.
  const candidates = summary.items
    .filter((item) => item?.cacheKey && !pinned.has(item.id))
    .sort((a, b) => {
      const aSmart = a.source === "smart" || isSmartSheetItemId(a.id) ? 0 : 1;
      const bSmart = b.source === "smart" || isSmartSheetItemId(b.id) ? 0 : 1;
      if (aSmart !== bSmart) return aSmart - bSmart;
      const aTime = Number(a.lastAccessedAt || a.downloadedAt || 0);
      const bTime = Number(b.lastAccessedAt || b.downloadedAt || 0);
      return aTime - bTime;
    });

  let evicted = 0;
  for (const candidate of candidates) {
    assertCurrent();
    if (used + neededBytes <= budget) break;
    await removeOfflineItem(userId, candidate.id);
    used = Math.max(0, used - (candidate.storedSize || 0));
    evicted += 1;
  }

  return { ok: used + neededBytes <= budget, evicted, budgetBytes: budget };
}

/**
 * Atomically store a verified PDF into account-scoped Cache Storage + IndexedDB metadata.
 * Rolls back cache entries if metadata fails; leaves no half-written records on error.
 */
export async function storeVerifiedSmartSheet(userId, {
  itemId,
  sheetKey = "",
  pdfUrl,
  bytes,
  etag = "",
  checksum = "",
  title = "",
  materialSlug = "",
  sheetSlug = "",
  edition = "",
  source = "smart"
}, assertCurrent = captureOfflineSession(userId)) {
  assertCurrent();
  if (!isLocalSheetStorageSupported()) {
    throw Object.assign(new Error("Local cache storage is unavailable."), { code: "storage_unavailable" });
  }
  if (!hasValidPdfSignature(bytes)) {
    throw Object.assign(new Error("PDF integrity check failed."), { code: "integrity" });
  }

  const resolvedId = itemId || smartSheetItemId(sheetKey || pdfUrl);
  const versionKey = checksum || String(etag || "").replace(/^"|"$/g, "") || `len-${bytes.byteLength}`;
  const cacheKey = smartCacheUrl(userId, resolvedId, versionKey);

  const capacity = await ensureSmartCacheCapacity(userId, bytes.byteLength, {
    pinnedIds: [resolvedId],
    assertCurrent
  });
  if (!capacity.ok) {
    const err = new Error("Not enough local cache space for this sheet.");
    err.name = "QuotaExceededError";
    err.code = "storage_unavailable";
    throw err;
  }

  const blob = new Blob([bytes], { type: "application/pdf" });
  return mutateOfflineCache(userId, async () => {
    assertCurrent();
    const recordKey = downloadRecordKey(resolvedId);
    const previous = await offlineDatabase.get(userId, recordKey);
    const cache = await globalThis.caches.open(pdfCacheName(userId));
    try {
      await cache.put(cacheKey, new Response(blob, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(bytes.byteLength)
        }
      }));
    } catch (error) {
      throw Object.assign(error || new Error("Storage write failed."), { code: "storage_unavailable" });
    }
    const now = Date.now();
    const record = {
      id: resolvedId,
      type: "sheet",
      source,
      sheetKey: sheetKey || resolvedId,
      pdfUrl,
      downloadUrl: pdfUrl,
      title,
      materialSlug,
      sheetSlug,
      edition,
      etag: etag || "",
      sha256: checksum || "",
      checksum: versionKey,
      cacheKey,
      storedSize: bytes.byteLength,
      downloadedAt: now,
      lastAccessedAt: now,
      complete: true
    };
    try {
      await offlineDatabase.putScoped(userId, recordKey, record, assertCurrent);
    } catch (error) {
      await cache.delete(cacheKey).catch(() => undefined);
      throw error;
    }
    if (previous?.cacheKey && previous.cacheKey !== cacheKey) {
      await cache.delete(previous.cacheKey).catch(() => undefined);
    }
    return record;
  });
}

/** Remove any incomplete or orphaned cache entries for this account. */
export async function cleanupIncompleteSmartEntries(userId) {
  if (!userId || !isLocalSheetStorageSupported()) return 0;
  let removed = 0;
  try {
    const assertCurrent = captureOfflineSession(userId);
    const keys = await offlineDatabase.keys(userId);
    const validCacheKeys = new Set();
    for (const key of keys) {
      if (!String(key).startsWith("download:")) continue;
      const record = await offlineDatabase.get(userId, key);
      if (!record?.complete) {
        await offlineDatabase.deleteScoped(userId, key, assertCurrent).catch(() => undefined);
        removed += 1;
      } else if (record.cacheKey) {
        validCacheKeys.add(record.cacheKey);
      }
    }
    const cache = await globalThis.caches.open(pdfCacheName(userId));
    const cachedRequests = await cache.keys();
    for (const req of cachedRequests) {
      const path = new URL(req.url, "http://lockin.local").pathname;
      if (!validCacheKeys.has(path)) {
        await cache.delete(req).catch(() => undefined);
        removed += 1;
      }
    }
  } catch {
    // Cleanup is best-effort.
  }
  return removed;
}

/**
 * Lightweight metadata-only lookup of locally prepared sheet keys/slugs so
 * sheet cards and edition rows can render a subtle "Ready locally" badge
 * without opening Cache Storage or reading any PDF binaries.
 */
export async function listCachedSheetKeys(userId) {
  const keys = new Set();
  if (!userId) return keys;
  try {
    const downloads = await storedOfflineDownloads(userId);
    for (const item of downloads.items || []) {
      if (item.accessAllowed === false) continue;
      if (item.sheetKey) keys.add(String(item.sheetKey));
      if (item.materialSlug && item.sheetSlug) {
        keys.add(`${item.materialSlug}/${item.sheetSlug}`);
        if (item.edition) keys.add(`${item.materialSlug}/${item.sheetSlug}#${item.edition}`);
      }
      if (item.downloadUrl) keys.add(String(item.downloadUrl));
    }
  } catch {
    // Best-effort UI hint only.
  }
  return keys;
}

/**
 * Storage summary for Settings: separates cached sheets and shows current budget.
 * Never counts or touches annotations, highlights, notes, or study progress.
 */
export async function getSmartSheetStorageSummary(userId) {
  const [downloads, budgetBytes] = await Promise.all([
    storedOfflineDownloads(userId).catch(() => ({ count: 0, bytes: 0, items: [] })),
    computeSmartCacheBudgetBytes()
  ]);
  const smartItems = downloads.items.filter((item) => item.source === "smart" || isSmartSheetItemId(item.id));
  const smartBytes = smartItems.reduce((sum, item) => sum + (item.storedSize || 0), 0);
  return {
    totalBytes: downloads.bytes,
    totalCount: downloads.count,
    smartBytes,
    smartCount: smartItems.length,
    budgetBytes,
    smartItems: smartItems.sort((a, b) => Number(b.lastAccessedAt || 0) - Number(a.lastAccessedAt || 0))
  };
}

/**
 * Clear ONLY cached sheet PDFs (both smart-cached and offline-downloaded PDFs)
 * without touching student annotations, notes, bookmarks, or study progress.
 */
export async function clearSmartSheetCacheOnly(userId, { smartOnly = true } = {}) {
  if (!userId) return 0;
  if (!smartOnly) {
    await clearOfflineDownloads(userId);
    return -1;
  }
  const summary = await storedOfflineDownloads(userId).catch(() => ({ items: [] }));
  const smartItems = summary.items.filter((item) => item.source === "smart" || isSmartSheetItemId(item.id));
  for (const item of smartItems) {
    await removeOfflineItem(userId, item.id);
  }
  return smartItems.length;
}

export const __testing = Object.freeze({
  setStorageEstimateOverride(fn) {
    storageEstimateOverride = fn;
  },
  reset() {
    storageEstimateOverride = null;
    pinnedSheetIds.clear();
  }
});
