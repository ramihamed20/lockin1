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
      blob: async () => new Blob([new Uint8Array(largeBlobBytes)])
    };
    return res;
  };
  const { allowsRuntimeResponse } = await import("../src/pwa/cachePolicy.js");
  runInNewContext(source.slice(start, end), {
    allowsRuntimeResponse,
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
    Response,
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
  assert.equal((await workerReq.response).status, 200);
  await workerReq.lifetime;
  assert.equal(openedCaches.get("lock-in-code-assets-0.1.6")?.entries.size, 1);

  const mediaReq = dispatch("/assets/large-art.webp");
  assert.equal((await mediaReq.response).status, 200);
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
  assert.match(splitCss, /html\[dir="rtl"\][^{]+\.workspace-pane[^{]+\{\s*direction: rtl/);
  assert.match(splitCss, /inset-inline-end: 8px/);
  assert.match(tabDrag, /splitDropSide\(\(x - left\) \/ width, \(y - usableTop\) \/ height\)/);
  assert.match(menuCss, /workspace-v3-tool-button\.is-active > svg/);
  assert.match(menuCss, /\[dir="rtl"\][^\n]*is-exit[\s\S]*?scaleX\(-1\)/);
  assert.match(companionCss, /\[dir="ltr"\] \.study-companion-followup > button\[aria-expanded="true"\] svg/);
  assert.match(menus, /\{studyMode === "active" && <hr className="workspace-v9-menu-separator" \/>\}/);
});

test("Focus Workspace menus scale cleanly across desktop, tablet/iPad, phones, short landscape, and Split View", async () => {
  const [
    menuCss,
    glassCss,
    thumbsCss,
    routeCss,
    dockCss,
    favCss,
    companionCss,
    quickColorJsx,
    favJsx,
    dockJsx
  ] = await Promise.all([
    readFile(new URL("../src/pages/focus-workspace-menu-refresh.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace-glass.css", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/PageThumbnails.css", import.meta.url), "utf8"),
    readFile(new URL("../src/styles/route-workspace.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/dockable-tool-rail.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/favorite-pens.css", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/assistance/study-companion.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/QuickColorPicker.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/FavoritePens.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/DockableToolRail.jsx", import.meta.url), "utf8")
  ]);

  // Unified breakpoints & Split View containment in focus-workspace-menu-refresh.css
  assert.match(menuCss, /@media \(min-width: 1200px\)/);
  assert.match(menuCss, /@media \(min-width: 601px\) and \(max-width: 1199px\)/);
  assert.match(menuCss, /@media \(max-width: 600px\)/);
  assert.match(menuCss, /@media \(max-width: 399px\)/);
  assert.match(menuCss, /@media \(max-height: 540px\)/);
  assert.match(menuCss, /\.workspace-split-layout\.is-split \.workspace-v2 :is\(/);

  // Guardrail: compact-ink inspector keeps <= 296px width & 368px max-height
  assert.match(menuCss, /is-compact-ink[\s\S]*?width: min\(296px, calc\(100% - 16px\)\)/);
  // Tabs picker stays scrollable and bounded on phones & short landscape
  assert.match(glassCss, /\.workspace-tabs-picker[\s\S]*?width: min\(480px, calc\(100% - 8px\)\)/);
  assert.match(glassCss, /@media \(max-width: 600px\), \(max-height: 540px\)[\s\S]*?\.workspace-tabs-picker/);

  // Page thumbnails scale from phone bottom sheet to tablet/desktop grid without overflowing split panes
  assert.match(thumbsCss, /width: min\(340px, calc\(100% - 20px\), calc\(100vw - 20px\)\)/);
  assert.match(thumbsCss, /@media \(min-width: 601px\) and \(max-width: 1199px\)/);
  assert.match(thumbsCss, /@media \(min-width: 1200px\)/);
  assert.match(thumbsCss, /@media \(max-height: 540px\)/);

  // Notes drawer uses a floating side sheet on tablet/iPad and bounded bottom sheet on phone
  assert.match(routeCss, /width: min\(380px, calc\(100vw - 24px\)\)/);
  assert.match(routeCss, /@media \(max-width: 1199px\) and \(max-height: 540px\)/);

  // Dock rail menu, favorite pen menu, and Study Companion panels scale fluidly
  assert.match(dockCss, /min-width: clamp\(136px, 38vw, 176px\)/);
  assert.match(dockCss, /max-height: calc\(100dvh - 16px\)/);
  assert.match(favCss, /min-width: min\(210px, calc\(100vw - 16px\)\)/);
  assert.match(companionCss, /@media \(min-width: 601px\) and \(max-width: 1199px\) and \(min-height: 551px\)/);
  assert.match(companionCss, /@media \(max-width: 399px\)/);

  // Portaled JS popovers clamp both width and height to viewport/container bounds
  assert.match(quickColorJsx, /const maxHeight = Math\.max\(120, Math\.floor\(root\.height - 16\)\)/);
  assert.match(favJsx, /maxWidth: "calc\(100vw - 16px\)"/);
  assert.match(dockJsx, /const dockMenuWidth = (?:menu|menuPresence\.mounted) && typeof window !== 'undefined'/);
  assert.match(dockJsx, /const dockMenuHeight = (?:menu|menuPresence\.mounted) && typeof window !== 'undefined'/);
});

test("Focus toolbar removes glow halos, polishes icons/exit/reading-mode, and portals Split View overlays above panes", async () => {
  const [
    workspace,
    keepAlive,
    tabBar,
    paneCtx,
    splitCss,
    toolIcon,
    glassCss,
    chromeCss,
    phoneCss,
    catalogCss
  ] = await Promise.all([
    readFile(new URL("../src/pages/CatalogFocusWorkspace.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/WorkspaceKeepAlive.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/WorkspaceTabBar.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/workspacePane.js", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/workspace-split.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/WorkspaceToolIcon.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace-glass.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/chrome-palette.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-phone.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/catalog-focus-workspace.css", import.meta.url), "utf8")
  ]);

  // Split View full-viewport overlayHost prevents clipped/covered + menus & sheet picker
  assert.match(paneCtx, /overlayHost: null/);
  assert.match(keepAlive, /className="workspace-split-overlay-host workspace-v2"/);
  assert.match(splitCss, /\.workspace-split-layout\.is-split > \.workspace-split-overlay-host\.workspace-v2/);
  assert.match(splitCss, /z-index: 260/);
  assert.match(tabBar, /const portalTarget = overlayHost \|\| portalRef\?\.current \|\| null;/);
  assert.match(workspace, /createPortal\(toolbarPopovers, overlayHost\)/);

  // Integrated exit button + unified bottom Reading Mode pill inside .workspace-v2-page-dock
  assert.match(workspace, /<ArrowLeft size=\{26\} strokeWidth=\{2\.5\} aria-hidden="true" \/>/);
  assert.match(workspace, /className="workspace-v2-page-dock-pills"/);
  assert.match(workspace, /className="workspace-reading-mode-toggle"/);
  assert.doesNotMatch(workspace, /workspace-reading-mode-compact-toggle/);
  assert.match(catalogCss, /\.workspace-v2-page-dock-pills/);

  // Refined tool glyphs & dynamic highlighter ink tip color
  assert.match(toolIcon, /stroke="var\(--workspace-tool-color, currentColor\)"/);
  assert.match(toolIcon, /strokeWidth="1\.75"/);

  // Glow/halo removed on tool indicator & color trace; crisp pen-selection animation added
  assert.match(glassCss, /\.workspace-v2-tool-indicator[\s\S]*?box-shadow: none;/);
  assert.match(glassCss, /@keyframes workspace-tool-select-pop/);
  assert.match(glassCss, /\[dir="rtl"\] \.workspace-v3-tool-color-trace/);
  assert.match(chromeCss, /workspace-v2-tool-indicator[\s\S]*?visibility: visible;/);
  assert.match(phoneCss, /\.workspace-v3-tool-button svg \{ width: 21px; height: 21px; \}/);
});

test("Focus Workspace Visual Refinement 3.0 enforces solid opaque chrome, zero-halo ink icons, clean color dots, and responsive popovers", async () => {
  const [workspace, panelJsx, toolIcon, visual3Css] = await Promise.all([
    readFile(new URL("../src/pages/CatalogFocusWorkspace.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/ToolOptionsPanel.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/WorkspaceToolIcon.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/focus-visual-3.css", import.meta.url), "utf8")
  ]);

  assert.match(workspace, /import "\.\/focus-workspace\/focus-visual-3\.css";/);
  assert.doesNotMatch(panelJsx, /workspace-v2-color-swatch[^\n]*?<Check/);
  assert.match(panelJsx, /workspace-v2-color-swatch[\s\S]*?aria-pressed=\{activeColor === color\}/);
  assert.match(toolIcon, /pencil:/);
  assert.match(visual3Css, /backdrop-filter: none !important;/);
  assert.match(visual3Css, /--fw3-bar-bg: #151820;/);
  assert.match(visual3Css, /--fw3-bar-bg: #ffffff;/);
  assert.match(visual3Css, /\.workspace-v2-tool-indicator[\s\S]*?background: transparent !important;/);
  assert.match(visual3Css, /\[data-workspace-tool="pencil"\]/);
  assert.match(visual3Css, /\.workspace-v2-color-swatch > svg \{[\s\S]*?display: none !important;/);
  assert.match(visual3Css, /container-type: inline-size;/);
  assert.match(visual3Css, /@container workspace-pane \(max-width: 440px\)/);
  assert.match(visual3Css, /@media \(max-width: 359px\)/);
  assert.match(visual3Css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("Focus Motion 4.0 wires open/close presence lifecycles, SVG icon micro-interactions, and reduced-motion compliance", async () => {
  const [workspace, motionCss, presenceJs, sharedMotionJs, motionPolicyJs, toolIcon, pageControls, tabBar] = await Promise.all([
    readFile(new URL("../src/pages/CatalogFocusWorkspace.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/focus-motion.css", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/usePresence.js", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/motion.js", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/motionPolicy.js", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/WorkspaceToolIcon.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/focus-workspace/pageControls.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/WorkspaceTabBar.jsx", import.meta.url), "utf8")
  ]);

  assert.match(workspace, /import "\.\/focus-workspace\/focus-visual-3\.css";\nimport "\.\/focus-workspace\/focus-motion\.css";/);
  assert.match(presenceJs, /from "\.\.\/\.\.\/lib\/motion\.js"/);
  assert.match(sharedMotionJs, /prefersReducedMotion\(\)/);
  assert.match(motionPolicyJs, /prefers-reduced-motion: reduce/);
  assert.match(presenceJs, /"data-exiting": "true"/);
  assert.match(presenceJs, /"aria-hidden": true/);
  assert.match(motionCss, /@keyframes fwm-pop-in/);
  assert.match(motionCss, /@keyframes fwm-pop-out/);
  assert.match(motionCss, /@keyframes fwm-dock-up-in/);
  assert.match(motionCss, /@keyframes fwm-dock-up-out/);
  assert.match(motionCss, /@keyframes fwm-modal-in/);
  assert.match(motionCss, /@keyframes fwm-modal-out/);
  assert.match(motionCss, /@keyframes fwm-hl-sweep/);
  assert.match(motionCss, /@keyframes fwm-star-pop/);
  assert.match(motionCss, /\[data-dragging="true"\]\s*\{\s*transition: none !important;/);
  assert.match(motionCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(toolIcon, /fwm-icon-tip/);
  assert.match(toolIcon, /fwm-icon-hl-bar/);
  assert.match(toolIcon, /fwm-icon-lasso/);
  assert.match(pageControls, /usePresence\(pageNavigatorOpen/);
  assert.match(tabBar, /use(?:Focus)?Presence\(menuOpen/);
  assert.match(tabBar, /picker\.closing|usePresence\(pickerOpen/);
});



