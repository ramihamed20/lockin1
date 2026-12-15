import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { useI18n } from "../I18nProvider.jsx";
import { routeDirection, effectiveMotion, MOTION_CHANGE, MOTION_ENABLED, REDUCED_QUERY } from "../../lib/motionPolicy.js";

const MotionContext = createContext({
  enabled: true,
  direction: 0,
  preference: "full",
  effective: "full",
  systemReduced: false
});

export function MotionProvider({ children }) {
  const preference = "full";
  const mediaRef = useRef(/** @type {MediaQueryList | null} */ (null));
  const [systemReduced, setSystemReduced] = useState(() => Boolean(window.matchMedia?.(REDUCED_QUERY).matches));
  const effective = effectiveMotion(preference, systemReduced);
  const { pathname } = useLocation();
  const action = useNavigationType();
  const { direction: localeDirection } = useI18n();
  const isRtl = localeDirection === "rtl";

  // StrictMode-safe navigation direction tracking: compute from last committed
  // navigation state without mutating refs during render.
  const committedRef = useRef({ pathname: "", index: /** @type {number | undefined} */ (undefined), direction: 0 });
  const index = typeof window.history.state?.idx === "number" ? window.history.state.idx : undefined;
  const direction = committedRef.current.pathname === pathname
    ? committedRef.current.direction
    : committedRef.current.pathname === ""
      ? 0
      : routeDirection({ action, index, previous: committedRef.current.index, rtl: isRtl });

  useLayoutEffect(() => {
    committedRef.current = { pathname, index, direction };
  }, [pathname, index, direction]);

  useLayoutEffect(() => {
    // Dedicated per-provider MediaQueryList prevents Chromium 145 from dropping
    // live OS `change` events when other transient consumers query or detach.
    const media = window.matchMedia?.(REDUCED_QUERY) || null;
    mediaRef.current = media;
    const sync = (event) => setSystemReduced(Boolean(event ? event.matches : media?.matches));
    sync();
    media?.addEventListener?.("change", sync);
    return () => {
      media?.removeEventListener?.("change", sync);
      if (mediaRef.current === media) mediaRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!MOTION_ENABLED) return undefined;
    document.documentElement.dataset.lockinMotion = effective;
    window.dispatchEvent(new Event(MOTION_CHANGE));
    return () => {
      delete document.documentElement.dataset.lockinMotion;
    };
  }, [effective]);

  // Pause background decorative animations (e.g. skeleton breathing) when the
  // tab is hidden. Pure resource lifecycle management, never a quality tier.
  useLayoutEffect(() => {
    const syncHidden = () => {
      if (document.hidden) document.documentElement.dataset.pageHidden = "";
      else delete document.documentElement.dataset.pageHidden;
    };
    syncHidden();
    document.addEventListener("visibilitychange", syncHidden);
    return () => {
      document.removeEventListener("visibilitychange", syncHidden);
      delete document.documentElement.dataset.pageHidden;
    };
  }, []);

  const value = useMemo(
    () => ({ enabled: MOTION_ENABLED, preference, effective, systemReduced, direction }),
    [effective, systemReduced, direction]
  );

  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
}

export function useMotionPolicy() {
  return useContext(MotionContext);
}
