import { useCallback, useEffect, useRef, useState } from "react";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { normalizeUserError } from "../lib/errors.js";
import { withE2eFixtureSheets } from "../lib/materialCatalog.js";
import { offlineDatabase } from "../offline/database.js";
import { offlineAccessStatus } from "../offline/lease.js";

/* global __E2E_CATALOG_MATERIALS__ */
// The E2E bundle is deliberately a separate, non-deployable artifact. Its
// Focus specs mock only the protected document endpoint and provide sheets at
// build time, so a deliberately unused /catalog/materials request must not
// hide those fixtures behind a production error screen.
const E2E_FIXTURE_BUILD = typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && __E2E_CATALOG_MATERIALS__ !== null;

/**
 * One directory, shared by every screen that needs it.
 *
 * Four components read this list on the way from Materials to an open sheet,
 * and each used to issue its own request and start again from "nothing loaded".
 * That is what made a correct route show "not found" for a moment and a correct
 * catalogue show "no materials" for a second or two. The entry below is keyed by
 * the enrolment the list belongs to, so navigating between those screens is a
 * cache read and the subject list never blinks out.
 *
 * `loading` and `error` are part of the result on purpose. Every caller has to
 * distinguish "this student has no subjects" from "the list has not arrived",
 * because rendering the second as the first is exactly how a transient failure
 * turned into a page that told students their subjects were gone.
 *
 * @type {Map<string, {promise: Promise<any>, data: any[]|null, error: string}>}
 */
const cache = new Map();

function cacheKey(user, summary = false) {
  return [
    user?.id || "",
    user?.cohort?.id || "",
    user?.cohort?.code || "",
    user?.cohort?.program?.code || "",
    summary ? "summary" : "full"
  ].join("|");
}

function normalize(payload) {
  // The e2e build's fixture sheets join the server's list, since the reader
  // specs' mocked server publishes none. A no-op in every other build.
  return withE2eFixtureSheets(Array.isArray(payload?.results) ? payload.results : []);
}

function load(key, userId, summary = false) {
  const cached = cache.get(key);
  if (cached) return cached;
  const entry = { promise: null, data: null, error: "" };
  entry.promise = (summary && !E2E_FIXTURE_BUILD ? catalogWorkspaceApi.materialSummaries() : catalogWorkspaceApi.materials())
    .then((payload) => {
      entry.data = normalize(payload);
      return entry.data;
    })
    .catch(async (error) => {
      if (error?.status === 0 && userId && (await offlineAccessStatus(userId).catch(() => ({ available: false }))).available) {
        const stored = await offlineDatabase.get(userId, "materials").catch(() => null);
        if (Array.isArray(stored?.results)) {
          entry.data = normalize(stored);
          return entry.data;
        }
      }
      // A failed list is not cached as a result: the next screen, or a retry,
      // must be free to ask again rather than inherit the failure.
      if (cache.get(key) === entry) cache.delete(key);
      entry.error = normalizeUserError(error?.message, "Your subjects could not be loaded.");
      throw error;
    });
  cache.set(key, entry);
  return entry;
}

/** Drop every cached directory. Exported for tests and for a sign-out. */
export function clearCatalogMaterialsCache() {
  cache.clear();
}

/** Warm the shared directory before the student opens Materials. */
export function preloadCatalogMaterials(user, { summary = false } = {}) {
  return load(cacheKey(user, summary), user?.id, summary).promise.catch(() => undefined);
}

function scopeState(key, entry) {
  return entry?.data
    ? { key, loading: false, error: "", materials: entry.data }
    : { key, loading: true, error: "", materials: [] };
}

export function useCatalogMaterials(user, { summary = false } = {}) {
  const key = cacheKey(user, summary);
  const otherKey = cacheKey(user, !summary);
  const cached = cache.get(key);
  // A resolved entry is applied on the first render, so a navigation between
  // catalogue screens has no loading frame at all.
  const [state, setState] = useState(() => scopeState(key, cached));
  // Props can change before passive effects run. Never expose another scope's
  // resolved list; a warmed current scope remains immediately usable.
  const current = state.key === key ? state : scopeState(key, cached);
  const activeKey = useRef(key);
  const requestGeneration = useRef(0);

  const run = useCallback((requestedKey) => {
    activeKey.current = requestedKey;
    const generation = ++requestGeneration.current;
    const entry = load(requestedKey, user?.id, summary);
    if (entry.data) {
      setState(previous => previous.key === requestedKey && !previous.loading && !previous.error && previous.materials === entry.data
        ? previous
        : { key: requestedKey, loading: false, error: "", materials: entry.data });
      return;
    }
    setState((previous) => ({ key: requestedKey, loading: true, error: "", materials: previous.key === requestedKey ? previous.materials : [] }));
    entry.promise
      .then((materials) => {
        if (activeKey.current !== requestedKey || requestGeneration.current !== generation) return;
        setState({ key: requestedKey, loading: false, error: "", materials });
      })
      .catch(() => {
        if (activeKey.current !== requestedKey || requestGeneration.current !== generation) return;
        // The e2e build's reader specs publish nothing from their mocked server,
        // so its fixture sheets have to survive the failed list they never used.
        setState({
          key: requestedKey,
          loading: false,
          error: entry.error,
          materials: E2E_FIXTURE_BUILD ? withE2eFixtureSheets([]) : []
        });
      });
  }, [user?.id, summary]);

  useEffect(() => {
    run(key);
    return () => {
      // Stops a result arriving for an enrolment this component no longer shows.
      activeKey.current = "";
      requestGeneration.current += 1;
    };
  }, [key, run]);

  const reload = useCallback(() => {
    cache.delete(key);
    run(key);
  }, [key, run]);

  // Re-read the directory after the student changed it (an added subject),
  // keeping the current list on screen until the new one arrives.
  const refresh = useCallback(() => {
    const generation = ++requestGeneration.current;
    cache.delete(key);
    cache.delete(otherKey);
    load(key, user?.id, summary).promise
      .then((materials) => {
        if (activeKey.current === key && requestGeneration.current === generation) setState({ key, loading: false, error: "", materials });
      })
      .catch(() => undefined);
  }, [key, otherKey, user?.id, summary]);

  return {
    materials: current.materials,
    loading: current.loading,
    error: E2E_FIXTURE_BUILD ? "" : current.error,
    reload,
    refresh
  };
}
