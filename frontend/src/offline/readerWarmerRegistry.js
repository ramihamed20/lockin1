let readerWarmer = null;

/**
 * Registers the UI-layer warmer that caches lazy PDF reader chunks and the
 * PDF.js worker into the service worker runtime cache when a student saves an
 * offline PDF. Keeps the offline storage layer decoupled from page modules.
 */
export function registerOfflineReaderWarmer(warmer) {
  readerWarmer = typeof warmer === "function" ? warmer : null;
}

export function warmOfflineReader() {
  return readerWarmer ? readerWarmer() : Promise.resolve();
}
