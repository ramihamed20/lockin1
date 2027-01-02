import { offlineDatabase } from "./database.js";
import { captureOfflineSession, currentOfflineUserId } from "./sessionScope.js";
import { offlineAccessStatus } from "./lease.js";
import { fetchPdfBlob } from "./pdfTransfer.js";
import { warmOfflineReader } from "./readerWarmerRegistry.js";

const PREFIX = "personal-pdf:";
const MAX_BYTES = 20 * 1024 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW = /^\/api\/v1\/files\/[0-9a-f-]+\/view$/i;
const queues = new Map();
const key = (id) => PREFIX + id;

/** Only independently uploaded PDFs, never copies of protected catalog marks. */
export function cacheablePersonalPdf(sheet) {
  return Boolean(sheet && !sheet.copy && sheet.status === "ready" && ID.test(sheet.id)
    && VIEW.test(sheet.viewUrl) && /^[0-9a-f]{64}$/i.test(sheet.checksum || "")
    && Number.isSafeInteger(sheet.sizeBytes) && sheet.sizeBytes > 5 && sheet.sizeBytes <= MAX_BYTES);
}

async function verifiedBytes(blob, sheet) {
  if (!(blob instanceof Blob) || blob.size !== sheet.sizeBytes) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") return null;
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  const checksum = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  return checksum === sheet.checksum.toLowerCase() ? bytes : null;
}

/** Store the upload only after Django confirms the exact bytes and ownership.
 * @param {string} userId
 * @param {any} sheet
 * @param {any} subject
 * @param {Blob} blob
 * @param {() => void} [assertCurrent]
 */
export async function savePersonalPdf(userId, sheet, subject, blob, assertCurrent = captureOfflineSession(userId)) {
  if (!cacheablePersonalPdf(sheet)) return false;
  const bytes = await verifiedBytes(blob, sheet);
  if (!bytes) return false;
  assertCurrent();
  const saved = await offlineDatabase.updateScoped(userId, key(sheet.id), (previous) => {
    if (previous?.removed) return previous;
    return { sheet, subject, blob: new Blob([bytes], { type: "application/pdf" }), storedAt: Date.now() };
  }, assertCurrent);
  return !saved?.removed;
}

export async function forgetPersonalPdfs(userId, ids, assertCurrent = captureOfflineSession(userId)) {
  await offlineDatabase.putManyScoped(userId, ids.filter((id) => ID.test(id)).map((id) => [key(id), { removed: true }]), assertCurrent);
}

async function readCached(userId, sheet, assertCurrent) {
  const record = await offlineDatabase.get(userId, key(sheet.id));
  assertCurrent();
  if (record?.removed || record?.sheet?.viewUrl !== sheet.viewUrl || record?.sheet?.checksum !== sheet.checksum) return null;
  const bytes = await verifiedBytes(record.blob, sheet);
  assertCurrent();
  return bytes;
}

/** Offline reopening requires the existing account's verified offline lease. */
export async function cachedPersonalDetail(userId, id) {
  if (!userId || !ID.test(id) || !(await offlineAccessStatus(userId)).available) return null;
  const assertCurrent = captureOfflineSession(userId);
  const record = await offlineDatabase.get(userId, key(id));
  if (!cacheablePersonalPdf(record?.sheet) || record.blob?.size !== record.sheet.sizeBytes) return null;
  assertCurrent();
  return { sheet: record.sheet, subject: record.subject, seed: null, offline: true };
}

/** Reconcile only records older than this request, never a concurrent new upload. */
export async function reconcilePersonalPdfs(userId, slug, sheets, requestedAt, assertCurrent) {
  const keys = (await offlineDatabase.keys(userId)).filter((value) => String(value).startsWith(PREFIX));
  const allowed = new Map(sheets.filter(cacheablePersonalPdf).map((sheet) => [sheet.id, sheet]));
  for (const id of keys) {
    await offlineDatabase.updateScoped(userId, id, (record) => {
      if (!record || record.removed || record.subject?.slug !== slug || record.storedAt >= requestedAt) return record;
      const fresh = allowed.get(record.sheet.id);
      if (!fresh) return { removed: true };
      if (fresh.viewUrl !== record.sheet.viewUrl || fresh.checksum !== record.sheet.checksum) return undefined;
      return record;
    }, assertCurrent);
  }
}

export async function cachedPersonalList(userId, slug) {
  if (!userId || !(await offlineAccessStatus(userId)).available) return null;
  const assertCurrent = captureOfflineSession(userId);
  const keys = (await offlineDatabase.keys(userId)).filter((value) => String(value).startsWith(PREFIX));
  const entries = await offlineDatabase.getMany(userId, keys);
  assertCurrent();
  const matching = entries.filter((entry) => entry?.subject?.slug === slug && cacheablePersonalPdf(entry.sheet) && entry.blob?.size === entry.sheet.sizeBytes);
  return { subject: matching[0]?.subject || { slug, title: "" }, sheets: matching.map((entry) => entry.sheet) };
}

/** One full, verified transfer at a time per account, shared across tabs when Web Locks is available. */
async function queuedTransfer(userId, signal, run) {
  const name = `lock-in-personal-pdf-transfer:${userId}`;
  if (globalThis.navigator?.locks) return globalThis.navigator.locks.request(name, { signal }, run);
  const previous = queues.get(name) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => { signal.throwIfAborted(); return run(); });
  queues.set(name, next);
  try { return await next; }
  finally { if (queues.get(name) === next) queues.delete(name); }
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(undefined); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Check the actual device bytes, not just a flag in the server list. */
export async function personalPdfSaved(userId, sheet, signal) {
  if (!cacheablePersonalPdf(sheet) || currentOfflineUserId() !== String(userId)) return false;
  const assertCurrent = captureOfflineSession(userId);
  return queuedTransfer(userId, signal, async () => {
    signal.throwIfAborted();
    assertCurrent();
    const bytes = await readCached(userId, sheet, assertCurrent);
    signal.throwIfAborted();
    return Boolean(bytes);
  });
}

async function transferPersonalPdf(sheet, signal, assertCurrent, onProgress) {
  const item = { download_url: sheet.viewUrl, checksum: sheet.checksum, size: sheet.sizeBytes };
  // Avoid immediate retries while the server's connection cap is occupied.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      onProgress(0);
      return await fetchPdfBlob(item, { signal, assertCurrent, onProgress });
    } catch (error) {
      signal.throwIfAborted();
      assertCurrent();
      if (error?.status !== 429 || attempt === 2) throw error;
      await delay(attempt === 0 ? 1500 : 4000, signal);
    }
  }
  throw new Error("The PDF could not be downloaded. Please try again.");
}

/** Explicit Download/Update must persist the complete verified file before reporting success.
 * Keep the previous copy until a replacement is verified and committed.
 * @param {string} userId
 * @param {any} sheet
 * @param {any} subject
 * @param {{ signal: AbortSignal, onProgress?: (fraction: number) => void }} options
 */
export async function downloadPersonalPdf(userId, sheet, subject, { signal, onProgress = () => {} }) {
  if (!cacheablePersonalPdf(sheet) || currentOfflineUserId() !== String(userId)) throw new Error("This PDF cannot be downloaded.");
  const assertCurrent = captureOfflineSession(userId);
  const check = () => { signal.throwIfAborted(); assertCurrent(); };
  await queuedTransfer(userId, signal, async () => {
    check();
    const blob = await transferPersonalPdf(sheet, signal, assertCurrent, onProgress);
    check();
    if (!(await savePersonalPdf(userId, sheet, subject, blob, check))) {
      throw new Error("The PDF could not be saved on this device.");
    }
    check();
  });
  check();
  void warmOfflineReader().catch(() => undefined);
}

export async function personalPdfSource(userId, sheet, subject, signal, offline = false) {
  if (!cacheablePersonalPdf(sheet) || currentOfflineUserId() !== String(userId)) return null;
  const assertCurrent = captureOfflineSession(userId);
  const check = () => { signal.throwIfAborted(); assertCurrent(); };
  check();
  if (offline && !(await offlineAccessStatus(userId)).available) throw new Error("Reconnect to open this PDF.");
  const local = await readCached(userId, sheet, assertCurrent).catch(() => null);
  check();
  if (local) return { data: local };
  if (offline) throw new Error("This PDF is not saved on this device. Reconnect to download it.");
  return queuedTransfer(userId, signal, async () => {
    check();
    const again = await readCached(userId, sheet, assertCurrent).catch(() => null);
    check();
    if (again) return { data: again };
    const blob = await transferPersonalPdf(sheet, signal, assertCurrent, () => {});
    check();
    // Disk quota/eviction must not stop a valid, authorized online PDF opening.
    await savePersonalPdf(userId, sheet, subject, blob, assertCurrent).catch(() => false);
    check();
    const data = new Uint8Array(await blob.arrayBuffer());
    check();
    return { data };
  });
}
