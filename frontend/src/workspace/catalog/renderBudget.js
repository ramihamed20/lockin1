import { WORKSPACE_RENDER } from "../config.js";
import { boundedOutputScale } from "../document/coordinateTransforms.js";
import { isConstrainedAppleDevice } from "../../lib/legacyAppleCompat.js";
import { getCachedAppVersionInfo, isAndroidApp } from "../../platform/mobile/bridge.js";

const LOW_RAM_ANDROID_INK_PIXELS = 4_000_000;

/**
 * Detects low-RAM Android handsets (<=3.5 GB RAM or Android `isLowRamDevice`)
 * in addition to constrained legacy Apple devices so high-end phones and
 * tablets keep full rendering & ink density while low-end handsets avoid OOM.
 */
export function isConstrainedMobileDevice() {
  if (isConstrainedAppleDevice()) return true;
  if (typeof navigator !== "undefined") {
    const devMem = Number(/** @type {any} */ (navigator).deviceMemory);
    if (Number.isFinite(devMem) && devMem > 0 && devMem <= 3) return true;
  }
  const info = getCachedAppVersionInfo();
  if (info?.isLowRamDevice) return true;
  if (info && Number(info.totalMemoryMb) > 0 && Number(info.totalMemoryMb) <= 3500) {
    return true;
  }
  return false;
}

/** Keeps full-page PDF back buffers within mobile and tablet memory limits. */
export function catalogCanvasPixelBudget(viewportWidth, coarsePointer = false, constrained = isConstrainedMobileDevice()) {
  const width = Math.max(0, Number(viewportWidth) || 0);
  if (!coarsePointer) return WORKSPACE_RENDER.maximumCatalogCanvasPixels;
  if (width <= 600) {
    return constrained
      ? WORKSPACE_RENDER.maximumLegacyApplePhoneCanvasPixels
      : WORKSPACE_RENDER.maximumPhoneCanvasPixels;
  }
  if (width <= 1_200) {
    return constrained
      ? WORKSPACE_RENDER.maximumLegacyAppleTabletCanvasPixels
      : WORKSPACE_RENDER.maximumTabletCanvasPixels;
  }
  return WORKSPACE_RENDER.maximumCatalogCanvasPixels;
}

/** Bounds the on-screen detail canvas; see pdfDetailArea.js. */
export function catalogDetailCanvasPixelBudget(viewportWidth, coarsePointer = false, constrained = isConstrainedMobileDevice()) {
  const width = Math.max(0, Number(viewportWidth) || 0);
  if (!coarsePointer) return WORKSPACE_RENDER.maximumDetailCanvasPixels;
  if (width <= 600) {
    return constrained
      ? WORKSPACE_RENDER.maximumLegacyApplePhoneDetailCanvasPixels
      : WORKSPACE_RENDER.maximumPhoneDetailCanvasPixels;
  }
  if (width <= 1_200) {
    return constrained
      ? WORKSPACE_RENDER.maximumLegacyAppleTabletDetailCanvasPixels
      : WORKSPACE_RENDER.maximumTabletDetailCanvasPixels;
  }
  return WORKSPACE_RENDER.maximumDetailCanvasPixels;
}

/** Match screen pixels at the reader zoom while bounding the visible ink surface. */
export function inkCanvasOutputScale(cssWidth, cssHeight, devicePixelRatio = 1, zoom = 1) {
  const width = Math.max(1, Number(cssWidth) || 1);
  const height = Math.max(1, Number(cssHeight) || 1);
  const desired = Math.min(3, Math.max(1, Number(devicePixelRatio) || 1)) * Math.max(.01, Number(zoom) || 1);
  const maxInkPixels = (isAndroidApp() && isConstrainedMobileDevice())
    ? Math.min(WORKSPACE_RENDER.maximumInkCanvasPixels, LOW_RAM_ANDROID_INK_PIXELS)
    : WORKSPACE_RENDER.maximumInkCanvasPixels;
  const budget = Math.sqrt(maxInkPixels / (width * height));
  return Math.min(desired, budget);
}

/**
 * Whether a render continuation should wait for scrolling to settle. Only the
 * primary page and its immediate neighbours that are still blank keep
 * rendering during a scroll; anything that already shows a bitmap, or sits
 * further away, can wait a moment without the reader seeing a gap.
 * @param {number} priority 0 for the primary page, 10 per page of distance.
 * @param {HTMLCanvasElement | null | undefined} visibleCanvas
 */
export function deferDuringScroll(priority, visibleCanvas) {
  if (priority === 0) return false;
  const showsBitmap = Boolean(visibleCanvas && visibleCanvas.width > 0);
  return showsBitmap || priority > 11;
}


/** Limit the actual integer backing store, including the rounding of each edge. */
export function limitCatalogBitmapScale(width, height, desired, maximumPixels, maximumEdge = WORKSPACE_RENDER.maximumCatalogCanvasEdge) {
  const fits = (scale) => {
    const w = Math.ceil(width * scale);
    const h = Math.ceil(height * scale);
    return w <= maximumEdge && h <= maximumEdge && w * h <= maximumPixels;
  };
  if (fits(desired)) return desired;
  // Retain the highest safe density rather than rounding a budget upward.
  let low = 0;
  let high = Math.min(desired, maximumEdge / width, maximumEdge / height, Math.sqrt(maximumPixels / (width * height)));
  if (fits(high)) return high;
  for (let index = 0; index < 24; index += 1) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** Quantize only the raster density, never the reader's CSS zoom. */
export function catalogPageBitmapScale(width, height, zoom, dpr, maximumPixels) {
  const desired = boundedOutputScale(width, height, dpr, zoom, maximumPixels);
  const limited = Math.min(desired, WORKSPACE_RENDER.maximumCatalogCanvasEdge / width, WORKSPACE_RENDER.maximumCatalogCanvasEdge / height);
  // Quantize upward within the memory/edge cap so near-fit zooms (e.g. 1.05x
  // on iPad) do not drop below screen density and trigger a redundant full-page
  // detail canvas render on top of the base bitmap.
  const quantized = Math.max(1, Math.ceil(limited * 8) / 8);
  return limitCatalogBitmapScale(width, height, quantized, maximumPixels);
}


/** Keep the single-reader buffer, but reduce speculative work in split view or on constrained RAM budgets. */
export function catalogRenderOverscan(zoom, visiblePanes = 1, constrained = isConstrainedMobileDevice()) {
  if (constrained) return WORKSPACE_RENDER.legacyAppleOverscanPages;
  const normal = zoom > 1 ? 2 : WORKSPACE_RENDER.catalogOverscanPages;
  if (visiblePanes <= 1) return normal;
  return visiblePanes >= 3 ? 1 : Math.min(2, normal);
}
