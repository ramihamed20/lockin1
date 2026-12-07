import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { buildSheetKey, isSmartSheetLoadingEnabled } from "../offline/smartSheetConfig.js";
import {
  cancelActiveOriginTransition,
  captureOriginRect,
  preloadWorkspaceModules,
  startOriginTransition
} from "../lib/originTransition.js";

let loaderModulePromise = null;
function loadSmartSheetLoader() {
  if (!loaderModulePromise) {
    loaderModulePromise = import("../offline/smartSheetLoader.js");
  }
  return loaderModulePromise;
}

const BUSY_STATES = new Set(["checking_access", "downloading", "verifying", "saving"]);

/**
 * Shared React hook for in-place Smart Sheet Loading on sheet cards/rows.
 *
 * When enabled and a student clicks an eligible sheet:
 *   - Prevents navigating to an empty reader screen while uncached.
 *   - Concurrently preloads Focus Workspace chunks to eliminate Suspense flashes.
 *   - Runs `prepareSheetForOpen` showing a slim progress bar right below the clicked sheet.
 *   - Expands smoothly from the triggering button/card into the workspace when ready.
 *   - Deduplicates rapid repeated taps and supports cancel, retry, and stream fallback.
 */
export function useSmartSheetOpen(userId) {
  const navigate = useNavigate();
  const [snapshots, setSnapshots] = useState(() => ({}));
  const [cachedKeys, setCachedKeys] = useState(() => new Set());
  const activeHandlesRef = useRef(new Map());
  const inFlightRef = useRef(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const handles = activeHandlesRef.current;
    const inFlight = inFlightRef.current;
    if (userId && isSmartSheetLoadingEnabled()) {
      void import("../offline/smartSheetCache.js")
        .then(({ listCachedSheetKeys }) => listCachedSheetKeys(userId))
        .then((keys) => {
          if (mountedRef.current && keys?.size) setCachedKeys(keys);
        })
        .catch(() => undefined);
    }
    return () => {
      mountedRef.current = false;
      for (const handle of handles.values()) {
        handle.unsubscribe?.();
      }
      handles.clear();
      inFlight.clear();
    };
  }, [userId]);

  const clearSnapshot = useCallback((sheetKey) => {
    if (!mountedRef.current) return;
    setSnapshots((prev) => {
      if (!(sheetKey in prev)) return prev;
      const next = { ...prev };
      delete next[sheetKey];
      return next;
    });
  }, []);

  const openSheet = useCallback((target) => {
    const {
      to,
      state = undefined,
      materialSlug = "",
      sheetSlug = "",
      edition = "",
      title = "",
      pdfUrl = "",
      checksum = "",
      onlineOnly = false,
      triggerEl = null
    } = target;

    // Capture trigger geometry synchronously on user gesture before async prep.
    const capturedOrigin = captureOriginRect(triggerEl);
    const isWorkspaceRoute = typeof to === "string" && (to.endsWith("/workspace") || to.endsWith("/summary"));
    const preload = isWorkspaceRoute ? preloadWorkspaceModules : null;
    if (preload) void preload();

    if (!isSmartSheetLoadingEnabled() || !userId || !to) {
      return startOriginTransition({
        origin: capturedOrigin,
        triggerEl,
        routeKey: String(to || ""),
        preload,
        navigate: () => navigate(to, { state })
      }).then(() => ({ opened: true, fallback: true }));
    }

    const sheetKey = buildSheetKey({ materialSlug, sheetSlug, edition, pdfUrl });
    const existing = inFlightRef.current.get(sheetKey);
    if (existing) return existing;

    const promise = loadSmartSheetLoader().then(({ prepareSheetForOpen }) => {
      const handle = prepareSheetForOpen({
        userId,
        materialSlug,
        sheetSlug,
        edition,
        title,
        pdfUrl,
        checksum,
        onlineOnly,
        onStateChange: (snapshot) => {
          if (!mountedRef.current) return;
          setSnapshots((prev) => {
            // Clear any other stale busy indicators when switching sheets.
            const next = {};
            for (const [k, v] of Object.entries(prev)) {
              if (k !== sheetKey && v?.state && BUSY_STATES.has(v.state)) {
                continue;
              }
              next[k] = v;
            }
            next[sheetKey] = snapshot;
            return next;
          });
        }
      });

      activeHandlesRef.current.set(sheetKey, handle);
      return handle.promise.then((result) => {
        if (activeHandlesRef.current.get(sheetKey) === handle) {
          activeHandlesRef.current.delete(sheetKey);
        }
        if (result?.opened && mountedRef.current) {
          clearSnapshot(sheetKey);
          const freshOrigin = captureOriginRect(triggerEl) || capturedOrigin;
          return startOriginTransition({
            origin: freshOrigin,
            triggerEl,
            routeKey: to,
            preload,
            navigate: () => navigate(to, {
              state: {
                ...(state || {}),
                smartSheetPrepared: true,
                smartSheetCached: Boolean(result.cached)
              }
            })
          }).then(() => result);
        }
        return result;
      });
    }).finally(() => {
      if (inFlightRef.current.get(sheetKey) === promise) {
        inFlightRef.current.delete(sheetKey);
      }
    });

    inFlightRef.current.set(sheetKey, promise);
    return promise;
  }, [clearSnapshot, navigate, userId]);

  const cancelSheet = useCallback((sheetKey) => {
    inFlightRef.current.delete(sheetKey);
    cancelActiveOriginTransition();
    void loadSmartSheetLoader()
      .then(({ cancelSmartSheetLoad }) => cancelSmartSheetLoad(sheetKey))
      .catch(() => undefined);
    clearSnapshot(sheetKey);
  }, [clearSnapshot]);

  const openWithoutSaving = useCallback((to, state, sheetKey, triggerEl = null) => {
    clearSnapshot(sheetKey);
    const isWorkspaceRoute = typeof to === "string" && (to.endsWith("/workspace") || to.endsWith("/summary"));
    void startOriginTransition({
      triggerEl,
      routeKey: String(to || ""),
      preload: isWorkspaceRoute ? preloadWorkspaceModules : null,
      navigate: () => navigate(to, {
        state: {
          ...(state || {}),
          smartSheetPrepared: true,
          smartSheetStreamFallback: true
        }
      })
    });
  }, [clearSnapshot, navigate]);

  const isCached = useCallback((descriptor) => {
    if (!descriptor || cachedKeys.size === 0) return false;
    const key = buildSheetKey(descriptor);
    if (key && cachedKeys.has(key)) return true;
    if (descriptor.materialSlug && descriptor.sheetSlug) {
      return cachedKeys.has(`${descriptor.materialSlug}/${descriptor.sheetSlug}`);
    }
    return false;
  }, [cachedKeys]);

  return {
    snapshots,
    openSheet,
    cancelSheet,
    openWithoutSaving,
    isCached,
    snapshotFor: (descriptor) => snapshots[buildSheetKey(descriptor)] || null
  };
}
