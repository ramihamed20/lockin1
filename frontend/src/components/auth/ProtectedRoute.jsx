import { Suspense, useCallback, useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { canAccessRoute } from "../../lib/authz.js";
import { useSubscriptionSession } from "../../lib/SubscriptionSessionContext.jsx";
import { FullScreenState } from "../shared/index.jsx";
import { isDefinitelyOffline, subscribeConnection } from "../../lib/connectionState.js";
import { lazyWithRecovery } from "../../lib/lazyWithRecovery.js";

const LazyLoadingPanel = lazyWithRecovery(() => import("../ui/index.jsx").then((m) => ({ default: m.LoadingPanel })));
function LoadingPanel() {
  return <Suspense fallback={null}><LazyLoadingPanel /></Suspense>;
}
const ForbiddenState = lazyWithRecovery(() => import("../shared/ForbiddenState.jsx").then((m) => ({ default: m.ForbiddenState })));
const ExpiredAccess = lazyWithRecovery(() => import("../subscription/ExpiredAccess.jsx").then((m) => ({ default: m.ExpiredAccess })));
const OfflineExpiredScreen = lazyWithRecovery(() => import("../../offline/OfflineExpiredScreen.jsx"));

const SUBSCRIPTION_PROTECTED_PATHS = [
  "/dashboard", "/study-plan", "/materials", "/materials/summaries", "/paper-workspace", "/lock-in", "/search",
  "/questions", "/review", "/bookmarks", "/progress", "/progression",
  "/achievements", "/whiteboards"
];

function requiresSubscription(pathname, search) {
  if (/^\/materials\/extra\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/workspace$/i.test(pathname)) return false;
  if ((pathname === "/questions" || pathname === "/materials") && new URLSearchParams(search).has("curriculum")) return false;
  if (pathname === "/") return true;
  return SUBSCRIPTION_PROTECTED_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

const MAX_TIMER_DELAY = 2_147_000_000;

function sameOfflineState(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Boolean(a.available) === Boolean(b.available)
    && (a.reason || "") === (b.reason || "")
    && (a.claims?.exp || 0) === (b.claims?.exp || 0)
  );
}

export function ProtectedRoute({ user, loading = false, operationsSession = null, operationsSessionPending = false }) {
  const location = useLocation();
  const subscriptionSession = useSubscriptionSession();
  const subscriptionRequired = requiresSubscription(location.pathname, location.search);
  const [offlineState, setOfflineState] = useState(null);
  const [checking, setChecking] = useState(false);
  // Only a definitive loss of connection switches to the offline lease. A
  // single failed request ("reconnecting") must never replace the open route:
  // that unmounted the reader mid-stroke and mid-quiz.
  const [online, setOnline] = useState(() => !isDefinitelyOffline());
  // The lease is read continuously, online too, so going offline never shows
  // a loading state that would unmount the page while the check runs.
  const commitOfflineState = useCallback((next) => {
    setOfflineState((current) => (sameOfflineState(current, next) ? current : next));
  }, []);
  const checkOfflineLease = useCallback(() => {
    if (!user?.id) { commitOfflineState(null); return; }
    void import("../../offline/lease.js")
      .then(({ offlineAccessStatus }) => offlineAccessStatus(user.id))
      .then(commitOfflineState)
      .catch(() => commitOfflineState({ available: false }));
  }, [commitOfflineState, user?.id]);
  useEffect(() => {
    checkOfflineLease();
    const handleConnection = () => { setOnline(!isDefinitelyOffline()); checkOfflineLease(); };
    const handleVisibility = () => { if (document.visibilityState === "visible") checkOfflineLease(); };
    const pollIfVisible = () => { if (document.visibilityState !== "hidden") checkOfflineLease(); };
    const timer = window.setInterval(pollIfVisible, 30_000);
    window.addEventListener("online", handleConnection);
    window.addEventListener("offline", handleConnection);
    window.addEventListener("pageshow", checkOfflineLease);
    document.addEventListener("visibilitychange", handleVisibility);
    const unsubscribe = subscribeConnection(handleConnection);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", handleConnection);
      window.removeEventListener("offline", handleConnection);
      window.removeEventListener("pageshow", checkOfflineLease);
      document.removeEventListener("visibilitychange", handleVisibility);
      unsubscribe();
    };
  }, [checkOfflineLease]);
  // Every navigation, including a deep link or a history step back into a
  // previously opened page, re-checks the lease before protected content shows.
  useEffect(() => { checkOfflineLease(); }, [checkOfflineLease, location.pathname]);
  // Lock at the moment the lease ends rather than at the next poll. Clamp to
  // the 32-bit timer ceiling so long leases never overflow into a 1ms loop.
  const leaseExpiry = offlineState?.available ? offlineState.claims?.exp : 0;
  useEffect(() => {
    if (!leaseExpiry) return undefined;
    let timer = 0;
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      const remaining = leaseExpiry * 1000 - Date.now() + 50;
      if (remaining <= 0) {
        checkOfflineLease();
        return;
      }
      timer = window.setTimeout(schedule, Math.min(remaining, MAX_TIMER_DELAY));
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [checkOfflineLease, leaseExpiry]);

  if (loading) return <FullScreenState message="Opening your study room..." />;
  if (!user) return <Navigate to="/" replace state={{ from: location }} />;
  if (!canAccessRoute(user, location.pathname, operationsSession)) {
    // Capabilities arrive after the user on a restored session. Until they
    // do, a capability route is undecided, not forbidden.
    if (operationsSessionPending) return <LoadingPanel />;
    return <Suspense fallback={<LoadingPanel />}><ForbiddenState /></Suspense>;
  }
  if (subscriptionRequired && !online && !offlineState) return <LoadingPanel />;
  if (subscriptionRequired && !online && offlineState && !offlineState.available) {
    return (
      <Suspense fallback={<LoadingPanel />}>
        <OfflineExpiredScreen reason={offlineState.reason} checking={checking} onCheck={() => {
          setChecking(true);
          void import("../../offline/coordinator.js")
            .then(({ synchronizeOffline }) => synchronizeOffline(user.id))
            .then(() => { setOnline(!isDefinitelyOffline()); checkOfflineLease(); void subscriptionSession.refresh({ blocking: false }); })
            .catch(checkOfflineLease)
            .finally(() => setChecking(false));
        }} />
      </Suspense>
    );
  }
  if (subscriptionRequired && !online && offlineState?.available) return <Outlet />;
  // Access is enforced by Django on every protected request. Do not replace a
  // restored route with a full-screen gate while its local access snapshot is
  // silently being refreshed; if the server says access is unavailable, the
  // normal expired-access state renders immediately afterward.
  if (subscriptionRequired && !subscriptionSession.ready && subscriptionSession.error) {
    return <FullScreenState message={subscriptionSession.error || "Checking your Lock-in access…"} actionLabel={subscriptionSession.error ? "Try again" : ""} onAction={subscriptionSession.error ? subscriptionSession.refresh : null} />;
  }
  if (subscriptionRequired && subscriptionSession.ready && !subscriptionSession.canAccessNow()) {
    return <Suspense fallback={<LoadingPanel />}><ExpiredAccess /></Suspense>;
  }
  // Question-only subscribers arrive at a usable bank rather than landing in
  // premium PDF/workspace screens that the server correctly refuses.
  const questionsOnly = subscriptionSession.subscription?.plan_code?.startsWith("tripoli_y2_questions_");
  const hasFullContentGrant = subscriptionSession.entitlements?.some((grant) => (
    grant.code === "content.premium"
  ));
  if (questionsOnly && !hasFullContentGrant && !subscriptionSession.accessExempt && subscriptionRequired
      && !["/questions", "/review"].some((path) => location.pathname === path || location.pathname.startsWith(`${path}/`))) {
    return <Navigate to="/questions" replace />;
  }
  // Question-only subscribers arrive at a usable bank rather than landing in
  // premium PDF/workspace screens that the server correctly refuses.
  const questionsOnly = subscriptionSession.subscription?.plan_code?.startsWith("tripoli_y2_questions_");
  const hasFullContentGrant = subscriptionSession.entitlements?.some((grant) => (
    grant.code === "content.premium"
  ));
  if (questionsOnly && !hasFullContentGrant && !subscriptionSession.accessExempt && requiresSubscription(location.pathname)
      && !["/questions", "/review"].some((path) => location.pathname === path || location.pathname.startsWith(`${path}/`))) {
    return <Navigate to="/questions" replace />;
  }

  return <Outlet />;
}
