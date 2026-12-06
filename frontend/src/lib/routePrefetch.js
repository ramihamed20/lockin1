/**
 * Selective, intent-based route chunk prefetching.
 *
 * Replaces global idle-time prefetching of all sidebar routes, which saturated
 * slow mobile links and triggered dozens of extra JS/CSS requests during cold
 * boot. Instead, a route chunk is warmed only when the user shows navigation
 * intent (pointer hover or keyboard focus) AND the device/network is not
 * constrained (respects Save-Data, 2G/3G, low downlink, and low device memory).
 */

const prefetchedPaths = new Set();

/** @type {Array<[string, () => Promise<unknown>]>} */
const ROUTE_LOADERS = [
  ["/dashboard", () => import("../pages/Dashboard.jsx")],
  ["/materials", () => import("../pages/Materials.jsx")],
  ["/questions", () => import("../pages/Questions.jsx")],
  ["/review", () => import("../pages/Review.jsx")],
  ["/progress", () => import("../pages/Progress.jsx")],
  ["/notifications", () => import("../pages/Notifications.jsx")],
  ["/settings", () => import("../pages/Settings.jsx")],
  ["/subscription", () => import("../pages/Subscription.jsx")],
  ["/store", () => import("../pages/Store.jsx")],
  ["/bookmarks", () => import("../pages/Bookmarks.jsx")],
  ["/profile", () => import("../pages/Profile.jsx")]
];

import { classifyPerformanceProfile, isPageHidden, PERFORMANCE_PROFILES, readBrowserSignals } from "./adaptivePerformance.js";

/**
 * Returns true only when the Adaptive Performance Engine allows route prefetching
 * (online, visible tab, not on Save-Data, slow cellular links, or low-RAM devices).
 */
export function canPrefetchOnConnection() {
  if (typeof navigator === "undefined") return false;
  if (navigator.onLine === false || isPageHidden()) return false;
  return classifyPerformanceProfile(readBrowserSignals()) !== PERFORMANCE_PROFILES.CONSTRAINED;
}

/**
 * Warm the JS/CSS chunk for a single navigation target when intent is detected.
 * @param {string} pathname
 */
export function prefetchRouteOnIntent(pathname) {
  if (!pathname || !canPrefetchOnConnection()) return;
  const normalized = pathname === "/" ? "/dashboard" : pathname.split("?")[0];
  const entry = ROUTE_LOADERS.find(([prefix]) => normalized === prefix || normalized.startsWith(`${prefix}/`));
  if (!entry) return;
  const [key, loader] = entry;
  if (prefetchedPaths.has(key)) return;
  prefetchedPaths.add(key);
  loader().catch(() => {
    // Allow a later retry if a transient network glitch aborted the warm-up.
    prefetchedPaths.delete(key);
  });
}

export const __testing = {
  reset() {
    prefetchedPaths.clear();
  }
};
