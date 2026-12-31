/// <reference lib="webworker" />
/* global __APP_VERSION__ */
import { allowsRuntimeResponse } from "./pwa/cachePolicy.js";
import { readPushBinding, writePushBinding } from "./pwa/pushStorage.js";
import { hasPushOwner, notificationFromPush } from "./pwa/pushMessage.js";
import { clientsClaim } from "workbox-core";
import { addPlugins, cleanupOutdatedCaches, matchPrecache, PrecacheController, precacheAndRoute } from "workbox-precaching";

clientsClaim();

/** @type {ServiceWorkerGlobalScope & {__WB_MANIFEST: Array<import("workbox-precaching").PrecacheEntry | string>}} */
const workerScope = /** @type {any} */ (self);

workerScope.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") event.waitUntil(workerScope.skipWaiting());
});

const cardPages = new Set(["home/", "en/home/"]);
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
      if (cardPages.has(path.replace(/^\//, ""))) {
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
const appEntries = manifest.filter((entry) => !cardEntries.includes(entry));
precacheAndRoute(appEntries, { directoryIndex: null });
// Workbox owns /index.html (including the installed PWA start URL). A scoped
// failure plugin avoids a second respondWith for the same navigation.
addPlugins([{
  async handlerDidError({ request }) {
    if (request.mode !== "navigate" || new URL(request.url).pathname !== "/index.html") return undefined;
    return publicRecoveryResponse();
  }
}]);
cleanupOutdatedCaches();

const runtimeCachePrefix = "lock-in-optional-assets-";
const optionalAssetCache = `${runtimeCachePrefix}${__APP_VERSION__}`;
const codeAssetCachePrefix = "lock-in-code-assets-";
const codeAssetCache = `${codeAssetCachePrefix}${__APP_VERSION__}`;
const codeAssetPattern = /^assets\/[^/]+\.(?:m?js|css)$/i;
const optionalAssetExtensions = /\.(?:avif|webp|png|jpe?g|svg|gif|woff2?|m?js|css)$/i;
const publicAssetDirectory = /^(?:assets|avatars|card|icons|static)\//;
const publicStyles = new Set(["startup.css", "public-search.css", "public-search-tokens.css"]);

const optionalAssetCacheLimit = 96;
// Optional art is not a downloaded study document. Avoid retaining unusually
// large responses whose transfer length exceeds this cap.
const optionalAssetMaxTransferBytes = 2 * 1024 * 1024;
// Hashed lazy code chunks (including the PDF.js worker) are served gzipped
// without Content-Length, so their decoded blob size can exceed 2 MiB; match
// Vite/Workbox's 8 MiB ceiling and keep them out of the media FIFO bucket.
const codeAssetMaxBytes = 8 * 1024 * 1024;
const pendingAssetRequests = new Map();
const precachedPaths = new Set(
  appEntries.map(entryPath)
    .filter(Boolean)
    .map((entryUrl) => {
      try {
        return new URL(entryUrl, workerScope.registration?.scope || workerScope.location.origin).pathname;
      } catch {
        return "";
      }
    })
    .filter(Boolean)
);

async function trimOptionalAssetCache(cache) {
  const keys = await cache.keys();
  const overflow = keys.length - optionalAssetCacheLimit;
  if (overflow > 0) await Promise.all(keys.slice(0, overflow).map((request) => cache.delete(request)));
}

function fetchOptionalAsset(cache, request, { maxBytes = optionalAssetMaxTransferBytes, trim = true } = {}) {
  const key = request.url;
  const active = pendingAssetRequests.get(key);
  if (active) {
    active.waiters += 1;
    return active.promise.then(({ takeClone, cacheWrite }) => ({ response: takeClone(), cacheWrite }));
  }
  const entry = { waiters: 1, promise: null };
  entry.promise = fetch(request)
    .then((response) => {
      // Clone synchronously for Cache.put and any overlapping same-URL callers
      // before returning the primary response to event.respondWith.
      const canCache = allowsRuntimeResponse(response);
      const hasContentLength = response.headers.has("Content-Length");
      const transferBytes = hasContentLength ? Number(response.headers.get("Content-Length")) : 0;
      const cacheCopy = canCache && !(transferBytes > maxBytes) ? response.clone() : null;
      const extraClones = Array.from({ length: Math.max(0, entry.waiters - 1) }, () => response.clone());
      const takeClone = () => (extraClones.length ? extraClones.pop() : response.clone());
      const cacheWrite = cacheCopy
        ? (async () => {
          if (!hasContentLength && typeof cacheCopy.blob === "function" && typeof Response === "function") {
            const body = await cacheCopy.blob();
            if (body.size > maxBytes) return;
            await cache.put(request, new Response(body, {
              status: cacheCopy.status,
              statusText: cacheCopy.statusText,
              headers: cacheCopy.headers
            }));
          } else {
            await cache.put(request, cacheCopy);
          }
          if (trim) await trimOptionalAssetCache(cache);
        })().catch(() => {})
        : Promise.resolve();
      return { response, takeClone, cacheWrite };
    })
    .finally(() => pendingAssetRequests.delete(key));
  pendingAssetRequests.set(key, entry);
  return entry.promise;
}

/** Public document fallback only. Keep real HTTP status and never cache it as an app shell. */
async function publicRecoveryResponse(status = 503) {
  const recovery = await matchPrecache("/recovery-unavailable.html").catch(() => undefined);
  if (recovery) {
    const headers = new Headers(recovery.headers);
    headers.set("Cache-Control", "no-store");
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");
    return new Response(recovery.body, { status, headers });
  }
  // Both public cached documents may have been evicted. No dependency on JS.
  return new Response('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lock-in</title><h1>تعذر فتح Lock-in</h1><p>تحقق من الإنترنت وحاول مجدداً.</p><a href="/">حاول مجدداً / Try again</a></html>', {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" }
  });
}

// Cache public presentation assets only after they are requested. The cache is
// versioned with the application build, so a cache hit is already current for
// this release and must not trigger a background network fetch/cache write on
// every PWA launch. That avoids competing I/O while the first screen scrolls.
// API and navigation responses are deliberately excluded because they may
// contain private account or study data.
workerScope.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.cache === "no-store" || request.headers.has("Range") || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== workerScope.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    if (url.pathname === "/") {
      event.respondWith(fetch(request).then(response => (
        [500, 502, 503, 504].includes(response.status) ? publicRecoveryResponse(response.status) : response
      )).catch(async () => {
        const shell = await matchPrecache("/index.html").catch(() => undefined);
        return shell || publicRecoveryResponse();
      }));
      return;
    }
    // Both locales stay on the active worker's complete Card release until
    // the next worker activates. When public card assets are excluded from
    // the student precache, cache visited QR pages on demand (network-first
    // with offline fallback) so subsequent offline launches remain complete.
    if (cardPages.has(url.pathname.slice(1))) {
      if (cardPrecache) {
        event.respondWith(cardPrecache.matchPrecache(url.pathname)
          .catch(() => undefined).then((cached) => cached || fetch(request)));
      } else {
        const cardPageCacheName = `${cardCachePrefix}pages`;
        const pageUrl = new URL(url.pathname, url.origin).href;
        event.respondWith((async () => {
          try {
            const response = await fetch(request);
            const cacheControl = response.headers.get("Cache-Control") || "";
            const isPublicCardHtml = response.status === 200
              && response.type === "basic"
              && !response.redirected
              && !/(?:^|,)\s*(?:private|no-store)(?=\s*(?:[,=]|$))/i.test(cacheControl);
            if (isPublicCardHtml && (await response.clone().text()).includes('name="lock-in-card-release"')) {
              const cache = await caches.open(cardPageCacheName);
              await cache.put(pageUrl, response.clone()).catch(() => {});
            }
            return response;
          } catch {
            const cache = await caches.open(cardPageCacheName).catch(() => null);
            const cached = cache ? await cache.match(pageUrl) : undefined;
            return cached || Response.error();
          }
        })());
      }
    }
    return;
  }
  // Workbox precacheAndRoute already responds to precached manifest entries.
  // Handling them a second time would throw InvalidStateError and duplicate I/O.
  if (precachedPaths.has(url.pathname)) return;
  const scopePath = new URL(workerScope.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  const path = url.pathname.slice(scopePath.length);
  // Keep routing aligned with servers that decode separators before dispatch.
  if (/%(?:25|2e|2f|5c)/i.test(path)) return;
  const release = cardReleasePath.exec(path);
  if (release) {
    // Serve immutable card release assets cache-first and populate the release
    // cache on first visit so QR visitors retain full offline presentation.
    const releaseCacheName = cardCachePrefix + release[1];
    event.respondWith((async () => {
      try {
        const cache = await caches.open(releaseCacheName);
        const cached = await cache.match(request);
        if (cached && allowsRuntimeResponse(cached)) return cached;
        const response = await fetch(request);
        if (response.status === 200 && allowsRuntimeResponse(response)) {
          await cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return await fetch(request).catch(() => Response.error());
      }
    })());
    return;
  }
  if (!publicStyles.has(path) && !(publicAssetDirectory.test(path) && optionalAssetExtensions.test(path))) return;

  const isCodeAsset = codeAssetPattern.test(path);
  const targetCacheName = isCodeAsset ? codeAssetCache : optionalAssetCache;
  let cacheWrite = Promise.resolve();
  const delivery = (async () => {
    let cache;
    try {
      cache = await caches.open(targetCacheName);
      const cached = await cache.match(request);
      if (cached && allowsRuntimeResponse(cached)) return cached;
      if (cached) await cache.delete(request);
    } catch {
      // Private browsing, quota pressure or eviction may make the cache
      // unavailable. Serve the asset directly without attempting a cache write.
      return await fetch(request).catch(() => Response.error());
    }
    try {
      const asset = await fetchOptionalAsset(cache, request, {
        maxBytes: isCodeAsset ? codeAssetMaxBytes : optionalAssetMaxTransferBytes,
        trim: !isCodeAsset
      });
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
    try {
      await caches.delete(legacyPrivateCacheName);
      const cacheNames = await caches.keys();
      const cardCacheNames = cacheNames.filter(
        (name) => name.startsWith(cardCachePrefix) && name !== cardCachePrefix + "pages"
      );
      // CacheStorage preserves creation order. Keep the active and previous Card
      // snapshot. A failed or waiting installation cannot evict either one.
      const currentCard = cardToken ? cardCacheNames.indexOf(cardCachePrefix + cardToken) : -1;
      const evictCount = currentCard >= 0
        ? Math.max(0, currentCard - 1)
        : Math.max(0, cardCacheNames.length - 2);
      await Promise.all(cardCacheNames.slice(0, evictCount)
        .map((name) => caches.delete(name)));
      await Promise.all(cacheNames.map((cacheName) => {
        if (cacheName.startsWith(runtimeCachePrefix) && cacheName !== optionalAssetCache) return caches.delete(cacheName);
        if (cacheName.startsWith(codeAssetCachePrefix) && cacheName !== codeAssetCache) return caches.delete(cacheName);
        return Promise.resolve(false);
      }));
    } catch {
      // Never block worker activation if CacheStorage throws under Safari quota/private mode.
    }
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
    if (!hasPushOwner(binding) || binding.binding !== event.notification.data?.binding) return;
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
    if (!hasPushOwner(binding)) return; // Never opt a signed-out installation back in.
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
