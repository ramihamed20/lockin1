/** Shared Focus Workspace interaction and rendering limits. */
export const WORKSPACE_ZOOM = Object.freeze({
  minimum: 0.5,
  overviewMinimum: 0.25,
  maximum: 5,
  catalogMaximum: 5,
  pinchSensitivity: .48,
  wheelSensitivity: 0.0004,
  wheelMaximumDelta: 240,
  wheelSettleMs: 120
});

export const WORKSPACE_GESTURE = Object.freeze({
  horizontalEdgeReveal: 0,
  verticalEdgeReveal: 20,
  pinchElasticLimit: 28,
  intentDistance: 8,
  axisLockRatio: 1.25,
  doubleTapDelayMs: 310,
  doubleTapDistance: 34,
  panSampleWindowMs: 90,
  maximumPanSamples: 18
});

export const WORKSPACE_RENDER = Object.freeze({
  renderScaleSettleMs: 140,
  scrollSettleMs: 120,
  pageOverscanPixels: 900,
  catalogOverscanPages: 3,
  catalogDistantCanvasEvictionMs: 1_500,
  catalogCanvasEvictionMs: 4_000,
  maximumCatalogCanvasPixels: 5_000_000,
  maximumPhoneCanvasPixels: 2_000_000,
  maximumTabletCanvasPixels: 3_000_000,
  maximumLegacyApplePhoneCanvasPixels: 1_500_000,
  maximumLegacyAppleTabletCanvasPixels: 2_200_000,
  maximumCatalogCanvasEdge: 3200,
  maximumStudyCanvasPixels: 10_000_000,
  maximumInkCanvasPixels: 8_000_000,
  // The detail canvas covers only what is on screen (at most a page or two),
  // so it can afford a full screen of pixels where page bitmaps cannot.
  maximumPhoneDetailCanvasPixels: 4_000_000,
  maximumTabletDetailCanvasPixels: 6_000_000,
  maximumLegacyApplePhoneDetailCanvasPixels: 2_400_000,
  maximumLegacyAppleTabletDetailCanvasPixels: 3_400_000,
  maximumDetailCanvasPixels: 9_000_000,
  maximumDetailCanvasEdge: 4096,
  legacyAppleOverscanPages: 1
});
