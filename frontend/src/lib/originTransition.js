import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { currentMotion, MOTION_CHANGE } from "./motionPolicy.js";

/** @type {Promise<void> | null} */
let workspacePreloadPromise = null;

/**
 * Concurrently preloads the Focus Workspace route chunks once a student
 * initiates opening a sheet, preventing React Suspense from flashing an
 * empty/blank route shell during navigation.
 */
export function preloadWorkspaceModules() {
  if (!workspacePreloadPromise) {
    workspacePreloadPromise = Promise.all([
      import("../workspace/catalog/WorkspaceKeepAlive.jsx"),
      import("../pages/CatalogFocusWorkspace.jsx")
    ])
      .then(() => undefined)
      .catch(() => {
        // Allow retry if a transient network error occurred.
        workspacePreloadPromise = null;
      });
  }
  return workspacePreloadPromise;
}

/** @type {{ cancel: () => void } | null} */
let activeOriginTransition = null;

/** @type {Map<string, { rect: { left: number, top: number, right: number, bottom: number, width: number, height: number }, radius: string, timestamp: number }>} */
const originHistory = new Map();

export function cancelActiveOriginTransition() {
  activeOriginTransition?.cancel();
}

export function getLastOrigin(routeKey) {
  if (!routeKey) return null;
  const entry = originHistory.get(routeKey);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > 30 * 60 * 1000) {
    originHistory.delete(routeKey);
    return null;
  }
  return entry;
}

/**
 * Captures the visual bounding box and corner radius of a trigger element.
 * Returns null if the element is detached or zero-sized.
 */
export function captureOriginRect(triggerEl) {
  if (!triggerEl || typeof triggerEl.getBoundingClientRect !== "function") return null;
  const rect = triggerEl.getBoundingClientRect();
  if (!rect || rect.width <= 1 || rect.height <= 1) return null;
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) return null;
  let radius = "16px";
  try {
    const computed = window.getComputedStyle(triggerEl).borderRadius;
    if (computed && computed !== "0px") radius = computed.split(" ")[0];
  } catch {
    // Keep default radius.
  }
  return {
    rect: {
      left: Math.max(0, Math.min(vw, rect.left)),
      top: Math.max(0, Math.min(vh, rect.top)),
      right: Math.max(0, Math.min(vw, rect.right)),
      bottom: Math.max(0, Math.min(vh, rect.bottom)),
      width: rect.width,
      height: rect.height
    },
    radius
  };
}

function resolveThemedSurfaceColor() {
  if (typeof window === "undefined" || typeof document === "undefined") return "#f6f7fb";
  const styles = window.getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue("--bg").trim()
    || styles.getPropertyValue("--surface").trim()
    || window.getComputedStyle(document.body).backgroundColor;
  if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
  return document.documentElement.dataset.theme === "dark" ? "#0b0f17" : "#f6f7fb";
}

function resolveAccentBorderColor() {
  if (typeof window === "undefined" || typeof document === "undefined") return "rgba(124, 58, 237, 0.2)";
  const styles = window.getComputedStyle(document.documentElement);
  return styles.getPropertyValue("--border").trim() || "rgba(124, 58, 237, 0.2)";
}

/**
 * Lightweight, theme-safe origin-based route expansion primitive.
 *
 * Uses compositor-only `clip-path: inset(...)` + `opacity` on an inert,
 * aria-hidden themed veil so there is zero layout thrashing, zero blurry text
 * scaling, zero black/white theme flash, and full compatibility across
 * Chromium, Safari/WebKit, and PWA contexts.
 *
 * @param {{
 *   triggerEl?: HTMLElement | null,
 *   origin?: { rect: { left: number, top: number, right: number, bottom: number, width: number, height: number }, radius: string } | null,
 *   routeKey?: string,
 *   preload?: (() => Promise<any>) | null,
 *   navigate: () => void,
 *   expandMs?: number,
 *   revealMs?: number
 * }} options
 */
export function startOriginTransition({
  triggerEl = null,
  origin = null,
  routeKey = "",
  preload = null,
  navigate,
  expandMs = 310,
  revealMs = 150
}) {
  if (typeof navigate !== "function") return Promise.resolve();
  activeOriginTransition?.cancel();

  const captured = origin || captureOriginRect(triggerEl);
  if (captured && routeKey) {
    originHistory.set(routeKey, { ...captured, timestamp: Date.now() });
    if (originHistory.size > 24) {
      const oldestKey = originHistory.keys().next().value;
      if (oldestKey) originHistory.delete(oldestKey);
    }
  }

  const motion = currentMotion();
  const canAnimate = typeof document !== "undefined"
    && typeof window !== "undefined"
    && !document.hidden
    && motion !== "reduced"
    && Boolean(captured)
    && typeof HTMLElement !== "undefined"
    && typeof document.body?.appendChild === "function";

  if (!canAnimate) {
    const waitPreload = preload ? Promise.resolve(preload()).catch(() => undefined) : Promise.resolve();
    return waitPreload.then(() => {
      navigate();
    });
  }

  const isLightMotion = motion === "light";
  const effectiveExpandMs = isLightMotion ? 160 : expandMs;
  const effectiveRevealMs = isLightMotion ? 110 : revealMs;
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const { rect, radius } = captured;
  const topInset = Math.max(0, Math.round(rect.top));
  const rightInset = Math.max(0, Math.round(vw - rect.right));
  const bottomInset = Math.max(0, Math.round(vh - rect.bottom));
  const leftInset = Math.max(0, Math.round(rect.left));

  const veil = document.createElement("div");
  veil.className = "lockin-origin-veil";
  veil.setAttribute("aria-hidden", "true");
  veil.setAttribute("inert", "");
  veil.dataset.originRoute = routeKey || "";
  veil.style.cssText = [
    "position:fixed",
    "inset:0",
    "z-index:2147482000",
    "pointer-events:none",
    `background:${resolveThemedSurfaceColor()}`,
    `box-shadow:inset 0 0 0 1px ${resolveAccentBorderColor()}`,
    `clip-path:inset(${topInset}px ${rightInset}px ${bottomInset}px ${leftInset}px round ${radius})`,
    "opacity:0.94",
    "will-change:clip-path,opacity"
  ].join(";");
  document.body.appendChild(veil);

  let settled = false;
  let navigated = false;
  /** @type {Animation | null} */
  let expandAnim = null;
  /** @type {Animation | null} */
  let revealAnim = null;
  let fallbackTimer = 0;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    window.clearTimeout(fallbackTimer);
    expandAnim?.cancel();
    revealAnim?.cancel();
    veil.remove();
    window.removeEventListener("popstate", cancel);
    window.removeEventListener(MOTION_CHANGE, cancel);
    document.removeEventListener("visibilitychange", onVisibility);
    if (activeOriginTransition?.cancel === cancel) activeOriginTransition = null;
  };

  const cancel = () => {
    if (!navigated) {
      navigated = true;
      try { navigate(); } catch { /* ignore */ }
    }
    cleanup();
  };

  const onVisibility = () => {
    if (document.hidden) cancel();
  };

  activeOriginTransition = { cancel };
  window.addEventListener("popstate", cancel, { once: true });
  window.addEventListener(MOTION_CHANGE, cancel, { once: true });
  document.addEventListener("visibilitychange", onVisibility);
  // Bounded safety ceiling so a stalled animation or chunk can never leave a ghost veil.
  fallbackTimer = window.setTimeout(cleanup, effectiveExpandMs + effectiveRevealMs + 350);

  const preloadPromise = preload ? Promise.resolve(preload()).catch(() => undefined) : Promise.resolve();

  const expandPromise = typeof veil.animate === "function"
    ? (() => {
      expandAnim = veil.animate(
        [
          {
            clipPath: `inset(${topInset}px ${rightInset}px ${bottomInset}px ${leftInset}px round ${radius})`,
            opacity: 0.94
          },
          {
            clipPath: "inset(0px 0px 0px 0px round 0px)",
            opacity: 1
          }
        ],
        {
          duration: effectiveExpandMs,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards"
        }
      );
      return expandAnim.finished.catch(() => undefined);
    })()
    : Promise.resolve();

  // Navigate as soon as preloaded chunks are ready and the expansion has covered the viewport.
  return Promise.all([preloadPromise, expandPromise]).then(() => {
    if (settled) return;
    if (!navigated) {
      navigated = true;
      navigate();
    }
    // Wait one animation frame for React to paint the destination surface underneath the veil,
    // then cross-fade the veil away smoothly.
    return new Promise((resolve) => {
      window.requestAnimationFrame(() => {
        if (settled) { resolve(); return; }
        if (typeof veil.animate === "function") {
          revealAnim = veil.animate(
            [{ opacity: 1 }, { opacity: 0 }],
            {
              duration: effectiveRevealMs,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              fill: "forwards"
            }
          );
          void revealAnim.finished.then(() => { cleanup(); resolve(); }, () => { cleanup(); resolve(); });
        } else {
          cleanup();
          resolve();
        }
      });
    });
  });
}

/**
 * React hook returning an onClick handler factory for eligible drill-down links
 * that expands smoothly from the clicked card/button into the destination route.
 */
export function useOriginNavigate() {
  const navigate = useNavigate();
  return useCallback((to, { state = undefined, preload = null } = {}) => (event) => {
    if (
      event.defaultPrevented
      || event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) return;
    event.preventDefault();
    const triggerEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    void startOriginTransition({
      triggerEl,
      routeKey: String(to || ""),
      preload,
      navigate: () => navigate(to, state !== undefined ? { state } : undefined)
    });
  }, [navigate]);
}
