/**
 * Feature-detected compatibility and progressive enhancement for older Apple
 * devices (iPhone 6s/7/8/X/XR/XS, older iPads, iOS/iPadOS 15–16 Safari & PWA).
 *
 * - Never polyfills APIs that the browser already implements natively.
 * - Preserves full modern visuals and rendering budgets on newer devices.
 * - Keeps the runtime footprint tiny so entry bundle budgets stay green.
 */
function installPromiseWithResolvers() {
  if (typeof Reflect.get(Promise, "withResolvers") === "function") return;
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: function withResolvers() {
      let resolve;
      let reject;
      const promise = new this((resolvePromise, rejectPromise) => {
        if (resolve !== undefined || reject !== undefined) {
          throw new TypeError("Promise capability already initialized");
        }
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      if (typeof resolve !== "function" || typeof reject !== "function") {
        throw new TypeError("Invalid promise capability");
      }
      return { promise, resolve, reject };
    }
  });
}

function fallbackRandomUUID(cryptoObj) {
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let hex = "";
  for (let i = 0; i < 16; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
    if (i === 3 || i === 5 || i === 7 || i === 9) hex += "-";
  }
  return hex;
}

function fallbackStructuredClone(value, seen = new WeakMap()) {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) {
    const Ctor = /** @type {any} */ (value.constructor);
    return new Ctor(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    value.forEach((v, k) => out.set(fallbackStructuredClone(k, seen), fallbackStructuredClone(v, seen)));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    value.forEach((v) => out.add(fallbackStructuredClone(v, seen)));
    return out;
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    seen.set(value, out);
    for (let i = 0; i < value.length; i += 1) out[i] = fallbackStructuredClone(value[i], seen);
    return out;
  }
  const out = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    out[key] = fallbackStructuredClone(value[key], seen);
  }
  return out;
}

function atPolyfill(index) {
  const len = this.length >>> 0;
  let k = Math.trunc(Number(index)) || 0;
  if (k < 0) k += len;
  if (k < 0 || k >= len) return undefined;
  return this[k];
}

/**
 * Detect whether the current runtime is a legacy Apple WebKit browser (iOS /
 * iPadOS 15–16 Safari or installed PWA) using feature detection first, paired
 * with Apple touch-platform signals.
 */
export function isLegacyAppleWebKit(win = typeof window === "undefined" ? undefined : window) {
  if (!win) return false;
  const nav = win.navigator;
  const ua = String(nav?.userAgent || "");
  const platform = String(nav?.platform || "");
  const maxTouchPoints = Number(nav?.maxTouchPoints) || 0;
  const isAppleTouch = /iPhone|iPad|iPod/i.test(ua)
    || (platform === "MacIntel" && maxTouchPoints > 1);
  if (!isAppleTouch) return false;

  // Feature detection: Safari 17.4+ implements Promise.withResolvers, and
  // Safari 16.4+ implements OffscreenCanvas. Missing OffscreenCanvas or
  // color-mix() indicates iOS/iPadOS 15–16.3 WebKit.
  const supportsColorMix = typeof win.CSS?.supports === "function"
    && win.CSS.supports("color", "color-mix(in srgb, white 50%, black)");
  const hasOffscreenCanvas = typeof win.OffscreenCanvas === "function";
  if (!supportsColorMix || !hasOffscreenCanvas) return true;

  // For iOS/iPadOS 16.4–16.7 (e.g. iPhone 8 / X max OS), check the OS major
  // version only after confirming Apple touch WebKit.
  const osMatch = ua.match(/OS (\d+)_(\d+)/);
  if (osMatch) {
    const major = Number(osMatch[1]);
    if (major > 0 && major <= 16) return true;
  }
  const versionMatch = ua.match(/Version\/(\d+)\.(\d+)/);
  if (versionMatch) {
    const major = Number(versionMatch[1]);
    if (major > 0 && major <= 16) return true;
  }
  return false;
}

/**
 * Detect constrained Apple touch devices (older iPhones 6s/7/8/X/XR/XS and
 * older iPads running iOS/iPadOS 15–16) that benefit from tighter PDF canvas
 * memory caps and lighter compositor blur effects.
 */
export function isConstrainedAppleDevice(win = typeof window === "undefined" ? undefined : window) {
  if (!win) return false;
  if (win.document?.documentElement?.dataset?.legacyApple === "true") return true;
  return isLegacyAppleWebKit(win);
}

/**
 * Install minimal, feature-detected compatibility shims before React mounts.
 * Safe to call multiple times (idempotent).
 */
export function installLegacyAppleCompat(win = typeof globalThis === "undefined" ? undefined : globalThis) {
  if (!win) return { legacyApple: false };

  // Promise.withResolvers (Safari < 17.4, i.e. all iOS/iPadOS 15 and 16).
  installPromiseWithResolvers();

  // Object.hasOwn (Safari < 15.4).
  if (typeof Object.hasOwn !== "function") {
    Object.defineProperty(Object, "hasOwn", {
      configurable: true,
      writable: true,
      value: (obj, prop) => Object.prototype.hasOwnProperty.call(Object(obj), prop)
    });
  }

  // Array.prototype.at & String.prototype.at (Safari < 15.4).
  if (typeof Array.prototype.at !== "function") {
    Object.defineProperty(Array.prototype, "at", {
      configurable: true,
      writable: true,
      value: atPolyfill
    });
  }
  if (typeof String.prototype.at !== "function") {
    Object.defineProperty(String.prototype, "at", {
      configurable: true,
      writable: true,
      value: atPolyfill
    });
  }

  // crypto.randomUUID (Safari < 15.4 or non-secure context).
  try {
    const cryptoObj = win.crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID !== "function") {
      Object.defineProperty(cryptoObj, "randomUUID", {
        configurable: true,
        writable: true,
        value: () => fallbackRandomUUID(cryptoObj)
      });
    }
  } catch {
    // Some locked-down WebViews expose a non-configurable Crypto object.
  }

  // structuredClone (Safari < 15.4).
  if (typeof win.structuredClone !== "function") {
    try {
      Object.defineProperty(win, "structuredClone", {
        configurable: true,
        writable: true,
        value: (value) => fallbackStructuredClone(value)
      });
    } catch {
      // Ignore if globalThis is frozen.
    }
  }

  // HTMLDialogElement.prototype.showModal / close (Safari < 15.4).
  const DialogCtor = /** @type {any} */ (win).HTMLDialogElement;
  if (DialogCtor?.prototype && typeof DialogCtor.prototype.showModal !== "function") {
    DialogCtor.prototype.showModal = function showModalFallback() {
      this.setAttribute("open", "");
      this.dataset.legacyModal = "true";
    };
    if (typeof DialogCtor.prototype.close !== "function") {
      DialogCtor.prototype.close = function closeFallback() {
        this.removeAttribute("open");
        delete this.dataset.legacyModal;
        this.dispatchEvent(new Event("close"));
      };
    }
  }

  const hostWin = /** @type {any} */ (win);
  const legacyApple = isLegacyAppleWebKit(hostWin);
  if (legacyApple && hostWin.document?.documentElement) {
    hostWin.document.documentElement.dataset.legacyApple = "true";
  }
  return { legacyApple };
}
