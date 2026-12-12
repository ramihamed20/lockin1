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

  function schedule(event) {
    const path = target(event)?.getAttribute("data-navigation-intent");
    if (!path || path === pathname || intent.current.path === path || !cache) return;
    const connection = /** @type {{connection?: {saveData?: boolean, effectiveType?: string}}} */ (navigator).connection;
    if (!navigator.onLine || document.hidden || connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || "")) return;
    clear();
    intent.current.path = path;
    const version = intent.current.version;
    intent.current.timer = window.setTimeout(() => {
      void warmNavigationRoute(path);
      if (path === "/materials") {
        void import("./useCatalogMaterials.js").then(({ preloadCatalogMaterials }) => {
          if (intent.current.version === version && !document.hidden) preloadCatalogMaterials(cache, userId);
        }).catch(() => undefined);
      }
    }, DWELL_MS);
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

  // Transferring a read to the clicked destination lets its subscription
  // consume the same in-flight work. Navigation itself is synchronous.
  return {
    onPointerOver: event => { if (event.pointerType === "mouse") schedule(event); },
    onPointerOut: event => {
      if (!intent.current.path) return;
      const link = target(event);
      if (link && !(event.relatedTarget instanceof Node && link.contains(event.relatedTarget))) clear();
    },
    onFocus: event => { if (event.target.matches?.(":focus-visible")) schedule(event); },
    onBlur: event => { if (intent.current.path && target(event)) clear(); },
    onClickCapture: event => clear({ keepInFlight: target(event)?.getAttribute("data-navigation-intent") === intent.current.path })
  };
}
