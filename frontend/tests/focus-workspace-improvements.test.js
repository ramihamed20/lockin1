import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { PdfRenderQueue } from "../src/workspace/catalog/pdfRenderQueue.js";
import { catalogAnnotationToFocus, focusAnnotationSignature } from "../src/workspace/catalog/focusAnnotationAdapter.js";

test("PdfRenderQueue.reprioritize promotes a queued page without cancelling the active render", async () => {
  const queue = new PdfRenderQueue({ concurrency: 1 });
  const order = [];
  let releaseFirst;
  let firstCancelled = false;

  queue.enqueue({
    key: "page:1",
    priority: 0,
    run: ({ registerCancel }) => new Promise((resolve) => {
      order.push("start:1");
      registerCancel(() => { firstCancelled = true; resolve(); });
      releaseFirst = () => { order.push("done:1"); resolve(); };
    })
  });
  queue.enqueue({
    key: "page:2",
    priority: 10,
    run: async () => { order.push("run:2"); }
  });
  queue.enqueue({
    key: "page:3",
    priority: 20,
    run: async () => { order.push("run:3"); }
  });

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(order, ["start:1"]);

  // Promote page 3 ahead of page 2 while page 1 is actively painting.
  queue.reprioritize("page:1", 10);
  queue.reprioritize("page:3", 0);
  assert.equal(firstCancelled, false);

  releaseFirst();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(order, ["start:1", "done:1", "run:3", "run:2"]);
  queue.destroy();
});

test("focusAnnotationAdapter handles very long strokes without stack overflow and caches wire output", () => {
  const points = Array.from({ length: 15_000 }, (_, i) => ({
    x: (i % 900) + 20,
    y: Math.floor(i / 20) % 900 + 20,
    p: 0.5,
    t: i
  }));
  const stroke = {
    id: "11111111-2222-4333-8444-555555555555",
    page: 1,
    type: "pen",
    color: "#8b5cf6",
    width: 4,
    opacity: 1,
    points
  };
  const firstWire = catalogAnnotationToFocus(stroke);
  const secondWire = catalogAnnotationToFocus(stroke);
  assert.ok(firstWire);
  assert.equal(firstWire, secondWire);
  assert.ok(firstWire.bounds.width > 0 && firstWire.bounds.height > 0);
  const sigA = focusAnnotationSignature(stroke);
  const sigB = focusAnnotationSignature(stroke);
  assert.ok(sigA.length > 0);
  assert.equal(sigA, sigB);
});

test("service worker retains 3 MiB hashed PDF worker chunks in code cache while rejecting 3 MiB media", async () => {
  const source = await readFile(new URL("../src/service-worker.js", import.meta.url), "utf8");
  const start = source.indexOf('const runtimeCachePrefix = "lock-in-optional-assets-";');
  const end = source.indexOf("// Version 1 of the replacement", start);
  assert.ok(start >= 0 && end > start);

  let fetchListener;
  const openedCaches = new Map();
  const makeCache = () => {
    const entries = new Map();
    return {
      entries,
      match: async (req) => entries.get(req.url),
      put: async (req, res) => { entries.set(req.url, res); },
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      delete: async (req) => entries.delete(req.url)
    };
  };
  const caches = {
    open: async (name) => {
      if (!openedCaches.has(name)) openedCaches.set(name, makeCache());
      return openedCaches.get(name);
    }
  };
  const largeBlobBytes = 3 * 1024 * 1024;
  const makeChunkedResponse = () => {
    const res = {
      status: 200,
      statusText: "OK",
      type: "basic",
      redirected: false,
      headers: new Headers({ "Cache-Control": "public, immutable" }),
      clone: () => makeChunkedResponse(),
      blob: async () => ({ size: largeBlobBytes })
    };
    return res;
  };
  runInNewContext(source.slice(start, end), {
    __APP_VERSION__: "0.1.6",
    appEntries: [],
    entryPath: () => "",
    cardPrecache: null,
    cardPages: new Set(),
    cardReleasePath: /^card\/releases\/([a-f0-9]+)\//,
    cardCachePrefix: "lock-in-card-",
    matchPrecache: async () => undefined,
    URL,
    Headers,
    Response: function MockResponse(body, init) { this.body = body; Object.assign(this, init); },
    caches,
    fetch: async () => makeChunkedResponse(),
    workerScope: {
      location: { origin: "https://lockin.ly" },
      registration: { scope: "https://lockin.ly/" },
      addEventListener: (type, cb) => { if (type === "fetch") fetchListener = cb; }
    }
  });

  const dispatch = (path) => {
    let response;
    let lifetime = Promise.resolve();
    fetchListener({
      request: {
        method: "GET",
        url: `https://lockin.ly${path}`,
        cache: "default",
        mode: "cors",
        headers: new Headers()
      },
      respondWith: (p) => { response = p; },
      waitUntil: (p) => { lifetime = p; }
    });
    return { response, lifetime };
  };

  const workerReq = dispatch("/assets/pdf.worker.min-abc123.mjs");
  await workerReq.response;
  await workerReq.lifetime;
  assert.equal(openedCaches.get("lock-in-code-assets-0.1.6")?.entries.size, 1);

  const mediaReq = dispatch("/assets/large-art.webp");
  await mediaReq.response;
  await mediaReq.lifetime;
  assert.equal(openedCaches.get("lock-in-optional-assets-0.1.6")?.entries.size || 0, 0);
});

test("Focus Workspace improvements preserve key UX, RTL, a11y, and theme contracts", async () => {
  const [workspace, visuals, zoomWin, splitCss, tabDrag, menuCss, companionCss, menus] = await Promise.all([
    readFile(new URL("../src/pages/CatalogFocusWorkspace.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/annotationVisuals.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/ZoomWindow.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/workspace-split.css", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/WorkspaceTabDrag.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace-menu-refresh.css", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/assistance/study-companion.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/menus.jsx", import.meta.url), "utf8")
  ]);

  assert.match(workspace, /import "\.\.\/styles\/route-workspace\.css";/);
  assert.match(workspace, /selectToolRef\.current\?\.\(shortcutTool\)/);
  assert.match(workspace, /event\.key\.toLowerCase\(\) === "y"/);
  assert.match(workspace, /zoomShortcutsRef\.current\?\.fitPdfWidth/);
  assert.match(workspace, /onCancel=\{readingMode \|\| studyMode !== null \? \(\) => setModeDialogOpen\(false\) : undefined\}/);
  assert.match(workspace, /companionAvailable=\{!whiteboard && !personal && Boolean\(catalogDocument\?\.id\) && Boolean\(user\?\.id\)\}/);
  assert.match(visuals, /useId\(\)/);
  assert.match(zoomWin, /hasActivePointer\(event\.pointerId\)/);
  assert.match(splitCss, /\[data-focused="true"\]/);
  assert.match(splitCss, /margin-inline-end: -8px/);
  assert.match(splitCss, /inset-inline-end: 8px/);
  assert.match(tabDrag, /bounds\.rtl \?/);
  assert.match(menuCss, /workspace-v3-tool-button\.is-active > svg/);
  assert.match(menuCss, /\[dir="rtl"\][^\n]*is-exit[\s\S]*?scaleX\(-1\)/);
  assert.match(companionCss, /\[dir="ltr"\] \.study-companion-followup > button\[aria-expanded="true"\] svg/);
  assert.match(menus, /\{studyMode === "active" && <hr className="workspace-v9-menu-separator" \/>\}/);
});
