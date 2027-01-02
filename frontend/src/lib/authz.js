import { PRODUCT_ROLES } from "../api/contracts.js";

const CURRENT_AUTHENTICATED_ROUTES = new Set([
  "/",
  "/dashboard",
  "/my-group",
  "/study-plan",
  "/materials",
  "/paper-workspace",
  "/materials/summaries",
  "/search",
  "/questions",
  "/review",
  "/community",
  "/ranked",
  "/bookmarks",
  "/store",
  "/themes",
  "/progress",
  "/memory",
  "/bundles",
  "/analysis",
  "/weekly-summary",
  "/progression",
  "/achievements",
  "/notifications",
  "/profile",
  "/security",
  "/subscription",
  "/settings"
]);

export const AUTOMATION_CAPABILITIES = [
  "content.view", "users.view", "subscriptions.view", "payments.view",
  "notifications.view", "moderation.view", "analytics.view", "system_health.view"
];

export const ROUTE_ACCESS_CONFIG = Object.freeze([
  ...(import.meta.env?.VITE_WALLET_PILOT === "true" ? [{ path: "/operations/admin/wallet-finance", capability: "payments.view", exact: true }] : []),
  { path: "/operations/admin/content", capability: "content.view" },
  { path: "/operations/admin/automation", capabilities: AUTOMATION_CAPABILITIES },
  { path: "/operations/admin/questions", capability: "assessments.view" },
  { path: "/operations/admin/written", capability: "assessments.view" },
  { path: "/operations/admin/study-plan", capability: "study_plan.view" },
  { path: "/operations/admin/knowledge-graph", capability: "content.view" },
  { path: "/operations/admin/content-quality", capability: "content.view" },
  { path: "/operations/admin/decision-engine", capability: "content.view" },
  { path: "/operations/admin/ai-management", capability: "content.view" },
  { path: "/operations/admin/public-site", capability: "content.manage" },
  { path: "/operations/admin/overview", capability: "overview.view" },
  { path: "/operations/admin/analytics", capability: "analytics.view" },
  { path: "/operations/admin/users", capability: "users.view" },
  { path: "/operations/admin/purchases", capability: "payments.view" },
  { path: "/operations/admin/subscriptions", capability: "subscriptions.view" },
  { path: "/operations/admin/free-access", capability: "subscriptions.view" },
  { path: "/operations/admin/quality", capability: "content.view" },
  { path: "/operations/admin/notifications", capability: "notifications.view" },
  { path: "/operations/admin/feedback", capability: "moderation.view" },
  { path: "/operations/admin/reports", capability: "moderation.view" },
  { path: "/operations/admin/audit", capability: "audit.view" },
  { path: "/operations/admin/exports", capability: "reports.export" },
  { path: "/operations/admin/roles", capability: "operational_roles.manage" },
  { path: "/operations/admin/system", capability: "system_health.view" },
  { path: "/operations/admin/settings", capability: "configuration.view" },
  { path: "/operations/admin", capability: "overview.view" },
  { path: "/operations/configuration", capability: "configuration.view" },
  { path: "/operations/system-health", capability: "system_health.view" },
  { path: "/operations/analytics", capability: "analytics.view" },
  { path: "/operations/reports", capability: "reports.export" },
  { path: "/operations/actions", capability: "operational_actions.execute" },
  { path: "/operations/content", capability: "content.view" },
  { path: "/operations/support", capability: "users.view" },
  { path: "/operations/users", capability: "users.view" },
  { path: "/operations/audit", capability: "audit.view" },
  { path: "/operations", capability: "overview.view", exact: true },
  { path: "/admin", productRole: PRODUCT_ROLES.ADMINISTRATOR },
  { path: "/creator", capability: "content.view" },
  { path: "/moderation", productRoles: [PRODUCT_ROLES.MODERATOR, PRODUCT_ROLES.ADMINISTRATOR], capabilities: ["moderation.view"] }
]);

function routePath(path) {
  return typeof path === "string" ? path.split("?")[0] : "";
}

function routeMatches(config, path) {
  return config.exact ? path === config.path : path === config.path || path.startsWith(config.path + "/");
}

function sessionUser(value) {
  if (!value || typeof value !== "object") return null;
  return value.user && typeof value.user === "object" ? value.user : value;
}

export function hasProductRole(userOrSession, role) {
  const user = sessionUser(userOrSession);
  return Boolean(
    user &&
      Object.values(PRODUCT_ROLES).includes(role) &&
      Array.isArray(user.roles) &&
      user.roles.includes(role)
  );
}

export function hasOperationalCapability(operationsSession, capability) {
  return Boolean(
    operationsSession &&
      typeof operationsSession === "object" &&
      typeof capability === "string" &&
      Array.isArray(operationsSession.capabilities) &&
      operationsSession.capabilities.includes(capability)
  );
}

/**
 * Returns false for unknown routes and unknown or missing permission values.
 * @param {unknown} userOrSession
 * @param {string} path
 * @param {unknown} [operationsSession]
 */
export function canAccessRoute(userOrSession, path, operationsSession) {
  const currentPath = routePath(path);
  const user = sessionUser(userOrSession);
  if (!user || !user.id) return false;

  if (currentPath === "/operations/admin/wallet-finance" && import.meta.env?.VITE_WALLET_PILOT !== "true") return false;
  const configuredRoute = ROUTE_ACCESS_CONFIG.find((config) => routeMatches(config, currentPath));
  if (configuredRoute) {
    if (configuredRoute.productRole && hasProductRole(user, configuredRoute.productRole)) return true;
    if (Array.isArray(configuredRoute.productRoles) && configuredRoute.productRoles.some((role) => hasProductRole(user, role))) return true;
    if (Array.isArray(configuredRoute.capabilities) && configuredRoute.capabilities.some((capability) => hasOperationalCapability(operationsSession, capability))) return true;
    if (configuredRoute.capability && hasOperationalCapability(operationsSession, configuredRoute.capability)) return true;
    return false;
  }

  if (currentPath === "/wallet") return import.meta.env?.VITE_WALLET_PILOT === "true";
  if (CURRENT_AUTHENTICATED_ROUTES.has(currentPath)) return true;
  return (
    // Every student-facing view of one catalog sheet: the sheet itself, its
    // Sheet Summary, and its Focus workspace. Django still authorises the PDF
    // behind each of them.
    /^\/materials\/extra\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/workspace$/i.test(currentPath) ||
    /^\/materials\/catalog\/[^/]+(?:\/sheets\/[^/]+(?:\/(?:workspace|summary))?)?$/.test(currentPath) ||
    // The student's own sheets in a subject, and one of them in Focus. Django
    // only ever returns the signed-in student's own sheets.
    /^\/materials\/catalog\/[^/]+\/mine(?:\/[0-9a-f-]{36}\/workspace)?$/.test(currentPath) ||
    // A whiteboard tab of the Focus workspace; its pages stay on this device.
    /^\/whiteboards\/[^/]+\/workspace$/.test(currentPath) ||
    // This client-side route guard only establishes authentication. Django's
    // Focus API remains the authority for Lock In entitlement decisions.
    /^\/lock-in(?:\/[^/]+)?$/.test(currentPath) ||
    /^\/review\/(?:daily|bank(?:\/[^/]+)?|weekly|source\/[0-9a-f-]{36}|biweekly\/[^/]+(?:\/test)?)$/.test(currentPath) ||
    /^\/analysis\/[^/]+$/.test(currentPath) ||
    /^\/bundles\/[^/]+$/.test(currentPath) ||
    /^\/questions\/(?:quizzes|attempts|results)\/[^/]+$/.test(currentPath) ||
    // A question source, one of its subjects, and one of that subject's
    // sheets. Django still decides which sheets and questions the reader
    // may actually receive.
    /^\/questions\/categories\/[^/]+(?:\/subjects\/[^/]+(?:\/sheets\/[^/]+)?)?$/.test(currentPath) ||
    /^\/community\/(?:discussions|spaces|reports)\/[^/]+$/.test(currentPath) ||
    /^\/community\/context\/(?:lesson|learning_object|question|quiz)\/[^/]+$/.test(currentPath)
  );
}
