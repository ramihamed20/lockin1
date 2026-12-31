import { test } from "node:test";
import assert from "node:assert/strict";
import { affectedNavigationReads, createNavigationCache, EMPTY_READ } from "../src/lib/navigationCache.js";

const settle = () => new Promise(resolve => setImmediate(resolve));
const noRender = () => {};

test("an intent, Dashboard, and Review share a single request across a route commit", async () => {
  const cache = createNavigationCache();
  let resolveRead;
  const reads = [];
  const load = signal => {
    reads.push(signal);
    return new Promise(resolve => { resolveRead = resolve; });
  };
  cache.prefetch("review:bank", load);
  const leaveDashboard = cache.subscribe("review:bank", noRender, load);
  await settle();
  leaveDashboard();
  const leaveReview = cache.subscribe("review:bank", noRender, load);
  await settle();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].aborted, false);
  resolveRead({ due: 3 });
  await settle();
  assert.deepEqual(cache.snapshot("review:bank").data, { due: 3 });
  leaveReview();
  assert.deepEqual(cache.snapshot("review:bank").data, { due: 3 });
});

test("a warm copy remains visible during revalidation and expires between visits", async () => {
  let now = 100;
  const cache = createNavigationCache({ now: () => now });
  const policy = { freshMs: 10, maxAge: 40 };
  let reads = 0;
  const load = async () => ++reads;
  const leaveCold = cache.subscribe("catalog:subjects", noRender, load, policy);
  await settle();
  leaveCold();
  now += 5;
  const leaveWarm = cache.subscribe("catalog:subjects", noRender, load, policy);
  await settle();
  assert.equal(reads, 1);
  leaveWarm();

  now += 9;
  const leaveStale = cache.subscribe("catalog:subjects", noRender, load, policy);
  assert.equal(cache.snapshot("catalog:subjects").loading, false);
  assert.equal(cache.snapshot("catalog:subjects").refreshing, true);
  assert.equal(cache.snapshot("catalog:subjects").data, 1);
  await settle();
  assert.equal(cache.snapshot("catalog:subjects").data, 2);
  leaveStale();

  now += 41;
  assert.equal(cache.snapshot("catalog:subjects"), EMPTY_READ);
});

test("obsoleted reads abort and detached accounts cannot repopulate memory", async () => {
  const a = createNavigationCache();
  const b = createNavigationCache();
  const pending = [];
  const load = signal => new Promise(resolve => { pending.push({ signal, resolve }); });
  const leave = a.subscribe("bookmarks:1", noRender, load);
  await settle();
  leave();
  await settle();
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve(["old page"]);
  await settle();
  assert.equal(a.snapshot("bookmarks:1"), EMPTY_READ);

  const unsubscribe = a.subscribe("bookmarks:1", noRender, load);
  await settle();
  a.clear();
  assert.equal(pending[1].signal.aborted, true);
  pending[1].resolve(["account A"]);
  b.subscribe("bookmarks:1", noRender, async () => ["account B"]);
  await settle();
  assert.equal(a.snapshot("bookmarks:1"), EMPTY_READ);
  assert.deepEqual(b.snapshot("bookmarks:1").data, ["account B"]);
  unsubscribe();
});

test("a changed bookmark invalidates every cached page and a denial drops stale data", async () => {
  const cache = createNavigationCache();
  let authorized = true;
  const load = async () => {
    if (!authorized) throw Object.assign(new Error("Access expired."), { status: 403 });
    return ["saved"];
  };
  const leave = cache.subscribe("bookmarks:1", noRender, load);
  cache.prefetch("bookmarks:2", load);
  await settle();
  authorized = false;
  cache.invalidate(affectedNavigationReads("/bookmarks/catalog/subject/sheet"));
  assert.equal(cache.snapshot("bookmarks:2"), EMPTY_READ);
  await settle();
  assert.equal(cache.snapshot("bookmarks:1").data, null);
  assert.equal(cache.snapshot("bookmarks:1").errorDetails.status, 403);
  leave();
});

test("the cache bounds the number of inactive records even under rapid switching", async () => {
  const cache = createNavigationCache();
  for (let index = 0; index < 70; index++) {
    const leave = cache.subscribe(`bookmarks:${index}`, noRender, async () => [index]);
    await settle();
    leave();
  }
  await settle();
  const remaining = Array.from({ length: 70 }, (_, index) => cache.snapshot(`bookmarks:${index}`)).filter(snapshot => snapshot !== EMPTY_READ);
  assert.equal(remaining.length, 32);
  assert.deepEqual(remaining.at(-1).data, [69]);
});

test("an explicit reload cancels a previous same-key read and discards its late result", async () => {
  const cache = createNavigationCache();
  const pending = [];
  const read = signal => new Promise(resolve => pending.push({ signal, resolve }));
  const unsubscribe = cache.subscribe("catalog:full", noRender, read);
  await settle();
  pending[0].resolve(["original"]);
  await settle();

  cache.reload("catalog:full", read);
  await settle();
  cache.reload("catalog:full", read);
  await settle();
  assert.equal(pending.length, 3);
  assert.equal(pending[1].signal.aborted, true);
  pending[2].resolve(["latest"]);
  await settle();
  pending[1].resolve(["obsolete"]);
  await settle();
  assert.deepEqual(cache.snapshot("catalog:full").data, ["latest"]);
  unsubscribe();
});


test("a My Group write invalidates a cached timetable before the student returns to Dashboard", async () => {
  const cache = createNavigationCache();
  let configured = false;
  const read = async () => ({ configured });
  const leave = cache.subscribe("my-group", noRender, read);
  await settle();
  assert.equal(cache.snapshot("my-group").data.configured, false);
  leave();
  configured = true;
  const matches = affectedNavigationReads("/my-group");
  assert.equal(matches("my-group"), true);
  assert.equal(matches("progress:dashboard"), false);
  cache.invalidate(matches);
  const returnToDashboard = cache.subscribe("my-group", noRender, read);
  await settle();
  assert.equal(cache.snapshot("my-group").data.configured, true);
  returnToDashboard();
});

test("image lab attempts invalidate the group, progression and review reads", () => {
  const matches = affectedNavigationReads("/catalog/practice/set-id/slides/slide-id/check");
  for (const key of ["practice-directory:student", "progress:xp", "review:bank", "ranking:weekly"]) assert.equal(matches(key), true);
  assert.equal(matches("catalog:materials"), false);
});
