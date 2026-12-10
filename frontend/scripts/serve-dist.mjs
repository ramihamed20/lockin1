import { readFileSync, createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createGzip } from "node:zlib";
import { performanceApiResponse } from "./fixtures/performance-api.mjs";
import { extname, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.LOCKIN_TEST_DIST
  ? resolve(fileURLToPath(new URL("../", import.meta.url)), process.env.LOCKIN_TEST_DIST)
  : resolve(fileURLToPath(new URL("../dist/", import.meta.url)));
// Reader fixtures live outside dist/ on purpose: nothing that serves the
// production bundle can reach them, and no build copies them in. Only this
// test server maps a URL onto them. See e2e/fixtures/catalog.js.
const fixtureRoot = resolve(fileURLToPath(new URL("../e2e/fixtures/pdf/", import.meta.url)));
const FIXTURE_PREFIX = "/e2e-fixtures/pdf/";
// The one fixture whose full body is deliberately slow. pdf.js only asks for a
// byte range when the reader needs data the full-body stream has not delivered
// yet, so a document that arrives in one quick burst is read in one GET and
// measures nothing. e2e/pdf-range-requests.spec.js used to force that with
// page-wide CDP throttling, which also throttled the 1.3 MB pdf.js worker chunk
// and so made the outcome depend on how fast the runner booted the worker --
// fast machines measured ranges, slow ones measured none. Pacing this one
// response instead keeps the reader's demand ahead of the stream on any runner,
// and leaves every other asset, and every other spec, at full speed.
const PACED_FIXTURE = "sheet-range.pdf";
const PACED_BYTES_PER_SECOND = 64 * 1024;
const PACE_INTERVAL_MS = 100;
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function publicFile(requestPath) {
  const clean = normalize(requestPath.replace(/^[/\\]+/, ""));
  const candidate = resolve(root, clean);
  return candidate === root || candidate.startsWith(`${root}${sep}`) ? candidate : root;
}

function fixtureFile(pathname) {
  const name = normalize(pathname.slice(FIXTURE_PREFIX.length)).replace(/^[/\\]+/, "");
  const candidate = resolve(fixtureRoot, name);
  if (!candidate.startsWith(`${fixtureRoot}${sep}`) || extname(candidate) !== ".pdf") return null;
  return existsSync(candidate) ? candidate : null;
}

/**
 * Serve a fixture PDF, honouring Range.
 *
 * pdf.js opens a document with a HEAD-like probe and then a burst of ranged
 * reads, and only takes that path when the server advertises byte ranges. The
 * production edge streams private files with ranges, so the tests should
 * exercise the same shape rather than a single full-body GET.
 *
 * Range responses are always served at full speed; only the full body of
 * `PACED_FIXTURE` is paced, for the reason given at that constant.
 */
function writePaced(file, response) {
  const chunkBytes = Math.round((PACED_BYTES_PER_SECOND * PACE_INTERVAL_MS) / 1_000);
  const source = createReadStream(file, { highWaterMark: chunkBytes });
  response.on("close", () => source.destroy());
  (async () => {
    try {
      for await (const piece of source) {
        if (response.writableEnded || response.destroyed) return;
        response.write(piece);
        await new Promise((done) => setTimeout(done, PACE_INTERVAL_MS));
      }
    } catch {
      // The reader closed the connection part way through, which is the normal
      // end of this response: the spec never waits for the whole body.
      return;
    }
    if (!response.writableEnded && !response.destroyed) response.end();
  })();
}

function serveFixture(request, response, file) {
  const total = statSync(file).size;
  const headers = {
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store"
  };
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || "");
  if (!match || (!match[1] && !match[2])) {
    response.writeHead(200, { ...headers, "Content-Length": String(total) });
    if (request.method === "HEAD") return response.end();
    if (file.endsWith(`${sep}${PACED_FIXTURE}`)) return writePaced(file, response);
    return createReadStream(file).pipe(response);
  }
  const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  if (!Number.isFinite(start) || start >= total || start > end) {
    response.writeHead(416, { ...headers, "Content-Range": `bytes */${total}` });
    return response.end();
  }
  response.writeHead(206, {
    ...headers,
    "Content-Range": `bytes ${start}-${end}/${total}`,
    "Content-Length": String(end - start + 1)
  });
  if (request.method === "HEAD") return response.end();
  return createReadStream(file, { start, end }).pipe(response);
}

const server = createServer((request, response) => {
  const url = new URL(request.url || "/", `http://${host}`);
  const pathname = decodeURIComponent(url.pathname);

  if (process.env.LOCKIN_PERFORMANCE_API === "1" && pathname.startsWith("/api/v1/")) {
    const { status, body } = performanceApiResponse(pathname);
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return response.end(JSON.stringify(body));
  }

  if (pathname.startsWith(FIXTURE_PREFIX)) {
    const file = fixtureFile(pathname);
    if (!file) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return response.end("fixture not found");
    }
    return serveFixture(request, response, file);
  }

  const publicRoutes = JSON.parse(readFileSync(resolve(root, "public-search-routes.json"), "utf8"));
  const canonical = publicRoutes.find((path) => pathname === path.slice(0, -1) || pathname === path + "index.html");
  const homeAliases = {
    "/card": "/home/", "/card/": "/home/", "/card/index.html": "/home/",
    "/home": "/home/", "/home/index.html": "/home/",
    "/en": "/en/home/", "/en/": "/en/home/", "/en/card": "/en/home/",
    "/en/card/": "/en/home/", "/en/card/index.html": "/en/home/",
    "/card/en": "/en/home/", "/card/en/": "/en/home/", "/card/en/index.html": "/en/home/",
    "/en/home": "/en/home/", "/en/home/index.html": "/en/home/"
  };
  const redirect = Object.hasOwn(homeAliases, pathname) ? homeAliases[pathname] : canonical;
  if (redirect) {
    response.writeHead(308, { Location: redirect + url.search });
    return response.end();
  }
  const isPublicPage = publicRoutes.includes(pathname) || pathname === "/home/" || pathname === "/en/home/";
  const candidate = publicFile(isPublicPage ? `${pathname}index.html` : pathname);
  if ((isPublicPage || pathname === "/sitemap.xml" || pathname === "/robots.txt" || pathname === "/llms.txt") && !existsSync(candidate)) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return response.end("not found");
  }
  // E2E-only Vite HTML entries live below dist/e2e/fixtures/.../index.html.
  // Serve their directory indexes instead of falling back to the SPA; otherwise
  // the browser fixture tests never mount the real components they assert.
  const directoryIndex = resolve(candidate, "index.html");
  const file = existsSync(candidate) && extname(candidate) ? candidate
    : existsSync(directoryIndex) ? directoryIndex
    : resolve(root, "index.html");
  const compress = process.env.LOCKIN_PERFORMANCE_GZIP === "1"
    && /\bgzip\b/.test(request.headers["accept-encoding"] || "")
    && [".js", ".css", ".html", ".svg", ".json"].includes(extname(file));
  const cache = pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store";
  response.writeHead(200, {
    "Content-Type": types[extname(file)] || "application/octet-stream",
    "Cache-Control": cache,
    "X-Robots-Tag": isPublicPage ? "index, follow, max-image-preview:large" : "noindex, nofollow, noarchive",
    ...(compress ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {})
  });
  if (request.method === "HEAD") return response.end();
  const stream = createReadStream(file);
  if (compress) stream.pipe(createGzip()).pipe(response);
  else stream.pipe(response);
});

server.listen(port, host, () => {
  console.log(`Serving production files at http://${host}:${port}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close((error) => {
    if (error) {
      console.error("Could not stop the production-file test server", error);
      process.exit(1);
    }
    process.exit(0);
  });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1_000).unref();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
