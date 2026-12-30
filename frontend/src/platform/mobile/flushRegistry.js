/**
 * Pending-work flush registry for safe app reloads & updates.
 *
 * Focus Workspace annotations, paper drafts, and active exams register flush
 * callbacks here so neither a PWA reload nor an Android In-App Update restarts
 * the WebView while a local write is still inside its debounce window.
 */

/** @type {Map<string, () => unknown | Promise<unknown>>} */
const flushHooks = new Map();

export function registerBeforeReloadFlush(id, fn) {
  if (!id || typeof fn !== "function") return () => {};
  flushHooks.set(id, fn);
  return () => {
    if (flushHooks.get(id) === fn) flushHooks.delete(id);
  };
}

export async function flushAllPendingWork(timeoutMs = 1500) {
  if (flushHooks.size === 0) return;
  const tasks = [...flushHooks.values()].map((fn) =>
    Promise.resolve()
      .then(() => fn())
      .catch(() => undefined)
  );
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise((resolve) => globalThis.setTimeout(resolve, timeoutMs)),
  ]);
}
