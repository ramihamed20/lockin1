import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  ERASER_MODE,
  eraserSpaceScale,
  normalizeEraserMode
} from "../src/workspace/ink/strokeModel.js";
import { createEraserSession } from "../src/workspace/ink/eraserSession.js";
import { applyAnnotationCommand, withCommandPositions } from "../src/workspace/catalog/catalogWorkspaceState.js";
import {
  captureOriginRect,
  startOriginTransition
} from "../src/lib/originTransition.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, "../src");

test("precision eraser is the sole mode and obsolete modes are removed from UI, state, and constants", () => {
  assert.deepEqual(Object.keys(ERASER_MODE), ["PRECISION"]);
  assert.equal(ERASER_MODE.PRECISION, "precision");
  for (const stale of ["stroke", "object", "segment", "", null, undefined, 42]) {
    assert.equal(normalizeEraserMode(stale), "precision");
  }

  const constantsSrc = fs.readFileSync(path.join(SRC, "pages/focus-workspace/constants.js"), "utf8");
  const panelSrc = fs.readFileSync(path.join(SRC, "pages/focus-workspace/ToolOptionsPanel.jsx"), "utf8");
  const workspaceSrc = fs.readFileSync(path.join(SRC, "pages/CatalogFocusWorkspace.jsx"), "utf8");
  const eraserSessionSrc = fs.readFileSync(path.join(SRC, "workspace/ink/eraserSession.js"), "utf8");

  assert.doesNotMatch(constantsSrc, /ERASER_MODE_OPTIONS|ERASER_MODES|focus\.eraser\.stroke|focus\.eraser\.object/);
  assert.doesNotMatch(panelSrc, /ERASER_MODE_OPTIONS|setEraserMode|eraserHintStroke|eraserHintObject|focus\.eraseMode/);
  assert.doesNotMatch(workspaceSrc, /setEraserMode|ERASER_MODES/);
  assert.doesNotMatch(eraserSessionSrc, /eraserMode === "object"|ERASER_MODE\.STROKE|ERASER_MODE\.SEGMENT/);
  assert.match(workspaceSrc, /normalizeEraserMode\(ERASER_MODE\.PRECISION\)/);
});

test("120s continuous precision erasing (7200 samples on dense page) stays fast, bounded, and atomically undoable", () => {
  const scale = eraserSpaceScale(1.414);
  const strokes = Array.from({ length: 120 }, (_, i) => ({
    id: `dense-${i}`,
    page: 1,
    type: i % 3 === 0 ? "highlighter" : "pen",
    color: i % 3 === 0 ? "#f5b700" : "#2563eb",
    width: i % 3 === 0 ? 18 : 4,
    opacity: i % 3 === 0 ? 0.34 : 1,
    profile: "ball",
    points: Array.from({ length: 30 }, (_, j) => ({
      x: 40 + j * 30,
      y: 40 + (i % 40) * 22 + Math.sin(j * 0.4 + i) * 8,
      p: 0.5,
      pointer: "pen",
      t: j * 16
    }))
  }));
  const untouched = {
    id: "untouched-corner",
    page: 1,
    type: "pen",
    color: "#16a34a",
    width: 4,
    opacity: 1,
    profile: "ball",
    points: [{ x: 960, y: 960 }, { x: 990, y: 990 }]
  };
  const allStrokes = [...strokes, untouched];

  const session = createEraserSession();
  const frameTimes = [];
  let longTasks = 0;
  session.begin({ x: 50, y: 50 }, 1);
  for (let i = 0; i < 7200; i += 1) {
    const t0 = performance.now();
    const x = 50 + ((i * 7) % 860);
    const y = 50 + (Math.floor((i * 7) / 860) * 35) % 860;
    const res = session.append({ x, y }, { annotationPage: 1, candidates: allStrokes, radius: 10, scale });
    if (res.changed && res.previewChanged) session.getPreview();
    const dt = performance.now() - t0;
    frameTimes.push(dt);
    if (dt > 50) longTasks += 1;
  }
  const { command } = session.finish();
  frameTimes.sort((a, b) => a - b);
  const p95 = frameTimes[Math.floor(frameTimes.length * 0.95)];

  assert.ok(command, "expected an atomic replace command");
  assert.equal(command.type, "replace");
  assert.ok(command.before.length > 0, "expected strokes to be erased");
  assert.equal(longTasks, 0, `expected 0 long tasks >50ms, saw ${longTasks}`);
  assert.ok(p95 < 10, `expected p95 < 10ms, saw ${p95.toFixed(2)}ms`);

  const positioned = withCommandPositions(command, allStrokes);
  const applied = applyAnnotationCommand(allStrokes, positioned, "redo");
  assert.ok(applied.some((item) => item.id === untouched.id), "untouched stroke must remain intact");
  const undone = applyAnnotationCommand(applied, positioned, "undo");
  assert.deepEqual(undone, allStrokes);
});

test("tool popovers retain anchored placement and transform-origin during exit (zero center jump)", () => {
  const workspaceSrc = fs.readFileSync(path.join(SRC, "pages/CatalogFocusWorkspace.jsx"), "utf8");
  const panelSrc = fs.readFileSync(path.join(SRC, "pages/focus-workspace/ToolOptionsPanel.jsx"), "utf8");
  const motionCss = fs.readFileSync(path.join(SRC, "pages/focus-workspace/focus-motion.css"), "utf8");
  const dockSrc = fs.readFileSync(path.join(SRC, "pages/focus-workspace/DockableToolRail.jsx"), "utf8");

  assert.match(panelSrc, /data-workspace-tool=\{displayedToolOptions\}/);
  assert.match(workspaceSrc, /panel\.style\.transformOrigin = verticalEdge/);
  assert.doesNotMatch(workspaceSrc, /for \(const property of \["position", "transform", "max-height", "top", "left"\]\) panel\.style\.removeProperty\(property\)/);
  assert.match(motionCss, /transform-origin:\s*var\(--workspace-popover-origin,\s*50%\)\s*top/);
  assert.match(dockSrc, /lastGripBoxRef/);
});

test("Split View live divider drag defers expensive PDF/canvas resize until pointer release", () => {
  const keepAliveSrc = fs.readFileSync(path.join(SRC, "workspace/catalog/WorkspaceKeepAlive.jsx"), "utf8");
  const pdfSrc = fs.readFileSync(path.join(SRC, "workspace/catalog/ContinuousA4Pdf.jsx"), "utf8");
  const inkCanvasSrc = fs.readFileSync(path.join(SRC, "workspace/ink/LiveAnnotationCanvas.jsx"), "utf8");
  const splitCss = fs.readFileSync(path.join(SRC, "workspace/catalog/workspace-split.css"), "utf8");

  assert.match(keepAliveSrc, /dataset\.splitResizing = "true"/);
  assert.match(keepAliveSrc, /lockin:split-resize-end/);
  assert.match(pdfSrc, /document\.documentElement\.dataset\.splitResizing === "true"/);
  assert.match(pdfSrc, /lockin:split-resize-end/);
  assert.match(inkCanvasSrc, /document\.documentElement\.dataset\.splitResizing === "true"/);
  assert.match(splitCss, /\[data-split-resizing="true"\]/);
});

test("originTransition navigates safely when DOM/reduced-motion falls back and is wired across student routes", async () => {
  assert.equal(captureOriginRect(null), null);
  let navigated = 0;
  let preloaded = 0;
  await startOriginTransition({
    triggerEl: null,
    routeKey: "/materials/catalog/anat/sheets/s1/workspace",
    preload: async () => { preloaded += 1; },
    navigate: () => { navigated += 1; }
  });
  assert.equal(preloaded, 1);
  assert.equal(navigated, 1);

  const smartHookSrc = fs.readFileSync(path.join(SRC, "hooks/useSmartSheetOpen.js"), "utf8");
  const dashboardSrc = fs.readFileSync(path.join(SRC, "pages/Dashboard.jsx"), "utf8");
  const materialsSrc = fs.readFileSync(path.join(SRC, "pages/Materials.jsx"), "utf8");
  const cardSrc = fs.readFileSync(path.join(SRC, "components/learning/CatalogSheetCard.jsx"), "utf8");
  const reviewSrc = fs.readFileSync(path.join(SRC, "pages/Review.jsx"), "utf8");
  const planSrc = fs.readFileSync(path.join(SRC, "studyPlan/v3/StudyPlanV3.jsx"), "utf8");

  assert.match(smartHookSrc, /preloadWorkspaceModules/);
  assert.match(smartHookSrc, /startOriginTransition/);
  assert.match(dashboardSrc, /triggerEl/);
  assert.match(materialsSrc, /useOriginNavigate/);
  assert.match(cardSrc, /useOriginNavigate/);
  assert.match(reviewSrc, /useOriginNavigate/);
  assert.match(planSrc, /useOriginNavigate/);
});
