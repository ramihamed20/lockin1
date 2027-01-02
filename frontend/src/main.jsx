// Keep the cascade declaration ahead of these source imports. The static
// startup.css link registers the same order before the split build's CSS.
import "./styles/layers.css";
import "./styles.css";
import "./responsive.css";
import "./launch-readiness.css";
import "./styles/tokens.css";
import "./styles/system.css";
import "./styles/motion.css";
// Declared last: the interaction layer owns hover, press, focus and selection
// for the whole application, and layers — not import order — decide the winner
// even though route stylesheets load lazily.
import "./styles/interaction.css";
import "./styles/motion-system.css";
import "./styles/legacy-apple-compat.css";

import { installLegacyAppleCompat } from "./lib/legacyAppleCompat.js";
installLegacyAppleCompat();

import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { readBootCachedTheme } from "./lib/themes/storeThemeState.js";
import { FREE_APPEARANCE_MODE } from "./lib/themes/freeAppearanceMode.js";
import { EXPRESSIVE_MOTION, STAGING_MOTION6 } from "./lib/motionVariant.js";
import { prepareMotionLaunch } from "./lib/motionLaunch.js";
import { installStartupHandoff } from "./lib/startupHandoff.js";
import { MotionProvider } from "./components/motion/MotionProvider.jsx";
import { I18nProvider, initialAppLocale } from "./components/I18nProvider.jsx";
import { RouteMetadataSync } from "./components/RouteMetadataSync.jsx";
import { PwaLifecycleProvider } from "./pwa/PwaLifecycleProvider.jsx";
import { BUILD_INFO } from "./pwa/buildInfo.js";
import { installInteractionRuntime } from "./lib/interaction.js";
import { installViewportSync } from "./lib/viewport.js";
import { loadLocaleMessages } from "./lib/i18n.js";
import { authApi, prefetchSignInData } from "./lib/api.js";
import { getSessionMarker } from "./api/client.js";
import { startEarlySessionCheck } from "./lib/sessionBootstrap.js";
import "./platform/mobile/mobile.css";
import { isNativeApp } from "./platform/mobile/bridge.js";
import { hydrateMobileTokens } from "./platform/mobile/authStorage.js";
import { MobileRuntimeBootstrap } from "./platform/mobile/MobileRuntimeBootstrap.jsx";

const PwaUpdatePrompt = React.lazy(() =>
  import("./components/shared/PwaUpdatePrompt.jsx").then((m) => ({ default: m.PwaUpdatePrompt }))
);

if (STAGING_MOTION6 || EXPRESSIVE_MOTION) document.documentElement.dataset.lockinMotionVersion = EXPRESSIVE_MOTION ? "6.0" : "5.2";
if (EXPRESSIVE_MOTION) void import("./styles/motion-expressive.css").catch(() => undefined);
const cachedTheme = readBootCachedTheme();
const cachedStoreTheme = FREE_APPEARANCE_MODE && cachedTheme?.source !== "appearance" ? null : cachedTheme;
const storeThemeReady = cachedStoreTheme
  ? Promise.all([
      import("./lib/themes/storeThemeRuntime.js"),
      FREE_APPEARANCE_MODE ? Promise.resolve() : import("./styles/store-themes.css")
    ])
      .then(([{ applyStoreThemeToDocument }]) => applyStoreThemeToDocument(cachedStoreTheme))
      .catch(() => undefined)
  : Promise.resolve();
const handoffStartup = prepareMotionLaunch();
installInteractionRuntime();
// Installed before the first render so the keyboard token already has a value
// on the first painted frame. The application's height is owned by CSS, so the
// layout is never waiting on this.
installViewportSync();
// Register immediately; load the telemetry implementation only on an error.
function reportBootError(type, error) {
  const { hash, pathname } = window.location;
  void import("./lib/clientErrorReporting.js")
    .then(({ reportClientError }) => reportClientError(type, error, { hash, pathname }))
    .catch(() => {});
}
window.addEventListener("error", event => reportBootError("error", event.error || { name: "ScriptError" }));
window.addEventListener("unhandledrejection", event => reportBootError("unhandledrejection", event.reason));
// `__LOCKIN_BUILD__` in the console answers "which build is this device on?"
// when diagnosing a stale deployment. Settings shows the same values.
window.__LOCKIN_BUILD__ = BUILD_INFO;

// On native Capacitor builds, hydrate encrypted Keystore tokens before kicking
// off the early session check so `/auth/session` carries the Bearer token.
const nativeTokensReady = isNativeApp()
  ? hydrateMobileTokens().catch(() => undefined)
  : Promise.resolve();

// The session check and this language's catalogue travel together; the static
// startup screen in index.html stays up until the catalogue can be read. If it
// cannot arrive at all, render anyway rather than hold the startup screen.
if (isNativeApp()) {
  void nativeTokensReady.then(() => {
    startEarlySessionCheck(authApi.me);
    if (!getSessionMarker() && navigator.onLine !== false) prefetchSignInData();
  });
} else {
  startEarlySessionCheck(authApi.me);
  if (!getSessionMarker() && navigator.onLine !== false) prefetchSignInData();
}
Promise.all([loadLocaleMessages(initialAppLocale()).catch(() => undefined), storeThemeReady, nativeTokensReady])
  .then(render);

function render() {
  handoffStartup();
  const root = document.getElementById("root");
  installStartupHandoff(root);
  createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary rootRecovery>
      {/* Navigation commits at once. In a transition (the router's default) a
          tap on a page whose code was still arriving kept the previous page and
          its highlight on screen, so the sidebar seemed not to respond. A page
          not loaded yet now shows its own skeleton instead. */}
      <HashRouter useTransitions={false}>
        <I18nProvider>
          <MotionProvider>
            <PwaLifecycleProvider>
              <RouteMetadataSync />
              <App />
              <MobileRuntimeBootstrap />
              <Suspense fallback={null}>
                <PwaUpdatePrompt />
              </Suspense>
            </PwaLifecycleProvider>
          </MotionProvider>
        </I18nProvider>
      </HashRouter>
      </ErrorBoundary>
    </React.StrictMode>
  );
}
