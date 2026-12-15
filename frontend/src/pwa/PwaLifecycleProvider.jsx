import {
  Suspense,
  createContext,
  lazy,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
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

const PwaLaunchScreen = lazy(() =>
  import("./PwaLaunchScreen.jsx").then((module) => ({ default: module.PwaLaunchScreen }))
);

const PwaLifecycleContext = createContext(null);
const INITIAL_UPDATE_SNAPSHOT = { serviceWorker: "idle", offlineReady: false };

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

export function PwaLifecycleProvider({ children }) {
  const installSnapshot = useSyncExternalStore(subscribeToInstallEvents, getInstallSnapshot, getInstallSnapshot);
  const platform = useMemo(detectPwaPlatform, []);
  const documentReady = useDocumentReady();
  // The one service worker registration. The update manager owns it, its
  // update checks and its activation; this provider only reads its status.
  // Loaded dynamically after mount so updateManager + workbox-window stay out
  // of the critical entry JS chunk while preserving identical lifecycle behavior.
  const [updates, setUpdates] = useState(INITIAL_UPDATE_SNAPSHOT);
  const serviceWorkerStatus = updates.serviceWorker;
  const offlineReady = updates.offlineReady;
  const [launchStatus, setLaunchStatus] = useState(() => initialLaunchState(platform, installSnapshot));
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState("");
  const appRootRef = useRef(null);

  useEffect(() => {
    let active = true;
    let unsubscribe = null;
    void Promise.all([
      import("./updateManager.js"),
      import("virtual:pwa-register")
    ])
      .then(([{ pwaUpdates }, { registerSW }]) => {
        if (!active) return;
        const sync = () => {
          if (!active) return;
          const next = pwaUpdates.getSnapshot();
          setUpdates((prev) =>
            prev.serviceWorker === next.serviceWorker && prev.offlineReady === next.offlineReady
              ? prev
              : next
          );
        };
        unsubscribe = pwaUpdates.subscribe(sync);
        sync();
        pwaUpdates.start(registerSW);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    pwaDebug("Service worker status", serviceWorkerStatus);
    if (
      typeof navigator === "undefined"
      || !("serviceWorker" in navigator)
      || typeof globalThis.performance?.getEntriesByType !== "function"
    ) {
      return undefined;
    }
    const warmLoadedAssets = () => {
      if (!navigator.serviceWorker.controller) return;
      const assetUrls = new Set();
      for (const entry of globalThis.performance.getEntriesByType("resource")) {
        if (/\/assets\/[^?#]+\.(?:m?js|css)$/.test(entry.name)) assetUrls.add(entry.name);
      }
      for (const url of assetUrls) {
        void fetch(url).then((res) => res.arrayBuffer()).catch(() => undefined);
      }
    };
    warmLoadedAssets();
    navigator.serviceWorker.addEventListener("controllerchange", warmLoadedAssets);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", warmLoadedAssets);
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
        <Suspense fallback={null}>
          <PwaLaunchScreen
            status={launchStatus}
            platform={platform}
            busy={installBusy}
            error={installError}
            onInstall={() => { void installApp(); }}
            onContinue={continueInBrowser}
          />
        </Suspense>
      )}
    </PwaLifecycleContext.Provider>
  );
}

export function usePwaLifecycle() {
  const context = useContext(PwaLifecycleContext);
  if (!context) throw new Error("usePwaLifecycle must be used inside PwaLifecycleProvider.");
  return context;
}
