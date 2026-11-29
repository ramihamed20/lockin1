/// <reference lib="webworker" />
/* global __APP_VERSION__ */
import { readPushBinding, writePushBinding } from "./pwa/pushStorage.js";
import { notificationFromPush } from "./pwa/pushMessage.js";
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, matchPrecache, PrecacheController, precacheAndRoute } from "workbox-precaching";

clientsClaim();

/** @type {ServiceWorkerGlobalScope & {__WB_MANIFEST: Array<import("workbox-precaching").PrecacheEntry | string>}} */
const workerScope = /** @type {any} */ (self);

workerScope.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") event.waitUntil(workerScope.skipWaiting());
});

const cardPages = new Set(["card/", "en/card/"]);
const cardReleasePath = /^card\/release\/([a-f0-9]{16})\//;
const cardCachePrefix = "lock-in-card-release-";
// @ts-expect-error Workbox injects this compile-time manifest placeholder.
const manifest = /** @type {typeof workerScope.__WB_MANIFEST} */ (self.__WB_MANIFEST);
const entryPath = (entry) => typeof entry === "string" ? entry : entry.url;
const cardEntries = manifest.filter((entry) => {
  const path = entryPath(entry);
  return cardPages.has(path) || cardReleasePath.test(path);
});
const cardToken = cardEntries.map((entry) => cardReleasePath.exec(entryPath(entry)))
  .find(Boolean)?.[1];
const cardPrecache = cardToken ? new PrecacheController({
  cacheName: cardCachePrefix + cardToken,
  plugins: [{
    async cacheWillUpdate({ request, response }) {
      if (response.status !== 200) return null;
      const path = new URL(request.url).pathname;
      if (path.endsWith("/card/")) {
        // Deployments can switch between the worker request and its install.
        // Reject HTML from another release so activation remains atomic.
        const marker = `name="lock-in-card-release" content="${cardToken}"`;
        if (!(await response.clone().text()).includes(marker)) return null;
      }
      return response;
    }
  }]
}) : null;

if (cardPrecache) cardPrecache.precache(cardEntries);
precacheAndRoute(manifest.filter((entry) => !cardEntries.includes(entry)), { directoryIndex: null });
cleanupOutdatedCaches();

const runtimeCachePrefix = "lock-in-optional-assets-";
const optionalAssetCache = `${runtimeCachePrefix}${__APP_VERSION__}`;
const optionalAssetExtensions = /\.(?:avif|webp|png|jpe?g|svg|gif|woff2?|m?js|css)$/i;
const publicAssetDirectory = /^(?:assets|avatars|card|icons|static)\//;
const publicStyles = new Set(["startup.css", "public-search.css", "public-search-tokens.css"]);
const privateCacheControl = /(?:^|,)\s*(?:private|no-store)(?=\s*(?:[,=]|$))/i;
const optionalAssetCacheLimit = 96;
// Optional art is not a downloaded study document. Avoid retaining unusually
// large responses whose advertised transfer length already exceeds this cap.
const optionalAssetMaxTransferBytes = 2 * 1024 * 1024;
const pendingAssetRequests = new Map();

async function trimOptionalAssetCache(cache) {
  const keys = await cache.keys();
  const overflow = keys.length - optionalAssetCacheLimit;
  if (overflow > 0) await Promise.all(keys.slice(0, overflow).map((request) => cache.delete(request)));
}

function fetchOptionalAsset(cache, request) {
  const key = request.url;
  const active = pendingAssetRequests.get(key);
  if (active) return active.then(({ response, cacheWrite }) => ({ response: response.clone(), cacheWrite }));
  const pending = fetch(request)
    .then((response) => {
      // Begin delivery as soon as headers arrive. Cache.put consumes its copy
      // of the response independently and can finish after the client reads it.
      const cacheWrite = (async () => {
        if (response.status !== 200 || response.type !== "basic" || response.redirected
          || privateCacheControl.test(response.headers.get("Cache-Control") || "")) return;
        const transferBytes = Number(response.headers.get("Content-Length"));
        if (transferBytes > optionalAssetMaxTransferBytes) return;
        await cache.put(request, response.clone());
        await trimOptionalAssetCache(cache);
      })().catch(() => {});
      return { response, cacheWrite };
    })
    .finally(() => pendingAssetRequests.delete(key));
  pendingAssetRequests.set(key, pending);
  return pending;
}

// Cache public presentation assets only after they are requested. The cache is
// versioned with the application build, so a cache hit is already current for
// this release and must not trigger a background network fetch/cache write on
// every PWA launch. That avoids competing I/O while the first screen scrolls.
// API and navigation responses are deliberately excluded because they may
// contain private account or study data.
workerScope.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.cache === "no-store" || request.headers.has("Range")) return;
  const url = new URL(request.url);
  if (url.origin !== workerScope.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    if (url.pathname === "/") {
      event.respondWith(fetch(request).catch(async () =>
        (await matchPrecache("/index.html")) || Response.error()
      ));
      return;
    }
    // Both locales stay on the active worker's complete Card release until
    // the next worker activates. Uncontrolled visitors use the network.
    if (cardPrecache && cardPages.has(url.pathname.slice(1))) {
      event.respondWith(cardPrecache.matchPrecache(url.pathname)
        .catch(() => undefined).then((cached) => cached || fetch(request)));
    }
    return;
  }
  const scopePath = new URL(workerScope.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  const path = url.pathname.slice(scopePath.length);
  // Keep routing aligned with servers that decode separators before dispatch.
  if (/%(?:25|2e|2f|5c)/i.test(path)) return;
  const release = cardReleasePath.exec(path);
  if (release) {
    // A tab that has not reloaded can still request its previous release.
    event.respondWith(caches.match(request, { cacheName: cardCachePrefix + release[1] })
      .catch(() => undefined).then((cached) => cached || fetch(request)));
    return;
  }
  if (!publicStyles.has(path) && !(publicAssetDirectory.test(path) && optionalAssetExtensions.test(path))) return;

  let cacheWrite = Promise.resolve();
  const delivery = (async () => {
    let cache;
    try {
      cache = await caches.open(optionalAssetCache);
      const cached = await cache.match(request);
      if (cached) return cached;
    } catch {
      // Private browsing, quota pressure or eviction may make the cache
      // unavailable. Serve the asset directly without attempting a cache write.
      return await fetch(request).catch(() => Response.error());
    }
    try {
      const asset = await fetchOptionalAsset(cache, request);
      cacheWrite = asset.cacheWrite;
      return asset.response;
    } catch {
      return Response.error();
    }
  })().catch(() => Response.error());
  event.respondWith(delivery);
  event.waitUntil(delivery.then(() => cacheWrite));
});

// Version 1 of the replacement cached authenticated API GET responses. Delete
// that cache on activation without registering any API runtime caching again.
const legacyPrivateCacheName = ["api", "cache"].join("-");
workerScope.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await caches.delete(legacyPrivateCacheName);
    const cacheNames = await caches.keys();
    const cardCacheNames = cacheNames.filter((name) => name.startsWith(cardCachePrefix));
    // CacheStorage preserves creation order. Keep the active and previous Card
    // snapshot. A failed or waiting installation cannot evict either one.
    const currentCard = cardCacheNames.indexOf(cardCachePrefix + cardToken);
    await Promise.all(cardCacheNames.slice(0, Math.max(0, currentCard - 1))
      .map((name) => caches.delete(name)));
    await Promise.all(cacheNames.map((cacheName) => {
      if (cacheName.startsWith(runtimeCachePrefix) && cacheName !== optionalAssetCache) return caches.delete(cacheName);
      return Promise.resolve(false);
    }));
  })());
});

// Web Push uses its own account marker, never the private API runtime cache.
workerScope.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let payload;
    try { payload = event.data?.json(); } catch { return; }
    const binding = await readPushBinding().catch(() => null);
    const notice = notificationFromPush(payload, binding);
    if (notice) await workerScope.registration.showNotification(notice.title, notice.options);
  })());
});

workerScope.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const binding = await readPushBinding().catch(() => null);
    if (!binding || binding.binding !== event.notification.data?.binding) return;
    // The account-owned inbox resolves protected destinations on the server.
    const target = new URL("/index.html#/notifications", workerScope.location.origin).href;
    const windows = await workerScope.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === workerScope.location.origin);
    if (existing) {
      await existing.navigate(target);
      await existing.focus();
    } else await workerScope.clients.openWindow(target);
  })());
});

workerScope.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const binding = await readPushBinding().catch(() => null);
    if (!binding) return; // Never opt a signed-out installation back in.
    try {
      const subscription = event.newSubscription || await workerScope.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: event.oldSubscription?.options.applicationServerKey
      });
      const csrf = await fetch("/api/v1/auth/csrf", { credentials: "include" });
      if (!csrf.ok) return;
      const token = (await csrf.json()).csrf_token;
      const response = await fetch("/api/v1/notifications/push", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify({ user_id: binding.userId, subscription: subscription.toJSON(), locale: "ar" })
      });
      if (!response.ok) return;
      const payload = await response.json();
      await writePushBinding({ userId: binding.userId, binding: payload.binding }, binding.userId);
    } catch { /* A later explicit enable can renew a failed browser subscription. */ }
  })());
});
