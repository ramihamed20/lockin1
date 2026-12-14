import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { installOfflineEnvironment, signedLease } from "./helpers/offlineEnvironment.js";

const env = installOfflineEnvironment();
const { offlineDatabase: db } = await import("../src/offline/database.js");
const { saveVerifiedLease } = await import("../src/offline/lease.js");
const {
  storeOpenedPdf,
  readOfflinePdfBytesByUrl,
  removeOfflineItem,
  setStoredPdfAccess,
} = await import("../src/offline/downloads.js");
const {
  prioritizeOfflineItems,
  setOfflinePriorityContext,
  clearOfflinePriorityContext,
} = await import("../src/offline/coordinator.js");
const {
  prepareReaderDocument,
  claimPreparedReaderDocument,
  clearPreparedReader,
  setReaderGestureActive,
  getPreparedReaderState,
} = await import("../src/offline/preparedReader.js");
const { invalidateOfflineSession } = await import("../src/offline/sessionScope.js");

const pdfBytesA = new globalThis.TextEncoder().encode("%PDF-1.7 test document A bytes");
const pdfBytesB = new globalThis.TextEncoder().encode("%PDF-1.7 test document B bytes");
const urlA = "/api/v1/files/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/view";
const urlB = "/api/v1/files/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/view";

function makeItem(id, url, bytes, extra = {}) {
  return {
    id,
    type: "sheet",
    document_id: id,
    document_version_id: `${id}-v1`,
    version: 1,
    material_slug: "anatomy",
    sheet_slug: id,
    sheet_id: `${id}-sheet`,
    available: true,
    download_url: url,
    size: bytes.length,
    checksum: createHash("sha256").update(bytes).digest("hex"),
    dependencies: [],
    ...extra,
  };
}

async function setupUserWithTwoPdfs() {
  const userId = randomUUID();
  localStorage.setItem("lock-in.offline-current-user-id", userId);
  env.goOnline();
  await saveVerifiedLease(userId, signedLease({ userId }));
  const itemA = makeItem("doc-a", urlA, pdfBytesA);
  const itemB = makeItem("doc-b", urlB, pdfBytesB);
  await db.put(userId, "manifest", { items: [itemA, itemB], subjects: [] });
  await storeOpenedPdf(userId, urlA, pdfBytesA);
  await storeOpenedPdf(userId, urlB, pdfBytesB);
  return { userId, itemA, itemB };
}

function makeFakePdfAdapter() {
  const destroyed = [];
  const loaded = [];
  const adapter = {
    loadPdfLibrary: async () => ({
      getDocument(params) {
        loaded.push(params);
        let isDestroyed = false;
        const doc = {
          numPages: 6,
          async getPage(pageNumber) {
            return {
              getViewport: () => ({ width: 595, height: pageNumber === 1 ? 842 : 800 }),
            };
          },
        };
        return {
          promise: Promise.resolve(doc),
          destroy: async () => {
            if (!isDestroyed) {
              isDestroyed = true;
              destroyed.push(params);
            }
          },
        };
      },
    }),
    getSharedPdfWorker: () => ({ name: "fake-worker", destroyed: false }),
  };
  return { adapter, destroyed, loaded };
}

test("prioritizeOfflineItems enforces all 6 PDF priority tiers and keeps PDFs ahead of JSON bundles", () => {
  const items = [
    { id: "json-q", type: "questions", material_slug: "active-sub", sheet_slug: "pending-sheet" },
    { id: "other-sum", type: "summary", material_slug: "other", sheet_slug: "other-sheet" },
    { id: "other-sheet", type: "sheet", material_slug: "other", sheet_slug: "other-sheet" },
    { id: "recent-2", type: "sheet", material_slug: "other", sheet_slug: "recent-second" },
    { id: "recent-1", type: "sheet", material_slug: "other", sheet_slug: "recent-first" },
    { id: "upcoming", type: "sheet", material_slug: "other", sheet_id: "sp-upcoming", sheet_slug: "up-sheet" },
    { id: "today", type: "sheet", material_slug: "other", sheet_id: "sp-today", sheet_slug: "today-sheet" },
    { id: "active-sub", type: "sheet", material_slug: "active-sub", sheet_slug: "sub-sheet" },
    { id: "pending", type: "sheet", material_slug: "other", sheet_slug: "pending-sheet", download_url: "/api/v1/files/p/view" },
  ];

  const ordered = prioritizeOfflineItems(items, {
    pendingSheetSlug: "pending-sheet",
    activeMaterialSlug: "active-sub",
    todaySheetIds: ["sp-today"],
    upcomingSheetIds: ["sp-upcoming"],
    recentSheetSlugs: ["recent-first", "recent-second"],
  });

  assert.deepEqual(
    ordered.map((entry) => entry.id),
    [
      "pending",
      "active-sub",
      "today",
      "upcoming",
      "recent-1",
      "recent-2",
      "other-sheet",
      "other-sum",
      "json-q",
    ]
  );

  // Context helper updates and clears cleanly without throwing.
  setOfflinePriorityContext("user-1", { activeMaterialSlug: "anatomy", openedSheetSlug: "s1" });
  clearOfflinePriorityContext("user-1");
});

test("preparedReader keeps at most one slot, destroys previous unclaimed PDF, and hands off once", async () => {
  clearPreparedReader("test-reset");
  const { userId } = await setupUserWithTwoPdfs();
  const { adapter, destroyed, loaded } = makeFakePdfAdapter();

  await prepareReaderDocument({
    userId,
    pdfUrl: urlA,
    targetPage: 1,
    loadPdfAdapter: async () => adapter,
  });
  assert.equal(getPreparedReaderState()?.pdfUrl, urlA);
  assert.equal(getPreparedReaderState()?.ready, true);
  assert.equal(loaded.length, 1);
  assert.equal(destroyed.length, 0);

  // Preparing B immediately evicts and destroys A (strict single-slot bound).
  await prepareReaderDocument({
    userId,
    pdfUrl: urlB,
    targetPage: 3,
    loadPdfAdapter: async () => adapter,
  });
  assert.equal(destroyed.length, 1);
  assert.equal(getPreparedReaderState()?.pdfUrl, urlB);

  // Claiming B transfers ownership and clears the slot.
  const claimed = await claimPreparedReaderDocument(userId, urlB);
  assert.ok(claimed);
  assert.equal(claimed.totalPages, 6);
  assert.equal(claimed.geometry.has(3), true);
  assert.equal(claimed.geometry.has(1), true);
  assert.equal(getPreparedReaderState(), null);

  // Second claim returns null (one-shot handoff).
  assert.equal(await claimPreparedReaderDocument(userId, urlB), null);
  await claimed.loadingTask.destroy();
});

test("preparedReader suspends during active reader gestures and fences across account switches", async () => {
  clearPreparedReader("test-reset");
  const { userId } = await setupUserWithTwoPdfs();
  const { adapter, destroyed } = makeFakePdfAdapter();

  // Active gesture prevents background preparation.
  setReaderGestureActive(true);
  try {
    const blocked = await prepareReaderDocument({
      userId,
      pdfUrl: urlA,
      loadPdfAdapter: async () => adapter,
    });
    assert.equal(blocked, null);
    assert.equal(getPreparedReaderState(), null);
  } finally {
    setReaderGestureActive(false);
  }

  // Prepare normally, then invalidate session (logout/account switch).
  await prepareReaderDocument({
    userId,
    pdfUrl: urlA,
    loadPdfAdapter: async () => adapter,
  });
  assert.equal(getPreparedReaderState()?.ready, true);

  localStorage.setItem("lock-in.offline-current-user-id", "other-user");
  invalidateOfflineSession();

  assert.equal(await claimPreparedReaderDocument(userId, urlA), null);
  assert.equal(getPreparedReaderState(), null);
  assert.equal(destroyed.length, 1);
});

test("readOfflinePdfBytesByUrl uses fast index, still detects corruption, and invalidates on removal/block", async () => {
  const { userId, itemA } = await setupUserWithTwoPdfs();
  const first = await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true });
  assert.deepEqual(first, pdfBytesA);

  // Corrupt cached bytes with same size -> SHA-256 check still catches it.
  const cache = await caches.open(`lock-in-private-offline-v1-${userId}`);
  const keys = await cache.keys();
  const keyA = keys.find((req) => (typeof req === "string" ? req : req.url).includes(itemA.id));
  const corrupt = pdfBytesA.slice();
  corrupt[corrupt.length - 1] ^= 1;
  await cache.put(keyA, new Response(corrupt));
  assert.equal(await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true }), null);

  // Restore and test access revocation + item removal invalidation.
  await storeOpenedPdf(userId, urlA, pdfBytesA);
  assert.deepEqual(await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true }), pdfBytesA);

  await setStoredPdfAccess(userId, urlA, false);
  assert.equal(await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true }), null);

  await setStoredPdfAccess(userId, urlA, true);
  assert.deepEqual(await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true }), pdfBytesA);

  await removeOfflineItem(userId, itemA.id);
  assert.equal(await readOfflinePdfBytesByUrl(userId, urlA, { onlineAuthorized: true }), null);
});
