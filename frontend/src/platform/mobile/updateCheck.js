/**
 * Mobile update policy & Google Play In-App Updates coordinator.
 *
 * Fetches `/api/v1/client/config?platform=android`, compares against the
 * installed native `versionCode`, and classifies state into:
 * - `"ok"`
 * - `"maintenance"`
 * - `"optional_update"` (Flexible In-App Update)
 * - `"mandatory_update"` (Immediate In-App Update)
 */

import { getAppVersionInfo, getMobilePlatform, getPlugin, isAndroidApp, isNativeApp, resolveMobileApiUrl } from "./bridge.js";
import { flushAllPendingWork } from "./flushRegistry.js";

export async function checkMobileClientPolicy() {
  if (!isNativeApp()) {
    return { status: "ok", config: null, versionInfo: null };
  }
  const versionInfo = await getAppVersionInfo();
  const platform = getMobilePlatform();
  const url = resolveMobileApiUrl(`/api/v1/client/config?platform=${encodeURIComponent(platform)}`);
  try {
    const response = await fetch(url, { method: "GET", cache: "no-store" });
    if (!response.ok) return { status: "ok", config: null, versionInfo };
    const config = await response.json();
    if (config?.maintenance_mode) {
      return { status: "maintenance", config, versionInfo };
    }
    const currentCode = Number(versionInfo?.versionCode || 1);
    const minCode = Number(config?.min_version_code || 1);
    const recommendedCode = Number(config?.recommended_version_code || 1);
    if (currentCode < minCode) {
      return { status: "mandatory_update", config, versionInfo };
    }
    if (currentCode < recommendedCode) {
      return { status: "optional_update", config, versionInfo };
    }
    return { status: "ok", config, versionInfo };
  } catch {
    // Offline or transient network error must never lock students out of offline content.
    return { status: "ok", config: null, versionInfo };
  }
}

export async function triggerNativeInAppUpdate({ immediate = false, fallbackStoreUrl = "" } = {}) {
  await flushAllPendingWork();
  if (!isAndroidApp()) return false;
  const plugin = getPlugin("LockinAppUpdate");
  if (plugin && typeof plugin.startUpdate === "function") {
    try {
      const result = await plugin.startUpdate({ immediate: Boolean(immediate) });
      if (result?.started) return true;
    } catch {
      // Fallback to store URL when Play Core update flow is unavailable (e.g. sideloaded Debug APK).
    }
  }
  if (fallbackStoreUrl) {
    const browser = getPlugin("Browser");
    if (browser && typeof browser.open === "function") {
      await browser.open({ url: fallbackStoreUrl }).catch(() => {});
      return true;
    }
  }
  return false;
}
