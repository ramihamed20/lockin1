import { useLayoutEffect, useRef } from "react";
import { APPROVED_MOTION, expressiveClock, expressiveSpring } from "./expressiveMotion.js";
import { createSpringChannel } from "./motionSpring.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";

export function useExpressiveDrawer(drawerRef, backdropRef, open, route) {
  const player = useRef(null);
  const openRef = useRef(open);
  openRef.current = open;

  useLayoutEffect(() => {
    if (!EXPRESSIVE_MOTION) return undefined;
    const drawer = drawerRef.current;
    const backdrop = backdropRef.current;
    if (!drawer || !backdrop) return undefined;
    let sign = document.documentElement.dir === "rtl" ? 1 : -1;
    const width = drawer.offsetWidth;
    if (!width) return undefined;
    let closed = sign * (width + 8);
    const baseConfig = () => expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration);
    const write = (offset) => {
      const visibility = Math.abs(offset - closed) > 0.018 ? "visible" : "hidden";
      drawer.style.setProperty("--motion6-drawer-visible", visibility);
      backdrop.style.setProperty("--motion6-drawer-visible", visibility);
      drawer.style.setProperty("--motion6-drawer-offset", `${offset}px`);
      backdrop.style.setProperty("--motion6-drawer-shade", String(1 - Math.min(1, Math.abs(offset / closed))));
    };
    const spring = createSpringChannel(open ? 0 : closed, { ...expressiveClock, config: baseConfig(), onUpdate: write });
    drawer.dataset.motion6Drawer = "";
    backdrop.dataset.motion6Drawer = "";
    write(spring.getState().value);
    // Pixel displacement remains compatible with the drag/handoff callers.
    // Rebase it only when the drawer geometry changes, keeping normalized
    // position and velocity intact across orientation and responsive layouts.
    function syncGeometry() {
      const nextWidth = drawer.offsetWidth;
      if (!nextWidth) return;
      const nextSign = document.documentElement.dir === "rtl" ? 1 : -1;
      const nextClosed = nextSign * (nextWidth + 8);
      if (nextClosed === closed) return;
      const state = spring.getState();
      const ratio = nextClosed / closed;
      closed = nextClosed;
      sign = nextSign;
      spring.jump(state.value * ratio, state.velocity * ratio);
      if (state.moving) {
        spring.setTarget(state.target === 0 ? 0 : closed, { config: baseConfig() });
      } else if (!drawer.classList.contains("is-dragging")) {
        spring.jump(openRef.current ? 0 : closed);
      }
    }
    player.current = {
      spring,
      get closed() { return closed; },
      get sign() { return sign; },
      setOpen(nextOpen) {
        syncGeometry();
        // A swipe's temporary faster return spring must never leak into
        // the next ordinary opening. Preserve current velocity on reversal.
        spring.setTarget(nextOpen ? 0 : closed, { config: baseConfig() });
      },
      drag: distance => spring.jump(sign * distance),
      release(dismiss, speed) {
        const factor = dismiss ? 1 : 0.82;
        spring.setTarget(dismiss ? closed : 0, {
          config: expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration * factor),
          velocity: sign * Math.max(-2500, Math.min(2500, speed))
        });
      }
    };
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(syncGeometry) : null;
    resize?.observe(drawer);
    window.addEventListener("resize", syncGeometry, { passive: true });
    const directionObserver = typeof MutationObserver === "function" ? new MutationObserver(syncGeometry) : null;
    directionObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => {
      resize?.disconnect();
      directionObserver?.disconnect();
      window.removeEventListener("resize", syncGeometry);
      spring.destroy();
      delete drawer.dataset.motion6Drawer;
      delete backdrop.dataset.motion6Drawer;
      drawer.style.removeProperty("--motion6-drawer-offset");
      drawer.style.removeProperty("--motion6-drawer-visible");
      backdrop.style.removeProperty("--motion6-drawer-shade");
      backdrop.style.removeProperty("--motion6-drawer-visible");
      player.current = null;
    };
    // Rebind when the normal shell is remounted after an immersive route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerRef, backdropRef, route]);

  useLayoutEffect(() => {
    const current = player.current;
    if (current) current.setOpen(open);
  }, [open]);

  return player;
}
