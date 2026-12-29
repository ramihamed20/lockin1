import { request } from "../api/client.js";
import { offlineDatabase } from "./database.js";
import { clearOfflineDownloads, downloadOfflineItem, fetchOfflineManifest, hasActiveReaderLoads, isOfflineItemStored, isOfflineItemRemoved, mayAutoDownload } from "./downloads.js";
import { saveVerifiedLease, offlineAccessStatus } from "./lease.js";
import { isReaderGestureActive } from "./preparedReader.js";
import { flushPendingOperations, pendingOfflineOperations } from "./queue.js";
// Registers the Focus and Review operation handlers with the shared queue.
import "./focusSync.js";
import "./rescueSync.js";
import "./studyPlan.js";
import { refreshReviewSnapshot } from "./review.js";
import { captureOfflineSession, currentOfflineUserId, mutateOfflineCache } from "./sessionScope.js";

export const DEFAULT_OFFLINE_PREFERENCES = Object.freeze({
  automatic: true,
  network: "any",
  types: { sheet: true, summary: true, active_study: false, questions: false }
});

const NON_REVOCATION_403_CODES = new Set(["not_authenticated", "authentication_failed", "csrf_failed"]);

export function shouldRevokeOfflineContent(error) {
  if (!error || error.status !== 403) return false;
  const code = String(error.code || "").toLowerCase();
  if (code && NON_REVOCATION_403_CODES.has(code)) return false;
  const message = String(error.message || "");
  if (/\bcsrf\b/i.test(message)) return false;
  return true;
}

export async function readOfflinePreferences(userId) {
  const stored = await offlineDatabase.get(userId, "preferences") || {};
  return { ...DEFAULT_OFFLINE_PREFERENCES, ...stored, types: { ...DEFAULT_OFFLINE_PREFERENCES.types, ...(stored.types || {}) } };
}

export async function saveOfflinePreferences(userId, preferences) {
  const assertCurrent = captureOfflineSession(userId);
  await mutateOfflineCache(userId, async () => {
    const previous = await offlineDatabase.get(userId, "preferences");
    // A deliberate off → on action starts automatic storage again, including
    // files previously cleared. Ordinary preference edits keep exclusions.
    if (previous?.automatic === false && preferences.automatic === true) {
      for (const key of await offlineDatabase.keys(userId)) {
        if (String(key).startsWith("removed-download:")) await offlineDatabase.deleteScoped(userId, key, assertCurrent);
      }
    }
    await offlineDatabase.putScoped(userId, "preferences", preferences, assertCurrent);
  });
}

const activeRuns = new Map();
const lastRuns = new Map();
const retryTimers = new Map();
const downloadRuns = new Map();
const manifestChecks = new Map();
const priorityContexts = new Map();
// Foreground triggers (focus, resume, visibility) can fire in bursts. A quiet
// period between automatic runs keeps them from turning into a request loop;
// a regained connection, new offline work or a manual check always runs.
export const AUTOMATIC_SYNC_INTERVAL_MS = 60_000;
const FAILURE_BACKOFF_MS = [15_000, 60_000, 5 * 60_000];
const MAX_RECENT_SHEETS = 12;

function getPriorityContext(userId) {
  const key = String(userId || "");
  if (!key) return null;
  let ctx = priorityContexts.get(key);
  if (!ctx) {
    ctx = {
      pendingUrl: "",
      pendingSheetSlug: "",
      activeMaterialSlug: "",
      todaySheetIds: new Set(),
      todaySheetSlugs: new Set(),
      upcomingSheetIds: new Set(),
      upcomingSheetSlugs: new Set(),
      recentSheetSlugs: [],
    };
    priorityContexts.set(key, ctx);
  }
  return ctx;
}

/**
 * Dynamically update the account-scoped download priority context as the
 * student navigates subjects, hovers/opens sheets, or loads Study Plan tasks.
 * @param {string} userId
 * @param {Record<string, any>} [patch]
 */
export function setOfflinePriorityContext(userId, patch = {}) {
  const ctx = getPriorityContext(userId);
  if (!ctx || !patch || typeof patch !== "object") return;
  if ("pendingUrl" in patch) ctx.pendingUrl = String(patch.pendingUrl || "");
  if ("pendingSheetSlug" in patch) ctx.pendingSheetSlug = String(patch.pendingSheetSlug || "");
  if ("activeMaterialSlug" in patch) ctx.activeMaterialSlug = String(patch.activeMaterialSlug || "");
  if (Array.isArray(patch.todaySheetIds)) ctx.todaySheetIds = new Set(patch.todaySheetIds.map(String));
  if (Array.isArray(patch.todaySheetSlugs)) ctx.todaySheetSlugs = new Set(patch.todaySheetSlugs.map(String));
  if (Array.isArray(patch.upcomingSheetIds)) ctx.upcomingSheetIds = new Set(patch.upcomingSheetIds.map(String));
  if (Array.isArray(patch.upcomingSheetSlugs)) ctx.upcomingSheetSlugs = new Set(patch.upcomingSheetSlugs.map(String));
  if (patch.openedSheetSlug) {
    const slug = String(patch.openedSheetSlug);
    ctx.recentSheetSlugs = [slug, ...ctx.recentSheetSlugs.filter((entry) => entry !== slug)].slice(0, MAX_RECENT_SHEETS);
  } else if (Array.isArray(patch.recentSheetSlugs)) {
    ctx.recentSheetSlugs = patch.recentSheetSlugs.map(String).slice(0, MAX_RECENT_SHEETS);
  }
}

export function clearOfflinePriorityContext(userId = "") {
  if (userId) priorityContexts.delete(String(userId));
  else priorityContexts.clear();
}

function toSet(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value.map(String));
  return new Set();
}

/**
 * 6-tier PDF download priority:
 * 1. Sheet the student is about to open
 * 2. Sheets belonging to the currently opened subject
 * 3. Today's Study Plan tasks
 * 4. Upcoming Study Plan tasks
 * 5. Recently opened sheets
 * 6. Remaining authorized sheets & summaries (PDFs ahead of JSON bundles)
 */
export function prioritizeOfflineItems(items, context = null) {
  const pendingUrl = String(context?.pendingUrl || "");
  const pendingSheetSlug = String(context?.pendingSheetSlug || "");
  const activeMaterialSlug = String(context?.activeMaterialSlug || "");
  const todayIds = toSet(context?.todaySheetIds);
  const todaySlugs = toSet(context?.todaySheetSlugs);
  const upcomingIds = toSet(context?.upcomingSheetIds);
  const upcomingSlugs = toSet(context?.upcomingSheetSlugs);
  const recentSlugs = Array.isArray(context?.recentSheetSlugs) ? context.recentSheetSlugs.map(String) : [];

  const score = (item) => {
    const isPdf = ["sheet", "summary"].includes(item?.type);
    const typeOffset = isPdf ? (item.type === "summary" ? 2 : 0) : 100;
    const sheetSlug = String(item?.sheet_slug || "");
    const sheetId = String(item?.sheet_id || "");
    const materialSlug = String(item?.material_slug || "");
    const downloadUrl = String(item?.download_url || "");

    if ((pendingUrl && downloadUrl === pendingUrl) || (pendingSheetSlug && sheetSlug === pendingSheetSlug)) {
      return 0 + typeOffset;
    }
    if (activeMaterialSlug && materialSlug === activeMaterialSlug) {
      return 10 + typeOffset;
    }
    if ((sheetId && todayIds.has(sheetId)) || (sheetSlug && todaySlugs.has(sheetSlug))) {
      return 20 + typeOffset;
    }
    if ((sheetId && upcomingIds.has(sheetId)) || (sheetSlug && upcomingSlugs.has(sheetSlug))) {
      return 30 + typeOffset;
    }
    const recentIndex = sheetSlug ? recentSlugs.indexOf(sheetSlug) : -1;
    if (recentIndex >= 0) {
      return 40 + Math.min(recentIndex, 8) * 0.5 + typeOffset;
    }
    return 50 + typeOffset;
  };

  return [...(items || [])].sort((a, b) => score(a) - score(b));
}

async function hydrateStudyPlanPriority(userId) {
  const ctx = getPriorityContext(userId);
  if (!ctx) return;
  try {
    const cachedPlan = await offlineDatabase.get(userId, "study-plan:overview").catch(() => null);
    if (!cachedPlan || typeof cachedPlan !== "object") return;
    const todayTasks = Array.isArray(cachedPlan.today_tasks) ? cachedPlan.today_tasks : [];
    const upcomingTasks = Array.isArray(cachedPlan.upcoming_tasks) ? cachedPlan.upcoming_tasks : [];
    const extractIds = (tasks) => tasks.map((t) => t?.sheet_id || t?.learning_object_id).filter(Boolean).map(String);
    const extractSlugs = (tasks) => tasks.map((t) => t?.sheet_slug).filter(Boolean).map(String);
    if (todayTasks.length) {
      ctx.todaySheetIds = new Set(extractIds(todayTasks));
      ctx.todaySheetSlugs = new Set(extractSlugs(todayTasks));
    }
    if (upcomingTasks.length) {
      ctx.upcomingSheetIds = new Set(extractIds(upcomingTasks));
      ctx.upcomingSheetSlugs = new Set(extractSlugs(upcomingTasks));
    }
  } catch {
    // Optional priority hint only.
  }
}

async function yieldToActiveReader(assertCurrent) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assertCurrent();
    if (!hasActiveReaderLoads() && !isReaderGestureActive()) return;
    await new Promise((resolve) => {
      const timer = globalThis.setTimeout(resolve, 250);
      /** @type {any} */ (timer)?.unref?.();
    });
  }
}

/** One sequential download queue, independent of uploads of the student's work. */
function downloadAutomaticContent(userId, manifest, publish, assertCurrent) {
  const existing = downloadRuns.get(userId);
  if (existing?.assertCurrent.isCurrent()) {
    existing.manifest = manifest;
    return existing.promise;
  }
  const state = { manifest, assertCurrent, promise: null };
  downloadRuns.set(userId, state);
  state.promise = (async () => {
    let failedDownloads = 0;
    await hydrateStudyPlanPriority(userId);
    while (state.manifest) {
      const current = state.manifest;
      state.manifest = null;
      const attempted = new Set();
      while (true) {
        assertCurrent();
        if (navigator.onLine === false || document.visibilityState === "hidden") return failedDownloads;
        const preferences = await readOfflinePreferences(userId);
        if (!preferences.automatic || !mayAutoDownload(preferences.network)) return failedDownloads;
        // Dynamically re-rank remaining items before each download so student
        // navigation immediately promotes the target sheet or active subject.
        const remaining = prioritizeOfflineItems(
          (current.items || []).filter((entry) => entry && !attempted.has(entry.id)),
          priorityContexts.get(String(userId)) || null
        );
        const item = remaining[0];
        if (!item) break;
        attempted.add(item.id);
        if (!item?.available || !preferences.types[item.type]) continue;
        if (await isOfflineItemRemoved(userId, item.id)) continue;
        if (!(await offlineAccessStatus(userId)).available) return failedDownloads;
        try {
          if (await isOfflineItemStored(userId, item, current)) continue;
          await yieldToActiveReader(assertCurrent);
          assertCurrent();
          publish("downloading", { itemId: item.id });
          await downloadOfflineItem(userId, item, () => {}, { manifest: current, assertCurrent });
        } catch (error) {
          assertCurrent();
          // The reader takes over a file's transport instead of fetching twice.
          if (error?.name === "AbortError") continue;
          failedDownloads += 1;
          if ([401, 403].includes(error?.status) || error?.name === "QuotaExceededError" || !navigator.onLine) return failedDownloads;
        }
      }
    }
    return failedDownloads;
  })().finally(() => { if (downloadRuns.get(userId) === state) downloadRuns.delete(userId); });
  return state.promise;
}

/** Poll only the small authorized manifest; do not refetch Review/directories. */
export async function refreshAutomaticDownloads(userId) {
  const assertCurrent = captureOfflineSession(userId);
  if (navigator.onLine === false || document.visibilityState === "hidden") return;
  const preferences = await readOfflinePreferences(userId);
  if (!preferences.automatic || !mayAutoDownload(preferences.network)) return;
  if (!(await offlineAccessStatus(userId)).available) {
    await synchronizeOffline(userId, undefined, { force: false, backgroundDownloads: true });
    return;
  }
  const previous = manifestChecks.get(userId);
  if (previous && Date.now() - previous < AUTOMATIC_SYNC_INTERVAL_MS) return;
  manifestChecks.set(userId, Date.now());
  const manifest = await fetchOfflineManifest(userId, assertCurrent);
  const publish = publisher(userId, () => {});
  const failedDownloads = await downloadAutomaticContent(userId, manifest, publish, assertCurrent);
  assertCurrent();
  const pending = await pendingOfflineOperations(userId);
  publish(failedDownloads || pending.length ? "partial" : "synced");
}

function publisher(userId, onState) {
  return (state, detail = {}) => {
    onState(state);
    window.dispatchEvent(new window.CustomEvent("lock-in:offline-sync", { detail: { userId, state, ...detail } }));
  };
}

function throttled(userId, force) {
  if (force) return false;
  const last = lastRuns.get(userId);
  if (!last || !last.assertCurrent.isCurrent()) return false;
  const wait = last.failures ? FAILURE_BACKOFF_MS[Math.min(last.failures, FAILURE_BACKOFF_MS.length) - 1] : AUTOMATIC_SYNC_INTERVAL_MS;
  return Date.now() - last.at < wait;
}

/**
 * Why a run could not finish, as a state the indicator and Settings can name.
 * Only a lost connection or an unavailable server is "connection"; an ended
 * session or access that no longer proves the saved work is not something a
 * retry alone can fix, so it is said plainly instead of "Sync failed".
 */
export function syncFailureState(error) {
  const status = Number(error?.status);
  if (status === 401 || (status === 403 && error?.code === "not_authenticated")) return "signin";
  if (status === 403) return "access";
  return "connection";
}

/**
 * Queued work must not wait for the student to switch tabs. After a failed or
 * partial run the next attempt is scheduled here: the failure backoff after a
 * failure, and no earlier than the automatic interval (or the queue's own
 * per-operation backoff) after a partial one. Offline or in the background it
 * waits for the connection and visibility events the shell already listens to.
 */
async function scheduleAutomaticRetry(userId, { failed }) {
  globalThis.clearTimeout(retryTimers.get(userId)?.timer);
  retryTimers.delete(userId);
  if (currentOfflineUserId() !== String(userId)) return;
  const pending = await pendingOfflineOperations(userId).catch(() => []);
  if (!pending.length) return;
  const failures = lastRuns.get(userId)?.failures || 0;
  const now = Date.now();
  const earliestDue = Math.min(...pending.map((operation) => operation.next_attempt_at ? Date.parse(operation.next_attempt_at) : now));
  const delay = failed
    ? FAILURE_BACKOFF_MS[Math.min(failures, FAILURE_BACKOFF_MS.length) - 1]
    : Math.max(AUTOMATIC_SYNC_INTERVAL_MS, earliestDue - now);
  const run = () => {
    retryTimers.delete(userId);
    if (navigator.onLine === false || document.visibilityState === "hidden") return Promise.resolve(null);
    // The timer already waited out the backoff, so the run is not throttled
    // again; each operation's own backoff still applies inside the queue.
    return synchronizeOffline(userId, () => {}, { force: false, scheduled: true }).catch(() => null);
  };
  const timer = globalThis.setTimeout(run, delay + 250);
  // A Node test process must not stay alive for a retry nobody awaits.
  /** @type {any} */ (timer)?.unref?.();
  retryTimers.set(userId, { timer, delay, run });
}

export const __testing = Object.freeze({
  /** The automatic retry scheduled for this account, if any. */
  scheduledRetry: (userId) => retryTimers.get(userId) || null
});

async function reconcileAfterFlush(userId, acknowledged, assertCurrent) {
  const keys = new Set(acknowledged
    .filter(({ operation }) => operation.operation_type.startsWith("active_study_"))
    .map(({ operation }) => operation.entity_id));
  if (keys.size) {
    const { reconcileActiveStudyRuns } = await import("./activeStudy.js");
    await reconcileActiveStudyRuns(userId, keys, async (sheetId, edition) => {
      assertCurrent();
      const availability = await request(
        `/focus/managed-active-study/sheets/${sheetId}` + (edition && edition !== "university" ? `?edition=${encodeURIComponent(edition)}` : "")
      );
      assertCurrent();
      return availability;
    }, assertCurrent).catch(() => undefined);
  }
}

/**
 * One foreground synchronisation, in dependency order:
 * 1. verify the session and entitlement and renew the signed lease;
 * 2. send queued work (Focus documents, answers, Active Study attempts,
 *    Review answers) and apply the server's authoritative results;
 * 3. refresh the directories, Review snapshot and manifest;
 * 4. download new or changed content the student opted into;
 * 5. record the sync cursor.
 * A lapsed subscription never discards pending work: the queue still uploads
 * with the last signed lease, and no protected content is renewed.
 * Only the foreground page runs this; iOS does not run closed-app jobs.
 * @param {string} userId
 * @param {(state: string) => void} [onState]
 * @param {{ force?: boolean, scheduled?: boolean, backgroundDownloads?: boolean }} [options]
 */
export async function synchronizeOffline(userId, onState = () => {}, { force = true, scheduled = false, backgroundDownloads = false } = {}) {
  const assertCurrent = captureOfflineSession(userId);
  const existing = activeRuns.get(userId);
  if (existing?.assertCurrent.isCurrent()) return existing.promise;
  if (throttled(userId, force || scheduled)) return null;
  const publish = publisher(userId, onState);
  const state = { assertCurrent, promise: null };
  activeRuns.set(userId, state);
  const run = (async () => {
    publish("verifying");
    let leaseError = null;
    try {
      const leaseResponse = await request("/offline/lease/");
      if (!(await saveVerifiedLease(userId, leaseResponse.lease, assertCurrent))) {
        throw new Error("The offline access lease could not be verified on this device.");
      }
    } catch (error) {
      // No session at all: nothing can upload now. Keep every operation.
      if (error?.status === 0 || error?.status === 401) throw error;
      leaseError = error;
    }
    assertCurrent();
    const pending = await pendingOfflineOperations(userId);
    if (pending.some((operation) => operation.operation_type.startsWith("active_study_"))) {
      // Cold replay needs the same ID/XP adoption handlers as an open reader.
      // Register them before acknowledgements can remove the saved attempts.
      await import("./activeStudy.js");
    }
    assertCurrent();
    const hadPendingWork = pending.length > 0;
    if (hadPendingWork) publish("syncing");
    const flushed = await flushPendingOperations(userId, { force });
    assertCurrent();
    await reconcileAfterFlush(userId, flushed.acknowledged, assertCurrent);
    assertCurrent();
    if (leaseError) {
      if (shouldRevokeOfflineContent(leaseError)) {
        await clearOfflineDownloads(userId, { logout: true }).catch(() => undefined);
        // Keep the prior signed lease only while unsynchronized student work
        // still needs it for the server's sync grace window.
        if (flushed.remaining.length === 0) {
          await offlineDatabase.deleteScoped(userId, "lease", assertCurrent).catch(() => undefined);
        }
      }
      // Access may have ended after work was recorded. The previous signed
      // lease still proves that work for the sync grace window. A successful
      // upload must be shown as such even though no new content can be issued.
      if (!hadPendingWork) throw leaseError;
      const now = new Date().toISOString();
      await offlineDatabase.putScoped(userId, "lastSync", now, assertCurrent);
      await offlineDatabase.putScoped(userId, "syncCursor", { at: now, pending: flushed.remaining.length, failedDownloads: 0 }, assertCurrent);
      publish(flushed.remaining.length ? "partial" : "synced", { xpTotal: flushed.xpTotal });
      return null;
    }
    const remaining = flushed.remaining;
    try {
      // Directories keep the reader's normal route model offline, so offline
      // navigation never needs a second Materials implementation.
      const [materials, ...directories] = await Promise.all([
        request("/catalog/materials"),
        request("/catalog/questions?source=exam"),
        request("/catalog/questions?source=ai-sheet")
      ]);
      assertCurrent();
      if (Array.isArray(materials?.results)) await offlineDatabase.putScoped(userId, "materials", materials, assertCurrent);
      for (const [index, source] of ["exam", "ai-sheet"].entries()) {
        if (Array.isArray(directories[index]?.results)) await offlineDatabase.putScoped(userId, `question-directory:${source}`, directories[index], assertCurrent);
      }
      // Local Review answers are reflected in the stored snapshot; replacing it
      // before they are acknowledged would briefly undo them on screen.
      if (!remaining.some((operation) => operation.operation_type === "review_answer")) {
        await refreshReviewSnapshot(userId, assertCurrent).catch(() => undefined);
      }
      assertCurrent();
      const manifest = await fetchOfflineManifest(userId, assertCurrent);
      // The manual check may wait for files, but it no longer owns the upload
      // lock. A queued answer can start a fresh upload during this download.
      if (activeRuns.get(userId) === state) activeRuns.delete(userId);
      lastRuns.set(userId, { at: Date.now(), failures: 0, assertCurrent });
      const finish = async (failedDownloads) => {
        assertCurrent();
        const now = new Date().toISOString();
        const pending = await pendingOfflineOperations(userId);
        await offlineDatabase.putScoped(userId, "lastSync", now, assertCurrent);
        await offlineDatabase.putScoped(userId, "syncCursor", { at: now, pending: pending.length, failedDownloads }, assertCurrent);
        publish(failedDownloads || pending.length ? "partial" : "synced");
      };
      // Large PDFs must never hold the sync lock while new answers/notes wait.
      const downloading = downloadAutomaticContent(userId, manifest, publish, assertCurrent);
      publish(remaining.length ? "partial" : "synced", { xpTotal: flushed.xpTotal });
      if (backgroundDownloads) void downloading.then(finish).catch(() => undefined);
      else await finish(await downloading);
      return manifest;
    } catch (error) {
      // The queued work above is already on the server. A directory or
      // manifest refresh that fails afterwards is retried, not reported as a
      // failed sync of the student's work.
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { afterFlush: true });
    }
  })();
  state.promise = run;
  globalThis.clearTimeout(retryTimers.get(userId)?.timer);
  retryTimers.delete(userId);
  try {
    const manifest = await run;
    lastRuns.set(userId, { at: Date.now(), failures: 0, assertCurrent });
    void scheduleAutomaticRetry(userId, { failed: false });
    return manifest;
  } catch (error) {
    if (!assertCurrent.isCurrent()) throw error;
    const failures = (lastRuns.get(userId)?.failures || 0) + 1;
    lastRuns.set(userId, { at: Date.now(), failures, assertCurrent });
    publish(error?.afterFlush ? "partial" : syncFailureState(error));
    void scheduleAutomaticRetry(userId, { failed: true });
    throw error;
  } finally {
    if (activeRuns.get(userId) === state) activeRuns.delete(userId);
  }
}
