/**
 * Native Firebase Cloud Messaging (FCM) push registration bridge for Capacitor.
 */

import { getAppVersionInfo, getMobilePlatform, getPlugin, isAndroidApp, isNativeApp } from "./bridge.js";

let registeredToken = "";
let listenersBound = false;

/**
 * @param {{ request?: (path: string, opts?: Record<string, any>) => Promise<any>, locale?: string, onOpenInbox?: () => void }} [options]
 */
export async function syncNativePushRegistration({ request, locale = "ar", onOpenInbox } = {}) {
  if (!isNativeApp() || typeof request !== "function") return false;
  const push = getPlugin("PushNotifications");
  if (!push || typeof push.checkPermissions !== "function") return false;

  try {
    // On Android, Capacitor's native register() can throw outside the JS promise
    // when Firebase has no default app (e.g. the signed closed-testing build).
    // Fail closed before calling ANY push methods. Do not rely on JS catch alone.
    if (isAndroidApp()) {
      const info = await getPlugin("LockinDeviceInfo")?.getInfo?.();
      if (info?.nativePushAvailable !== true) return false;
    }
    let perm = await push.checkPermissions();
    if (perm?.receive === "prompt" || perm?.receive === "prompt-with-rationale") {
      perm = await push.requestPermissions();
    }
    if (perm?.receive !== "granted") return false;

    if (!listenersBound && typeof push.addListener === "function") {
      listenersBound = true;
      void push.addListener("registration", async (tokenEvent) => {
        const token = String(tokenEvent?.value || "").trim();
        if (!token) return;
        registeredToken = token;
        const info = await getAppVersionInfo().catch(() => null);
        await request("/notifications/mobile-push", {
          method: "POST",
          body: {
            device_token: token,
            platform: getMobilePlatform(),
            app_version: info?.versionName || "",
            locale: locale === "en" ? "en" : "ar",
          },
        }).catch(() => {});
      });
      void push.addListener("pushNotificationActionPerformed", () => {
        if (typeof onOpenInbox === "function") onOpenInbox();
      });
    }

    await push.register();
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{ request?: (path: string, opts?: Record<string, any>) => Promise<any> }} [options]
 */
export async function unregisterNativePush({ request } = {}) {
  if (!isNativeApp() || !registeredToken || typeof request !== "function") return;
  const token = registeredToken;
  registeredToken = "";
  await request("/notifications/mobile-push", {
    method: "DELETE",
    body: { device_token: token },
  }).catch(() => {});
}
