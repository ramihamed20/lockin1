import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

// Keep the legacy runtime and worker from the same maintained package. Load
// the parser separately so the reader UI and PDF engine have independent
// browser cache lifetimes, while concurrent readers share the import.
let libraryPromise;

export function loadPdfLibrary() {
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
