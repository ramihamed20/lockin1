import { inkPattern } from "../ink/patterns.js";
import { reduceStrokeSamples } from "../ink/strokeReduction.js";

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, Number(value) || 0));
}

/**
 * Values are rounded to what the server stores, so an annotation read back
 * converts to exactly the mutation that wrote it and is not re-sent.
 */
function round(value, places) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;
const POINTER_KINDS = new Set(["pen", "touch", "mouse"]);
const STROKE_PROFILES = new Set(["ball", "fountain", "brush", "pencil", "highlighter", "calligraphy"]);
const PRESSURE_SOURCES = new Set(["speed"]);
/** What a stroke without a stored style is drawn with; see sanitizeCatalogAnnotation. */
const STYLE_DEFAULTS = Object.freeze({ pressureSensitivity: .55, smoothing: .5 });
// The server stores at most 2048 samples and 128 KiB per annotation. A stroke
// past either limit used to be refused, and the refusal stopped every later
// change to the sheet from syncing. Long strokes are simplified to fit instead.
const WIRE_SAMPLE_LIMIT = 900;
const WIRE_PAYLOAD_BUDGET = 120_000;

function defaultProfile(tool) {
  return tool === "pencil" ? "pencil" : tool === "highlighter" ? "highlighter" : "ball";
}

/** Only what differs from the defaults travels, so older strokes are not re-sent. */
function strokeStyle(item) {
  const style = {};
  if (inkPattern(item.pattern) !== "solid") style.pattern = item.pattern;
  if (STROKE_PROFILES.has(item.profile) && item.profile !== defaultProfile(item.type)) style.profile = item.profile;
  if (PRESSURE_SOURCES.has(item.pressureSource)) style.pressureSource = item.pressureSource;
  for (const key of Object.keys(STYLE_DEFAULTS)) {
    if (item[key] === undefined || item[key] === null || !Number.isFinite(Number(item[key]))) continue;
    const value = round(clamp(item[key], 0, 1), 3);
    if (value !== STYLE_DEFAULTS[key]) style[key] = value;
  }
  return Object.keys(style).length ? style : null;
}

function wireSample(sample) {
  return {
    ...toFocusPoint(sample), pointer: POINTER_KINDS.has(sample.pointer) ? sample.pointer : "unknown",
    pressure: round(clamp(sample.p, 0, 1), 4), tiltX: round(clamp(sample.tiltX, -90, 90), 2),
    tiltY: round(clamp(sample.tiltY, -90, 90), 2), timestamp: Math.max(0, Math.round(Number(sample.t) || 0))
  };
}

function toFocusPoint(value = {}) {
  return { x: round(clamp(value.x / 1000, 0, 1), 6), y: round(clamp(value.y / 1000, 0, 1), 6) };
}

function fromFocusPoint(value = {}) {
  return { x: clamp(value.x, 0, 1) * 1000, y: clamp(value.y, 0, 1) * 1000 };
}

const wireCache = new WeakMap();

function focusBounds(item) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (raw) => {
    if (!raw) return;
    const pt = toFocusPoint(raw);
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  };
  if (item.points?.length) {
    for (let i = 0; i < item.points.length; i += 1) include(item.points[i]);
  } else {
    include(item.start);
    include(item.end);
    if (!Number.isFinite(minX) && Number.isFinite(Number(item.x))) include({ x: item.x, y: item.y });
  }
  const x = Number.isFinite(minX) ? minX : 0;
  const y = Number.isFinite(minY) ? minY : 0;
  return {
    x, y,
    width: round(Math.max(0.001, (Number.isFinite(maxX) ? maxX : x) - x), 6),
    height: round(Math.max(0.001, (Number.isFinite(maxY) ? maxY : y) - y), 6)
  };
}

function buildFocusWire(item) {
  if (!item?.id || !["pen", "pencil", "highlighter", "shape", "text", "card", "image"].includes(item.type)) return null;
  const base = {
    id: item.id, page_number: item.page, layer_key: "personal", bounds: focusBounds(item),
    color: HEX_COLOR.test(item.color || "") ? item.color : "#8b5cf6",
    thickness: round(clamp(item.width || 4, 0.01, 64), 2),
    opacity: round(clamp(item.opacity ?? 1, 0, 1), 3)
  };
  if (item.type === "card" || item.type === "image") {
    const geometry = {
      width: round(clamp(item.width, 20, 900), 3), height: round(clamp(item.height, 20, 900), 3),
      locked: item.locked === true, zOrder: Math.round(clamp(item.zOrder, -100000, 100000)),
      groupId: String(item.groupId || "").slice(0, 80)
    };
    if (item.type === "card") {
      if (!item.text?.trim()) return null;
      return { ...base, thickness: 1, tool: "sticky-note", payload: {
        kind: "sticky-note", value: item.text.trim(), cardKind: item.cardKind || "note", ...geometry
      } };
    }
    if (!item.syncMedia || !item.src || item.src.length > WIRE_PAYLOAD_BUDGET) return null;
    return { ...base, thickness: 1, tool: "image", payload: {
      kind: "image", src: item.src, rotation: item.rotation || 0, ...geometry
    } };
  }
  if (["pen", "pencil", "highlighter"].includes(item.type)) {
    const erasures = Array.isArray(item.erasures)
      ? item.erasures.slice(0, 32).map((erasure) => ({ radius: round(clamp(erasure.radius / 1000, .0005, .08), 6), points: (erasure.points || []).slice(0, 96).map(toFocusPoint) })).filter((erasure) => erasure.points.length)
      : [];
    const style = strokeStyle(item);
    const encode = (points) => ({ kind: "stroke", samples: points.map(wireSample), ...(style ? { style } : {}), ...(erasures.length ? { erasures } : {}) });
    let points = reduceStrokeSamples(item.points || [], WIRE_SAMPLE_LIMIT);
    let payload = encode(points);
    while (JSON.stringify(payload).length > WIRE_PAYLOAD_BUDGET && points.length > 2) {
      points = reduceStrokeSamples(points, Math.floor(points.length * .75));
      payload = encode(points);
    }
    return payload.samples.length >= 2 ? { ...base, tool: item.type, payload } : null;
  }
  if (item.type === "shape") {
    const tool = ({ square: "rectangle", ellipse: "circle" })[item.shape] || item.shape;
    if (!["line", "arrow", "rectangle", "circle"].includes(tool)) return null;
    return { ...base, tool, payload: { kind: "shape", start: toFocusPoint(item.start), end: toFocusPoint(item.end) } };
  }
  const value = String(item.text || "").trim();
  return value ? { ...base, tool: "text", payload: { kind: "text", value, align: ["left", "center", "right"].includes(item.align) ? item.align : "left", bold: item.bold === true, ...(item.italic ? { italic: true } : {}) } } : null;
}

function cachedWireEntry(item) {
  if (!item || typeof item !== "object") return { wire: null, signature: "" };
  let entry = wireCache.get(item);
  if (!entry) {
    const wire = buildFocusWire(item);
    entry = { wire, signature: undefined };
    wireCache.set(item, entry);
  }
  return entry;
}

export function catalogAnnotationToFocus(item) {
  return cachedWireEntry(item).wire;
}

export function focusAnnotationToCatalog(item) {
  const base = {
    id: String(item.id), page: Number(item.page_number), color: item.color,
    width: Number(item.thickness), opacity: Number(item.opacity),
    createdAt: item.created_at || new Date().toISOString()
  };
  if (["pen", "pencil", "highlighter"].includes(item.tool) && item.payload?.kind === "stroke") {
    return {
      ...base, type: item.tool,
      ...(inkPattern(item.payload.style?.pattern) !== "solid" ? { pattern: item.payload.style.pattern } : {}),
      profile: STROKE_PROFILES.has(item.payload.style?.profile) ? item.payload.style.profile : defaultProfile(item.tool),
      pressureSensitivity: Number.isFinite(item.payload.style?.pressureSensitivity) ? item.payload.style.pressureSensitivity : STYLE_DEFAULTS.pressureSensitivity,
      smoothing: Number.isFinite(item.payload.style?.smoothing) ? item.payload.style.smoothing : STYLE_DEFAULTS.smoothing,
      ...(PRESSURE_SOURCES.has(item.payload.style?.pressureSource) ? { pressureSource: item.payload.style.pressureSource } : {}),
      points: item.payload.samples.map((sample) => ({
        ...fromFocusPoint(sample), p: sample.pressure, t: sample.timestamp,
        pointer: sample.pointer, tiltX: sample.tiltX, tiltY: sample.tiltY
      })),
      ...(Array.isArray(item.payload.erasures) ? { erasures: item.payload.erasures.map((erasure) => ({ radius: erasure.radius * 1000, points: erasure.points.map(fromFocusPoint) })) } : {})
    };
  }
  if (["line", "arrow", "rectangle", "circle"].includes(item.tool) && item.payload?.kind === "shape") {
    return { ...base, type: "shape", shape: item.tool, start: fromFocusPoint(item.payload.start), end: fromFocusPoint(item.payload.end) };
  }
  if ((item.tool === "sticky-note" && item.payload?.cardKind) || (item.tool === "image" && item.payload?.kind === "image")) {
    const { width, height, groupId, locked, zOrder, src, rotation, cardKind, value } = item.payload;
    const box = { ...base, ...fromFocusPoint(item.bounds), width, height, groupId, locked, zOrder };
    return item.tool === "image"
      ? { ...box, type: "image", src, rotation, syncMedia: true }
      : { ...box, type: "card", text: value, cardKind };
  }
  if (item.tool === "text" && item.payload?.kind === "text") {
    const origin = fromFocusPoint(item.bounds || {});
    return { ...base, type: "text", text: item.payload.value, x: origin.x, y: origin.y, align: ["left", "center", "right"].includes(item.payload.align) ? item.payload.align : "left", bold: item.payload.bold === true, ...(item.payload.italic ? { italic: true } : {}) };
  }
  return null;
}

/**
 * Whether the server can hold this annotation. Legacy device-only images, triangles and
 * annotations with pre-UUID identifiers stay on this device only.
 */
export function isServerSyncableAnnotation(item) {
  return Number.isSafeInteger(item?.page) && item.page >= 1 && UUID_PATTERN.test(String(item?.id || "")) && catalogAnnotationToFocus(item) !== null;
}

/** The server-visible content of an annotation; equal signatures need no upload. */
export function focusAnnotationSignature(item) {
  const entry = cachedWireEntry(item);
  if (entry.signature === undefined) entry.signature = entry.wire ? JSON.stringify(entry.wire) : "";
  return entry.signature;
}
