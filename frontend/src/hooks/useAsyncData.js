import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { normalizeUserError } from "../lib/errors.js";

import { useNavigationCache } from "./navigationData.js";
import { EMPTY_READ } from "../lib/navigationCache.js";

/**
 * Load data for the lifetime of a component.
 *
 * The loader is given an `AbortSignal`. Pass it to `request` and the transport
 * is cancelled when the component unmounts or the dependencies change, instead
 * of running to completion against a result nobody will read. A loader that
 * ignores the signal still behaves exactly as before -- the stale result is
 * discarded, it is just not cancelled.
 *
 * Only reads belong here. A loader that performs a write should not be
 * cancelled by a navigation, because the write may already have happened on the
 * server; those calls own their own lifetime and do not pass this signal.
 *
 * `keepPreviousData` is for lists refined in place (search, filters, paging):
 * once something has loaded, a refetch keeps showing it with `refreshing` set
 * instead of dropping back to `loading`, so the screen does not flash to a
 * skeleton on every keystroke. Leave it off wherever the dependencies change
 * *which record* is shown -- a detail view must never display the previous
 * record's data while the next one loads.
 *
 * `reload()` always keeps what is on screen. It asks for the same record
 * again (after a save, a retry, a pull to refresh), so showing it while the
 * fresh copy arrives is never showing the wrong thing -- and the page no
 * longer collapses to a skeleton and back after every action.
 *
 * `cacheKey` is for screens a student moves between (Questions, Review,
 * Progress...). Returning to one shows what it showed last time at once, with
 * `refreshing` set while a fresh copy loads in the background, instead of a
 * loading screen on repeat visits. The signed-in shell owns the account scope.
 * The key identifies the resource and all of its filters within that scope.
 *
 * @param {(signal: AbortSignal) => Promise<any>} loader
 * @param {unknown[]} deps
 * @param {{ keepPreviousData?: boolean, retainOnError?: boolean, cacheKey?: string, freshMs?: number, maxAge?: number }} [options]
 */
export function useAsyncData(loader, deps = [], { keepPreviousData = false, retainOnError = false, cacheKey = "", freshMs, maxAge } = {}) {
  const scope = useNavigationCache();
  const scopedRead = Boolean(cacheKey) && scope !== undefined;
  const cache = scopedRead ? scope : null;
  // The resource key describes the bound loader. An old subscription must
  // never use a new render's loader to write a different record to its key.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useMemo(() => loader, [cache, cacheKey]);
  const subscribe = useCallback((listener) => cache?.subscribe(cacheKey, listener, read, { freshMs, maxAge }) ?? (() => {}), [cache, cacheKey, freshMs, maxAge, read]);
  const snapshot = useCallback(() => cache?.snapshot(cacheKey) ?? EMPTY_READ, [cache, cacheKey]);
  const shared = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [state, setState] = useState({ ...EMPTY_READ, data: /** @type {any} */ (null), errorDetails: /** @type {any} */ (null), ownerDeps: /** @type {unknown[] | null} */ (null) });
  const [reloadVersion, setReloadVersion] = useState(0);
  const lastRun = useRef({ deps: /** @type {unknown[] | null} */ (null), reloadVersion: 0 });

  /* eslint-disable react-hooks/exhaustive-deps -- callers provide the loader's semantic dependency list */
  useEffect(() => {
    if (scopedRead) return undefined;
    let active = true;
    const controller = typeof AbortController === "undefined" ? null : new AbortController();
    const previous = lastRun.current;
    const sameRecord = previous.deps !== null
      && previous.deps.length === deps.length
      && previous.deps.every((value, index) => Object.is(value, deps[index]));
    const reloadOnly = sameRecord && previous.reloadVersion !== reloadVersion;
    lastRun.current = { deps, reloadVersion };
    setState((prev) => {
      const keep = prev.data !== null
        && (reloadOnly || (keepPreviousData && (!prev.error || retainOnError)));
      return keep
        ? { ...prev, ownerDeps: deps, loading: false, refreshing: true }
        : { ...EMPTY_READ, ownerDeps: deps, loading: true, refreshing: false, error: "", errorDetails: null };
    });
    Promise.resolve()
      .then(() => loader(controller?.signal))
      .then((data) => {
        if (!active) return;
        setState({ ownerDeps: deps, loading: false, refreshing: false, error: "", errorDetails: /** @type {any} */ (null), data });
      })
      .catch((error) => {
        // A cancelled request is not a failure the reader should see: it was
        // this hook that cancelled it, and whatever replaced it owns the screen.
        if (!active || error?.code === "aborted" || error?.name === "AbortError") return;
        setState((prev) => ({
          ownerDeps: deps,
          loading: false,
          refreshing: false,
          error: normalizeUserError(error?.message, "This information could not be loaded."),
          errorDetails: error,
          // Opt-in read-only lists may stay usable during a connectivity
          // failure. Authorization, validation and missing-record errors clear
          // the previous data immediately.
          data: retainOnError && keepPreviousData && (error?.status === 0 || error?.status >= 500) ? prev.data : null
        }));
      });
    return () => {
      active = false;
      controller?.abort();
    };
  }, [...deps, reloadVersion, scopedRead]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const reload = useCallback(() => {
    if (cache) cache.reload(cacheKey, read, { freshMs, maxAge });
    else if (!scopedRead) setReloadVersion((current) => current + 1);
  }, [cache, cacheKey, freshMs, maxAge, read, scopedRead]);

  // A prop change commits before the passive loader effect runs. Do not
  // expose the preceding record in that render (unless explicitly retaining
  // an in-place filtered list). Scope-bound consumers use the shared cache.
  const currentRecord = state.ownerDeps?.length === deps.length
    && state.ownerDeps.every((value, index) => Object.is(value, deps[index]));
  const current = currentRecord || keepPreviousData ? state : EMPTY_READ;
  return {
    ...(scopedRead ? shared : current),
    reload
  };
}

/**
 * The value, once it has stopped changing for `delay` milliseconds. Search
 * fields use it so a request is sent for what the reader typed, not for every
 * letter on the way there.
 *
 * @template T
 * @param {T} value
 * @param {number} [delay]
 * @returns {T}
 */
export function useDebouncedValue(value, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(value, settled)) return undefined;
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay, settled]);
  return settled;
}
