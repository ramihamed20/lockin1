/* global __LOCKIN_MOTION_PREVIEW__, __LOCKIN_MOTION_LAUNCH__, __LOCKIN_MOTION_ROUTES__, __LOCKIN_MOTION_SHOWCASE__ */
// Full Motion is the single fixed product motion mode across all supported builds.
// Only OS-level `prefers-reduced-motion: reduce` acts as an accessibility exception.
export const MOTION_ENABLED = typeof __LOCKIN_MOTION_PREVIEW__ === "undefined" ? true : Boolean(__LOCKIN_MOTION_PREVIEW__);
export const MOTION_PREVIEW = MOTION_ENABLED;
export const MOTION_LAUNCH = MOTION_ENABLED && (typeof __LOCKIN_MOTION_LAUNCH__ === "undefined" ? true : Boolean(__LOCKIN_MOTION_LAUNCH__));
export const MOTION_ROUTES = MOTION_ENABLED && (typeof __LOCKIN_MOTION_ROUTES__ === "undefined" ? true : Boolean(__LOCKIN_MOTION_ROUTES__));
export const MOTION_SHOWCASE = typeof __LOCKIN_MOTION_SHOWCASE__ !== "undefined" && Boolean(__LOCKIN_MOTION_SHOWCASE__);
export const MOTION_PREFS = Object.freeze(["full"]);
export const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
export const MOTION_CHANGE = "lockin:motion-policy";

export function motionPreference(_value) {
  // Legacy persisted values cannot downgrade the product motion system.
  return "full";
}

export function effectiveMotion(_value, systemReduced) {
  return systemReduced ? "reduced" : "full";
}

/** @type {MediaQueryList | null} */
let reducedMotionMedia = null;

/**
 * Returns a module-rooted MediaQueryList singleton for `(prefers-reduced-motion: reduce)`.
 * Keeping a strong module reference prevents Chromium from garbage-collecting
 * the MediaQueryList and silently dropping live OS accessibility `change` events.
 */
export function getReducedMotionMedia() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  if (!reducedMotionMedia) reducedMotionMedia = window.matchMedia(REDUCED_QUERY);
  return reducedMotionMedia;
}

export function prefersSystemReduction() {
  return Boolean(getReducedMotionMedia()?.matches);
}

export function currentMotion() {
  if (prefersSystemReduction()) return "reduced";
  return "full";
}

export const motionTokens = Object.freeze({
  press: 85,
  release: 185,
  micro: 150,
  control: 185,
  enter: 220,
  exit: 150,
  popoverEnter: 210,
  popoverExit: 150,
  shared: 280,
  tab: 260,
  panelEnter: 260,
  panelExit: 175,
  sheet: 300,
  route: 250,
  feedback: 220,
  celebration: 360,
  stagger: 28,
  groupLimit: 4,
  displacement: 14,
  ease: "cubic-bezier(0.22, 1, 0.36, 1)",
  easeOut: "cubic-bezier(0.22, 1, 0.36, 1)",
  easeIn: "cubic-bezier(0.4, 0, 1, 1)",
  easeSheet: "cubic-bezier(0.32, 0.72, 0, 1)",
  easeSpring: "cubic-bezier(0.28, 1.12, 0.48, 1)",
  functional: Object.freeze({ type: "spring", stiffness: 380, damping: 36, mass: 0.8 }),
  snappy: Object.freeze({ type: "spring", stiffness: 460, damping: 38, mass: 0.72 }),
  sheetSpring: Object.freeze({ type: "spring", stiffness: 340, damping: 34, mass: 0.85 }),
  expressive: Object.freeze({ type: "spring", stiffness: 310, damping: 23, mass: 0.75 })
});

/**
 * Protected reader and canvas workspaces where route-level transforms must
 * never move the document container, PDF canvas, annotation layer, or pointer
 * coordinate mapping.
 */
export function isProtectedWorkspaceRoute(path) {
  const normalized = String(path || "").replace(/\/+$/, "") || "/";
  return (
    /\/workspace$/.test(normalized)
    || /^\/paper-workspace$/.test(normalized)
    || /^\/materials\/catalog\/[^/]+\/sheets\/[^/]+\/summary$/.test(normalized)
    || /^\/focus(?:\/|$)/.test(normalized)
    || /^\/motion-showcase$/.test(normalized)
  );
}

/** All non-workspace student and administrative routes participate in directional Motion 5 transitions. */
export function motionRoute(path) {
  if (!path || typeof path !== "string") return false;
  return !isProtectedWorkspaceRoute(path);
}

export function isMaterialSheetsRoute(path) {
  return /^\/materials\/catalog\/[^/]+\/?$/.test(path);
}

/** Non-workspace materials and sheets directory routes use Motion 6 pop-in/fade-out only. */
export function isMaterialCatalogRoute(path) {
  const normalized = String(path || "").replace(/\/+$/, "") || "/";
  if (isProtectedWorkspaceRoute(normalized)) return false;
  return normalized === "/materials" || normalized.startsWith("/materials/");
}

export function routeDirection({ action, index, previous, rtl }) {
  const logical = action === "PUSH" ? 1
    : action === "POP" && Number.isInteger(index) && Number.isInteger(previous)
      ? Math.sign(index - previous) : 0;
  return rtl && logical !== 0 ? -logical : logical;
}
