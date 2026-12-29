import { inkPattern } from "../../workspace/ink/patterns.js";
import { shapeOutlines } from "../ink/shapeHitTesting.js";
import { WORKSPACE_ZOOM } from "../config.js";
import { isVirtualPageKey, sanitizeVirtualPages } from "./virtualPages.js";
const SNAPSHOT_VERSION = 1;
const MAX_ANNOTATIONS = 5000;
const MAX_NOTES = 500;
const annotationBoundsCache = new WeakMap();

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function optionalNumber(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
}

function safePoint(point) {
  return {
    x: Math.min(1000, Math.max(0, finite(point?.x))),
    y: Math.min(1000, Math.max(0, finite(point?.y))),
    p: Math.min(1, Math.max(0, finite(point?.p))),
    t: Math.max(0, finite(point?.t, Date.now())),
    pointer: ["pen", "touch", "mouse", "unknown"].includes(point?.pointer) ? point.pointer : "unknown",
    pointerId: Math.max(0, Math.round(finite(point?.pointerId))),
    buttons: Math.max(0, Math.round(finite(point?.buttons))),
    pressureAvailable: point?.pressureAvailable === true,
    contactWidth: Math.max(0, finite(point?.contactWidth)),
    contactHeight: Math.max(0, finite(point?.contactHeight)),
    tiltX: Math.min(90, Math.max(-90, finite(point?.tiltX))),
    tiltY: Math.min(90, Math.max(-90, finite(point?.tiltY))),
    // Number(null) is 0, so a missing angle has to be tested before converting.
    altitudeAngle: optionalNumber(point?.altitudeAngle),
    azimuthAngle: optionalNumber(point?.azimuthAngle),
    twist: optionalNumber(point?.twist),
    tangentialPressure: optionalNumber(point?.tangentialPressure)
  };
}

// Fields every point of one stroke shares; the stored form keeps them once.
const STROKE_POINT_FIELDS = ["pointer", "pointerId", "buttons", "pressureAvailable"];

function sharedPointFields(value) {
  if (!value || typeof value !== "object") return null;
  return Object.fromEntries(STROKE_POINT_FIELDS.filter((field) => field in value).map((field) => [field, value[field]]));
}

// Values are kept exactly: a reload must redraw the very same outline.
function compactPoint(point, shared) {
  const stored = { x: point.x, y: point.y, t: point.t };
  if (point.p) stored.p = point.p;
  for (const field of STROKE_POINT_FIELDS) if (point[field] !== shared[field]) stored[field] = point[field];
  for (const field of ["contactWidth", "contactHeight", "tiltX", "tiltY"]) if (point[field]) stored[field] = point[field];
  for (const field of ["altitudeAngle", "azimuthAngle", "twist", "tangentialPressure"]) if (point[field] !== null) stored[field] = point[field];
  return stored;
}

/**
 * The stored form of an annotation. A raw point carries sixteen full-precision
 * fields, most of them defaults or the same for the whole stroke, so 300 short
 * strokes filled most of a localStorage quota. Here a point keeps only what
 * differs from what `safePoint` fills back in, and the fields a whole stroke
 * shares are kept once; `sanitizeCatalogAnnotation` expands it again on load.
 */
export function compactCatalogAnnotation(annotation) {
  /** @type {any} */
  const safe = sanitizeCatalogAnnotation(annotation);
  if (!safe?.points?.length) return safe;
  const first = safe.points[0];
  const shared = Object.fromEntries(STROKE_POINT_FIELDS.map((field) => [field, first[field]]));
  return {
    ...safe,
    pointShared: shared,
    points: safe.points.map((point) => compactPoint(point, shared))
  };
}

export function catalogWorkspaceStorageKey(owner, materialSlug, sheetSlug) {
  // LocalStorage is origin-wide.  A document key without the authenticated
  // owner lets the next account on a shared device restore somebody else's
  // unsynced annotations when IndexedDB is unavailable.
  const ownerPart = String(owner || "anonymous").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `lock-in.catalog-workspace.v${SNAPSHOT_VERSION}.${ownerPart}.${materialSlug}.${sheetSlug}`;
}

export function sanitizeCatalogAnnotation(annotation) {
  if (!annotation || typeof annotation !== "object" || typeof annotation.id !== "string") return null;
  if (!["pen", "pencil", "highlighter", "shape", "text", "image", "card", "cover"].includes(annotation.type)) return null;
  const base = {
    id: annotation.id,
    page: isVirtualPageKey(annotation.page) ? annotation.page : Math.max(1, Math.round(finite(annotation.page, 1))),
    type: annotation.type,
    color: typeof annotation.color === "string" ? annotation.color.slice(0, 32) : "#8b5cf6",
    width: Math.min(120, Math.max(["pen", "pencil", "highlighter"].includes(annotation.type) ? .35 : 1, finite(annotation.width, 4))),
    opacity: Math.min(1, Math.max(0.05, finite(annotation.opacity, 1))),
    profile: ["ball", "fountain", "brush", "pencil", "highlighter", "calligraphy"].includes(annotation.profile)
      ? annotation.profile
      : annotation.type === "pencil" ? "pencil" : annotation.type === "highlighter" ? "highlighter" : "ball",
    pressureSensitivity: Math.min(1, Math.max(0, finite(annotation.pressureSensitivity, .55))),
    smoothing: Math.min(1, Math.max(0, finite(annotation.smoothing, .5))),
    ...(annotation.pressureSource === "speed" ? { pressureSource: "speed" } : {}),
    createdAt: Number.isFinite(Date.parse(annotation.createdAt)) ? new Date(annotation.createdAt).toISOString() : new Date().toISOString(),
    groupId: typeof annotation.groupId === "string" ? annotation.groupId.slice(0, 80) : "",
    locked: annotation.locked === true,
    zOrder: Math.min(100000, Math.max(-100000, Math.round(finite(annotation.zOrder))))
  };
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) {
    const shared = sharedPointFields(annotation.pointShared);
    const points = Array.isArray(annotation.points)
      ? annotation.points.slice(0, 12000).map((point) => safePoint(shared ? { ...shared, ...point } : point))
      : [];
    const erasures = Array.isArray(annotation.erasures)
      ? annotation.erasures.slice(0, 32).filter((item) => Array.isArray(item?.points) && item.points.length > 0)
        .map((item) => ({ radius: Math.min(80, Math.max(.5, finite(item.radius, 4))), points: item.points.slice(0, 96).map((point) => ({ x: safePoint(point).x, y: safePoint(point).y })) }))
      : [];
    return points.length ? { ...base, ...(inkPattern(annotation.pattern) !== "solid" ? { pattern: annotation.pattern } : {}), points, ...(erasures.length ? { erasures } : {}) } : null;
  }
  if (annotation.type === "shape") {
    const shape = ["line", "arrow", "circle", "ellipse", "square", "rectangle", "rounded", "polygon", "triangle", "star", "zigzag"].includes(annotation.shape) ? annotation.shape : "rectangle";
    return { ...base, shape, start: safePoint(annotation.start), end: safePoint(annotation.end), dashed: annotation.dashed === true, fill: annotation.fill === true, fillColor: typeof annotation.fillColor === "string" ? annotation.fillColor.slice(0, 32) : base.color };
  }
  if (annotation.type === "text") {
    const text = typeof annotation.text === "string" ? annotation.text.trim().slice(0, 1000) : "";
    const align = ["left", "center", "right"].includes(annotation.align) ? annotation.align : "left";
    return text ? { ...base, x: safePoint(annotation).x, y: safePoint(annotation).y, text, align, bold: annotation.bold === true, ...(annotation.italic === true ? { italic: true } : {}) } : null;
  }
  if (annotation.type === "image") {
    const src = typeof annotation.src === "string" && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(annotation.src) ? annotation.src : "";
    if (!src || src.length > 3_000_000) return null;
    return {
      ...base,
      src,
      ...(annotation.syncMedia === true ? { syncMedia: true } : {}),
      ...([90, 180, 270].includes(annotation.rotation) ? { rotation: annotation.rotation } : {}),
      kind: annotation.kind === "clip" ? "clip" : "image",
      x: safePoint(annotation).x,
      y: safePoint(annotation).y,
      width: Math.min(900, Math.max(20, finite(annotation.width, 300))),
      height: Math.min(900, Math.max(20, finite(annotation.height, 220)))
    };
  }
  if (annotation.type === "card") {
    const cardKind = ["sticky", "note", "lined", "revision", "exam", "checklist", "reminder"].includes(annotation.cardKind) ? annotation.cardKind : "note";
    return {
      ...base,
      cardKind,
      text: String(annotation.text || "").slice(0, 1200),
      x: safePoint(annotation).x,
      y: safePoint(annotation).y,
      width: Math.min(900, Math.max(120, finite(annotation.width, 290))),
      height: Math.min(900, Math.max(100, finite(annotation.height, 230)))
    };
  }
  if (annotation.type === "cover") {
    // A hide-and-reveal box over part of the page: a picture's label, a term
    // found by search, or any area the student wants to recall.
    return {
      ...base,
      kind: annotation.kind === "text" ? "text" : "area",
      label: typeof annotation.label === "string" ? annotation.label.trim().slice(0, 200) : "",
      x: safePoint(annotation).x,
      y: safePoint(annotation).y,
      width: Math.min(1000, Math.max(6, finite(annotation.width, 160))),
      height: Math.min(1000, Math.max(6, finite(annotation.height, 60)))
    };
  }
  return null;
}

export function sanitizeCatalogNote(note) {
  if (!note || typeof note !== "object" || typeof note.id !== "string") return null;
  const body = typeof note.body === "string" ? note.body.trim().slice(0, 10000) : "";
  if (!body) return null;
  const createdAt = Number.isFinite(Date.parse(note.createdAt)) ? new Date(note.createdAt).toISOString() : new Date().toISOString();
  const updatedAt = Number.isFinite(Date.parse(note.updatedAt)) ? new Date(note.updatedAt).toISOString() : createdAt;
  return {
    id: note.id.slice(0, 80),
    page: isVirtualPageKey(note.page) ? note.page : Math.max(1, Math.round(finite(note.page, 1))),
    body,
    createdAt,
    updatedAt
  };
}

export function serializeCatalogWorkspace(snapshot) {
  const annotations = (Array.isArray(snapshot?.annotations) ? snapshot.annotations : [])
    .slice(-MAX_ANNOTATIONS)
    .map(compactCatalogAnnotation)
    .filter(Boolean);
  const notes = (Array.isArray(snapshot?.notes) ? snapshot.notes : [])
    .slice(-MAX_NOTES)
    .map(sanitizeCatalogNote)
    .filter(Boolean);
  return JSON.stringify({
    version: SNAPSHOT_VERSION,
    savedAt: new Date().toISOString(),
    page: Math.max(1, Math.round(finite(snapshot?.page, 1))),
    zoom: Math.min(5, Math.max(WORKSPACE_ZOOM.overviewMinimum, finite(snapshot?.zoom, 1))),
    // The fit-to-width scale the zoom was measured against, so reopening the
    // sheet on a narrower device restores the reading size rather than the
    // page width. Zero means unknown, which the reader treats as fit-to-width.
    zoomFitBasis: Math.min(5, Math.max(0, finite(snapshot?.zoomFitBasis, 0))),
    scrollLeft: Math.max(0, finite(snapshot?.scrollLeft, 0)),
    scrollTop: Math.max(0, finite(snapshot?.scrollTop, 0)),
    pageOffset: Math.min(1, Math.max(0, finite(snapshot?.pageOffset, 0))),
    annotations,
    notes,
    virtualPages: sanitizeVirtualPages(snapshot?.virtualPages)
  });
}

export function parseCatalogWorkspace(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const snapshot = JSON.parse(value);
    if (snapshot?.version !== SNAPSHOT_VERSION) return null;
    return {
      savedAt: Number.isFinite(Date.parse(snapshot.savedAt)) ? snapshot.savedAt : null,
      page: Math.max(1, Math.round(finite(snapshot.page, 1))),
      zoom: Math.min(5, Math.max(WORKSPACE_ZOOM.overviewMinimum, finite(snapshot.zoom, 1))),
      zoomFitBasis: Math.min(5, Math.max(0, finite(snapshot.zoomFitBasis, 0))),
      scrollLeft: Math.max(0, finite(snapshot.scrollLeft, 0)),
      scrollTop: Math.max(0, finite(snapshot.scrollTop, 0)),
      pageOffset: Math.min(1, Math.max(0, finite(snapshot.pageOffset, 0))),
      annotations: (Array.isArray(snapshot.annotations) ? snapshot.annotations : [])
        .slice(-MAX_ANNOTATIONS)
        .map(sanitizeCatalogAnnotation)
        .filter(Boolean),
      notes: (Array.isArray(snapshot.notes) ? snapshot.notes : [])
        .slice(-MAX_NOTES)
        .map(sanitizeCatalogNote)
        .filter(Boolean),
      virtualPages: sanitizeVirtualPages(snapshot.virtualPages)
    };
  } catch {
    return null;
  }
}

function ids(items) {
  return new Set((items || []).map((item) => item.id));
}

/**
 * Puts `items` back where they sat when `positions` (id → index) was recorded.
 * Inserting in ascending index order rebuilds the original order exactly when
 * the surrounding list is unchanged, and degrades to the nearest slot when it
 * is not. Items without a recorded position are appended.
 */
function reinsertAtRecordedPositions(list, items, positions) {
  const next = [...list];
  const placed = [];
  const appended = [];
  for (const item of items) {
    const index = positions?.[item.id];
    if (Number.isSafeInteger(index) && index >= 0) placed.push([index, item]);
    else appended.push(item);
  }
  placed.sort((first, second) => first[0] - second[0]);
  for (const [index, item] of placed) next.splice(Math.min(index, next.length), 0, item);
  return [...next, ...appended];
}

/**
 * Records where the items a command takes away currently sit, so undo can
 * restore them exactly. Without this a deleted note or an erased stroke came
 * back on top of everything drawn after it.
 */
export function withCommandPositions(command, annotations) {
  if (!command || !Array.isArray(annotations)) return command;
  const indexById = new Map(annotations.map((item, index) => [item.id, index]));
  const positionsFor = (items) => Object.fromEntries((items || [])
    .filter((item) => indexById.has(item.id))
    .map((item) => [item.id, indexById.get(item.id)]));
  if (command.type === "remove" && !command.positions) return { ...command, positions: positionsFor(command.items) };
  if (command.type === "replace" && !command.beforePositions) return { ...command, beforePositions: positionsFor(command.before) };
  return command;
}

export function applyAnnotationCommand(annotations, command, direction = "redo") {
  const current = Array.isArray(annotations) ? annotations : [];
  if (!command || !["redo", "undo"].includes(direction)) return current;
  if (command.type === "add") {
    if (direction === "undo") {
      const removed = ids(command.items);
      return current.filter((item) => !removed.has(item.id));
    }
    const existing = ids(current);
    return [...current, ...(command.items || []).filter((item) => !existing.has(item.id))];
  }
  if (command.type === "remove") {
    if (direction === "undo") {
      const existing = ids(current);
      return reinsertAtRecordedPositions(current, (command.items || []).filter((item) => !existing.has(item.id)), command.positions);
    }
    const removed = ids(command.items);
    return current.filter((item) => !removed.has(item.id));
  }
  if (command.type === "update") {
    const replacements = new Map((direction === "undo" ? command.before : command.after).map((item) => [item.id, item]));
    return current.map((item) => replacements.get(item.id) || item);
  }
  if (command.type === "replace" && direction === "redo") {
    // Mask-only erasure replaces the same IDs. Keep their original positions:
    // regrouping them changes ink overlap and forces needless SVG node moves.
    const removedIds = ids(command.before);
    const existingIds = ids(current);
    const inserted = new Map((command.after || []).map((item) => [item.id, item]));
    if (removedIds.size === command.before?.length && inserted.size === command.after?.length
      && removedIds.size === inserted.size && [...removedIds].every((id) => inserted.has(id) && existingIds.has(id))) {
      return current.map((item) => inserted.get(item.id) || item);
    }
  }
  if (command.type === "replace" && direction === "undo" && command.beforePositions) {
    const removedIds = ids(command.after);
    const retained = current.filter((item) => !removedIds.has(item.id));
    const existing = ids(retained);
    return reinsertAtRecordedPositions(retained, (command.before || []).filter((item) => !existing.has(item.id)), command.beforePositions);
  }
  if (command.type === "replace") {
    const removedItems = direction === "undo" ? command.after : command.before;
    const insertedItems = direction === "undo" ? command.before : command.after;
    const removedIds = ids(removedItems);
    const firstIndex = current.findIndex((item) => removedIds.has(item.id));
    const retained = current.filter((item) => !removedIds.has(item.id));
    const existing = ids(retained);
    const additions = (insertedItems || []).filter((item) => !existing.has(item.id));
    retained.splice(firstIndex < 0 ? retained.length : firstIndex, 0, ...additions);
    return retained;
  }
  return current;
}

export function annotationBounds(annotation) {
  if (!annotation) return null;
  const cached = annotationBoundsCache.get(annotation);
  if (cached) return cached;
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) {
    const points = annotation.points || [];
    if (!points.length) return null;
    let minX = points[0].x;
    let maxX = points[0].x;
    let minY = points[0].y;
    let maxY = points[0].y;
    for (let index = 1; index < points.length; index += 1) {
      const point = points[index];
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    const bounds = { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
    annotationBoundsCache.set(annotation, bounds);
    return bounds;
  }
  if (annotation.type === "shape") {
    return {
      x: Math.min(annotation.start.x, annotation.end.x),
      y: Math.min(annotation.start.y, annotation.end.y),
      width: Math.max(1, Math.abs(annotation.end.x - annotation.start.x)),
      height: Math.max(1, Math.abs(annotation.end.y - annotation.start.y))
    };
  }
  if (annotation.type === "image" || annotation.type === "card" || annotation.type === "cover") return { x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height };
  if (annotation.type === "text") {
    const lines = String(annotation.text || "").split("\n");
    const fontSize = Math.max(18, annotation.width * 5);
    const width = Math.max(60, Math.max(...lines.map((line) => line.length)) * fontSize * .56);
    const x = annotation.align === "center" ? annotation.x - width / 2 : annotation.align === "right" ? annotation.x - width : annotation.x;
    return { x, y: annotation.y - fontSize, width, height: fontSize * (1.2 + (lines.length - 1) * 1.3) };
  }
  return null;
}

export function createAnnotationSpatialIndex(annotations, cellSize = 140) {
  const pages = new Map();
  for (const annotation of annotations || []) {
    const bounds = annotationBounds(annotation);
    if (!bounds) continue;
    // Pressure can widen ink to 2.25x its nominal width, and a shape's outline
    // is painted half its stroke width outside its geometry. Both must stay
    // findable wherever they are visible.
    const padding = ["pen", "pencil", "highlighter"].includes(annotation.type)
      ? Math.max(.5, finite(annotation.width, 1) * 1.15)
      : annotation.type === "shape" ? Math.max(.5, finite(annotation.width, 1) / 2) : 0;
    const page = Number(annotation.page) || 1;
    const buckets = pages.get(page) || new Map();
    pages.set(page, buckets);
    const startX = Math.floor((bounds.x - padding) / cellSize);
    const endX = Math.floor((bounds.x + bounds.width + padding) / cellSize);
    const startY = Math.floor((bounds.y - padding) / cellSize);
    const endY = Math.floor((bounds.y + bounds.height + padding) / cellSize);
    for (let x = startX; x <= endX; x += 1) for (let y = startY; y <= endY; y += 1) {
      const key = `${x}:${y}`;
      const items = buckets.get(key) || [];
      items.push(annotation);
      buckets.set(key, items);
    }
  }
  return { cellSize, pages };
}

export function queryAnnotationSpatialIndex(index, page, point, radius = 0) {
  const cellSize = Number(index?.cellSize) || 140;
  const buckets = index?.pages?.get(Number(page) || 1);
  if (!buckets) return [];
  const startX = Math.floor((point.x - radius) / cellSize);
  const endX = Math.floor((point.x + radius) / cellSize);
  const startY = Math.floor((point.y - radius) / cellSize);
  const endY = Math.floor((point.y + radius) / cellSize);
  const candidates = new Map();
  for (let x = startX; x <= endX; x += 1) for (let y = startY; y <= endY; y += 1) {
    for (const annotation of buckets.get(`${x}:${y}`) || []) candidates.set(annotation.id, annotation);
  }
  return [...candidates.values()];
}

export function queryAnnotationSpatialIndexBounds(index, page, bounds) {
  const cellSize = Number(index?.cellSize) || 140;
  const buckets = index?.pages?.get(Number(page) || 1);
  if (!buckets || !bounds) return [];
  const startX = Math.floor(bounds.x / cellSize);
  const endX = Math.floor((bounds.x + bounds.width) / cellSize);
  const startY = Math.floor(bounds.y / cellSize);
  const endY = Math.floor((bounds.y + bounds.height) / cellSize);
  const candidates = new Map();
  for (let x = startX; x <= endX; x += 1) for (let y = startY; y <= endY; y += 1) {
    for (const annotation of buckets.get(`${x}:${y}`) || []) candidates.set(annotation.id, annotation);
  }
  return [...candidates.values()];
}

export function selectionBounds(annotations) {
  const bounds = (annotations || []).map(annotationBounds).filter(Boolean);
  if (!bounds.length) return null;
  const x = Math.min(...bounds.map((item) => item.x));
  const y = Math.min(...bounds.map((item) => item.y));
  const right = Math.max(...bounds.map((item) => item.x + item.width));
  const bottom = Math.max(...bounds.map((item) => item.y + item.height));
  return { x, y, width: right - x, height: bottom - y };
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const currentPoint = polygon[index];
    const previousPoint = polygon[previous];
    const intersects = ((currentPoint.y > point.y) !== (previousPoint.y > point.y))
      && point.x < ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) / (previousPoint.y - currentPoint.y || 1) + currentPoint.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonSegmentsIntersect(firstStart, firstEnd, secondStart, secondEnd) {
  const orientation = (start, end, point) => (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
  const onSegment = (point, start, end) => point.x >= Math.min(start.x, end.x) - .001
    && point.x <= Math.max(start.x, end.x) + .001
    && point.y >= Math.min(start.y, end.y) - .001
    && point.y <= Math.max(start.y, end.y) + .001;
  const first = orientation(firstStart, firstEnd, secondStart);
  const second = orientation(firstStart, firstEnd, secondEnd);
  const third = orientation(secondStart, secondEnd, firstStart);
  const fourth = orientation(secondStart, secondEnd, firstEnd);
  if (first * second < 0 && third * fourth < 0) return true;
  if (Math.abs(first) <= .001 && onSegment(secondStart, firstStart, firstEnd)) return true;
  if (Math.abs(second) <= .001 && onSegment(secondEnd, firstStart, firstEnd)) return true;
  if (Math.abs(third) <= .001 && onSegment(firstStart, secondStart, secondEnd)) return true;
  return Math.abs(fourth) <= .001 && onSegment(firstEnd, secondStart, secondEnd);
}

function segmentIntersectsPolygon(start, end, polygon) {
  if (pointInPolygon(start, polygon) || pointInPolygon(end, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    if (polygonSegmentsIntersect(start, end, polygon[index], polygon[(index + 1) % polygon.length])) return true;
  }
  return false;
}

function annotationSelectionPolyline(annotation) {
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) return annotation.points || [];
  const bounds = annotationBounds(annotation);
  if (!bounds) return [];
  if (annotation.type === "shape" && annotation.shape === "line") return [annotation.start, annotation.end];
  if (annotation.type === "shape" && annotation.shape === "arrow") return [annotation.start, annotation.end];
  if (annotation.type === "shape" && ["circle", "ellipse"].includes(annotation.shape)) {
    const points = [];
    for (let index = 0; index <= 24; index += 1) {
      const angle = (index / 24) * Math.PI * 2;
      points.push({ x: bounds.x + bounds.width / 2 + Math.cos(angle) * bounds.width / 2, y: bounds.y + bounds.height / 2 + Math.sin(angle) * bounds.height / 2 });
    }
    return points;
  }
  if (annotation.type === "shape" && ["star", "zigzag"].includes(annotation.shape)) return shapeOutlines(annotation)[0]?.points || [];
  if (annotation.type === "shape" && annotation.shape === "triangle") {
    return [
      { x: bounds.x + bounds.width / 2, y: bounds.y },
      { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
      { x: bounds.x, y: bounds.y + bounds.height },
      { x: bounds.x + bounds.width / 2, y: bounds.y }
    ];
  }
  return [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y }
  ];
}

export function annotationIntersectsPolygon(annotation, polygon) {
  if (!annotation || !Array.isArray(polygon) || polygon.length < 3) return false;
  const polyline = annotationSelectionPolyline(annotation);
  if (!polyline.length) return false;
  if (polyline.some((point) => pointInPolygon(point, polygon))) return true;
  for (let index = 1; index < polyline.length; index += 1) {
    if (segmentIntersectsPolygon(polyline[index - 1], polyline[index], polygon)) return true;
  }
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) return false;
  const bounds = annotationBounds(annotation);
  return Boolean(bounds && polygon.some((point) => point.x >= bounds.x && point.x <= bounds.x + bounds.width && point.y >= bounds.y && point.y <= bounds.y + bounds.height));
}

export function translateAnnotation(annotation, dx, dy) {
  const move = (point) => ({ ...point, x: Math.min(1000, Math.max(0, point.x + dx)), y: Math.min(1000, Math.max(0, point.y + dy)) });
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) return { ...annotation, points: annotation.points.map(move), ...(annotation.erasures ? { erasures: annotation.erasures.map((item) => ({ ...item, points: item.points.map(move) })) } : {}) };
  if (annotation.type === "shape") return { ...annotation, start: move(annotation.start), end: move(annotation.end) };
  return { ...annotation, ...move(annotation) };
}

export function resizeAnnotation(annotation, fromBounds, toBounds) {
  const scaleX = toBounds.width / Math.max(1, fromBounds.width);
  const scaleY = toBounds.height / Math.max(1, fromBounds.height);
  const resize = (point) => ({
    ...point,
    x: toBounds.x + (point.x - fromBounds.x) * scaleX,
    y: toBounds.y + (point.y - fromBounds.y) * scaleY
  });
  const scaleWidth = Math.sqrt(Math.max(0.01, scaleX * scaleY));
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) return { ...annotation, width: annotation.width * scaleWidth, points: annotation.points.map(resize), ...(annotation.erasures ? { erasures: annotation.erasures.map((item) => ({ radius: item.radius * scaleWidth, points: item.points.map(resize) })) } : {}) };
  if (annotation.type === "shape") return { ...annotation, width: annotation.width * scaleWidth, start: resize(annotation.start), end: resize(annotation.end) };
  if (annotation.type === "image" || annotation.type === "card" || annotation.type === "cover") return { ...annotation, ...resize(annotation), width: annotation.width * scaleX, height: annotation.height * scaleY };
  return { ...annotation, ...resize(annotation), width: annotation.width * scaleWidth };
}

export function rotateAnnotation(annotation, bounds, radians = Math.PI / 2, aspect = 1) {
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const rotate = (point) => ({
    ...point,
    x: Math.min(1000, Math.max(0, center.x + (point.x - center.x) * cosine - (point.y - center.y) * sine)),
    y: Math.min(1000, Math.max(0, center.y + (point.x - center.x) * sine + (point.y - center.y) * cosine))
  });
  if (["pen", "pencil", "highlighter"].includes(annotation.type)) return { ...annotation, points: annotation.points.map(rotate), ...(annotation.erasures ? { erasures: annotation.erasures.map((item) => ({ ...item, points: item.points.map(rotate) })) } : {}) };
  if (annotation.type === "shape") return { ...annotation, start: rotate(annotation.start), end: rotate(annotation.end) };
  const rotated = rotate(annotation);
  if (annotation.type === "image") {
    const midpoint = rotate({ x: annotation.x + annotation.width / 2, y: annotation.y + annotation.height / 2 });
    const turns = Math.round(radians / (Math.PI / 2));
    const width = turns % 2 ? annotation.height * aspect : annotation.width;
    const height = turns % 2 ? annotation.width / aspect : annotation.height;
    const scale = Math.min(1, 900 / Math.max(width, height));
    return { ...annotation, rotation: ((annotation.rotation || 0) + turns * 90 + 360) % 360,
      x: Math.max(0, Math.min(1000 - width * scale, midpoint.x - width * scale / 2)),
      y: Math.max(0, Math.min(1000 - height * scale, midpoint.y - height * scale / 2)),
      width: width * scale, height: height * scale };
  }
  return { ...annotation, ...rotated };
}
