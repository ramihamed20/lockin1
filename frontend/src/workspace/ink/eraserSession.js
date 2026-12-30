import { eraseStrokeWithPolyline, prepareEraserPolyline, strokeIntersectsEraserPath } from "./strokeModel.js";
import { shapeIntersectsEraserPath } from "./shapeHitTesting.js";
import { annotationBounds } from "../catalog/catalogWorkspaceState.js";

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

function segmentIntersectsBounds(previous, point, bounds, padding) {
  if (!bounds) return true;
  const minX = Math.min(previous.x, point.x) - padding;
  const maxX = Math.max(previous.x, point.x) + padding;
  const minY = Math.min(previous.y, point.y) - padding;
  const maxY = Math.max(previous.y, point.y) + padding;
  return maxX >= bounds.x && minX <= bounds.x + bounds.width && maxY >= bounds.y && minY <= bounds.y + bounds.height;
}

/**
 * Owns one eraser drag outside React. All edits stay provisional until
 * `finish`, which returns one atomic replace command for undo/redo.
 */
/** @param {{ idFactory?: () => string }} [options] */
export function createEraserSession({ idFactory = () => String(globalThis.crypto.randomUUID()) } = {}) {
  let active = false;
  let page = null;
  let lastPoint = null;
  let path = [];
  let eraserRadius = 0;
  let eraserMode;
  let eraserScale = { x: 1, y: 1 };
  let revision = 0;
  let materializedRevision = -1;
  let candidateCount = 0;
  let hitWidthCache = new WeakMap();
  const before = new Map();
  const working = new Map();
  const strokeBounds = new Map();
  const dirtyIds = new Set();

  function reset() {
    active = false;
    page = null;
    lastPoint = null;
    path = [];
    eraserRadius = 0;
    eraserMode = undefined;
    eraserScale = { x: 1, y: 1 };
    revision = 0;
    materializedRevision = -1;
    candidateCount = 0;
    hitWidthCache = new WeakMap();
    before.clear();
    working.clear();
    strokeBounds.clear();
    dirtyIds.clear();
  }

  function begin(point, annotationPage) {
    reset();
    active = true;
    page = annotationPage;
    lastPoint = point;
    path = [point];
  }

  function materialize() {
    if (materializedRevision === revision) return;
    if (!dirtyIds.size) {
      materializedRevision = revision;
      return;
    }
    const wholeRemoval = eraserMode === "object" || eraserMode === "stroke";
    let prepared = null;
    for (const id of dirtyIds) {
      const original = before.get(id);
      if (!original) continue;
      // Vector shapes and whole-stroke/object modes have no partial form.
      if (wholeRemoval || original.type === "shape") {
        working.set(id, []);
        continue;
      }
      if (prepared === null) {
        prepared = prepareEraserPolyline(path, eraserRadius, eraserScale);
        if (prepared) prepared.knownIntersecting = true;
      }
      const result = eraseStrokeWithPolyline(original, path, eraserRadius, eraserMode, idFactory, eraserScale, prepared);
      working.set(id, result.fragments);
    }
    dirtyIds.clear();
    materializedRevision = revision;
  }

  return {
    begin,
    append(point, { annotationPage = page, candidates = [], radius: nextRadius = 0, mode: nextMode = undefined, scale: nextScale = undefined } = {}) {
      if (!active || annotationPage !== page) begin(point, annotationPage);
      const previous = lastPoint || point;
      const previousRadius = eraserRadius;
      const previousMode = eraserMode;
      const previousScale = eraserScale;
      const newlyChangedIds = [];
      eraserRadius = Math.max(0, Number(nextRadius) || 0);
      eraserMode = nextMode;
      if (nextScale && Number(nextScale.x) > 0 && Number(nextScale.y) > 0) eraserScale = { x: Number(nextScale.x), y: Number(nextScale.y) };
      candidateCount += candidates.length;
      for (const original of candidates) {
        if (original?.locked) continue;
        if (before.has(original.id)) continue;
        const ink = ["pen", "pencil", "highlighter"].includes(original?.type);
        const shape = original?.type === "shape";
        if (!ink && !shape && eraserMode !== "object") continue;
        const bounds = eraserMode === "object" ? annotationBounds(original) : null;
        const hitsObject = !ink && !shape && bounds && [previous, point].some((sample) => sample.x >= bounds.x - eraserRadius / eraserScale.x && sample.x <= bounds.x + bounds.width + eraserRadius / eraserScale.x && sample.y >= bounds.y - eraserRadius / eraserScale.y && sample.y <= bounds.y + bounds.height + eraserRadius / eraserScale.y);
        // Every mode measures against the painted ink, including its width: a
        // tip that visibly covers the edge of a thick highlighter touches it.
        const hitsInk = ink && strokeIntersectsEraserPath(original, previous, point, eraserRadius, true, eraserScale, hitWidthCache);
        const hitsShape = shape && shapeIntersectsEraserPath(original, previous, point, eraserRadius, eraserScale);
        if (hitsObject || hitsInk || hitsShape) {
          before.set(original.id, cloneAnnotation(original));
          strokeBounds.set(original.id, bounds || annotationBounds(original));
          dirtyIds.add(original.id);
          newlyChangedIds.push(original.id);
        }
      }
      const pathChanged = !lastPoint || Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y) > .05;
      if (pathChanged) path.push(point);
      lastPoint = point;
      const configChanged = previousRadius !== eraserRadius || previousMode !== eraserMode
        || previousScale.x !== eraserScale.x || previousScale.y !== eraserScale.y;
      if (configChanged) {
        for (const id of before.keys()) dirtyIds.add(id);
      } else if (pathChanged && eraserMode !== "object" && eraserMode !== "stroke") {
        // Only strokes near the new segment need their partial clip refreshed.
        const padding = eraserRadius / Math.min(eraserScale.x, eraserScale.y) + 24;
        for (const [id, bounds] of strokeBounds.entries()) {
          if (segmentIntersectsBounds(previous, point, bounds, padding)) dirtyIds.add(id);
        }
      }
      const wholeRemoval = eraserMode === "object" || eraserMode === "stroke";
      const previewChanged = configChanged || newlyChangedIds.length > 0 || (!wholeRemoval && pathChanged && dirtyIds.size > 0);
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
      materialize();
      const replacements = new Map([...working.entries()].map(([id, fragments]) => [id, [...fragments]]));
      /** @type {AnnotationCommand} */
      const command = {
        type: "replace",
        before: [...before.values()],
        after: [...working.values()].flat()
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
      materialize();
      const annotations = [...working.values()].flat();
      return {
        hiddenIds: [...before.keys()],
        annotations,
        svgCompatible: annotations.every((annotation) => before.get(annotation.id)?.points === annotation.points)
      };
    },
    getHiddenIds() {
      return [...before.keys()];
    },
    getLastPoint() {
      return lastPoint;
    },
    getDiagnostics() {
      return { active, page, changedCount: before.size, candidateCount, pathPointCount: path.length };
    }
  };
}
