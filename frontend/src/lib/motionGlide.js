/**
 * Spring-driven shared-element selection indicator glide (`useGlide`).
 * Kept in a dedicated module alongside `motionSpring.js` so entry chunks stay
 * lean while lazy shell/tab containers get C0+C1 velocity-preserving physics.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { APPROVED_MOTION, expressiveClock, expressiveSpring } from "./expressiveMotion.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";
import { prefersReducedMotion } from "./motion.js";
import { createSpringGroup, SPRING_PRESETS } from "./motionSpring.js";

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

/**
 * Animate the selection surface between items of `containerRef` whenever
 * `key` changes using a velocity-preserving continuous spring (`createSpringGroup`).
 *
 * - Preserves BOTH C0 position and C1 velocity across rapid tab switching and
 *   mid-flight reversals without recreating the glider DOM node or triggering
 *   forced synchronous reflows.
 * - Cleans up the glider DOM node and `data-gliding` attribute the exact frame
 *   the spring settles at rest (zero idle RAF loops, zero leaked gliders).
 * - Invalidates cleanly on resize, orientation change, scroll, hidden tab, or
 *   OS reduced motion.
 *
 * @param {import("react").RefObject<HTMLElement | null>} containerRef
 * @param {string} selector
 * @param {unknown} key
 */
export function useGlide(containerRef, selector, key) {
  const previous = useRef(/** @type {{ x: number, y: number, width: number, height: number } | null} */ (null));
  const surfaceCache = useRef(/** @type {{ theme: string, surface: string, radius: string } | null} */ (null));
  const running = useRef(/** @type {{
    glider: HTMLSpanElement,
    spring: ReturnType<typeof createSpringGroup>,
    baseWidth: number,
    baseHeight: number,
    finish: () => void
  } | null} */ (null));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const syncAnchor = () => {
      running.current?.finish();
      surfaceCache.current = null;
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
    const to = active && active.offsetParent !== null ? boxWithin(container, active) : null;

    // Mid-flight retargeting: preserve live spring position AND velocity (C0 + C1)
    // without removing/recreating the glider node or reading layout synchronously.
    if (running.current && running.current.glider.parentElement === container && to?.width && to.height && !prefersReducedMotion() && !document.hidden) {
      previous.current = to;
      running.current.spring.setTarget(to);
      return;
    }

    const from = previous.current;
    running.current?.finish();
    previous.current = to;
    if (!from || !to?.width || !to.height || !active || prefersReducedMotion() || document.hidden) return;
    if (["x", "y", "width", "height"].every((prop) => Math.abs(from[prop] - to[prop]) < 1)) return;

    const themeKey = `${document.documentElement.dataset.theme || ""}:${container.className}`;
    let surface;
    let radius;
    if (surfaceCache.current && surfaceCache.current.theme === themeKey) {
      surface = surfaceCache.current.surface;
      radius = surfaceCache.current.radius;
    } else {
      const previousTransition = active.style.transition;
      active.style.transition = "none";
      const style = window.getComputedStyle(active);
      surface = style.backgroundColor;
      radius = style.borderRadius;
      active.style.transition = previousTransition;
      if (!surface || surface === "transparent" || /rgba\(0, 0, 0, 0\)|\/ 0\)$/.test(surface)) return;
      surfaceCache.current = { theme: themeKey, surface, radius };
    }

    const baseWidth = to.width;
    const baseHeight = to.height;
    const formatTransform = (x, y, width, height) => {
      const sx = width / baseWidth;
      const sy = height / baseHeight;
      if (Math.abs(sx - 1) < 0.0005 && Math.abs(sy - 1) < 0.0005) {
        return `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
      return `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    };

    const glider = document.createElement("span");
    glider.className = "ix-glider is-moving";
    glider.setAttribute("aria-hidden", "true");
    glider.style.background = surface;
    glider.style.borderRadius = radius;
    glider.style.width = `${baseWidth}px`;
    glider.style.height = `${baseHeight}px`;
    glider.style.transform = formatTransform(from.x, from.y, from.width, from.height);
    container.appendChild(glider);
    container.setAttribute("data-gliding", "");

    let cleaned = false;
    const finish = () => {
      if (cleaned) return;
      cleaned = true;
      spring.destroy();
      glider.remove();
      container.removeAttribute("data-gliding");
      if (running.current?.finish === finish) running.current = null;
    };

    const spring = createSpringGroup(
      { x: from.x, y: from.y, width: from.width, height: from.height },
      {
        ...(EXPRESSIVE_MOTION ? expressiveClock : {}),
        config: EXPRESSIVE_MOTION ? expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration * 0.78) : SPRING_PRESETS.snappy,
        onUpdate: (v) => {
          glider.style.transform = formatTransform(v.x, v.y, v.width, v.height);
        },
        onRest: () => {
          finish();
        }
      }
    );

    running.current = { glider, spring, baseWidth, baseHeight, finish };
    spring.setTarget(to);
  }, [containerRef, key, selector]);

  useEffect(() => () => running.current?.finish(), []);
}
