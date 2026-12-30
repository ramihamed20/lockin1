/**
 * App-private filesystem PDF storage for native Android/iOS (Capacitor Filesystem).
 *
 * Preserves account isolation (`lockin-offline/<userId>/`), SHA-256 checksum
 * filenames, bounded storage budget with LRU eviction metadata, and complete
 * user cleanup on logout/revocation while remaining immune to browser CacheStorage
 * eviction on low-storage Android handsets.
 */

import { getPlugin, isNativeApp } from "./bridge.js";

const BASE_DIR = "lockin-offline";
const DIRECTORY_DATA = "DATA";
const DEFAULT_MAX_BYTES = 512 * 1024 * 1024; // 512 MiB soft cap per account
const INDEX_FILE = "_lru_index.json";

function fsPlugin() {
  return isNativeApp() ? getPlugin("Filesystem") : null;
}

export function isNativeOfflineFilesystemAvailable() {
  const fs = fsPlugin();
  return Boolean(
    fs &&
      typeof fs.writeFile === "function" &&
      typeof fs.readFile === "function" &&
      typeof fs.deleteFile === "function"
  );
}

function safeSegment(value) {
  return encodeURIComponent(String(value || "").trim()).replace(/%/g, "_");
}

function userDir(userId) {
  return `${BASE_DIR}/${safeSegment(userId)}`;
}

function pdfFilePath(userId, itemId, checksum = "") {
  const suffix = checksum ? `_${safeSegment(checksum)}` : "";
  return `${userDir(userId)}/${safeSegment(itemId)}${suffix}.pdf`;
}

function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return globalThis.btoa(parts.join(""));
}

function base64ToBytes(b64) {
  const binary = globalThis.atob(String(b64 || ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function readLruIndex(userId) {
  const fs = fsPlugin();
  if (!fs) return {};
  try {
    const res = await fs.readFile({
      path: `${userDir(userId)}/${INDEX_FILE}`,
      directory: DIRECTORY_DATA,
      encoding: "utf8",
    });
    const parsed = JSON.parse(String(res?.data || "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLruIndex(userId, index) {
  const fs = fsPlugin();
  if (!fs) return;
  try {
    await fs.writeFile({
      path: `${userDir(userId)}/${INDEX_FILE}`,
      directory: DIRECTORY_DATA,
      data: JSON.stringify(index),
      encoding: "utf8",
      recursive: true,
    });
  } catch {
    // Non-fatal metadata error.
  }
}

async function enforceLruBudget(userId, index, maxBytes = DEFAULT_MAX_BYTES) {
  const fs = fsPlugin();
  if (!fs) return;
  const entries = Object.entries(index);
  let total = entries.reduce((sum, [, meta]) => sum + (Number(meta?.size) || 0), 0);
  if (total <= maxBytes) return;
  entries.sort((a, b) => (Number(a[1]?.lastAccess) || 0) - (Number(b[1]?.lastAccess) || 0));
  for (const [key, meta] of entries) {
    if (total <= maxBytes) break;
    if (meta?.path) {
      await fs.deleteFile({ path: meta.path, directory: DIRECTORY_DATA }).catch(() => {});
    }
    total -= Number(meta?.size) || 0;
    delete index[key];
  }
}

export async function writeNativeOfflinePdf(userId, itemId, checksum, bytes) {
  const fs = fsPlugin();
  if (!fs) return false;
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const path = pdfFilePath(userId, itemId, checksum);
  await fs.writeFile({
    path,
    directory: DIRECTORY_DATA,
    data: bytesToBase64(raw),
    recursive: true,
  });
  const index = await readLruIndex(userId);
  index[String(itemId)] = { path, checksum: String(checksum || ""), size: raw.byteLength, lastAccess: Date.now() };
  await enforceLruBudget(userId, index);
  await writeLruIndex(userId, index);
  return true;
}

export async function readNativeOfflinePdf(userId, itemId, checksum = "") {
  const fs = fsPlugin();
  if (!fs) return null;
  const path = pdfFilePath(userId, itemId, checksum);
  try {
    const res = await fs.readFile({ path, directory: DIRECTORY_DATA });
    const bytes = base64ToBytes(res?.data || "");
    const index = await readLruIndex(userId);
    if (index[String(itemId)]) {
      index[String(itemId)].lastAccess = Date.now();
      void writeLruIndex(userId, index);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function hasNativeOfflinePdf(userId, itemId, checksum = "") {
  const fs = fsPlugin();
  if (!fs || typeof fs.stat !== "function") return false;
  try {
    const info = await fs.stat({
      path: pdfFilePath(userId, itemId, checksum),
      directory: DIRECTORY_DATA,
    });
    return Number(info?.size) > 0;
  } catch {
    return false;
  }
}

export async function deleteNativeOfflinePdf(userId, itemId, checksum = "") {
  const fs = fsPlugin();
  if (!fs) return;
  const index = await readLruIndex(userId);
  const trackedPath = index[String(itemId)]?.path;
  if (trackedPath) {
    await fs.deleteFile({ path: trackedPath, directory: DIRECTORY_DATA }).catch(() => {});
  }
  await fs.deleteFile({ path: pdfFilePath(userId, itemId, checksum), directory: DIRECTORY_DATA }).catch(() => {});
  delete index[String(itemId)];
  await writeLruIndex(userId, index);
}

export async function clearAllNativeOfflinePdfs(userId) {
  const fs = fsPlugin();
  if (!fs || typeof fs.rmdir !== "function") return;
  await fs.rmdir({
    path: userDir(userId),
    directory: DIRECTORY_DATA,
    recursive: true,
  }).catch(() => {});
}
