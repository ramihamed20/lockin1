import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { installOfflineEnvironment, signedLease } from "./helpers/offlineEnvironment.js";
installOfflineEnvironment();
const { offlineDatabase: db } = await import("../src/offline/database.js");
const { saveVerifiedLease } = await import("../src/offline/lease.js");
const { invalidateOfflineSession, captureOfflineSession } = await import("../src/offline/sessionScope.js");
const { savePersonalPdf, personalPdfSource, personalPdfSaved, downloadPersonalPdf, cachedPersonalDetail, cachedPersonalList, forgetPersonalPdfs, reconcilePersonalPdfs } = await import("../src/offline/personalPdfCache.js");

const bytes = new globalThis.TextEncoder().encode("%PDF-1.7 synthetic personal document");
const blob = new Blob([bytes], { type: "application/pdf" });
const subject = { slug: "anatomy", title: "Anatomy" };
const sheet = { id: randomUUID(), title: "Own notes", viewUrl: `/api/v1/files/${randomUUID()}/view`, sizeBytes: bytes.length, checksum: createHash("sha256").update(bytes).digest("hex"), status: "ready", copy: null };
const signal = () => new AbortController().signal;
function login(user = randomUUID()) {
  invalidateOfflineSession();
  localStorage.setItem("lock-in.offline-current-user-id", user);
  return user;
}

test("an accepted upload opens from verified device bytes, not the server", async () => {
  const user = login();
  assert.equal(await savePersonalPdf(user, sheet, subject, blob), true);
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("should not request PDF"); };
  try {
    assert.deepEqual(await personalPdfSource(user, sheet, subject, signal()), { data: bytes });
    assert.equal(await cachedPersonalDetail(user, sheet.id), null);
    assert.equal(await saveVerifiedLease(user, signedLease({ userId: user })), true);
    assert.equal((await cachedPersonalDetail(user, sheet.id)).offline, true);
    assert.equal((await cachedPersonalList(user, subject.slug)).sheets.length, 1);
    assert.deepEqual(await personalPdfSource(user, sheet, subject, signal(), true), { data: bytes });
  } finally { globalThis.fetch = original; }
});

test("a new device downloads the complete file once, even when two opens overlap", async () => {
  const user = login();
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, sheet.viewUrl);
    assert.equal(init.headers?.Range, undefined);
    requests++;
    return new Response(blob, { status: 200 });
  };
  try {
    const results = await Promise.all([personalPdfSource(user, sheet, subject, signal()), personalPdfSource(user, sheet, subject, signal())]);
    assert.deepEqual(results, [{ data: bytes }, { data: bytes }]);
    assert.equal(requests, 1);
  } finally { globalThis.fetch = original; }
});

test("corrupt bytes, different accounts, catalog copies and deleted entries do not open from cache", async () => {
  const user = login();
  assert.equal(await savePersonalPdf(user, sheet, subject, new Blob(["%PDF-1.7 wrong"])), false);
  assert.equal(await savePersonalPdf(user, { ...sheet, copy: { documentId: randomUUID() } }, subject, blob), false);
  assert.equal(await savePersonalPdf(user, sheet, subject, blob), true);
  const stale = captureOfflineSession(user);
  const other = login();
  assert.equal(await personalPdfSource(user, sheet, subject, signal()), null);
  await assert.rejects(savePersonalPdf(user, sheet, subject, blob, stale));
  assert.equal(await db.get(other, `personal-pdf:${sheet.id}`), undefined);
  login(user);
  await forgetPersonalPdfs(user, [sheet.id]);
  assert.equal(await savePersonalPdf(user, sheet, subject, blob), false);
  assert.equal((await db.get(user, `personal-pdf:${sheet.id}`)).removed, true);
});

test("a known corrupt download is not stored", async () => {
  const user = login();
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Blob(["%PDF-1.7 wrong"]));
  try {
    await assert.rejects(personalPdfSource(user, sheet, subject, signal()), /integrity/i);
    assert.equal(await db.get(user, `personal-pdf:${sheet.id}`), undefined);
  } finally { globalThis.fetch = original; }
});

test("server list reconciliation removes deleted copies without affecting concurrent uploads", async () => {
  const user = login();
  await savePersonalPdf(user, sheet, subject, blob);
  // A response for a list request issued before upload must not remove the new file.
  await reconcilePersonalPdfs(user, subject.slug, [], 0, captureOfflineSession(user));
  assert.deepEqual(await personalPdfSource(user, sheet, subject, signal()), { data: bytes });
  await reconcilePersonalPdfs(user, subject.slug, [], Date.now() + 1, captureOfflineSession(user));
  assert.equal((await db.get(user, `personal-pdf:${sheet.id}`)).removed, true);
});

test("manual download reports progress and persists an existing sheet before opening", async () => {
  const user = login();
  const original = globalThis.fetch;
  const progress = [];
  let requests = 0;
  globalThis.fetch = async () => { requests++; return new Response(blob); };
  try {
    assert.equal(await personalPdfSaved(user, sheet, signal()), false);
    await downloadPersonalPdf(user, sheet, subject, { signal: signal(), onProgress: (fraction) => progress.push(fraction) });
    assert.equal(progress.at(-1), 1);
    assert.equal(await personalPdfSaved(user, sheet, signal()), true);
    assert.deepEqual(await personalPdfSource(user, sheet, subject, signal()), { data: bytes });
    assert.equal(requests, 1);
    await downloadPersonalPdf(user, sheet, subject, { signal: signal() });
    assert.equal(requests, 2, "Update Download fetches a fresh copy");
  } finally { globalThis.fetch = original; }
});

test("manual download repairs corrupted local bytes and preserves a verified copy on failed update", async () => {
  const user = login();
  const original = globalThis.fetch;
  await savePersonalPdf(user, sheet, subject, blob);
  const record = await db.get(user, `personal-pdf:${sheet.id}`);
  const corrupted = new Uint8Array(bytes);
  corrupted[corrupted.length - 1] ^= 1;
  await db.put(user, `personal-pdf:${sheet.id}`, { ...record, blob: new Blob([corrupted]) });
  assert.equal(await personalPdfSaved(user, sheet, signal()), false);
  try {
    globalThis.fetch = async () => new Response(blob);
    await downloadPersonalPdf(user, sheet, subject, { signal: signal() });
    assert.equal(await personalPdfSaved(user, sheet, signal()), true);
    globalThis.fetch = async () => new Response(new Blob([corrupted]));
    await assert.rejects(downloadPersonalPdf(user, sheet, subject, { signal: signal() }), /integrity/i);
    assert.deepEqual(await personalPdfSource(user, sheet, subject, signal()), { data: bytes });
  } finally { globalThis.fetch = original; }
});

test("manual download must not claim success if device storage fails or the sheet was deleted", async () => {
  const user = login();
  const original = globalThis.fetch;
  const update = db.updateScoped;
  globalThis.fetch = async () => new Response(blob);
  try {
    db.updateScoped = async () => { throw new Error("Quota exceeded"); };
    await assert.rejects(downloadPersonalPdf(user, sheet, subject, { signal: signal() }), /Quota exceeded/);
    assert.equal(await personalPdfSaved(user, sheet, signal()), false);
    db.updateScoped = update;
    await forgetPersonalPdfs(user, [sheet.id]);
    await assert.rejects(downloadPersonalPdf(user, sheet, subject, { signal: signal() }), /could not be saved/);
    assert.equal(await personalPdfSaved(user, sheet, signal()), false);
  } finally { globalThis.fetch = original; db.updateScoped = update; }
});

test("manual download rejects another account's sheet cache and copied catalog PDFs", async () => {
  const user = login();
  login();
  await assert.rejects(downloadPersonalPdf(user, sheet, subject, { signal: signal() }));
  const current = login();
  await assert.rejects(downloadPersonalPdf(current, { ...sheet, copy: { documentId: randomUUID() } }, subject, { signal: signal() }));
});

test("manual download aborts if login changes during the transfer", async () => {
  const user = login();
  const original = globalThis.fetch;
  globalThis.fetch = async () => { login(); return new Response(blob); };
  try {
    await assert.rejects(downloadPersonalPdf(user, sheet, subject, { signal: signal() }), /Sign in again/);
    assert.equal(await db.get(user, `personal-pdf:${sheet.id}`), undefined);
  } finally { globalThis.fetch = original; }
});
