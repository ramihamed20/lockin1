import { useLayoutEffect, useRef } from "react";
import { createExpressiveTrack, REST_POSE } from "./expressiveMotion.js";
import { prefersSystemReduction } from "./motionPolicy.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";

export function useExpressiveReveal(visible, { distance = 14, scale = 0.96, opacity = 0 } = {}) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  useLayoutEffect(() => {
    const element = ref.current;
    if (!EXPRESSIVE_MOTION || !visible || !element || prefersSystemReduction() || document.hidden) return undefined;
    const prior = { transform: element.style.transform, opacity: element.style.opacity };
    element.setAttribute("data-motion6-driven", "");
    const track = createExpressiveTrack(element, { ...REST_POSE, y: distance, sx: scale, sy: scale, opacity });
    const restore = () => {
      element.style.transform = prior.transform;
      element.style.opacity = prior.opacity;
    };
    track.move(REST_POSE, { duration: 330, finish: restore });
    return () => {
      track.destroy();
      restore();
      element.removeAttribute("data-motion6-driven");
    };
  }, [visible, distance, opacity, scale]);
  return ref;
}
