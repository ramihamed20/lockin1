import { SuccessCheckStage } from "./components/auth/SuccessCheckStage.jsx";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { authApi, isApiError, onUnauthorized } from "./lib/api.js";
import {
  autoThemeForDate,
  assetPath,
  normalizeThemeSettings,
  readLocalThemeSettings,
} from "./lib/utils.js";
import { appIconOptions } from "./lib/constants.js";
import { FullScreenState, StartupPending } from "./components/shared/StartupStates.jsx";
import { OFFLINE_PENDING_LOGOUT_KEY, bootFailureMessage, bootRetryDelayMs, shouldRetryBootAutomatically, takeEarlySessionCheck } from "./lib/sessionBootstrap.js";
import { setSessionMarker, request as apiRequest } from "./api/client.js";
import { lazyWithRecovery } from "./lib/lazyWithRecovery.js";
import { browserReportsOffline, getConnectionSnapshot, isDefinitelyOffline, reportBrowserOffline, reportConnectionFailure, retryConnectionNow, subscribeConnection } from "./lib/connectionState.js";
import { useI18n } from "./components/I18nProvider.jsx";
import { CURRENT_USER_KEY } from "./offline/sessionScope.js";
import {
  clearActiveAccountThemePointer,
  clearStoreThemeOverrides,
  readAccountThemeCache,
  writeAccountThemeCache
} from "./lib/themes/storeThemeState.js";
import { FREE_APPEARANCE_MODE } from "./lib/themes/freeAppearanceMode.js";
import { isFeatureComingSoon } from "./lib/featureAvailability.js";
import { isNativeApp } from "./platform/mobile/bridge.js";
import { clearMobileTokens } from "./platform/mobile/authStorage.js";
import { syncNativePushRegistration, unregisterNativePush } from "./platform/mobile/pushBridge.js";

// --- Public & bootstrap conditional surfaces ---
const ConfirmDialog = lazyWithRecovery(() => import("./components/shared/ConfirmDialog.jsx").then((m) => ({ default: m.ConfirmDialog })));
const AuthPage = lazyWithRecovery(() => import("./components/auth/AuthPage.jsx").then((m) => ({ default: m.AuthPage })));
const TokenActionPage = lazyWithRecovery(() => import("./components/auth/TokenActionPage.jsx").then((m) => ({ default: m.TokenActionPage })));
const QrApproveDialog = lazyWithRecovery(() => import("./components/auth/QrApprovePage.jsx"));
const PublicInfoPage = lazyWithRecovery(() => import("./components/PublicInfoPage.jsx").then((m) => ({ default: m.PublicInfoPage })));
const AuthenticatedApp = lazyWithRecovery(() => import("./AuthenticatedApp.jsx"));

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

const THEME_META_COLORS = {
  light: "#F4F5F7",
  day: "#F4F5F7",
  dawn: "#F3F1EC",
  sunset: "#F3ECEA",
  night: "#070B16"
};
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
  const [showArrival, setShowArrival] = useState(false);
  useEffect(() => {
    if (!showArrival) return;
    // Safety net if animations are disabled or interrupted.
    const timeout = window.setTimeout(() => setShowArrival(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [showArrival]);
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
    if (import.meta.env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only") return undefined;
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
    if (import.meta.env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only") {
      setOperationsSession(null);
      setOperationsSessionPending(false);
      return null;
    }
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
    if (isNativeApp()) void clearMobileTokens();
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

  const readQrToken = (searchFallback = "") => {
    if (typeof window === "undefined") return "";
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#\/?qr-login\??|^#/, ""));
    const queryParams = new URLSearchParams(window.location.search || searchFallback);
    const raw = (hashParams.get("t") || hashParams.get("token") || queryParams.get("t") || queryParams.get("token") || "").trim();
    return /^[A-Za-z0-9_-]{16,256}$/.test(raw) ? raw : "";
  };

  const [pendingQrToken, setPendingQrToken] = useState(() => {
    if (typeof window === "undefined") return "";
    if (window.location.pathname !== "/qr-login" && !window.location.hash.startsWith("#/qr-login")) return "";
    return readQrToken();
  });

  const [qrApprovalOpen, setQrApprovalOpen] = useState(() =>
    typeof window !== "undefined" && (window.location.pathname === "/qr-login" || window.location.hash.startsWith("#/qr-login"))
  );
  const qrReturnRouteRef = useRef("/settings?section=devices");
  const dismissQrApproval = useCallback(() => {
    setQrApprovalOpen(false);
    setPendingQrToken("");
  }, []);

  useEffect(() => {
    const isWindowQrPath = typeof window !== "undefined" && window.location.pathname === "/qr-login";
    if (!isWindowQrPath && location.pathname !== "/qr-login") {
      // Keep the previous authenticated route when a QR link is opened in an
      // existing app tab. A cold QR deep link starts in Settings > Devices.
      if (!booting && user && !user.onboardingRequired && !qrApprovalOpen &&
          !/^\/(login|signup|register|forgot-password|reset-password|confirm-email|terms|privacy|refunds|support)(?:\/|$)/i.test(location.pathname)) {
        qrReturnRouteRef.current = location.pathname + location.search + location.hash;
      }
      return;
    }
    setQrApprovalOpen(true);
    if (isWindowQrPath || window.location.search || location.search || location.hash) {
      // Capture only the incoming link, then replace its URL immediately.
      // A malformed incoming link must not reuse a previous request.
      setPendingQrToken(readQrToken(location.search));
      window.history.replaceState(window.history.state, "", "/#/qr-login");
      navigate("/qr-login", { replace: true });
      return;
    }
    if (!booting && user && !user.onboardingRequired) {
      navigate(qrReturnRouteRef.current, { replace: true });
    }
  }, [booting, location.hash, location.pathname, location.search, navigate, qrApprovalOpen, user]);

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
    if (FREE_APPEARANCE_MODE) {
      setActiveStoreTheme(cached?.activeTheme?.source === "appearance" ? cached.activeTheme : null);
      setLockBalance(0);
      return undefined;
    }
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
    if (activeStoreTheme?.source === "store" || activeStoreTheme?.source === "appearance") {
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
    const revokedAccountId = pushAccount.current || null;
    if (revokedAccountId) {
      void import("./offline/profile.js")
        .then(({ forgetOfflineUser }) => forgetOfflineUser(revokedAccountId))
        .catch(() => undefined);
    } else if (authenticatedRef.current) {
      void import("./offline/sessionScope.js")
        .then(({ currentOfflineUserId }) => {
          const fallbackId = currentOfflineUserId();
          if (fallbackId) {
            return import("./offline/profile.js").then(({ forgetOfflineUser }) => forgetOfflineUser(fallbackId));
          }
          return undefined;
        })
        .catch(() => undefined);
    }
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
    if (!qrApprovalOpen && !nextUser.onboardingRequired && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
      && document.documentElement.dataset.lockinMotion !== "reduced") {
      setShowArrival(true);
    }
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

  const updateThemeSettings = useCallback((nextSettings) => {
    const normalized = normalizeThemeSettings(nextSettings);
    setThemeSettings(normalized);
    setUser((current) => current ? { ...current, themeSettings: normalized } : current);
  }, []);

  const setManualTheme = useCallback((nextTheme) => {
    if (FREE_APPEARANCE_MODE) {
      setActiveStoreTheme(null);
      clearStoreThemeOverrides();
      if (userRef.current?.id) writeAccountThemeCache(userRef.current.id, {
        activeTheme: { source: "builtin", code: nextTheme, auto_theme: false },
        pendingThemeCode: null
      });
    }
    setThemeSettings((current) => {
      const normalized = normalizeThemeSettings({ ...current, theme: nextTheme, autoTheme: false });
      setUser((userCurrent) => userCurrent ? { ...userCurrent, themeSettings: normalized } : userCurrent);
      return normalized;
    });
  }, []);

  useEffect(() => {
    if (!isNativeApp() || !activeUserId || verifiedNavigationId !== activeUserId || onboardingRequired || welcomeRequired) {
      return undefined;
    }
    void syncNativePushRegistration({
      request: apiRequest,
      locale,
      onOpenInbox: () => navigate("/notifications"),
    });
    return undefined;
  }, [activeUserId, locale, navigate, onboardingRequired, verifiedNavigationId, welcomeRequired]);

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
      if (isNativeApp()) {
        await unregisterNativePush({ request: apiRequest }).catch(() => undefined);
      }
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
          notice={sessionNotice || ((isQrApproveRoute || qrApprovalOpen) ? t("auth.qr.signInToApprove") : "")}
          onDismissNotice={() => setSessionNotice("")}
        />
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

  return (
    <>
      <Suspense fallback={<StartupPending />}>
        <AuthenticatedApp
          user={user}
          setUser={setUser}
          verifiedNavigationId={verifiedNavigationId}
          operationsSession={operationsSession}
          operationsSessionPending={operationsSessionPending}
          themeSettings={themeSettings}
          activeTheme={activeTheme}
          activeStoreTheme={activeStoreTheme}
          setActiveStoreTheme={setActiveStoreTheme}
          updateThemeSettings={updateThemeSettings}
          setManualTheme={setManualTheme}
          storeCartCount={storeCartCount}
          setStoreCartCount={setStoreCartCount}
          lockBalance={lockBalance}
          setLockBalance={setLockBalance}
          inFocusWorkspace={inFocusWorkspace}
          inLockInMode={inLockInMode}
          sessionNotice={sessionNotice}
          setSessionNotice={setSessionNotice}
          requestLogout={requestLogout}
          clearAuthenticatedUi={clearAuthenticatedUi}
          logoutConfirmDialog={logoutConfirmDialog}
        />
      </Suspense>
      {qrApprovalOpen && (
        <Suspense fallback={null}>
          <QrApproveDialog key={pendingQrToken} token={pendingQrToken} onClose={dismissQrApproval} />
        </Suspense>
      )}
      {showArrival && !qrApprovalOpen && (
        <div
          className="auth-v2 auth-v2-arrival"
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setShowArrival(false);
          }}
        >
          <SuccessCheckStage label={t("auth.qr.signedIn")} />
        </div>
      )}
    </>
  );
}

export default App;
