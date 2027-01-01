let readerWarmPromise = null;

async function waitForServiceWorkerController() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  if (!registration || (!registration.installing && !registration.waiting && !registration.active)) {
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControl);
      globalThis.clearTimeout(timer);
      resolve(value);
    };
    const onControl = () => finish(Boolean(navigator.serviceWorker.controller));
    const timer = globalThis.setTimeout(() => finish(Boolean(navigator.serviceWorker.controller)), 10_000);
    navigator.serviceWorker.addEventListener("controllerchange", onControl, { once: true });
    if (navigator.serviceWorker.controller) finish(true);
  });
}

async function waitForCached(urls) {
  if (typeof caches === "undefined" || !urls.length) return true;
  const deadline = Date.now() + 1_500;
  while (Date.now() < deadline) {
    const matches = await Promise.all(urls.map((url) => caches.match(url).catch(() => undefined)));
    if (matches.every(Boolean)) return true;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 40));
  }
  return false;
}

/**
 * Warms the lazy PDF reader chunks, PDF.js worker, and active shell assets into
 * the service worker runtime cache before a PDF download reports offline-ready
 * so cold offline starts open the reader without precaching ~2.6 MiB upfront.
 */
export function warmOfflinePdfReader() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return Promise.resolve();
  readerWarmPromise ??= (async () => {
    const controlled = await waitForServiceWorkerController();
    if (!controlled) {
      readerWarmPromise = null;
      return;
    }
    const [pdfjsLib] = await Promise.all([
      import("../workspace/catalog/pdfJsAdapter.js").then((mod) => mod.loadPdfLibrary()),
      import("../workspace/catalog/WorkspaceKeepAlive.jsx"),
      import("../pages/CatalogFocusWorkspace.jsx"),
      import("../workspace/assistance/StudyCompanion.jsx"),
      import("../pages/Materials.jsx"),
      import("../pages/Dashboard.jsx")
    ]);
    const workerSrc = pdfjsLib?.GlobalWorkerOptions?.workerSrc;
    const warmUrls = new Set();
    if (pdfjsLib?.version) {
      const { pdfDocumentOptions } = await import("../workspace/catalog/pdfDocumentOptions.js");
      const support = pdfDocumentOptions(pdfjsLib.version, import.meta.env.BASE_URL, document.baseURI);
      if (support.wasmUrl) {
        warmUrls.add(new URL("openjpeg_nowasm_fallback.js", support.wasmUrl).href);
        warmUrls.add(new URL("jbig2_nowasm_fallback.js", support.wasmUrl).href);
      }
    }
    if (typeof workerSrc === "string" && workerSrc) {
      warmUrls.add(new URL(workerSrc, globalThis.location.origin).href);
    }
    if (typeof globalThis.performance?.getEntriesByType === "function") {
      for (const entry of globalThis.performance.getEntriesByType("resource")) {
        if (/\/assets\/[^?#]+\.(?:m?js|css)$/.test(entry.name)) warmUrls.add(entry.name);
      }
    }
    const urlList = [...warmUrls];
    const missing = [];
    for (const url of urlList) {
      const alreadyCached = typeof caches !== "undefined" ? await caches.match(url).catch(() => undefined) : undefined;
      if (!alreadyCached) missing.push(url);
    }
    if (missing.length) {
      const fetched = await Promise.all(missing.map((url) =>
        fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer().then(() => true) : false))
          .catch(() => false)
      ));
      const allCached = fetched.every(Boolean) && await waitForCached(missing);
      if (!allCached) readerWarmPromise = null;
    }
  })().catch(() => {
    readerWarmPromise = null;
  });
  return readerWarmPromise;
}
