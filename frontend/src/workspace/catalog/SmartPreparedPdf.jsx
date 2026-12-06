import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { SmartSheetProgressBar } from "../../components/learning/SmartSheetProgressBar.jsx";
import { isOfflinePdfUrl } from "../../offline/pdfUrl.js";
import { currentOfflineUserId } from "../../offline/sessionScope.js";
import { pinActiveSheet, readVerifiedCachedSheet, smartSheetItemId } from "../../offline/smartSheetCache.js";
import { isSmartSheetLoadingEnabled } from "../../offline/smartSheetConfig.js";
import { buildSheetKey, enqueueSplitSheetLoad, prepareSheetForOpen, SMART_SHEET_STATES } from "../../offline/smartSheetLoader.js";
import { authorizeCachedPdf, stagePreparedPdfBytes } from "../../offline/pdfSource.js";
import { useWorkspacePaneActive, useWorkspaceSplit } from "./workspacePane.js";

function isDirectManagedPdfUrl(url) {
  return typeof url === "string" && /^\/api\/v1\/files\/[0-9a-f-]+\/view$/i.test(url);
}

/**
 * Modular Smart Sheet wrapper around ContinuousA4Pdf.
 *
 * - Pins the active sheet against LRU eviction while open (including Split Screen panes).
 * - Immediately renders ContinuousA4Pdf when already prepared by a sheet card click,
 *   when onlineOnly, when feature flag is off, or for non-managed/fixture URLs.
 * - For direct URL entry (bookmark/refresh/deep link) on an uncached managed PDF:
 *   checks local cache first (skipping the progress bar on warm hit), otherwise
 *   prepares the full PDF with the lightweight SmartSheetProgressBar header (using
 *   the Split Screen queue for inactive panes) and opens seamlessly upon completion.
 */
export function SmartPreparedPdf({
  userId = "",
  materialSlug = "",
  sheetSlug = "",
  sheetTitle = "",
  pdfUrl = "",
  onlineOnly = false,
  alreadyPrepared = false,
  children
}) {
  const { t } = useI18n();
  const paneActive = useWorkspacePaneActive();
  const { isMulti: isSplitPane } = useWorkspaceSplit();
  const effectiveUserId = String(userId || currentOfflineUserId() || "");
  const sheetKey = buildSheetKey({ materialSlug, sheetSlug, pdfUrl });

  const shouldPrepareDirectly = Boolean(
    isSmartSheetLoadingEnabled()
    && !alreadyPrepared
    && !onlineOnly
    && effectiveUserId
    && pdfUrl
    && !isOfflinePdfUrl(pdfUrl)
    && isDirectManagedPdfUrl(pdfUrl)
  );

  const [readyToRender, setReadyToRender] = useState(!shouldPrepareDirectly);
  const [snapshot, setSnapshot] = useState(null);
  const [attempt, setAttempt] = useState(0);

  // Pin active open sheet against LRU eviction for the entire mounted lifetime.
  useEffect(() => {
    if (!effectiveUserId || !pdfUrl) return undefined;
    const unpinSmart = pinActiveSheet(effectiveUserId, smartSheetItemId(sheetKey));
    const unpinUrl = pinActiveSheet(effectiveUserId, pdfUrl);
    return () => {
      unpinSmart();
      unpinUrl();
    };
  }, [effectiveUserId, pdfUrl, sheetKey]);

  const startDirectPrep = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!shouldPrepareDirectly) {
      setReadyToRender(true);
      setSnapshot(null);
      return undefined;
    }
    let cancelled = false;
    let activeHandle = null;

    (async () => {
      // Fast warm-hit check: skip progress bar completely when verified locally.
      const onlineAuthorized = typeof navigator === "undefined" || navigator.onLine !== false;
      const hit = await readVerifiedCachedSheet(effectiveUserId, {
        pdfUrl,
        sheetKey,
        onlineAuthorized
      }).catch(() => null);
      if (cancelled) return;
      if (hit?.bytes) {
        if (onlineAuthorized) authorizeCachedPdf(effectiveUserId, pdfUrl);
        stagePreparedPdfBytes(effectiveUserId, pdfUrl, hit.bytes);
        setReadyToRender(true);
        setSnapshot(null);
        return;
      }

      setReadyToRender(false);
      const prepOptions = {
        userId: effectiveUserId,
        materialSlug,
        sheetSlug,
        title: sheetTitle,
        pdfUrl,
        onlineOnly,
        background: Boolean(isSplitPane && !paneActive),
        onStateChange: (next) => {
          if (!cancelled) setSnapshot(next);
        }
      };

      const result = isSplitPane && !paneActive
        ? await enqueueSplitSheetLoad(prepOptions)
        : await ((activeHandle = prepareSheetForOpen(prepOptions)).promise);

      if (cancelled) return;
      if (result?.opened || result?.state === SMART_SHEET_STATES.READY) {
        setReadyToRender(true);
        setSnapshot(null);
      }
    })();

    return () => {
      cancelled = true;
      activeHandle?.cancel?.();
    };
  }, [shouldPrepareDirectly, effectiveUserId, pdfUrl, sheetKey, materialSlug, sheetSlug, sheetTitle, onlineOnly, isSplitPane, paneActive, attempt]);

  if (readyToRender) {
    return children;
  }

  return (
    <div className="smart-sheet-direct-prep" data-smart-sheet-direct-prep="true">
      <div className="smart-sheet-direct-prep__card">
        <p className="smart-sheet-direct-prep__title" dir="auto">
          {sheetTitle || t("smartSheet.preparingReader")}
        </p>
        <SmartSheetProgressBar
          snapshot={snapshot || { state: SMART_SHEET_STATES.CHECKING_ACCESS, percent: 0, indeterminate: true }}
          onRetry={startDirectPrep}
          onStreamFallback={() => {
            setSnapshot(null);
            setReadyToRender(true);
          }}
        />
      </div>
    </div>
  );
}
