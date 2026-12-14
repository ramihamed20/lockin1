import { useRef, useState } from "react";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { useAsyncData } from "./useAsyncData.js";
import { isOfflinePdfUrl } from "../offline/pdfUrl.js";
import { resolveSheet, resolveSummary } from "../offline/resolver.js";
import { loadReaderDocument } from "../offline/readerDocument.js";
import { setOfflinePriorityContext } from "../offline/coordinator.js";
import { prepareReaderDocument } from "../offline/preparedReader.js";
import { captureOfflineSession } from "../offline/sessionScope.js";

const DOCUMENT_CACHE_TTL_MS = 20_000;
const DOCUMENT_CACHE_MAX_ENTRIES = 30;
const documentCache = new Map();

function documentKey(materialSlug, sheetSlug, view = "", ownerKey = "") {
  return `${ownerKey}|${materialSlug}|${sheetSlug}|${view}`;
}

export function clearCatalogDocumentCache(ownerKey = "") {
  if (!ownerKey) {
    documentCache.clear();
    return;
  }
  const prefix = `${ownerKey}|`;
  for (const key of documentCache.keys()) {
    if (key.startsWith(prefix)) documentCache.delete(key);
  }
}

function getCachedDescriptor(key) {
  const entry = documentCache.get(key);
  if (!entry) return null;
  if (entry.assertCurrent && !entry.assertCurrent.isCurrent()) {
    documentCache.delete(key);
    return null;
  }
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    documentCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedDescriptor(key, entry) {
  documentCache.set(key, entry);
  if (documentCache.size > DOCUMENT_CACHE_MAX_ENTRIES) {
    documentCache.delete(documentCache.keys().next().value);
  }
}

function loadCatalogDocument(materialSlug, sheetSlug, view = "", ownerKey = "", onRefresh) {
  const key = documentKey(materialSlug, sheetSlug, view, ownerKey);
  const online = () => {
    const cached = getCachedDescriptor(key);
    if (cached) {
      return cached.promise ? cached.promise : Promise.resolve(cached.value);
    }
    let assertCurrent = null;
    if (ownerKey) {
      try { assertCurrent = captureOfflineSession(ownerKey); } catch { assertCurrent = null; }
    }
    const promise = catalogWorkspaceApi.resolve(materialSlug, sheetSlug, { view })
      .then((value) => {
        if (documentCache.get(key)?.promise === promise) {
          if (!assertCurrent || assertCurrent.isCurrent()) {
            setCachedDescriptor(key, {
              value,
              assertCurrent,
              expiresAt: Date.now() + DOCUMENT_CACHE_TTL_MS,
            });
          } else {
            documentCache.delete(key);
          }
        }
        return value;
      })
      .catch((error) => {
        if (documentCache.get(key)?.promise === promise) documentCache.delete(key);
        throw error;
      });
    setCachedDescriptor(key, { promise, assertCurrent, expiresAt: 0 });
    return promise;
  };
  // Keep the old offline-only fallback for a cold start that is already down.
  const network = () => (view === "summary"
    ? resolveSummary(ownerKey, materialSlug, sheetSlug, online)
    : resolveSheet(ownerKey, materialSlug, sheetSlug, online));
  return loadReaderDocument(ownerKey, { materialSlug, sheetSlug, view: view === "summary" ? "summary" : "study" }, network, onRefresh);
}

export function preloadCatalogDocument(materialSlug, sheetSlug, view = "", ownerKey = "", { prepareReader = false } = {}) {
  if (!materialSlug || !sheetSlug) return Promise.resolve(undefined);
  if (ownerKey) {
    setOfflinePriorityContext(ownerKey, {
      pendingSheetSlug: sheetSlug,
      activeMaterialSlug: materialSlug,
    });
  }
  return loadCatalogDocument(materialSlug, sheetSlug, view, ownerKey)
    .then((payload) => {
      const doc = payload?.document;
      if (ownerKey && doc?.view_url) {
        setOfflinePriorityContext(ownerKey, { pendingUrl: doc.view_url });
        if (prepareReader) {
          void prepareReaderDocument({
            userId: ownerKey,
            pdfUrl: doc.view_url,
            onlineAuthorized: doc.offline !== true,
          }).catch(() => undefined);
        }
      }
      return payload;
    })
    .catch(() => undefined);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Only a same-origin managed-file view, which Django authorizes per request.
const VIEW_URL_PATTERN = /^\/api\/v1\/files\/[0-9a-f-]+\/view$/i;

/**
 * @param {unknown} payload
 * @returns {{ id: string, versionId: string, fileId: string, offline: boolean, viewUrl: string, checksum: string, allowExport: boolean } | null}
 */
export function parseCatalogDocument(payload) {
  const document = payload && typeof payload === "object" ? /** @type {any} */ (payload).document : null;
  if (
    !document
    || !UUID_PATTERN.test(String(document.id))
    || !UUID_PATTERN.test(String(document.document_version_id))
    || !(VIEW_URL_PATTERN.test(String(document.view_url)) || (document.offline === true && isOfflinePdfUrl(document.view_url)))
  ) {
    return null;
  }
  // Offline copies cannot verify a newly changed admin policy. Keep reading
  // available, but require a live authorization for fresh file exports.
  return { id: document.id, versionId: document.document_version_id, fileId: String(document.file_id || ""), offline: document.offline === true, viewUrl: document.view_url, checksum: String(document.checksum_sha256 || ""), allowExport: document.offline !== true && document.allow_export !== false };
}

/**
 * Resolves a catalog sheet to the server document behind it: the protected PDF
 * and the identifiers its workspace state and annotations are stored under.
 * @param {string} materialSlug
 * @param {string} sheetSlug
 * @param {string} [view] "summary" opens that document's Sheet Summary instead.
 */
export function useCatalogDocument(materialSlug, sheetSlug, view = "", ownerKey = "") {
  const key = documentKey(materialSlug, sheetSlug, view, ownerKey);
  const generation = useRef(0);
  const [fresh, setFresh] = useState(null);
  const result = useAsyncData(
    async (signal) => {
      const run = ++generation.current;
      if (ownerKey && materialSlug && sheetSlug) {
        setOfflinePriorityContext(ownerKey, {
          openedSheetSlug: sheetSlug,
          activeMaterialSlug: materialSlug,
        });
      }
      const onRefresh = (value) => {
        if (!signal?.aborted && generation.current === run) setFresh({ key, run, ...value });
      };
      const payload = materialSlug && sheetSlug ? await loadCatalogDocument(materialSlug, sheetSlug, view, ownerKey, onRefresh) : null;
      return { key, run, payload };
    },
    [materialSlug, sheetSlug, view, ownerKey]
  );
  const current = result.data?.key === key ? result.data : null;
  const refreshed = fresh?.key === key && fresh?.run === current?.run ? fresh : null;
  const payload = refreshed ? refreshed.payload : current?.payload;
  return {
    document: result.loading ? null : parseCatalogDocument(payload),
    loading: result.loading || (!result.error && !current),
    error: refreshed?.error?.message || result.error,
    reload: () => {
      documentCache.delete(key);
      result.reload();
    }
  };
}
