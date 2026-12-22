// Lightweight pre-login route helpers kept out of the WebAuthn chunk so the app shell stays small.
const POST_AUTH_ROUTE_KEY = "lockin.postAuthRoute";
const AUTH_MODES_BY_PATH = Object.freeze({
  "/login": "login",
  "/signup": "signup",
  "/register": "signup",
  "/forgot-password": "forgot"
});

export function authModeFromPath(pathname) {
  return AUTH_MODES_BY_PATH[String(pathname || "").toLowerCase()] || "";
}

export function isSafePostAuthRoute(route) {
  if (typeof route !== "string" || !route.startsWith("/") || route.startsWith("//")) return false;
  if (/^\/(login|signup|register|forgot-password|reset-password|confirm-email|terms|privacy|refunds|support)(?:\/|\?|$)/i.test(route)) {
    return false;
  }
  return route !== "/";
}

export function rememberPostAuthRoute(route) {
  if (!isSafePostAuthRoute(route)) return;
  try {
    window.sessionStorage.setItem(POST_AUTH_ROUTE_KEY, route);
  } catch { /* ignore storage errors */ }
}

export function consumePostAuthRoute() {
  try {
    const saved = window.sessionStorage.getItem(POST_AUTH_ROUTE_KEY) || "";
    window.sessionStorage.removeItem(POST_AUTH_ROUTE_KEY);
    return isSafePostAuthRoute(saved) ? saved : "";
  } catch {
    return "";
  }
}
