import { useLayoutEffect, useRef } from "react";
import { animate } from "motion/mini";
import { prefersReducedMotion } from "../lib/motion.js";
import { EXPRESSIVE_MOTION } from "../lib/motionVariant.js";
import { DASHBOARD_ROUTE_MOTION, navigationEntranceKeyframes } from "../lib/expressiveMotion.js";

export function useContentReveal(identity, unified = false) {
  const content = useRef(/** @type {HTMLDivElement | null} */ (null));
  useLayoutEffect(() => {
    if (!content.current || prefersReducedMotion() || typeof content.current.animate !== "function") return undefined;
    if (unified && EXPRESSIVE_MOTION) {
      // Admin has an independent shell and dense editors. Use the exact
      // shared timing/opacity curve without transforming its content geometry.
      const animation = content.current.animate(navigationEntranceKeyframes().map(({ offset, opacity }) => ({ offset, opacity })), {
        duration: DASHBOARD_ROUTE_MOTION.enterDuration,
        easing: "linear"
      });
      return () => animation.cancel();
    }
    const animation = animate(content.current, { opacity: [0.82, 1] }, { duration: 0.16, ease: [0.22, 1, 0.36, 1] });
    return () => animation.cancel();
  }, [identity, unified]);
  return content;
}
