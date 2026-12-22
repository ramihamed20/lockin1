import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { installPdfPromiseCompatibility } from "../src/workspace/catalog/pdfCompatibility.js";

const require = createRequire(import.meta.url);
const workerImport = "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
const workerModule = "\0lockin-pdf-worker-compat";

export function compatiblePdfWorkerSource(source) {
  return `(${installPdfPromiseCompatibility.toString()})();\n${source}`;
}

// Preserve PDF.js's original, self-contained module (including its exports
// for the fake-worker fallback). Emit one content-hashed same-origin asset so
// existing runtime caching, offline warming and CSP continue to work.
export function pdfWorkerCompatibilityPlugin({
  readWorker = () => readFileSync(require.resolve(workerImport.slice(0, -4)), "utf8")
} = {}) {
  let config;
  let devPath;

  return {
    name: "lockin-pdf-worker-compatibility",
    enforce: "pre",
    configResolved(resolved) {
      config = resolved;
      devPath = `${config.base}@lockin/pdf.worker.compat.mjs`;
    },
    resolveId(id) {
      if (id === workerImport) return workerModule;
      return null;
    },
    load(id) {
      if (id !== workerModule) return null;
      if (config.command === "serve") {
        return `export default ${JSON.stringify(devPath)};`;
      }
      const reference = this.emitFile({
        type: "asset",
        name: "pdf.worker.compat.mjs",
        source: compatiblePdfWorkerSource(readWorker())
      });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (new URL(request.url || "/", "http://localhost").pathname !== devPath) return next();
        response.setHeader("Content-Type", "application/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(compatiblePdfWorkerSource(readWorker()));
      });
    }
  };
}
