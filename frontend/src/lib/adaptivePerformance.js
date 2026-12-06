/**
 * Adaptive Performance Engine (Optimization 3.0).
 *
 * Classifies runtime device/network conditions into three conservative profiles:
 *   - "constrained" : Save-Data, slow links (2G/3G/<2 Mbps), low memory (<=2 GiB),
 *                     low core count (<=2), or sustained main-thread long tasks.
 *   - "balanced"    : Default safe profile (including iOS Safari / browsers without
 *                     Network Information or deviceMemory APIs).
 *   - "capable"     : Fast link (>=5 Mbps, <=120 ms RTT, 4G) AND ample memory (>=6 GiB)
 *                     AND healthy main-thread responsiveness.
 *
 * Uses hysteresis when promoting upward so flaky mobile networks never flap
 * between profiles, pauses speculative work when the tab is hidden, and performs
 * zero device fingerprinting or external tracking.
 */

export const PERFORMANCE_PROFILES = Object.freeze({
  CONSTRAINED: "constrained",
  BALANCED: "balanced",
  CAPABLE: "capable"
});

const PROFILE_RANK = Object.freeze({
  constrained: 0,
  balanced: 1,
  capable: 2
});

export const PROFILE_POLICIES = Object.freeze({
  constrained: Object.freeze({
    profile: "constrained",
    allowRoutePrefetch: false,
    allowBackgroundPrefetch: false,
    parallelReaderWarmup: false,
    warmReaderDuringDownload: true,
    maxFullPrepareBytes: 25 * 1024 * 1024,
    pdfOverscanPages: 1,
    pdfRootMarginPercent: 60,
    pdfMaxRenderedCanvases: 5,
    keptWorkspacePanes: 2,
    splitScreenMaxConcurrentDownloads: 1,
    progressThrottleMs: 180
  }),
  balanced: Object.freeze({
    profile: "balanced",
    allowRoutePrefetch: true,
    allowBackgroundPrefetch: true,
    parallelReaderWarmup: true,
    warmReaderDuringDownload: true,
    maxFullPrepareBytes: 60 * 1024 * 1024,
    pdfOverscanPages: 2,
    pdfRootMarginPercent: 90,
    pdfMaxRenderedCanvases: 8,
    keptWorkspacePanes: 3,
    splitScreenMaxConcurrentDownloads: 1,
    progressThrottleMs: 140
  }),
  capable: Object.freeze({
    profile: "capable",
    allowRoutePrefetch: true,
    allowBackgroundPrefetch: true,
    parallelReaderWarmup: true,
    warmReaderDuringDownload: true,
    maxFullPrepareBytes: 120 * 1024 * 1024,
    pdfOverscanPages: 3,
    pdfRootMarginPercent: 110,
    pdfMaxRenderedCanvases: 12,
    keptWorkspacePanes: 4,
    splitScreenMaxConcurrentDownloads: 2,
    progressThrottleMs: 120
  })
});

export const UPGRADE_HYSTERESIS_MS = 15_000;
const LONG_TASK_EWMA_ALPHA = 0.35;
const LONG_TASK_CONSTRAINED_MS = 140;
const LONG_TASK_HEALTHY_MS = 65;

/**
 * Pure classification from explicit signals (testable without browser globals).
 * @param {{
 *   online?: boolean,
 *   saveData?: boolean,
 *   effectiveType?: string,
 *   downlink?: number,
 *   rtt?: number,
 *   deviceMemory?: number,
 *   hardwareConcurrency?: number,
 *   longTaskEwmaMs?: number,
 *   reducedMotion?: boolean
 * }} signals
 * @returns {"constrained" | "balanced" | "capable"}
 */
export function classifyPerformanceProfile(signals = {}) {
  if (signals.online === false || signals.saveData === true) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  const effectiveType = String(signals.effectiveType || "").toLowerCase();
  if (effectiveType === "slow-2g" || effectiveType === "2g" || effectiveType === "3g") {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  if (Number.isFinite(signals.downlink) && signals.downlink > 0 && signals.downlink < 2.0) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  if (Number.isFinite(signals.rtt) && signals.rtt >= 250) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  if (Number.isFinite(signals.deviceMemory) && signals.deviceMemory > 0 && signals.deviceMemory <= 2) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  if (Number.isFinite(signals.hardwareConcurrency) && signals.hardwareConcurrency > 0 && signals.hardwareConcurrency <= 2) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }
  if (Number.isFinite(signals.longTaskEwmaMs) && signals.longTaskEwmaMs >= LONG_TASK_CONSTRAINED_MS) {
    return PERFORMANCE_PROFILES.CONSTRAINED;
  }

  // Promote to "capable" only when positive hardware AND network signals exist.
  // Browsers without Network Information or deviceMemory (e.g. iOS Safari) stay
  // on the conservative "balanced" profile instead of assuming desktop power.
  const hasFastNetwork = (effectiveType === "4g" || !effectiveType)
    && Number.isFinite(signals.downlink) && signals.downlink >= 5
    && (!Number.isFinite(signals.rtt) || signals.rtt <= 120);
  const hasAmpleHardware = Number.isFinite(signals.deviceMemory) && signals.deviceMemory >= 6
    && (!Number.isFinite(signals.hardwareConcurrency) || signals.hardwareConcurrency >= 4);
  const mainThreadHealthy = !Number.isFinite(signals.longTaskEwmaMs) || signals.longTaskEwmaMs <= LONG_TASK_HEALTHY_MS;

  if (hasFastNetwork && hasAmpleHardware && mainThreadHealthy) {
    return PERFORMANCE_PROFILES.CAPABLE;
  }
  return PERFORMANCE_PROFILES.BALANCED;
}

export function readBrowserSignals() {
  const nav = /** @type {any} */ (typeof navigator !== "undefined" ? navigator : null);
  const connection = nav?.connection || nav?.mozConnection || nav?.webkitConnection || null;
  const reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    : false;
  return {
    online: nav ? nav.onLine !== false : true,
    saveData: Boolean(connection?.saveData),
    effectiveType: String(connection?.effectiveType || ""),
    downlink: typeof connection?.downlink === "number" ? connection.downlink : NaN,
    rtt: typeof connection?.rtt === "number" ? connection.rtt : NaN,
    deviceMemory: typeof nav?.deviceMemory === "number" ? nav.deviceMemory : NaN,
    hardwareConcurrency: typeof nav?.hardwareConcurrency === "number" ? nav.hardwareConcurrency : NaN,
    reducedMotion
  };
}

let currentProfile = null;
let candidateUpgrade = null;
let candidateUpgradeSince = 0;
let longTaskEwmaMs = 0;
let installed = false;
let longTaskObserver = null;
const subscribers = new Set();

function notifySubscribers(profile) {
  for (const listener of subscribers) {
    try { listener(profile, PROFILE_POLICIES[profile]); }
    catch { /* subscriber errors never break engine */ }
  }
}

/**
 * Evaluate the current profile with upward hysteresis:
 *   - Downgrades apply immediately (protect weak links / busy CPUs right away).
 *   - Upgrades require the candidate profile to remain stable for UPGRADE_HYSTERESIS_MS.
 * @param {number} [now]
 * @param {object} [overrideSignals]
 */
export function evaluateAdaptiveProfile(now = Date.now(), overrideSignals = null) {
  const signals = {
    ...(overrideSignals || readBrowserSignals()),
    longTaskEwmaMs: longTaskEwmaMs > 0 ? longTaskEwmaMs : undefined
  };
  const target = classifyPerformanceProfile(signals);
  if (currentProfile === null) {
    currentProfile = target;
    candidateUpgrade = null;
    candidateUpgradeSince = 0;
    return currentProfile;
  }
  if (target === currentProfile) {
    candidateUpgrade = null;
    candidateUpgradeSince = 0;
    return currentProfile;
  }
  // Immediate downgrade for safety.
  if (PROFILE_RANK[target] < PROFILE_RANK[currentProfile]) {
    currentProfile = target;
    candidateUpgrade = null;
    candidateUpgradeSince = 0;
    notifySubscribers(currentProfile);
    return currentProfile;
  }
  // Hysteresis for upgrade.
  if (candidateUpgrade !== target) {
    candidateUpgrade = target;
    candidateUpgradeSince = now;
    return currentProfile;
  }
  if (now - candidateUpgradeSince >= UPGRADE_HYSTERESIS_MS) {
    currentProfile = target;
    candidateUpgrade = null;
    candidateUpgradeSince = 0;
    notifySubscribers(currentProfile);
  }
  return currentProfile;
}

export function recordMainThreadLongTask(durationMs, now = Date.now()) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;
  longTaskEwmaMs = longTaskEwmaMs === 0
    ? durationMs
    : (LONG_TASK_EWMA_ALPHA * durationMs) + ((1 - LONG_TASK_EWMA_ALPHA) * longTaskEwmaMs);
  evaluateAdaptiveProfile(now);
}

export function isPageHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function getAdaptiveProfile() {
  return evaluateAdaptiveProfile(Date.now());
}

export function getAdaptivePolicy() {
  const profile = getAdaptiveProfile();
  const base = PROFILE_POLICIES[profile] || PROFILE_POLICIES.balanced;
  if (isPageHidden()) {
    return {
      ...base,
      allowRoutePrefetch: false,
      allowBackgroundPrefetch: false,
      parallelReaderWarmup: false
    };
  }
  return base;
}

export function subscribeAdaptiveProfile(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

export function installAdaptivePerformanceMonitor() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  evaluateAdaptiveProfile(Date.now());
  const nav = /** @type {any} */ (navigator);
  const connection = nav?.connection || nav?.mozConnection || nav?.webkitConnection;
  const refresh = () => evaluateAdaptiveProfile(Date.now());
  connection?.addEventListener?.("change", refresh);
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
  if (typeof globalThis.PerformanceObserver === "function") {
    try {
      longTaskObserver = new globalThis.PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= 50) recordMainThreadLongTask(entry.duration, Date.now());
        }
      });
      longTaskObserver.observe({ type: "longtask", buffered: false });
    } catch {
      // Safari / WebKit without longtask observer safely skips runtime long-task tracking.
      longTaskObserver = null;
    }
  }
}

export const __testing = Object.freeze({
  reset() {
    currentProfile = null;
    candidateUpgrade = null;
    candidateUpgradeSince = 0;
    longTaskEwmaMs = 0;
    subscribers.clear();
  },
  getLongTaskEwma: () => longTaskEwmaMs
});
