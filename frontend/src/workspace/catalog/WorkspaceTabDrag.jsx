import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText } from "lucide-react";
import { currentAppLocale } from "../../lib/i18n.js";

const DRAG_START_PX = 12;
const MOBILE_BREAKPOINT = "(max-width: 640px)";

/** Derive a drop zone only when the pointer actually reaches the PDF area. */
function dropGeometry(x, y) {
  // The current sheet and every visible split pane are valid drop targets.
  // Never consider a hidden keep-alive reader: it may have stale geometry.
  const panes = document.querySelectorAll(".workspace-pane.is-active, .workspace-pane.is-secondary");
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
    const rtl = typeof window !== "undefined"
      && window.getComputedStyle(document.documentElement).direction === "rtl";
    return {
      left, top: usableTop, width: right - left, height: bottom - usableTop,
      stacked: window.matchMedia(MOBILE_BREAKPOINT).matches,
      rtl
    };
  }
  return null;
}
export function splitDropZone(x, y) {
  const bounds = dropGeometry(x, y);
  if (!bounds) return null;
  if (x < bounds.left || x > bounds.left + bounds.width || y < bounds.top + 8 || y > bounds.top + bounds.height) return null;
  if (bounds.stacked) return y < bounds.top + bounds.height / 2 ? "start" : "end";
  const inLeftHalf = x < bounds.left + bounds.width / 2;
  return bounds.rtl ? (inLeftHalf ? "end" : "start") : (inLeftHalf ? "start" : "end");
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

  function startDrag(event, tab, label) {
    if (event.button !== 0 || event.isPrimary === false) return;
    if (event.target.closest(".workspace-tab-close")) return;
    cleanupRef.current?.();
    suppressClickRef.current = false;

    const id = event.pointerId;
    const startX = event.clientX, startY = event.clientY;
    const touch = event.pointerType === "touch";
    let active = false;
    const pointer = (nextEvent) => {
      if (nextEvent.pointerId !== id) return;
      const dx = nextEvent.clientX - startX;
      const dy = nextEvent.clientY - startY;
      // Horizontal gestures can still scroll the crowded tab strip.
      if (!active && Math.hypot(dx, dy) > DRAG_START_PX
        && (!touch || Math.abs(dy) > 10 || Math.abs(dx) > 52)) active = true;
      if (!active) return;
      if (nextEvent.cancelable) nextEvent.preventDefault();
      setPreview({
        id: tab.id, x: nextEvent.clientX, y: nextEvent.clientY, label,
        side: splitDropZone(nextEvent.clientX, nextEvent.clientY),
        geometry: dropGeometry(nextEvent.clientX, nextEvent.clientY)
      });
    };
    const cleanup = () => {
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
        const side = splitDropZone(nextEvent.clientX, nextEvent.clientY);
        if (side) onDrop(tab.id, side);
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
  const bounds = preview.geometry;
  const dropStyle = bounds ? /** @type {import("react").CSSProperties} */ ({
    "--drop-left": `${bounds.left + 7}px`,
    "--drop-top": `${bounds.top + 7}px`,
    "--drop-width": `${Math.max(0, bounds.width - 14)}px`,
    "--drop-height": `${Math.max(0, bounds.height - 14)}px`
  }) : undefined;
  return createPortal(
    <div className="workspace-tab-drag-overlay" aria-hidden="true">
      {preview.side && <div
        className={`workspace-tab-drop-highlight is-${preview.side}${bounds?.rtl ? " is-rtl" : ""}${bounds?.stacked ? " is-stacked" : ""}`}
        style={dropStyle}
      >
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
