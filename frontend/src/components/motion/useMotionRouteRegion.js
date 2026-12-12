import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useMotionPolicy } from "./MotionProvider.jsx";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { createMotionController } from "../../lib/motion.js";
import { currentMotion, isMaterialCatalogRoute, MOTION_CHANGE, MOTION_ROUTES, motionRoute, motionTokens } from "../../lib/motionPolicy.js";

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
    if (EXPRESSIVE_MOTION || !active || !surface) return undefined;
    if (stage === "pending") return undefined;
    const identity = `${pathname}:${stage}`;
    if (last.current === identity) return undefined;
    if (currentMotion() === "reduced" || document.hidden) {
      last.current = identity;
      return undefined;
    }

    const controller = createMotionController();
    let disposed = false;
    let frame = 0;
    /** @type {MutationObserver | null} */
    let observer = null;

    const disconnectObserver = () => {
      observer?.disconnect();
      observer = null;
    };

    const stop = () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      disconnectObserver();
      controller.dispose();
    };

    const isPendingSkeleton = () => Boolean(surface.querySelector("[data-route-loading], .loading-panel[aria-busy='true']"));

    const runReveal = () => {
      if (disposed || !surface.isConnected || document.hidden || currentMotion() === "reduced") return;
      if (isPendingSkeleton()) return;
      disconnectObserver();
      if (last.current === identity) return;
      last.current = identity;
      // The mounted subjects directory handles its own CSS entrance in both
      // motion versions. Keep the generic route reveal for all other pages.
      if (surface.querySelector("[data-materials-directory-enter]")) return;

      const viewTransitioning = document.documentElement.hasAttribute("data-material-view-transition");
      const isDenseAdmin = Boolean(surface.closest(".creator-studio-frame, .admin3") || surface.querySelector(".creator-studio-frame"));
      const distance = isDenseAdmin ? 6 : motionTokens.displacement;
      const materialPop = isMaterialCatalogRoute(pathname);
      const duration = isDenseAdmin ? motionTokens.micro : materialPop ? 300 : motionTokens.route;

      if (!viewTransitioning) {
        const explicitUnits = Array.from(surface.querySelectorAll("[data-p2-route-unit]")).slice(0, 2);
        const targets = materialPop || !explicitUnits.length ? [surface] : explicitUnits;
        let offset = `translate3d(0, ${Math.round(distance * 0.45)}px, 0)`;
        if (materialPop) offset = "scale(.96)";
        else if (direction) offset = `translate3d(${direction * distance}px, 0, 0)`;

        for (const unit of targets) {
          if (!(unit instanceof HTMLElement) || unit.contains(document.activeElement)) continue;
          controller.play(
            unit,
            [{ transform: offset, opacity: materialPop ? 0 : isDenseAdmin ? 0.94 : 0.88 }, { transform: "none", opacity: 1 }],
            { duration, easing: motionTokens.easeOut }
          );
        }
      }

      if (isDenseAdmin || materialPop) return;
      const group = Array.from(surface.querySelectorAll("[data-p2-stagger]")).slice(0, motionTokens.groupLimit);
      group.forEach((el, index) => {
        if (!(el instanceof HTMLElement) || !el.isConnected || el.contains(document.activeElement) || el.hasAttribute("data-p2-route-unit")) return;
        controller.play(
          el,
          [{ transform: "translate3d(0, 8px, 0)", opacity: 0.84 }, { transform: "none", opacity: 1 }],
          {
            duration: motionTokens.enter,
            delay: index * motionTokens.stagger,
            easing: motionTokens.easeOut,
            fill: "backwards"
          }
        );
      });
    };

    frame = window.requestAnimationFrame(() => {
      if (disposed || !surface.isConnected) return;
      if (isPendingSkeleton() && typeof globalThis.MutationObserver === "function") {
        // Reveal once real content replaces the initial skeleton without re-animating background refreshes.
        observer = new globalThis.MutationObserver(() => {
          if (!isPendingSkeleton()) {
            disconnectObserver();
            frame = window.requestAnimationFrame(runReveal);
          }
        });
        observer.observe(surface, { childList: true, subtree: true });
        return;
      }
      runReveal();
    });

    const visibility = () => { if (document.hidden) stop(); };
    const onFocusIn = (event) => {
      if (event.target instanceof HTMLElement && surface.contains(event.target)) {
        stop();
      }
    };
    surface.addEventListener("focusin", onFocusIn, { once: true });
    window.addEventListener(MOTION_CHANGE, stop, { once: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      surface.removeEventListener("focusin", onFocusIn);
      window.removeEventListener(MOTION_CHANGE, stop);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, direction, pathname, stage]);

  return { ref, active };
}
