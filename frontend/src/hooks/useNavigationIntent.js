import { useEffect, useRef } from "react";
import { warmNavigationRoute } from "../lib/navigationRoute.js";
import { useNavigationCache } from "./navigationData.js";

const DWELL_MS = 120;

export function useNavigationIntent(userId, pathname) {
  const cache = useNavigationCache();
  const intent = useRef({ timer: 0, path: "", version: 0 });

  function target(event) {
    return event.target instanceof Element ? event.target.closest("[data-navigation-intent]") : null;
  }

  function clear({ keepInFlight = false } = {}) {
    const current = intent.current;
    window.clearTimeout(current.timer);
    current.path = "";
    current.version += 1;
    if (!keepInFlight) cache?.cancelPrefetch();
  }

  function schedule(event, immediate = false) {
    const path = target(event)?.getAttribute("data-navigation-intent");
    if (!path || path === pathname || intent.current.path === path || !cache) return;
    const connection = /** @type {{connection?: {saveData?: boolean, effectiveType?: string}}} */ (navigator).connection;
    if (!navigator.onLine || document.hidden || connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || "")) return;
    clear();
    intent.current.path = path;
    const version = intent.current.version;
    const start = () => {
      void warmNavigationRoute(path);
      if (path === "/materials") {
        void import("./useCatalogMaterials.js").then(({ preloadCatalogMaterials }) => {
          if (intent.current.version === version && !document.hidden) preloadCatalogMaterials(cache, userId);
        }).catch(() => undefined);
      }
    };
    if (immediate) start();
    else intent.current.timer = window.setTimeout(start, DWELL_MS);
  }

  useEffect(() => {
    const current = intent.current;
    const pause = () => {
      if (!document.hidden) return;
      window.clearTimeout(current.timer);
      current.path = "";
      current.version += 1;
      cache?.cancelPrefetch();
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      window.clearTimeout(current.timer);
      current.path = "";
      current.version += 1;
      cache?.cancelPrefetch();
    };
  }, [cache]);

  // The directory is the primary study destination, now a separate lightweight
  // module. Warm it once after the signed-in shell has painted, including on
  // touch devices where there is no hover. Never gate the actual navigation.
  useEffect(() => {
    if (!cache || !userId) return undefined;
    const connection = /** @type {{connection?: {saveData?: boolean, effectiveType?: string}}} */ (navigator).connection;
    if (!navigator.onLine || document.hidden || connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || "")) return undefined;
    let disposed = false;
    const warm = () => {
      if (disposed || document.hidden || intent.current.path) return;
      void warmNavigationRoute("/materials");
      void import("./useCatalogMaterials.js").then(({ preloadCatalogMaterials }) => {
        if (!disposed && !document.hidden && !intent.current.path) preloadCatalogMaterials(cache, userId);
      }).catch(() => undefined);
    };
    // Give the initial route and its own entrance priority.
    const timer = window.setTimeout(warm, 650);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [cache, userId]);

  // Transferring a read to the clicked destination lets its subscription
  // consume the same in-flight work. Navigation itself is synchronous.
  return {
    onPointerOver: event => { if (event.pointerType === "mouse") schedule(event); },
    onPointerDownCapture: event => { if (event.pointerType !== "mouse" && event.isPrimary) schedule(event, true); },
    onPointerCancel: () => clear(),
    onPointerOut: event => {
      if (event.pointerType !== "mouse" || !intent.current.path) return;
      const link = target(event);
      if (link && !(event.relatedTarget instanceof Node && link.contains(event.relatedTarget))) clear();
    },
    onFocus: event => { if (event.target.matches?.(":focus-visible")) schedule(event); },
    onBlur: event => { if (intent.current.path && target(event)) clear(); },
    onClickCapture: event => clear({ keepInFlight: target(event)?.getAttribute("data-navigation-intent") === intent.current.path })
  };
}
