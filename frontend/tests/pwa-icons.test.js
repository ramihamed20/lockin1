import { allowsRuntimeResponse } from "../src/pwa/cachePolicy.js";
import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readFile, stat } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { inlineBrandMotion } from "../scripts/brand-motion.mjs";

const iconFamilies = ["light", "midnight", "gold"];
const iconSizes = [16, 32, 180, 192, 512];

function pngDimensions(bytes) {
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20)
  };
}

test("PWA app icons export the new vector artwork in three icon families at every required size", async () => {
  for (const family of iconFamilies) {
    for (const size of iconSizes) {
      const file = new URL(`../public/icons/lockin-${family}-${size}-v3.png`, import.meta.url);
      const bytes = await readFile(file);
      assert.deepEqual(pngDimensions(bytes), { width: size, height: size });
      // Vector exports compress better than the former raster artwork, especially at 16px.
      assert.ok((await stat(file)).size > 100, `${family} ${size}px icon must not be empty`);
    }
    const maskable = await readFile(new URL(`../public/icons/lockin-${family}-maskable-512-v3.png`, import.meta.url));
    assert.deepEqual(pngDimensions(maskable), { width: 512, height: 512 });
  }
});

test("PWA, Apple touch, and browser icon metadata use the versioned primary icon", async () => {
  const [config, html, serviceWorker] = await Promise.all([
    readFile(new URL("../vite.config.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/service-worker.js", import.meta.url), "utf8")
  ]);

  assert.match(config, /icons\/lockin-light-192-v3\.png/);
  assert.match(config, /icons\/lockin-light-512-v3\.png/);
  assert.match(config, /icons\/lockin-light-maskable-512-v3\.png/);
  assert.match(config, /purpose: "maskable"/);
  assert.doesNotMatch(config, /pwa-192x192|pwa-512x512|maskable-icon\.png|assets\/favicon\.svg|apple-touch-icon\.png/);
  assert.match(html, /id="app-apple-touch-icon"/);
  assert.match(html, /id="app-favicon-32"/);
  assert.match(html, /id="app-favicon-16"/);
  assert.doesNotMatch(html, /apple-touch-icon\.png|assets\/favicon\.svg/);
  assert.match(serviceWorker, /cleanupOutdatedCaches\(\)/);
  assert.match(serviceWorker, /lock-in-optional-assets-/);
});

test("app icon preference is persistent and the Settings UI exposes all three choices", async () => {
  const [constants, utils, app, settings, messages] = await Promise.all([
    readFile(new URL("../src/lib/constants.js", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/utils.js", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/Settings.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/i18n.js", import.meta.url), "utf8")
  ]);

  assert.match(constants, /export const appIconOptions = \[/);
  for (const family of iconFamilies) assert.match(constants, new RegExp(`id: "${family}"`));
  assert.match(utils, /appIcon/);
  assert.match(app, /lock-in\.theme\.settings/);
  assert.match(app, /app-apple-touch-icon/);
  assert.match(app, /mergeRemoteThemeSettings/);
  assert.match(settings, /id="settings-app-icon"/);
  assert.match(settings, /appIconOptions\.map/);
  // Choosing an app icon is one-of-N, so the options are radios rather than a
  // row of independent toggle buttons each reporting aria-pressed.
  assert.match(settings, /<RadioGroup className="app-icon-grid[ "]/);
  assert.match(settings, /<RadioOption/);
  assert.match(settings, /settings\.appIconPlatformNote/);
  assert.match(messages, /reinstall the Home Screen app/);
});

test("PWA registration and browser-owned installation are centralized at bootstrap", async () => {
  const [app, main, provider, installEvents, updatePrompt, launchStyles, lazyRecovery] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/main.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pwa/PwaLifecycleProvider.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pwa/installEvents.js", import.meta.url), "utf8"),
    readFile(new URL("../src/components/shared/PwaUpdatePrompt.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/launch-readiness.css", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/lazyWithRecovery.js", import.meta.url), "utf8")
  ]);

  assert.doesNotMatch(app, /PwaUpdatePrompt|beforeinstallprompt|deferredPrompt/);
  assert.match(main, /<PwaLifecycleProvider>[\s\S]*<App \/>[\s\S]*<PwaUpdatePrompt \/>/);
  assert.match(provider, /pwaUpdates\.start\(registerSW\)/);
  assert.doesNotMatch(provider, /useRegisterSW/);
  assert.match(provider, /checking|installed|installable|ios-instructions|manual-install|dismissed|unsupported|error|ready/);
  assert.doesNotMatch(provider, /setTimeout/);
  assert.match(installEvents, /beforeinstallprompt/);
  assert.match(installEvents, /appinstalled/);
  assert.match(installEvents, /event\.preventDefault\(\)/);
  assert.match(updatePrompt, /usePwaUpdates/);
  assert.match(updatePrompt, /className="pwa-update-prompt"/);
  assert.match(launchStyles, /\.pwa-launch-screen/);
  assert.match(launchStyles, /env\(safe-area-inset|--safe-top/);
  assert.match(launchStyles, /prefers-reduced-motion/);
  assert.match(launchStyles, /\.pwa-update-prompt/);
  assert.match(lazyRecovery, /navigator\.serviceWorker\.getRegistration/);
});

test("Vite development replaces a legacy localhost worker without changing the production worker", async () => {
  const config = await readFile(new URL("../vite.config.js", import.meta.url), "utf8");

  assert.match(config, /mode === "development" \? \[removeLegacyWorkerInDevelopment\(\)\] : \[\]/);
  assert.match(config, /new Set\(\["\/sw\.js", "\/service-worker\.js"\]\)/);
  assert.match(config, /self\.registration\.unregister\(\)/);
  assert.doesNotMatch(config, /client\.navigate\(/);
  assert.match(config, /Cache-Control", "no-store/);
  assert.match(config, /hmr: env\.LOCKIN_STAGING_HMR === "1"[\s\S]*?: false/);
});

test("manifest and runtime cache include Android installability safeguards", async () => {
  const [config, serviceWorker, nginx] = await Promise.all([
    readFile(new URL("../vite.config.js", import.meta.url), "utf8"),
    readFile(new URL("../src/service-worker.js", import.meta.url), "utf8"),
    readFile(new URL("../nginx/default.conf", import.meta.url), "utf8")
  ]);

  assert.match(config, /id: basePath/);
  assert.match(config, /display_override: \["standalone", "minimal-ui"\]/);
  assert.match(config, /prefer_related_applications: false/);
  assert.match(config, /purpose: "any"/);
  assert.match(serviceWorker, /optionalAssetCacheLimit = 96/);
  assert.match(serviceWorker, /if \(cached && allowsRuntimeResponse\(cached\)\) return cached/);
  assert.match(serviceWorker, /pendingAssetRequests/);
  assert.doesNotMatch(serviceWorker, /event\.waitUntil\(refresh\)/);
  assert.doesNotMatch(serviceWorker, /woff2\?\|pdf/);
  assert.match(nginx, /application\/manifest\+json/);
  assert.match(nginx, /Service-Worker-Allowed/);
});

test("the single static startup signature is available before React and offline", async () => {
  const [config, html, startupStyles, app, shared] = await Promise.all([
    readFile(new URL("../vite.config.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/startup.css", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/components/shared/StartupStates.jsx", import.meta.url), "utf8")
  ]);
  const opening = inlineBrandMotion(html);

  assert.match(config, /background_color: "#070b16"/);
  assert.match(config, /theme_color: "#070b16"/);
  assert.match(config, /"startup\.css",\s*"startup-motion-v2\.js"/);
  assert.match(html, /rel="stylesheet" href="%BASE_URL%startup\.css"/);
  assert.match(opening, /<div id="root"><\/div>\s*(?:<noscript>[\s\S]*?<\/noscript>\s*)?<div id="startup-intro"/);
  assert.equal((opening.match(/class="signature-mark"/g) || []).length, 1);
  assert.match(opening, /<script defer src="%BASE_URL%startup-motion-v2\.js"/);
  assert.doesNotMatch(opening, /lock-in:signature|startup-progress|startup-message/);
  assert.match(startupStyles, /prefers-reduced-motion: no-preference/);
  assert.match(app, /if \(booting\) return <StartupPending \/>/);
  assert.match(shared, /data-startup-pending aria-busy="true"/);

  for (const legacyIcon of ["pwa-192x192.png", "pwa-512x512.png", "apple-touch-icon.png", "maskable-icon.png"]) {
    await assert.rejects(stat(new URL(`../public/${legacyIcon}`, import.meta.url)), { code: "ENOENT" });
  }
});

test("the motion lockup includes the original logo coordinates and gold stops", async () => {
  const source = await readFile(new URL("../public/icons/lockin-logo-transparent.svg", import.meta.url), "utf8");
  const stockPaths = [...source.matchAll(/<path d="([^"]+)"/g)].map(([, path]) => path);
  const stockStops = [...source.matchAll(/<stop [^>]+>/g)].map(([stop]) => stop);
  const opening = inlineBrandMotion("<!-- lock-in:signature -->");
  const motionPaths = [...opening.matchAll(/<path id="signature-[a-z]+" d="([^"]+)"/g)].map(([, path]) => path);
  const gold = opening.match(/<linearGradient id="signature-gold"[\s\S]*?<\/linearGradient>/)?.[0] || "";

  assert.equal(motionPaths.length, 5);
  assert.deepEqual(motionPaths, stockPaths);
  assert.deepEqual([...gold.matchAll(/<stop [^>]+>/g)].map(([stop]) => stop), stockStops);
});

async function optionalWorker({ cache, open, fetch, manifest = [] }) {
  const source = await readFile(new URL("../src/service-worker.js", import.meta.url), "utf8");
  const origin = "https://example.test";
  let listener;
  runInNewContext(source.replace(/^import .+;$/gm, ""), {
    allowsRuntimeResponse,
    __APP_VERSION__: "test",
    URL,
    cleanupOutdatedCaches() {},
    clientsClaim() {},
    precacheAndRoute() {},
    addPlugins() {},
    self: {
      __WB_MANIFEST: manifest,
      location: { origin },
      registration: { scope: origin + "/" },
      addEventListener: (type, callback) => { if (type === "fetch") listener = callback; }
    },
    caches: { open: open || (async () => cache) },
    fetch,
    Response: { error: () => ({ error: true }) }
  });
  assert.ok(listener);
  return (path, options = {}) => {
    let response;
    let lifetime;
    listener({
      request: new globalThis.Request(origin + path, options),
      respondWith: (promise) => { response = promise; },
      waitUntil: (promise) => { lifetime = promise; }
    });
    return { response, lifetime };
  };
}

function assetResponse(cacheControl = "", properties = {}) {
  return {
    status: 200,
    type: "basic",
    redirected: false,
    headers: new Headers({ "Cache-Control": cacheControl }),
    clone: () => ({}),
    ...properties
  };
}

test("optional PWA assets still load when browser cache storage fails", async () => {
  for (const failure of ["open", "match", "put", "keys", "delete"]) {
    let fetches = 0;
    const networkResponse = assetResponse();
    const fail = (operation) => {
      if (failure === operation) throw new Error("Storage unavailable");
    };
    const cache = {
      match: async () => { fail("match"); },
      put: async () => { fail("put"); },
      keys: async () => { fail("keys"); return Array(97).fill("old"); },
      delete: async () => { fail("delete"); }
    };
    const dispatch = await optionalWorker({
      open: async () => { fail("open"); return cache; },
      fetch: async () => { fetches += 1; return networkResponse; }
    });
    const { response, lifetime } = dispatch("/assets/chunk.js");
    assert.equal(await response, networkResponse, failure);
    await lifetime;
    assert.equal(fetches, 1, failure);
  }
});

test("an explicit update keeps the worker alive until its activation request completes", async () => {
  const source = await readFile(new URL("../src/service-worker.js", import.meta.url), "utf8");
  const start = source.indexOf('workerScope.addEventListener("message"');
  const end = source.indexOf("// @ts-expect-error", start);
  assert.ok(start >= 0 && end > start);
  let listener;
  let requested = 0;
  let lifetime;
  const activation = Promise.resolve();
  runInNewContext(source.slice(start, end), {
    workerScope: {
      addEventListener: (_type, callback) => { listener = callback; },
      skipWaiting: () => { requested += 1; return activation; }
    }
  });
  const waitUntil = (promise) => { lifetime = promise; };
  listener({ data: { type: "UNRELATED" }, waitUntil });
  assert.equal(requested, 0);
  listener({ data: { type: "SKIP_WAITING" }, waitUntil });
  assert.equal(requested, 1);
  assert.equal(lifetime, activation);
});

test("optional asset delivery does not wait for Cache Storage to finish writing", async () => {
  const networkResponse = assetResponse();
  let finishWrite;
  const writing = new Promise((resolve) => { finishWrite = resolve; });
  const cache = { match: async () => undefined, put: () => writing, keys: async () => [] };
  const dispatch = await optionalWorker({ cache, fetch: async () => networkResponse });
  const { response, lifetime } = dispatch("/assets/pdf.worker.mjs");
  try {
    assert.equal(await Promise.race([response, setImmediate()]), networkResponse);
  } finally {
    finishWrite();
    await lifetime;
  }
});

test("overlapping optional asset requests share one fetch and cache write", async () => {
  const networkResponse = assetResponse();
  let fetches = 0;
  let writes = 0;
  const cache = {
    match: async () => undefined,
    put: async () => { writes += 1; },
    keys: async () => []
  };
  const dispatch = await optionalWorker({
    cache,
    fetch: async () => { fetches += 1; return networkResponse; }
  });
  const first = dispatch("/assets/chunk.js");
  const second = dispatch("/assets/chunk.js");
  assert.equal(await first.response, networkResponse);
  assert.notEqual(await second.response, networkResponse);
  await Promise.all([first.lifetime, second.lifetime]);
  assert.equal(fetches, 1);
  assert.equal(writes, 1);
});

test("runtime worker leaves private routes, Range requests and private responses uncached", async () => {
  let writes = 0;
  let networkResponse;
  const cache = { match: async () => undefined, put: async () => { writes += 1; }, keys: async () => [] };
  const dispatch = await optionalWorker({ cache, fetch: async () => networkResponse });
  assert.equal(dispatch("/api/v1/private.png").response, undefined);
  assert.equal(dispatch("/account/export.svg").response, undefined);
  assert.equal(dispatch("/assets/..%2fapi/v1/private.png").response, undefined);
  assert.equal(dispatch("/assets/chunk.js", { cache: "no-store" }).response, undefined);
  assert.equal(dispatch("/assets/chunk.js", { headers: { Range: "bytes=0-7" } }).response, undefined);
  for (const denied of [
    assetResponse("max-age=100, private"),
    assetResponse("no-store"),
    assetResponse("", { redirected: true })
  ]) {
    networkResponse = denied;
    const { response, lifetime } = dispatch("/assets/chunk.js");
    assert.equal(await response, denied);
    await lifetime;
  }
  assert.equal(writes, 0);
});


test("large optional assets are delivered but not retained in runtime cache", async () => {
  let writes = 0;
  const cache = { match: async () => undefined, put: async () => { writes += 1; }, keys: async () => [] };
  const oversized = assetResponse("", { headers: new Headers({ "Content-Length": String(3 * 1024 * 1024) }) });
  const dispatch = await optionalWorker({ cache, fetch: async () => oversized });
  const { response, lifetime } = dispatch("/assets/large-presentation.webp");
  assert.equal(await response, oversized);
  await lifetime;
  assert.equal(writes, 0);
});


test("public app shell and card compression do not extend to protected APIs", async () => {
  for (const path of ["../nginx/default.conf", "../../deploy/container-host/nginx.conf.template", "../../deploy/staging/nginx.conf"]) {
    const config = await readFile(new URL(path, import.meta.url), "utf8");
    assert.match(config, /absolute_redirect off;/);
    for (const publicBlock of [
      /location = \/index\.html \{[^}]*?gzip on;/,
      /location \/assets\/ \{[\s\S]*?gzip on;/,
      /location \^~ \/public-site\/ \{[\s\S]*?gzip on;/,
      /location = \/home\/ \{[^}]*?gzip on;/,
      /location \^~ \/card\/ \{[\s\S]*?gzip on;/,
      /location = \/en\/home\/ \{[^}]*?gzip on;/
    ]) {
      assert.match(config, publicBlock, `${path}: missing public static gzip rule`);
    }
    assert.match(config, /location = \/card \{\s*return 308 \/home\/\$is_args\$args;/, `${path}: /card redirect must preserve query`);
    assert.match(config, /location = \/en\/card \{\s*return 308 \/en\/home\/\$is_args\$args;/, `${path}: /en/card redirect must preserve query`);
    for (const fallback of config.matchAll(/location \/ \{([\s\S]*?)\n    \}/g)) {
      assert.doesNotMatch(fallback[1], /\bgzip on;/);
    }
    const api = [...config.matchAll(/location \/api\/[^\n]*\{([\s\S]*?)\n    \}/g)];
    assert.ok(api.length);
    assert.ok(api.every((match) => !/gzip on;/.test(match[1])), `${path}: protected API location must not enable gzip`);

    const sw = config.match(/location = \/service-worker\.js \{([\s\S]*?)\n    \}/);
    assert.ok(sw, path);
    assert.match(sw[1], /add_header Content-Security-Policy /);
    assert.match(sw[1], /add_header X-Content-Type-Options "nosniff" always;/);
    assert.match(sw[1], /add_header Service-Worker-Allowed "\/" always;/);
  }
});


test("Card aliases use query-preserving relative redirects in every edge configuration", async () => {
  const variants = [
    "../nginx/default.conf",
    "../../deploy/container-host/nginx.conf.template",
    "../../deploy/staging/nginx.conf",
    "../../deploy/staging/nginx.dev.conf"
  ];
  const arabic = ["/card", "/card/index.html"];
  const english = ["/en/card", "/en/card/index.html", "/card/en", "/card/en/", "/card/en/index.html"];
  for (const path of variants) {
    const config = await readFile(new URL(path, import.meta.url), "utf8");
    for (const alias of [...arabic, ...english]) {
      const destination = path.endsWith("nginx.dev.conf") ? "card" : "home";
      const canonical = (arabic.includes(alias) ? "/" : "/en/") + destination + "/";
      const match = config.split(`location = ${alias} {`)[1]?.split("}")[0]?.trim();
      assert.equal(match, `return 308 ${canonical}$is_args$args;`, `${path}: ${alias}`);
    }
    assert.match(config, /absolute_redirect off;/);
  }
});

test("optional runtime fetch listener skips assets already precached by Workbox", async () => {
  let fetches = 0;
  const cache = { match: async () => undefined, put: async () => {}, keys: async () => [] };
  const dispatch = await optionalWorker({
    cache,
    manifest: [{ url: "assets/index-abc123.js", revision: null }, "startup.css", "startup-motion-v2.js"],
    fetch: async () => { fetches += 1; return assetResponse(); }
  });
  assert.equal(dispatch("/assets/index-abc123.js").response, undefined);
  assert.equal(dispatch("/startup.css").response, undefined);
  assert.equal(dispatch("/startup-motion-v2.js").response, undefined);
  const optional = dispatch("/assets/runtime-only.webp");
  assert.ok(optional.response);
  await optional.response;
  await optional.lifetime;
  assert.equal(fetches, 1);
});

test("runtime worker evicts older private hits and keeps public hits offline", async () => {
  const fresh = assetResponse("public");
  for (const cached of [assetResponse("private"), assetResponse("no-store"),
    assetResponse("", { headers: new Headers({ Vary: "Cookie" }) }), fresh]) {
    let deletes = 0;
    let fetches = 0;
    const cache = {
      match: async () => cached,
      delete: async () => { deletes += 1; },
      put: async () => {},
      keys: async () => []
    };
    const dispatch = await optionalWorker({ cache, fetch: async () => { fetches += 1; return fresh; } });
    const { response, lifetime } = dispatch("/assets/chunk.js");
    assert.equal(await response, fresh);
    await lifetime;
    assert.equal(deletes, cached === fresh ? 0 : 1);
    assert.equal(fetches, deletes);
  }
});
