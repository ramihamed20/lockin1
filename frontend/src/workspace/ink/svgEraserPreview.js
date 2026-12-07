import { eraserSpaceScale } from "./strokeModel.js";
import { inkSvgMaskBounds } from "./inkSvgMaskBounds.js";
let svgPreviewSerial = 0;

function formatPoint(x, y) {
  return `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
}

// Own temporary defs/attributes only; never move React-owned annotation nodes.
export function createSvgEraserPreview() {
  let state = null;
  const ns = "http://www.w3.org/2000/svg";
  const element = (tag, attrs = {}) => {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  function release() {
    if (!state) return;
    for (const entry of state.entries.values()) {
      if (entry.mask === null) entry.mark.removeAttribute("mask");
      else entry.mark.setAttribute("mask", entry.mask);
      if (entry.parentMask !== null) entry.parent.setAttribute("mask", entry.parentMask);
      entry.mark.style.visibility = "";
    }
    for (const mark of state.hidden) mark.style.visibility = "";
    state.defs.remove();
    state = null;
  }
  return {
    get active() { return state !== null; },
    paint(canvas, annotations, hiddenIds, pageAspect) {
      // Bound live SVG masks only at an extreme ceiling so long 120s drags stay
      // on the O(1) SVG mask fast path without mid-drag rasterization cliffs.
      if (annotations.some((annotation) => (annotation.erasures?.length || 0) >= 256)) return false;
      const original = canvas?.parentElement?.querySelector(":scope > svg.workspace-v2-annotation-layer");
      if (!original) return false;
      if (state && state.original !== original) release();
      if (!state) {
        const defs = element("defs", { class: "workspace-v2-svg-eraser-preview", "aria-hidden": "true" });
        const marks = new Map();
        for (const node of original.querySelectorAll("[data-annotation-id]")) {
          if (!node.classList.contains("workspace-v2-annotation-hit")) {
            marks.set(String(node.getAttribute("data-annotation-id")), node);
          }
        }
        state = { original, defs, marks, prefix: "eraser-preview-" + (++svgPreviewSerial) + "-", entries: new Map(), hidden: new Set() };
        original.append(defs);
      }
      const scale = eraserSpaceScale(pageAspect);
      const present = new Set(annotations.map((a) => String(a.id)));
      for (const id of hiddenIds) {
        if (!present.has(String(id))) {
          const mark = state.marks.get(String(id));
          if (mark) {
            mark.style.visibility = "hidden";
            state.hidden.add(mark);
          }
        }
      }
      for (const annotation of annotations) {
        const id = String(annotation.id);
        const mark = state.marks.get(id);
        if (!mark) {
          release();
          return false;
        }
        let entry = state.entries.get(id);
        if (!entry) {
          const parent = mark.parentElement;
          const parentMask = parent?.getAttribute("mask") ?? null;
          const maskId = state.prefix + "mask-" + state.entries.size;
          const mask = element("mask", { id: maskId, ...inkSvgMaskBounds(annotation), maskUnits: "userSpaceOnUse", maskContentUnits: "userSpaceOnUse" });
          mask.append(element("rect", { x: 0, y: 0, width: 1000, height: 1000, fill: "white" }));
          const sweeps = element("g", { transform: `scale(${1 / scale.x} ${1 / scale.y})` });
          mask.append(sweeps);
          state.defs.append(mask);
          entry = { mark, parent, parentMask, mask: mark.getAttribute("mask"), sweeps, slots: [], scaleX: scale.x, scaleY: scale.y };
          state.entries.set(id, entry);
          if (parentMask !== null) parent.removeAttribute("mask");
          mark.setAttribute("mask", "url(#" + maskId + ")");
          mark.style.visibility = "";
        } else if (entry.scaleX !== scale.x || entry.scaleY !== scale.y) {
          entry.sweeps.setAttribute("transform", `scale(${1 / scale.x} ${1 / scale.y})`);
          entry.scaleX = scale.x;
          entry.scaleY = scale.y;
          for (const slot of entry.slots) slot.count = 0;
        }
        const erasures = annotation.erasures || [];
        for (let index = 0; index < erasures.length; index += 1) {
          const erasure = erasures[index];
          const pts = erasure.points || [];
          const count = pts.length;
          if (!count) continue;
          const dot = count === 1;
          const tag = dot ? "circle" : "path";
          let slot = entry.slots[index];
          if (!slot || slot.tag !== tag) {
            const node = element(tag, dot
              ? { fill: "black" }
              : { fill: "none", stroke: "black", "stroke-linecap": "round", "stroke-linejoin": "round" });
            if (slot) slot.node.replaceWith(node);
            else entry.sweeps.append(node);
            slot = { node, tag, pointsRef: null, count: 0, radius: -1, d: "" };
            entry.slots[index] = slot;
          }
          if (slot.pointsRef === pts && slot.count === count && slot.radius === erasure.radius) {
            continue;
          }
          if (dot) {
            slot.node.setAttribute("cx", String(Math.round(pts[0].x * scale.x * 100) / 100));
            slot.node.setAttribute("cy", String(Math.round(pts[0].y * scale.y * 100) / 100));
            slot.node.setAttribute("r", String(erasure.radius));
          } else {
            // Append only newly arrived points when the same run array grew.
            if (slot.pointsRef === pts && slot.count > 0 && slot.count < count) {
              let delta = "";
              for (let i = slot.count; i < count; i += 1) {
                delta += ` L${formatPoint(pts[i].x * scale.x, pts[i].y * scale.y)}`;
              }
              slot.d += delta;
            } else {
              let d = `M${formatPoint(pts[0].x * scale.x, pts[0].y * scale.y)}`;
              for (let i = 1; i < count; i += 1) {
                d += ` L${formatPoint(pts[i].x * scale.x, pts[i].y * scale.y)}`;
              }
              slot.d = d;
            }
            slot.node.setAttribute("d", slot.d);
            if (slot.radius !== erasure.radius) {
              slot.node.setAttribute("stroke-width", String(erasure.radius * 2));
            }
          }
          slot.pointsRef = pts;
          slot.count = count;
          slot.radius = erasure.radius;
        }
        for (const removed of entry.slots.splice(erasures.length)) removed.node.remove();
      }
      return true;
    },
    release
  };
}
