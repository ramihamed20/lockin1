import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useMotionPolicy } from "./MotionProvider.jsx";
import { currentMotion, MOTION_CHANGE, MOTION_ROUTES, motionRoute, motionTokens } from "../../lib/motionPolicy.js";

export function useMotionRouteRegion(stage) {
  const ref = useRef(null);
  const last = useRef("");
  const { pathname } = useLocation();
  const { enabled, direction } = useMotionPolicy();
  const active = MOTION_ROUTES && enabled && Boolean(stage) && motionRoute(pathname);

  useLayoutEffect(() => {
    const surface = ref.current;
    const identity = pathname + ":" + stage;
    if (!active || !surface || last.current === identity) return;
    if (currentMotion() === "reduced" || document.hidden) return;

    const stops = /** @type {Array<() => void>} */ ([]);
    let disposed = false;
    const light = currentMotion() === "light";
    const distance = light ? 6 : motionTokens.displacement;
    const duration = light ? motionTokens.light : motionTokens.enter;
    const stop = () => {
      disposed = true;
      cancelAnimationFrame(frame);
      stops.splice(0).forEach((cancel) => cancel());
    };
    const frame = requestAnimationFrame(() => {
      if (disposed || !surface.isConnected || document.hidden || currentMotion() === "reduced") return;
      last.current = identity;
      if (!document.documentElement.hasAttribute("data-material-view-transition")) {
        const units = surface.querySelectorAll("[data-p2-route-unit]");
        for (const unit of Array.from(units).slice(0, 2)) {
          if (unit.contains(document.activeElement) || typeof unit.animate !== "function") continue;
          const offset = direction ? "translateX(" + direction * distance + "px)" : "translateY(" + distance / 2 + "px)";
          const player = unit.animate([{ transform: offset, opacity: .82 }, { transform: "none", opacity: 1 }],
            { duration, easing: motionTokens.ease });
          stops.push(() => player.cancel());
        }
      }
      if (stage === "pending" || light) return;
      const group = Array.from(surface.querySelectorAll("[data-p2-stagger]")).slice(0, motionTokens.groupLimit);
      if (!group.length) return;
      const requested = globalThis.performance.now();
      // Content is already usable. Skip a motion chunk arriving late.
      void import("motion").then(({ animate }) => {
        if (disposed || globalThis.performance.now() - requested > 110 || currentMotion() !== "full") return;
        group.forEach((el, index) => {
          if (!el.isConnected || el.contains(document.activeElement) || el.hasAttribute("data-p2-route-unit")) return;
          const player = animate(el, { y: [9, 0], opacity: [.78, 1] }, {
            y: motionTokens.functional,
            opacity: { duration: .18, ease: "easeOut" },
            delay: index * motionTokens.stagger / 1000
          });
          stops.push(() => player.cancel());
        });
      }).catch(() => {});
    });
    const visibility = () => { if (document.hidden) stop(); };
    surface.addEventListener("focusin", stop, { once: true });
    window.addEventListener(MOTION_CHANGE, stop, { once: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      surface.removeEventListener("focusin", stop);
      window.removeEventListener(MOTION_CHANGE, stop);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, direction, pathname, stage]);

  return { ref, active };
}
