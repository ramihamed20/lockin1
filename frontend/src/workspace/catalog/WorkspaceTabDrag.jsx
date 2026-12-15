import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText } from "lucide-react";
import { currentAppLocale } from "../../lib/i18n.js";
import { splitDropSide } from "./splitLayout.js";

const DRAG_START_PX = 12;

/** Derive a drop zone only when the pointer actually reaches the PDF area. */
function dropTarget(x, y) {
  // The current sheet and every visible split pane are valid drop targets.
  // Never consider a hidden keep-alive reader: it may have stale geometry.
  const panes = document.querySelectorAll(".workspace-pane[data-workspace-pane-id]");
  const sharedToolbar = document.querySelector(".workspace-split-shared-chrome .workspace-v2-toolbar");
  for (const pane of panes) {
    const stage = pane.querySelector(".workspace-v2-document-stage");
    // In single-reader mode .workspace-pane uses display: contents and has
    // no geometry. Its visible PDF stage is the actual drop target.
    if (pane.classList.contains("is-kept") || window.getComputedStyle(pane).visibility === "hidden") continue;
    const stageRect = stage?.getBoundingClientRect();
    if (!stageRect?.width || !stageRect.height) continue;
    const wrapperRect = pane.getBoundingClientRect();
    const paneRect = wrapperRect.width > 0 && wrapperRect.height > 0 ? wrapperRect : stageRect;
    // The stage itself is the drop zone. A floating/dockable toolbar may sit
    // at the bottom of the screen: its bottom edge must NOT erase the PDF zone.
    const left = Math.max(stageRect.left, paneRect.left, 0);
    const right = Math.min(stageRect.right, paneRect.right, window.innerWidth);
    const top = Math.max(stageRect.top, paneRect.top, 0);
    const bottom = Math.min(stageRect.bottom, paneRect.bottom, window.innerHeight);
    if (right <= left || bottom <= top || x < left || x > right || y < top + 8 || y > bottom) continue;
    const toolbar = sharedToolbar || pane.querySelector(".workspace-v2-toolbar");
    const toolbarRect = toolbar?.getBoundingClientRect();
    // A top-docked toolbar obscures the first part of the PDF. Crop the
    // visual drop affordance to the usable area, but never crop from a
    // bottom/floating toolbar (that would erase most of the drop target).
    const topDocked = toolbarRect && toolbarRect.top <= top + Math.min(112, (bottom - top) / 4)
      && toolbarRect.bottom > top && toolbarRect.bottom < bottom - 40;
    const usableTop = topDocked ? Math.max(top, toolbarRect.bottom) : top;
    if (y < usableTop + 8) continue;
    // Exclude only the toolbar itself, not everything above/below it.
    if (toolbarRect && x >= toolbarRect.left && x <= toolbarRect.right
        && y >= toolbarRect.top && y <= toolbarRect.bottom) continue;
    const width = right - left;
    const height = bottom - usableTop;
    return {
      id: pane.getAttribute("data-workspace-pane-id"),
      side: splitDropSide((x - left) / width, (y - usableTop) / height),
      left, top: usableTop, width, height
    };
  }
  return null;
}

/**
 * Works with mouse, touch and Apple Pencil. No HTML5 drag API: Safari on iPad
 * does not reliably fire dragstart/dragover for draggable tab buttons.
 */
export function useWorkspaceTabDrag(onDrop) {
  const [preview, setPreview] = useState(null);
  const suppressClickRef = useRef(false);
  const cleanupRef = useRef(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  function startDrag(event, tab, label, canDrag) {
    if (event.button !== 0 || event.isPrimary === false) return;
    if (event.target.closest(".workspace-tab-close")) return;
    cleanupRef.current?.();
    suppressClickRef.current = false;
    setPreview(null);
    if (!canDrag) return;

    const id = event.pointerId;
    const startX = event.clientX, startY = event.clientY;
    const touch = event.pointerType === "touch";
    let active = false;
    let frame = 0;
    let x = startX;
    let y = startY;
    const pointer = (nextEvent) => {
      if (nextEvent.pointerId !== id) return;
      const dx = nextEvent.clientX - startX;
      const dy = nextEvent.clientY - startY;
      // Horizontal gestures can still scroll the crowded tab strip.
      if (!active && Math.hypot(dx, dy) > DRAG_START_PX
        && (!touch || Math.abs(dy) > 10 || Math.abs(dx) > 52)) active = true;
      if (!active) return;
      if (nextEvent.cancelable) nextEvent.preventDefault();
      x = nextEvent.clientX;
      y = nextEvent.clientY;
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setPreview({ id: tab.id, x, y, label, target: dropTarget(x, y) });
      });
    };
    const cleanup = () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      cleanupRef.current = null;
    };
    const up = (nextEvent) => {
      if (nextEvent.pointerId !== id) return;
      cleanup();
      if (active) {
        suppressClickRef.current = true;
        const target = dropTarget(nextEvent.clientX, nextEvent.clientY);
        if (target?.id) onDrop(tab.id, target.side, target.id);
        setPreview(null);
      }
    };
    const cancel = (nextEvent) => {
      if (nextEvent.pointerId !== id) return;
      cleanup();
      setPreview(null);
    };
    window.addEventListener("pointermove", pointer, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    cleanupRef.current = cleanup;
  }

  function shouldSuppressClick() {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }

  return { startDrag, shouldSuppressClick, preview };
}

export function WorkspaceTabDragPreview({ preview }) {
  if (!preview) return null;
  const ar = currentAppLocale() === "ar";
  const target = preview.target;
  let dropStyle;
  if (target) {
    const { left, top, width, height, side } = target;
    const rows = side === "top" || side === "bottom";
    dropStyle = {
      left: left + (side === "right" ? width / 2 : 0) + 4,
      top: top + (side === "bottom" ? height / 2 : 0) + 4,
      width: Math.max(0, (rows ? width : width / 2) - 8),
      height: Math.max(0, (rows ? height / 2 : height) - 8)
    };
  }
  return createPortal(
    <div className="workspace-tab-drag-overlay" aria-hidden="true">
      {target && <div className="workspace-tab-drop-highlight" data-drop-side={target.side} style={dropStyle}>
        <span>{ar ? "أفلت لفتح الشيت هنا" : "Release to open here"}</span>
      </div>}
      <div className="workspace-tab-drag-ghost" style={{ left: preview.x, top: preview.y }}>
        <FileText size={17} />
        <span dir="auto">{preview.label}</span>
      </div>
    </div>,
    document.fullscreenElement || document.body
  );
}
