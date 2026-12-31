import { forgetPushAccount } from "../pwa/devicePush.js";
import { offlineDatabase } from "./database.js";
import { offlineAccessStatus } from "./lease.js";
import { clearOfflineDownloads } from "./downloads.js";
import { clearOfflinePriorityContext } from "./coordinator.js";
import { clearPreparedReader } from "./preparedReader.js";
import { CURRENT_USER_KEY, captureOfflineSession, invalidateOfflineSession } from "./sessionScope.js";
export { currentOfflineUserId } from "./sessionScope.js";

export async function rememberOfflineUser(user) {
  if (!user?.id) return;
  const previous = localStorage.getItem(CURRENT_USER_KEY);
  if (previous && previous !== String(user.id)) await forgetOfflineUser(previous);
  localStorage.setItem(CURRENT_USER_KEY, String(user.id));
  await offlineDatabase.putScoped(user.id, "profile", user, captureOfflineSession(user.id));
}

export async function restoreOfflineUser() {
  const userId = localStorage.getItem(CURRENT_USER_KEY);
  if (!userId) return null;
  const assertCurrent = captureOfflineSession(userId);
  const status = await offlineAccessStatus(userId);
  if (!status.available || !assertCurrent.isCurrent()) return null;
  const user = await offlineDatabase.get(userId, "profile");
  return assertCurrent.isCurrent() && user?.id === userId ? user : null;
}

// The student's own unsynced work and the progress it belongs to. Nothing here
// is downloaded content, and it lives in this account's own database, which no
// other account ever opens. It syncs the next time this account signs in.
const RETAINED_PREFIXES = ["operation:", "queue:", "as-run:", "as-runid:", "as-completed:", "answer:", "review-answer:"];

export function isRetainedOfflineWork(key) {
  const value = String(key);
  return RETAINED_PREFIXES.some((prefix) => value.startsWith(prefix))
    || /^knowledge:[^:]+:(?:ui$|(?:artifact|attempt|recovery):[^:]+)/.test(value);
}

/**
 * Locks an account's offline data: its lease, profile, manifest, directories
 * and every protected download are removed at once. Pending work is kept for
 * logout, but discarded after a confirmed demo account deletion.
 */
export async function forgetOfflineUser(userId, { discardPendingWork = false } = {}) {
  if (!userId) return;
  clearPreparedReader("logout");
  clearOfflinePriorityContext(userId);
  await import("../hooks/useCatalogDocument.js").then((m) => m.clearCatalogDocumentCache(String(userId))).catch(() => undefined);
  await import("../workspace/catalog/pdfJsAdapter.js").then((m) => m.releaseSharedPdfWorker()).catch(() => undefined);
  await forgetPushAccount(String(userId)).catch(() => undefined);
  invalidateOfflineSession();
  if (localStorage.getItem(CURRENT_USER_KEY) === String(userId)) localStorage.removeItem(CURRENT_USER_KEY);
  await offlineDatabase.delete(userId, "lease");
  await clearOfflineDownloads(userId, { logout: true });
  if (discardPendingWork) {
    await offlineDatabase.clear(userId);
  } else {
    for (const key of await offlineDatabase.keys(userId)) {
      if (!isRetainedOfflineWork(key)) await offlineDatabase.delete(userId, key);
    }
  }
}
