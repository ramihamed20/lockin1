import { createContext, createElement, useContext, useLayoutEffect, useMemo } from "react";
import { createNavigationCache, affectedNavigationReads } from "../lib/navigationCache.js";
import { onUnauthorized, onSuccessfulWrite } from "../api/client.js";
import { isOffline } from "../lib/connectionState.js";

const NavigationDataContext = createContext(undefined);

export function NavigationDataProvider({ children, scope }) {
  const cache = useMemo(() => {
    // Read scope so a cohort or locale change rotates the cache without
    // remounting the shell, the route tree, or an open workspace.
    return scope ? createNavigationCache() : null;
  }, [scope]);
  useLayoutEffect(() => {
    if (!cache) return undefined;
    const stopUnauthorized = onUnauthorized(() => cache.clear());
    const stopObservingWrites = onSuccessfulWrite(path => {
      const matches = affectedNavigationReads(path);
      if (matches) cache.invalidate(matches);
    });
    const revalidate = () => {
      if (!document.hidden && !isOffline()) cache.revalidate();
    };
    window.addEventListener("online", revalidate);
    const offlineChanged = () => {
      cache.invalidate(key => key.startsWith("review:"));
      cache.invalidate(key => key.startsWith("progress:"), { revalidate: !isOffline() });
    };
    window.addEventListener("lock-in:offline-queued", offlineChanged);
    document.addEventListener("visibilitychange", revalidate);
    return () => {
      window.removeEventListener("online", revalidate);
      window.removeEventListener("lock-in:offline-queued", offlineChanged);
      document.removeEventListener("visibilitychange", revalidate);
      stopUnauthorized();
      stopObservingWrites();
      cache.clear();
    };
  }, [cache]);

  return createElement(NavigationDataContext.Provider, { value: cache }, children);
}

export function useNavigationCache() {
  return useContext(NavigationDataContext);
}
