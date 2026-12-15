import { EXPRESSIVE_MOTION } from "./motionVariant.js";
import { createExpressivePresence } from "./expressivePresence.js";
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
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { currentMotion, MOTION_CHANGE, motionTokens } from "./motionPolicy.js";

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
    if ("inert" in node) {
      node.inert = Boolean(isInert);
    } else {
      const element = /** @type {Element} */ (node);
      if (isInert) element.setAttribute("inert", "");
      else element.removeAttribute("inert");
    }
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
 * Captures the currently rendered transform/opacity of an actively animated
 * element so superseding animations retarget from the live visual frame (C0
 * continuity) instead of snapping back to rest or restarting from frame 0.
 *
 * @param {HTMLElement} element
 * @param {Keyframe[] | PropertyIndexedKeyframes} keyframes
 */
function retargetKeyframes(element, keyframes) {
  if (!Array.isArray(keyframes) || keyframes.length < 2) return keyframes;
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return keyframes;
  const computed = window.getComputedStyle(element);
  const first = { ...keyframes[0] };
  if ("transform" in first && computed.transform) first.transform = computed.transform;
  if ("opacity" in first && computed.opacity) first.opacity = computed.opacity;
  return [first, ...keyframes.slice(1)];
}

/**
 * Interruptible WAAPI animation controller with explicit per-element ownership
 * and C0 live-state capture on retargeting.
 *
 * When a new animation supersedes an in-flight animation on the same element
 * (or key), the controller reads the currently rendered visual state BEFORE
 * cancelling the old player, preventing snaps or flashes of resting state.
 */
export function createMotionController() {
  /** @type {Map<object | string, { cancel: () => void, element: HTMLElement, animation: Animation }>} */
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
    const previous = active.get(key);
    // Capture live frame BEFORE cancelling the superseded player (C0 continuity).
    const resolvedKeyframes = previous && previous.element === element
      ? retargetKeyframes(element, keyframes)
      : keyframes;
    previous?.cancel();

    let animation;
    try {
      animation = element.animate(resolvedKeyframes, options);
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

    active.set(key, { cancel: stop, element, animation });
    void animation.finished.then(cleanup, cleanup);
    return animation;
  }

  /**
   * Smoothly reverses an in-flight identical-path animation in place.
   * @param {object | string} ownerKey
   */
  function reverse(ownerKey) {
    const entry = active.get(ownerKey);
    if (!entry) return false;
    try {
      entry.animation.reverse();
      return true;
    } catch {
      return false;
    }
  }

  function cancelAll() {
    for (const entry of Array.from(active.values())) entry.cancel();
    active.clear();
  }

  function dispose() {
    disposed = true;
    cancelAll();
  }

  return { play, reverse, cancelAll, dispose };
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
  const expressive = useRef(/** @type {ReturnType<typeof createExpressivePresence>} */ (null));
  useLayoutEffect(() => () => { expressive.current?.dispose(); expressive.current = null; }, []);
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
    const node = nodeRef.current;
    if (EXPRESSIVE_MOTION && expressive.current?.node !== node) {
      expressive.current?.dispose();
      expressive.current = node && !prefersReducedMotion() && !document.hidden ? createExpressivePresence(node) : null;
    }
    if (isOpen) {
      expressive.current?.move(true);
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

    const controller = expressive.current;
    if (controller) {
      // A suspended animation frame must never retain a closed surface.
      const inspector = node?.classList.contains("lockin-tool-inspector");
      const timeout = window.setTimeout(finish, inspector ? Math.min(200, exitMs + 32) : 650);
      const environmentChanged = () => { if (prefersReducedMotion() || document.hidden) finish(); };
      window.addEventListener(MOTION_CHANGE, environmentChanged);
      document.addEventListener("visibilitychange", environmentChanged);
      controller.move(false, finish);
      return () => {
        settled = true;
        window.clearTimeout(timeout);
        window.removeEventListener(MOTION_CHANGE, environmentChanged);
        document.removeEventListener("visibilitychange", environmentChanged);
      };
    }

    const onEnd = (event) => {
      if (event.target === node) finish();
    };
    const onVisibility = () => {
      if (document.hidden) finish();
    };
    const onMotionChange = () => {
      if (prefersReducedMotion()) finish();
    };

    // Prefer actual animation/transition completion when `ref` is attached,
    // with a bounded fallback so unstyled or suppressed animations never linger.
    const fallbackMs = Math.max(0, Number(exitMs) || 0) + (node ? 32 : 0);
    const timer = window.setTimeout(finish, fallbackMs);
    node?.addEventListener("animationend", onEnd);
    node?.addEventListener("transitionend", onEnd);
    window.addEventListener(MOTION_CHANGE, onMotionChange);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      settled = true;
      window.clearTimeout(timer);
      node?.removeEventListener("animationend", onEnd);
      node?.removeEventListener("transitionend", onEnd);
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
