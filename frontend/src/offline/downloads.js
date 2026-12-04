import { API_BASE_PATH, request } from "../api/client.js";
import { offlineDatabase } from "./database.js";
import { offlineAccessStatus } from "./lease.js";
import { captureOfflineSession, mutateOfflineCache } from "./sessionScope.js";
import { fetchPdfBlob } from "./pdfTransfer.js";

const cacheName = (userId) => `lock-in-private-offline-v1-${userId}`;
const cacheKey = (userId, itemId, checksum = "") => new URL(`/__lockin_offline__/${encodeURIComponent(userId)}/${encodeURIComponent(itemId)}${checksum ? `/${encodeURIComponent(checksum)}` : ""}`, globalThis.location.origin).href;
async function cachedFile(cache, userId, item) {
  return await cache.match(cacheKey(userId, item.id, item.checksum)) || await cache.match(cacheKey(userId, item.id));
}
function belongsToItem(url, userId, itemId) {
  const base = cacheKey(userId, itemId);
  return url === base || url.startsWith(`${base}/`);
}
function cacheRequestUrl(request) { return typeof request === "string" ? request : request.url; }
// Content kept in IndexedDB rather than Cache Storage: small JSON bundles that
// include answer keys, which must never sit in a cache a URL could address.
const JSON_TYPES = new Set(["questions", "active_study"]);
const activeDownloads = new Map();
const manifestReads = new Map();
const readerLoads = new Map();
const readerKey = (userId, url) => `${userId}|${url}`;
const removalKey = (itemId) => `removed-download:${itemId}`;

/** An explicit device removal is respected until a manual download restores it. */
export async function isOfflineItemRemoved(userId, itemId) {
  return Boolean(await offlineDatabase.get(userId, removalKey(itemId)));
}

/** The visible reader owns its transport; background downloads yield to it. */
export function prioritizePdfRead(userId, url) {
  const key = readerKey(userId, url);
  const token = {};
  const readers = readerLoads.get(key) || new Set();
  readers.add(token);
  readerLoads.set(key, readers);
  for (const download of activeDownloads.values()) {
    if (download.readerKey === key) download.controller.abort();
  }
  return () => {
    readers.delete(token);
    if (!readers.size && readerLoads.get(key) === readers) readerLoads.delete(key);
  };
}

export async function fetchOfflineManifest(userId, assertCurrent = captureOfflineSession(userId)) {
  assertCurrent();
  const existing = manifestReads.get(userId);
  if (existing?.assertCurrent.isCurrent()) return existing.promise;
  const state = { assertCurrent, promise: null };
  manifestReads.set(userId, state);
  state.promise = (async () => {
    const manifest = await request("/offline/manifest/");
    if (!Array.isArray(manifest?.items) || !Array.isArray(manifest?.subjects)) throw new Error("Invalid offline manifest.");
    await offlineDatabase.putScoped(userId, "manifest", { ...manifest, fetched_at: new Date().toISOString() }, assertCurrent);
    return manifest;
  })();
  try { return await state.promise; }
  finally { if (manifestReads.get(userId) === state) manifestReads.delete(userId); }
}

export async function readOfflineManifest(userId) {
  return offlineDatabase.get(userId, "manifest");
}

export async function readDownloadMetadata(userId, itemId) {
  return offlineDatabase.get(userId, `download:${itemId}`);
}

/**
 * The item and everything it needs, dependencies first. An unknown or cyclic
 * dependency makes the graph unusable rather than silently shorter.
 * @param {{ items?: any[] } | null | undefined} manifest
 * @param {any} item
 */
export function dependencyGraph(manifest, item) {
  const index = new Map((manifest?.items || []).map((entry) => [entry.id, entry]));
  const ordered = [];
  const visiting = new Set();
  const done = new Set();
  const visit = (entry) => {
    if (done.has(entry.id)) return;
    if (visiting.has(entry.id)) throw new Error("This download has a circular dependency.");
    visiting.add(entry.id);
    for (const id of entry.dependencies || []) {
      const dependency = index.get(id);
      if (!dependency?.available) throw new Error("A required part of this download is unavailable.");
      visit(dependency);
    }
    visiting.delete(entry.id);
    done.add(entry.id);
    ordered.push(entry);
  };
  visit(item);
  return ordered;
}

async function isOwnContentStored(userId, item) {
  const metadata = await readDownloadMetadata(userId, item.id);
  if (metadata?.blocked || metadata?.checksum !== item.checksum || metadata?.version !== item.version) return false;
  if (JSON_TYPES.has(item.type)) return Boolean(await offlineDatabase.get(userId, `content:${item.id}:${item.checksum}`));
  return Boolean(await cachedFile(await caches.open(cacheName(userId)), userId, item));
}

/**
 * True only when this exact version and every dependency's exact version are
 * stored. A bundle whose PDF failed or changed is not offline ready.
 */
export async function isOfflineItemStored(userId, item, manifest = null) {
  const graph = dependencyGraph(manifest || await readOfflineManifest(userId) || { items: [item] }, item);
  for (const entry of graph) if (!(await isOwnContentStored(userId, entry))) return false;
  return true;
}

/**
 * "downloaded": this version and its dependencies are stored.
 * "update": an older version is stored; the student can keep using it.
 * "incomplete": part of the bundle is stored; it is not offline ready.
 * "download": nothing is stored yet.
 */
export async function offlineItemState(userId, item, manifest = null) {
  let graph;
  try {
    graph = dependencyGraph(manifest || await readOfflineManifest(userId) || { items: [item] }, item);
  } catch {
    return "unavailable";
  }
  const stored = await Promise.all(graph.map((entry) => isOwnContentStored(userId, entry)));
  if (stored.every(Boolean)) return "downloaded";
  const metadata = await Promise.all(graph.map((entry) => readDownloadMetadata(userId, entry.id)));
  if (metadata.every(Boolean)) return "update";
  return metadata.some(Boolean) || stored.some(Boolean) ? "incomplete" : "download";
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function jsonSize(value) {
  return new globalThis.TextEncoder().encode(JSON.stringify(value)).length;
}

/** Keeps exactly one stored version of a JSON bundle. */
async function storeJsonContent(userId, item, bundle, assertCurrent) {
  const metadata = { ...item, downloadedAt: new Date().toISOString(), storedSize: jsonSize(bundle) };
  const committed = await mutateOfflineCache(userId, async () => {
    assertCurrent();
    if (await isOfflineItemRemoved(userId, item.id)) return false;
    await offlineDatabase.putManyScoped(userId, [
      [`content:${item.id}:${item.checksum}`, bundle],
      [`download:${item.id}`, metadata]
    ], assertCurrent);
    return true;
  });
  if (!committed) return null;
  // Cleanup does not hold the cache lock while logout waits for storage.
  const storedKeys = await offlineDatabase.keys(userId);
  assertCurrent();
  if ((await readDownloadMetadata(userId, item.id))?.checksum !== item.checksum) return metadata;
  for (const key of storedKeys) {
    const text = String(key);
    if (text.startsWith(`content:${item.id}:`) && text !== `content:${item.id}:${item.checksum}`) await offlineDatabase.deleteScoped(userId, key, assertCurrent);
  }
  return metadata;
}

export function validActiveStudyBundle(bundle, item) {
  if (!bundle || bundle.content_version !== item.checksum || bundle.sheet_id !== item.sheet_id || bundle.edition !== item.edition) return false;
  if (!Number.isInteger(bundle.rules?.checkpoint_pass) || !Number.isInteger(bundle.rules?.final_pass)) return false;
  const difficulties = Object.values(bundle.difficulties || {});
  if (!difficulties.length || !Array.isArray(bundle.availability?.difficulties)) return false;
  const complete = (question) => {
    if (!question || typeof question.question !== "string" || !question.question.trim() ||
        typeof question.explanation !== "string" || !question.explanation.trim()) return false;
    if (question.type === "true_false") return typeof question.correct_answer === "boolean" && question.options === undefined;
    return (!question.type || question.type === "mcq") && question.options &&
      typeof question.correct_answer === "string" && question.correct_answer in question.options;
  };
  return difficulties.every((difficulty) => Array.isArray(difficulty.page_ranges)
    && Array.isArray(difficulty.parts)
    && difficulty.parts.length === difficulty.number_of_parts
    && difficulty.page_ranges.length === difficulty.number_of_parts
    && difficulty.parts.every((part) => Array.isArray(part.questions) && part.questions.length > 0 && part.questions.every(complete))
    && Array.isArray(difficulty.final_exam?.questions) && difficulty.final_exam.questions.length > 0
    && difficulty.final_exam.questions.every(complete));
}

// Anchored paths with one identifier segment: no "/" or "." can reach it.
async function downloadJson(userId, item, assertCurrent) {
  assertCurrent();
  if (item.type === "questions") {
    if (!/^\/api\/v1\/offline\/questions\/[\w-]+\/\?source=(exam|ai-sheet)$/i.test(item.download_url)) throw new Error("Invalid question download.");
    const bundle = await request(item.download_url.slice(API_BASE_PATH.length));
    if (bundle?.content_version !== item.checksum || !Array.isArray(bundle.results) || bundle.results.length !== bundle.count || !bundle.answer_keys ||
        bundle.results.some((question) => !Array.isArray(bundle.answer_keys[question.id]?.correct_choice_ids))) throw new Error("Question download is incomplete.");
    return storeJsonContent(userId, item, bundle, assertCurrent);
  }
  if (!/^\/api\/v1\/offline\/active-study\/[\w-]+\/\?edition=(university|lockin)$/i.test(item.download_url)) throw new Error("Invalid Active Study download.");
  const bundle = await request(item.download_url.slice(API_BASE_PATH.length));
  if (!validActiveStudyBundle(bundle, item)) throw new Error("The Active Study download is incomplete.");
  const metadata = await storeJsonContent(userId, item, bundle, assertCurrent);
  if (!metadata) return null;
  assertCurrent();
  // Seeds this device's progress from the server. Progress this device made
  // itself is never overwritten here.
  const { seedActiveStudyRuns } = await import("./activeStudy.js");
  await seedActiveStudyRuns(userId, bundle).catch(() => undefined);
  return metadata;
}

async function downloadFile(userId, item, onProgress, assertCurrent, signal) {
  assertCurrent();
  if (!/^\/api\/v1\/files\/[\w-]+\/(view|download)$/.test(item.download_url)) throw new Error("Invalid download item.");
  try {
    const blob = await fetchPdfBlob(item, { signal, onProgress, assertCurrent });
    return storePdfBlob(userId, item, blob, blob.size, assertCurrent);
  } catch (error) {
    assertCurrent();
    if ([401, 403, 404].includes(error?.status)) await setStoredPdfAccess(userId, item.download_url, false);
    throw error;
  }
}

let readerWarmPromise = null;

async function waitForServiceWorkerController() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  if (!registration || (!registration.installing && !registration.waiting && !registration.active)) {
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControl);
      globalThis.clearTimeout(timer);
      resolve(value);
    };
    const onControl = () => finish(Boolean(navigator.serviceWorker.controller));
    const timer = globalThis.setTimeout(() => finish(Boolean(navigator.serviceWorker.controller)), 10_000);
    navigator.serviceWorker.addEventListener("controllerchange", onControl, { once: true });
    if (navigator.serviceWorker.controller) finish(true);
  });
}

async function waitForCached(urls) {
  if (typeof caches === "undefined" || !urls.length) return;
  const deadline = Date.now() + 1_500;
  while (Date.now() < deadline) {
    const matches = await Promise.all(urls.map((url) => caches.match(url).catch(() => undefined)));
    if (matches.every(Boolean)) return;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 40));
  }
}

/**
 * Warms the lazy PDF reader chunks, PDF.js worker, and active locale into the
 * service worker runtime cache before a PDF download reports offline-ready so
 * cold offline starts open the reader without forcing every PWA install to
 * precache ~2.6 MiB of PDF.js assets upfront.
 */
function warmOfflinePdfReader() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return Promise.resolve();
  readerWarmPromise ??= (async () => {
    const controlled = await waitForServiceWorkerController();
    if (!controlled) {
      readerWarmPromise = null;
      return;
    }
    const [pdfjsLib] = await Promise.all([
      import("../workspace/catalog/pdfJsAdapter.js").then((mod) => mod.loadPdfLibrary()),
      import("../workspace/catalog/WorkspaceKeepAlive.jsx"),
      import("../pages/CatalogFocusWorkspace.jsx"),
      import("../workspace/assistance/StudyCompanion.jsx"),
      import("../pages/Materials.jsx"),
      import("../pages/Dashboard.jsx")
    ]);
    const workerSrc = pdfjsLib?.GlobalWorkerOptions?.workerSrc;
    const warmUrls = new Set();
    if (typeof workerSrc === "string" && workerSrc) {
      warmUrls.add(new URL(workerSrc, globalThis.location.origin).href);
    }
    if (typeof globalThis.performance?.getEntriesByType === "function") {
      for (const entry of globalThis.performance.getEntriesByType("resource")) {
        if (/\/assets\/[^?#]+\.(?:m?js|css)$/.test(entry.name)) warmUrls.add(entry.name);
      }
    }
    const urlList = [...warmUrls];
    await Promise.all(urlList.map((url) => fetch(url).then((res) => res.arrayBuffer()).catch(() => undefined)));
    await waitForCached(urlList);
  })().catch(() => {
    readerWarmPromise = null;
  });
  return readerWarmPromise;
}

async function storePdfBlob(userId, item, blob, received, assertCurrent) {
  await warmOfflinePdfReader();
  return mutateOfflineCache(userId, async () => {
    assertCurrent();
    if (await isOfflineItemRemoved(userId, item.id)) return null;
    const manifest = await readOfflineManifest(userId);
    const current = manifest?.items?.find((entry) => entry.id === item.id && entry.available);
    // A response from before a manifest refresh must not replace newer bytes.
    if (manifest && (!current || current.download_url !== item.download_url || current.checksum !== item.checksum || current.version !== item.version)) return null;
    const existing = await readDownloadMetadata(userId, item.id);
    if (existing?.blocked && existing.download_url === item.download_url) return null;
    const cache = await caches.open(cacheName(userId));
    assertCurrent();
    const key = cacheKey(userId, item.id, item.checksum);
    const previous = await cache.match(key);
    await cache.put(key, new Response(blob, { headers: { "Content-Type": blob.type, "Content-Length": String(received) } }));
    const nextMetadata = { ...item, downloadedAt: new Date().toISOString(), storedSize: received };
    try {
      await offlineDatabase.putScoped(userId, `download:${item.id}`, nextMetadata, assertCurrent);
    } catch (error) {
      // The same checksum may already belong to the previous document version.
      if (previous) await cache.put(key, previous).catch(() => undefined);
      else await cache.delete(key).catch(() => undefined);
      throw error;
    }
    // The new version is committed before removing the old one. A failed
    // download or metadata write leaves the previous PDF usable offline.
    for (const request of await cache.keys()) {
      const url = cacheRequestUrl(request);
      if (belongsToItem(url, userId, item.id) && url !== key) await cache.delete(request);
    }
    return nextMetadata;
  });
}

async function performDownload(userId, item, onProgress, assertCurrent, signal) {
  assertCurrent();
  if (!item?.available || typeof item.download_url !== "string") throw new Error("Invalid download item.");
  if (await isOfflineItemRemoved(userId, item.id)) return null;
  if (await isOwnContentStored(userId, item)) {
    if (!JSON_TYPES.has(item.type)) await warmOfflinePdfReader();
    return readDownloadMetadata(userId, item.id);
  }
  if (!JSON_TYPES.has(item.type)) {
    const stored = await readDownloadMetadata(userId, item.id);
    if (stored?.blocked && stored.download_url === item.download_url) return null;
    // A Lockin summary can reuse the university summary's exact same file.
    const aliases = (await readOfflineManifest(userId))?.items?.filter((entry) => entry.available && entry.id !== item.id && entry.download_url === item.download_url && entry.checksum === item.checksum) || [];
    for (const alias of aliases) {
      const source = await readDownloadMetadata(userId, alias.id);
      if (source?.download_url !== item.download_url || source?.checksum !== item.checksum) continue;
      const bytes = await readOfflinePdfBytes(userId, alias.id).catch(() => null);
      if (bytes) return storePdfBlob(userId, item, new Blob([bytes], { type: "application/pdf" }), bytes.length, assertCurrent);
    }
  }
  if (item.size && navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate().catch(() => null);
    if (estimate?.quota && estimate.quota - (estimate.usage || 0) < item.size * 1.1) {
      throw Object.assign(new Error("This device is low on storage. Remove a download and try again."), { name: "QuotaExceededError" });
    }
  }
  assertCurrent();
  if (!JSON_TYPES.has(item.type) && readerLoads.has(readerKey(userId, item.download_url))) return null;
  const metadata = JSON_TYPES.has(item.type) ? await downloadJson(userId, item, assertCurrent) : await downloadFile(userId, item, onProgress, assertCurrent, signal);
  onProgress(1);
  return metadata;
}

/** Coalesce bulk/manual/reconnect requests for the same account and version. */
async function downloadOne(userId, item, onProgress, assertCurrent) {
  assertCurrent();
  if (!item?.available) throw new Error("Invalid download item.");
  const key = JSON_TYPES.has(item.type)
    ? `${userId}|${item.id}|${item.version}|${item.checksum}`
    : `${userId}|${item.download_url}|${item.checksum}`;
  let download = activeDownloads.get(key);
  if (download && (!download.assertCurrent.isCurrent() || download.controller.signal.aborted)) {
    download.controller.abort();
    download = null;
  }
  if (download) {
    download.listeners.add(onProgress);
    try {
      const stored = await download.promise;
      return stored && stored.id !== item.id
        ? downloadOne(userId, item, onProgress, assertCurrent) : stored;
    }
    finally { download.listeners.delete(onProgress); }
  }
  const controller = new AbortController();
  const listeners = new Set([onProgress]);
  download = { userId, itemId: item.id, controller, listeners, assertCurrent, readerKey: readerKey(userId, item.download_url), promise: null };
  activeDownloads.set(key, download);
  const perform = () => performDownload(userId, item, (progress) => {
    for (const listener of listeners) listener(progress);
  }, assertCurrent, controller.signal);
  // Other tabs also recheck the committed version before starting a transfer.
  download.promise = navigator.locks
    ? navigator.locks.request(`lock-in:download:${key}`, { signal: controller.signal }, perform)
    : perform();
  try { return await download.promise; }
  finally { if (activeDownloads.get(key) === download) activeDownloads.delete(key); }
}

/**
 * Downloads an item after everything it depends on. Each part is verified and
 * stored on its own, so a retry fetches only what is still missing, and the
 * item is reported offline ready only once the whole graph is stored.
 * @param {string} userId
 * @param {any} item
 * @param {(progress: number) => void} [onProgress]
 * @param {{ manual?: boolean, manifest?: any, assertCurrent?: () => void }} [options]
 */
export async function downloadOfflineItem(userId, item, onProgress = () => {}, { manual = false, manifest = null, assertCurrent = captureOfflineSession(userId) } = {}) {
  const graph = dependencyGraph(manifest || await readOfflineManifest(userId) || { items: [item] }, item);
  if (manual && navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
  if (manual) await mutateOfflineCache(userId, async () => {
    for (const entry of graph) await offlineDatabase.deleteScoped(userId, removalKey(entry.id), assertCurrent);
  });
  let metadata = null;
  for (let index = 0; index < graph.length; index += 1) {
    metadata = await downloadOne(userId, graph[index], (progress) => onProgress((index + progress) / graph.length), assertCurrent);
  }
  onProgress(1);
  return metadata;
}

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/**
 * The stored bytes of a downloaded PDF, read afresh for every open.
 *
 * The reader is given the bytes, never an object URL: PDF.js fetches a URL
 * itself, and the edge's `connect-src 'self'` blocks a `blob:` fetch, which
 * PDF.js reports as "Unexpected server response (0)". Bytes need no URL,
 * outlive no page, and are checked against what the download stored.
 * @returns {Promise<Uint8Array<ArrayBuffer> | null>}
 */
export async function readOfflinePdfBytes(userId, itemId, { onlineAuthorized = false } = {}) {
  const assertCurrent = captureOfflineSession(userId);
  if (!onlineAuthorized && !(await offlineAccessStatus(userId)).available) return null;
  if (await isOfflineItemRemoved(userId, itemId)) return null;
  const current = (await readOfflineManifest(userId))?.items?.find((item) => item.id === itemId && item.available);
  const stored = await readDownloadMetadata(userId, itemId);
  if (!current || !stored || stored.blocked || current.type !== stored.type || JSON_TYPES.has(stored.type)) return null;
  const response = await cachedFile(await caches.open(cacheName(userId)), userId, stored);
  if (!response) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || (stored.storedSize && bytes.length !== stored.storedSize) || PDF_SIGNATURE.some((value, index) => bytes[index] !== value)) {
    throw new Error("The downloaded copy of this PDF is damaged. Download it again.");
  }
  if (stored.checksum && await sha256(bytes) !== stored.checksum.toLowerCase()) {
    throw new Error("The downloaded copy of this PDF is damaged. Download it again.");
  }
  assertCurrent();
  return bytes;
}

/** Whether a version of this downloaded file (current or older) is stored. */
export async function hasStoredOfflineFile(userId, itemId) {
  if (await isOfflineItemRemoved(userId, itemId)) return false;
  const stored = await readDownloadMetadata(userId, itemId);
  return Boolean(stored && !stored.blocked && !JSON_TYPES.has(stored.type) && await cachedFile(await caches.open(cacheName(userId)), userId, stored));
}

/** The downloaded item behind an online file view URL, when one is stored. */
export async function findDownloadedPdfItem(userId, viewUrl) {
  const items = (await readOfflineManifest(userId))?.items?.filter((entry) => entry.available && ["sheet", "summary"].includes(entry.type)) || [];
  // A refreshed manifest can precede the replacement download. Read the old
  // file only through its old URL and version, never through the new URL.
  const stored = (await offlineDatabase.getMany(userId, items.map((entry) => `download:${entry.id}`)))
    .filter((entry) => entry?.download_url === viewUrl);
  for (const item of stored) {
    if (await hasStoredOfflineFile(userId, item.id)) return item;
  }
  return stored[0] || null;
}

/** Save the bytes PDF.js already loaded; opening a sheet never downloads it twice. */
export async function storeOpenedPdf(userId, viewUrl, data) {
  const assertCurrent = captureOfflineSession(userId);
  if (!/^\/api\/v1\/files\/[0-9a-f-]+\/view$/i.test(viewUrl)) return null;
  let manifest = await readOfflineManifest(userId);
  const find = () => manifest?.items?.find((entry) => entry.available && ["sheet", "summary"].includes(entry.type) && entry.download_url === viewUrl);
  let item = find();
  if (!item) { manifest = await fetchOfflineManifest(userId, assertCurrent); item = find(); }
  if (!item) return null;
  if (await isOwnContentStored(userId, item) && await readOfflinePdfBytes(userId, item.id, { onlineAuthorized: true }).catch(() => null)) return null;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (!/^[a-f0-9]{64}$/i.test(item.checksum || "") || !bytes.length ||
      (item.size && bytes.length !== item.size) || PDF_SIGNATURE.some((value, index) => bytes[index] !== value) ||
      await sha256(bytes) !== item.checksum.toLowerCase()) throw new Error("Download integrity check failed.");
  assertCurrent();
  const blob = new Blob([bytes], { type: "application/pdf" });
  return storePdfBlob(userId, item, blob, bytes.length, assertCurrent);
}

/** A known server denial locks the downloaded PDF without deleting student work. */
export async function setStoredPdfAccess(userId, viewUrl, allowed) {
  const assertCurrent = captureOfflineSession(userId);
  const manifest = await readOfflineManifest(userId);
  const items = (manifest?.items || []).filter((entry) => entry?.available && ["sheet", "summary"].includes(entry.type));
  const stored = await offlineDatabase.getMany(userId, items.map((entry) => `download:${entry.id}`));
  await mutateOfflineCache(userId, async () => {
    for (const item of stored.filter((entry) => entry?.download_url === viewUrl)) {
      await offlineDatabase.updateScoped(userId, `download:${item.id}`, (current) => {
        if (!current || current.download_url !== viewUrl) return current;
        return { ...current, blocked: !allowed };
      }, assertCurrent);
    }
  });
}

/** Removes downloaded content only. Progress and unsynced work stay on the device. */
export async function removeOfflineItem(userId, itemId) {
  await mutateOfflineCache(userId, async () => {
    await offlineDatabase.put(userId, removalKey(itemId), true);
    for (const download of activeDownloads.values()) {
      if (download.userId === userId && download.itemId === itemId) download.controller.abort();
    }
    const cache = await caches.open(cacheName(userId));
    for (const request of await cache.keys()) {
      if (belongsToItem(cacheRequestUrl(request), userId, itemId)) await cache.delete(request);
    }
    await offlineDatabase.delete(userId, `download:${itemId}`);
    for (const key of await offlineDatabase.keys(userId)) {
      if (String(key).startsWith(`content:${itemId}:`)) await offlineDatabase.delete(userId, key);
    }
  });
}

export async function clearOfflineDownloads(userId, { logout = false } = {}) {
  await mutateOfflineCache(userId, async () => {
    const keys = await offlineDatabase.keys(userId);
    if (!logout) {
      const manifest = await readOfflineManifest(userId);
      const ids = new Set([
        ...(manifest?.items || []).map((item) => item.id),
        ...keys.filter((key) => String(key).startsWith("download:")).map((key) => String(key).slice(9)),
        ...[...activeDownloads.values()].filter((entry) => entry.userId === userId).map((entry) => entry.itemId)
      ]);
      const preferences = await offlineDatabase.get(userId, "preferences") || {};
      await offlineDatabase.putMany(userId, [
        ...[...ids].map((id) => [removalKey(id), true]),
        ["preferences", { ...preferences, automatic: false }]
      ]);
    }
    for (const download of activeDownloads.values()) if (download.userId === userId) download.controller.abort();
    await caches.delete(cacheName(userId));
    for (const key of keys) {
      if (String(key).startsWith("download:") || String(key).startsWith("content:")) await offlineDatabase.delete(userId, key);
    }
  });
}

export async function offlineDownloadStats(userId) {
  const keys = (await offlineDatabase.keys(userId)).filter((key) => String(key).startsWith("download:"));
  const records = (await offlineDatabase.getMany(userId, keys)).filter(Boolean);
  const cache = await caches.open(cacheName(userId));
  const items = (await Promise.all(records.map(async (item) => {
    const present = JSON_TYPES.has(item.type)
      ? Boolean(await offlineDatabase.get(userId, `content:${item.id}:${item.checksum}`))
      : Boolean(await cachedFile(cache, userId, item));
    return present ? item : null;
  }))).filter(Boolean);
  return { items, count: items.length, bytes: items.reduce((sum, item) => sum + (item.storedSize || 0), 0) };
}

export function mayAutoDownload(networkPreference) {
  if (networkPreference !== "wifi") return true;
  const networkNavigator = /** @type {Navigator & {connection?: {type?: string}, mozConnection?: {type?: string}, webkitConnection?: {type?: string}}} */ (navigator);
  const connection = networkNavigator.connection || networkNavigator.mozConnection || networkNavigator.webkitConnection;
  // Network Information is absent on Safari. An unknown network must not silently
  // disable an opted-in feature; manual downloads remain available everywhere.
  return !connection?.type || connection.type === "wifi" || connection.type === "ethernet";
}

async function storedBundle(userId, id) {
  if (!(await offlineAccessStatus(userId)).available) return null;
  const manifest = await readOfflineManifest(userId);
  const current = manifest?.items?.find((item) => item.id === id && item.available);
  if (!current) return null;
  if (await isOfflineItemStored(userId, current, manifest)) {
    return offlineDatabase.get(userId, `content:${id}:${current.checksum}`);
  }
  // A newer manifest can list a version not downloaded yet. The stored
  // version stays usable offline until the update arrives.
  const metadata = await readDownloadMetadata(userId, id);
  return metadata ? offlineDatabase.get(userId, `content:${id}:${metadata.checksum}`) : null;
}

export async function getOfflineQuestions(userId, sheetId, source) {
  return storedBundle(userId, `questions:${sheetId}:${source}`);
}

export async function getOfflineActiveStudy(userId, sheetId, edition = "university") {
  return storedBundle(userId, `active_study:${sheetId}:${edition || "university"}`);
}

/**
 * Everything one sheet edition needs offline: its PDF, its Active Study (with
 * that PDF as a dependency), its summary and the sheet's question banks.
 */
export function sheetEditionItems(manifest, { materialSlug, sheetSlug, edition }) {
  const items = manifest?.items || [];
  const pdf = items.find((entry) => entry.type === "sheet" && entry.material_slug === materialSlug && entry.sheet_slug === sheetSlug && entry.edition === edition);
  if (!pdf) return [];
  return items.filter((entry) => entry.available && (
    entry.id === pdf.id
    || (entry.sheet_id === pdf.sheet_id && entry.edition === edition && ["active_study", "summary"].includes(entry.type))
    || (entry.sheet_id === pdf.sheet_id && entry.type === "questions")
  ));
}
