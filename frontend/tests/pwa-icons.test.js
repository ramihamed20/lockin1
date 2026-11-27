import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readFile, stat } from "node:fs/promises";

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
  assert.match(serviceWorker, /if \(cached\) return cached/);
  assert.match(serviceWorker, /pendingAssetRequests/);
  assert.doesNotMatch(serviceWorker, /event\.waitUntil\(refresh\)/);
  assert.doesNotMatch(serviceWorker, /woff2\?\|pdf/);
  assert.match(nginx, /application\/manifest\+json/);
  assert.match(nginx, /Service-Worker-Allowed/);
});

test("startup shell continues the Android splash frame before React mounts", async () => {
  const [config, html, startupStyles, app, shared] = await Promise.all([
    readFile(new URL("../vite.config.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/startup.css", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/components/shared/index.jsx", import.meta.url), "utf8")
  ]);

  assert.match(config, /background_color: "#070b16"/);
  assert.match(config, /theme_color: "#070b16"/);
  assert.match(config, /"startup\.css"/);
  assert.match(html, /rel="stylesheet" href="%BASE_URL%startup\.css"/);
  assert.match(html, /<main class="startup-shell"/);
  assert.match(html, /lockin-logo\.svg/);
  assert.match(startupStyles, /--startup-bg: #070b16/);
  assert.match(startupStyles, /\.startup-shell--continuation/);
  assert.match(startupStyles, /prefers-reduced-motion: reduce/);
  assert.match(app, /FullScreenState message="Opening your study room\.\.\." startup/);
  assert.match(shared, /startup-shell--\$\{startup \? "continuation" : "settled"\}/);

  for (const legacyIcon of ["pwa-192x192.png", "pwa-512x512.png", "apple-touch-icon.png", "maskable-icon.png"]) {
    await assert.rejects(stat(new URL(`../public/${legacyIcon}`, import.meta.url)), { code: "ENOENT" });
  }
});

test("a slow start shows a delayed, motion-safe progress line", async () => {
  const [styles, page, shared] = await Promise.all([
    readFile(new URL("../public/startup.css", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/components/shared/index.jsx", import.meta.url), "utf8")
  ]);
  assert.match(page, /<span class="startup-progress" aria-hidden="true">/);
  assert.match(shared, /\{startup && <span className="startup-progress" aria-hidden="true">/);
  // Invisible until loading has taken long enough to notice.
  assert.match(styles, /animation: startup-progress-in 240ms 800ms/);
  assert.match(styles, /\.startup-shell--settled \.startup-progress \{\n  display: none;/);
  assert.match(styles, /prefers-reduced-motion: reduce[\s\S]*\.startup-progress > span \{\n    animation: none;/);
});

test("optional PWA assets still load when browser cache storage fails", async () => {
  const worker = await readFile(new URL("../src/service-worker.js", import.meta.url), "utf8");
  const start = worker.indexOf("const runtimeCachePrefix");
  const end = worker.indexOf("// Version 1 of the replacement", start);
  assert.ok(start >= 0 && end > start);

  for (const failure of ["open", "match", "put", "keys", "delete"]) {
    let listener;
    let responsePromise;
    let fetches = 0;
    const networkResponse = { ok: true, type: "basic", clone: () => ({}) };
    const fail = (operation) => {
      if (failure === operation) throw new Error("Storage unavailable");
    };
    const cache = {
      match: async () => { fail("match"); },
      put: async () => { fail("put"); },
      keys: async () => { fail("keys"); return Array(97).fill("old"); },
      delete: async () => { fail("delete"); }
    };
    runInNewContext(worker.slice(start, end), {
      __APP_VERSION__: "test",
      URL,
      workerScope: {
        location: { origin: "https://example.test" },
        addEventListener: (type, callback) => { if (type === "fetch") listener = callback; }
      },
      caches: { open: async () => { fail("open"); return cache; } },
      fetch: async () => { fetches += 1; return networkResponse; },
      Response: { error: () => ({ error: true }) }
    });
    assert.ok(listener);
    listener({
      request: { method: "GET", url: "https://example.test/assets/chunk.js" },
      respondWith: (promise) => { responsePromise = promise; }
    });
    assert.equal(await responsePromise, networkResponse, failure);
    assert.equal(fetches, 1, failure);
    responsePromise = undefined;
    listener({
      request: { method: "GET", url: "https://example.test/api/v1/private" },
      respondWith: (promise) => { responsePromise = promise; }
    });
    assert.equal(responsePromise, undefined, "private API must not be intercepted");
  }
});
