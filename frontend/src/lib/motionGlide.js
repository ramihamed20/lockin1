/**
 * Spring-driven shared-element selection indicator glide (`useGlide`).
 * Kept in a dedicated module alongside `motionSpring.js` so entry chunks stay
 * lean while lazy shell/tab containers get C0+C1 velocity-preserving physics.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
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

    const previousTransition = active.style.transition;
    active.style.transition = "none";
    const style = window.getComputedStyle(active);
    const surface = style.backgroundColor;
    const radius = style.borderRadius;
    active.style.transition = previousTransition;
    if (!surface || surface === "transparent" || /rgba\(0, 0, 0, 0\)|\/ 0\)$/.test(surface)) return;

    const baseWidth = to.width;
    const baseHeight = to.height;
    const glider = document.createElement("span");
    glider.className = "ix-glider is-moving";
    glider.setAttribute("aria-hidden", "true");
    glider.style.background = surface;
    glider.style.borderRadius = radius;
    glider.style.width = `${baseWidth}px`;
    glider.style.height = `${baseHeight}px`;
    glider.style.transform = `translate3d(${from.x}px, ${from.y}px, 0) scale(${from.width / baseWidth}, ${from.height / baseHeight})`;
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
        config: SPRING_PRESETS.snappy,
        onUpdate: (v) => {
          glider.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.width / baseWidth}, ${v.height / baseHeight})`;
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
