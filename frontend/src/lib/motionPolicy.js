/* global __LOCKIN_MOTION_PREVIEW__, __LOCKIN_MOTION_LAUNCH__, __LOCKIN_MOTION_ROUTES__, __LOCKIN_MOTION_SHOWCASE__ */
export const MOTION_PREVIEW = typeof __LOCKIN_MOTION_PREVIEW__ !== "undefined" && __LOCKIN_MOTION_PREVIEW__;
export const MOTION_LAUNCH = MOTION_PREVIEW && typeof __LOCKIN_MOTION_LAUNCH__ !== "undefined" && __LOCKIN_MOTION_LAUNCH__;
export const MOTION_ROUTES = MOTION_PREVIEW && typeof __LOCKIN_MOTION_ROUTES__ !== "undefined" && __LOCKIN_MOTION_ROUTES__;
export const MOTION_SHOWCASE = MOTION_PREVIEW && typeof __LOCKIN_MOTION_SHOWCASE__ !== "undefined" && __LOCKIN_MOTION_SHOWCASE__;
export const MOTION_KEY = "lockin.motion.preference.v1";
export const MOTION_PREFS = Object.freeze(["auto", "full", "light", "reduced"]);
export const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
export const MOTION_CHANGE = "lockin:motion-policy";

export function motionPreference(value) {
  return MOTION_PREFS.includes(value) ? value : "auto";
}

export function effectiveMotion(value, systemReduced) {
  if (systemReduced || value === "reduced") return "reduced";
  return value === "light" ? "light" : "full";
}

export function readMotionPreference() {
  try {
    return motionPreference(window.localStorage.getItem(MOTION_KEY));
  } catch {
    return "auto";
  }
}

export function storeMotionPreference(value) {
  try {
    window.localStorage.setItem(MOTION_KEY, value);
  } catch {
    // The choice still applies during this session.
  }
}

export function prefersSystemReduction() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(REDUCED_QUERY).matches);
}

export function currentMotion() {
  if (prefersSystemReduction()) return "reduced";
  return typeof document === "undefined" ? "full" : document.documentElement.dataset.lockinMotion || "full";
}

export const motionTokens = Object.freeze({
  enter: 220,
  exit: 150,
  shared: 280,
  panelEnter: 240,
  panelExit: 170,
  light: 120,
  stagger: 28,
  groupLimit: 4,
  displacement: 16,
  ease: "cubic-bezier(.22,1,.36,1)",
  functional: Object.freeze({ type: "spring", stiffness: 380, damping: 36, mass: .8 }),
  expressive: Object.freeze({ type: "spring", stiffness: 310, damping: 23, mass: .75 })
});

/** The route list excludes sheets, the reader and every administrative surface. */
export function motionRoute(path) {
  return /^(?:\/|\/dashboard\/?|\/materials\/?|\/materials\/catalog\/[^/]+\/?)$/.test(path)
    && path.replace(/\/$/, "") !== "/materials/catalog";
}

export function routeDirection({ action, index, previous, rtl }) {
  const logical = action === "PUSH" ? 1
    : action === "POP" && Number.isInteger(index) && Number.isInteger(previous)
      ? Math.sign(index - previous) : 0;
  return rtl && logical !== 0 ? -logical : logical;
}
