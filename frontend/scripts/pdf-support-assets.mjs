import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

// PDF.js fetches these files by their original names, not Vite hashes.
// Version the directory alongside the matching installed runtime/worker.
export function pdfSupportAssetsPlugin() {
  const packagePath = require.resolve("pdfjs-dist/package.json");
  const root = dirname(packagePath);
  const { version } = JSON.parse(readFileSync(packagePath, "utf8"));
  const prefix = `assets/pdf-support-${version}/`;
  const files = new Map();
  for (const directory of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      if (entry.isFile()) files.set(`${prefix}${directory}/${entry.name}`, join(root, directory, entry.name));
    }
  }
  let base = "/";
  return {
    name: "lockin-pdf-support-assets",
    configResolved(config) { base = config.base; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url || "/", "http://vite.local").pathname;
        const file = pathname.startsWith(base) ? files.get(pathname.slice(base.length)) : null;
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of files) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      }
    }
  };
}
