/**
 * Native Android Credential Manager (Google Sign-In & Passkeys), Chrome Custom Tabs
 * (Telegram OIDC / external links), and Android Share Sheet bridge.
 */

import { getPlugin, isNativeApp } from "./bridge.js";

export function isNativeGoogleSignInAvailable() {
  const plugin = getPlugin("LockinAuth");
  return isNativeApp() && Boolean(plugin && typeof plugin.signInWithGoogle === "function");
}

/**
 * Triggers Android Credential Manager Google Sign-In and returns the verified
 * Google OIDC ID token (`credential`) for `POST /api/v1/auth/mobile/google`.
 * @param {string} serverClientId
 */
export async function requestNativeGoogleIdToken(serverClientId) {
  const plugin = getPlugin("LockinAuth");
  if (!plugin || typeof plugin.signInWithGoogle !== "function") {
    throw new Error("Native Google Sign-In is unavailable on this device.");
  }
  const result = await plugin.signInWithGoogle({
    serverClientId: String(serverClientId || "").trim(),
  });
  const idToken = String(result?.idToken || "").trim();
  if (!idToken) {
    throw new Error("Google Sign-In was cancelled.");
  }
  return idToken;
}

export async function openExternalInAppBrowser(url) {
  const safeUrl = String(url || "").trim();
  if (!/^https?:\/\//i.test(safeUrl)) return false;
  const browser = getPlugin("Browser");
  if (isNativeApp() && browser && typeof browser.open === "function") {
    await browser.open({ url: safeUrl });
    return true;
  }
  if (typeof window !== "undefined") {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
    return true;
  }
  return false;
}

export async function shareNativeContent({ title = "", text = "", url = "" } = {}) {
  const share = getPlugin("Share");
  if (isNativeApp() && share && typeof share.share === "function") {
    await share.share({ title, text, url });
    return true;
  }
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    await navigator.share({ title, text, url });
    return true;
  }
  return false;
}
