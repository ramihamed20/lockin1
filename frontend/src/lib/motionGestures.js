import { APPROVED_MOTION, expressiveClock, expressiveSpring } from "./expressiveMotion.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";
/**
 * Velocity-preserving continuous gesture controllers for bottom sheets and
 * dismissible panels.
 *
 * Kept in a dedicated module so entry chunks stay lean when sheets are lazy-loaded.
 */
import { useEffect, useRef } from "react";
import { applyInert, prefersReducedMotion } from "./motion.js";
import { createSpringChannel, SPRING_PRESETS } from "./motionSpring.js";

const VELOCITY_WINDOW_MS = 100;
const RUBBER_BAND_LIMIT_PX = 18;

/**
 * Pure helper: computes recent pointer velocity (px/ms) over a bounded
 * trailing sample window instead of total hold duration.
 *
 * @param {Array<{ y: number, t: number }>} samples
 * @param {number} [now]
 * @returns {number} velocity in px/ms (positive = downward)
 */
export function computeRecentVelocity(samples, now) {
  if (!samples || samples.length < 2) return 0;
  const end = samples[samples.length - 1];
  const cutoff = (typeof now === "number" ? now : end.t) - VELOCITY_WINDOW_MS;
  let start = end;
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    if (samples[i].t < cutoff) break;
    start = samples[i];
  }
  if (start === end) start = samples[samples.length - 2];
  const dt = end.t - start.t;
  if (dt < 1) return 0;
  return (end.y - start.y) / dt;
}

/**
 * Pure helper: soft hyperbolic rubber-band resistance for overscroll.
 * @param {number} dy negative overscroll in px
 * @param {number} [limit]
 */
export function applyRubberBand(dy, limit = RUBBER_BAND_LIMIT_PX) {
  if (dy >= 0) return dy;
  const abs = -dy;
  return -((limit * abs) / (abs + limit * 3));
}

/**
 * Pure helper: decides whether release state should dismiss the sheet.
 * Rejects upward reversals and pointer cancellations.
 *
 * @param {{ offset: number, velocityPxPerMs: number, cancelled?: boolean, thresholdPx?: number, velocityThreshold?: number }} state
 */
export function shouldDismissSheet({
  offset,
  velocityPxPerMs,
  cancelled = false,
  thresholdPx = 88,
  velocityThreshold = 0.55
}) {
  if (cancelled) return false;
  if (velocityPxPerMs < -0.15) return false;
  if (offset >= thresholdPx) return true;
  return offset > 28 && velocityPxPerMs >= velocityThreshold;
}

/**
 * Continuous velocity-preserving gesture controller for bottom sheets and
 * dismissible panels.
 *
 * Guarantees:
 * - Bounded 100ms recent velocity window with optional `getCoalescedEvents()`.
 * - Mid-return re-grab starts seamlessly from exact live spring displacement (0px jump).
 * - Dismiss continues from live offset + release velocity without snapping to 0.
 * - `pointercancel`, `lostpointercapture`, and multi-touch ALWAYS spring back (never dismiss).
 * - Synchronizes `--sheet-drag-progress` (0..1) on the backdrop element.
 *
 * @param {import("react").RefObject<HTMLElement | null>} panelRef
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   backdropRef?: import("react").RefObject<HTMLElement | null>,
 *   thresholdPx?: number,
 *   velocityPxPerMs?: number,
 *   disabled?: boolean,
 *   baseline?: boolean
 * }} options
 */
export function useSheetDrag(
  panelRef,
  { open, onClose, backdropRef = undefined, thresholdPx = 88, velocityPxPerMs = 0.55, disabled = false, baseline = false }
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || disabled || !panel) return undefined;

    const backdrop = backdropRef?.current || panel.parentElement;
    const expressive = EXPRESSIVE_MOTION && !baseline;
    const activePointers = new Set();

    /** @type {{ pointerId: number, startX: number, startY: number, baseOffset: number, dragging: boolean, samples: Array<{ y: number, t: number }> } | null} */
    let gesture = null;
    let dismissing = false;
    let currentOffset = 0;

    let dismissDistance = 0;
    const getDismissDistance = () => dismissDistance || (expressive ? panel.offsetHeight + 8 : Math.max(240, Math.min(560, (panel.offsetHeight || 360) + 28)));

    const renderOffset = (offset) => {
      currentOffset = offset;
      if (expressive) panel.style.translate = offset === 0 ? "" : `0 ${offset.toFixed(2)}px`;
      else panel.style.transform = offset === 0 ? "" : `translate3d(0, ${offset.toFixed(2)}px, 0)`;
      if (backdrop) {
        const progress = Math.max(0, Math.min(1, offset / getDismissDistance()));
        if (progress === 0) backdrop.style.removeProperty("--sheet-drag-progress");
        else backdrop.style.setProperty("--sheet-drag-progress", progress.toFixed(3));
      }
    };

    const cleanupStyles = () => {
      dismissing = false;
      currentOffset = 0;
      panel.style.removeProperty(expressive ? "translate" : "transform");
      panel.style.removeProperty("transition");
      panel.style.removeProperty("will-change");
      delete panel.dataset.sheetDragging;
      delete panel.dataset.sheetDismissed;
      backdrop?.style.removeProperty("--sheet-drag-progress");
    };

    const spring = createSpringChannel(0, {
      ...(expressive ? expressiveClock : {}),
      config: expressive ? expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration * 0.82) : SPRING_PRESETS.sheet,
      onUpdate: (value) => {
        renderOffset(value);
      },
      onRest: (value) => {
        if (dismissing) {
          panel.dataset.sheetDismissed = "true";
          onCloseRef.current();
          return;
        }
        if (Math.abs(value) < 0.5) {
          cleanupStyles();
        }
      }
    });

    const releaseCapture = (pointerId) => {
      try {
        if (panel.hasPointerCapture?.(pointerId)) panel.releasePointerCapture(pointerId);
      } catch {
        // Capture already released.
      }
    };

    const recordSamples = (event, targetList) => {
      const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : null;
      const events = coalesced && coalesced.length ? coalesced : [event];
      const now = globalThis.performance.now();
      for (const item of events) {
        const t = typeof item.timeStamp === "number" && item.timeStamp > 0 ? item.timeStamp : now;
        const last = targetList[targetList.length - 1];
        if (last && t <= last.t) {
          last.y = item.clientY;
        } else {
          targetList.push({ y: item.clientY, t });
        }
      }
      const latestT = targetList[targetList.length - 1]?.t ?? now;
      while (targetList.length > 2 && latestT - targetList[0].t > VELOCITY_WINDOW_MS * 1.5) {
        targetList.shift();
      }
    };

    const springBack = (velocityPxPerSec = 0) => {
      dismissing = false;
      delete panel.dataset.sheetDragging;
      if (prefersReducedMotion() || document.hidden) {
        spring.jump(0, 0);
        cleanupStyles();
        return;
      }
      panel.style.willChange = "transform";
      spring.setTarget(0, expressive
        ? { velocity: velocityPxPerSec, config: expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration * 0.82) }
        : { velocity: velocityPxPerSec });
    };

    /** @param {PointerEvent} event */
    const onPointerDown = (event) => {
      if (dismissing) return;
      if (expressive) {
        dismissDistance = 0;
        dismissDistance = getDismissDistance();
      }
      activePointers.add(event.pointerId);
      // Multi-touch cancels sheet drag cleanly instead of fighting pinch or dismissing.
      if (activePointers.size > 1) {
        if (gesture) {
          const id = gesture.pointerId;
          gesture = null;
          releaseCapture(id);
          springBack(0);
        }
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, select, [data-no-sheet-drag]")) return;
      const scroller = target?.closest("[data-sheet-scroll]") || panel;
      const inMidReturn = spring.getState().moving && currentOffset > 1;
      if (!inMidReturn && scroller.scrollTop > 2) return;

      // Seamless mid-return re-grab: freeze spring at live offset with 0px jump.
      const baseOffset = inMidReturn ? spring.getState().value : 0;
      if (inMidReturn) spring.stop();

      const now = event.timeStamp > 0 ? event.timeStamp : globalThis.performance.now();
      gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseOffset,
        dragging: inMidReturn,
        samples: [{ y: event.clientY, t: now }]
      };
      if (inMidReturn) {
        panel.dataset.sheetDragging = "";
        panel.style.transition = "none";
        panel.style.willChange = "transform";
        try { panel.setPointerCapture(event.pointerId); } catch { /* Optional capture */ }
      }
    };

    /** @param {PointerEvent} event */
    const onPointerMove = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      recordSamples(event, gesture.samples);

      if (!gesture.dragging) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          gesture = null;
          return;
        }
        if (dy < 8) return;
        gesture.dragging = true;
        panel.dataset.sheetDragging = "";
        panel.style.transition = "none";
        panel.style.willChange = "transform";
        try { panel.setPointerCapture(event.pointerId); } catch { /* Optional capture */ }
      }

      const rawOffset = gesture.baseOffset + dy;
      const nextOffset = rawOffset < 0 ? applyRubberBand(rawOffset) : expressive ? Math.min(rawOffset, getDismissDistance() + 14) : rawOffset;
      spring.jump(nextOffset, 0);
    };

    /** @param {PointerEvent} event */
    const finishGesture = (event, cancelled) => {
      activePointers.delete(event.pointerId);
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const { dragging, samples } = gesture;
      const pointerId = gesture.pointerId;
      gesture = null;
      releaseCapture(pointerId);
      if (!dragging) return;

      const latestT = samples[samples.length - 1]?.t;
      const velocityMs = computeRecentVelocity(samples, latestT);
      const velocitySec = velocityMs * 1000;
      const dismiss = shouldDismissSheet({
        offset: currentOffset,
        velocityPxPerMs: velocityMs,
        cancelled,
        thresholdPx,
        velocityThreshold: velocityPxPerMs
      });

      if (dismiss) {
        dismissing = true;
        delete panel.dataset.sheetDragging;
        applyInert(panel, true);
        if (prefersReducedMotion() || document.hidden) {
          panel.dataset.sheetDismissed = "true";
          onCloseRef.current();
          return;
        }
        // Continue directly from currentOffset with release velocity (zero snap back to 0).
        const dismissDistance = getDismissDistance();
        const launchVelocity = expressive ? Math.max(0, Math.min(2500, velocitySec)) : Math.max(velocitySec, 650);
        spring.setTarget(dismissDistance, {
          config: expressive ? expressiveSpring() : { stiffness: 300, damping: 32, mass: 0.75, restDelta: 4, restVelocity: 20 },
          velocity: launchVelocity
        });
      } else {
        springBack(expressive && cancelled ? 0 : velocitySec);
      }
    };

    const onPointerUp = (event) => finishGesture(event, false);
    const onPointerCancel = (event) => finishGesture(event, true);
    const onLostCapture = (event) => {
      if ((!expressive || event.target === panel) && gesture && event.pointerId === gesture.pointerId) finishGesture(event, true);
    };
    const onRouteChange = () => {
      if (expressive) spring.jump(0, 0);
      gesture = null;
      activePointers.clear();
      if (!expressive) spring.destroy();
      cleanupStyles();
    };

    panel.addEventListener("pointerdown", onPointerDown);
    panel.addEventListener("pointermove", onPointerMove);
    panel.addEventListener("pointerup", onPointerUp);
    panel.addEventListener("pointercancel", onPointerCancel);
    panel.addEventListener("lostpointercapture", onLostCapture);
    window.addEventListener("hashchange", onRouteChange);
    return () => {
      gesture = null;
      activePointers.clear();
      spring.destroy();
      cleanupStyles();
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("pointermove", onPointerMove);
      panel.removeEventListener("pointerup", onPointerUp);
      panel.removeEventListener("pointercancel", onPointerCancel);
      panel.removeEventListener("lostpointercapture", onLostCapture);
      window.removeEventListener("hashchange", onRouteChange);
    };
  }, [backdropRef, baseline, disabled, open, panelRef, thresholdPx, velocityPxPerMs]);
}
