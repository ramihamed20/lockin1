import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import { registerSW } from "virtual:pwa-register";
import { Check, Plus } from "lucide-react";
import { pwaUpdates } from "./updateManager.js";
import { assetPath } from "../lib/utils.js";
import { useI18n } from "../components/I18nProvider.jsx";
import {
  getInstallSnapshot,
  promptForPwaInstall,
  pwaDebug,
  subscribeToInstallEvents
} from "./installEvents.js";
import {
  clearPwaDismissal,
  detectPwaPlatform,
  hasActivePwaDismissal,
  hasInstalledPwaMemory,
  rememberPwaDismissal,
  rememberPwaInstalled
} from "./platform.js";
import { FINAL_PWA_LAUNCH_STATES, resolvePwaLaunchState } from "./launchState.js";
import { registerOfflineReaderWarmer } from "../offline/readerWarmerRegistry.js";

registerOfflineReaderWarmer(() => import("../offline/warmReader.js").then((module) => module.warmOfflinePdfReader()));

const PwaLifecycleContext = createContext(null);

function initialLaunchState(platform, installSnapshot) {
  // Installation is optional: first-time readers reach sign-in immediately.
  // The same guidance remains available through an explicit Settings action.
  if (platform.standalone || installSnapshot.installed || hasInstalledPwaMemory()) return "installed";
  return hasActivePwaDismissal() ? "dismissed" : "ready";
}

function useDocumentReady() {
  const [ready, setReady] = useState(() => document.readyState === "complete");
  useEffect(() => {
    if (document.readyState === "complete") {
      setReady(true);
      return undefined;
    }
    const onLoad = () => setReady(true);
    window.addEventListener("load", onLoad, { once: true });
    return () => window.removeEventListener("load", onLoad);
  }, []);
  return ready;
}

function PwaLaunchScreen({ status, platform, busy, error, onInstall, onContinue }) {
  const { t } = useI18n();
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const content = {
    checking: ["pwa.checking.title", "pwa.checking.body"],
    installable: ["pwa.installable.title", "pwa.installable.body"],
    "ios-instructions": ["pwa.ios.title", platform.safari ? "pwa.ios.safariBody" : "pwa.ios.browserBody"],
    "manual-install": ["pwa.manual.title", "pwa.manual.body"],
    unsupported: ["pwa.unsupported.title", "pwa.unsupported.body"],
    error: ["pwa.error.title", "pwa.error.body"]
  }[status] || ["pwa.checking.title", "pwa.checking.body"];

  const continueLabel = platform.ios && platform.safari ? t("pwa.continueSafari") : t("pwa.continueBrowser");
  const showIosSteps = status === "ios-instructions";
  const showManualSteps = status === "manual-install";

  return (
    <section className="pwa-launch-screen" role="dialog" aria-modal="true" aria-labelledby="pwa-launch-title">
      <div className="pwa-launch-shell">
        <header className="pwa-launch-brand" aria-label={t("app.name")}>
          <img src={assetPath("/icons/lockin-logo.svg")} alt="" draggable="false" />
          <strong>lock-in</strong>
        </header>

        <div className="pwa-launch-copy" aria-live="polite">
          <h1 id="pwa-launch-title" ref={headingRef} tabIndex={-1}>{t(content[0])}</h1>
          <p>{error || t(content[1])}</p>
        </div>

        {status === "checking" && (
          <div className="pwa-launch-check" role="status">
            <span className="pwa-launch-progress" aria-hidden="true"><span /></span>
            <span>{t("pwa.checking.status")}</span>
          </div>
        )}

        {status === "installable" && (
          <ul className="pwa-launch-benefits" aria-label={t("pwa.benefitsLabel")}>
            {["pwa.benefit.launch", "pwa.benefit.fullscreen", "pwa.benefit.offline"].map((key) => (
              <li key={key}><Check size={18} strokeWidth={1.8} aria-hidden="true" />{t(key)}</li>
            ))}
          </ul>
        )}

        {(showIosSteps || showManualSteps) && (
          <ol className="pwa-launch-steps">
            {(showIosSteps
              ? ["pwa.ios.step1", "pwa.ios.step2", "pwa.ios.step3"]
              : ["pwa.manual.step1", "pwa.manual.step2"]
            ).map((key) => <li key={key}>{t(key)}</li>)}
          </ol>
        )}

        <div className="pwa-launch-actions">
          {status === "installable" && (
            <button className="btn btn-primary" type="button" onClick={onInstall} disabled={busy}>
              <Plus size={18} strokeWidth={1.8} aria-hidden="true" />
              {busy ? t("pwa.installing") : t("pwa.install")}
            </button>
          )}
          <button className={status === "installable" ? "btn btn-soft" : "btn btn-primary"} type="button" onClick={onContinue}>
            {continueLabel}
          </button>
        </div>

        <p className="pwa-launch-footnote">{t("pwa.optional")}</p>
      </div>
    </section>
  );
}

export function PwaLifecycleProvider({ children }) {
  const installSnapshot = useSyncExternalStore(subscribeToInstallEvents, getInstallSnapshot, getInstallSnapshot);
  const platform = useMemo(detectPwaPlatform, []);
  const documentReady = useDocumentReady();
  // The one service worker registration. The update manager owns it, its
  // update checks and its activation; this provider only reads its status.
  const updates = useSyncExternalStore(pwaUpdates.subscribe, pwaUpdates.getSnapshot, pwaUpdates.getSnapshot);
  const serviceWorkerStatus = updates.serviceWorker;
  const offlineReady = updates.offlineReady;
  const [launchStatus, setLaunchStatus] = useState(() => initialLaunchState(platform, installSnapshot));
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState("");
  const appRootRef = useRef(null);

  useEffect(() => {
    pwaUpdates.start(registerSW);
  }, []);

  const warmedAssetUrlsRef = useRef(new Set());

  useEffect(() => {
    pwaDebug("Service worker status", serviceWorkerStatus);
    if (
      typeof navigator === "undefined"
      || !("serviceWorker" in navigator)
      || typeof globalThis.performance?.getEntriesByType !== "function"
    ) {
      return undefined;
    }
    let cancelled = false;
    let idleHandle = 0;
    const cancelPending = () => {
      if (!idleHandle) return;
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleHandle);
      else window.cancelAnimationFrame(idleHandle);
      idleHandle = 0;
    };
    const warmLoadedAssets = () => {
      if (cancelled || !navigator.serviceWorker.controller) return;
      const warmed = warmedAssetUrlsRef.current;
      const assetUrls = [];
      for (const entry of globalThis.performance.getEntriesByType("resource")) {
        if (/\/assets\/[^?#]+\.(?:m?js|css)$/.test(entry.name) && !warmed.has(entry.name)) {
          warmed.add(entry.name);
          assetUrls.push(entry.name);
        }
      }
      if (!assetUrls.length) return;
      const run = () => {
        idleHandle = 0;
        if (cancelled) return;
        for (const url of assetUrls) {
          void fetch(url)
            .then((res) => res.body?.cancel?.())
            .catch(() => { warmed.delete(url); });
        }
      };
      cancelPending();
      idleHandle = typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(run, { timeout: 2000 })
        : window.requestAnimationFrame(run);
    };
    const onControllerChange = () => {
      warmedAssetUrlsRef.current.clear();
      warmLoadedAssets();
    };
    warmLoadedAssets();
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      cancelled = true;
      cancelPending();
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, [serviceWorkerStatus]);

  const showLaunchScreen = !FINAL_PWA_LAUNCH_STATES.has(launchStatus);

  useEffect(() => {
    pwaDebug("Platform detection", platform);
    pwaDebug("Standalone state", platform.standalone);
    if (platform.standalone) {
      rememberPwaInstalled();
      clearPwaDismissal();
    }

    const manifestLink = /** @type {HTMLLinkElement | null} */ (document.querySelector('link[rel="manifest"]'));
    if (import.meta.env?.DEV) {
      pwaDebug("PWA manifest", manifestLink?.href || "not injected in development mode");
      if (manifestLink?.href) {
        fetch(manifestLink.href)
          .then((response) => pwaDebug("PWA manifest response", {
            status: response.status,
            contentType: response.headers.get("content-type")
          }))
          .catch((error) => pwaDebug("PWA manifest request failed", error));
      }
    }
  }, [platform]);

  useEffect(() => {
    if (installSnapshot.installed) {
      rememberPwaInstalled();
      clearPwaDismissal();
      setInstallError("");
      setLaunchStatus("installed");
      return;
    }

    setLaunchStatus((current) => {
      if (current === "installed" && installSnapshot.prompt && !platform.standalone) {
        // A stale installation memory must not open a dialog over the reader.
        return "ready";
      }
      if (FINAL_PWA_LAUNCH_STATES.has(current)) return current;
      return resolvePwaLaunchState({
        ...platform,
        installedMemory: false,
        dismissed: false,
        serviceWorkerStatus,
        documentReady,
        promptAvailable: Boolean(installSnapshot.prompt)
      });
    });
  }, [documentReady, installSnapshot, platform, serviceWorkerStatus]);

  useEffect(() => {
    const appRoot = appRootRef.current;
    if (!appRoot) return undefined;
    if (showLaunchScreen) {
      appRoot.setAttribute("inert", "");
      document.documentElement.dataset.pwaLaunch = "visible";
    } else {
      appRoot.removeAttribute("inert");
      delete document.documentElement.dataset.pwaLaunch;
    }
    return () => {
      appRoot.removeAttribute("inert");
      delete document.documentElement.dataset.pwaLaunch;
    };
  }, [showLaunchScreen]);

  async function installApp() {
    setInstallBusy(true);
    setInstallError("");
    try {
      const choice = await promptForPwaInstall();
      if (choice?.outcome === "accepted") {
        // appinstalled remains the authoritative success signal. The browser
        // owns the remaining installation UI, so the website can continue.
        setLaunchStatus("ready");
      } else {
        rememberPwaDismissal();
        setLaunchStatus("dismissed");
      }
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : "The browser install prompt is unavailable.");
      setLaunchStatus(platform.android ? "manual-install" : "error");
    } finally {
      setInstallBusy(false);
    }
  }

  function continueInBrowser() {
    rememberPwaDismissal();
    setInstallError("");
    setLaunchStatus("dismissed");
  }

  const lifecycleValue = useMemo(() => ({
    offlineReady,
    serviceWorkerStatus,
    installed: launchStatus === "installed",
    openInstall: () => {
      setInstallError("");
      const next = resolvePwaLaunchState({
        ...platform, installedMemory: false, dismissed: false,
        serviceWorkerStatus, documentReady, promptAvailable: Boolean(installSnapshot.prompt)
      });
      setLaunchStatus(next === "ready" ? "manual-install" : next);
    }
  }), [offlineReady, serviceWorkerStatus, launchStatus, platform, documentReady, installSnapshot.prompt]);

  return (
    <PwaLifecycleContext.Provider value={lifecycleValue}>
      <div className="pwa-app-root" ref={appRootRef} aria-hidden={showLaunchScreen ? "true" : undefined}>
        {children}
      </div>
      {showLaunchScreen && (
        <PwaLaunchScreen
          status={launchStatus}
          platform={platform}
          busy={installBusy}
          error={installError}
          onInstall={() => { void installApp(); }}
          onContinue={continueInBrowser}
        />
      )}
    </PwaLifecycleContext.Provider>
  );
}

export function usePwaLifecycle() {
  const context = useContext(PwaLifecycleContext);
  if (!context) throw new Error("usePwaLifecycle must be used inside PwaLifecycleProvider.");
  return context;
}
