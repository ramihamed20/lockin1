import { useLayoutEffect, useRef } from "react";
import { APPROVED_MOTION, expressiveClock, expressiveSpring } from "./expressiveMotion.js";
import { createSpringChannel } from "./motionSpring.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";

export function useExpressiveDrawer(drawerRef, backdropRef, open, route) {
  const player = useRef(null);

  useLayoutEffect(() => {
    if (!EXPRESSIVE_MOTION) return undefined;
    const drawer = drawerRef.current;
    const backdrop = backdropRef.current;
    if (!drawer || !backdrop) return undefined;
    const sign = document.documentElement.dir === "rtl" ? 1 : -1;
    const width = drawer.offsetWidth;
    if (!width) return undefined;
    const closed = sign * (width + 8);
    const write = (offset) => {
      const visibility = Math.abs(offset - closed) > 0.018 ? "visible" : "hidden";
      drawer.style.setProperty("--motion6-drawer-visible", visibility);
      backdrop.style.setProperty("--motion6-drawer-visible", visibility);
      drawer.style.setProperty("--motion6-drawer-offset", `${offset}px`);
      backdrop.style.setProperty("--motion6-drawer-shade", String(1 - Math.min(1, Math.abs(offset / closed))));
    };
    const spring = createSpringChannel(open ? 0 : closed, { ...expressiveClock, config: expressiveSpring(), onUpdate: write });
    drawer.dataset.motion6Drawer = "";
    backdrop.dataset.motion6Drawer = "";
    write(spring.getState().value);
    player.current = {
      spring, closed, sign,
      drag: distance => spring.jump(sign * distance),
      release(dismiss, speed) {
        const factor = dismiss ? 1 : 0.82;
        spring.setTarget(dismiss ? closed : 0, {
          config: expressiveSpring(APPROVED_MOTION, APPROVED_MOTION.duration * factor),
          velocity: sign * Math.max(-2500, Math.min(2500, speed))
        });
      }
    };
    return () => {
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
    if (current) current.spring.setTarget(open ? 0 : current.closed);
  }, [open]);

  return player;
}
