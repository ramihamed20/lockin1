import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { authApi, isApiError, onUnauthorized } from "./lib/api.js";
import {
  autoThemeForDate,
  assetPath,
  normalizeThemeSettings,
  readLocalThemeSettings,
} from "./lib/utils.js";
import { hasOperationalCapability } from "./lib/authz.js";
import { MOTION_LAB } from "./components/motion-lab/labAvailability.js";
import { MOTION_SHOWCASE } from "./lib/motionPolicy.js";
import { appIconOptions } from "./lib/constants.js";
import { FullScreenState, StartupPending } from "./components/shared/index.jsx";
import { OFFLINE_PENDING_LOGOUT_KEY, bootFailureMessage, bootRetryDelayMs, shouldRetryBootAutomatically, takeEarlySessionCheck } from "./lib/sessionBootstrap.js";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { setSessionMarker } from "./api/client.js";
import { loadNavigationRoute } from "./lib/navigationRoute.js";
import { lazyWithRecovery } from "./lib/lazyWithRecovery.js";
import { browserReportsOffline, getConnectionSnapshot, isDefinitelyOffline, reportBrowserOffline, reportConnectionFailure, retryConnectionNow, subscribeConnection } from "./lib/connectionState.js";
import { useI18n } from "./components/I18nProvider.jsx";
import { NavigationDataProvider } from "./hooks/navigationData.js";
import { CURRENT_USER_KEY } from "./offline/sessionScope.js";
import {
  clearActiveAccountThemePointer,
  clearStoreThemeOverrides,
  readAccountThemeCache
} from "./lib/themes/storeThemeState.js";
import { isFeatureComingSoon } from "./lib/featureAvailability.js";

// --- Lazy-loaded conditional surfaces (kept out of the initial entry bundle) ---
const ConfirmDialog = lazyWithRecovery(() => import("./components/shared/ConfirmDialog.jsx").then((m) => ({ default: m.ConfirmDialog })));
const NotificationInboxProvider = lazyWithRecovery(() => import("./components/notifications/NotificationInboxProvider.jsx").then((m) => ({ default: m.NotificationInboxProvider })));
const MotionLab = MOTION_LAB ? lazyWithRecovery(() => import("./components/motion-lab/MotionLab.jsx")) : null;
const StarmoLivingLab = MOTION_LAB ? lazyWithRecovery(() => import("./components/starmo-lab/StarmoLivingLab.jsx")) : null;
const MotionShowcase = MOTION_SHOWCASE ? lazyWithRecovery(() => import("./components/motion/MotionShowcase.jsx")) : null;
const SubscriptionSessionProvider = lazyWithRecovery(() => import("./lib/SubscriptionSessionContext.jsx").then((m) => ({ default: m.SubscriptionSessionProvider })));
const Shell = lazyWithRecovery(() => import("./components/layout/index.jsx").then((m) => ({ default: m.Shell })));
const ProtectedRoute = lazyWithRecovery(() => import("./components/auth/ProtectedRoute.jsx").then((m) => ({ default: m.ProtectedRoute })));
const OfflineIndicator = lazyWithRecovery(() => import("./offline/OfflineIndicator.jsx"));
const AuthPage = lazyWithRecovery(() => import("./components/auth/AuthPage.jsx").then((m) => ({ default: m.AuthPage })));
const TokenActionPage = lazyWithRecovery(() => import("./components/auth/TokenActionPage.jsx").then((m) => ({ default: m.TokenActionPage })));
const QrApprovePage = lazyWithRecovery(() => import("./components/auth/QrApprovePage.jsx"));
const PublicInfoPage = lazyWithRecovery(() => import("./components/PublicInfoPage.jsx").then((m) => ({ default: m.PublicInfoPage })));
const PolicyNotice = lazyWithRecovery(() => import("./components/PolicyNotice.jsx").then((m) => ({ default: m.PolicyNotice })));
const WeeklyReadyToast = lazyWithRecovery(() => import("./components/biweekly/WeeklyReadyToast.jsx").then((m) => ({ default: m.WeeklyReadyToast })));
const WhatsNew = lazyWithRecovery(() => import("./components/WhatsNew.jsx").then((m) => ({ default: m.WhatsNew })));
const ReminderToast = lazyWithRecovery(() => import("./components/shared/ReminderToast.jsx").then((m) => ({ default: m.ReminderToast })));
const StudyTrackingFeedbackToast = lazyWithRecovery(() => import("./components/shared/StudyTrackingFeedbackToast.jsx").then((m) => ({ default: m.StudyTrackingFeedbackToast })));
const FeatureComingSoon = lazyWithRecovery(() => import("./components/FeatureComingSoon.jsx").then((m) => ({ default: m.FeatureComingSoon })));
const RouteLoadingBoundary = lazyWithRecovery(() => import("./components/ui/index.jsx").then((m) => ({ default: m.RouteLoadingBoundary })));
const NotFoundPage = lazyWithRecovery(() => import("./components/ui/index.jsx").then((m) => ({ default: m.NotFoundPage })));
function useAutoThemeBucket(enabled) {
  const [bucket, setBucket] = useState(() => autoThemeForDate(new Date()));
  useEffect(() => {
    if (!enabled) return undefined;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const next = autoThemeForDate(new Date());
      setBucket((current) => (current === next ? current : next));
    };
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled]);
  return bucket;
}

// --- Lazy-loaded pages ---
const StudyPlanEntry = lazyWithRecovery(() => loadNavigationRoute("/study-plan"));
const ReviewSource = lazyWithRecovery(() => import("./pages/ReviewSource.jsx"));
const Dashboard = lazyWithRecovery(() => loadNavigationRoute("/"));
const loadMaterialsPage = () => loadNavigationRoute("/materials");
const Materials = lazyWithRecovery(loadMaterialsPage);
const loadMaterialsDetail = () => import("./pages/Materials.jsx");
const CatalogMaterialSheets = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.CatalogMaterialSheets })));
const CatalogSheetStudy = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.CatalogSheetStudy })));
const PersonalSheetsPage = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.PersonalSheetsPage })));
const CatalogFocusWorkspace = lazyWithRecovery(() => import("./pages/CatalogFocusWorkspace.jsx"));
const WorkspaceKeepAlive = lazyWithRecovery(() => import("./workspace/catalog/WorkspaceKeepAlive.jsx").then((module) => ({ default: module.WorkspaceKeepAlive })));
const LockInMode = lazyWithRecovery(() => import("./pages/LockInEntry.jsx"));
const PaperWorkspace = lazyWithRecovery(() => loadNavigationRoute("/paper-workspace"));
const MySummariesPage = lazyWithRecovery(() => loadNavigationRoute("/materials/summaries"));
const MyGroup = lazyWithRecovery(() => loadNavigationRoute("/my-group"));
const Search = lazyWithRecovery(() => loadNavigationRoute("/search"));
const Questions = lazyWithRecovery(() => loadNavigationRoute("/questions"));
const QuestionCategory = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionCategory })));
const QuestionSubjectSheets = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionSubjectSheets })));
const QuestionSheetQuestions = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionSheetQuestions })));
const QuizDetail = lazyWithRecovery(() => import("./pages/QuizDetail.jsx"));
const Attempt = lazyWithRecovery(() => import("./pages/Attempt.jsx"));
const AssessmentResult = lazyWithRecovery(() => import("./pages/AssessmentResult.jsx"));
const Review = lazyWithRecovery(() => loadNavigationRoute("/review"));
const ReviewBank = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.ReviewBank })));
const SubjectReviewSession = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.SubjectReviewSession })));
const WeeklyRecall = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.WeeklyRecall })));
const Bookmarks = lazyWithRecovery(() => loadNavigationRoute("/bookmarks"));
const Progress = lazyWithRecovery(() => loadNavigationRoute("/progress"));
const LearningMemory = lazyWithRecovery(() => loadNavigationRoute("/memory"));
const PersonalBundleView = lazyWithRecovery(() => import("./pages/PersonalBundleView.jsx"));
const AnalysisPage = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.AnalysisPage })));
const BiweeklyDetail = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.BiweeklyDetail })));
const WeeklySummaryPage = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.WeeklySummaryPage })));
const BiweeklyTest = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.BiweeklyTest })));
const Ranked = lazyWithRecovery(() => loadNavigationRoute("/ranked"));
const Achievements = lazyWithRecovery(() => loadNavigationRoute("/achievements"));
const Notifications = lazyWithRecovery(() => loadNavigationRoute("/notifications"));
const Store = lazyWithRecovery(() => loadNavigationRoute("/store"));
const Profile = lazyWithRecovery(() => loadNavigationRoute("/profile"));
const Settings = lazyWithRecovery(() => loadNavigationRoute("/settings"));
const OperationsAdmin = lazyWithRecovery(() => loadNavigationRoute("/operations"));

const THEME_META_COLORS = {
  light: "#F4F5F7",
  day: "#F4F5F7",
  dawn: "#F3F1EC",
  sunset: "#F3ECEA",
  night: "#070B16"
};
const Subscription = lazyWithRecovery(() => loadNavigationRoute("/subscription"));
const WalletPilot = lazyWithRecovery(() => loadNavigationRoute("/wallet"));
const WelcomeOnboarding = lazyWithRecovery(() => import("./pages/WelcomeOnboarding.jsx"));
const Moderation = lazyWithRecovery(() => loadNavigationRoute("/moderation"));
const SESSION_USER_SNAPSHOT_KEY = "lock-in.session-user";
// How long a cold start waits for the session check before a device with a
// valid signed offline lease opens its downloaded work instead. A radio can
// report a connection while requests hang until their 30 second timeout.
const OFFLINE_BOOT_GRACE_MS = 4_000;

function readSessionUserSnapshot() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(SESSION_USER_SNAPSHOT_KEY) || "null");
    if (value && typeof value === "object" && typeof value.id === "string" && typeof value.email === "string") return value;
  } catch {
    // Session storage is optional and a malformed snapshot is never trusted.
  }
  return null;
}

function writeSessionUserSnapshot(user) {
  try {
    if (user) window.sessionStorage.setItem(SESSION_USER_SNAPSHOT_KEY, JSON.stringify(user));
    else window.sessionStorage.removeItem(SESSION_USER_SNAPSHOT_KEY);
  } catch {
    // The server session remains authoritative when storage is unavailable.
  }
}

function mergeRemoteThemeSettings(remoteSettings, currentSettings) {
  return normalizeThemeSettings({
    ...remoteSettings,
    // App icon selection is a device preference. The current profile endpoint
    // does not store it, so retain the locally selected icon across sign-in.
    appIcon: remoteSettings?.appIcon || currentSettings?.appIcon
  });
}

function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, setLocale, t } = useI18n();
  const [themeSettings, setThemeSettings] = useState(readLocalThemeSettings);
  const autoThemeBucket = useAutoThemeBucket(themeSettings.autoTheme);
  // If a browser recreates this document after a short background period, the
  // non-secret profile snapshot lets the existing route paint immediately.
  // The HttpOnly cookie is still checked in the background before any server
  // mutation is allowed; a missing/ended session clears this snapshot.
  const [user, setUser] = useState(readSessionUserSnapshot);
  const [verifiedNavigationId, setVerifiedNavigationId] = useState("");
  const userRef = useRef(user);
  userRef.current = user;
  const [operationsSession, setOperationsSession] = useState(null);
  // "Not loaded yet" and "no capabilities" are different answers. A restored
  // session paints routes before /operations/session returns, and treating the
  // first as the second flashed "Access unavailable" on every admin reload.
  const [operationsSessionPending, setOperationsSessionPending] = useState(true);
  const operationsRequestRef = useRef(0);
  const [booting, setBooting] = useState(() => !user);
  const [bootError, setBootError] = useState(null);
  const [bootRetrying, setBootRetrying] = useState(false);
  const [online, setOnline] = useState(() => !isDefinitelyOffline());
  const bootRetryAttemptsRef = useRef(0);
  const bootErrorRef = useRef(null);
  const bootingRef = useRef(true);
  const oauthSessionBootRef = useRef(new URLSearchParams(window.location.search).has("oauth"));
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [sessionNotice, setSessionNotice] = useState("");
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const loggingOutRef = useRef(false);
  const authenticatedRef = useRef(false);
  const sessionRevalidationRef = useRef(null);
  const resumedSessionRef = useRef(Boolean(user));
  const [storeCartCount, setStoreCartCount] = useState(0);
  const [lockBalance, setLockBalance] = useState(0);
  const [activeStoreTheme, setActiveStoreTheme] = useState(() => readAccountThemeCache(user?.id)?.activeTheme ?? null);
  const activeTheme = themeSettings.autoTheme
    ? autoThemeBucket
    : themeSettings.theme;

  useEffect(() => {
    const hasWebMcp =
      typeof document !== "undefined" &&
      (Boolean(Reflect.get(document, "modelContext")) ||
        (typeof navigator !== "undefined" && Boolean(Reflect.get(navigator, "modelContext"))));
    if (!hasWebMcp) return undefined;
    let cancelled = false;
    let cleanup = () => {};
    import("./lib/webmcp.js")
      .then(({ registerLockinWebMcpTools }) => {
        if (cancelled) return;
        cleanup = registerLockinWebMcpTools({
          isAuthenticated: Boolean(user?.id && verifiedNavigationId === user.id),
          navigate: (to) => navigate(to),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [navigate, user?.id, verifiedNavigationId]);
  const inLockInMode = !isFeatureComingSoon("lock-in") && (location.pathname === "/lock-in" || location.pathname.startsWith("/lock-in/"));
  const inFocusWorkspace = location.pathname.endsWith("/workspace") || location.pathname.endsWith("/summary");

  const clearOperationsSession = useCallback(() => {
    operationsRequestRef.current += 1;
    setOperationsSession(null);
    setOperationsSessionPending(false);
  }, []);

  const loadOperationsSession = useCallback(async () => {
    const requestId = operationsRequestRef.current + 1;
    operationsRequestRef.current = requestId;
    setOperationsSessionPending(true);
    try {
      const nextOperationsSession = await authApi.operationsSession();
      if (operationsRequestRef.current === requestId) {
        setOperationsSession(nextOperationsSession);
      }
      return nextOperationsSession;
    } catch {
      // Students and other non-operational users correctly receive 403. A
      // missing or failed capability response must never grant fallback access.
      if (operationsRequestRef.current === requestId) setOperationsSession(null);
      return null;
    } finally {
      if (operationsRequestRef.current === requestId) setOperationsSessionPending(false);
    }
  }, []);

  const pushAccount = useRef(user?.id || "");
  pushAccount.current = user?.id || "";
  const clearAuthenticatedUi = useCallback(() => {
    if (pushAccount.current) {
      const accountToForget = String(pushAccount.current);
      void import("./pwa/devicePush.js")
        .then(({ forgetPushAccount }) => forgetPushAccount(accountToForget))
        .catch(() => undefined);
    }
    // Lock In uses only a per-user return-route hint locally; authoritative
    // session data remains in Django. Never carry that hint into another user.
    try {
      Object.keys(window.sessionStorage)
        .filter((key) => key.startsWith("lock-in.return."))
        .forEach((key) => window.sessionStorage.removeItem(key));
    } catch { /* Storage may be unavailable in privacy-restricted browsers. */ }
    setSessionMarker(false);
    writeSessionUserSnapshot(null);
    void import("./lib/subscriptionSession.js").then(({ clearSubscriptionSnapshots }) => clearSubscriptionSnapshots()).catch(() => undefined);
    setVerifiedNavigationId("");
    setActiveStoreTheme(null);
    clearStoreThemeOverrides();
    clearActiveAccountThemePointer();
    setUser(null);
    clearOperationsSession();
  }, [clearOperationsSession]);

  useEffect(() => {
    writeSessionUserSnapshot(user);
  }, [user]);

  const [pendingQrToken, setPendingQrToken] = useState(() => {
    if (typeof window === "undefined") return "";
    if (window.location.pathname !== "/qr-login" && !window.location.hash.startsWith("#/qr-login")) return "";
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#\/?qr-login\??|^#/, ""));
    const queryParams = new URLSearchParams(window.location.search);
    const raw = (hashParams.get("t") || hashParams.get("token") || queryParams.get("t") || queryParams.get("token") || "").trim();
    return /^[A-Za-z0-9_-]{16,256}$/.test(raw) ? raw : "";
  });

  useEffect(() => {
    const isWindowQrPath = typeof window !== "undefined" && window.location.pathname === "/qr-login";
    const isRouterQrPath = location.pathname === "/qr-login";
    if (!isWindowQrPath && !isRouterQrPath) return;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#\/?qr-login\??|^#/, ""));
    const queryParams = new URLSearchParams(window.location.search || location.search);
    const raw = (hashParams.get("t") || hashParams.get("token") || queryParams.get("t") || queryParams.get("token") || "").trim();
    if (/^[A-Za-z0-9_-]{16,256}$/.test(raw)) {
      setPendingQrToken(raw);
    }
    if (isWindowQrPath || window.location.search || window.location.hash.includes("t=")) {
      window.history.replaceState(window.history.state, "", "/#/qr-login");
      navigate("/qr-login", { replace: true });
    }
  }, [location.hash, location.pathname, location.search, navigate]);

  const activeUserId = user?.id || "";
  const onboardingRequired = Boolean(user?.onboardingRequired);
  const welcomeRequired = Boolean(user?.welcomeRequired);

  useEffect(() => {
    if (!activeUserId || onboardingRequired || welcomeRequired) return undefined;
    let disposed = false;
    // App open, resume and focus are throttled inside the coordinator; a
    // regained connection or newly queued work always syncs.
    const sync = (force) => {
      if (!disposed && !browserReportsOffline() && document.visibilityState !== "hidden") {
        void import("./offline/coordinator.js")
          .then(({ synchronizeOffline }) => synchronizeOffline(activeUserId, undefined, { force, backgroundDownloads: true }))
          .catch(() => undefined);
      }
    };
    const resume = () => sync(false);
    const reconnect = () => sync(true);
    let queuedTimer = 0;
    const queued = () => {
      window.clearTimeout(queuedTimer);
      queuedTimer = window.setTimeout(() => sync(true), 2_000);
    };
    // Account cleanup finishes before the first download captures its owner.
    // Defer the initial background sync slightly so cold startup prioritizes
    // first paint and dashboard interactivity on low-end mobile devices.
    let initialSyncTimer = 0;
    let initialSyncIdle = 0;
    if (!browserReportsOffline() && userRef.current) {
      const snapshot = userRef.current;
      const runInitialSync = () => {
        if (disposed || browserReportsOffline()) return;
        void import("./offline/profile.js")
          .then(({ rememberOfflineUser }) => rememberOfflineUser(snapshot))
          .then(() => sync(true))
          .catch(() => undefined);
      };
      if (typeof window.requestIdleCallback === "function") {
        initialSyncIdle = window.requestIdleCallback(runInitialSync, { timeout: 1_500 });
      } else {
        initialSyncTimer = window.setTimeout(runInitialSync, 800);
      }
    }
    // Discover newly published sheets while visible; pause in background tabs.
    const contentTimer = window.setInterval(() => {
      if (!disposed && document.visibilityState !== "hidden" && !browserReportsOffline()) {
        void import("./offline/coordinator.js")
          .then(({ refreshAutomaticDownloads }) => refreshAutomaticDownloads(activeUserId))
          .catch(() => undefined);
      }
    }, 60_000);
    window.addEventListener("online", reconnect);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("lock-in:offline-queued", queued);
    const unsubscribe = subscribeConnection(({ status }) => { if (status === "connected") reconnect(); });
    return () => {
      disposed = true;
      unsubscribe();
      if (initialSyncIdle && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(initialSyncIdle);
      window.clearTimeout(initialSyncTimer);
      window.clearTimeout(queuedTimer);
      window.clearInterval(contentTimer);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("lock-in:offline-queued", queued);
    };
  }, [activeUserId, onboardingRequired, welcomeRequired]);

  const refreshActiveAccount = useCallback(async () => {
    try {
      const nextUser = await authApi.me();
      setVerifiedNavigationId(nextUser.id);
      setUser(nextUser);
      setThemeSettings((current) => mergeRemoteThemeSettings(nextUser.themeSettings, current));
      await loadOperationsSession();
      return nextUser;
    } catch (error) {
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        clearAuthenticatedUi();
        return null;
      }
      throw error;
    }
  }, [clearAuthenticatedUi, loadOperationsSession]);

  useEffect(() => {
    if (!activeUserId) {
      setActiveStoreTheme(null);
      clearStoreThemeOverrides();
      return undefined;
    }
    const cached = readAccountThemeCache(activeUserId);
    if (cached?.activeTheme?.source === "store") {
      setActiveStoreTheme(cached.activeTheme);
    } else {
      setActiveStoreTheme(null);
      clearStoreThemeOverrides();
    }
    if (!online || verifiedNavigationId !== activeUserId || onboardingRequired || welcomeRequired) return undefined;
    const controller = new AbortController();
    void import("./lib/themes/syncAccountStore.js")
      .then(({ syncAccountStore }) => syncAccountStore(activeUserId, cached, controller.signal, setActiveStoreTheme, setLockBalance))
      .catch(() => {});
    return () => controller.abort();
  }, [activeUserId, online, verifiedNavigationId, onboardingRequired, welcomeRequired]);

  useEffect(() => {
    let cancelled = false;
    if (activeStoreTheme?.source === "store") {
      void import("./lib/themes/storeThemeRuntime.js").then(({ applyStoreThemeToDocument }) => {
        if (!cancelled && userRef.current?.id === activeUserId) applyStoreThemeToDocument(activeStoreTheme);
      }).catch(() => {});
    } else {
      clearStoreThemeOverrides();
      document.documentElement.dataset.theme = activeTheme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_META_COLORS[activeTheme] || THEME_META_COLORS.night);
    }
    document.documentElement.dataset.character = themeSettings.character;
    document.documentElement.dataset.appIcon = themeSettings.appIcon;
    localStorage.setItem("lock-in.theme", activeTheme);
    localStorage.setItem("lock-in.theme.settings", JSON.stringify(themeSettings));
    return () => { cancelled = true; };
  }, [activeStoreTheme, activeTheme, themeSettings, activeUserId]);

  useEffect(() => {
    const selectedIcon = appIconOptions.find((option) => option.id === themeSettings.appIcon) || appIconOptions[0];
    const setIconHref = (id, path) => {
      const link = document.getElementById(id);
      if (link) link.setAttribute("href", assetPath(path));
    };

    setIconHref("app-apple-touch-icon", selectedIcon.appleTouchIcon);
    setIconHref("app-favicon-32", selectedIcon.favicon);
    setIconHref("app-favicon-16", selectedIcon.favicon16);
    setIconHref("app-shortcut-icon", selectedIcon.favicon);
  }, [themeSettings.appIcon]);

  useEffect(() => {
    if (user?.preferredLanguage) {
      setLocale(user.preferredLanguage === "ar" ? "ar" : "en");
    }
  }, [setLocale, user?.preferredLanguage]);

  useEffect(() => {
    if (booting || !user) return;
    const isOAuth = new URLSearchParams(window.location.search).has("oauth");
    const isAuthPath = !user.onboardingRequired && !user.welcomeRequired && /^\/(login|signup|register|forgot-password)$/i.test(location.pathname);
    if (!isOAuth && !isAuthPath) return;
    if (isOAuth) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.hash}`);
    }
    let saved = "";
    try {
      const raw = window.sessionStorage.getItem("lockin.postAuthRoute") || "";
      window.sessionStorage.removeItem("lockin.postAuthRoute");
      if (raw.startsWith("/") && !raw.startsWith("//") && raw !== "/" && !/^\/(login|signup|register|forgot-password|reset-password|confirm-email|terms|privacy|refunds|support)(?:\/|\?|$)/i.test(raw)) {
        saved = raw;
      }
    } catch { /* ignore storage errors */ }
    if (saved || isAuthPath) navigate(saved || "/", { replace: true });
  }, [booting, location.pathname, navigate, user]);

  useEffect(() => onUnauthorized(() => {
    // Losing a session mid-visit is not the same event as arriving without one.
    // A reader who was signed in a moment ago is owed the reason they are back
    // at the sign-in screen; an anonymous first load is answered with 403 by
    // design and must stay silent. authenticatedRef is what separates the two.
    if (authenticatedRef.current) setSessionNotice(t("auth.sessionExpired"));
    clearAuthenticatedUi();
    bootRetryAttemptsRef.current = 0;
    setBootError(null);
    setBooting(false);
  }), [clearAuthenticatedUi, t]);

  useEffect(() => {
    bootErrorRef.current = bootError;
    bootingRef.current = booting;
  }, [bootError, booting]);

  useLayoutEffect(() => {
    // A restore can arrive as soon as the authenticated DOM commits, before
    // passive effects run. Publish the guard before that DOM is observable.
    authenticatedRef.current = Boolean(user);
  }, [user]);

  const retryBootstrap = useCallback(() => {
    // One bootstrap at a time. A queued retry would race the in-flight request
    // and could resolve against a session that has already been replaced.
    if (bootingRef.current) return;
    bootRetryAttemptsRef.current = 0;
    setBootRetrying(false);
    setSessionAttempt((attempt) => attempt + 1);
  }, []);

  // A page restored from the back/forward cache retains its JavaScript heap,
  // including a user object whose server session may have ended elsewhere.
  // Revalidate that one case quietly: showing the bootstrap screen here would
  // unmount every protected route and discard transient study/form UI even
  // when the session remains valid. Failed transport checks leave the reader
  // in place; an actual ended session still clears the protected UI through
  // the normal unauthorized path.
  useEffect(() => {
    function revalidateRestoredSession(suspendNavigationCache = false) {
      if (!authenticatedRef.current || sessionRevalidationRef.current) return;
      if (suspendNavigationCache) setVerifiedNavigationId("");
      const revalidation = refreshActiveAccount().catch(() => undefined).finally(() => {
        if (sessionRevalidationRef.current === revalidation) sessionRevalidationRef.current = null;
      });
      sessionRevalidationRef.current = revalidation;
    }
    const onPageShow = event => { if (event.persisted && !browserReportsOffline()) revalidateRestoredSession(); };
    const onStorage = event => {
      if (event.key === CURRENT_USER_KEY && event.newValue !== String(userRef.current?.id)) revalidateRestoredSession(true);
    };
    const onConnected = () => {
      if (!verifiedNavigationId && !browserReportsOffline()) revalidateRestoredSession();
    };
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", onConnected);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", onConnected);
    };
  }, [refreshActiveAccount, verifiedNavigationId]);

  // A transient failure retries a bounded number of times behind a short
  // backoff before the reader is asked to do anything.
  useEffect(() => {
    if (!bootError) return undefined;
    if (!shouldRetryBootAutomatically(bootError, { online, attempts: bootRetryAttemptsRef.current })) {
      setBootRetrying(false);
      return undefined;
    }
    const attempt = bootRetryAttemptsRef.current + 1;
    bootRetryAttemptsRef.current = attempt;
    setBootRetrying(true);
    const timer = window.setTimeout(() => setSessionAttempt((value) => value + 1), bootRetryDelayMs(attempt));
    return () => window.clearTimeout(timer);
  }, [bootError, online]);

  useEffect(() => {
    let retriedOnRecovery = false;
    const retrySessionIfWaiting = () => {
      if (retriedOnRecovery || bootingRef.current) return;
      if (bootErrorRef.current || window.localStorage.getItem(OFFLINE_PENDING_LOGOUT_KEY)) {
        retriedOnRecovery = true;
        retryBootstrap();
      }
    };
    const resumeConnection = () => {
      retriedOnRecovery = false;
      if (getConnectionSnapshot().status === "connected" && !isDefinitelyOffline()) retrySessionIfWaiting();
      else void retryConnectionNow();
    };
    const probeWhenVisible = () => {
      if (document.visibilityState !== "hidden") resumeConnection();
    };
    const goOnline = () => {
      setOnline(true);
      resumeConnection();
    };
    const goOffline = () => {
      setOnline(false);
      reportBrowserOffline();
    };
    const unsubscribe = subscribeConnection(({ status }) => {
      if (status === "connected") {
        setOnline(true);
        retrySessionIfWaiting();
      }
    });
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    window.addEventListener("pageshow", probeWhenVisible);
    document.addEventListener("visibilitychange", probeWhenVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("pageshow", probeWhenVisible);
      document.removeEventListener("visibilitychange", probeWhenVisible);
    };
  }, [retryBootstrap]);

  useEffect(() => {
    let active = true;
    const silentlyRevalidateRestoredApp = resumedSessionRef.current && sessionAttempt === 0;
    if (!silentlyRevalidateRestoredApp) setBooting(true);
    setBootError(null);

    (async () => {
      // A cold PWA launch with no network uses the signed, locally verified
      // lease immediately. Session and entitlement APIs are rechecked when the
      // connection returns; they are not required to open downloaded work.
      // Without a usable lease there is nothing to open, so the normal start
      // runs and explains that the device is offline rather than showing a
      // sign-in form that cannot work without a connection.
      if (browserReportsOffline()) {
        if (window.localStorage.getItem(OFFLINE_PENDING_LOGOUT_KEY)) return { user: null, offline: true };
        const offlineUser = await import("./offline/profile.js")
          .then(({ restoreOfflineUser }) => restoreOfflineUser())
          .catch(() => null);
        if (offlineUser) return { user: offlineUser, offline: true };
      }
      const pendingLogout = window.localStorage.getItem(OFFLINE_PENDING_LOGOUT_KEY);
      const onlineStart = (async () => {
        if (pendingLogout) {
          try {
            await authApi.logout();
            window.localStorage.removeItem(OFFLINE_PENDING_LOGOUT_KEY);
          } catch (error) {
            if (isApiError(error) && (error.status === 401 || (error.status === 403 && error.code === "not_authenticated"))) {
              window.localStorage.removeItem(OFFLINE_PENDING_LOGOUT_KEY);
            } else {
              throw error;
            }
          }
        }
        // main.jsx may already have asked; that answer serves the first boot.
        return { user: await (takeEarlySessionCheck() ?? authApi.me()), offline: false };
      })();
      if (pendingLogout) return onlineStart;
      // Online first, but not at the cost of a device that cannot reach the
      // server: past the grace period a valid lease opens downloaded work, and
      // the session check still finishes in the background. Its answer is
      // applied when it comes -- the live account, or signing out if the
      // server says the session has ended.
      let settled = false;
      /** @type {Promise<{ value?: Awaited<typeof onlineStart>, error?: any }>} */
      const outcome = onlineStart.then((value) => ({ value }), (error) => ({ error }));
      void outcome.then(() => { settled = true; });
      const early = await Promise.race([outcome, new Promise((resolve) => { window.setTimeout(() => resolve(null), OFFLINE_BOOT_GRACE_MS); })]);
      if (early) {
        if ("error" in early) throw early.error;
        return early.value;
      }
      const offlineUser = settled
        ? null
        : await import("./offline/profile.js")
          .then(({ restoreOfflineUser }) => restoreOfflineUser())
          .catch(() => null);
      if (!offlineUser) return onlineStart;
      // The server has not answered in time: say so, so reads fall back to
      // downloaded content quickly and the connection probe reports its return.
      reportConnectionFailure();
      void outcome.then(({ value, error }) => {
        if (!active) return;
        if (value) {
          setVerifiedNavigationId(value.user.id);
          setUser(value.user);
          setThemeSettings((current) => mergeRemoteThemeSettings(value.user.themeSettings, current));
          void loadOperationsSession();
        } else if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          setUser(null);
        }
      });
      return { user: offlineUser, offline: true };
    })()
      .then(async ({ user: nextUser, offline }) => {
        if (!active) return;
        bootRetryAttemptsRef.current = 0;
        if (offline) {
          setOperationsSessionPending(false);
          setVerifiedNavigationId(nextUser.id);
          setUser(nextUser);
          return;
        }
        if (oauthSessionBootRef.current) {
          void import("./lib/subscriptionSession.js").then(({ clearSubscriptionSnapshots }) => clearSubscriptionSnapshots()).catch(() => undefined);
        }
        setVerifiedNavigationId(nextUser.id);
        setUser(nextUser);
        setThemeSettings((current) => mergeRemoteThemeSettings(nextUser.themeSettings, current));
        // Study routes need the confirmed user; privileged routes separately
        // wait for operationsSessionPending to settle before they can open.
        void loadOperationsSession();
      })
      .catch(async (error) => {
        if (!active) return;
        // Capabilities are only requested after a confirmed user, so a failed
        // bootstrap settles them as absent rather than leaving them pending.
        setOperationsSessionPending(false);
        // GET /auth/session is authentication-specific: this Django setup uses
        // 403 for anonymous sessions and 401 for expired session credentials.
        if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          bootRetryAttemptsRef.current = 0;
          setUser(null);
          return;
        }
        // A radio can appear online while the server is unreachable. The
        // signed lease, not navigator.onLine, decides whether local study opens.
        const restored = await import("./offline/profile.js")
          .then(({ restoreOfflineUser }) => restoreOfflineUser())
          .catch(() => null);
        if (restored && active) { setVerifiedNavigationId(restored.id); setUser(restored); return; }
        // A transient error while restoring a just-backgrounded tab must not
        // replace its visible route with the startup screen. The reader can
        // continue and the next request will revalidate normally.
        if (!silentlyRevalidateRestoredApp) setBootError(error);
      })
      .finally(() => {
        if (active && !silentlyRevalidateRestoredApp) setBooting(false);
      });

    return () => {
      active = false;
    };
  }, [loadOperationsSession, sessionAttempt]);

  function applyAuthedUser(nextUser, { newSession = false } = {}) {
    setSessionNotice("");
    if (newSession) {
      void import("./lib/subscriptionSession.js").then(({ clearSubscriptionSnapshots }) => clearSubscriptionSnapshots()).catch(() => undefined);
    }
    if (user?.id && user.id !== nextUser?.id) {
      const previousId = user.id;
      void import("./offline/profile.js")
        .then(({ forgetOfflineUser }) => forgetOfflineUser(previousId))
        .catch(() => undefined);
    }
    setVerifiedNavigationId(nextUser.id);
    setUser(nextUser);
    setThemeSettings((current) => mergeRemoteThemeSettings(nextUser.themeSettings, current));
    clearOperationsSession();
    void loadOperationsSession();
  }

  function updateThemeSettings(nextSettings) {
    setThemeSettings(normalizeThemeSettings(nextSettings));
    setUser((current) => current ? { ...current, themeSettings: normalizeThemeSettings(nextSettings) } : current);
  }

  function setManualTheme(nextTheme) {
    updateThemeSettings({ ...themeSettings, theme: nextTheme, autoTheme: false });
  }

  const handleLogout = useCallback(async () => {
    setSessionNotice("");
    const finishLocalLogout = async () => {
      if (user?.id) {
        const accountId = user.id;
        await import("./offline/profile.js")
          .then(({ forgetOfflineUser }) => forgetOfflineUser(accountId))
          .catch(() => undefined);
      }
      clearAuthenticatedUi();
      return true;
    };
    if (!navigator.onLine) {
      window.localStorage.setItem(OFFLINE_PENDING_LOGOUT_KEY, "1");
      return finishLocalLogout();
    }
    try {
      await authApi.logout();
      return finishLocalLogout();
    } catch (error) {
      if (isApiError(error) && error.status === 0) {
        window.localStorage.setItem(OFFLINE_PENDING_LOGOUT_KEY, "1");
        return finishLocalLogout();
      }
      // Django returns 403/not_authenticated for an already-expired session.
      // Treat only that precise anonymous response as a completed local
      // logout; permission and CSRF failures must keep the current UI state.
      if (isApiError(error) && (error.status === 401 || (error.status === 403 && error.code === "not_authenticated"))) {
        return finishLocalLogout();
      }
      setSessionNotice(t("auth.logoutFailed"));
    }
    // The session outlived the attempt, so the caller must leave the reader
    // exactly where they were.
    return false;
  }, [clearAuthenticatedUi, t, user?.id]);

  // Signing out ends work in progress, so it is confirmed before it runs. Every
  // entry point (the drawer, the account menu, the onboarding screen) asks the
  // same question through the same dialog, and the answer -- not the click --
  // is what reaches the unchanged logout call above.
  const requestLogout = useCallback(() => {
    if (loggingOutRef.current) return;
    setLogoutConfirmOpen(true);
  }, []);

  const cancelLogout = useCallback(() => {
    if (loggingOutRef.current) return;
    setLogoutConfirmOpen(false);
  }, []);

  const confirmLogout = useCallback(async () => {
    // The request is in flight exactly once: a second confirmation, however it
    // arrives, is dropped here rather than reaching the API a second time.
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    try {
      const signedOut = await handleLogout();
      // Replace rather than push: the reader did not navigate anywhere, so the
      // signed-out screen takes the place of the protected route instead of
      // stacking on top of it. This is a tidiness measure, not the defence --
      // the entries behind it are still reachable, and it is the bfcache
      // revalidation above plus the server's no-store that keep them empty.
      // A failed sign-out leaves the session alive, so it also leaves the
      // reader where they were.
      if (signedOut) navigate("/", { replace: true });
    } finally {
      loggingOutRef.current = false;
      setLoggingOut(false);
      // A failed sign-out leaves the reader signed in, and handleLogout has
      // already put the reason on screen; the dialog closes either way so the
      // notice is not hidden behind it.
      setLogoutConfirmOpen(false);
    }
  }, [handleLogout, navigate]);

  const logoutConfirmDialog = logoutConfirmOpen ? (
    <Suspense fallback={null}>
      <ConfirmDialog
        open={logoutConfirmOpen}
        busy={loggingOut}
        title={t("auth.logoutConfirmTitle")}
        message={t("auth.logoutConfirmMessage")}
        confirmLabel={loggingOut ? t("auth.logoutWorking") : t("common.logout")}
        onCancel={cancelLogout}
        onConfirm={() => { void confirmLogout(); }}
      />
    </Suspense>
  ) : null;

  if (["/terms", "/privacy", "/refunds", "/support"].includes(location.pathname)) {
    return (
      <Suspense fallback={<StartupPending />}>
        <PublicInfoPage page={location.pathname.slice(1)} />
      </Suspense>
    );
  }

  if (booting) return <StartupPending />;
  if (bootError) {
    return (
      <FullScreenState
        message={bootFailureMessage(bootError, { online, retrying: bootRetrying })}
        actionLabel={bootRetrying ? "" : t("common.tryAgain")}
        onAction={bootRetrying ? null : retryBootstrap}
        startup={bootRetrying}
      />
    );
  }

  // Email verification is a six-digit code entered in the app, so there is no
  // /verify-email route any more. The remaining two flows are still links,
  // because both act on an account the reader may not be signed in to.
  if (["/confirm-email", "/reset-password"].includes(location.pathname)) {
    const tokenType = location.pathname === "/confirm-email" ? "confirm-email" : "reset-password";
    return (
      <Suspense fallback={<StartupPending />}>
        <TokenActionPage type={tokenType} onAccountChanged={refreshActiveAccount} />
      </Suspense>
    );
  }

  const isQrApproveRoute = location.pathname === "/qr-login";

  if (!user) {
    return (
      <Suspense fallback={<StartupPending />}>
        <AuthPage
          onAuthed={applyAuthedUser}
          notice={sessionNotice || (isQrApproveRoute ? t("auth.qr.signInToApprove") : "")}
          onDismissNotice={() => setSessionNotice("")}
        />
      </Suspense>
    );
  }

  if (isQrApproveRoute || pendingQrToken) {
    return (
      <Suspense fallback={<StartupPending />}>
        <QrApprovePage token={pendingQrToken} onClearToken={() => setPendingQrToken("")} />
      </Suspense>
    );
  }

  if (user.onboardingRequired) {
    return (
      <>
        <Suspense fallback={<StartupPending />}>
          <AuthPage
            key={user.usernameRequired ? "username" : user.requiredProfileFields.join("-")}
            completionUser={user}
            onAuthed={applyAuthedUser}
            onSignOut={requestLogout}
          />
        </Suspense>
        {logoutConfirmDialog}
      </>
    );
  }

  if (user.welcomeRequired) {
    return (
      <Suspense fallback={<StartupPending />}>
        <SubscriptionSessionProvider key={user.id} user={user}>
          <Suspense fallback={null}>
            <WelcomeOnboarding user={user} onUserUpdate={setUser} onThemeSettingsChange={updateThemeSettings} />
          </Suspense>
        </SubscriptionSessionProvider>
      </Suspense>
    );
  }

  if (StarmoLivingLab && location.pathname === "/starmo-lab") {
    return <Suspense fallback={<FullScreenState message="Opening Starmo Living Lab…" />}>
      <StarmoLivingLab />
    </Suspense>;
  }

  if (MotionLab && location.pathname === "/motion-lab") {
    return <Suspense fallback={<FullScreenState message="Opening Motion Lab…" />}>
      <MotionLab />
    </Suspense>;
  }

  if (MotionShowcase && location.pathname === "/motion-showcase") {
    if (operationsSessionPending) return <FullScreenState message="Checking preview access…" />;
    if (!hasOperationalCapability(operationsSession, "overview.view")) return <Navigate to="/dashboard" replace />;
    return <Suspense fallback={<FullScreenState message="Opening Motion Showcase…" />}>
      <MotionShowcase />
    </Suspense>;
  }

  if (/^\/(admin|operations)(?:\/|$)/.test(location.pathname)) {
    return (
      <Suspense fallback={<StartupPending />}>
        <SubscriptionSessionProvider key={user.id} user={user}>
          <Suspense fallback={null}>
            <PolicyNotice user={user} onAccepted={setUser} />
          </Suspense>
          <ErrorBoundary resetKey={location.pathname}>
            <RouteLoadingBoundary>
              <Routes>
                <Route element={<ProtectedRoute user={user} operationsSession={operationsSession} operationsSessionPending={operationsSessionPending} />}>
                  <Route path="/admin/*" element={<OperationsAdmin operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} />} />
                  <Route path="/operations/*" element={<OperationsAdmin operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} />} />
                </Route>
              </Routes>
            </RouteLoadingBoundary>
          </ErrorBoundary>
          {logoutConfirmDialog}
        </SubscriptionSessionProvider>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<StartupPending />}>
    <SubscriptionSessionProvider key={user.id} user={user}>
      <NavigationDataProvider scope={verifiedNavigationId === user.id ? JSON.stringify([user.id, user.cohort?.id, locale]) : ""}>
      <NotificationInboxProvider key={user.id} userId={verifiedNavigationId === user.id ? user.id : ""}>
      {/* The dashboard shows offline status inline, in its own content flow. */}
      {!["/", "/dashboard"].includes(location.pathname) && (
        <Suspense fallback={null}>
          <OfflineIndicator userId={user.id} />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <WhatsNew user={user} suppressed={inFocusWorkspace} />
      </Suspense>
      <Suspense fallback={<StartupPending />}>
      <Shell user={user} operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} storeCartCount={storeCartCount} lockBalance={lockBalance} storeCommerceEnabled={false}>
        {!inFocusWorkspace && (
          <Suspense fallback={null}>
            <PolicyNotice user={user} onAccepted={setUser} />
          </Suspense>
        )}
        <ErrorBoundary resetKey={location.pathname}>
        {/* HashRouter commits at once while the shell keeps the navigation in place. */}
        <RouteLoadingBoundary>
          <Routes>
              <Route element={<ProtectedRoute user={user} operationsSession={operationsSession} operationsSessionPending={operationsSessionPending} />}>
                <Route path="/" element={<Dashboard user={user} themeSettings={themeSettings} activeTheme={activeTheme} />} />
                <Route path="/dashboard" element={<Dashboard user={user} themeSettings={themeSettings} activeTheme={activeTheme} />} />
                <Route path="/my-group" element={<MyGroup />} />
                <Route path="/study-plan/*" element={<StudyPlanEntry key={`${user.id}-${user.cohort?.id || ""}`} user={user} />} />
                <Route path="/materials" element={<Materials user={user} />} />
                <Route path="/materials/extra/:destinationId/:documentId/workspace" element={<CatalogFocusWorkspace user={user} variant="curriculum" />} />
                <Route path="/materials/summaries" element={<MySummariesPage />} />
                <Route path="/materials/catalog" element={<NotFoundPage variant="material-catalog" />} />
                <Route path="/materials/catalog/:materialSlug" element={<CatalogMaterialSheets user={user} />} />
                <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug" element={<CatalogSheetStudy user={user} />} />
                <Route path="/materials/catalog/:materialSlug/mine" element={<PersonalSheetsPage user={user} />} />
                {/* One host for every reader address, so moving between open tabs
                    keeps each reader mounted instead of reloading it. */}
                <Route element={<WorkspaceKeepAlive user={user} Workspace={CatalogFocusWorkspace} />}>
                  <Route path="/materials/catalog/:materialSlug/mine/:sheetId/workspace" element={null} />
                  <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/summary" element={null} />
                  <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/workspace" element={null} />
                  <Route path="/whiteboards/:boardId/workspace" element={null} />
                </Route>
                <Route path="/paper-workspace" element={<PaperWorkspace user={user} />} />
                {isFeatureComingSoon("lock-in")
                  ? <Route path="/lock-in/*" element={<FeatureComingSoon featureId="lock-in" />} />
                  : <>
                    <Route path="/lock-in" element={<LockInMode user={user} />} />
                    <Route path="/lock-in/:sessionId" element={<LockInMode user={user} />} />
                  </>}
                <Route path="/search" element={<Search />} />
                <Route path="/questions" element={<Questions user={user} />} />
                <Route path="/questions/categories/:categoryId" element={<QuestionCategory user={user} />} />
                <Route path="/questions/categories/:categoryId/subjects/:subjectId" element={<QuestionSubjectSheets user={user} />} />
                <Route path="/questions/categories/:categoryId/subjects/:subjectId/sheets/:sheetId" element={<QuestionSheetQuestions user={user} />} />
                <Route path="/questions/quizzes/:quizId" element={<QuizDetail />} />
                <Route path="/questions/attempts/:attemptId" element={<Attempt />} />
                <Route path="/questions/results/:resultId" element={<AssessmentResult />} />
                <Route path="/review" element={<Review user={user} />} />
                <Route path="/review/source/:itemId" element={<ReviewSource />} />
                <Route path="/review/bank" element={<ReviewBank user={user} />} />
                <Route path="/review/daily" element={<SubjectReviewSession key="daily" user={user} daily />} />
                <Route path="/review/bank/:subjectKey" element={<SubjectReviewSession user={user} />} />
                <Route path="/review/weekly" element={<WeeklyRecall user={user} />} />
                <Route path="/review/biweekly/:id" element={<BiweeklyDetail type="review" />} />
                <Route path="/review/biweekly/:id/test" element={<BiweeklyTest />} />
                <Route path="/community/*" element={<FeatureComingSoon featureId="community" />} />
                <Route path="/ranked/*" element={<Ranked />} />
                <Route path="/bookmarks" element={<Bookmarks />} />
                <Route path="/progress" element={<Progress user={user} />} />
                <Route path="/memory" element={<LearningMemory />} />
                <Route path="/bundles/:bundleId" element={<PersonalBundleView />} />
                <Route path="/weekly-summary" element={<WeeklySummaryPage />} />
                <Route path="/analysis" element={<AnalysisPage />} />
                <Route path="/analysis/:id" element={<BiweeklyDetail type="analysis" />} />
                <Route path="/progression" element={<Progress user={user} />} />
                <Route path="/achievements" element={<Achievements />} />
                <Route path="/notifications" element={<Notifications />} />
                <Route path="/store" element={<Store user={user} onLockBalanceChange={setLockBalance} onCartCountChange={setStoreCartCount} onActiveThemeApplied={setActiveStoreTheme} />} />
                <Route path="/profile" element={<Profile user={user} onUserUpdate={setUser} />} />
                <Route path="/security" element={<Navigate to="/settings" replace />} />
                <Route path="/subscription" element={<Subscription onPoliciesAccepted={setUser} />} />
                {import.meta.env.VITE_WALLET_PILOT === "true" && <Route path="/wallet" element={<WalletPilot />} />}
                <Route path="/settings" element={<Settings user={user} onUserUpdate={setUser} settings={themeSettings} activeTheme={activeTheme} activeStoreTheme={activeStoreTheme} onActiveThemeApplied={setActiveStoreTheme} onSettingsChange={updateThemeSettings} onSignedOut={clearAuthenticatedUi} />} />
                {/* Same content.view gate as /creator; /admin/* also requires the administrator role. */}
                <Route path="/creator/*" element={<Navigate to="/operations/admin/content" replace />} />
                <Route path="/moderation/*" element={<Moderation user={user} />} />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </RouteLoadingBoundary>
        </ErrorBoundary>
      </Shell>
      </Suspense>
      {!inLockInMode && !inFocusWorkspace && user && (
        <Suspense fallback={null}>
          <WeeklyReadyToast />
        </Suspense>
      )}
      {!inLockInMode && !inFocusWorkspace && sessionNotice && (
        <Suspense fallback={null}>
          <ReminderToast title={t("auth.sessionLabel")} icon="alert-triangle" message={sessionNotice} onDismiss={() => setSessionNotice("")} />
        </Suspense>
      )}
      {user && (
        <Suspense fallback={null}>
          <StudyTrackingFeedbackToast />
        </Suspense>
      )}
      {logoutConfirmDialog}
      </NotificationInboxProvider>
      </NavigationDataProvider>
    </SubscriptionSessionProvider>
    </Suspense>
  );
}

export default App;
