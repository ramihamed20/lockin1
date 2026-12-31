import { normalizeUserError } from "./errors.js";

// Values live in the signed-in shell, never in browser storage. Keys identify
// resources inside that shell's account, enrolment and locale.
/** @type {Readonly<{loading: boolean, refreshing: boolean, error: string, errorDetails: any, data: any}>} */
export const EMPTY_READ = Object.freeze({ loading: true, refreshing: false, error: "", errorDetails: null, data: null });
export const READ_FRESH_MS = 8_000;
const MAX_AGE_MS = 60_000;
const ENTRY_LIMIT = 32;

export function createNavigationCache({ now = Date.now } = {}) {
  const entries = new Map();
  let speculation;

  function publish(entry, snapshot) {
    entry.snapshot = snapshot;
    entry.readers.forEach((listener) => listener());
  }

  function cancel(entry) {
    const pending = entry.pending;
    entry.pending = null;
    pending?.abort();
    if (entry.snapshot.refreshing) publish(entry, { ...entry.snapshot, refreshing: false });
  }

  function prune() {
    for (const [key, entry] of entries) {
      if (entry.readers.size || entry.pending) continue;
      if (entries.size > ENTRY_LIMIT || !entry.savedAt || now() - entry.savedAt >= entry.maxAge) entries.delete(key);
    }
  }

  function get(key) {
    let entry = entries.get(key);
    if (!entry) {
      entry = { snapshot: EMPTY_READ, readers: new Set(), savedAt: 0, pending: null, maxAge: MAX_AGE_MS, read: null };
      entries.set(key, entry);
    }
    return entry;
  }

  function run(entry, read, { force = false, freshMs = READ_FRESH_MS, maxAge = MAX_AGE_MS } = {}) {
    if (entry.pending) return;
    if (!force && entry.savedAt && now() - entry.savedAt < freshMs) return;
    const controller = new AbortController();
    const retained = entry.savedAt && now() - entry.savedAt < maxAge ? entry.snapshot.data : null;
    entry.pending = controller;
    entry.maxAge = maxAge;
    publish(entry, retained === null ? EMPTY_READ : { ...EMPTY_READ, loading: false, refreshing: true, data: retained });
    Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      return read(controller.signal);
    }).then((data) => {
      if (entry.pending !== controller) return;
      entry.savedAt = now();
      publish(entry, { ...EMPTY_READ, loading: false, data });
    }, (error) => {
      if (entry.pending !== controller) return;
      entry.savedAt = 0;
      publish(entry, { ...EMPTY_READ, loading: false, error: normalizeUserError(error?.message, "This information could not be loaded."), errorDetails: error });
    }).finally(() => {
      if (entry.pending === controller) entry.pending = null;
      if (speculation?.controller === controller) speculation = undefined;
      prune();
    });
  }

  function release(entry) {
    // The next route can subscribe to the same read in the same React commit.
    // Deferring to the microtask also avoids abort/restart on Strict Mode replay.
    queueMicrotask(() => {
      if (!entry.readers.size && speculation?.entry !== entry) cancel(entry);
      prune();
    });
  }

  function cancelPrefetch() {
    const entry = speculation?.entry;
    speculation = undefined;
    if (entry) release(entry);
  }

  return {
    snapshot(key) {
      const entry = entries.get(key);
      if (!entry) return EMPTY_READ;
      if (!entry.readers.size && entry.savedAt && now() - entry.savedAt >= entry.maxAge) return EMPTY_READ;
      return entry.snapshot;
    },
    subscribe(key, listener, read, policy) {
      const entry = get(key);
      entry.readers.add(listener);
      // A mounted reader takes ownership of an in-flight speculative read.
      if (speculation?.entry === entry) speculation = undefined;
      entry.read = (force = false) => run(entry, read, { ...policy, force });
      entry.read();
      return () => {
        entry.readers.delete(listener);
        if (!entry.readers.size) entry.read = null;
        release(entry);
      };
    },
    reload(key, read, policy) {
      const entry = get(key);
      // An explicit newer retry supersedes an older in-flight read, even if
      // its underlying transport ignores cancellation.
      cancel(entry);
      run(entry, read, { ...policy, force: true });
    },
    prefetch(key, read, policy) {
      const entry = get(key);
      if (speculation?.entry !== entry) cancelPrefetch();
      if (entry.pending) return;
      run(entry, read, policy);
      if (entry.pending && !entry.readers.size) speculation = { entry, controller: entry.pending };
    },
    cancelPrefetch,
    revalidate() {
      entries.forEach(entry => entry.read?.());
    },
    invalidate(matches, { revalidate = true } = {}) {
      // Refresh the version on next read. Active consumers immediately
      // revalidate and replace any obsolete in-flight response.
      entries.forEach((entry, key) => {
        if (!matches(key)) return;
        cancel(entry);
        if (!entry.readers.size) entries.delete(key);
        else if (revalidate) entry.read?.(true);
        else entry.savedAt = 0;
      });
    },
    clear() {
      speculation = undefined;
      entries.forEach(entry => { cancel(entry); publish(entry, EMPTY_READ); });
      entries.clear();
    }
  };
}


// A mutation evicts the reads it can change. Entitlement and offline lease
// decisions remain in their existing server-authoritative paths.
/** @type {Array<[RegExp, string[]]>} */
const WRITE_DEPENDENCIES = [
  [/^\/study-plan(?:\/|$)/, ["study-plan:", "studyPlanV3:"]],
  [/^\/bookmarks(?:\/|$)/, ["bookmarks:"]],
  [/^\/my-group\/?$/, ["my-group"]],
  [/^\/catalog\/(?:summaries|documents\/[^/]+\/summaries)(?:\/|$)/, ["summaries:"]],
  [/^\/catalog\/added-subjects(?:\/|$)/, ["catalog:", "questions:"]],
  [/^\/catalog\/learn-from-others\/options$/, ["curriculum:"]],
  [/^\/catalog\/practice\/[^/]+\/slides\/[^/]+\/check$/, ["practice-directory:", "review:", "progress:", "ranking:"]],
  [/^\/progression\/rankings\/profile$/, ["ranking:"]],
  [/^\/notifications\/preferences$/, ["settings:notifications"]],
  [/^\/(?:payments|subscriptions|refunds|wallet)(?:\/|$)/, ["billing:", "catalog:subject:", "catalog:full"]],
  [/^\/(?:review-bank|review-queue|weekly-recall|question-attempts|assessments|focus|progress)(?:\/|$)|\/(?:answer|retry)$/, ["review:", "progress:", "ranking:", "study-plan:", "studyPlanV3:"]]
];

export function affectedNavigationReads(path) {
  const matches = WRITE_DEPENDENCIES.filter(([pattern]) => pattern.test(path)).flatMap(([, prefixes]) => prefixes);
  return matches.length ? key => matches.some(prefix => key.startsWith(prefix)) : null;
}
