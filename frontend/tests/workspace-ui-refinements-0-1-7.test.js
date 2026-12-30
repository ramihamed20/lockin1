import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  clearSafeImageHrefCache,
  imageDataUrlToBlob,
  safeImageHref
} from "../src/workspace/catalog/safeImageUrl.js";
import {
  NOTE_CARD_KINDS,
  NOTE_CARD_STYLES,
  layoutNoteCard
} from "../src/workspace/catalog/noteCardLayout.js";

const read = (relativePath) => readFile(new URL(relativePath, import.meta.url), "utf8");

test("Dashboard cards use CSP-safe inline SVG artwork for Last Open Sheet, Study Plan, and Review", async () => {
  const art = await read("../src/components/learning/DashboardCardArt.jsx");
  const dashboard = await read("../src/pages/Dashboard.jsx");
  const css = await read("../src/pages/dashboard.css");

  assert.match(art, /export function DashboardCardArt/);
  assert.match(art, /variant === "sheet"/);
  assert.match(art, /variant === "plan"/);
  assert.match(art, /useId\(/, "uses unique SVG gradient IDs");
  assert.match(dashboard, /DashboardCardArt variant="sheet"/);
  assert.match(dashboard, /DashboardCardArt variant="plan"/);
  assert.match(dashboard, /DashboardCardArt variant="review"/);
  assert.doesNotMatch(dashboard, /planIllustration|reviewIllustration|sheetIllustration/, "does not rely on Vite data-URI inlined SVG imgs");
  assert.match(css, /\.home-summary-link \.home-summary-art/);
});

test("Materials subject navigation keeps a stable view shell with inline skeleton and prefetch", async () => {
  const hook = await read("../src/hooks/useCatalogMaterials.js");
  const directory = await read("../src/pages/MaterialsDirectory.jsx");
  const materials = await read("../src/pages/Materials.jsx");
  const routes = await read("../src/components/motion/ExpressiveRoutes.jsx");
  const css = await read("../src/styles/material-details.css");

  assert.match(hook, /export function preloadCatalogSubject/);
  assert.match(hook, /export function useCachedSubjectSummary/);
  assert.match(directory, /preloadCatalogSubject\(/);
  assert.match(materials, /data-materials-subject-view/);
  assert.match(materials, /data-materials-sheets-skeleton/);
  assert.match(materials, /catalog-sheet-grid--reveal/);
  assert.doesNotMatch(materials, /return <RouteLoadingPage variant="sheet-library"/, "does not unmount the page into RouteLoadingPage on subject switch");
  assert.match(routes, /data-materials-subject-view/, "ExpressiveRoutes avoids opacity-0 pop on subject view");
  assert.match(css, /@keyframes materials-sheet-card-in/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("Sheet opening skeleton mirrors Focus Workspace layout without blank delay", async () => {
  const skeleton = await read("../src/components/ui/WorkspaceDocumentSkeleton.jsx");
  const ui = await read("../src/components/ui/index.jsx");
  const pdf = await read("../src/workspace/catalog/ContinuousA4Pdf.jsx");
  const css = await read("../src/styles/apple-skeleton.css");

  assert.match(skeleton, /export function WorkspaceDocumentSkeleton/);
  assert.match(skeleton, /data-workspace-loading-skeleton/);
  assert.match(ui, /variant === "document"/);
  assert.match(ui, /WorkspaceDocumentSkeleton showChrome/);
  assert.match(ui, /"document"/, "document skeleton is immediate in LoadingPanel");
  assert.match(pdf, /WorkspaceDocumentSkeleton showChrome=\{false\}/);
  assert.match(css, /\.workspace-doc-skeleton/);
});

test("Pen settings remove redundant Size label while keeping clear active presets", async () => {
  const controls = await read("../src/pages/focus-workspace/InkControls.jsx");
  const css = await read("../src/pages/focus-workspace/ink-studio.css");

  assert.doesNotMatch(controls, /<span>\{t\("focus\.size"\)\}<\/span>/, "redundant Size label is removed");
  assert.match(controls, /is-active/);
  assert.match(controls, /aria-pressed=\{selected\}/);
  assert.match(css, /\.workspace-size-presets/);
  assert.match(css, /min-height:\s*44px/);
});

test("Selection tool provides automatic copy/paste and direct text/card/image selection", async () => {
  const workspace = await read("../src/pages/CatalogFocusWorkspace.jsx");

  assert.match(workspace, /\[data-annotation-type="card"\], \[data-annotation-type="image"\], \[data-annotation-type="text"\]/);
  assert.match(workspace, /clipboardSize > 0 && !openSurface/, "paste bar appears automatically whenever clipboard has items");
  assert.match(workspace, /data-paste-bar=""/);
});

test("safeImageHref converts data:image/* into cached CSP-safe blob URLs", () => {
  const samplePngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";
  const dataUrl = `data:image/png;base64,${samplePngBase64}`;
  const blob = imageDataUrlToBlob(dataUrl);
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, "image/png");
  assert.ok(blob.size > 0);

  clearSafeImageHrefCache();
  const hrefA = safeImageHref(dataUrl);
  const hrefB = safeImageHref(dataUrl);
  assert.equal(hrefA, hrefB, "caches blob URL across renders");
  if (typeof URL.createObjectURL === "function") {
    assert.ok(hrefA.startsWith("blob:"), "returns blob: URL safe under img-src 'self' blob:");
  }
  assert.equal(safeImageHref("https://example.test/image.png"), "https://example.test/image.png");
  clearSafeImageHrefCache();
});

test("Stickers provide exactly 20 cohesive educational categories and render via CSP-safe blob URLs", async () => {
  const stickersSource = await read("../src/pages/focus-workspace/StudyStickers.jsx");
  const visuals = await read("../src/pages/focus-workspace/annotationVisuals.jsx");

  const ids = [...stickersSource.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 20, "exactly 20 stickers are defined");
  assert.equal(new Set(ids).size, 20, "all 20 sticker IDs are unique");
  const expected = [
    "excellent", "important", "remember", "revision", "exam-tip",
    "completed", "focus", "question", "checkmark", "star",
    "light-bulb", "book", "brain", "target", "warning",
    "bookmark", "graduation", "celebration", "study-progress", "motivation"
  ];
  assert.deepEqual(ids, expected);
  assert.match(stickersSource, /toDataURL\("image\/png"\)/, "renders transparent PNG for offline/sync/export compatibility");
  assert.match(visuals, /safeImageHref\(annotation\.src\)/, "renders sticker image via CSP-safe blob URL");
});

test("Rebuilt Note Card layout supports curated medical/dental palettes and Arabic RTL alignment", async () => {
  assert.equal(NOTE_CARD_KINDS.length, 6);
  for (const id of ["note", "revision", "exam", "reminder", "checklist", "lined"]) {
    const style = NOTE_CARD_STYLES[id];
    assert.ok(style, `palette ${id} exists`);
    assert.ok(style.paper && style.accent && style.border && style.title && style.body);
  }
  // Legacy sticky style remains supported for existing saved cards
  assert.ok(NOTE_CARD_STYLES.sticky.paper);

  const rtlLayout = layoutNoteCard({
    cardKind: "revision",
    x: 40,
    y: 40,
    text: "ملاحظة مهمة\nمراجعة التشريح",
    width: 280,
    height: 170
  });
  assert.equal(rtlLayout.rtl, true);
  assert.equal(rtlLayout.textAnchor, "end");
  assert.equal(rtlLayout.radius, 20);
  assert.ok(rtlLayout.dividerY !== null);

  const ltrLayout = layoutNoteCard({
    cardKind: "exam",
    x: 40,
    y: 40,
    text: "High-Yield Exam Tip\nVitamin B12 deficiency",
    width: 280,
    height: 170
  });
  assert.equal(ltrLayout.rtl, false);
  assert.equal(ltrLayout.textAnchor, "start");

  const menus = await read("../src/pages/focus-workspace/menus.jsx");
  const workspace = await read("../src/pages/CatalogFocusWorkspace.jsx");
  const visuals = await read("../src/pages/focus-workspace/annotationVisuals.jsx");
  assert.match(menus, /id="workspace-text-popover"/);
  assert.match(menus, /id="workspace-card-popover"/);
  assert.match(menus, /workspace-card-editor-v2__palettes/);
  assert.match(visuals, /unicodeBidi="plaintext"/);
  assert.match(workspace, /insertionPoint\(estimatedWidth, estimatedHeight\)/);
  assert.match(workspace, /insertionPoint\(NOTE_CARD_WIDTH, cardHeight\)/);
});

test("iPad portrait menus, scroll visibility animations, Lock Mode, and Reading Mode safe areas are wired", async () => {
  const workspace = await read("../src/pages/CatalogFocusWorkspace.jsx");
  const pageControls = await read("../src/pages/focus-workspace/pageControls.jsx");
  const readerPanels = await read("../src/pages/focus-workspace/reader-panels.css");
  const desk = await read("../src/pages/focus-workspace/desk.css");
  const motion = await read("../src/pages/focus-workspace/focus-motion.css");
  const focusCss = await read("../src/pages/catalog-focus-workspace.css");

  // iPad portrait menu reliability
  assert.match(readerPanels, /\.workspace-v2 \.workspace-v2-body\s*\{\s*position:\s*relative;/);
  assert.match(readerPanels, /var\(--workspace-reader-height, 100dvh\)/);
  assert.match(workspace, /--workspace-reader-height/);
  assert.match(workspace, /orientationchange/);

  // Scroll-based visibility animations
  assert.match(workspace, /data-scroll-hidden=\{scrollChromeHidden \? "true" : undefined\}/);
  assert.match(motion, /\[data-scroll-hidden="true"\]/);

  // Single Lock Mode toggle next to Reading Mode (no duplicate inside PageNavigator)
  assert.doesNotMatch(pageControls, /data-zoom-lock-toggle/, "no duplicate Lock Mode toggle inside PageNavigator");
  const lockMatches = workspace.match(/data-zoom-lock-toggle=""/g) || [];
  assert.equal(lockMatches.length, 1, "exactly one Lock Mode toggle exists in page dock");
  assert.match(workspace, /\{sheet\.pdfUrl && <WorkspaceIconButton label=\{lockLabel\} className=\{`workspace-zoom-lock-toggle/);

  // Reading Mode & Android edge-to-edge safe areas
  assert.match(desk, /\[data-edge-to-edge\][\s\S]*var\(--safe-top, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(desk, /\[data-edge-to-edge\][\s\S]*var\(--safe-bottom, env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(desk, /workspace-reading-toolbar[\s\S]*var\(--safe-bottom, env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(focusCss, /\.workspace-v2-page-dock[^}]*var\(--safe-bottom, env\(safe-area-inset-bottom, 0px\)\)/);
});
