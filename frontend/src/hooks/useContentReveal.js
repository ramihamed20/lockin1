import { useLayoutEffect, useRef } from "react";
import { animate } from "motion/mini";
import { prefersReducedMotion } from "../lib/motion.js";

export function useContentReveal(identity) {
  const content = useRef(/** @type {HTMLDivElement | null} */ (null));
  useLayoutEffect(() => {
    if (!content.current || prefersReducedMotion() || typeof content.current.animate !== "function") return undefined;
    const animation = animate(content.current, { opacity: [0.82, 1] }, { duration: 0.16, ease: [0.22, 1, 0.36, 1] });
    return () => animation.cancel();
  }, [identity]);
  return content;
}
