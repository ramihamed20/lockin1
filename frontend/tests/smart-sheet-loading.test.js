import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { offlineDatabase } from "../src/offline/database.js";
import { clearOfflineDownloads } from "../src/offline/downloads.js";
import { pdfDocumentSource } from "../src/offline/pdfSource.js";
import { CURRENT_USER_KEY, invalidateOfflineSession } from "../src/offline/sessionScope.js";
import {
  clearSmartSheetCacheOnly,
  computeSmartCacheBudgetBytes,
  getSmartSheetStorageSummary,
  pinActiveSheet,
  readVerifiedCachedSheet,
  smartSheetItemId,
  storeVerifiedSmartSheet,
  __testing as cacheTesting
} from "../src/offline/smartSheetCache.js";
import { isSmartSheetLoadingEnabled } from "../src/offline/smartSheetConfig.js";
import {
  cancelSmartSheetLoad,
  enqueueSplitSheetLoad,
  prepareSheetForOpen,
  resetSmartSheetSession,
  SMART_SHEET_STATES,
  __testing as loaderTesting
} from "../src/offline/smartSheetLoader.js";
import { __testing as adaptiveTesting } from "../src/lib/adaptivePerformance.js";
import { installOfflineEnvironment } from "./helpers/offlineEnvironment.js";

function installMemoryEnvironment(userId = "user-a") {
  const env = installOfflineEnvironment();
  globalThis.localStorage.setItem(CURRENT_USER_KEY, userId);
  return env;
}

function makePdfBytes(sizeBytes = 4096, marker = "A") {
  const header = new globalThis.TextEncoder().encode(`%PDF-1.4\n%LockIn-${marker}\n`);
  const bytes = new Uint8Array(Math.max(sizeBytes, header.byteLength + 16));
  bytes.set(header, 0);
  bytes.fill(marker.charCodeAt(0), header.byteLength);
  return bytes;
}

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function chunkedPdfResponse(bytes, { status = 200, etag = '"v1"', contentEncoding = "", omitLength = false, chunkSize = 1024, contentRange = "", failAfterChunks = 0 } = {}) {
  const headers = new Headers({
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store"
  });
  if (etag) headers.set("ETag", etag);
  if (contentEncoding) headers.set("Content-Encoding", contentEncoding);
  if (!omitLength) headers.set("Content-Length", String(bytes.byteLength));
  if (contentRange) headers.set("Content-Range", contentRange);

  let offset = 0;
  let emitted = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (failAfterChunks > 0 && emitted >= failAfterChunks) {
        controller.error(new TypeError("Failed to fetch: network dropped"));
        return;
      }
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const next = bytes.slice(offset, Math.min(bytes.byteLength, offset + chunkSize));
      offset += next.byteLength;
      emitted += 1;
      controller.enqueue(next);
    }
  });
  return new Response(body, { status, headers });
}

test.afterEach(() => {
  loaderTesting.reset();
  cacheTesting.reset();
  adaptiveTesting.reset();
  if (typeof window !== "undefined") delete window.__LOCKIN_SMART_SHEET_LOADING__;
});

test("cold download reports real byte progress, verifies, saves atomically, and warm reopen uses 0 PDF network requests", async () => {
  installMemoryEnvironment("student-1");
  const pdf = makePdfBytes(8192, "S");
  const checksum = sha256Hex(pdf);
  const pdfUrl = "/api/v1/files/11111111-1111-1111-1111-111111111111/view";
  let fetchCalls = 0;
  const states = [];
  const percents = [];

  const fetchImpl = async (url, init) => {
    fetchCalls += 1;
    assert.equal(url, pdfUrl);
    assert.equal(init.priority, "high");
    assert.equal(init.cache, "no-store");
    return chunkedPdfResponse(pdf, { etag: '"file-1:v1"', chunkSize: 2048 });
  };

  // Cold open
  const cold = prepareSheetForOpen({
    userId: "student-1",
    materialSlug: "anatomy",
    sheetSlug: "sheet-1",
    pdfUrl,
    checksum,
    fetchImpl,
    warmReader: async () => {},
    onStateChange: (snap) => {
      states.push(snap.state);
      if (snap.state === SMART_SHEET_STATES.DOWNLOADING) percents.push(snap.percent);
    }
  });
  const coldResult = await cold.promise;
  assert.equal(coldResult.opened, true);
  assert.equal(coldResult.cached, false);
  assert.equal(fetchCalls, 1);
  assert.ok(states.includes(SMART_SHEET_STATES.DOWNLOADING));
  assert.ok(states.includes(SMART_SHEET_STATES.VERIFYING));
  assert.ok(states.includes(SMART_SHEET_STATES.SAVING));
  assert.ok(states.includes(SMART_SHEET_STATES.READY));
  assert.ok(percents.includes(0) && percents.includes(100));

  // Reader receives staged bytes directly without a second fetch
  const source1 = await pdfDocumentSource(pdfUrl);
  assert.ok("data" in source1);
  assert.equal(source1.data.byteLength, pdf.byteLength);

  // Warm reopen: 0 PDF network calls, instant cached hit
  const warmStates = [];
  const warm = prepareSheetForOpen({
    userId: "student-1",
    materialSlug: "anatomy",
    sheetSlug: "sheet-1",
    pdfUrl,
    checksum,
    fetchImpl,
    warmReader: async () => {},
    onStateChange: (snap) => warmStates.push(snap.state)
  });
  const warmResult = await warm.promise;
  assert.equal(warmResult.opened, true);
  assert.equal(warmResult.cached, true);
  assert.equal(fetchCalls, 1, "warm reopen must perform zero PDF network requests");
  assert.ok(warmStates.includes(SMART_SHEET_STATES.CACHED));
  assert.equal(warmStates.includes(SMART_SHEET_STATES.DOWNLOADING), false);
});

test("missing Content-Length or compressed Content-Encoding switches cleanly to indeterminate progress", async () => {
  installMemoryEnvironment("student-indet");
  const pdf = makePdfBytes(4096, "I");
  const pdfUrl = "/api/v1/files/22222222-2222-2222-2222-222222222222/view";
  let sawIndeterminate = false;

  const handle = prepareSheetForOpen({
    userId: "student-indet",
    materialSlug: "physio",
    sheetSlug: "sheet-indet",
    pdfUrl,
    fetchImpl: async () => chunkedPdfResponse(pdf, { omitLength: true, etag: '"indet-1"' }),
    warmReader: async () => {},
    onStateChange: (snap) => {
      if (snap.state === SMART_SHEET_STATES.DOWNLOADING && snap.indeterminate) sawIndeterminate = true;
    }
  });
  const res = await handle.promise;
  assert.equal(res.opened, true);
  assert.equal(sawIndeterminate, true);

  // Compressed Content-Encoding must also treat Content-Length as untrusted (indeterminate)
  let sawCompressedIndeterminate = false;
  const pdfUrl2 = "/api/v1/files/22222222-2222-2222-2222-222222222223/view";
  const handle2 = prepareSheetForOpen({
    userId: "student-indet",
    materialSlug: "physio",
    sheetSlug: "sheet-gzip",
    pdfUrl: pdfUrl2,
    fetchImpl: async () => chunkedPdfResponse(pdf, { contentEncoding: "gzip", etag: '"indet-2"' }),
    warmReader: async () => {},
    onStateChange: (snap) => {
      if (snap.state === SMART_SHEET_STATES.DOWNLOADING && snap.indeterminate) sawCompressedIndeterminate = true;
    }
  });
  const res2 = await handle2.promise;
  assert.equal(res2.opened, true);
  assert.equal(sawCompressedIndeterminate, true);
});

test("double-click coalesces into one fetch and switching sheets cancels the first so it never opens", async () => {
  installMemoryEnvironment("student-race");
  const pdfA = makePdfBytes(4096, "A");
  const pdfB = makePdfBytes(4096, "B");
  const urlA = "/api/v1/files/33333333-3333-3333-3333-333333333331/view";
  const urlB = "/api/v1/files/33333333-3333-3333-3333-333333333332/view";
  let fetchesA = 0;
  let releaseA;
  let markStartedA;
  const startedA = new Promise((r) => { markStartedA = r; });

  const fetchImpl = async (url, { signal }) => {
    if (url === urlA) {
      fetchesA += 1;
      markStartedA();
      await new Promise((resolve, reject) => {
        releaseA = resolve;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return chunkedPdfResponse(pdfA, { etag: '"a"' });
    }
    return chunkedPdfResponse(pdfB, { etag: '"b"' });
  };

  // Double-click Sheet A
  const click1 = prepareSheetForOpen({ userId: "student-race", materialSlug: "m", sheetSlug: "a", pdfUrl: urlA, fetchImpl, warmReader: async () => {} });
  const click2 = prepareSheetForOpen({ userId: "student-race", materialSlug: "m", sheetSlug: "a", pdfUrl: urlA, fetchImpl, warmReader: async () => {} });
  assert.equal(click1.promise, click2.promise);

  // Wait until Sheet A's download is actively in flight, then switch to Sheet B
  await startedA;
  const clickB = prepareSheetForOpen({ userId: "student-race", materialSlug: "m", sheetSlug: "b", pdfUrl: urlB, fetchImpl, warmReader: async () => {} });
  const [resA, resB] = await Promise.all([click1.promise, clickB.promise]);
  assert.equal(fetchesA, 1);
  assert.equal(resA.opened, false);
  assert.equal(resA.state, SMART_SHEET_STATES.CANCELLED);
  assert.equal(resB.opened, true);
  assert.equal(resB.state, SMART_SHEET_STATES.READY);
  if (releaseA) releaseA();
});

test("interrupted download resumes safely with ETag + If-Range + 206, and restarts cleanly on version change (200)", async () => {
  installMemoryEnvironment("student-resume");
  const pdf = makePdfBytes(6144, "R");
  const pdfUrl = "/api/v1/files/44444444-4444-4444-4444-444444444441/view";
  let attempt = 0;
  const seenHeaders = [];

  const fetchImpl = async (_url, init) => {
    attempt += 1;
    seenHeaders.push({ range: init.headers.get("Range"), ifRange: init.headers.get("If-Range") });
    if (attempt === 1) {
      return chunkedPdfResponse(pdf, { etag: '"etag-v1"', chunkSize: 2048, failAfterChunks: 1 });
    }
    // Serve remaining bytes 2048..6143 as 206 Partial Content
    const slice = pdf.slice(2048);
    return chunkedPdfResponse(slice, {
      status: 206,
      etag: '"etag-v1"',
      chunkSize: 2048,
      contentRange: `bytes 2048-${pdf.byteLength - 1}/${pdf.byteLength}`
    });
  };

  const first = await prepareSheetForOpen({ userId: "student-resume", materialSlug: "m", sheetSlug: "r", pdfUrl, fetchImpl, maxAutoRetries: 0, warmReader: async () => {} }).promise;
  assert.equal(first.opened, false);
  assert.equal(first.state, SMART_SHEET_STATES.INTERRUPTED);
  assert.equal(loaderTesting.resumeBufferCount(), 1);

  const resumed = await prepareSheetForOpen({ userId: "student-resume", materialSlug: "m", sheetSlug: "r", pdfUrl, fetchImpl, maxAutoRetries: 0, warmReader: async () => {} }).promise;
  assert.equal(resumed.opened, true);
  assert.equal(resumed.resumed, true);
  assert.equal(seenHeaders[1].range, "bytes=2048-");
  assert.equal(seenHeaders[1].ifRange, '"etag-v1"');

  // Version mismatch case: server answers 200 OK with new ETag -> discards old partial chunks cleanly
  const pdfV2 = makePdfBytes(5120, "Z");
  const pdfUrl2 = "/api/v1/files/44444444-4444-4444-4444-444444444442/view";
  let v2Attempt = 0;
  const fetchV2 = async () => {
    v2Attempt += 1;
    if (v2Attempt === 1) return chunkedPdfResponse(pdf, { etag: '"old-etag"', chunkSize: 2048, failAfterChunks: 1 });
    return chunkedPdfResponse(pdfV2, { status: 200, etag: '"new-etag"', chunkSize: 2048 });
  };
  await prepareSheetForOpen({ userId: "student-resume", materialSlug: "m", sheetSlug: "r2", pdfUrl: pdfUrl2, fetchImpl: fetchV2, maxAutoRetries: 0, warmReader: async () => {} }).promise;
  const cleanRestart = await prepareSheetForOpen({ userId: "student-resume", materialSlug: "m", sheetSlug: "r2", pdfUrl: pdfUrl2, fetchImpl: fetchV2, maxAutoRetries: 0, warmReader: async () => {} }).promise;
  assert.equal(cleanRestart.opened, true);
  assert.equal(cleanRestart.resumed, false);
  const stored = await readVerifiedCachedSheet("student-resume", { pdfUrl: pdfUrl2, onlineAuthorized: true });
  assert.equal(stored.bytes.byteLength, pdfV2.byteLength);
  assert.equal(stored.record.etag, '"new-etag"');
});

test("corrupted PDF signature or checksum mismatch fails verification and stores nothing", async () => {
  installMemoryEnvironment("student-corrupt");
  const notPdf = new globalThis.TextEncoder().encode("<html>Not a PDF</html>");
  const pdfUrl = "/api/v1/files/55555555-5555-5555-5555-555555555551/view";
  const res = await prepareSheetForOpen({
    userId: "student-corrupt",
    materialSlug: "m",
    sheetSlug: "bad",
    pdfUrl,
    fetchImpl: async () => chunkedPdfResponse(notPdf),
    warmReader: async () => {}
  }).promise;
  assert.equal(res.opened, false);
  assert.equal(res.state, SMART_SHEET_STATES.FAILED);
  assert.equal(await readVerifiedCachedSheet("student-corrupt", { pdfUrl, onlineAuthorized: true }), null);
});

test("LRU quota management respects budget, never evicts pinned active sheet, and never touches student annotations", async () => {
  installMemoryEnvironment("student-lru");
  // Simulate 50 MiB + 50 KiB available -> budget = floor(50 KiB * 0.20) = 10 KiB
  cacheTesting.setStorageEstimateOverride(async () => ({
    quota: (50 * 1024 * 1024) + (50 * 1024),
    usage: 0
  }));
  assert.equal(await computeSmartCacheBudgetBytes(), Math.floor(50 * 1024 * 0.20));

  // Save a student annotation record in the same IndexedDB namespace
  await offlineDatabase.put("student-lru", "focus:annotations:anatomy/s1", { strokes: [{ id: 1 }] });

  const sheet1Bytes = makePdfBytes(4096, "1");
  const sheet2Bytes = makePdfBytes(4096, "2");
  const sheet3Bytes = makePdfBytes(4096, "3");
  const id1 = smartSheetItemId("anatomy/s1");
  const id2 = smartSheetItemId("anatomy/s2");
  const id3 = smartSheetItemId("anatomy/s3");

  await storeVerifiedSmartSheet("student-lru", { itemId: id1, sheetKey: "anatomy/s1", pdfUrl: "/api/v1/files/a1/view", bytes: sheet1Bytes, title: "Sheet 1" });
  // Pin sheet 1 as actively open in the reader!
  const unpin1 = pinActiveSheet("student-lru", id1);
  await storeVerifiedSmartSheet("student-lru", { itemId: id2, sheetKey: "anatomy/s2", pdfUrl: "/api/v1/files/a2/view", bytes: sheet2Bytes, title: "Sheet 2" });
  // Storing sheet 3 (total would be 12 KiB > 10 KiB budget) must evict UNPINNED sheet 2, NOT pinned sheet 1!
  await storeVerifiedSmartSheet("student-lru", { itemId: id3, sheetKey: "anatomy/s3", pdfUrl: "/api/v1/files/a3/view", bytes: sheet3Bytes, title: "Sheet 3" });

  assert.ok(await readVerifiedCachedSheet("student-lru", { itemId: id1, onlineAuthorized: true }), "pinned active sheet must never be evicted");
  assert.equal(await readVerifiedCachedSheet("student-lru", { itemId: id2, onlineAuthorized: true }), null, "unpinned LRU sheet should be evicted");
  assert.ok(await readVerifiedCachedSheet("student-lru", { itemId: id3, onlineAuthorized: true }));
  unpin1();

  // Clear cached sheets only: PDFs cleared, student annotations 100% preserved!
  const summaryBefore = await getSmartSheetStorageSummary("student-lru");
  assert.equal(summaryBefore.smartCount, 2);
  await clearSmartSheetCacheOnly("student-lru", { smartOnly: true });
  const summaryAfter = await getSmartSheetStorageSummary("student-lru");
  assert.equal(summaryAfter.smartCount, 0);
  const annotations = await offlineDatabase.get("student-lru", "focus:annotations:anatomy/s1");
  assert.deepEqual(annotations, { strokes: [{ id: 1 }] });
});

test("security invariants: access denial, online-only policy, storage_unavailable fallback, and logout/account isolation", async () => {
  installMemoryEnvironment("user-sec-1");
  const pdf = makePdfBytes(4096, "P");
  const pdfUrl = "/api/v1/files/66666666-6666-6666-6666-666666666661/view";

  // 1. 403 Forbidden -> access_denied
  const denied = await prepareSheetForOpen({
    userId: "user-sec-1",
    materialSlug: "m",
    sheetSlug: "locked",
    resolveDocument: async () => { throw Object.assign(new Error("Forbidden"), { status: 403 }); },
    warmReader: async () => {}
  }).promise;
  assert.equal(denied.opened, false);
  assert.equal(denied.state, SMART_SHEET_STATES.ACCESS_DENIED);

  // 2. onlineOnly policy -> never caches bytes locally
  const onlineOnlyRes = await prepareSheetForOpen({
    userId: "user-sec-1",
    materialSlug: "m",
    sheetSlug: "curriculum",
    pdfUrl,
    onlineOnly: true,
    fetchImpl: async () => { throw new Error("should not download onlineOnly into local cache"); },
    warmReader: async () => {}
  }).promise;
  assert.equal(onlineOnlyRes.opened, true);
  assert.equal(onlineOnlyRes.onlineOnly, true);
  assert.equal(await readVerifiedCachedSheet("user-sec-1", { pdfUrl, onlineAuthorized: true }), null);

  // 3. Storage unavailable -> exposes opt-in stream fallback without crashing
  cacheTesting.setStorageEstimateOverride(async () => ({ quota: 100, usage: 100 }));
  const quotaRes = await prepareSheetForOpen({
    userId: "user-sec-1",
    materialSlug: "m",
    sheetSlug: "quota-hit",
    pdfUrl,
    fetchImpl: async () => chunkedPdfResponse(pdf, { etag: '"q1"' }),
    warmReader: async () => {}
  }).promise;
  assert.equal(quotaRes.opened, false);
  assert.equal(quotaRes.state, SMART_SHEET_STATES.STORAGE_UNAVAILABLE);
  assert.equal(quotaRes.canStreamFallback, true);
  cacheTesting.setStorageEstimateOverride(null);

  // 4. Account isolation & logout cleanup
  await storeVerifiedSmartSheet("user-sec-1", { sheetKey: "m/s1", pdfUrl, bytes: pdf, title: "Private Sheet" });
  globalThis.localStorage.setItem(CURRENT_USER_KEY, "user-sec-2");
  invalidateOfflineSession();
  // User 2 cannot read User 1's cached sheet
  assert.equal(await readVerifiedCachedSheet("user-sec-2", { pdfUrl, onlineAuthorized: true }), null);
  assert.equal(await readVerifiedCachedSheet("user-sec-1", { pdfUrl, onlineAuthorized: true }), null);
  // Logout clears downloads cleanly
  globalThis.localStorage.setItem(CURRENT_USER_KEY, "user-sec-1");
  await clearOfflineDownloads("user-sec-1", { logout: true });
  assert.equal((await getSmartSheetStorageSummary("user-sec-1")).smartCount, 0);
});

test("Split Screen queue caps concurrent downloads and feature flag rollback toggles cleanly", async () => {
  installMemoryEnvironment("student-split");
  const pdf = makePdfBytes(2048, "Q");
  let active = 0;
  let maxConcurrent = 0;

  const fetchImpl = async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;
    return chunkedPdfResponse(pdf);
  };

  await Promise.all([1, 2, 3].map((n) => enqueueSplitSheetLoad({
    userId: "student-split",
    materialSlug: "m",
    sheetSlug: `s${n}`,
    pdfUrl: `/api/v1/files/77777777-7777-7777-7777-77777777777${n}/view`,
    fetchImpl,
    warmReader: async () => {}
  })));
  // Default balanced/constrained policy limits split-screen concurrent downloads to 1
  assert.equal(maxConcurrent, 1);

  assert.equal(isSmartSheetLoadingEnabled(), true);
  if (typeof window !== "undefined") {
    window.__LOCKIN_SMART_SHEET_LOADING__ = false;
    assert.equal(isSmartSheetLoadingEnabled(), false);
  }
  assert.equal(cancelSmartSheetLoad("nonexistent"), false);
  resetSmartSheetSession("student-split");
});

test("transient network drops automatically retry with bounded backoff and resume via ETag + 206", async () => {
  installMemoryEnvironment("student-retry");
  const pdf = makePdfBytes(6144, "T");
  const pdfUrl = "/api/v1/files/99999999-9999-9999-9999-999999999991/view";
  let attempts = 0;
  const fetchImpl = async () => {
    attempts += 1;
    if (attempts === 1) {
      return chunkedPdfResponse(pdf, { etag: '"retry-etag"', chunkSize: 2048, failAfterChunks: 1 });
    }
    return chunkedPdfResponse(pdf.slice(2048), {
      status: 206,
      etag: '"retry-etag"',
      chunkSize: 2048,
      contentRange: `bytes 2048-${pdf.byteLength - 1}/${pdf.byteLength}`
    });
  };
  const result = await prepareSheetForOpen({
    userId: "student-retry",
    materialSlug: "m",
    sheetSlug: "auto-retry",
    pdfUrl,
    fetchImpl,
    maxAutoRetries: 2,
    retryBaseMs: 10,
    warmReader: async () => {}
  }).promise;
  assert.equal(result.opened, true);
  assert.equal(result.resumed, true);
  assert.equal(attempts, 2);
  assert.equal(loaderTesting.resumeBufferCount(), 0);
  assert.equal(loaderTesting.activeTaskCount(), 0);
});

test("oversized PDFs on constrained devices abort before buffering and offer controlled streaming fallback", async () => {
  installMemoryEnvironment("student-large");
  const pdfUrl = "/api/v1/files/99999999-9999-9999-9999-999999999992/view";
  // Simulate a 150 MiB Content-Length header (exceeds even capable 120 MiB full-prepare cap).
  const fetchImpl = async () => new Response(new Uint8Array(0), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(150 * 1024 * 1024),
      "Accept-Ranges": "bytes",
      "ETag": '"huge-v1"'
    }
  });
  const result = await prepareSheetForOpen({
    userId: "student-large",
    materialSlug: "m",
    sheetSlug: "huge-150mb",
    pdfUrl,
    fetchImpl,
    maxAutoRetries: 2,
    retryBaseMs: 10,
    warmReader: async () => {}
  }).promise;
  assert.equal(result.opened, false);
  assert.equal(result.state, SMART_SHEET_STATES.STORAGE_UNAVAILABLE);
  assert.equal(result.reason, "too_large_for_device");
  assert.equal(result.canStreamFallback, true);
  assert.equal(loaderTesting.resumeBufferCount(), 0);
  assert.equal(loaderTesting.activeTaskCount(), 0);
});
