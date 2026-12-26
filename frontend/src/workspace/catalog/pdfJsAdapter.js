import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { installPdfPromiseCompatibility } from "./pdfCompatibility.js";

// Keep the legacy runtime and worker from the same maintained package. Load
// the parser separately so the reader UI and PDF engine have independent
// browser cache lifetimes, while concurrent readers share the import.
let libraryPromise;
let sharedWorker = null;

export function loadPdfLibrary() {
  // Install before the lazy import executes in the window realm.
  installPdfPromiseCompatibility();
  libraryPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs")
    .then((pdfjsLib) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return pdfjsLib;
    })
    .catch((error) => {
      libraryPromise = undefined;
      throw error;
    });
  return libraryPromise;
}

/**
 * Reuse one PDF.js worker across document opens and sheet switches so each
 * sheet does not pay worker module startup latency or re-import the worker
 * script when offline. Individual loadingTask.destroy() calls free document
 * memory without tearing down the shared worker.
 */
export function getSharedPdfWorker(pdfjsLib) {
  if (!pdfjsLib || typeof pdfjsLib.PDFWorker !== "function") return undefined;
  if (sharedWorker && !sharedWorker.destroyed) return sharedWorker;
  try {
    sharedWorker = new pdfjsLib.PDFWorker({ name: "lockin-pdf-worker" });
    return sharedWorker;
  } catch {
    sharedWorker = null;
    return undefined;
  }
}

export function releaseSharedPdfWorker() {
  const worker = sharedWorker;
  sharedWorker = null;
  if (worker && !worker.destroyed) {
    try { worker.destroy(); } catch { /* ignore */ }
  }
}

