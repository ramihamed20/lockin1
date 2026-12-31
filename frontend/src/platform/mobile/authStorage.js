/**
 * Native-backed credential storage for Lock-in Android/iOS Bearer sessions.
 *
 * Security boundary:
 * - Tokens are NEVER written to localStorage or sessionStorage.
 * - On native Android, tokens persist exclusively in Kotlin `LockinSecureStorage`
 *   (Android Keystore AES-256-GCM encrypted preferences) and are mirrored only
 *   in volatile JS memory during the active process lifetime.
 */

import { getPlugin, isNativeApp } from "./bridge.js";

const ACCESS_KEY = "lockin.mobile.access_token";
const REFRESH_KEY = "lockin.mobile.refresh_token";
const SESSION_ID_KEY = "lockin.mobile.session_id";
const DEMO_RESTORE_KEY = "lockin.mobile.demo_restore_token";

let hydrated = false;
let hydratingPromise = null;
const memoryStore = {
  accessToken: "",
  refreshToken: "",
  sessionId: "",
  demoRestoreToken: "",
};

function securePlugin() {
  return isNativeApp() ? getPlugin("LockinSecureStorage") : null;
}

export async function hydrateMobileTokens() {
  if (hydrated) return { ...memoryStore };
  if (hydratingPromise) return hydratingPromise;
  const plugin = securePlugin();
  if (!plugin || typeof plugin.get !== "function") {
    hydrated = true;
    return { ...memoryStore };
  }
  hydratingPromise = Promise.all([
    plugin.get({ key: ACCESS_KEY }).catch(() => ({ value: "" })),
    plugin.get({ key: REFRESH_KEY }).catch(() => ({ value: "" })),
    plugin.get({ key: SESSION_ID_KEY }).catch(() => ({ value: "" })),
    plugin.get({ key: DEMO_RESTORE_KEY }).catch(() => ({ value: "" })),
  ])
    .then(([accessRes, refreshRes, sessionRes, demoRes]) => {
      memoryStore.accessToken = String(accessRes?.value || "");
      memoryStore.refreshToken = String(refreshRes?.value || "");
      memoryStore.sessionId = String(sessionRes?.value || "");
      memoryStore.demoRestoreToken = String(demoRes?.value || "");
      hydrated = true;
      return { ...memoryStore };
    })
    .finally(() => {
      hydratingPromise = null;
    });
  return hydratingPromise;
}

export function getMobileAccessToken() {
  return memoryStore.accessToken;
}

export function getMobileRefreshToken() {
  return memoryStore.refreshToken;
}

export function getMobileSessionId() {
  return memoryStore.sessionId;
}

export function getDemoRestoreToken() {
  return memoryStore.demoRestoreToken;
}

export async function saveDemoRestoreToken(token = "") {
  const cleaned = String(token || "").trim();
  memoryStore.demoRestoreToken = cleaned;
  const plugin = securePlugin();
  if (!plugin || typeof plugin.set !== "function") return;
  if (!cleaned) {
    if (typeof plugin.remove === "function") {
      await plugin.remove({ key: DEMO_RESTORE_KEY }).catch(() => {});
    }
    return;
  }
  await plugin.set({ key: DEMO_RESTORE_KEY, value: cleaned }).catch(() => {});
}

export function hasMobileCredentials() {
  return Boolean(memoryStore.accessToken || memoryStore.refreshToken);
}

export async function saveMobileTokens({ accessToken = "", refreshToken = "", sessionId = "" }) {
  memoryStore.accessToken = String(accessToken || "");
  memoryStore.refreshToken = String(refreshToken || "");
  if (sessionId) memoryStore.sessionId = String(sessionId);
  hydrated = true;

  const plugin = securePlugin();
  if (!plugin || typeof plugin.set !== "function") return;
  const ops = [
    plugin.set({ key: ACCESS_KEY, value: memoryStore.accessToken }),
    plugin.set({ key: REFRESH_KEY, value: memoryStore.refreshToken }),
  ];
  if (memoryStore.sessionId) {
    ops.push(plugin.set({ key: SESSION_ID_KEY, value: memoryStore.sessionId }));
  }
  await Promise.all(ops).catch(() => {});
}

export async function clearMobileTokens() {
  memoryStore.accessToken = "";
  memoryStore.refreshToken = "";
  memoryStore.sessionId = "";
  hydrated = true;

  const plugin = securePlugin();
  if (!plugin || typeof plugin.remove !== "function") return;
  await Promise.all([
    plugin.remove({ key: ACCESS_KEY }),
    plugin.remove({ key: REFRESH_KEY }),
    plugin.remove({ key: SESSION_ID_KEY }),
  ]).catch(() => {});
}

export function mobileAuthHeaders() {
  const token = memoryStore.accessToken;
  if (!isNativeApp() || !token) return {};
  return {
    Authorization: `Bearer ${token}`,
    // Companion header survives Staging Nginx Basic Auth stripping Authorization.
    "X-Lockin-Mobile-Token": token,
  };
}
