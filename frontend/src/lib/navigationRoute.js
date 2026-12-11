import { isFeatureComingSoon } from "./featureAvailability.js";

// One route inventory for the rail, bottom bar, expanded drawer and the
// Motion 6 transition policy. Only the module chosen by the user is warmed;
// never download every heavy route at startup or issue speculative API calls.
/** @type {Record<string, () => Promise<unknown>>} */
const loaders = {
  "/": () => import("../pages/Dashboard.jsx"),
  "/dashboard": () => import("../pages/Dashboard.jsx"),
  "/materials": () => import("../pages/Materials.jsx"),
  "/materials/summaries": () => import("../pages/MySummaries.jsx"),
  "/questions": () => import("../pages/Questions.jsx"),
  "/review": () => import("../pages/Review.jsx"),
  "/bookmarks": () => import("../pages/Bookmarks.jsx"),
  "/progress": () => import("../pages/Progress.jsx"),
  "/progression": () => import("../pages/Progress.jsx"),
  "/store": () => import("../pages/Store.jsx"),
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
  "/my-group": () => import("../pages/MyGroup.jsx")
};

function normalize(path) {
  return String(path || "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
}

export function isAdminNavigationRoute(path) {
  return /^\/(admin|operations)(?:\/|$)/.test(normalize(path));
}

export function isUnifiedNavigationRoute(path) {
  const key = normalize(path);
  return Object.hasOwn(loaders, key);
}

const warmed = new Map();

/** Start a route's existing dynamic import on navigation intent, without
 * delaying the click, remounting the page or bypassing access checks. */
export function warmNavigationRoute(path) {
  const key = isAdminNavigationRoute(path) ? "/operations" : normalize(path);
  const load = key === "/operations" ? () => import("../pages/OperationsAdmin.jsx") : Object.hasOwn(loaders, key) ? loaders[key] : null;
  if (!load || warmed.has(key)) return;
  const pending = load().catch(() => {
    // A failed speculative fetch must not stop the normal lazy loader from
    // trying again or using its stale-build recovery UI.
    warmed.delete(key);
  });
  warmed.set(key, pending);
}
