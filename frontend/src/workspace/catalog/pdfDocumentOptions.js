/**
 * The worker decodes arbitrary student PDFs, including JPEG 2000 and JBIG2
 * scans and fonts that are not embedded. PDF.js loads those resources by URL.
 * Use the package-versioned local files, and its JavaScript image decoders:
 * the strict production CSP deliberately does not allow WebAssembly compilation.
 * @param {string} version
 * @param {string} base
 * @param {string} documentUrl
 */
export function pdfDocumentOptions(version, base, documentUrl) {
  if (!version) return {};
  const root = new URL(`assets/pdf-support-${version}/`, new URL(base, documentUrl));
  return {
    cMapUrl: new URL("cmaps/", root).href,
    standardFontDataUrl: new URL("standard_fonts/", root).href,
    iccUrl: new URL("iccs/", root).href,
    wasmUrl: new URL("wasm/", root).href,
    useWasm: false,
  };
}
