/**
 * Motion Engine 5.0 primitives shared by the whole interface.
 *
 *   usePresence            keeps a surface mounted for its exit animation with
 *                          stable DOM identity, animationend/transitionend
 *                          completion + bounded fallback, React 18-safe DOM
 *                          `inert` + focus release, and instant OS reduced-
 *                          motion / hidden-tab unmount.
 *   useRetainedPresence    value-retaining presence for multi-surface hosts
 *                          (toolbars, popovers, inspector panels): swaps
 *                          immediately between open values and plays exit only
 *                          when closing back to null.
 *   useGlide               shared-element selection indicator move with resize,
 *                          orientation, and scroll invalidation plus mid-flight
 *                          retargeting.
 *   createMotionController interruptible WAAPI animation owner with automatic
 *                          superseding cancellation and cleanup.
 *   useSheetDrag           gesture-driven bottom-sheet / drawer dismissal with
 *                          pointer capture, velocity + distance threshold, and
 *                          native scroll compatibility.
 *
 * Full Motion is the single product motion mode. OS `prefers-reduced-motion`
 * is preserved as an accessibility exception; hidden-tab pausing is resource
 * lifecycle management.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { currentMotion, MOTION_CHANGE, motionTokens, REDUCED_QUERY } from "./motionPolicy.js";

export function prefersReducedMotion() {
  return currentMotion() === "reduced";
}

/**
 * Composes multiple React refs (callback refs and RefObjects) into one callback ref.
 * @template T
 * @param {...(import("react").Ref<T> | undefined | null)} refs
 * @returns {(node: T | null) => void}
 */
export function mergeRefs(...refs) {
  return (node) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === "function") ref(node);
      else /** @type {{ current: T | null }} */ (ref).current = node;
    }
  };
}

/**
 * Imperatively synchronizes the DOM `inert` property (safe in React 18) and
 * immediately releases focus if the exiting surface contains `activeElement`.
 * @param {HTMLElement | null} node
 * @param {boolean} isInert
 */
export function applyInert(node, isInert) {
  if (!node) return;
  try {
    if ("inert" in node) node.inert = Boolean(isInert);
    else if (isInert) node.setAttribute("inert", "");
    else node.removeAttribute("inert");
  } catch {
    // Ignore read-only environments or non-HTML nodes.
  }
  if (isInert && typeof document !== "undefined") {
    const active = document.activeElement;
    if (active instanceof HTMLElement && node.contains(active)) {
      active.blur();
    }
  }
}

/**
 * Interruptible WAAPI animation controller with explicit per-element ownership.
 * Starting a new animation on the same element (or key) cancels any previous
 * one immediately so rapid input never stacks competing transforms.
 */
export function createMotionController() {
  /** @type {Map<object | string, { cancel: () => void }>} */
  const active = new Map();
  let disposed = false;

  /**
   * @param {HTMLElement | null | undefined} element
   * @param {Keyframe[] | PropertyIndexedKeyframes} keyframes
   * @param {KeyframeAnimationOptions} options
   * @param {object | string} [ownerKey]
   * @returns {Animation | null}
   */
  function play(element, keyframes, options, ownerKey = element || undefined) {
    if (disposed || !element || !element.isConnected || prefersReducedMotion() || (typeof document !== "undefined" && document.hidden)) {
      return null;
    }
    if (typeof element.animate !== "function") return null;
    const key = ownerKey || element;
    active.get(key)?.cancel();

    let animation;
    try {
      animation = element.animate(keyframes, options);
    } catch {
      return null;
    }

    let finished = false;
    const stop = () => {
      if (finished) return;
      finished = true;
      if (active.get(key)?.cancel === stop) active.delete(key);
      try {
        animation.cancel();
      } catch {
        // Animation already settled or detached.
      }
    };

    const cleanup = () => {
      finished = true;
      if (active.get(key)?.cancel === stop) active.delete(key);
    };

    active.set(key, { cancel: stop });
    void animation.finished.then(cleanup, cleanup);
    return animation;
  }

  function cancelAll() {
    for (const entry of Array.from(active.values())) entry.cancel();
    active.clear();
  }

  function dispose() {
    disposed = true;
    cancelAll();
  }

  return { play, cancelAll, dispose };
}

/** Box of `element` in `container`'s scrolled coordinate space. */
function boxWithin(container, element) {
  const outer = container.getBoundingClientRect();
  const inner = element.getBoundingClientRect();
  return {
    x: inner.left - outer.left - container.clientLeft + container.scrollLeft,
    y: inner.top - outer.top - container.clientTop + container.scrollTop,
    width: inner.width,
    height: inner.height
  };
}

function glideTransform(box, target) {
  return `translate3d(${box.x}px, ${box.y}px, 0) scale(${box.width / target.width}, ${box.height / target.height})`;
}

const GLIDE_MS = motionTokens.tab;

/**
 * Animate the selection surface between items of `containerRef` whenever
 * `key` changes. `selector` finds the selected item (for example
 * `[aria-current="page"]` or `[aria-selected="true"]`).
 *
 * Invalidates cached coordinates on container resize, orientation change, or
 * scroll so responsive layout shifts never produce a stale glide jump.
 *
 * @param {import("react").RefObject<HTMLElement | null>} containerRef
 * @param {string} selector
 * @param {unknown} key
 */
export function useGlide(containerRef, selector, key) {
  const previous = useRef(/** @type {{ x: number, y: number, width: number, height: number } | null} */ (null));
  const running = useRef(/** @type {{ element: HTMLElement, finish: () => void } | null} */ (null));

  // Keep the cached anchor fresh across viewport resizes, RTL toggles, and scrolls.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const syncAnchor = () => {
      running.current?.finish();
      const active = /** @type {HTMLElement | null} */ (container.querySelector(selector));
      previous.current = active && active.offsetParent !== null ? boxWithin(container, active) : null;
    };
    let observer;
    if (typeof window.ResizeObserver === "function") {
      observer = new window.ResizeObserver(syncAnchor);
      observer.observe(container);
    }
    const onScroll = () => {
      if (running.current) running.current.finish();
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", syncAnchor, { passive: true });
    window.addEventListener("orientationchange", syncAnchor, { passive: true });
    return () => {
      observer?.disconnect();
      container.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", syncAnchor);
      window.removeEventListener("orientationchange", syncAnchor);
    };
  }, [containerRef, selector]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      running.current?.finish();
      return;
    }
    const active = /** @type {HTMLElement | null} */ (container.querySelector(selector));
    const current = running.current?.element;
    const from = current?.parentElement === container ? boxWithin(container, current) : previous.current;
    running.current?.finish();
    const to = active && active.offsetParent !== null ? boxWithin(container, active) : null;
    previous.current = to;
    if (!from || !to?.width || !to.height || !active || prefersReducedMotion() || document.hidden) return;
    if (["x", "y", "width", "height"].every((prop) => Math.abs(from[prop] - to[prop]) < 1)) return;

    // The item has only just become selected, so its own background is at the
    // start of a colour transition. Suspending the transition for one read
    // yields the resting colour the glider has to carry.
    const previousTransition = active.style.transition;
    active.style.transition = "none";
    const style = window.getComputedStyle(active);
    const surface = style.backgroundColor;
    const radius = style.borderRadius;
    active.style.transition = previousTransition;
    // Nothing to carry: the item draws no surface of its own.
    if (!surface || surface === "transparent" || /rgba\(0, 0, 0, 0\)|\/ 0\)$/.test(surface)) return;

    const glider = document.createElement("span");
    glider.className = "ix-glider";
    glider.setAttribute("aria-hidden", "true");
    glider.style.background = surface;
    glider.style.borderRadius = radius;
    // Give the span the destination size once. Translation and scale animate
    // the old rectangle without changing the span's layout on each frame.
    glider.style.width = `${to.width}px`;
    glider.style.height = `${to.height}px`;
    glider.style.transform = glideTransform(from, to);
    container.appendChild(glider);
    container.setAttribute("data-gliding", "");
    // Commit the starting box before the transition to the new one.
    glider.getBoundingClientRect();
    glider.classList.add("is-moving");
    glider.style.transform = glideTransform(to, to);

    const media = window.matchMedia?.(REDUCED_QUERY);
    const finish = () => {
      window.clearTimeout(timer);
      glider.removeEventListener("transitionend", onTransitionEnd);
      media?.removeEventListener?.("change", onMotionChange);
      window.removeEventListener(MOTION_CHANGE, finish);
      document.removeEventListener("visibilitychange", onVisibility);
      glider.remove();
      container.removeAttribute("data-gliding");
      if (running.current?.finish === finish) running.current = null;
    };
    const onTransitionEnd = (event) => {
      if (event.target === glider) finish();
    };
    const onMotionChange = () => { if (media?.matches) finish(); };
    const onVisibility = () => { if (document.hidden) finish(); };
    const timer = window.setTimeout(finish, GLIDE_MS + 48);
    glider.addEventListener("transitionend", onTransitionEnd);
    media?.addEventListener?.("change", onMotionChange);
    window.addEventListener(MOTION_CHANGE, finish);
    document.addEventListener("visibilitychange", onVisibility);
    running.current = { element: glider, finish };
  }, [containerRef, key, selector]);

  useEffect(() => () => running.current?.finish(), []);
}

/**
 * Keep a surface mounted while it plays its exit animation.
 *
 * Guarantees:
 * - Same DOM node identity across open -> close -> reopen (no remount flash).
 * - Waits for the attached node's CSS `animationend` / `transitionend` when
 *   `ref` is bound, bounded by a deterministic fallback timer (`exitMs + 32ms`).
 * - Immediately applies React 18-safe DOM `inert` and blurs trapped focus on
 *   exit so ghost clicks and keyboard focus inside exiting overlays are impossible.
 * - Unmounts immediately when OS `prefers-reduced-motion: reduce` is active or
 *   when the document becomes hidden.
 *
 * @param {boolean} open
 * @param {number} [exitMs]
 */
export function usePresence(open, exitMs = motionTokens.panelExit) {
  const isOpen = Boolean(open);
  const [present, setPresent] = useState(isOpen);
  const nodeRef = useRef(/** @type {HTMLElement | null} */ (null));
  const closing = !isOpen && present;
  const mounted = isOpen || present;

  const ref = useCallback((node) => {
    nodeRef.current = node;
    if (node) applyInert(node, closing);
  }, [closing]);

  useLayoutEffect(() => {
    if (nodeRef.current) applyInert(nodeRef.current, closing);
  }, [closing]);

  useLayoutEffect(() => {
    if (isOpen) {
      if (!present) setPresent(true);
      return undefined;
    }
    if (!present) return undefined;
    if (prefersReducedMotion() || (typeof document !== "undefined" && document.hidden)) {
      setPresent(false);
      return undefined;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      setPresent(false);
    };

    const node = nodeRef.current;
    const onEnd = (event) => {
      if (event.target === node) finish();
    };
    const onVisibility = () => {
      if (document.hidden) finish();
    };
    const media = window.matchMedia?.(REDUCED_QUERY);
    const onMotionChange = () => {
      if (prefersReducedMotion()) finish();
    };

    // Prefer actual animation/transition completion when `ref` is attached,
    // with a bounded fallback so unstyled or suppressed animations never linger.
    const fallbackMs = Math.max(0, Number(exitMs) || 0) + (node ? 32 : 0);
    const timer = window.setTimeout(finish, fallbackMs);
    node?.addEventListener("animationend", onEnd);
    node?.addEventListener("transitionend", onEnd);
    media?.addEventListener?.("change", onMotionChange);
    window.addEventListener(MOTION_CHANGE, onMotionChange);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      settled = true;
      window.clearTimeout(timer);
      node?.removeEventListener("animationend", onEnd);
      node?.removeEventListener("transitionend", onEnd);
      media?.removeEventListener?.("change", onMotionChange);
      window.removeEventListener(MOTION_CHANGE, onMotionChange);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [exitMs, isOpen, present]);

  const attrs = closing
    ? { "data-exiting": "true", "aria-hidden": true }
    : {};

  return { mounted, closing, ref, attrs };
}

/**
 * Value-retaining presence for multi-surface hosts (for example a single
 * popover slot that can show "more", "export", or "settings").
 *
 * Switching directly from one truthy value to another updates immediately
 * without playing an exit animation; closing to null/falsy retains the last
 * value while playing the shared exit lifecycle.
 *
 * @template T
 * @param {T | null | undefined} value
 * @param {number} [exitMs]
 */
export function useRetainedPresence(value, exitMs = motionTokens.popoverExit) {
  const lastRef = useRef(/** @type {T | null} */ (value || null));
  if (value) lastRef.current = value;
  const presence = usePresence(Boolean(value), exitMs);
  if (!presence.mounted && !value) lastRef.current = null;
  const displayed = value || (presence.mounted ? lastRef.current : null);
  return {
    ...presence,
    value: displayed
  };
}

/**
 * Reusable gesture controller for bottom sheets and dismissible panels.
 * Uses pointer capture, direction/velocity thresholds, native scroll
 * compatibility (only engages when scrolled to top), and instant snap-back
 * on cancel or reduced motion.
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
      // Respect internal scrolling: only start a sheet drag when scrolled to top.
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
