import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { buildSheetKey, isSmartSheetLoadingEnabled } from "../offline/smartSheetConfig.js";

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
 *   - Runs `prepareSheetForOpen` showing a slim progress bar right below the clicked sheet.
 *   - Auto-opens the reader route immediately when `opened === true`.
 *   - Supports cancel, retry, and opt-in stream-without-saving fallback.
 */
export function useSmartSheetOpen(userId) {
  const navigate = useNavigate();
  const [snapshots, setSnapshots] = useState(() => ({}));
  const [cachedKeys, setCachedKeys] = useState(() => new Set());
  const activeHandlesRef = useRef(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const handles = activeHandlesRef.current;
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
      onlineOnly = false
    } = target;

    if (!isSmartSheetLoadingEnabled() || !userId || !to) {
      navigate(to, { state });
      return Promise.resolve({ opened: true, fallback: true });
    }

    const sheetKey = buildSheetKey({ materialSlug, sheetSlug, edition, pdfUrl });
    return loadSmartSheetLoader().then(({ prepareSheetForOpen }) => {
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
          navigate(to, {
            state: {
              ...(state || {}),
              smartSheetPrepared: true,
              smartSheetCached: Boolean(result.cached)
            }
          });
        }
        return result;
      });
    });
  }, [clearSnapshot, navigate, userId]);

  const cancelSheet = useCallback((sheetKey) => {
    void loadSmartSheetLoader()
      .then(({ cancelSmartSheetLoad }) => cancelSmartSheetLoad(sheetKey))
      .catch(() => undefined);
    clearSnapshot(sheetKey);
  }, [clearSnapshot]);

  const openWithoutSaving = useCallback((to, state, sheetKey) => {
    clearSnapshot(sheetKey);
    navigate(to, {
      state: {
        ...(state || {}),
        smartSheetPrepared: true,
        smartSheetStreamFallback: true
      }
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
