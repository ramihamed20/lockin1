/// <reference lib="webworker" />
/* global __APP_VERSION__ */
import { readPushBinding, writePushBinding } from "./pwa/pushStorage.js";
import { notificationFromPush } from "./pwa/pushMessage.js";
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from "workbox-precaching";

clientsClaim();

/** @type {ServiceWorkerGlobalScope & {__WB_MANIFEST: Array<import("workbox-precaching").PrecacheEntry | string>}} */
const workerScope = /** @type {any} */ (self);

workerScope.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") workerScope.skipWaiting();
});

// @ts-expect-error Workbox injects this compile-time manifest placeholder.
precacheAndRoute(self.__WB_MANIFEST, {
  // Root is the public website now. Keep the existing card available offline.
  directoryIndex: null,
  urlManipulation: ({ url }) => ["/card/", "/en/card/"].includes(url.pathname)
    ? [new URL("index.html", url)]
    : []
});
cleanupOutdatedCaches();

const runtimeCachePrefix = "lock-in-optional-assets-";
const optionalAssetCache = `${runtimeCachePrefix}${__APP_VERSION__}`;
const optionalAssetExtensions = /\.(?:avif|webp|png|jpe?g|svg|gif|woff2?|js|css)$/i;
const optionalAssetCacheLimit = 96;
const pendingAssetRequests = new Map();

async function trimOptionalAssetCache(cache) {
  const keys = await cache.keys();
  const overflow = keys.length - optionalAssetCacheLimit;
  if (overflow > 0) await Promise.all(keys.slice(0, overflow).map((request) => cache.delete(request)));
}

async function fetchAndCacheOptionalAsset(cache, request) {
  const key = request.url;
  if (pendingAssetRequests.has(key)) return pendingAssetRequests.get(key).then((response) => response.clone());
  const pending = fetch(request)
    .then(async (response) => {
      if (response.ok && response.type === "basic") {
        await cache.put(request, response.clone());
        await trimOptionalAssetCache(cache);
      }
      return response;
    })
    .finally(() => pendingAssetRequests.delete(key));
  pendingAssetRequests.set(key, pending);
  return pending;
}

// Cache public presentation assets only after they are requested. The cache is
// versioned with the application build, so a cache hit is already current for
// this release and must not trigger a background network fetch/cache write on
// every PWA launch. That avoids competing I/O while the first screen scrolls.
// API and navigation responses are never added to this cache.
workerScope.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== workerScope.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    // Existing home-screen installs can retain their original root launch URL.
    // Keep the public page live when connected and use the app shell offline.
    event.respondWith(fetch(request).catch(async () => (
      (await matchPrecache("/index.html")) || Response.error()
    )));
    return;
  }
  if (!url.pathname.startsWith("/assets/") && !optionalAssetExtensions.test(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(optionalAssetCache);
    const cached = await cache.match(request);
    if (cached) return cached;
    return await fetchAndCacheOptionalAsset(cache, request).catch(() => Response.error());
  })());
});

// Version 1 of the replacement cached authenticated API GET responses. Delete
// that cache on activation without registering any API runtime caching again.
const legacyPrivateCacheName = ["api", "cache"].join("-");
workerScope.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await caches.delete(legacyPrivateCacheName);
    const cacheNames = await caches.keys();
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
