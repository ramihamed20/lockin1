import { useLayoutEffect, useRef } from "react";
import { APPROVED_MOTION, expressiveClock, expressiveSpring } from "./expressiveMotion.js";
import { createSpringChannel, stepSpring } from "./motionSpring.js";
import { EXPRESSIVE_MOTION } from "./motionVariant.js";
import { currentMotion, MOTION_CHANGE } from "./motionPolicy.js";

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
    // Keep the approved opening physics. Give closure a gentler time scale
    // while preserving the same expressive spring mass and damping ratio.
    const configFor = nextOpen => expressiveSpring(APPROVED_MOTION, nextOpen ? APPROVED_MOTION.duration : 470);
    let closing = !open;
    let offscreen = !open;
    let lastVisibility = "";
    let lastOffset = "";
    let lastShade = "";
    let playback = null;
    const write = (offset) => {
      let progress = Math.max(0, Math.min(1, offset / closed));
      if (closing && (offscreen || progress >= 1 - .018 / Math.abs(closed))) {
        // Once completely offscreen, the spring tail cannot make the
        // drawer/backdrop briefly reappear on the next oscillation.
        offscreen = true;
        progress = 1;
      }
      const visibility = progress === 1 && !playback ? "hidden" : "visible";
      const paintedOffset = `${closed * progress}px`;
      const shade = String(1 - progress);
      if (visibility !== lastVisibility) {
        drawer.style.setProperty("--motion6-drawer-visible", visibility);
        backdrop.style.setProperty("--motion6-drawer-visible", visibility);
        lastVisibility = visibility;
      }
      if (paintedOffset !== lastOffset) {
        drawer.style.setProperty("--motion6-drawer-offset", paintedOffset);
        lastOffset = paintedOffset;
      }
      if (shade !== lastShade) {
        backdrop.style.setProperty("--motion6-drawer-shade", shade);
        lastShade = shade;
      }
    };
    const spring = createSpringChannel(open ? 0 : closed, { ...expressiveClock, config: configFor(open), onUpdate: write });
    drawer.dataset.motion6Drawer = "";
    backdrop.dataset.motion6Drawer = "";
    write(spring.getState().value);

    // The same analytical spring drives the logical handoff and a sampled
    // compositor transform/opacity track. The browser can paint the drawer's
    // final frames even if a heavy Dashboard or Materials commit stalls JS.
    // No second easing, timer-based handoff or new duration is introduced.
    function stopPlayback({ sync = false } = {}) {
      const active = playback;
      if (!active) return;
      playback = null;
      if (sync) {
        const elapsed = Math.max(0, Number(active.drawer.currentTime) || 0) / 1000;
        const pose = stepSpring(active.value, active.velocity, active.target, active.config, elapsed);
        spring.jump(pose.value, pose.velocity);
      }
      active.drawer.onfinish = null;
      active.drawer.cancel();
      active.shade.cancel();
      delete drawer.dataset.motion6Compositor;
      delete backdrop.dataset.motion6Compositor;
    }

    function startPlayback(state, config, nextOpen) {
      const target = nextOpen ? 0 : closed;
      if (typeof drawer.animate !== "function" || typeof backdrop.animate !== "function" ||
          document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
          document.documentElement.dataset.lockinMotion === "reduced" ||
          Math.abs(state.value - target) < .5 && Math.abs(state.velocity) < .15) return;
      const positions = [Math.max(0, Math.min(1, state.value / closed))];
      let elapsed = 0;
      // Sample the same opening and closing springs at 120 Hz. Stop at
      // the visual boundary in the direction of travel.
      for (let i = 1; i <= 240; i++) {
        elapsed = i * 1000 / 120;
        const pose = stepSpring(state.value, state.velocity, target, config, elapsed / 1000);
        const progress = Math.max(0, Math.min(1, pose.value / closed));
        positions.push(progress);
        if ((!nextOpen && progress >= 1) || (nextOpen && progress <= 0) || pose.done) break;
      }
      positions[positions.length - 1] = nextOpen ? 0 : 1;
      const offsets = positions.map((_, index) => index / (positions.length - 1));
      const options = { duration: elapsed, fill: "both", easing: "linear" };
      let drawerAnimation;
      let shadeAnimation;
      try {
        drawer.dataset.motion6Compositor = "";
        backdrop.dataset.motion6Compositor = "";
        drawerAnimation = drawer.animate(positions.map((p, i) => ({
          offset: offsets[i], transform: `translate3d(${closed * p}px, 0, 0)`
        })), options);
        shadeAnimation = backdrop.animate(positions.map((p, i) => ({
          offset: offsets[i], opacity: 1 - p
        })), options);
        playback = { drawer: drawerAnimation, shade: shadeAnimation, value: state.value, velocity: state.velocity, config, target, nextOpen };
        write(state.value);
        // Share the exact document timeline start.
        if (drawerAnimation.startTime !== null) shadeAnimation.startTime = drawerAnimation.startTime;
        drawerAnimation.onfinish = () => {
          if (playback?.drawer !== drawerAnimation) return;
          stopPlayback();
          spring.jump(target);
        };
      } catch {
        drawerAnimation?.cancel();
        shadeAnimation?.cancel();
        delete drawer.dataset.motion6Compositor;
        delete backdrop.dataset.motion6Compositor;
        playback = null;
      }
    }
    // Pixel displacement remains compatible with the drag/handoff callers.
    // Rebase it only when the drawer geometry changes, keeping normalized
    // position and velocity intact across orientation and responsive layouts.
    function syncGeometry() {
      const nextWidth = drawer.offsetWidth;
      if (!nextWidth) return;
      const nextSign = document.documentElement.dir === "rtl" ? 1 : -1;
      const nextClosed = nextSign * (nextWidth + 8);
      if (nextClosed === closed) return;
      const activeDirection = playback?.nextOpen;
      const wasPlaying = Boolean(playback);
      stopPlayback({ sync: true });
      const state = spring.getState();
      // Synchronizing a compositor track jumps the logical spring; remember
      // that it still has an outstanding target.
      const ratio = nextClosed / closed;
      closed = nextClosed;
      sign = nextSign;
      spring.jump(state.value * ratio, state.velocity * ratio);
      if (state.moving || wasPlaying) {
        const nextOpen = wasPlaying ? activeDirection : state.target === 0;
        const config = configFor(nextOpen);
        const rebased = spring.getState();
        spring.setTarget(nextOpen ? 0 : closed, { config });
        startPlayback(rebased, config, nextOpen);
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
        // Preserve current velocity on reversal; always use the canonical
        // direction-specific profile rather than a gesture-dependent preset.
        // A swipe release may already have started closing. Do not replace
        // its compositor animation when React commits the closed state.
        if (playback?.nextOpen === nextOpen) return;
        stopPlayback({ sync: true });
        closing = !nextOpen;
        if (nextOpen) offscreen = false;
        const state = spring.getState();
        const config = configFor(nextOpen);
        spring.setTarget(nextOpen ? 0 : closed, { config });
        startPlayback(state, config, nextOpen);
      },
      drag(distance) {
        stopPlayback({ sync: true });
        closing = false;
        offscreen = false;
        spring.jump(sign * distance);
      },
      release(dismiss, speed) {
        stopPlayback();
        closing = dismiss;
        offscreen = false;
        const config = configFor(!dismiss);
        const velocity = sign * Math.max(-1200, Math.min(1200, speed));
        const state = { ...spring.getState(), velocity };
        spring.setTarget(dismiss ? closed : 0, { config, velocity });
        startPlayback(state, config, !dismiss);
      }
    };
    const settleForEnvironment = () => {
      if (currentMotion() === "full" && !document.hidden) return;
      stopPlayback();
      closing = !openRef.current;
      offscreen = closing;
      spring.jump(openRef.current ? 0 : closed);
    };
    window.addEventListener(MOTION_CHANGE, settleForEnvironment);
    document.addEventListener("visibilitychange", settleForEnvironment);
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(syncGeometry) : null;
    resize?.observe(drawer);
    window.addEventListener("resize", syncGeometry, { passive: true });
    const directionObserver = typeof MutationObserver === "function" ? new MutationObserver(syncGeometry) : null;
    directionObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => {
      stopPlayback();
      window.removeEventListener(MOTION_CHANGE, settleForEnvironment);
      document.removeEventListener("visibilitychange", settleForEnvironment);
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
