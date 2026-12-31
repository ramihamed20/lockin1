import { StudentStateArt } from "../../components/ui/StudentStateArt.jsx";
import { currentAppLocale } from "../../lib/i18n.js";
import { pagePriority, rememberPreview, restorePreview } from "./pdfPreview.js";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWorkspacePaneVisible, useWorkspaceSplit } from "./workspacePane.js";
import { assetPath } from "../../lib/utils.js";
import { pdfPageAspectRatio } from "../document/coordinateTransforms.js";
import { WORKSPACE_RENDER } from "../config.js";
import { PdfRenderQueue, pdfRenderGenerationIsCurrent, releasePdfPageResources } from "./pdfRenderQueue.js";
import { getSharedPdfWorker, loadPdfLibrary } from "./pdfJsAdapter.js";
import { claimPreparedReaderDocument, setReaderGestureActive } from "../../offline/preparedReader.js";
import { currentOfflineUserId } from "../../offline/sessionScope.js";
import { isConstrainedMobileDevice, catalogCanvasPixelBudget, catalogDetailCanvasPixelBudget, catalogPageBitmapScale, catalogRenderOverscan, deferDuringScroll, limitCatalogBitmapScale } from "./renderBudget.js";
import { pdfDetailArea, pdfDetailCovers, pdfDetailNeeded, visiblePageArea } from "./pdfDetailArea.js";
import { visiblePdfPages } from "./visiblePdfPages.js";
import { recordWorkspacePdfLoadTiming } from "./workspacePerformance.js";
import { composeWorkspacePages } from "./virtualPages.js";
import { horizontalPageSlotWidth } from "./horizontalPageLayout.js";
import { isConstrainedAppleDevice } from "../../lib/legacyAppleCompat.js";
import { WorkspaceDocumentSkeleton } from "../../components/ui/WorkspaceDocumentSkeleton.jsx";

export const A4_PAGE_WIDTH = 595;
export const A4_PAGE_RATIO = 297 / 210;
export const A4_PAGE_GAP = 14;
export const MAX_A4_CANVAS_PIXELS = WORKSPACE_RENDER.maximumCatalogCanvasPixels;
export const MAX_A4_CANVAS_EDGE = WORKSPACE_RENDER.maximumCatalogCanvasEdge;

const RENDER_SCALE_SETTLE_MS = WORKSPACE_RENDER.renderScaleSettleMs;
const SCROLL_SETTLE_MS = WORKSPACE_RENDER.scrollSettleMs;
const CANVAS_EVICTION_MS = WORKSPACE_RENDER.catalogCanvasEvictionMs;
// Pages far behind the reader are dropped sooner than pages just off screen,
// which are the ones a small scroll back would need again.
const DISTANT_CANVAS_EVICTION_MS = WORKSPACE_RENDER.catalogDistantCanvasEvictionMs;
const SLOW_LOAD_NOTICE_MS = 15_000;

/**
 * @param {number} renderZoom
 * @param {number} [devicePixelRatio]
 * @param {number} [pageAspectRatio]
 * @param {number} [maximumPixels]
 */
export function a4RenderQualityScale(renderZoom, devicePixelRatio = 1, pageAspectRatio = A4_PAGE_RATIO, maximumPixels = MAX_A4_CANVAS_PIXELS) {
  const pageHeight = A4_PAGE_WIDTH * pdfPageAspectRatio(1, pageAspectRatio);
  return catalogPageBitmapScale(A4_PAGE_WIDTH, pageHeight, renderZoom, devicePixelRatio, maximumPixels);
}

const GEOMETRY_MEASURE_CONCURRENCY = 4;
const MAX_DETAIL_CANVAS_EDGE = WORKSPACE_RENDER.maximumDetailCanvasEdge;

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.classList.remove("is-visible");
  canvas.width = 0;
  canvas.height = 0;
}


/**
 * Reads every page box before the reader lays out.
 *
 * pdf.js resolves a page viewport from the page dictionary alone, without
 * rasterizing anything, so a whole document can be measured for the cost of
 * parsing it. Measuring up front is what lets a placeholder stand in for a page
 * honestly. Sizing every placeholder from page one instead - the reader only
 * learned a page box when that page finished rendering - meant a sheet whose
 * cover is taller than its body was laid out too tall and then shrank, page by
 * page, as canvases arrived. The document lost thousands of pixels underneath a
 * scroll position that never moved, so the reader slid forward through pages it
 * was never asked to turn.
 */
async function measurePageRange(documentProxy, startPage, endPage, isCancelled) {
  const first = Math.max(1, startPage);
  const last = Math.min(documentProxy.numPages, endPage);
  const geometry = new Map();
  if (first > last) return geometry;
  let nextPage = first;
  async function measure() {
    while (nextPage <= last) {
      const pageNumber = nextPage;
      nextPage += 1;
      if (isCancelled()) return;
      const page = await documentProxy.getPage(pageNumber);
      if (isCancelled()) return;
      const viewport = page.getViewport({ scale: 1 });
      geometry.set(pageNumber, { width: viewport.width, height: viewport.height });
    }
  }
  const workers = Math.max(1, Math.min(GEOMETRY_MEASURE_CONCURRENCY, last - first + 1));
  await Promise.all(Array.from({ length: workers }, measure));
  return geometry;
}

const A4PdfCanvas = memo(
/** @param {{ documentProxy: any, pageNumber: number, pageAspectRatio: number, renderZoom: number, shouldRender: boolean, evictionDelayMs?: number, renderRevision: number, wakeToken?: number, renderController: { suspended: boolean, generation: number, scrolling: boolean, deferred: Set<() => void>, viewportListeners: Set<() => void> }, priority: number, renderQueue: PdfRenderQueue, onPageGeometry?: (pageNumber: number, width: number, height: number) => void, onPageRendered?: (duration: number) => void, onPageOutcome?: (pageNumber: number, failed: boolean) => void }} props */
function A4PdfCanvas({ documentProxy, pageNumber, pageAspectRatio, renderZoom, shouldRender, evictionDelayMs = CANVAS_EVICTION_MS, renderRevision, wakeToken = 0, renderController, priority, renderQueue, onPageGeometry, onPageRendered, onPageOutcome }) {
  const paneActive = useWorkspacePaneVisible();
  const canvasRefs = useRef([null, null]);
  const visibleCanvasRef = useRef(0);
  useLayoutEffect(() => {
    if (paneActive && shouldRender) restorePreview(documentProxy, pageNumber, canvasRefs.current[visibleCanvasRef.current]);
  }, [documentProxy, pageNumber, paneActive, shouldRender]);
  const loadedPageRef = useRef(null);
  const renderedRef = useRef({ documentProxy: null, qualityScale: 0 });
  /** @type {import("react").MutableRefObject<null | { documentProxy: any, revision: number, wakeToken: number }>} */
  const failedRenderRef = useRef(null);
  const evictionTimerRef = useRef(null);
  const retiredCanvasRafRef = useRef(null);
  const wakeTokenRef = useRef(wakeToken);
  const maximumPixels = catalogCanvasPixelBudget(window.visualViewport?.width || window.innerWidth, window.matchMedia?.("(pointer: coarse)").matches);
  const qualityScale = a4RenderQualityScale(renderZoom, window.devicePixelRatio, pageAspectRatio, maximumPixels);

  // The on-screen detail canvas, see pdfDetailArea.js. It is double buffered
  // like the page canvas: the area being shown stays up until its successor
  // has completely painted.
  const detailCanvasRefs = useRef([null, null]);
  const detailShownRef = useRef(-1);
  /** @type {import("react").MutableRefObject<null | { minX: number, minY: number, width: number, height: number, scale: number, documentProxy: any }>} */
  const detailAreaRef = useRef(null);
  /** @type {import("react").MutableRefObject<null | { minX: number, minY: number, width: number, height: number, scale: number, documentProxy: any }>} */
  const detailPendingRef = useRef(null);
  const detailRetireRafRef = useRef(null);
  const detailWakeTokenRef = useRef(wakeToken);
  const detailStateRef = useRef(null);
  detailStateRef.current = { documentProxy, pageNumber, pageAspectRatio, renderZoom, qualityScale, shouldRender, paneActive, priority };

  const releaseDetail = useCallback(() => {
    renderQueue.cancel(`detail:${pageNumber}`);
    if (detailRetireRafRef.current !== null) cancelAnimationFrame(detailRetireRafRef.current);
    detailRetireRafRef.current = null;
    detailCanvasRefs.current.forEach(releaseCanvas);
    detailShownRef.current = -1;
    detailAreaRef.current = null;
    detailPendingRef.current = null;
  }, [pageNumber, renderQueue]);

  const updateDetail = useCallback(() => {
    const state = detailStateRef.current;
    if (!state.paneActive || !state.documentProxy || !state.shouldRender) {
      if (detailShownRef.current >= 0 || detailPendingRef.current) releaseDetail();
      return;
    }
    // Suspended for a pinch or a zoom: what is shown stays, scaled with the
    // page, and the settle that follows asks again. A scroll settles the same way.
    if (renderController.suspended || renderController.scrolling) return;
    const devicePixelRatio = Math.max(1, Number(window.devicePixelRatio) || 1);
    const targetScale = devicePixelRatio * Math.max(.01, Number(state.renderZoom) || 1);
    if (!pdfDetailNeeded(state.qualityScale, targetScale)) {
      if (detailShownRef.current >= 0 || detailPendingRef.current) releaseDetail();
      return;
    }
    const pageElement = canvasRefs.current[0]?.parentElement;
    const stage = pageElement?.closest(".workspace-v2-document-stage");
    if (!pageElement || !stage) return;
    const pageHeight = A4_PAGE_WIDTH * state.pageAspectRatio;
    const pageBounds = pageElement.getBoundingClientRect();
    const visible = visiblePageArea(pageBounds, stage.getBoundingClientRect(), A4_PAGE_WIDTH, pageHeight);
    if (!visible) {
      if (detailShownRef.current >= 0 || detailPendingRef.current) releaseDetail();
      return;
    }
    const budget = catalogDetailCanvasPixelBudget(window.visualViewport?.width || window.innerWidth, window.matchMedia?.("(pointer: coarse)").matches);
    const area = pdfDetailArea({
      visible,
      pageWidth: A4_PAGE_WIDTH,
      pageHeight,
      targetScale,
      maximumPixels: budget,
      maximumEdge: MAX_DETAIL_CANVAS_EDGE,
      pageLeft: pageBounds.left,
      pageTop: pageBounds.top,
      screenScale: pageBounds.width / A4_PAGE_WIDTH,
      devicePixelRatio
    });
    if (!area || !pdfDetailNeeded(state.qualityScale, area.scale)) {
      if (detailShownRef.current >= 0 || detailPendingRef.current) releaseDetail();
      return;
    }
    const sameDocument = (candidate) => candidate?.documentProxy === state.documentProxy;
    if (sameDocument(detailPendingRef.current) && pdfDetailCovers(detailPendingRef.current, visible, area.scale, A4_PAGE_WIDTH, pageHeight)) return;
    if (!detailPendingRef.current && detailShownRef.current >= 0 && sameDocument(detailAreaRef.current)
      && pdfDetailCovers(detailAreaRef.current, visible, area.scale, A4_PAGE_WIDTH, pageHeight)) return;

    const { documentProxy: detailDocument, pageNumber: detailPage } = state;
    const pending = { ...area, documentProxy: detailDocument };
    detailPendingRef.current = pending;
    const renderGeneration = renderController.generation;
    renderQueue.enqueue({
      key: `detail:${detailPage}`,
      // After this page's own bitmap, before its neighbours'.
      priority: state.priority + 5,
      run: async ({ isCancelled, registerCancel }) => {
        let renderTask;
        /** @type {null | (() => void)} */
        let continuation = null;
        const nextIndex = detailShownRef.current === 0 ? 1 : 0;
        let painted = false;
        try {
          const pdfPage = await detailDocument.getPage(detailPage);
          if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) return;
          const rawViewport = pdfPage.getViewport({ scale: 1 });
          const viewport = pdfPage.getViewport({ scale: (A4_PAGE_WIDTH / rawViewport.width) * area.scale });
          const canvas = detailCanvasRefs.current[nextIndex];
          if (!canvas) return;
          canvas.width = area.pixelWidth;
          canvas.height = area.pixelHeight;
          canvas.style.left = `${area.minX}px`;
          canvas.style.top = `${area.minY}px`;
          canvas.style.width = `${area.width}px`;
          canvas.style.height = `${area.height}px`;
          const context = canvas.getContext("2d", { alpha: false });
          if (!context || isCancelled()) return;
          renderTask = pdfPage.render({
            canvasContext: context,
            viewport,
            transform: [1, 0, 0, 1, -area.minX * area.scale, -area.minY * area.scale]
          });
          renderTask.onContinue = (continueRendering) => {
            const resume = () => {
              continuation = null;
              if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) {
                renderTask?.cancel();
                return;
              }
              continueRendering();
            };
            if (renderController.scrolling) {
              // Never compete with a scroll for the main thread.
              renderController.deferred.add(resume);
              continuation = () => renderController.deferred.delete(resume);
            } else {
              const frame = requestAnimationFrame(resume);
              continuation = () => cancelAnimationFrame(frame);
            }
          };
          registerCancel(() => {
            continuation?.();
            continuation = null;
            renderTask?.cancel();
          });
          await renderTask.promise;
          if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) return;
          const previous = detailShownRef.current >= 0 ? detailCanvasRefs.current[detailShownRef.current] : null;
          canvas.classList.add("is-visible");
          previous?.classList.remove("is-visible");
          detailShownRef.current = nextIndex;
          detailAreaRef.current = pending;
          painted = true;
          if (previous) {
            if (detailRetireRafRef.current !== null) cancelAnimationFrame(detailRetireRafRef.current);
            detailRetireRafRef.current = requestAnimationFrame(() => {
              detailRetireRafRef.current = requestAnimationFrame(() => {
                detailRetireRafRef.current = null;
                if (detailCanvasRefs.current[detailShownRef.current] !== previous) {
                  previous.width = 0;
                  previous.height = 0;
                }
              });
            });
          }
        } catch (error) {
          // A missing detail only leaves the page bitmap showing.
          if (!isCancelled() && error?.name !== "RenderingCancelledException") console.warn("Could not sharpen PDF page", error);
        } finally {
          continuation?.();
          if (detailPendingRef.current === pending) detailPendingRef.current = null;
          if (!painted && detailShownRef.current !== nextIndex) {
            const abandoned = detailCanvasRefs.current[nextIndex];
            if (abandoned) {
              abandoned.width = 0;
              abandoned.height = 0;
            }
          }
        }
      }
    });
  }, [releaseDetail, renderController, renderQueue]);

  useEffect(() => {
    // A long sheet may have hundreds of shells, but only live raster pages
    // need to respond to each viewport settle.
    if (!paneActive || !documentProxy || !shouldRender) return undefined;
    const listeners = renderController.viewportListeners;
    listeners?.add(updateDetail);
    return () => { listeners?.delete(updateDetail); };
  }, [documentProxy, paneActive, renderController, shouldRender, updateDetail]);

  useEffect(() => {
    // Cached bounds do not prove the bitmap survived backgrounding on iOS.
    if (detailWakeTokenRef.current !== wakeToken) {
      detailWakeTokenRef.current = wakeToken;
      releaseDetail();
    }
    updateDetail();
  }, [documentProxy, paneActive, qualityScale, releaseDetail, renderRevision, renderZoom, shouldRender, updateDetail, wakeToken]);

  useEffect(() => releaseDetail, [releaseDetail]);

  useEffect(() => {
    renderQueue.reprioritize?.(`page:${pageNumber}`, priority);
  }, [pageNumber, priority, renderQueue]);

  useEffect(() => {
    const queueKey = `page:${pageNumber}`;
    if (evictionTimerRef.current) {
      window.clearTimeout(evictionTimerRef.current);
      evictionTimerRef.current = null;
    }
    // A kept tab needs its reader state, not its page-sized raster buffers.
    // Cancel first: an old PDF.js continuation must never repaint a hidden pane.
    if (!paneActive) {
      renderQueue.cancel(queueKey);
      if (retiredCanvasRafRef.current !== null) cancelAnimationFrame(retiredCanvasRafRef.current);
      retiredCanvasRafRef.current = null;
      for (const canvas of canvasRefs.current) {
        if (!canvas) continue;
        canvas.width = 0;
        canvas.height = 0;
      }
      renderedRef.current = { documentProxy: null, qualityScale: 0 };
      releasePdfPageResources(loadedPageRef.current);
      loadedPageRef.current = null;
      return undefined;
    }
    if (renderController.suspended) return undefined;
    if (!documentProxy || !shouldRender) {
      renderQueue.cancel(queueKey);
      if (!shouldRender && renderedRef.current.documentProxy) {
        const evict = () => {
          evictionTimerRef.current = null;
          if (renderController.suspended) {
            evictionTimerRef.current = window.setTimeout(evict, evictionDelayMs);
            return;
          }
          for (const canvas of canvasRefs.current) {
            if (!canvas) continue;
            canvas.width = 0;
            canvas.height = 0;
          }
          renderedRef.current = { documentProxy: null, qualityScale: 0 };
          releasePdfPageResources(loadedPageRef.current);
          loadedPageRef.current = null;
        };
        evictionTimerRef.current = window.setTimeout(evict, evictionDelayMs);
      }
      return undefined;
    }
    // A tab that was kept hidden may have lost its page bitmaps without telling
    // us (mobile browsers reclaim them); coming back repaints every live page.
    const woken = wakeTokenRef.current !== wakeToken;
    wakeTokenRef.current = wakeToken;
    // Keep the old bitmap invalid until its replacement actually finishes.
    // A resume revision can cancel this first attempt before it paints.
    if (woken) renderedRef.current = { documentProxy: null, qualityScale: 0 };
    // Do not retry a failed foreground canvas just because layout or render
    // priority changed. Keep Retry available until an explicit retry or wake.
    const failure = failedRenderRef.current;
    if (failure?.documentProxy === documentProxy && failure.revision === renderRevision
      && failure.wakeToken === wakeToken) return undefined;
    failedRenderRef.current = null;
    if (!woken && renderedRef.current.documentProxy === documentProxy
      && renderedRef.current.qualityScale >= qualityScale
      && canvasRefs.current[visibleCanvasRef.current]?.width > 0) return undefined;

    // This hidden canvas is about to become the next render target. Cancel a
    // pending retirement before PDF.js starts painting into it.
    if (retiredCanvasRafRef.current !== null) {
      cancelAnimationFrame(retiredCanvasRafRef.current);
      retiredCanvasRafRef.current = null;
    }

    const renderGeneration = renderController.generation;
    const cancelQueuedRender = renderQueue.enqueue({
      key: queueKey,
      priority: detailStateRef.current.priority,
      run: async ({ isCancelled, registerCancel }) => {
        let renderTask;
        /** @type {null | (() => void)} */
        let cancelScheduledContinuation = null;
        let backCanvasIndex = null;
        const renderStarted = window.performance.now();
        try {
          const pdfPage = await documentProxy.getPage(pageNumber);
          if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) {
            releasePdfPageResources(pdfPage);
            return;
          }
          loadedPageRef.current = pdfPage;
          const rawViewport = pdfPage.getViewport({ scale: 1 });
          onPageGeometry?.(pageNumber, rawViewport.width, rawViewport.height);
          const pdfScale = limitCatalogBitmapScale(rawViewport.width, rawViewport.height, (A4_PAGE_WIDTH / rawViewport.width) * qualityScale, maximumPixels);
          const viewport = pdfPage.getViewport({ scale: pdfScale });
          const nextCanvasIndex = visibleCanvasRef.current === 0 ? 1 : 0;
          backCanvasIndex = nextCanvasIndex;
          const nextCanvas = canvasRefs.current[nextCanvasIndex];
          const previousCanvas = canvasRefs.current[visibleCanvasRef.current];
          if (!nextCanvas || !previousCanvas) return;
          nextCanvas.width = Math.ceil(viewport.width);
          nextCanvas.height = Math.ceil(viewport.height);
          const nextContext = nextCanvas.getContext("2d", { alpha: false });
          if (isCancelled()) return;
          if (!nextContext || nextContext.isContextLost?.()) {
            throw new Error("PDF page canvas is unavailable");
          }
          renderTask = pdfPage.render({ canvasContext: nextContext, viewport });
          renderTask.onContinue = (continueRendering) => {
            if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) {
              renderTask?.cancel();
              return;
            }
            cancelScheduledContinuation?.();
            const resume = () => {
              cancelScheduledContinuation = null;
              if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) {
                renderTask?.cancel();
                return;
              }
              continueRendering();
            };
            if (renderController.scrolling && deferDuringScroll(detailStateRef.current.priority, canvasRefs.current[visibleCanvasRef.current])) {
              // pdf.js paints on the main thread. Off-screen pages, and pages
              // that already show a bitmap, wait until the scroll settles, so
              // the finger's pointer events are never queued behind page
              // rasterization. This mattered most around 100% zoom, where the
              // pages are large and three are kept ready on each side.
              renderController.deferred.add(resume);
              cancelScheduledContinuation = () => renderController.deferred.delete(resume);
            } else if (renderController.scrolling) {
              // The page being read still renders while scrolling, but it must
              // not compete with the next compositor frame. A frame boundary
              // lets scrolling paint first without exposing an empty canvas.
              const frame = requestAnimationFrame(resume);
              cancelScheduledContinuation = () => cancelAnimationFrame(frame);
            } else {
              const frameId = requestAnimationFrame(resume);
              cancelScheduledContinuation = () => cancelAnimationFrame(frameId);
            }
          };
          registerCancel(() => {
            cancelScheduledContinuation?.();
            cancelScheduledContinuation = null;
            renderTask?.cancel();
          });
          await renderTask.promise;
          if (!pdfRenderGenerationIsCurrent(renderController, renderGeneration, isCancelled())) return;

          // The existing canvas remains untouched and visible until PDF.js has
          // completely painted the hidden back buffer. Both class changes land
          // in one task, so the browser can never paint an empty intermediate.
          nextCanvas.style.zIndex = "2";
          nextCanvas.classList.add("is-visible");
          previousCanvas.classList.remove("is-visible");
          previousCanvas.style.zIndex = "1";
          nextCanvas.style.zIndex = "1";
          visibleCanvasRef.current = nextCanvasIndex;
          renderedRef.current = { documentProxy, qualityScale };
          rememberPreview(documentProxy, pageNumber, nextCanvas, isConstrainedMobileDevice());

          // Keep the previous bitmap through the first paint of the completed
          // back buffer, then release its GPU memory. It remains available for
          // the whole render/swap but does not permanently double every page's
          // canvas memory while the user scrolls.
          retiredCanvasRafRef.current = requestAnimationFrame(() => {
            retiredCanvasRafRef.current = requestAnimationFrame(() => {
              retiredCanvasRafRef.current = null;
              if (visibleCanvasRef.current === nextCanvasIndex) {
                previousCanvas.width = 0;
                previousCanvas.height = 0;
              }
            });
          });
          onPageRendered?.(window.performance.now() - renderStarted);
          failedRenderRef.current = null;
          onPageOutcome?.(pageNumber, false);
        } catch (error) {
          if (!isCancelled() && error?.name !== "RenderingCancelledException") {
            renderedRef.current = { documentProxy: null, qualityScale: 0 };
            failedRenderRef.current = { documentProxy, revision: renderRevision, wakeToken };
            console.error("Could not render PDF page", error);
            // A blank page shell with no explanation looks like missing
            // content. The reader is told, and offered the page again.
            onPageOutcome?.(pageNumber, true);
          }
        } finally {
          cancelScheduledContinuation?.();
          cancelScheduledContinuation = null;
          // A cancelled or stale render may already have allocated its full-size
          // back buffer. Never leave that invisible allocation resident.
          if (backCanvasIndex !== null && visibleCanvasRef.current !== backCanvasIndex) {
            const abandonedCanvas = canvasRefs.current[backCanvasIndex];
            if (abandonedCanvas) {
              abandonedCanvas.width = 0;
              abandonedCanvas.height = 0;
            }
          }
        }
      }
    });

    return cancelQueuedRender;
  }, [documentProxy, evictionDelayMs, onPageGeometry, onPageOutcome, onPageRendered, pageNumber, paneActive, qualityScale, maximumPixels, renderController, renderQueue, renderRevision, shouldRender, wakeToken]);

  useLayoutEffect(() => {
    const primaryCanvases = [...canvasRefs.current];
    const detailCanvases = [...detailCanvasRefs.current];
    return () => {
      // Zero canvas backing stores before React detaches DOM nodes so WebKit /
      // iPad Safari releases GPU memory immediately on tab switch or unmount.
      for (const canvas of [...primaryCanvases, ...detailCanvases]) {
        if (!canvas) continue;
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  useEffect(() => () => {
    renderQueue.cancel(`page:${pageNumber}`);
    releasePdfPageResources(loadedPageRef.current);
    loadedPageRef.current = null;
    if (evictionTimerRef.current) window.clearTimeout(evictionTimerRef.current);
    if (retiredCanvasRafRef.current !== null) cancelAnimationFrame(retiredCanvasRafRef.current);
  }, [documentProxy, pageNumber, renderQueue]);

  return <>
    <canvas ref={(canvas) => { canvasRefs.current[0] = canvas; }} className="workspace-v2-a4-canvas is-visible" width={0} height={0} aria-label={`PDF page ${pageNumber}`} />
    <canvas ref={(canvas) => { canvasRefs.current[1] = canvas; }} className="workspace-v2-a4-canvas" width={0} height={0} aria-hidden="true" />
    <canvas ref={(canvas) => { detailCanvasRefs.current[0] = canvas; }} className="workspace-v2-a4-detail-canvas" width={0} height={0} aria-hidden="true" />
    <canvas ref={(canvas) => { detailCanvasRefs.current[1] = canvas; }} className="workspace-v2-a4-detail-canvas" width={0} height={0} aria-hidden="true" />
  </>;
});

/**
 * Continuous PDF reader. Page shells use each PDF page's real aspect ratio,
 * with A4 only as the pre-load fallback. Only visible/overscan pages enter a
 * single prioritized PDF.js render queue.
 * @param {{
 *   pdfUrl: string,
 *   pageCount: number,
 *   visiblePageStart?: number,
 *   visiblePageCount?: number,
 *   virtualPages?: { id: number, afterPage: number }[],
 *   zoom: number,
 *   pageDirection?: "vertical" | "horizontal",
 *   stageRef: import("react").RefObject<HTMLDivElement>,
 *   documentRootRef: import("react").RefObject<HTMLDivElement>,
 *   onlineOnly?: boolean,
 *   onPageCount: (count: number) => void,
 *   onDocumentReady?: () => void,
 *   onDocumentLoaded?: (documentProxy: any) => void,
 *   onCurrentPageChange: (pageNumber: number, virtualPageId: number | null) => void,
 *   renderPageOverlay: (pageNumber: number, pageAspectRatio: number) => import("react").ReactNode,
 *   onPdfPageRendered?: (duration: number) => void,
 *   documentFooter?: import("react").ReactNode
 * }} props
 */
export function ContinuousA4Pdf({
  pdfUrl,
  onlineOnly = false,
  pageCount,
  visiblePageStart = 1,
  visiblePageCount = pageCount,
  virtualPages = [],
  zoom,
  pageDirection = "vertical",
  stageRef,
  documentRootRef,
  onPageCount,
  onDocumentReady,
  onDocumentLoaded,
  onCurrentPageChange,
  renderPageOverlay,
  onPdfPageRendered,
  documentFooter = null
}) {
  const isHorizontal = pageDirection === "horizontal";
  const [documentProxy, setDocumentProxy] = useState(null);
  const [status, setStatus] = useState("Loading PDF…");
  const [pdfError, setPdfError] = useState("");
  const [loadRevision, setLoadRevision] = useState(0);
  const [loadStalled, setLoadStalled] = useState(false);
  const [failedPages, setFailedPages] = useState(() => new Set());
  const [nearbyPages, setNearbyPages] = useState(() => new Set([1, 2, 3]));
  const [primaryPage, setPrimaryPage] = useState(1);
  const [travel, setTravel] = useState({ direction: 1, fast: false });
  const lastPageTime = useRef(0);
  const [renderScale, setRenderScale] = useState(zoom);
  const [renderRevision, setRenderRevision] = useState(0);
  // Bumped when a kept pane or the browser page returns, see A4PdfCanvas.
  const paneActive = useWorkspacePaneVisible();
  const { isMulti: isSplitPane, splitIds } = useWorkspaceSplit();
  const [wakeToken, setWakeToken] = useState(0);
  const wasPaneActiveRef = useRef(paneActive);
  useEffect(() => {
    if (paneActive && !wasPaneActiveRef.current) setWakeToken((token) => token + 1);
    wasPaneActiveRef.current = paneActive;
  }, [paneActive]);
  const [defaultPageAspectRatio, setDefaultPageAspectRatio] = useState(A4_PAGE_RATIO);
  const [pageAspectRatios, setPageAspectRatios] = useState(() => new Map());
  // Page boxes only exist once the file has been measured, so anything that
  // observes them has to run again when they appear. A file that failed to open
  // is the one case where an assumed page shape is safe: nothing will ever be
  // drawn to contradict it, and an empty sheet is what the failure notice needs
  // to sit on.
  const pageGeometryReady = pageAspectRatios.size > 0 || Boolean(pdfError);
  const [stageViewport, setStageViewport] = useState(() => ({
    width: Math.max(1, stageRef.current?.clientWidth || window.innerWidth),
    height: Math.max(1, stageRef.current?.clientHeight || window.innerHeight)
  }));
  const pageElementsRef = useRef(new Map());
  const geometryAnchorRef = useRef(null);
  const pendingPageGeometryRef = useRef(new Map());
  const pendingNearbyPagesRef = useRef(null);
  const primaryPageRef = useRef(1);
  const primaryPageKeyRef = useRef(1);
  const renderScaleRef = useRef(zoom);
  const renderTimerRef = useRef(null);
  const renderResumeRafRef = useRef(null);
  const scrollTimerRef = useRef(null);
  const scrollingRef = useRef(false);
  const suspensionRef = useRef({ activity: false, pinch: false, scroll: false, zoom: false, pane: false, visibility: false, split: false });
  const renderControllerRef = useRef({ suspended: false, generation: 0, scrolling: false, deferred: new Set(), viewportListeners: new Set() });
  // Pages that keep an on-screen detail canvas re-measure when the view settles.
  const notifyViewportSettled = useCallback(() => {
    if (suspensionRef.current.split) return;
    renderControllerRef.current.viewportListeners.forEach((listener) => listener());
  }, []);
  const renderQueueRef = useRef(null);
  if (!renderQueueRef.current) renderQueueRef.current = new PdfRenderQueue({ concurrency: 1 });

  // The stage is this component's parent, and React attaches a parent's ref
  // only after its children's layout effects have run. Subscribing once on
  // mount therefore found no stage, and the reader kept the window size it
  // opened with for its whole life: after an iPad rotation the page was
  // centred, padded and scrolled for the old orientation. Re-check after every
  // commit and follow whichever element the stage currently is.
  const observedStageRef = useRef(/** @type {HTMLElement | null} */ (null));
  const stageObserverRef = useRef(/** @type {{ disconnect: () => void } | null} */ (null));
  const syncStageObserver = useCallback(() => {
    const stage = stageRef.current;
    if (stage === observedStageRef.current) return;
    stageObserverRef.current?.disconnect();
    stageObserverRef.current = null;
    observedStageRef.current = stage;
    if (!stage) return;
    const publishSize = () => {
      if (stage.closest(".workspace-split-layout[data-split-resizing]")) return;
      const width = Math.max(1, stage.clientWidth);
      const height = Math.max(1, stage.clientHeight);
      setStageViewport((current) => current.width === width && current.height === height ? current : { width, height });
    };
    publishSize();
    const observer = new window.ResizeObserver(publishSize);
    observer.observe(stage);
    window.addEventListener("workspace:splitresizeend", publishSize);
    stageObserverRef.current = {
      disconnect() {
        observer.disconnect();
        window.removeEventListener("workspace:splitresizeend", publishSize);
      }
    };
  }, [stageRef]);
  useLayoutEffect(syncStageObserver);
  useEffect(syncStageObserver);
  useEffect(() => () => {
    stageObserverRef.current?.disconnect();
    stageObserverRef.current = null;
    observedStageRef.current = null;
  }, []);

  const notePageOutcome = useCallback((pageNumber, failed) => {
    setFailedPages((current) => {
      if (failed === current.has(pageNumber)) return current;
      const next = new Set(current);
      if (failed) next.add(pageNumber);
      else next.delete(pageNumber);
      return next;
    });
  }, []);

  const retryDocument = useCallback(() => {
    setFailedPages(new Set());
    setLoadStalled(false);
    setLoadRevision((revision) => revision + 1);
  }, []);

  /**
   * Re-runs the failed page only. The queue is keyed by page, so an existing
   * job for it is replaced rather than duplicated.
   */
  const retryPage = useCallback((pageNumber) => {
    setFailedPages((current) => {
      if (!current.has(pageNumber)) return current;
      const next = new Set(current);
      next.delete(pageNumber);
      return next;
    });
    setRenderRevision((revision) => revision + 1);
  }, []);

  const applyPageGeometry = useCallback((pageNumber, width, height) => {
    const ratio = pdfPageAspectRatio(width, height);
    if (pageNumber === 1) setDefaultPageAspectRatio((current) => Math.abs(current - ratio) < .0001 ? current : ratio);
    setPageAspectRatios((current) => {
      if (Math.abs((current.get(pageNumber) || 0) - ratio) < .0001) return current;
      const next = new Map(current);
      next.set(pageNumber, ratio);
      return next;
    });
  }, []);

  // Apply each geometry batch together to minimize reader layout updates.
  const applyMeasuredGeometry = useCallback((geometry) => {
    const first = geometry.get(1);
    if (first) setDefaultPageAspectRatio(pdfPageAspectRatio(first.width, first.height));
    setPageAspectRatios(() => {
      const next = new Map();
      geometry.forEach(({ width, height }, pageNumber) => {
        next.set(pageNumber, pdfPageAspectRatio(width, height));
      });
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const anchor = geometryAnchorRef.current;
    geometryAnchorRef.current = null;
    const stage = stageRef.current;
    const root = documentRootRef.current;
    if (!anchor || !stage || scrollingRef.current || suspensionRef.current.split || pageElementsRef.current.get(anchor.key) !== anchor.element) return;
    // This correction belongs to the layout that requested it. The workspace
    // takes over viewport positioning as soon as a zoom changes that layout.
    if (root?.classList.contains("is-live-pinching") || root?.classList.contains("is-zoom-settling") || anchor.width !== anchor.element.offsetWidth) return;
    if (Number.isFinite(anchor.scrollTop) && Math.abs(stage.scrollTop - anchor.scrollTop) > 2) return;
    const pageOffset = anchor.element.getBoundingClientRect().top - stage.getBoundingClientRect().top;
    const delta = pageOffset - anchor.offset;
    // Some engines already adjust the offset with native scroll anchoring;
    // never teleport across pages if layout shifted while the user was moving.
    if (Math.abs(delta) > 0.5 && Math.abs(delta) < Math.max(400, stage.clientHeight * 1.5)) stage.scrollTop += delta;
  }, [documentRootRef, pageAspectRatios, stageRef]);

  const commitPageGeometry = useCallback((pageNumber, width, height) => {
    if (renderControllerRef.current.suspended) {
      pendingPageGeometryRef.current.set(pageNumber, { width, height });
      return;
    }
    applyPageGeometry(pageNumber, width, height);
  }, [applyPageGeometry]);

  const flushPageGeometry = useCallback(() => {
    if (!pendingPageGeometryRef.current.size) return;
    const entries = [...pendingPageGeometryRef.current.entries()];
    pendingPageGeometryRef.current.clear();
    entries.forEach(([pageNumber, geometry]) => applyPageGeometry(pageNumber, geometry.width, geometry.height));
  }, [applyPageGeometry]);

  const commitPrimaryPage = useCallback((key, pdfPage) => {
    if (!Number.isSafeInteger(key) || !Number.isSafeInteger(pdfPage) || pdfPage < 1 || primaryPageKeyRef.current === key) return;
    const now = performance.now();
    const delta = pdfPage - primaryPageRef.current;
    if (delta) setTravel({ direction: Math.sign(delta), fast: now - lastPageTime.current < 240 });
    lastPageTime.current = now;
    primaryPageKeyRef.current = key;
    primaryPageRef.current = pdfPage;
    setPrimaryPage(pdfPage);
    onCurrentPageChange(pdfPage, key < 0 ? key : null);
  }, [onCurrentPageChange]);

  // A deferred continuation owns the only queue slot. Let it yield again
  // against the updated priority, or cancel it if outside the new window.
  useEffect(() => {
    const controller = renderControllerRef.current;
    if (controller.suspended) return;
    const waiting = [...controller.deferred];
    controller.deferred.clear();
    waiting.forEach(resume => resume());
  }, [primaryPage]);

  const commitNearbyPages = useCallback((nextPages) => {
    setNearbyPages((current) => {
      if (current.size === nextPages.size && [...current].every((pageNumber) => nextPages.has(pageNumber))) return current;
      return nextPages;
    });
  }, []);

  const gestureActiveRef = useRef(false);
  const loadTimingRef = useRef(null);
  // Keep the render effect stable when only the parent UI changes. A new
  // timing callback must not cancel an already queued PDF.js render.
  const handlePageRendered = useCallback((pageRenderMs) => {
    const timing = loadTimingRef.current;
    if (timing && !timing.recordedFirstPaint) {
      timing.recordedFirstPaint = true;
      const now = window.performance.now();
      const prevSeq = /** @type {any} */ (window).__LOCKIN_LAST_PDF_TIMING__?.seq || 0;
      /** @type {any} */ (window).__LOCKIN_LAST_PDF_TIMING__ = {
        seq: prevSeq + 1,
        pdfUrl: timing.pdfUrl,
        preparedHit: timing.preparedHit,
        sourceKind: timing.sourceKind,
        pageCount: timing.pageCount,
        pageRenderMs: Math.round(Number(pageRenderMs) || 0),
        libraryMs: timing.libraryMs,
        storageMs: timing.storageMs,
        integrityMs: timing.integrityMs,
        sourceMs: timing.sourceMs,
        parseMs: timing.parseMs,
        geometryMs: timing.geometryMs,
        firstRenderMs: Math.round(now - timing.readyAt),
        totalReaderMs: Math.round(now - timing.started),
      };
    }
    onPdfPageRendered?.(pageRenderMs);
  }, [onPdfPageRendered]);
  const setRenderSuspension = useCallback((reason, value, { renderOnResume = true } = {}) => {
    if (suspensionRef.current[reason] === value) return;
    suspensionRef.current[reason] = value;
    const isGestureNow = Boolean(
      suspensionRef.current.scroll
      || suspensionRef.current.pinch
      || suspensionRef.current.zoom
      || suspensionRef.current.activity
      || suspensionRef.current.split
    );
    if (gestureActiveRef.current !== isGestureNow) {
      gestureActiveRef.current = isGestureNow;
      setReaderGestureActive(isGestureNow);
    }
    const controller = renderControllerRef.current;
    const next = Object.values(suspensionRef.current).some(Boolean);
    if (controller.suspended === next) return;
    controller.suspended = next;
    if (next) {
      controller.generation += 1;
      renderQueueRef.current?.clear();
      if (renderResumeRafRef.current !== null) cancelAnimationFrame(renderResumeRafRef.current);
      renderResumeRafRef.current = null;
      return;
    }
    renderResumeRafRef.current = requestAnimationFrame(() => {
      renderResumeRafRef.current = null;
      if (renderControllerRef.current.suspended) return;
      if (pendingNearbyPagesRef.current) {
        commitNearbyPages(pendingNearbyPagesRef.current);
        pendingNearbyPagesRef.current = null;
      }
      flushPageGeometry();
      if (renderOnResume) setRenderRevision((revision) => revision + 1);
    });
  }, [commitNearbyPages, flushPageGeometry]);

  useEffect(() => () => {
    if (gestureActiveRef.current) {
      gestureActiveRef.current = false;
      setReaderGestureActive(false);
    }
  }, []);

  useEffect(() => {
    setRenderSuspension("pane", !paneActive);
  }, [paneActive, setRenderSuspension]);

  // A split drag is a layout gesture, not PDF navigation. Keep the front
  // buffers visible, cancel in-flight render continuations and do not
  // publish page changes until the final stage width has been fitted.
  useEffect(() => {
    let resumeFrame = 0;
    const belongs = event => {
      const stage = stageRef.current;
      const layout = event?.detail?.layout;
      return Boolean(stage && (layout ? layout.contains(stage) : stage.closest(".workspace-split-layout.is-split")));
    };
    const start = event => {
      if (!belongs(event)) return;
      if (resumeFrame) cancelAnimationFrame(resumeFrame);
      resumeFrame = 0;
      setRenderSuspension("split", true);
    };
    const suspension = suspensionRef.current;
    const end = () => {
      if (!suspension.split) return;
      // Do not resume while a new drag has already started. Let the
      // fit and stage viewport effects commit before waking the raster queue.
      if (resumeFrame) cancelAnimationFrame(resumeFrame);
      resumeFrame = requestAnimationFrame(() => {
        resumeFrame = requestAnimationFrame(() => {
          resumeFrame = 0;
          if (stageRef.current?.closest(".workspace-split-layout[data-split-resizing]")) return;
          setRenderSuspension("split", false);
          notifyViewportSettled();
        });
      });
    };
    window.addEventListener("workspace:splitresizestart", start);
    window.addEventListener("workspace:splitresizeend", end);
    if (stageRef.current?.closest(".workspace-split-layout[data-split-resizing]")) start();
    return () => {
      if (resumeFrame) cancelAnimationFrame(resumeFrame);
      window.removeEventListener("workspace:splitresizestart", start);
      window.removeEventListener("workspace:splitresizeend", end);
      if (suspension.split) setRenderSuspension("split", false);
    };
  }, [notifyViewportSettled, setRenderSuspension, stageRef]);

  useEffect(() => {
    let pageHidden = false;
    let backgrounded = false;
    const syncVisibility = () => {
      const next = pageHidden || document.visibilityState === "hidden";
      if (next === backgrounded) return;
      backgrounded = next;
      // Cancel pending continuations before Safari freezes animation frames.
      // Preserve page geometry and reading position while the app is away.
      setRenderSuspension("visibility", next);
      if (next) {
        // The app is hidden: release PDF raster allocations before another
        // media app needs GPU memory. Page geometry and annotations stay put.
        documentRootRef.current?.querySelectorAll(".workspace-v2-a4-canvas, .workspace-v2-a4-detail-canvas").forEach((element) => {
          const canvas = /** @type {HTMLCanvasElement} */ (element);
          canvas.width = 0;
          canvas.height = 0;
        });
      } else setWakeToken((token) => token + 1);
    };
    const hidePage = () => { pageHidden = true; syncVisibility(); };
    const showPage = () => { pageHidden = false; syncVisibility(); };
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("pagehide", hidePage);
    window.addEventListener("pageshow", showPage);
    syncVisibility();
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pagehide", hidePage);
      window.removeEventListener("pageshow", showPage);
    };
  }, [documentRootRef, setRenderSuspension]);

  useEffect(() => {
    if (Math.abs(renderScaleRef.current - zoom) < .001) {
      setRenderSuspension("zoom", false);
      return undefined;
    }
    let disposed = false;
    setRenderSuspension("zoom", true);
    function commitRenderScale() {
      if (disposed) return;
      const documentRoot = documentRootRef.current;
      if (documentRoot?.classList.contains("is-live-pinching") || documentRoot?.classList.contains("is-zoom-settling")) {
        renderTimerRef.current = window.setTimeout(commitRenderScale, 60);
        return;
      }
      renderScaleRef.current = zoom;
      // Resuming must always invalidate the render pass. Fit-page can change
      // the reader zoom without crossing a canvas quality-scale boundary; in
      // that case renderScale alone does not change A4PdfCanvas' dependencies
      // and every page would remain on its initial empty front buffer.
      setRenderSuspension("zoom", false);
      setRenderScale(zoom);
      renderTimerRef.current = null;
    }
    if (renderTimerRef.current) window.clearTimeout(renderTimerRef.current);
    renderTimerRef.current = window.setTimeout(commitRenderScale, RENDER_SCALE_SETTLE_MS);
    return () => {
      disposed = true;
      if (renderTimerRef.current) window.clearTimeout(renderTimerRef.current);
      renderTimerRef.current = null;
    };
  }, [documentRootRef, setRenderSuspension, zoom]);

  useEffect(() => () => {
    if (renderResumeRafRef.current !== null) cancelAnimationFrame(renderResumeRafRef.current);
  }, []);

  // React Strict Mode intentionally runs effect cleanup once during the
  // development remount check. Clearing queued work is enough here; destroying
  // the instance would leave the remounted reader with a permanently disabled
  // queue and zero-sized (white) canvases.
  useEffect(() => () => renderQueueRef.current?.clear(), []);

  useEffect(() => {
    const root = documentRootRef.current;
    if (!root) return undefined;
    const suspendRendering = () => setRenderSuspension("pinch", true);
    const resumeRendering = () => setRenderSuspension("pinch", false);
    root.addEventListener("workspace:livezoomstart", suspendRendering);
    root.addEventListener("workspace:livezoomcommit", resumeRendering);
    return () => {
      root.removeEventListener("workspace:livezoomstart", suspendRendering);
      root.removeEventListener("workspace:livezoomcommit", resumeRendering);
    };
  }, [documentRootRef, setRenderSuspension]);

  useEffect(() => {
    const stage = stageRef.current;
    const documentRoot = documentRootRef.current;
    if (!stage || !documentRoot) return undefined;
    const renderController = renderControllerRef.current;
    let activityActive = false;
    const resumeDeferredRenders = () => {
      const deferred = [...renderController.deferred];
      renderController.deferred.clear();
      deferred.forEach((resume) => resume());
    };
    const scheduleScrollSettle = () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        scrollingRef.current = false;
        renderController.scrolling = false;
        scrollTimerRef.current = null;
        resumeDeferredRenders();
        notifyViewportSettled();
      }, SCROLL_SETTLE_MS);
    };
    const handleScroll = () => {
      if (!scrollingRef.current) {
        scrollingRef.current = true;
        renderController.scrolling = true;
      }
      if (!activityActive) scheduleScrollSettle();
    };
    const handleActivityStart = () => {
      activityActive = true;
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
      scrollingRef.current = true;
      renderController.scrolling = true;
    };
    const handleActivityEnd = () => {
      activityActive = false;
      if (scrollingRef.current) scheduleScrollSettle();
    };
    stage.addEventListener("scroll", handleScroll, { passive: true });
    documentRoot.addEventListener("workspace:scrollactivitystart", handleActivityStart);
    documentRoot.addEventListener("workspace:scrollactivityend", handleActivityEnd);
    return () => {
      stage.removeEventListener("scroll", handleScroll);
      documentRoot.removeEventListener("workspace:scrollactivitystart", handleActivityStart);
      documentRoot.removeEventListener("workspace:scrollactivityend", handleActivityEnd);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
      scrollingRef.current = false;
      renderController.scrolling = false;
      resumeDeferredRenders();
    };
  }, [documentRootRef, notifyViewportSettled, stageRef]);

  // A resized stage shows a different part of each page.
  useEffect(() => {
    const frame = requestAnimationFrame(notifyViewportSettled);
    return () => cancelAnimationFrame(frame);
  }, [notifyViewportSettled, stageViewport]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask;
    let finishPdfRead = () => {};
    let geometryFrame = 0;
    let cancelOfflineCapture = () => {};
    async function load() {
      const measureLoad = import.meta.env.VITE_WORKSPACE_BENCHMARK === "1";
      const started = window.performance.now();
      const sourceTiming = { storageMs: 0, integrityMs: 0 };
      try {
        setStatus("Loading PDF…");
        setPdfError("");
        setDocumentProxy(null);
        setFailedPages(new Set());
        setDefaultPageAspectRatio(A4_PAGE_RATIO);
        geometryAnchorRef.current = null;
        setPageAspectRatios(new Map());

        const ownerId = currentOfflineUserId();
        const prepared = !onlineOnly && ownerId
          ? await claimPreparedReaderDocument(ownerId, pdfUrl).catch(() => null)
          : null;
        if (cancelled) {
          if (prepared?.loadingTask) void prepared.loadingTask.destroy().catch(() => undefined);
          return;
        }

        let nextDocument;
        let usingStoredBytes = false;
        let geometry;
        let total;
        let libraryMs = 0;
        let sourceMs = 0;
        let parseMs = 0;
        let geometryMs = 0;
        let rememberOpenedPdf = null;
        const isCancelled = () => cancelled;

        if (prepared) {
          loadingTask = prepared.loadingTask;
          nextDocument = prepared.documentProxy;
          geometry = new Map(prepared.geometry || []);
          total = prepared.totalPages || nextDocument.numPages;
          usingStoredBytes = true;
          const target = Math.max(1, Math.min(total, primaryPageRef.current || 1));
          const missingEssential = (target === 1 ? [1] : [target, 1]).filter((p) => !geometry.has(p));
          if (missingEssential.length) {
            const tGeo = window.performance.now();
            for (const pageNum of missingEssential) {
              if (cancelled) return;
              const measured = await measurePageRange(nextDocument, pageNum, pageNum, isCancelled);
              measured.forEach((size, p) => geometry.set(p, size));
            }
            geometryMs = Math.round(window.performance.now() - tGeo);
          }
          sourceTiming.storageMs = prepared.timing?.storageMs || 0;
          sourceTiming.integrityMs = prepared.timing?.integrityMs || 0;
          libraryMs = prepared.timing?.libraryMs || 0;
          parseMs = prepared.timing?.parseMs || 0;
        } else {
          const [pdfjs, pdfSourceMod] = await Promise.all([loadPdfLibrary(), import("../../offline/pdfSource.js")]);
          const { pdfDocumentSource, downloadedPdfSource, isPdfNetworkFailure, beginReaderPdfLoad } = pdfSourceMod;
          rememberOpenedPdf = pdfSourceMod.rememberOpenedPdf;
          const libraryReady = window.performance.now();
          libraryMs = Math.round(libraryReady - started);
          if (cancelled) return;
          if (!onlineOnly) finishPdfRead = beginReaderPdfLoad(pdfUrl);
          // A downloaded PDF arrives as its stored bytes, read for this open only.
          const source = onlineOnly
            ? { url: assetPath(pdfUrl) }
            : await pdfDocumentSource(pdfUrl, assetPath, { timing: sourceTiming });
          usingStoredBytes = "data" in source;
          if (cancelled) return;
          const sourceReady = window.performance.now();
          sourceMs = Math.round(sourceReady - libraryReady);
          const sharedWorker = getSharedPdfWorker(pdfjs);
          const openWith = (src) => {
            const rangeOpts = "url" in src
              ? { disableAutoFetch: true, disableStream: false, rangeChunkSize: 262144 }
              : {};
            return pdfjs.getDocument(sharedWorker ? { ...rangeOpts, ...src, worker: sharedWorker } : { ...rangeOpts, ...src });
          };
          loadingTask = openWith(source);
          try {
            nextDocument = await loadingTask.promise;
          } catch (error) {
            // A server URL resolved while online stays on this sheet after the
            // connection goes; an unreachable server then opens the stored copy.
            const stored = !cancelled && !onlineOnly && isPdfNetworkFailure(error)
              ? await downloadedPdfSource(pdfUrl, { timing: sourceTiming })
              : null;
            if (!stored || cancelled) throw error;
            await loadingTask.destroy().catch(() => undefined);
            if (cancelled) return;
            loadingTask = openWith(stored);
            nextDocument = await loadingTask.promise;
            usingStoredBytes = true;
          }
          finishPdfRead();
          finishPdfRead = () => {};
          if (cancelled) return;
          const parsed = window.performance.now();
          parseMs = Math.round(parsed - sourceReady);
          total = nextDocument.numPages;
          const target = Math.max(1, Math.min(total, primaryPageRef.current || 1));
          // Measure only the target visible page (plus page 1 for default ratio)
          // so the first visible page can begin painting immediately.
          geometry = await measurePageRange(nextDocument, target, target, isCancelled);
          if (target !== 1 && !cancelled) {
            const firstPageGeo = await measurePageRange(nextDocument, 1, 1, isCancelled);
            firstPageGeo.forEach((size, p) => geometry.set(p, size));
          }
          if (cancelled) return;
          geometryMs = Math.round(window.performance.now() - parsed);
        }

        const readyAt = window.performance.now();
        loadTimingRef.current = {
          pdfUrl,
          preparedHit: Boolean(prepared),
          sourceKind: prepared ? "prepared" : usingStoredBytes ? "local" : "network",
          pageCount: total,
          started,
          readyAt,
          libraryMs,
          storageMs: sourceTiming.storageMs,
          integrityMs: sourceTiming.integrityMs,
          sourceMs,
          parseMs,
          geometryMs,
          recordedFirstPaint: false,
        };
        if (measureLoad) recordWorkspacePdfLoadTiming({
          pageCount: total,
          libraryMs,
          sourceMs,
          parseMs,
          geometryMs
        });
        applyMeasuredGeometry(geometry);
        setDocumentProxy(nextDocument);
        onPageCount(total);
        setStatus("");
        if (geometry.size < total) {
          const measureRemaining = async () => {
            const unmeasuredRanges = [];
            let rangeStart = 0;
            for (let page = 1; page <= total; page += 1) {
              if (!geometry.has(page)) {
                if (!rangeStart) rangeStart = page;
              } else if (rangeStart) {
                unmeasuredRanges.push([rangeStart, page - 1]);
                rangeStart = 0;
              }
            }
            if (rangeStart) unmeasuredRanges.push([rangeStart, total]);
            const extra = new Map();
            for (const [startPage, endPage] of unmeasuredRanges) {
              if (cancelled) return;
              const batch = await measurePageRange(nextDocument, startPage, endPage, isCancelled);
              batch.forEach((size, page) => extra.set(page, size));
            }
            if (cancelled || !extra.size) return;
            const merged = new Map([...geometry, ...extra]);
            const applyWhenSettled = () => {
              if (cancelled) return;
              if (renderControllerRef.current.suspended) {
                merged.forEach((size, pageNumber) => {
                  pendingPageGeometryRef.current.set(pageNumber, size);
                });
                return;
              }
              if (scrollingRef.current) {
                geometryFrame = window.requestAnimationFrame(applyWhenSettled);
                return;
              }
              const stage = stageRef.current;
              const key = primaryPageKeyRef.current;
              const element = pageElementsRef.current.get(key);
              if (stage && element) {
                geometryAnchorRef.current = {
                  key,
                  element,
                  width: element.offsetWidth,
                  scrollTop: stage.scrollTop,
                  offset: element.getBoundingClientRect().top - stage.getBoundingClientRect().top
                };
              }
              applyMeasuredGeometry(merged);
            };
            applyWhenSettled();
          };
          geometryFrame = window.requestAnimationFrame(() => void measureRemaining().catch(() => undefined));
        }
        if (!onlineOnly && !usingStoredBytes && rememberOpenedPdf && !isConstrainedAppleDevice()) {
          let captureTimer = 0;
          let captureIdle = 0;
          const scheduleCapture = (delayMs) => {
            const runCapture = () => {
              captureTimer = 0;
              captureIdle = 0;
              if (cancelled) return;
              if (gestureActiveRef.current || renderControllerRef.current.suspended) {
                captureTimer = window.setTimeout(() => scheduleCapture(4000), 4000);
                return;
              }
              void rememberOpenedPdf(pdfUrl, nextDocument).catch(() => undefined);
            };
            if (typeof window.requestIdleCallback === "function") {
              captureIdle = window.requestIdleCallback(runCapture, { timeout: delayMs });
            } else {
              // Safari/iOS lacks requestIdleCallback; use a real idle delay instead of
              // requestAnimationFrame so initial byte-range rendering is never preempted
              // by pdfDocument.getData() downloading the entire PDF on frame 1.
              captureTimer = window.setTimeout(runCapture, delayMs);
            }
          };
          scheduleCapture(8000);
          cancelOfflineCapture = () => {
            if (captureTimer) window.clearTimeout(captureTimer);
            if (captureIdle && typeof window.cancelIdleCallback === "function") {
              window.cancelIdleCallback(captureIdle);
            }
          };
        }
      } catch {
        if (!cancelled) {
          // PDF.js diagnostics can contain private URLs and HTTP status codes.
          const ar = currentAppLocale() === "ar";
          const offline = typeof navigator !== "undefined" && navigator.onLine === false;
          const message = offline
            ? (ar ? "هذا الشيت يحتاج اتصالاً بالإنترنت." : "This sheet needs an internet connection.")
            : (ar ? "تعذر عرض الشيت. حاول مجددًا." : "This sheet could not be displayed. Try again.");
          setPdfError(message);
          setStatus(message);
        }
      }
    }
    load();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(geometryFrame);
      cancelOfflineCapture();
      finishPdfRead();
      renderQueueRef.current?.clear();
      void loadingTask?.destroy().catch(() => undefined);
    };
  }, [applyMeasuredGeometry, loadRevision, onPageCount, onlineOnly, pdfUrl, stageRef]);

  useEffect(() => {
    if (documentProxy || pdfError) {
      setLoadStalled(false);
      return undefined;
    }
    // A very slow network is not an error, but the reader should never be left
    // with a spinner and no way forward.
    const timer = window.setTimeout(() => setLoadStalled(true), SLOW_LOAD_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [documentProxy, loadRevision, pdfError]);

  // The workspace exports from this same document rather than downloading
  // and parsing the file a second time, which also covers offline sheets whose
  // blob: URL the production policy will not let it fetch.
  useEffect(() => {
    if (!onDocumentLoaded) return undefined;
    onDocumentLoaded(documentProxy);
    return () => onDocumentLoaded(null);
  }, [documentProxy, onDocumentLoaded]);

  useEffect(() => {
    if (!documentProxy || !onDocumentReady) return undefined;
    const frame = window.requestAnimationFrame(onDocumentReady);
    return () => window.cancelAnimationFrame(frame);
  }, [documentProxy, onDocumentReady]);

  useEffect(() => {
    const stage = stageRef.current;
    const documentRoot = documentRootRef.current;
    if (!stage || !documentRoot || !pageElementsRef.current.size) return undefined;
    const renderVisibility = new Set();
    const observedWorkspaceKeys = new Set();
    const intersectingPages = new Set();
    const geometryIsLocked = () => suspensionRef.current.split || documentRoot.classList.contains("is-live-pinching") || documentRoot.classList.contains("is-zoom-settling");
    const updateCurrentFromGeometry = () => {
      if (geometryIsLocked()) return;
      const stageBounds = stage.getBoundingClientRect();
      let bestPage = primaryPageKeyRef.current;
      let bestVisibleArea = 0;
      const candidates = new Set();
      intersectingPages.forEach((key) => candidates.add(key));
      observedWorkspaceKeys.forEach((key) => candidates.add(key));
      if (Number.isSafeInteger(primaryPageKeyRef.current)) candidates.add(primaryPageKeyRef.current);
      const checkPage = (element, pageNumber) => {
        if (!element) return;
        const bounds = element.getBoundingClientRect();
        const visibleHeight = Math.max(0, Math.min(bounds.bottom, stageBounds.bottom) - Math.max(bounds.top, stageBounds.top));
        const visibleWidth = Math.max(0, Math.min(bounds.right, stageBounds.right) - Math.max(bounds.left, stageBounds.left));
        const visibleArea = visibleHeight * visibleWidth;
        if (visibleArea > bestVisibleArea) {
          bestVisibleArea = visibleArea;
          bestPage = pageNumber;
        }
      };
      if (candidates.size > 0) {
        candidates.forEach((pageNumber) => checkPage(pageElementsRef.current.get(pageNumber), pageNumber));
      }
      if (bestVisibleArea === 0) {
        pageElementsRef.current.forEach(checkPage);
      }
      if (bestVisibleArea > 0) {
        const element = pageElementsRef.current.get(bestPage);
        commitPrimaryPage(bestPage, Number(element?.dataset.pdfAnchor));
      }
    };
    const renderObserver = new window.IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const target = /** @type {HTMLElement} */ (entry.target);
        const workspaceKey = Number(target.dataset.workspacePage);
        if (Number.isSafeInteger(workspaceKey)) {
          if (entry.isIntersecting) observedWorkspaceKeys.add(workspaceKey);
          else observedWorkspaceKeys.delete(workspaceKey);
        }
        const pdfPage = Number(target.dataset.pdfPage);
        if (pdfPage <= 0) return;
        if (entry.isIntersecting) renderVisibility.add(pdfPage);
        else renderVisibility.delete(pdfPage);
      });
      const nextPages = new Set(renderVisibility);
      if (!nextPages.size) return;
      if (renderControllerRef.current.suspended) pendingNearbyPagesRef.current = nextPages;
      else commitNearbyPages(nextPages);
    }, { root: stage, rootMargin: isHorizontal ? "0px 160%" : "160% 0px", threshold: 0 });
    let geometryRaf = 0;
    const scheduleCurrentFromGeometry = () => {
      if (geometryRaf) return;
      geometryRaf = window.requestAnimationFrame(() => {
        geometryRaf = 0;
        updateCurrentFromGeometry();
      });
    };
    const pageObserver = new window.IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const key = Number(/** @type {HTMLElement} */ (entry.target).dataset.workspacePage);
        if (entry.isIntersecting && entry.intersectionRatio > 0) intersectingPages.add(key);
        else intersectingPages.delete(key);
      });
      // Observer entries may describe the frame before a zoom or a fast pan.
      // Coalesce geometry reads to at most once per animation frame.
      scheduleCurrentFromGeometry();
    }, { root: stage, threshold: [0, 0.1, 0.5, 0.9] });
    pageElementsRef.current.forEach((element) => {
      renderObserver.observe(element);
      pageObserver.observe(element);
    });
    const viewportListeners = renderControllerRef.current.viewportListeners;
    viewportListeners.add(updateCurrentFromGeometry);
    documentRoot.addEventListener("workspace:zoomgeometrysettled", updateCurrentFromGeometry);
    documentRoot.addEventListener("workspace:zoomgeometrysettled", notifyViewportSettled);
    return () => {
      if (geometryRaf) window.cancelAnimationFrame(geometryRaf);
      viewportListeners.delete(updateCurrentFromGeometry);
      documentRoot.removeEventListener("workspace:zoomgeometrysettled", notifyViewportSettled);
      renderObserver.disconnect();
      pageObserver.disconnect();
      documentRoot.removeEventListener("workspace:zoomgeometrysettled", updateCurrentFromGeometry);
    };
  }, [commitNearbyPages, commitPrimaryPage, documentRootRef, isHorizontal, notifyViewportSettled, pageCount, pageGeometryReady, stageRef, visiblePageCount, visiblePageStart, virtualPages, wakeToken]);

  // Nothing is laid out at a guessed page shape. The sheet knows its page count
  // long before the file is open, so the reader used to raise a full document of
  // A4 placeholders - 41 of them here, 75426px - and then collapse it to the
  // real 30725px the moment the pages were measured. A jump issued during that
  // window was resolved against the taller document and left the reader pages
  // away from the one it was sent to. Page boxes appear once they can be drawn
  // at the size the file actually is.
  const pdfPages = useMemo(() => (
    pageGeometryReady ? visiblePdfPages(pageCount, visiblePageStart, visiblePageCount) : []
  ), [pageCount, pageGeometryReady, visiblePageCount, visiblePageStart]);
  const pages = useMemo(() => composeWorkspacePages(pdfPages, virtualPages), [pdfPages, virtualPages]);
  const firstVisiblePage = pdfPages[0] || 1;
  const lastVisiblePage = pdfPages.at(-1) || firstVisiblePage;
  // Enlarged page bitmaps consume much more GPU memory. Keep fewer off-screen
  // pages rasterized while zoomed in; retain the wider buffer at fit/zoom-out.
  const renderOverscanPages = catalogRenderOverscan(zoom, isSplitPane ? splitIds.length : 1);
  // The render observer's margin is a share of the stage height, so a sheet of
  // short 16:9 slides admits several times more pages than a tall A4 one, and
  // every extra page is a full-size canvas held in memory. This is how far the
  // reader will actually keep pages rasterized: what the stage can show, plus
  // the overscan, so live canvases follow the viewport rather than page shape.
  const renderReach = useMemo(() => {
    const pageHeight = Math.max(1, A4_PAGE_WIDTH * defaultPageAspectRatio * zoom);
    const pagesOnScreen = isHorizontal ? 1 : Math.ceil(stageViewport.height / pageHeight);
    return Math.max(1, pagesOnScreen) + renderOverscanPages;
  }, [defaultPageAspectRatio, isHorizontal, renderOverscanPages, stageViewport.height, zoom]);
  const pagesToRender = useMemo(() => {
    const next = new Set();
    for (let offset = -renderOverscanPages; offset <= renderOverscanPages; offset += 1) {
      const pageNumber = primaryPage + offset;
      if (pageNumber >= firstVisiblePage && pageNumber <= lastVisiblePage) next.add(pageNumber);
    }
    nearbyPages.forEach((pageNumber) => {
      if (Math.abs(pageNumber - primaryPage) > renderReach) return;
      if (pageNumber >= firstVisiblePage && pageNumber <= lastVisiblePage) next.add(pageNumber);
    });
    return next;
  }, [firstVisiblePage, lastVisiblePage, nearbyPages, primaryPage, renderOverscanPages, renderReach]);
  const baseDocumentHeight = useMemo(() => pages.reduce((total, entry) => (
    total + A4_PAGE_WIDTH * (entry.kind === "virtual" ? A4_PAGE_RATIO : pageAspectRatios.get(entry.pdfPage) || defaultPageAspectRatio)
  ), Math.max(0, pages.length - 1) * A4_PAGE_GAP), [defaultPageAspectRatio, pageAspectRatios, pages]);
  const scaledDocumentWidth = A4_PAGE_WIDTH * zoom;
  // A page occupies one viewport-sized slot at fit width. At higher zoom it
  // gets its own wider slot, so students can still pan the enlarged page.
  const slotWidth = horizontalPageSlotWidth(stageViewport.width, zoom, A4_PAGE_WIDTH);
  const pageGap = slotWidth / zoom - A4_PAGE_WIDTH;
  const maximumPageHeight = useMemo(() => pages.reduce((height, entry) => Math.max(height,
    A4_PAGE_WIDTH * (entry.kind === "virtual" ? A4_PAGE_RATIO : pageAspectRatios.get(entry.pdfPage) || defaultPageAspectRatio)), 0), [defaultPageAspectRatio, pageAspectRatios, pages]);
  const horizontalDocumentHeight = maximumPageHeight * zoom;
  // Render the whiteboard action outside the zoomed page layer. Previously it
  // was scaled with the PDF and could sit below the scrollable surface's final
  // visible edge. Give it an explicit unscaled 88px slot and enough bottom
  // clearance for the iPad home indicator / floating page dock.
  const footerSlotHeight = documentFooter ? 88 : 0;
  const footerGap = documentFooter ? 20 : 0;
  const footerBottomClearance = documentFooter
    ? Math.min(200, Math.max(96, stageViewport.height * 0.22))
    : 0;
  const footerTop = baseDocumentHeight * zoom + footerGap;
  const verticalSurfaceHeight = documentFooter
    ? footerTop + footerSlotHeight + footerBottomClearance
    : baseDocumentHeight * zoom + stageViewport.height / 2;
  const horizontalContentWidth = pages.length * slotWidth;
  const surfaceStyle = /** @type {import("react").CSSProperties} */ ({
    "--workspace-a4-zoom": zoom,
    width: isHorizontal ? `${Math.max(stageViewport.width, horizontalContentWidth + (documentFooter ? slotWidth : 0))}px` : `${Math.max(scaledDocumentWidth, stageViewport.width)}px`,
    height: isHorizontal ? `${Math.max(stageViewport.height, horizontalDocumentHeight + stageViewport.height / 2)}px` : `${verticalSurfaceHeight}px`
  });
  const liveLayerStyle = /** @type {import("react").CSSProperties} */ ({
    left: isHorizontal ? "0px" : `${Math.max(0, (stageViewport.width - scaledDocumentWidth) / 2)}px`,
    top: "0px",
    width: isHorizontal ? `${horizontalContentWidth}px` : `${scaledDocumentWidth}px`,
    height: isHorizontal ? `${horizontalDocumentHeight}px` : `${baseDocumentHeight * zoom}px`
  });
  const footerAnchorStyle = /** @type {import("react").CSSProperties} */ ({
    "--workspace-footer-view-width": `${stageViewport.width}px`,
    left: isHorizontal ? `${horizontalContentWidth}px` : "0px",
    top: isHorizontal ? `${Math.max(96, stageViewport.height * 0.32)}px` : `${footerTop}px`,
    width: isHorizontal ? `${slotWidth}px` : `${Math.max(stageViewport.width, scaledDocumentWidth)}px`
  });
  const documentStyle = /** @type {import("react").CSSProperties} */ ({
    "--workspace-a4-zoom": zoom,
    "--workspace-a4-page-gap": `${A4_PAGE_GAP}px`,
    ...(isHorizontal ? {
      display: "flex",
      alignItems: "flex-start",
      width: "max-content",
      gap: `${pageGap}px`,
      paddingInline: `${pageGap / 2}px`
    } : {}),
    transform: `scale(${zoom})`
  });

  // The vertical document begins at the top of its scroll surface. Previously
  // a half-viewport offset above page one let a downward drag expose a huge
  // empty strip and made the first page settle behind the toolbar. The stage's
  // own padding provides the only top clearance. Horizontal pages keep their
  // separate viewport-sized slot geometry. Zoom anchoring is owned by the
  // workspace, while horizontal/vertical resizing preserves reading position.
  const previousLayoutRef = useRef({ viewport: stageViewport, zoom, pageDirection });
  useLayoutEffect(() => {
    const previous = previousLayoutRef.current;
    previousLayoutRef.current = { viewport: stageViewport, zoom, pageDirection };
    const stage = stageRef.current;
    // Before the pages are laid out there is no reading position to keep.
    if (!stage || !pageGeometryReady || previous.viewport === stageViewport || Math.abs(previous.zoom - zoom) > .0001) return;
    if (isHorizontal) {
      if (previous.pageDirection === "horizontal") {
        const oldSlot = horizontalPageSlotWidth(previous.viewport.width, zoom, A4_PAGE_WIDTH);
        const currentIndex = Math.max(0, pages.findIndex((entry) => entry.key === primaryPageKeyRef.current));
        const relativeLeft = stage.scrollLeft - currentIndex * oldSlot;
        stage.scrollLeft = Math.max(0, currentIndex * slotWidth + relativeLeft * slotWidth / oldSlot);
      }
      return;
    }
    const documentWidth = A4_PAGE_WIDTH * zoom;
    const rightToLeft = window.getComputedStyle(stage).direction === "rtl";
    const layout = (viewport) => ({
      width: viewport.width,
      centreLine: viewport.width / 2,
      surfaceWidth: Math.max(documentWidth, viewport.width),
      documentLeft: Math.max(0, (viewport.width - documentWidth) / 2)
    });
    const before = layout(previous.viewport);
    const after = layout(stageViewport);
    // Right-to-left scrollers count from the right edge, towards negative.
    const visibleLeft = rightToLeft ? before.surfaceWidth - before.width + stage.scrollLeft : stage.scrollLeft;
    const documentCentre = visibleLeft + before.centreLine - before.documentLeft;
    const overflow = Math.max(0, after.surfaceWidth - after.width);
    const nextLeft = Math.min(overflow, Math.max(0, documentCentre + after.documentLeft - after.centreLine));
    stage.scrollLeft = rightToLeft ? nextLeft - overflow : nextLeft;
    // Vertical pages no longer have a height-dependent top offset. Resizing
    // the reader must not shift the reading position by half the delta.
  }, [isHorizontal, pageDirection, pageGeometryReady, pages, slotWidth, stageRef, stageViewport, zoom]);

  // A split pane is shorter and often has a different fitted zoom than its
  // neighbour. Each reader keeps its own scroll position, so the first PDF
  // page could land 20–50px below the top while the adjacent page starts
  // immediately below the shared toolbar. Align only a page that is already
  // near the beginning; never pull a student back from a later reading point.
  useLayoutEffect(() => {
    if (!isSplitPane || isHorizontal || !pageGeometryReady) return undefined;
    let animationFrame = 0;
    let secondFrame = 0;
    const alignNearStart = () => {
      const stage = stageRef.current;
      const firstPage = documentRootRef.current?.querySelector(".workspace-v2-a4-page");
      if (!stage || !firstPage) return;
      const pageRect = firstPage.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      if (pageRect.height <= 0 || stageRect.height <= 0) return;
      const desiredTop = stageRect.top;
      const offset = pageRect.top - desiredTop;
      // Only correct the blank strip above page one. Negative offsets represent
      // deliberate reading/scrolling and must remain untouched.
      if (Math.abs(offset) > 1 && offset >= -24 && offset <= Math.max(96, stageRect.height * .18)) {
        stage.scrollTop = Math.max(0, stage.scrollTop + offset);
      }
    };
    animationFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(alignNearStart);
    });
    return () => {
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(secondFrame);
    };
  }, [documentRootRef, isSplitPane, isHorizontal, pageGeometryReady, stageRef, stageViewport, zoom]);

  return (
    <div className="workspace-v2-a4-zoom-surface" style={surfaceStyle}>
      <div ref={documentRootRef} className="workspace-v2-a4-live-layer" style={liveLayerStyle} aria-busy={Boolean(status)}>
        <div className={`workspace-v2-a4-document${isHorizontal ? " is-horizontal" : ""}`} style={documentStyle}>
        {pages.map((entry) => (
          <section
            key={entry.key}
            ref={(element) => { if (element) pageElementsRef.current.set(entry.key, element); else pageElementsRef.current.delete(entry.key); }}
            className={`workspace-v2-a4-page${entry.kind === "virtual" ? ` is-virtual is-background-${entry.background}` : ""}`}
            data-workspace-page={entry.key}
            data-pdf-anchor={entry.pdfPage}
            data-pdf-page={entry.kind === "pdf" ? entry.pdfPage : undefined}
            style={{
              width: `${A4_PAGE_WIDTH}px`,
              height: `${A4_PAGE_WIDTH * (entry.kind === "virtual" ? A4_PAGE_RATIO : pageAspectRatios.get(entry.pdfPage) || defaultPageAspectRatio)}px`,
              // WebKit can keep a formerly hidden auto-contained subtree skipped.
              // Pages in the active raster window need laid-out ink and canvases.
              contentVisibility: paneActive && (entry.kind === "virtual" || pagesToRender.has(entry.pdfPage)) ? "visible" : "auto"
            }}
            aria-label={entry.kind === "virtual" ? `${entry.background} workspace page after PDF page ${entry.pdfPage}` : `PDF page ${entry.pdfPage} of ${pageCount}`}
          >
            {entry.kind === "pdf" && <span className="workspace-pdf-placeholder" aria-hidden="true">{entry.pdfPage} …</span>}
            {entry.kind === "pdf" && paneActive && (pagesToRender.has(entry.pdfPage) || Math.abs(entry.pdfPage - primaryPage) <= renderReach * 2) && <A4PdfCanvas
              documentProxy={documentProxy}
              pageNumber={entry.pdfPage}
              pageAspectRatio={pageAspectRatios.get(entry.pdfPage) || defaultPageAspectRatio}
              renderZoom={renderScale}
              shouldRender={pagesToRender.has(entry.pdfPage)}
              evictionDelayMs={isSplitPane || Math.abs(entry.pdfPage - primaryPage) > renderReach * 2 ? DISTANT_CANVAS_EVICTION_MS : CANVAS_EVICTION_MS}
              renderRevision={pagesToRender.has(entry.pdfPage) ? renderRevision : 0}
              wakeToken={wakeToken}
              renderController={renderControllerRef.current}
              priority={pagePriority(entry.pdfPage - primaryPage, travel.direction, travel.fast)}
              renderQueue={renderQueueRef.current}
              onPageGeometry={commitPageGeometry}
              onPageRendered={handlePageRendered}
              onPageOutcome={notePageOutcome}
            />}
            {(entry.kind === "virtual" || pagesToRender.has(entry.pdfPage)) && renderPageOverlay(entry.key, entry.kind === "virtual" ? A4_PAGE_RATIO : pageAspectRatios.get(entry.pdfPage) || defaultPageAspectRatio)}
            {entry.kind === "pdf" && documentProxy && failedPages.has(entry.pdfPage) && <div className="workspace-v2-a4-status pdf-recovery" role="alert">
              <div className="pdf-recovery-card">
                <StudentStateArt />
                <h2>{currentAppLocale() === "ar" ? `تعذر عرض الصفحة ${entry.pdfPage}` : `Page ${entry.pdfPage} could not be drawn.`}</h2>
                <p>{currentAppLocale() === "ar" ? "أعد فتح هذه الصفحة فقط." : "Retry just this page."}</p>
                <button type="button" onClick={() => retryPage(entry.pdfPage)}>{currentAppLocale() === "ar" ? `إعادة عرض الصفحة ${entry.pdfPage}` : `Retry page ${entry.pdfPage}`}</button>
              </div>
            </div>}
          </section>
        ))}
        </div>
      </div>
      {documentProxy && documentFooter && <div className="workspace-v2-a4-footer-anchor" style={footerAnchorStyle}>{documentFooter}</div>}
      {!documentProxy && (
        pdfError || loadStalled ? (
          <div className="workspace-v2-a4-status pdf-recovery" role={pdfError ? "alert" : "status"} style={{ bottom: "auto", height: `${stageViewport.height}px` }}>
            <div className="pdf-recovery-card">
              <StudentStateArt kind={navigator.onLine === false ? "offline" : "error"} />
              <h2>{pdfError ? (currentAppLocale() === "ar" ? "تعذر فتح الشيت" : "Could not open sheet") : (currentAppLocale() === "ar" ? "التحميل يستغرق وقتًا" : "Still loading")}</h2>
              <p>{pdfError || (currentAppLocale() === "ar" ? "استغرق فتح الشيت وقتًا أطول من المعتاد." : "This PDF is taking longer than usual.")}</p>
              <button type="button" onClick={retryDocument}>{currentAppLocale() === "ar" ? "إعادة فتح الشيت" : "Retry PDF"}</button>
            </div>
          </div>
        ) : (
          <div className="workspace-v2-a4-status is-skeleton" role="status" style={{ bottom: "auto", minHeight: `${stageViewport.height}px` }}>
            <WorkspaceDocumentSkeleton showChrome={false} statusLabel={status || "Loading PDF…"} />
          </div>
        )
      )}
    </div>
  );
}
