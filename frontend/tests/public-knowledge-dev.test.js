import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { PUBLIC_DJANGO_ROUTE } from "../scripts/public-knowledge-dev.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const routes = JSON.parse(readFileSync(new URL("../public/public-search-routes.json", import.meta.url), "utf8"));
const djangoOwned = new RegExp(PUBLIC_DJANGO_ROUTE);

test("Vite dev serves static help guides and proxies Django-owned public pages without leaking auth headers", { timeout: 60000 }, async () => {
  const proxiedRequests = [];
  const mockDjango = http.createServer((req, res) => {
    proxiedRequests.push({
      url: req.url,
      cookie: req.headers.cookie,
      authorization: req.headers.authorization
    });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><body><h1>Django Public ${req.url}</h1></body></html>`);
  });
  await new Promise((resolveListen) => mockDjango.listen(0, "127.0.0.1", resolveListen));
  const djangoPort = mockDjango.address().port;
  const previousProxyTarget = process.env.VITE_DJANGO_PROXY_TARGET;
  process.env.VITE_DJANGO_PROXY_TARGET = `http://127.0.0.1:${djangoPort}`;

  // Use the actual project config; the production test server previously hid
  // the missing directory-route handling in Vite's development server.
  const cacheDir = mkdtempSync(join(tmpdir(), "lockin-public-knowledge-"));
  const server = await createServer({ root, cacheDir, mode: "development", optimizeDeps: { noDiscovery: true, include: [], entries: [] }, server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, preTransformRequests: false } });
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  // Keep this real HTTP fixture independent of other Vite instances and idle
  // pooled connections. A deadline fails stalled requests; there are no retries.
  const request = (path, options = {}) => fetch(origin + path, { signal: AbortSignal.timeout(15000), ...options, headers: { Connection: "close", ...options.headers } });
  try {
    const staticRoutes = routes.filter((path) => !djangoOwned.test(path));
    assert.ok(staticRoutes.length > 0, "expected static /help/ routes in public-search-routes.json");
    for (const path of staticRoutes) {
      const response = await request(path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("content-type"), /text\/html/);
      assert.match(response.headers.get("x-robots-tag"), /noindex, nofollow/);
      assert.equal(await response.text(), readFileSync(new URL("../public" + path + "index.html", import.meta.url), "utf8"), path);
    }
    // Django-owned public routes proxy cleanly with credentials stripped and dev noindex enforced.
    const aboutResponse = await request("/about/?source=settings", {
      headers: { Cookie: "sessionid=secret", Authorization: "Bearer secret" }
    });
    assert.equal(aboutResponse.status, 200);
    assert.match(aboutResponse.headers.get("x-robots-tag"), /noindex, nofollow/);
    assert.match(await aboutResponse.text(), /Django Public \/about\/\?source=settings/);
    assert.equal(proxiedRequests.length, 1);
    assert.equal(proxiedRequests[0].cookie, undefined);
    assert.equal(proxiedRequests[0].authorization, undefined);

    for (const [path, expected] of [
      ["/help/start-active-study/index.html", "/help/start-active-study/"],
      ["/card", "/home/"],
      ["/en/card", "/en/home/"]
    ]) {
      const response = await request(path, { redirect: "manual" });
      assert.equal(response.status, 308, path);
      assert.equal(response.headers.get("location"), expected, path);
    }
    const head = await request("/help/", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    for (const path of ["/", "/settings", "/help/reset-password/", "/about/private/"]) {
      const response = await request(path);
      const html = await response.text();
      assert.match(html, /id="root"/);
      assert.match(response.headers.get("x-robots-tag") || "", /noindex, nofollow/);
    }
    for (const path of ["/public-search.css", "/public-search-tokens.css"]) {
      const response = await request(path);
      assert.match(response.headers.get("content-type"), /text\/css/);
      await response.arrayBuffer();
    }
  } finally {
    if (previousProxyTarget === undefined) delete process.env.VITE_DJANGO_PROXY_TARGET;
    else process.env.VITE_DJANGO_PROXY_TARGET = previousProxyTarget;
    server.httpServer.closeAllConnections();
    await server.close();
    await new Promise((resolveClose) => mockDjango.close(resolveClose));
    if (!resolve(cacheDir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unexpected test cache directory");
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
