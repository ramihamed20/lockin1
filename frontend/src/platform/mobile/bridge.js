/**
 * Isolated native platform bridge for Lock-in Android (Capacitor 8) and future iOS.
 *
 * Uses runtime `window.Capacitor` injection so `frontend/package.json` stays
 * free of native dependencies and web bundle size remains unaffected.
 */

const VALID_ORIGINS_RE = /^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i;
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d{1,5})?$/i;

let cachedAppInfo = null;
let pendingAppInfo = null;

export function getCapacitor() {
  if (typeof window === "undefined") return null;
  return /** @type {any} */ (window).Capacitor || null;
}

export function isNativeApp() {
  const cap = getCapacitor();
  try {
    return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
  } catch {
    return false;
  }
}

export function getMobilePlatform() {
  const cap = getCapacitor();
  if (!cap || typeof cap.getPlatform !== "function") return "web";
  const platform = String(cap.getPlatform() || "web").toLowerCase();
  if (platform === "android" || platform === "ios") return platform;
  return "web";
}

export function isAndroidApp() {
  return isNativeApp() && getMobilePlatform() === "android";
}

export function isIosApp() {
  return isNativeApp() && getMobilePlatform() === "ios";
}

export function getPlugin(name) {
  const cap = getCapacitor();
  return cap?.Plugins?.[name] || null;
}

function readEnv(key) {
  const env = /** @type {Record<string, any> | undefined} */ (import.meta.env);
  return env ? env[key] : undefined;
}

/**
 * Returns the configured remote API origin for bundled native builds
 * (e.g. `https://staging.lockin.ly`), or `""` for same-origin web builds.
 */
export function getConfiguredApiOrigin() {
  const raw = String(readEnv("VITE_API_ORIGIN") || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  if (VALID_ORIGINS_RE.test(raw) || LOCAL_DEV_ORIGIN_RE.test(raw)) {
    return raw;
  }
  throw new Error("VITE_API_ORIGIN must be a valid HTTPS origin (or localhost for local dev).");
}

/**
 * Resolves a relative API/file path (e.g. `/api/v1/files/.../view`) against the
 * configured native API origin when running inside Capacitor, or leaves it
 * same-origin on Web.
 */
export function resolveMobileApiUrl(path) {
  const origin = getConfiguredApiOrigin();
  if (!origin || !path || typeof path !== "string") return path;
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith("/")) return `${origin}${path}`;
  return `${origin}/${path}`;
}

export async function getAppVersionInfo() {
  if (cachedAppInfo) return cachedAppInfo;
  if (pendingAppInfo) return pendingAppInfo;

  const fallback = {
    platform: getMobilePlatform(),
    versionName: String(globalThis.__LOCKIN_BUILD__?.version || "0.1.7"),
    versionCode: Number(readEnv("VITE_ANDROID_VERSION_CODE") || 1) || 1,
    deviceName: "",
    totalMemoryMb: typeof navigator !== "undefined" && Number(navigator.deviceMemory)
      ? Math.round(Number(navigator.deviceMemory) * 1024)
      : 0,
    isLowRamDevice: false,
    sdkInt: 0,
  };

  const devicePlugin = getPlugin("LockinDeviceInfo");
  if (!isNativeApp() || !devicePlugin || typeof devicePlugin.getInfo !== "function") {
    cachedAppInfo = fallback;
    return cachedAppInfo;
  }

  pendingAppInfo = Promise.resolve(devicePlugin.getInfo())
    .then((info) => {
      cachedAppInfo = {
        ...fallback,
        ...(info && typeof info === "object" ? info : {}),
      };
      return cachedAppInfo;
    })
    .catch(() => {
      cachedAppInfo = fallback;
      return cachedAppInfo;
    })
    .finally(() => {
      pendingAppInfo = null;
    });

  return pendingAppInfo;
}

export function getCachedAppVersionInfo() {
  return cachedAppInfo;
}

export function mobileClientHeaders() {
  if (!isNativeApp()) return {};
  const info = cachedAppInfo;
  const version = String(info?.versionName || globalThis.__LOCKIN_BUILD__?.version || "0.1.7");
  // Pin the Play distribution marker even before the native version bridge resolves.
  const play = readEnv("VITE_PAYMENT_DISTRIBUTION_MODE") === "consumption_only";
  const reportedVersion = play ? `${version.slice(0, 27)}-play` : version;
  const headers = {
    "X-Lockin-Platform": getMobilePlatform(),
    "X-Lockin-App-Version": reportedVersion,
    "X-Lockin-Build-Code": String(info?.versionCode || 1),
  };
  if (info?.deviceName) {
    headers["X-Lockin-Device"] = String(info.deviceName).slice(0, 80);
  }
  return headers;
}
