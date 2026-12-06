/**
 * Feature flag and configuration for Smart Sheet Loading & Secure Local Cache.
 *
 * Reversible via build-time `VITE_SMART_SHEET_LOADING=0` (or runtime diagnostic
 * override `window.__LOCKIN_SMART_SHEET_LOADING__ = false`) without losing any
 * stored annotations, notes, progress, or offline downloads.
 */

export const SMART_SHEET_MAX_CACHE_BYTES = 200 * 1024 * 1024; // 200 MiB ceiling
export const SMART_SHEET_QUOTA_SHARE = 0.20; // Never consume more than 20% of available quota
export const SMART_SHEET_MIN_HEADROOM_BYTES = 50 * 1024 * 1024; // Keep at least 50 MiB free headroom
export const SMART_SHEET_PROGRESS_THROTTLE_MS = 140; // Within 100-250ms smooth update window
export const SMART_SHEET_RESUME_MAX_BYTES = 64 * 1024 * 1024; // Bounded in-memory resume buffer cap
export const SMART_SHEET_RETRY_MAX_ATTEMPTS = 2; // Bounded automatic retries for transient drops
export const SMART_SHEET_RETRY_BASE_MS = 600; // Exponential backoff base (600ms, 1800ms + jitter)

export function isSmartSheetLoadingEnabled() {
  if (typeof window !== "undefined" && typeof window.__LOCKIN_SMART_SHEET_LOADING__ === "boolean") {
    return window.__LOCKIN_SMART_SHEET_LOADING__;
  }
  return import.meta.env?.VITE_SMART_SHEET_LOADING !== "0";
}

export function buildSheetKey({ materialSlug = "", sheetSlug = "", edition = "", pdfUrl = "" } = {}) {
  if (materialSlug && sheetSlug) {
    return edition ? `${materialSlug}/${sheetSlug}#${edition}` : `${materialSlug}/${sheetSlug}`;
  }
  return String(pdfUrl || "").trim();
}

