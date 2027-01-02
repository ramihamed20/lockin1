import { translate } from "./i18n.js";

// Keep the ordered prefix rules compact: this metadata is in the initial bundle.
const exactRoutes = {
  "/": "dashboard",
  "/dashboard": "dashboard",
  "/my-group": "myGroup",
  "/study-plan": "studyPlan",
  "/materials": "materials",
  "/materials/catalog": "notFound",
  "/paper-workspace": "paperWorkspace",
  "/lock-in": "lockIn"
};
const prefixRoutes = [
  ["/materials/catalog/", "material"],
  ["/lock-in/", "lockIn"],
  ["/search", "search"],
  ["/questions/results", "assessmentResult"],
  ["/questions/attempts", "assessment"],
  ["/questions/quizzes", "assessment"],
  ["/questions", "questions"],
  ["/review", "review"],
  ["/community/discussions", "discussion"],
  ["/community", "community"],
  ["/ranked", "ranked"],
  ["/bookmarks", "bookmarks"],
  ["/progress", "progress"],
  ["/memory", "memory"],
  ["/bundles", "memory"],
  ["/analysis", "analysis"],
  ["/achievements", "achievements"],
  ["/notifications", "notifications"],
  ["/store", "store"],
  ["/themes", "themes"],
  ["/profile", "profile"],
  ["/settings", "settings"],
  ["/security", "security"],
  ["/subscription", "subscription"],
  ["/moderation", "moderation"],
  ["/operations", "operations"],
  ["/admin", "operations"],
  ["/creator", "creator"]
];

function routeKey(path) {
  if (path === "/weekly-summary") return "weekly.title";
  if (path === "/materials/summaries") return "summary.mine";
  if (path.endsWith("/workspace") && (path.startsWith("/materials/catalog/") || path.startsWith("/whiteboards/"))) return "route.focus";
  if (path === "/wallet" && import.meta.env?.VITE_WALLET_PILOT === "true") return "route.wallet";
  const name = Object.hasOwn(exactRoutes, path) ? exactRoutes[path] : prefixRoutes.find(([prefix]) => path.startsWith(prefix))?.[1];
  return "route." + (name || "notFound");
}

export function routeMetadata(pathname, t = (key) => key) {
  const key = routeKey(pathname);
  const label = t(key);
  return {
    key,
    shellLabel: label,
    documentTitle: `${label} — Lock-in`,
    h1: label,
    breadcrumbLabel: label
  };
}

/**
 * The browser tab's name. A page that passes the route's own English name
 * (most pages do) gets the route name in the reader's language, as its
 * visible heading already does; any other title is shown as given.
 * @param {string} title
 * @param {string} pathname
 * @param {(key: string) => string} t
 */
export function pageDocumentTitle(title, pathname, t) {
  const metadata = routeMetadata(pathname, t);
  if (!title || title === metadata.h1) return metadata.documentTitle;
  if (title === routeMetadata(pathname, (key) => translate("en", key)).h1) return metadata.documentTitle;
  return `${title} — Lock-in`;
}
