import assert from "node:assert/strict";
import test from "node:test";
import { request, __testing as apiTesting } from "../src/api/client.js";
import { canPrefetchOnConnection } from "../src/lib/routePrefetch.js";
import { catalogRenderOverscan } from "../src/workspace/catalog/renderBudget.js";

const originalFetch = globalThis.fetch;
const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function stubNavigator(value) {
  Object.defineProperty(globalThis, "navigator", {
    value,
    configurable: true,
    writable: true
  });
}

function restoreNavigator() {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
  } else {
    delete globalThis.navigator;
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

test("route prefetch is disabled on offline, Save-Data, slow cellular, and low-RAM devices", () => {
  try {
    stubNavigator({ onLine: false, connection: { effectiveType: "4g", downlink: 10 }, deviceMemory: 8 });
    assert.equal(canPrefetchOnConnection(), false, "offline");

    stubNavigator({ onLine: true, connection: { saveData: true, effectiveType: "4g", downlink: 10 }, deviceMemory: 8 });
    assert.equal(canPrefetchOnConnection(), false, "saveData");

    for (const effectiveType of ["slow-2g", "2g", "3g"]) {
      stubNavigator({ onLine: true, connection: { effectiveType, downlink: 5 }, deviceMemory: 8 });
      assert.equal(canPrefetchOnConnection(), false, effectiveType);
    }

    stubNavigator({ onLine: true, connection: { effectiveType: "4g", downlink: 1.5 }, deviceMemory: 8 });
    assert.equal(canPrefetchOnConnection(), false, "low downlink (<2 Mbps)");

    stubNavigator({ onLine: true, connection: { effectiveType: "4g", downlink: 10 }, deviceMemory: 2 });
    assert.equal(canPrefetchOnConnection(), false, "low deviceMemory (<=2 GiB)");

    stubNavigator({ onLine: true, connection: { effectiveType: "4g", downlink: 10, saveData: false }, deviceMemory: 4 });
    assert.equal(canPrefetchOnConnection(), true, "fast network + >=4 GiB RAM");
  } finally {
    restoreNavigator();
  }
});

test("concurrent identical opt-in JSON GET requests coalesce into one fetch and return isolated clones", async () => {
  apiTesting.reset();
  let fetchCount = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  globalThis.fetch = async () => {
    fetchCount += 1;
    await gate;
    return jsonResponse({ items: [{ id: 1, title: "Biochemistry" }] });
  };

  try {
    const first = request("/catalog/materials", { dedupe: true });
    const second = request("/catalog/materials", { dedupe: true });
    release();
    const [a, b] = await Promise.all([first, second]);

    assert.equal(fetchCount, 1, "concurrent callers share one network request");
    assert.deepEqual(a, b);
    // Mutating one caller's response must not leak into the sibling caller.
    a.items[0].title = "Mutated";
    assert.equal(b.items[0].title, "Biochemistry");

    // Sequential calls are never served from a stale response cache.
    const third = await request("/catalog/materials", { dedupe: true });
    assert.equal(fetchCount, 2, "completed responses are never cached across time");
    assert.equal(third.items[0].title, "Biochemistry");
  } finally {
    globalThis.fetch = originalFetch;
    apiTesting.reset();
  }
});

test("aborting one caller of a coalesced GET preserves the sibling caller; aborting all aborts transport", async () => {
  apiTesting.reset();
  let fetchCount = 0;
  let transportSignal = null;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  globalThis.fetch = async (_url, init) => {
    fetchCount += 1;
    transportSignal = init.signal;
    await gate;
    return jsonResponse({ ok: true });
  };

  try {
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = request("/learning/dashboard", { signal: c1.signal, dedupe: true });
    const p2 = request("/learning/dashboard", { signal: c2.signal, dedupe: true });

    c1.abort();
    await assert.rejects(p1, (err) => err?.code === "aborted");
    assert.equal(transportSignal?.aborted, false, "sibling caller keeps shared transport alive");

    release();
    assert.deepEqual(await p2, { ok: true });
    assert.equal(fetchCount, 1);

    // When all callers abort, the shared transport is aborted too.
    let secondSignal = null;
    globalThis.fetch = (_url, init) => {
      secondSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        }, { once: true });
      });
    };
    const c3 = new AbortController();
    const c4 = new AbortController();
    const p3 = request("/learning/dashboard", { signal: c3.signal, dedupe: true });
    const p4 = request("/learning/dashboard", { signal: c4.signal, dedupe: true });
    c3.abort();
    assert.equal(secondSignal?.aborted, false);
    c4.abort();
    await assert.rejects(p3, (err) => err?.code === "aborted");
    await assert.rejects(p4, (err) => err?.code === "aborted");
    assert.equal(secondSignal?.aborted, true, "shared transport aborts once last caller leaves");
  } finally {
    globalThis.fetch = originalFetch;
    apiTesting.reset();
  }
});

test("unmarked GET requests never coalesce by default (fail-closed for auth, leases, and wallet)", async () => {
  apiTesting.reset();
  let fetchCount = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  globalThis.fetch = async () => {
    fetchCount += 1;
    await gate;
    return jsonResponse({ n: fetchCount });
  };

  try {
    const p1 = request("/offline/lease/");
    const p2 = request("/offline/lease/");
    release();
    await Promise.all([p1, p2]);
    assert.equal(fetchCount, 2);
  } finally {
    globalThis.fetch = originalFetch;
    apiTesting.reset();
  }
});

test("compact phone PDF reader caps speculative page overscan to 1 while keeping tablet/desktop defaults", () => {
  assert.equal(catalogRenderOverscan(1, 1, true), 1);
  assert.equal(catalogRenderOverscan(2, 1, true), 1);
  assert.equal(catalogRenderOverscan(1, 1, false), 3);
  assert.equal(catalogRenderOverscan(1, 2, false), 2);
});
