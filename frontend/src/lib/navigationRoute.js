import { isProtectedWorkspaceRoute } from "./motionPolicy.js";
import { isFeatureComingSoon } from "./featureAvailability.js";

// The navigation controls and the router share these lazy module loads.
// The shell warms a single destination only after sustained intent.
/** @type {Record<string, () => Promise<unknown>>} */
const loaders = {
  "/": () => import("../pages/Dashboard.jsx"),
  "/dashboard": () => import("../pages/Dashboard.jsx"),
  "/materials": () => import("../pages/MaterialsDirectory.jsx"),
  "/materials/summaries": () => import("../pages/MySummaries.jsx"),
  "/questions": () => import("../pages/Questions.jsx"),
  "/review": () => import("../pages/Review.jsx"),
  "/bookmarks": () => import("../pages/Bookmarks.jsx"),
  "/progress": () => import("../pages/Progress.jsx"),
  "/progression": () => import("../pages/Progress.jsx"),
  "/store": () => import("../pages/Store.jsx"),
  "/themes": () => import("../pages/FreeThemes.jsx"),
  "/wallet": () => import("../pages/WalletPilot.jsx"),
  "/subscription": () => import("../pages/Subscription.jsx"),
  "/notifications": () => import("../pages/Notifications.jsx"),
  "/settings": () => import("../pages/Settings.jsx"),
  "/study-plan": () => import("../studyPlan/StudyPlanEntry.jsx"),
  "/paper-workspace": () => import("../pages/PaperWorkspace.jsx"),
  "/analysis": () => import("../pages/Biweekly.jsx"),
  "/achievements": () => import("../pages/Achievements.jsx"),
  "/ranked": () => import("../pages/Ranked.jsx"),
  "/community": () => import("../components/FeatureComingSoon.jsx"),
  "/lock-in": () => isFeatureComingSoon("lock-in") ? import("../components/FeatureComingSoon.jsx") : import("../pages/LockInEntry.jsx"),
  "/moderation": () => import("../pages/Moderation.jsx"),
  "/profile": () => import("../pages/Profile.jsx"),
  "/search": () => import("../pages/Search.jsx"),
  "/memory": () => import("../pages/LearningMemory.jsx"),
  "/my-group": () => import("../pages/MyGroup.jsx")
};

function normalize(path) {
  return String(path || "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
}

export function isAdminNavigationRoute(path) {
  return /^\/(admin|operations)(?:\/|$)/.test(normalize(path));
}

export function usesStudentRouteEntrance(path) {
  const key = normalize(path);
  if (isAdminNavigationRoute(key) || (/^\/lock-in(?:\/|$)/.test(key) && !isFeatureComingSoon("lock-in"))) return false;
  return key === "/paper-workspace" || !isProtectedWorkspaceRoute(key);
}

const modules = new Map();

export function loadNavigationRoute(path) {
  const key = isAdminNavigationRoute(path) ? "/operations" : normalize(path);
  const load = key === "/operations" ? () => import("../pages/OperationsAdmin.jsx") : loaders[key];
  if (!load) return Promise.reject(new Error("Unknown navigation module."));
  if (!modules.has(key)) {
    const pending = load().catch(error => {
      modules.delete(key);
      throw error;
    });
    modules.set(key, pending);
  }
  return modules.get(key);
}

let warming = null;

/** One speculative module at a time. This fetch never gates a navigation. */
export function warmNavigationRoute(path) {
  if (warming) return warming;
  warming = loadNavigationRoute(path).catch(() => undefined).finally(() => { warming = null; });
  return warming;
}
