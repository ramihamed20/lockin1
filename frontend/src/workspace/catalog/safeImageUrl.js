/**
 * Converts stored `data:image/*` annotation URLs into cached `blob:` URLs so
 * SVG `<image href="...">` and `<img>` elements render cleanly under strict
 * production CSP (`img-src 'self' blob:`) without changing the persisted or
 * synced `data:image/...;base64,...` payload format.
 */

const DATA_IMAGE_PATTERN = /^data:(image\/(?:png|jpeg|webp|gif))(;base64)?,(.*)$/is;
const MAX_CACHE_ENTRIES = 256;

/** @type {Map<string, string>} */
const blobUrlCache = new Map();

/**
 * Decodes a validated image data URL into a Blob.
 * @param {string} src
 * @returns {Blob | null}
 */
export function imageDataUrlToBlob(src) {
  const match = DATA_IMAGE_PATTERN.exec(String(src || ""));
  if (!match) return null;
  const [, mimeType, isBase64, payload] = match;
  try {
    const binary = isBase64 ? globalThis.atob(payload) : decodeURIComponent(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mimeType.toLowerCase() });
  } catch {
    return null;
  }
}

/**
 * Returns a CSP-safe `blob:` URL for a `data:image/*` URI, caching the URL by
 * source string so re-renders across zoom/scroll never leak or flicker.
 * Falls back to the original `src` when `URL.createObjectURL` is unavailable
 * (e.g., non-browser unit test environments) or for already-safe URLs.
 *
 * @param {string} src
 * @returns {string}
 */
export function safeImageHref(src) {
  if (typeof src !== "string" || !src) return "";
  if (!src.startsWith("data:")) return src;
  if (typeof globalThis.URL?.createObjectURL !== "function" || typeof globalThis.Blob !== "function") {
    return src;
  }
  const cached = blobUrlCache.get(src);
  if (cached) {
    // Refresh LRU order.
    blobUrlCache.delete(src);
    blobUrlCache.set(src, cached);
    return cached;
  }
  const blob = imageDataUrlToBlob(src);
  if (!blob) return src;
  const objectUrl = globalThis.URL.createObjectURL(blob);
  blobUrlCache.set(src, objectUrl);
  if (blobUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestUrl = blobUrlCache.get(oldestKey);
      blobUrlCache.delete(oldestKey);
      if (oldestUrl && typeof globalThis.URL.revokeObjectURL === "function") {
        globalThis.URL.revokeObjectURL(oldestUrl);
      }
    }
  }
  return objectUrl;
}

/** Clears cached blob URLs (useful for deterministic unit tests). */
export function clearSafeImageHrefCache() {
  for (const url of blobUrlCache.values()) {
    if (typeof globalThis.URL?.revokeObjectURL === "function") {
      globalThis.URL.revokeObjectURL(url);
    }
  }
  blobUrlCache.clear();
}
