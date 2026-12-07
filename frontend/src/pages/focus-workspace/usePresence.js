import { useEffect, useRef, useState } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY).matches);
}

/**
 * Keeps a Focus Workspace overlay mounted long enough to play its CSS exit
 * animation while immediately removing it from accessibility & pointer input
 * via `aria-hidden`, `inert`, and `data-exiting="true"`.
 *
 * Respects `prefers-reduced-motion: reduce` by unmounting immediately (0ms).
 *
 * @param {boolean} open
 * @param {number} [exitMs=150]
 */
export function usePresence(open, exitMs = 150) {
  const [exiting, setExiting] = useState(false);
  const wasOpenRef = useRef(open);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open) {
      setExiting(false);
      return undefined;
    }
    if (!wasOpen || prefersReducedMotion()) {
      setExiting(false);
      return undefined;
    }
    setExiting(true);
    const timer = window.setTimeout(() => setExiting(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);

  const mounted = Boolean(open || exiting);
  const isExiting = Boolean(!open && exiting);
  const attrs = isExiting
    ? { "data-exiting": "true", "aria-hidden": true, inert: /** @type {""} */ ("") }
    : {};

  return { mounted, exiting: isExiting, attrs };
}
