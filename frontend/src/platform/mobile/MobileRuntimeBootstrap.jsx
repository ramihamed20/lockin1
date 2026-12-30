import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../../components/I18nProvider.jsx";
import { getAppVersionInfo, getPlugin, isAndroidApp, isNativeApp } from "./bridge.js";
import { installAndroidBackListener } from "./backStack.js";
import { installNativeInsetsBridge, syncNativeSystemBars } from "./insets.js";
import { checkMobileClientPolicy, triggerNativeInAppUpdate } from "./updateCheck.js";

function isDarkThemeAttr(themeName) {
  return themeName === "night" || themeName === "sunset";
}

/**
 * Isolated native runtime bootstrapper mounted once inside HashRouter.
 * Completely inert (renders null, registers no native listeners) on Web.
 */
export function MobileRuntimeBootstrap() {
  const navigate = useNavigate();
  const { locale } = useI18n();
  const [exitToast, setExitToast] = useState(false);
  const [policyState, setPolicyState] = useState(null);
  const [dismissedOptional, setDismissedOptional] = useState(false);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    void getAppVersionInfo();
    const removeInsets = installNativeInsetsBridge();
    const splash = getPlugin("SplashScreen");
    if (splash && typeof splash.hide === "function") {
      void Promise.resolve(splash.hide()).catch(() => {});
    }

    const removeBack = installAndroidBackListener({
      onNavigateBack: () => navigate(-1),
      onExitHint: () => {
        setExitToast(true);
        window.setTimeout(() => setExitToast(false), 2000);
      },
    });

    // Handle Android App Links (e.g. https://lockin.ly/#/notifications or deep links)
    let removeUrlListener = () => {};
    const appPlugin = getPlugin("App");
    if (appPlugin && typeof appPlugin.addListener === "function") {
      const p = Promise.resolve(
        appPlugin.addListener("appUrlOpen", (event) => {
          try {
            const parsed = new URL(String(event?.url || ""));
            const target = parsed.hash && parsed.hash.startsWith("#/")
              ? parsed.hash.slice(1)
              : parsed.pathname && parsed.pathname !== "/"
                ? `${parsed.pathname}${parsed.search}`
                : "";
            if (target && target.startsWith("/")) {
              navigate(target);
            }
          } catch {
            // Ignore malformed external URLs.
          }
        })
      ).catch(() => null);
      removeUrlListener = () => {
        void p.then((handle) => handle?.remove?.()).catch(() => {});
      };
    }

    void checkMobileClientPolicy().then((result) => {
      if (result.status !== "ok") setPolicyState(result);
    });

    return () => {
      removeInsets();
      removeBack();
      removeUrlListener();
    };
  }, [navigate]);

  useEffect(() => {
    if (!isAndroidApp() || typeof document === "undefined") return undefined;
    const sync = () => {
      syncNativeSystemBars({ isDark: isDarkThemeAttr(document.documentElement.dataset.theme || "night") });
    };
    sync();
    if (typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  if (!isNativeApp()) return null;

  const isAr = locale === "ar";
  const showMandatory = policyState?.status === "mandatory_update";
  const showMaintenance = policyState?.status === "maintenance";
  const showOptional = policyState?.status === "optional_update" && !dismissedOptional;

  return (
    <>
      {exitToast ? (
        <div className="lockin-mobile-exit-toast" role="status" aria-live="polite">
          {isAr ? "اضغط رجوع مرة أخرى للخروج من Lock-in" : "Press back again to exit Lock-in"}
        </div>
      ) : null}

      {showOptional ? (
        <aside className="lockin-mobile-update-banner" role="status" aria-live="polite">
          <p>
            {isAr
              ? (policyState.config?.update_message_ar || "يتوفر تحديث جديد لتطبيق Lock-in.")
              : (policyState.config?.update_message_en || "A new Lock-in update is available.")}
          </p>
          <div className="lockin-mobile-update-actions">
            <button type="button" className="btn btn-outline compact" onClick={() => setDismissedOptional(true)}>
              {isAr ? "لاحقاً" : "Later"}
            </button>
            <button
              type="button"
              className="btn btn-primary compact"
              onClick={() => {
                void triggerNativeInAppUpdate({
                  immediate: false,
                  fallbackStoreUrl: policyState.config?.store_url || "",
                });
              }}
            >
              {isAr ? "تحديث" : "Update"}
            </button>
          </div>
        </aside>
      ) : null}

      {showMandatory || showMaintenance ? (
        <div className="lockin-mobile-blocking-sheet" role="alertdialog" aria-modal="true">
          <div className="lockin-mobile-blocking-card">
            <h2>
              {showMaintenance
                ? (isAr ? "صيانة مجدولة" : "Scheduled Maintenance")
                : (isAr ? "تحديث إلزامي مطلوب" : "Required Update")}
            </h2>
            <p>
              {showMaintenance
                ? (isAr ? policyState.config?.maintenance_message_ar : policyState.config?.maintenance_message_en)
                : (isAr ? policyState.config?.update_message_ar : policyState.config?.update_message_en)}
            </p>
            {showMandatory ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void triggerNativeInAppUpdate({
                    immediate: true,
                    fallbackStoreUrl: policyState.config?.store_url || "",
                  });
                }}
              >
                {isAr ? "تحديث Lock-in الآن" : "Update Lock-in Now"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
