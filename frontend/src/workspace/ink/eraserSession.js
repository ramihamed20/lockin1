import { ERASER_MODE, eraseStrokeWithPolyline, strokeIntersectsEraserPath } from "./strokeModel.js";
import { shapeIntersectsEraserPath } from "./shapeHitTesting.js";

const MAX_ERASER_RUN_POINTS = 96;
const MAX_PERSISTED_ERASURE_MASKS = 32;
const MIN_RUN_POINT_STEP = 0.25;

/**
 * @typedef {Object} AnnotationCommand
 * @property {"replace"} type
 * @property {any[]} before
 * @property {any[]} after
 */

/** A deep copy with exactly the original's keys, so undo restores an identical mark. */
function cloneAnnotation(annotation) {
  return {
    ...annotation,
    ...(Array.isArray(annotation?.points) ? { points: annotation.points.map((point) => ({ ...point })) } : {}),
    ...(annotation?.start ? { start: { ...annotation.start } } : {}),
    ...(annotation?.end ? { end: { ...annotation.end } } : {}),
    ...(Array.isArray(annotation?.erasures) ? { erasures: annotation.erasures.map((erasure) => ({ radius: erasure.radius, points: erasure.points.map((point) => ({ ...point })) })) } : {})
  };
}

function strokePageBounds(annotation) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of annotation?.points || []) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  if (!Number.isFinite(minX)) return null;
  const strokeHalfWidth = Math.max(0.6, (Number(annotation?.width) || 4) * 2.25 * 0.5) + 4;
  return { minX, maxX, minY, maxY, strokeHalfWidth };
}

function segmentNearBounds(bounds, a, b, radius, scale) {
  if (!bounds) return false;
  const padX = radius / Math.max(1e-4, scale.x) + bounds.strokeHalfWidth;
  const padY = radius / Math.max(1e-4, scale.y) + bounds.strokeHalfWidth;
  const segMinX = a.x < b.x ? a.x : b.x;
  const segMaxX = a.x > b.x ? a.x : b.x;
  if (segMaxX < bounds.minX - padX || segMinX > bounds.maxX + padX) return false;
  const segMinY = a.y < b.y ? a.y : b.y;
  const segMaxY = a.y > b.y ? a.y : b.y;
  if (segMaxY < bounds.minY - padY || segMinY > bounds.maxY + padY) return false;
  return true;
}

function appendPointToEntry(entry, previous, point, radius) {
  const prevPt = { x: previous.x, y: previous.y };
  const nextPt = { x: point.x, y: point.y };
  const samePoint = Math.hypot(nextPt.x - prevPt.x, nextPt.y - prevPt.y) <= 0.05;
  let run = entry.activeRun;
  if (!run || run.radius !== radius) {
    if (run && run.points.length === 1 && samePoint) {
      run.radius = radius;
      entry.dirty = true;
      return true;
    }
    run = { radius, points: samePoint ? [nextPt] : [prevPt, nextPt] };
    entry.runs.push(run);
    entry.activeRun = run;
    entry.dirty = true;
    return true;
  }
  const last = run.points[run.points.length - 1];
  const dist = Math.hypot(nextPt.x - last.x, nextPt.y - last.y);
  if (dist < MIN_RUN_POINT_STEP) return false;
  if (run.points.length >= MAX_ERASER_RUN_POINTS) {
    // Share the endpoint so consecutive mask chunks stay continuous with zero gap.
    const nextRun = { radius, points: [{ x: last.x, y: last.y }, nextPt] };
    entry.runs.push(nextRun);
    entry.activeRun = nextRun;
  } else {
    run.points.push(nextPt);
  }
  entry.dirty = true;
  return true;
}

/**
 * Owns one precision eraser drag outside React. All edits stay provisional until
 * `finish`, which returns one atomic replace command for undo/redo.
 *
 * Only touched strokes near the current pointer segment are updated per sample,
 * keeping sustained 30s/60s/120s erasing O(1) amortized per frame.
 */
/** @param {{ idFactory?: () => string }} [options] */
export function createEraserSession({ idFactory = () => String(globalThis.crypto.randomUUID()) } = {}) {
  let active = false;
  let page = null;
  let lastPoint = null;
  let pathPointCount = 0;
  let eraserRadius = 0;
  let eraserScale = { x: 1, y: 1 };
  let revision = 0;
  let candidateCount = 0;
  let hitWidthCache = new WeakMap();
  const before = new Map();
  /** @type {Map<string, { original: any, isShape: boolean, bounds: any, runs: Array<{radius: number, points: Array<{x:number,y:number}>}>, activeRun: any, preview: any[], dirty: boolean }>} */
  const entries = new Map();
  let cachedPreview = null;
  let cachedPreviewRevision = -1;

  function reset() {
    active = false;
    page = null;
    lastPoint = null;
    pathPointCount = 0;
    eraserRadius = 0;
    eraserScale = { x: 1, y: 1 };
    revision = 0;
    candidateCount = 0;
    hitWidthCache = new WeakMap();
    before.clear();
    entries.clear();
    cachedPreview = null;
    cachedPreviewRevision = -1;
  }

  function begin(point, annotationPage) {
    reset();
    active = true;
    page = annotationPage;
    lastPoint = point;
    pathPointCount = 1;
  }

  function refreshEntryPreview(entry) {
    if (!entry.dirty && entry.preview !== null) return entry.preview;
    if (entry.isShape) {
      entry.preview = [];
    } else {
      const previousErasures = entry.original.erasures || [];
      entry.preview = [{
        ...entry.original,
        erasures: [...previousErasures, ...entry.runs]
      }];
    }
    entry.dirty = false;
    return entry.preview;
  }

  function finalizeEntry(entry) {
    if (entry.isShape) return [];
    const previousErasures = entry.original.erasures || [];
    const totalMasks = previousErasures.length + entry.runs.length;
    if (totalMasks <= MAX_PERSISTED_ERASURE_MASKS) {
      return refreshEntryPreview(entry);
    }
    // Compact heavily scrubbed strokes into exact vector fragments once on finish.
    const flatPoints = [];
    for (const run of entry.runs) {
      for (const pt of run.points) flatPoints.push(pt);
    }
    const effectiveRadius = entry.runs.at(-1)?.radius ?? eraserRadius;
    const compacted = eraseStrokeWithPolyline(
      entry.original,
      flatPoints,
      effectiveRadius,
      ERASER_MODE.PRECISION,
      idFactory,
      eraserScale
    );
    return compacted.fragments;
  }

  return {
    begin,
    append(point, { annotationPage = page, candidates = [], radius: nextRadius = 0, scale: nextScale = undefined } = {}) {
      if (!active || annotationPage !== page) begin(point, annotationPage);
      const previous = lastPoint || point;
      const previousRadius = eraserRadius;
      const previousScale = eraserScale;
      const newlyChangedIds = [];
      eraserRadius = Math.max(0, Number(nextRadius) || 0);
      if (nextScale && Number(nextScale.x) > 0 && Number(nextScale.y) > 0) {
        eraserScale = { x: Number(nextScale.x), y: Number(nextScale.y) };
      }
      const radiusChanged = previousRadius !== eraserRadius;
      const scaleChanged = previousScale.x !== eraserScale.x || previousScale.y !== eraserScale.y;
      const pathMoved = !lastPoint || Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y) > 0.05;
      if (pathMoved) pathPointCount += 1;

      candidateCount += candidates.length;
      let anyStrokeUpdated = false;

      // Update already-touched ink strokes only when the current segment is near their AABB.
      for (const entry of entries.values()) {
        if (entry.isShape) continue;
        if (scaleChanged) {
          entry.dirty = true;
          anyStrokeUpdated = true;
        }
        if (segmentNearBounds(entry.bounds, previous, point, eraserRadius, eraserScale)) {
          if (appendPointToEntry(entry, previous, point, eraserRadius)) {
            anyStrokeUpdated = true;
          }
        } else {
          // Break the active run when leaving the stroke's bounding box so re-entering
          // later does not draw a straight line across untouched regions.
          entry.activeRun = null;
        }
      }

      // Check new candidates against the current segment.
      for (const original of candidates) {
        if (original?.locked) continue;
        if (before.has(original.id)) continue;
        const ink = ["pen", "pencil", "highlighter"].includes(original?.type);
        const shape = original?.type === "shape";
        if (!ink && !shape) continue;
        const hitsInk = ink && strokeIntersectsEraserPath(original, previous, point, eraserRadius, true, eraserScale, hitWidthCache);
        const hitsShape = shape && shapeIntersectsEraserPath(original, previous, point, eraserRadius, eraserScale);
        if (hitsInk || hitsShape) {
          const cloned = cloneAnnotation(original);
          before.set(original.id, cloned);
          const entry = {
            original: cloned,
            isShape: shape,
            bounds: ink ? strokePageBounds(cloned) : null,
            runs: [],
            activeRun: null,
            preview: null,
            dirty: true
          };
          if (ink) appendPointToEntry(entry, previous, point, eraserRadius);
          entries.set(original.id, entry);
          newlyChangedIds.push(original.id);
          anyStrokeUpdated = true;
        }
      }

      lastPoint = point;
      const previewChanged = anyStrokeUpdated || newlyChangedIds.length > 0 || (before.size > 0 && (radiusChanged || scaleChanged));
      if (previewChanged) revision += 1;
      return {
        changed: before.size > 0,
        previewChanged,
        newlyChangedIds,
        hiddenIds: [...before.keys()],
        candidateCount
      };
    },
    finish() {
      if (!before.size) {
        const result = { command: null, replacements: new Map(), candidateCount };
        reset();
        return result;
      }
      const replacements = new Map();
      const after = [];
      for (const [id, entry] of entries.entries()) {
        const fragments = finalizeEntry(entry);
        replacements.set(id, [...fragments]);
        for (const fragment of fragments) after.push(fragment);
      }
      /** @type {AnnotationCommand} */
      const command = {
        type: "replace",
        before: [...before.values()],
        after
      };
      const result = { command, replacements, candidateCount };
      reset();
      return result;
    },
    cancel() {
      const hiddenIds = [...before.keys()];
      reset();
      return hiddenIds;
    },
    getPreview() {
      if (cachedPreview && cachedPreviewRevision === revision) return cachedPreview;
      const annotations = [];
      for (const entry of entries.values()) {
        const fragments = refreshEntryPreview(entry);
        for (const fragment of fragments) annotations.push(fragment);
      }
      cachedPreview = {
        hiddenIds: [...before.keys()],
        annotations,
        svgCompatible: annotations.every((annotation) => before.get(annotation.id)?.points === annotation.points)
      };
      cachedPreviewRevision = revision;
      return cachedPreview;
    },
    getHiddenIds() {
      return [...before.keys()];
    },
    getLastPoint() {
      return lastPoint;
    },
    getDiagnostics() {
      return { active, page, changedCount: before.size, candidateCount, pathPointCount };
    }
  };
}
