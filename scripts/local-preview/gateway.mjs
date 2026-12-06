import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join, resolve, sep } from "node:path";

const [state, port = "55281"] = process.argv.slice(2);
const mime = {
  ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".vtt": "text/vtt",
  ".pdf": "application/pdf", ".mp3": "audio/mpeg", ".mp4": "video/mp4",
};
const dynamicPublic = /^\/(?:en\/)?(?:about|founder|medicine|dentistry|features|pricing|how-it-works|universities|learn(?:\/[a-z0-9-]+(?:\.md)?)?|study-tools(?:\/[a-z0-9-]+(?:\.md)?)?|faq|updates|contact)(?:\/index\.html|\/)?$/;
const hashedAsset = /^\/assets\/[^/]+-[\w-]{8}\.[a-z0-9]+$/i;
const read = name => readFileSync(join(state, name), "utf8").trim();

function sendFile(res, root, path, method) {
  const full = resolve(root, "." + path);
  if (!full.startsWith(resolve(root) + sep)) return false;
  let file;
  try {
    file = statSync(full);
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
    throw error;
  }
  if (!file.isFile()) return false;
  res.setHeader("Content-Type", mime[extname(full).toLowerCase()] || "application/octet-stream");
  res.setHeader("Content-Length", file.size);
  if (hashedAsset.test(path)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  if (path === "/service-worker.js") res.setHeader("Service-Worker-Allowed", "/");
  if (method === "HEAD") res.end();
  else createReadStream(full).on("error", error => res.destroy(error)).pipe(res);
  return true;
}

function proxy(req, res, release, origin) {
  const headers = { ...req.headers, host: new URL(origin).host, "x-forwarded-proto": "https" };
  for (const name of ["forwarded", "x-forwarded-host", "x-forwarded-for", "x-real-ip", "authorization", "connection"]) {
    delete headers[name];
  }
  if (headers.origin !== origin) delete headers.origin;
  const upstream = request({
    hostname: "127.0.0.1", port: release.backendPort, path: req.url, method: req.method, headers,
  }, reply => {
    res.writeHead(reply.statusCode || 502, {
      ...reply.headers, "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive",
    });
    reply.pipe(res);
  });
  upstream.setTimeout(300_000, () => upstream.destroy());
  upstream.on("error", () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end("Preview service unavailable.");
  });
  req.on("aborted", () => upstream.destroy());
  res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  try {
    const origin = read("tunnel.url");
    if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin) ||
        req.headers.host !== new URL(origin).host || !req.url?.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(421).end();
      return;
    }
    const rawPath = req.url.split("?")[0];
    let path;
    try { path = decodeURIComponent(rawPath); }
    catch { res.writeHead(400).end(); return; }
    if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path) || /(?:^|\/)\./.test(path)) {
      res.writeHead(404).end();
      return;
    }
    const release = JSON.parse(read("active-release.json"));
    const safe = ["GET", "HEAD"].includes(req.method);
    const api = path.startsWith("/api/");
    if (!safe && (!api || req.headers.origin !== origin || release.readOnly)) {
      res.writeHead(release.readOnly ? 503 : 403).end();
      return;
    }
    res.setHeader("X-Lockin-Commit", release.commit);
    if (path === "/__preview/" || path === "/__preview/build") {
      const build = JSON.stringify({ branch: "0.1.6", commit: release.commit, updatedAt: release.updatedAt });
      const metadataPage = path === "/__preview/";
      const body = metadataPage
        ? `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Lock-in Preview Build</title><body><main><h1>Lock-in Preview Build</h1><dl><dt>Branch</dt><dd>0.1.6</dd><dt>Commit SHA</dt><dd><code>${release.commit}</code></dd><dt>Last synchronized (UTC)</dt><dd>${new Date(release.updatedAt).toISOString()}</dd></dl><p><a href="/">Open Lock-in</a> · <a href="/__preview/build">JSON</a></p></main></body></html>`
        : build;
      res.writeHead(200, { "Content-Type": mime[metadataPage ? ".html" : ".json"] }).end(req.method === "HEAD" ? undefined : body);
      return;
    }
    if (/^\/(?:admin|media|@fs|backend|scripts|__preview)(?:\/|$)/i.test(path) ||
        /^\/api\/v1\/(?:schema|docs|wallet-gateway-pilot)(?:\/|$)/.test(path)) {
      res.writeHead(404).end();
      return;
    }
    if (api || dynamicPublic.test(path) || ["/llms.txt", "/llms-full.txt", "/sitemap.xml"].includes(path)) {
      proxy(req, res, release, origin);
      return;
    }
    if (/^\/(?:(?:en\/)?(?:card|home)|en|card\/en)(?:\/index\.html|\/)?$/.test(path) &&
        !["/home/", "/en/home/"].includes(path)) {
      const english = path.startsWith("/en") || path.startsWith("/card/en");
      const query = req.url.slice(rawPath.length);
      res.writeHead(308, { Location: (english ? "/en/home/" : "/home/") + query }).end();
      return;
    }
    const staticPath = path.endsWith("/") ? path + "index.html" : path;
    if (path.startsWith("/static/")) {
      if (!sendFile(res, release.staticDir, path.slice("/static".length), req.method)) res.writeHead(404).end();
      return;
    }
    if (sendFile(res, release.dist, staticPath, req.method)) return;
    if (hashedAsset.test(path) && release.previousDist && sendFile(res, release.previousDist, path, req.method)) return;
    if (!path.startsWith("/assets/") && !extname(path) && sendFile(res, release.dist, path + "/index.html", req.method)) {
      return;
    }
    proxy(req, res, release, origin);
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(503).end("Preview is switching releases.");
  }
}).listen(Number(port), "127.0.0.1");
