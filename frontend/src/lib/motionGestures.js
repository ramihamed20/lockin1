/**
 * Gesture controllers for bottom sheets and dismissible panels.
 * Kept in a dedicated module so entry chunks stay lean when sheets are lazy-loaded.
 */
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "./motion.js";
import { motionTokens } from "./motionPolicy.js";

/**
 * Reusable gesture controller for bottom sheets and dismissible panels.
 * Uses pointer capture, direction/velocity thresholds, native scroll
 * compatibility (only engages when scrolled to top), and instant snap-back
 * on cancel or OS reduced motion.
 *
 * @param {import("react").RefObject<HTMLElement | null>} panelRef
 * @param {{ open: boolean, onClose: () => void, thresholdPx?: number, velocityPxPerMs?: number, disabled?: boolean }} options
 */
export function useSheetDrag(panelRef, { open, onClose, thresholdPx = 88, velocityPxPerMs = 0.55, disabled = false }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || disabled || !panel) return undefined;

    /** @type {{ pointerId: number, startX: number, startY: number, startTime: number, dragging: boolean, offset: number } | null} */
    let gesture = null;

    const resetStyle = () => {
      panel.style.removeProperty("transform");
      panel.style.removeProperty("transition");
      delete panel.dataset.sheetDragging;
    };

    /** @param {PointerEvent} event */
    const onPointerDown = (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, select, [data-no-sheet-drag]")) return;
      const scroller = target?.closest("[data-sheet-scroll]") || panel;
      if (scroller.scrollTop > 2) return;
      gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: globalThis.performance.now(),
        dragging: false,
        offset: 0
      };
    };

    /** @param {PointerEvent} event */
    const onPointerMove = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.dragging) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          gesture = null;
          return;
        }
        if (dy < 8) return;
        gesture.dragging = true;
        panel.dataset.sheetDragging = "";
        panel.style.transition = "none";
        try { panel.setPointerCapture(event.pointerId); } catch { /* Optional capture */ }
      }
      const clamped = Math.max(0, dy);
      gesture.offset = clamped;
      panel.style.transform = `translate3d(0, ${clamped}px, 0)`;
    };

    /** @param {PointerEvent} event */
    const onPointerEnd = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const { dragging, offset, startTime } = gesture;
      gesture = null;
      if (!dragging) return;
      const elapsed = Math.max(1, globalThis.performance.now() - startTime);
      const velocity = offset / elapsed;
      const shouldDismiss = offset >= thresholdPx || (offset > 28 && velocity >= velocityPxPerMs);
      if (shouldDismiss) {
        resetStyle();
        onCloseRef.current();
      } else {
        delete panel.dataset.sheetDragging;
        panel.style.transition = prefersReducedMotion()
          ? "none"
          : `transform ${motionTokens.sheet}ms ${motionTokens.easeSheet}`;
        panel.style.transform = "translate3d(0, 0, 0)";
        window.setTimeout(resetStyle, prefersReducedMotion() ? 0 : motionTokens.sheet + 24);
      }
    };

    panel.addEventListener("pointerdown", onPointerDown);
    panel.addEventListener("pointermove", onPointerMove);
    panel.addEventListener("pointerup", onPointerEnd);
    panel.addEventListener("pointercancel", onPointerEnd);
    return () => {
      resetStyle();
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("pointermove", onPointerMove);
      panel.removeEventListener("pointerup", onPointerEnd);
      panel.removeEventListener("pointercancel", onPointerEnd);
    };
  }, [disabled, open, panelRef, thresholdPx, velocityPxPerMs]);
}
