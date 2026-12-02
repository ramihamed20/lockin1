import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";
import { effectiveMotion, motionPreference, readMotionPreference, storeMotionPreference, MOTION_KEY, MOTION_CHANGE, MOTION_PREVIEW, REDUCED_QUERY } from "../../lib/motionPolicy.js";

const MotionContext = createContext({
  enabled: false, preference: "auto", effective: "full", systemReduced: false,
  setPreference: (/** @type {string} */ _value) => {}
});

export function MotionProvider({ children }) {
  const [preference, setChoice] = useState(() => MOTION_PREVIEW ? readMotionPreference() : "auto");
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia?.(REDUCED_QUERY).matches ?? false);
  const effective = effectiveMotion(preference, systemReduced);

  useLayoutEffect(() => {
    const media = window.matchMedia?.(REDUCED_QUERY);
    const sync = () => setSystemReduced(Boolean(media?.matches));
    const onStorage = (event) => {
      if (event.key === MOTION_KEY || event.key === null) setChoice(motionPreference(event.newValue));
    };
    sync();
    media?.addEventListener?.("change", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      media?.removeEventListener?.("change", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useLayoutEffect(() => {
    if (!MOTION_PREVIEW) return;
    document.documentElement.dataset.lockinMotion = effective;
    window.dispatchEvent(new Event(MOTION_CHANGE));
    return () => { delete document.documentElement.dataset.lockinMotion; };
  }, [effective]);

  const setPreference = useCallback((value) => {
    const next = motionPreference(value);
    setChoice(next);
    storeMotionPreference(next);
  }, []);

  return <MotionContext.Provider value={{ enabled: MOTION_PREVIEW, preference, effective, systemReduced, setPreference }}>
    {children}
  </MotionContext.Provider>;
}

export function useMotionPolicy() {
  return useContext(MotionContext);
}
