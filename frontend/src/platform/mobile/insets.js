/**
 * Android Edge-to-Edge WindowInsets & StatusBar/NavigationBar bridge.
 *
 * On Android 15/16 (API 35/36) edge-to-edge is enforced without opt-out, and
 * Android WebView does not always populate CSS `env(safe-area-inset-*)`
 * reliably. Kotlin `LockinInsets` pushes real `WindowInsetsCompat` values
 * (systemBars + displayCutout + IME) directly into Lock-in's CSS custom
 * properties so existing responsive layouts adapt automatically.
 */

import { getPlugin, isAndroidApp, isNativeApp } from "./bridge.js";

let installed = false;

function applyInsetsToRoot(insets) {
  if (typeof document === "undefined" || !insets) return;
  const root = document.documentElement;
  const top = Math.max(0, Math.round(Number(insets.top) || 0));
  const right = Math.max(0, Math.round(Number(insets.right) || 0));
  const bottom = Math.max(0, Math.round(Number(insets.bottom) || 0));
  const left = Math.max(0, Math.round(Number(insets.left) || 0));
  const imeBottom = Math.max(0, Math.round(Number(insets.imeBottom) || 0));

  root.style.setProperty("--safe-top", `${top}px`);
  root.style.setProperty("--safe-right", `${right}px`);
  root.style.setProperty("--safe-bottom", `${bottom}px`);
  root.style.setProperty("--safe-left", `${left}px`);
  root.style.setProperty("--native-ime-bottom", `${imeBottom}px`);
  if (imeBottom >= 100) {
    root.style.setProperty("--keyboard-inset", `${imeBottom}px`);
    root.dataset.keyboard = "open";
  } else if (root.dataset.keyboard === "open" && imeBottom === 0) {
    root.style.setProperty("--keyboard-inset", "0px");
    delete root.dataset.keyboard;
  }
}

export function syncNativeSystemBars({ isDark = true, backgroundColor = "" } = {}) {
  if (!isNativeApp()) return;
  const insetsPlugin = getPlugin("LockinInsets");
  if (insetsPlugin && typeof insetsPlugin.setSystemBarAppearance === "function") {
    void Promise.resolve(
      insetsPlugin.setSystemBarAppearance({
        isDark: Boolean(isDark),
        backgroundColor: String(backgroundColor || ""),
      })
    ).catch(() => {});
    return;
  }
  const statusBar = getPlugin("StatusBar");
  if (statusBar && typeof statusBar.setStyle === "function") {
    void Promise.resolve(
      statusBar.setStyle({ style: isDark ? "DARK" : "LIGHT" })
    ).catch(() => {});
  }
}

export function installNativeInsetsBridge() {
  if (installed || !isAndroidApp() || typeof document === "undefined") return () => {};
  installed = true;
  document.documentElement.classList.add("lockin-native-app", "lockin-native-android");

  const insetsPlugin = getPlugin("LockinInsets");
  if (!insetsPlugin) return () => {};

  if (typeof insetsPlugin.getInsets === "function") {
    void Promise.resolve(insetsPlugin.getInsets())
      .then((res) => applyInsetsToRoot(res))
      .catch(() => {});
  }

  let removeListener = () => {};
  if (typeof insetsPlugin.addListener === "function") {
    const p = Promise.resolve(
      insetsPlugin.addListener("insetsChanged", (res) => applyInsetsToRoot(res))
    ).catch(() => null);
    removeListener = () => {
      void p.then((handle) => handle?.remove?.()).catch(() => {});
    };
  }

  return () => {
    installed = false;
    removeListener();
  };
}
