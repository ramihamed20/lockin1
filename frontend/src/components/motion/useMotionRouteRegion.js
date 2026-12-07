import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useMotionPolicy } from "./MotionProvider.jsx";
import { createMotionController } from "../../lib/motion.js";
import { currentMotion, MOTION_CHANGE, MOTION_ROUTES, motionRoute, motionTokens } from "../../lib/motionPolicy.js";

/**
 * Coordinates smooth, interruptible directional route entrances and small
 * staggered reveal groups across all eligible student and admin routes while
 * keeping the app shell, scroll ownership, and protected workspaces stable.
 */
export function useMotionRouteRegion(stage) {
  const ref = useRef(null);
  const last = useRef("");
  const { pathname } = useLocation();
  const { enabled, direction } = useMotionPolicy();
  const active = MOTION_ROUTES && enabled && Boolean(stage) && motionRoute(pathname);

  useLayoutEffect(() => {
    const surface = ref.current;
    if (!active || !surface) return undefined;
    if (stage === "pending") return undefined;
    const identity = `${pathname}:${stage}`;
    if (last.current === identity) return undefined;
    if (currentMotion() === "reduced" || document.hidden) {
      last.current = identity;
      return undefined;
    }

    const controller = createMotionController();
    let disposed = false;
    const stop = () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      controller.dispose();
    };

    const frame = window.requestAnimationFrame(() => {
      if (disposed || !surface.isConnected || document.hidden || currentMotion() === "reduced") return;
      // Avoid animating a transient loading skeleton as if it were final content;
      // once real content replaces the skeleton, the route animates cleanly once.
      if (surface.querySelector("[data-route-loading], .loading-panel[aria-busy='true']")) return;
      last.current = identity;

      const viewTransitioning = document.documentElement.hasAttribute("data-material-view-transition");
      const isDenseAdmin = Boolean(surface.querySelector(".creator-studio-frame"));
      const distance = isDenseAdmin ? 6 : motionTokens.displacement;
      const duration = isDenseAdmin ? motionTokens.micro : motionTokens.route;

      if (!viewTransitioning) {
        const explicitUnits = Array.from(surface.querySelectorAll("[data-p2-route-unit]")).slice(0, 2);
        const targets = explicitUnits.length ? explicitUnits : [surface];
        const offset = direction
          ? `translate3d(${direction * distance}px, 0, 0)`
          : `translate3d(0, ${Math.round(distance * 0.45)}px, 0)`;

        for (const unit of targets) {
          if (!(unit instanceof HTMLElement) || unit.contains(document.activeElement)) continue;
          controller.play(
            unit,
            [{ transform: offset, opacity: isDenseAdmin ? 0.92 : 0.86 }, { transform: "none", opacity: 1 }],
            { duration, easing: motionTokens.easeOut }
          );
        }
      }

      if (isDenseAdmin) return;
      const group = Array.from(surface.querySelectorAll("[data-p2-stagger]")).slice(0, motionTokens.groupLimit);
      group.forEach((el, index) => {
        if (!(el instanceof HTMLElement) || !el.isConnected || el.contains(document.activeElement) || el.hasAttribute("data-p2-route-unit")) return;
        controller.play(
          el,
          [{ transform: "translate3d(0, 8px, 0)", opacity: 0.8 }, { transform: "none", opacity: 1 }],
          {
            duration: motionTokens.enter,
            delay: index * motionTokens.stagger,
            easing: motionTokens.easeOut,
            fill: "backwards"
          }
        );
      });
    });

    const visibility = () => { if (document.hidden) stop(); };
    surface.addEventListener("focusin", stop, { once: true });
    surface.addEventListener("pointerdown", stop, { once: true, passive: true });
    window.addEventListener(MOTION_CHANGE, stop, { once: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      surface.removeEventListener("focusin", stop);
      surface.removeEventListener("pointerdown", stop);
      window.removeEventListener(MOTION_CHANGE, stop);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, direction, pathname, stage]);

  return { ref, active };
}
