import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { COHORT_CATALOGS, getCatalogMaterial, getCatalogSheet, getCohortMaterials, getCohortQuestionCategories, getLastOpenedCatalogSheet, getRecentOpenedCatalogSheets, rememberLastOpenedCatalogSheet } from "../src/lib/materialCatalog.js";
import { canAccessRoute } from "../src/lib/authz.js";
import { readWorkspaceSource } from "./helpers/workspaceSource.js";

const humanMedicine60 = { cohort: { code: "60", program: { code: "human-medicine" } } };
const dentistryTripoli = { cohort: { code: "year-2", program: { code: "dentistry-tripoli" } } };

test("Human Medicine 60 studies its own four subjects", () => {
  assert.deepEqual(getCohortMaterials(humanMedicine60).map((material) => material.title), [
    "Anatomy 1",
    "Physiology 1",
    "Histology 1",
    "Biochemistry 1"
  ]);
  assert.equal(getCatalogMaterial("human-medicine-60-anatomy-1")?.title, "Anatomy 1");
  const student = { id: "student", roles: ["student"] };
  assert.equal(canAccessRoute(student, "/materials/catalog/human-medicine-60-anatomy-1"), true);
});

test("Dentistry cohorts keep their own subjects and never see another intake's", () => {
  assert.deepEqual(getCohortMaterials(dentistryTripoli).map((material) => material.slug), [
    "dentistry-tripoli-year-2-conservative",
    "dentistry-tripoli-year-2-microbiology",
    "dentistry-tripoli-year-2-pharmacy",
    "dentistry-tripoli-year-2-general-pathology",
    "dentistry-tripoli-year-2-oral-histology",
    "dentistry-tripoli-year-2-fixed-prosthodontic",
    "dentistry-tripoli-year-2-removable-prosthodontic"
  ]);
  assert.deepEqual(getCohortMaterials({ cohort: { code: "61", program: { code: "human-medicine" } } }).map((material) => material.title), [
    "Intro Histology", "Intro Anatomy", "English", "IT"
  ]);
  assert.deepEqual(getCohortMaterials(null), []);
});

test("every requested Catalog branch is configured and founders can browse all of them", () => {
  const firstYear = ["Dental Anatomy", "Dental Material", "General Histology", "General Anatomy", "Physiology", "Biochemistry"];
  const secondYear = ["Conservative", "Microbiology", "Pharmacy", "General Pathology", "Oral Histology", "Fixed Prosthodontic", "Removable Prosthodontic"];
  for (const college of ["tripoli", "benghazi", "zawiya"]) {
    assert.deepEqual(
      getCohortMaterials({ cohort: { code: "year-1", program: { code: `dentistry-${college}` } } }).map((item) => item.title),
      firstYear
    );
    assert.deepEqual(
      getCohortMaterials({ cohort: { code: "year-2", program: { code: `dentistry-${college}` } } }).map((item) => item.title),
      secondYear
    );
  }
  const founder = { roles: ["administrator"], cohort: { code: "60", program: { code: "human-medicine" } } };
  assert.equal(getCohortMaterials(founder).length, 47);
  assert.ok(getCohortMaterials(founder).some((item) => item.slug === "dentistry-zawiya-year-2-removable-prosthodontic"));
});

test("the Catalog is the only exposed materials management route", async () => {
  const [app, apiUrls, educationAdmin] = await Promise.all([
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../../backend/platform_core/api/urls.py", import.meta.url), "utf8"),
    readFile(new URL("../../backend/apps/education/admin.py", import.meta.url), "utf8")
  ]);
  assert.match(app, /<Route path="\/creator\/\*" element=\{<Navigate to="\/operations\/admin\/content" replace \/>\} \/>/);
  assert.doesNotMatch(app, /CreatorEducation|CreatorContent|CreatorQuestions|CreatorQuizzes/);
  assert.doesNotMatch(apiUrls, /apps\.education\.urls/);
  assert.doesNotMatch(educationAdmin, /EducationNodeAdmin|CreatorScopeAdmin|content_nodes/);
});

test("Catalog subjects start empty until their own Content Panel branch publishes a sheet", () => {
  assert.equal(getCatalogMaterial("human-medicine-60-biochemistry-1")?.sheets.length, 0);
  assert.ok(COHORT_CATALOGS.flatMap((catalog) => catalog.materials).every((material) => material.sheets.length === 0));
  assert.equal(getCatalogSheet("microbiology", "sheet-1").sheet, null);
  assert.equal(getCatalogSheet("human-medicine-60-anatomy-1", "sheet-1").sheet, null);
});

test("Active Study stays closed until a sheet has questions, and Quizzes is not offered", async () => {
  // Every published sheet opens in Normal Study: hasActiveStudy is the opt-in,
  // and no sheet sets it yet.
  assert.ok(COHORT_CATALOGS.every((catalog) => catalog.materials.every((material) => material.sheets.every((sheet) => !sheet.hasActiveStudy))));
  const workspace = await readWorkspaceSource();
  assert.match(workspace, /activeAvailable=\{activeStudyReady\}/);
  assert.match(workspace, /getManagedActiveStudyAvailability\(sheet\.learningObjectId, sheetEdition\?\.edition\)/);
  // Only resuming a run the availability check found ready skips the gate.
  assert.match(workspace, /if \(activeStudyBusy \|\| \(!resuming && !activeStudyReady\)\) return;/);
  assert.match(workspace, /item\?\.status !== "ready" \|\| savedStudyProgress\(saved, item\)\?\.status !== "active"/);
  assert.match(workspace, /"materials\.activeStudyUnavailable"/);
  assert.doesNotMatch(workspace, /isTestSheet/);

  assert.ok(COHORT_CATALOGS.every((catalog) => !catalog.questionCategories.includes("quizzes")));
  assert.deepEqual(getCohortQuestionCategories(humanMedicine60), ["practice", "years", "ai-sheet", "mix"]);
});

test("Catalog sheet prioritizes Focus Workspace with title-only edition choices", async () => {
  const [app, materials, catalogue] = await Promise.all([
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../src/pages/Materials.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/i18n.js", import.meta.url), "utf8")
  ]);
  assert.match(app, /path="\/materials\/catalog\/:materialSlug"/);
  assert.match(app, /path="\/materials\/catalog\/:materialSlug\/sheets\/:sheetSlug"/);
  assert.match(materials, /t\("common\.open"\)/);
  assert.match(catalogue, /"common\.open": "Open"/);
  assert.match(materials, /CatalogSheetCard/);
  assert.doesNotMatch(materials, /catalog-lockin-card/);
  assert.doesNotMatch(materials, /t\("materials\.pageCount", \{ count: item\.pageCount \}\)|materials\.editionDescription/);
  assert.match(catalogue, /"materials\.pageCount\.other": "\{count\} pages"/);
  assert.doesNotMatch(materials, /Sheet source|fileName.*attached|File-based actions/);
  assert.match(materials, /edition\.deliverable === false/);
  assert.match(materials, /if \(edition\?\.deliverable !== false\) rememberLastOpenedCatalogSheet/);
  assert.match(materials, /<ErrorPanel message=\{t\("materials\.sheetNotFoundText"\)\} \/>/);
  const sheetCard = await readFile(new URL("../src/components/learning/CatalogSheetCard.jsx", import.meta.url), "utf8");
  assert.match(sheetCard, /t\("materials\.coverPages", \{ count: sheet\.pageCount \}\)/);
  assert.doesNotMatch(sheetCard, /materials\.editionsAvailable/);
  assert.match(sheetCard, /const unavailable = sheet\.deliverable === false/);
  assert.match(sheetCard, /if \(unavailable\) \{\s*return <article/);
  assert.match(sheetCard, /data-unavailable="true"/);
  assert.match(materials, /sheets\/\$\{item\.slug\}\/workspace/);
  assert.match(materials, /returnTo: location\.pathname/);
  assert.match(materials, /rememberLastOpenedCatalogSheet\(materialSlug, sheetSlug, \{ material, sheet \}, user\?\.id\)/);
});

test("Catalog sheet exposes a Normal Mode summary, opened in the study reader", async () => {
  const materials = await readFile(new URL("../src/pages/Materials.jsx", import.meta.url), "utf8");
  const app = await Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n"));
  const workspace = await readWorkspaceSource();
  const messages = await readFile(new URL("../src/lib/i18n.js", import.meta.url), "utf8");
  assert.match(materials, /edition\.summaryPdf\?\.viewUrl/);
  assert.match(materials, /materials\.resourcesSection/);
  assert.match(materials, /materials\.summaryDescription/);
  assert.doesNotMatch(materials, /catalog-summary-card is-unavailable/);
  // The summary opens in the study reader, not in a viewer of its own.
  // Reader addresses are registered in App and rendered by the keep-alive host.
  const host = await readFile(new URL("../src/workspace/catalog/WorkspaceKeepAlive.jsx", import.meta.url), "utf8");
  assert.match(app, /sheets\/:sheetSlug\/summary" element=\{null\}/);
  assert.match(host, /sheets\/:sheetSlug\/summary" element=\{<Workspace user=\{user\} variant="summary"/);
  assert.doesNotMatch(materials, /iframe/);
  assert.doesNotMatch(materials, /CatalogSheetSummary/);
  assert.match(workspace, /const summaryMode = variant === "summary"/);
  // The summary resolves through the same document endpoint as the study PDF,
  // which is what gives it the same delivery, caching and server sync.
  assert.match(workspace, /useCatalogDocument\(\s*sheet \? materialSlug : "",[\s\S]*?summaryMode \? "summary" : "",[\s\S]*?user\?\.id \|\| ""\s*\)/);
  assert.match(messages, /"materials\.sheetSummary": "Sheet Summary"/);
  assert.match(messages, /"materials\.sheetSummary": "ملخص الشيت"/);
});

test("opened-sheet history ignores sheets that were not published by the Catalog", () => {
  const previousStorage = globalThis.localStorage;
  const data = new Map();
  const userId = "catalog-test-owner";
  const recentKey = `lock-in.materials.recent-opened-sheets.${userId}`;
  const lastKey = `lock-in.materials.last-opened-sheet.${userId}`;
  globalThis.localStorage = {
    getItem: (key) => data.get(key) || null,
    setItem: (key, value) => data.set(key, value)
  };

  try {
    assert.equal(getLastOpenedCatalogSheet(userId), null);
    assert.deepEqual(getRecentOpenedCatalogSheets(userId), []);

    // A sheet without a trusted catalogue record or runtime snapshot is not
    // remembered, so Continue study cannot offer an unresolved link.
    rememberLastOpenedCatalogSheet("microbiology", "sheet-1", null, userId);
    assert.equal(data.get(recentKey), undefined);

    // Server-published sheets carry their resolved runtime snapshot and open
    // directly in the real study workspace.
    rememberLastOpenedCatalogSheet("microbiology", "server-sheet", {
      material: { slug: "microbiology", title: "Microbiology" },
      sheet: { slug: "server-sheet", title: "Bacteria", number: 7 }
    }, userId);
    assert.equal(getLastOpenedCatalogSheet(userId)?.path, "/materials/catalog/microbiology/sheets/server-sheet/workspace");
    data.delete(recentKey);
    data.delete(lastKey);

    rememberLastOpenedCatalogSheet("human-medicine-60-biochemistry-1", "vitamin-1", null, userId);
    assert.deepEqual(getRecentOpenedCatalogSheets(userId), []);
    assert.equal(getLastOpenedCatalogSheet(userId), null);

    // Entries left over from an earlier catalogue are dropped on read.
    data.set(recentKey, JSON.stringify([
      { materialSlug: "conservative", sheetSlug: "sheet-2" },
      { materialSlug: null, sheetSlug: "sheet-1" },
      { materialSlug: "human-medicine-60-biochemistry-1", sheetSlug: "vitamin-2" }
    ]));
    assert.deepEqual(getRecentOpenedCatalogSheets(userId), []);
  } finally {
    globalThis.localStorage = previousStorage;
  }
});

test("Catalog Focus Workspace uses a compact contextual toolbar and persistent catalog bookmarks", async () => {
  const [app, layout, workspace, styles, continuousPdf, eraserSession] = await Promise.all([
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../src/components/layout/index.jsx", import.meta.url), "utf8"),
    readWorkspaceSource(),
    readFile(new URL("../src/pages/catalog-focus-workspace.css", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/catalog/ContinuousA4Pdf.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/ink/eraserSession.js", import.meta.url), "utf8")
  ]);
  assert.match(app, /path="\/materials\/catalog\/:materialSlug\/sheets\/:sheetSlug\/workspace"/);
  assert.match(layout, /location\.pathname\.endsWith\("\/workspace"\)/);
  assert.match(workspace, /focusApi\.updateLockInNote/);
  assert.match(workspace, /progressApi\.getCatalogBookmark/);
  assert.match(workspace, /progressApi\.createCatalogBookmark/);
  assert.match(workspace, /progressApi\.removeCatalogBookmark/);
  assert.match(workspace, /beginAnnotation/);
  assert.match(workspace, /beginPan/);
  assert.match(workspace, /WorkspaceAnnotation/);
  // Full screen was removed from the More menu.
  assert.doesNotMatch(workspace, /requestFullscreen/);
  assert.match(workspace, /ref=\{readerRef\}/);
  assert.match(workspace, /CONFIGURABLE_TOOLS\.has\(nextTool\)/);
  assert.match(workspace, /current === `tool:\$\{nextTool\}` \? null : `tool:\$\{nextTool\}`/);
  assert.match(workspace, /workspace-v2-tool-options/);
  assert.match(workspace, /workspace-v2-settings-popover/);
  assert.doesNotMatch(workspace, /workspace-v2-header|workspace-v2-tool-inspector|workspace-v2-mobile-panel/);
  assert.match(workspace, /ContinuousA4Pdf/);
  // Touch readers fit the stage; wide desktop readers start at the fixed reading scale.
  assert.match(workspace, /const stageWidth = stage\?\.clientWidth \|\| window\.innerWidth;/);
  assert.match(workspace, /if \(readingWidth\) return HORIZONTAL_READING_ZOOM_FLOOR;/);
  assert.match(workspace, /fitWidthZoom\(stageWidth, A4_PAGE_WIDTH, 0\)/);
  assert.doesNotMatch(workspace, /fitPageZoom/);
  assert.doesNotMatch(workspace, /Open original PDF in a new tab/);
  assert.match(workspace, /jumpToPage/);
  assert.match(workspace, /is-live-pinching/);
  // Live frames belong to one gesture and one scheduled frame. A stale
  // callback must not consume a newer pinch or its animation-frame handle.
  assert.match(workspace, /requestAnimationFrame\(\(now\) => applyLivePinchFrame\(pinchId, frameId, now\)\)/);
  assert.match(workspace, /if \(gesture\.pinchRafId !== frameId\) return;\s*gesture\.pinchRafId = null;/);
  assert.match(workspace, /!pinch\?\.active \|\| pinch\.id !== pinchId \|\| gesture\.mode !== INTERACTION_STATE\.PINCHING/);
  assert.match(workspace, /if \(gesture\.pinchRafId !== null \|\| !pinchId\) return;/);
  // Commit the legal layout, not the elastic visual overshoot. Compensation
  // is interruptible and finishes only for its own motion instance.
  assert.match(workspace, /gesture\.pinch\.currentScale = elasticZoom\.legal;/);
  assert.match(workspace, /commitPinchLegal\(\{ \.\.\.pinch, compensationAnchor, pinchId: pinch\.id \}, clampReaderZoom\(pinch\.currentScale\), visual\)/);
  assert.match(workspace, /flushSync\(\(\) => \{\s*setZoom\(finalZoom\);\s*setPinchCommitEpoch/);
  assert.match(workspace, /if \(gesture\.zoomSettle !== motion\) return;/);
  assert.match(workspace, /function cancelZoomSettle[\s\S]*?cancelAnimationFrame\(gesture\.zoomSettleRafId\);\s*gesture\.zoomSettleRafId = null;/);
  assert.match(workspace, /function interruptReaderMotion\(\) \{\s*stopReaderScrollAnimation\(\);\s*stopScrollMomentum\(\);\s*stopSpringBack\(\);\s*cancelZoomSettle\(\);/);
  assert.match(workspace, /notifyZoomSettled\(root, motion\.zoom, motion\.pinchId\)/);
  assert.match(workspace, /continuousPinchScale/);
  assert.match(workspace, /documentAnchorFromClient/);
  assert.match(workspace, /scrollForDocumentAnchor/);
  assert.doesNotMatch(workspace, /softenedZoomRatio|interpolateZoom|nearestZoom|snapZoom|zoomLevels/);
  assert.doesNotMatch(workspace, /startZoomSettle|projectedScaleTarget|estimateReleaseScaleVelocity/);
  assert.match(workspace, /setZoom\(finalZoom\)/);
  assert.match(workspace, /addEventListener\("wheel", handleNativeWheel, \{ passive: false \}\)/);
  assert.doesNotMatch(workspace, /aria-label="Zoom mode"|Distraction-free mode|workspace-v2-focus-exit/);
  assert.match(workspace, /function ToolRange/);
  // V2: the labels come from the catalogue so Arabic readers get them too.
  assert.match(workspace, /<ToolRange label=\{activeTool === "shapes" \? t\("focus\.borderWidth"\) : t\("focus\.thickness"\)\}/);
  // V2: Focus labels come from the i18n catalogue (focus.*), in English and Arabic.
  assert.match(workspace, /<ToolRange\s+label=\{t\("focus\.opacity"\)\}/);
  assert.match(workspace, /input type="range"/);
  assert.match(workspace, /function IconChoiceGroup/);
  assert.match(workspace, /PEN_PROFILE_OPTIONS.*PenLine/s);
  assert.match(workspace, /SHAPE_OPTIONS.*Triangle/s);
  assert.match(workspace, /label=\{t\("focus\.applePencilMode"\)\}/);
  assert.doesNotMatch(workspace, /workspace-v2-pen-toggle|workspace-v2-smart-ink-settings|ToolStepper/);
  assert.match(workspace, /DRAWING_TOOLS\.has\(activeTool\) \? " is-touch-drawing"/);
  assert.match(workspace, /drawingScrollLockRef/);
  assert.match(workspace, /function commitInterruptedLiveStroke/);
  assert.match(workspace, /notesRef\.current/);
  assert.match(workspace, /first\.page - second\.page/);
  assert.match(workspace, /function openNote/);
  assert.match(workspace, /function openHighlight/);
  assert.match(workspace, /jumpToPagePosition\(highlight\.page/);
  assert.match(workspace, /t\("focus\.saveToPage", \{ page \}\)/);
  assert.match(workspace, /data-workspace-tool="text"/);
  assert.match(workspace, /type: "text"/);
  assert.match(workspace, /function addTextAnnotation/);
  assert.match(workspace, /addSavedColor\(recentColors, normalized, MAX_PALETTE_COLORS, COLORS\)/);
  assert.match(workspace, /persistRecentColors\(next, \{ notify: true \}\)/);
  assert.match(workspace, /removeSavedColor\(recentColors, normalized, MAX_PALETTE_COLORS, COLORS\)/);
  assert.match(workspace, /paletteColors\.length < MAX_PALETTE_COLORS/);
  assert.match(workspace, /label=\{t\("focus\.resumeActiveStudyWhereI"\)\}/);
  assert.match(workspace, /label=\{t\("focus\.rememberZoomLevel"\)\}/);
  assert.match(workspace, /aria-label=\{t\("focus\.fitWidth"\)\}/);
  assert.match(workspace, /label=\{t\("focus\.showPageNumber"\)\}/);
  assert.match(workspace, /navigator\.wakeLock\.request\("screen"\)/);
  assert.match(workspace, /MoreHorizontal/);
  assert.doesNotMatch(workspace, /workspacePosture|Switch to Read mode/);
  assert.match(workspace, /lastWritingTool/);
  assert.match(workspace, /"materials\.normalStudy"/);
  assert.match(workspace, /"materials\.activeStudy"/);
  assert.match(workspace, /ACTIVE_DIFFICULTIES/);
  assert.match(workspace, /const managedStudyApi = useMemo\(\(\) => curriculum \? curriculumStudyApi\(curriculum\) : focusApi, \[curriculum\]\);/);
  assert.match(workspace, /managedStudyApi\.startManagedActiveStudy/);
  assert.match(workspace, /getManagedActiveStudyQuestions/);
  assert.match(workspace, /submitManagedActiveStudy/);
  assert.doesNotMatch(workspace, /ActiveStudyPlayer|<iframe/);
  assert.equal((workspace.match(/<ContinuousA4Pdf\b/g) || []).length, 1);
  assert.match(continuousPdf, /visiblePageCount/);
  assert.match(continuousPdf, /A4_PAGE_RATIO = 297 \/ 210/);
  assert.match(continuousPdf, /window\.IntersectionObserver/);
  assert.match(continuousPdf, /className="workspace-v2-a4-zoom-surface"/);
  assert.match(continuousPdf, /Math\.max\(scaledDocumentWidth, stageViewport\.width\)/);
  assert.match(continuousPdf, /Math\.max\(0, \(stageViewport\.width - scaledDocumentWidth\) \/ 2\)/);
  assert.doesNotMatch(continuousPdf, /A4_PAGE_WIDTH \* zoom \+ stageViewport\.width|stageViewport\.width \/ 2/);
  assert.match(continuousPdf, /baseDocumentHeight \* zoom \+ stageViewport\.height/);
  assert.match(continuousPdf, /className="workspace-v2-a4-live-layer"/);
  assert.match(continuousPdf, /transform: `scale\(\$\{zoom\}\)`/);
  assert.doesNotMatch(continuousPdf, /translateX\(-50%\)/);
  assert.match(continuousPdf, /width: `\$\{A4_PAGE_WIDTH\}px`,\s*height: `\$\{A4_PAGE_WIDTH \* \(entry\.kind === "virtual" \? A4_PAGE_RATIO : pageAspectRatios/);
  assert.doesNotMatch(continuousPdf, /width: `\$\{A4_PAGE_WIDTH \* zoom\}px`,\s*height: `\$\{A4_PAGE_WIDTH \* \(pageAspectRatios/);
  assert.match(continuousPdf, /MAX_A4_CANVAS_PIXELS = WORKSPACE_RENDER\.maximumCatalogCanvasPixels/);
  assert.match(continuousPdf, /catalogCanvasPixelBudget\(window\.visualViewport\?\.width \|\| window\.innerWidth/);
  assert.match(continuousPdf, /workspace:livezoomstart/);
  assert.match(continuousPdf, /renderControllerRef/);
  assert.match(continuousPdf, /controller\.generation \+= 1/);
  assert.match(continuousPdf, /pdfRenderGenerationIsCurrent\(renderController, renderGeneration, isCancelled\(\)\)/);
  assert.match(continuousPdf, /setRenderScale\(zoom\)/);
  assert.match(continuousPdf, /renderTask\?\.cancel\(\)/);
  assert.match(continuousPdf, /renderTask\.onContinue = \(continueRendering\) =>/);
  assert.match(continuousPdf, /frameId = requestAnimationFrame\(resume\)/);
  assert.match(continuousPdf, /canvasRefs = useRef\(\[null, null\]\)/);
  assert.match(continuousPdf, /nextCanvas\.classList\.add\("is-visible"\)/);
  assert.match(continuousPdf, /previousCanvas\.classList\.remove\("is-visible"\)/);
  assert.match(continuousPdf, /retiredCanvasRafRef\.current = requestAnimationFrame/);
  assert.match(continuousPdf, /previousCanvas\.width = 0/);
  assert.match(continuousPdf, /abandonedCanvas\.width = 0/);
  assert.match(continuousPdf, /key=\{entry\.key\}/);
  assert.doesNotMatch(continuousPdf, /key=\{[^}\n]*zoom/);
  assert.match(continuousPdf, /PdfRenderQueue/);
  assert.match(continuousPdf, /SCROLL_SETTLE_MS/);
  assert.match(continuousPdf, /rootMargin: isHorizontal \? "0px 160%" : "160% 0px"/);
  assert.doesNotMatch(workspace, /button type="button" disabled aria-describedby="workspace-quick-actions-status"/);
  assert.match(styles, /inset: 0/);
  assert.match(styles, /height: var\(--app-viewport-height, 100dvh\)/);
  assert.match(continuousPdf, /window\.visualViewport/);
  assert.doesNotMatch(workspace, /--workspace-viewport-height/);
  assert.doesNotMatch(workspace, /--workspace-viewport-offset-top/);
  assert.doesNotMatch(workspace, /publishViewport/);
  assert.match(workspace, /data-workspace-tool=\{id\}/);
  assert.match(continuousPdf, /width=\{0\} height=\{0\}/);
  assert.doesNotMatch(continuousPdf, /setRenderSuspension\("scroll"/);
  assert.match(continuousPdf, /renderController\.scrolling = true/);
  assert.match(continuousPdf, /renderController\.scrolling[\s\S]*requestAnimationFrame\(resume\)/);
  assert.doesNotMatch(continuousPdf, /applyPreviewScale/);
  assert.match(styles, /--safe-bottom/);
  assert.match(styles, /workspace-v2-annotation-layer\.is-interactive/);
  assert.match(styles, /workspace-v2:fullscreen/);
  assert.match(styles, /workspace-v2-body\.has-side/);
  assert.match(styles, /workspace-v2-side\.is-open/);
  assert.match(styles, /workspace-v2-tool-options/);
  assert.doesNotMatch(styles, /workspace-v2-tool-inspector|workspace-v2-mobile-panel|workspace-v2-header/);
  assert.match(styles, /workspace-v2-a4-page/);
  assert.match(styles, /\.workspace-v2-document-stage \{[^}]*overflow: auto[^}]*touch-action: none/);
  assert.match(styles, /\.workspace-v2-a4-canvas\.is-visible \{ visibility: visible; opacity: 1; \}/);
  assert.match(styles, /\.workspace-v2-document-stage\.is-writing-locked \{ touch-action: none;/);
  assert.match(styles, /\.workspace-v2-annotation-layer\.is-touch-drawing \{ touch-action: none; \}/);
  assert.doesNotMatch(styles, /\.workspace-v2-annotation-layer path \{ mix-blend-mode: multiply;/);
  assert.match(styles, /data-annotation-type="pen"\] \{ mix-blend-mode: normal;/);
  assert.match(styles, /data-annotation-type="highlighter"\] \{ mix-blend-mode: multiply;/);
  assert.match(workspace, /function preserveWorkspaceTouch/);
  assert.match(workspace, /activeTool === "hand" \|\| !canTouchDraw/);
  assert.match(workspace, /beginPan\(event, GESTURE_DIRECTION\.PENDING\)/);
  assert.match(workspace, /classifyGestureDirection\((?:horizontalPanLocked \? 0 : )?event\.clientX - pan\.x, event\.clientY - pan\.y/);
  assert.match(workspace, /allowFreePan: true/);
  assert.match(workspace, /movesHorizontally/);
  assert.match(workspace, /movesVertically/);
  assert.match(workspace, /INTERACTION_STATE\.VERTICAL_SCROLL/);
  assert.match(workspace, /INTERACTION_STATE\.HORIZONTAL_PAN/);
  assert.match(workspace, /INTERACTION_STATE\.FREE_PAN/);
  assert.match(workspace, /lockedGestureDelta\(pan\.direction/);
  assert.match(workspace, /lockedGestureVelocity\(completedPan\.direction/);
  assert.match(workspace, /gesture\.mode === INTERACTION_STATE\.PINCHING && gesture\.pinch\?\.active/);
  assert.match(workspace, /ERASER_MODE\.PRECISION/);
  assert.match(workspace, /createEraserSession/);
  assert.match(eraserSession, /eraseStrokeWithPolyline\(original, path, eraserRadius, eraserMode, idFactory, eraserScale(?:, prepared)?\)/);
  assert.match(eraserSession, /type: "replace"/);
  assert.match(workspace, /predictedStrokePoints/);
  assert.match(workspace, /stage\.scrollLeft = left\.legal/);
  assert.match(workspace, /stage\.scrollTop = top\.legal/);
  assert.match(workspace, /INTERACTION_STATE\.FREE_PAN\]\.includes\(gesture\.mode\)/);
  // Wheel and trackpad deltas both reach the reader, but only inside the same
  // bounds the touch pipeline uses, so a horizontal delta is inert at fit width.
  assert.match(workspace, /const horizontalDelta = \(shiftPansHorizontally \? event\.deltaY : event\.deltaX\) \* multiplier/);
  assert.match(workspace, /const verticalDelta = \(shiftPansHorizontally \? 0 : event\.deltaY\) \* multiplier/);
  assert.match(workspace, /if \((?:!horizontalPanLocked && )?horizontalDelta\) stage\.scrollLeft = Math\.min\(bounds\.maxScrollLeft, Math\.max\(bounds\.minScrollLeft/);
  assert.match(workspace, /if \(verticalDelta\) stage\.scrollTop = Math\.min\(bounds\.maxScrollTop, Math\.max\(bounds\.minScrollTop/);
  // Native scrolling does not promote the entire PDF to a GPU layer.
  // Elastic edge displacement owns the transform; settled motion clears it.
  assert.match(workspace, /root\.classList\.toggle\("is-live-panning", system\.pan\.active\)/);
  assert.match(workspace, /if \(pan\.active \|\| Math\.abs\(pan\.x\) > \.01 \|\| Math\.abs\(pan\.y\) > \.01\) \{[\s\S]*?root\.style\.transform = .+;\s*return;\s*\}\s*root\.style\.transform = "";/);
  assert.match(workspace, /root\?\.classList\.remove\("is-live-panning", "is-springing-back"\);\s*renderSpringTransform\(\);/);
  assert.match(workspace, /stage\.addEventListener\("touchmove", preserveWorkspaceTouch, \{ passive: false \}\)/);
  assert.match(workspace, /stage\.addEventListener\("touchend", resetEndedTouchSession/);
  assert.match(workspace, /stage\.addEventListener\("touchcancel", resetEndedTouchSession/);
  assert.match(styles, /@media \(max-width: 560px\)/);
  // The tool rail stays on one line at every width and scrolls sideways rather
  // than wrapping, so the tools never change position and the reader keeps its
  // height. The reader row still measures the toolbar instead of assuming one,
  // and the surfaces below it follow that measurement.
  assert.match(styles, /\.workspace-v2-reader \{[^}]*grid-template-rows: auto minmax\(0, 1fr\)/);
  assert.match(styles, /\.workspace-v2-toolbar \{[^}]*min-height: calc\(52px \+ var\(--safe-top, 0px\)\)/);
  assert.match(styles, /\.workspace-v2-tool-options \{[^}]*var\(--workspace-toolbar-height/);
  assert.doesNotMatch(styles, /display: contents/);
  // The rail itself is .workspace-v3-primary (the old .workspace-v2-toolbar-scroll
  // element is gone, and so are its rules).
  assert.doesNotMatch(styles, /\.workspace-v2-toolbar-scroll/);
  assert.match(styles, /\.workspace-v2-tool-list, \.workspace-v2-colors, \.workspace-v2-history \{[^}]*flex-wrap: nowrap/);
  assert.match(styles, /\.workspace-v3-primary \{[^}]*overflow-x: auto/);
  // The rail publishes how much track is hidden on each side so the fade is
  // correct in Arabic, and it brings a newly chosen tool back into view.
  assert.match(workspace, /rail\.style\.setProperty\("--workspace-fade-left"/);
  assert.match(workspace, /rail\.scrollBy\(\{ left: delta/);
  assert.match(styles, /\.workspace-v2-tool-options \{[^}]*position: absolute/);
  assert.match(styles, /@media \(max-width: 1199px\) \{[\s\S]*width: min\(280px/);
  assert.doesNotMatch(styles, /min-height: 100svh/);
});

test("a student can open every catalog sheet view, including the Sheet Summary", async () => {
  const app = await Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n"));
  // The summary page is a real route, so the guard must admit it; it used to
  // fall through and show students "Access unavailable".
  assert.match(app, /path="\/materials\/catalog\/:materialSlug\/sheets\/:sheetSlug\/summary"/);
  const student = { id: "student", roles: ["student"] };
  const base = "/materials/catalog/anatomy-1/sheets/head-and-neck";
  assert.equal(canAccessRoute(student, base), true);
  assert.equal(canAccessRoute(student, `${base}/summary`), true);
  assert.equal(canAccessRoute(student, `${base}/workspace`), true);
  // The guard stays exact: no unknown child route rides along with it.
  assert.equal(canAccessRoute(student, `${base}/summary/print`), false);
  assert.equal(canAccessRoute(student, `${base}/anything-else`), false);
  assert.equal(canAccessRoute(null, `${base}/summary`), false);
});

test("a sheet opens either edition directly and keeps resources below", async () => {
  const [app, materials, catalogue] = await Promise.all([
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../src/pages/Materials.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/i18n.js", import.meta.url), "utf8")
  ]);
  // One route set serves both editions; the slug decides which PDF is opened.
  const catalogLib = await readFile(new URL("../src/lib/materialCatalog.js", import.meta.url), "utf8");
  // One resolver, shared by the sheet page, the summary page and the workspace.
  assert.match(catalogLib, /export function resolveSheetEdition\(material, slug\)/);
  assert.match(materials, /resolveSheetEdition\(material, sheetSlug\)/);
  assert.match(materials, /function SheetEditionChooser\(/);
  const workspace = await readWorkspaceSource();
  assert.match(workspace, /resolveSheetEdition\(material, sheetSlug\)/);
  assert.doesNotMatch(workspace, /sheets\.find\(\(item\) => item\.slug === sheetSlug\)/);
  assert.match(materials, /t\(`materials\.edition\.\$\{item\.edition\}`\)/);
  assert.match(catalogue, /"materials\.edition\.university": "University Sheet"/);
  assert.match(catalogue, /"materials\.edition\.lockin": "Lock-in Sheet"/);
  // The edition chooser is the primary action; redundant Study and Practice
  // sections are gone, and supporting resources follow the editions.
  const chooserAt = materials.indexOf("<SheetEditionChooser");
  const resourcesAt = materials.indexOf('id="catalog-resources-heading"');
  assert.ok(chooserAt > 0 && chooserAt < resourcesAt);
  assert.doesNotMatch(materials, /catalog-study-heading|catalog-practice-heading/);
  assert.match(materials, /catalog-edition-open/);
  assert.match(materials, /studyMode: "normal"/);
  assert.doesNotMatch(materials, /studyMode: "active"/);
  // No second route was added for the second edition: one workspace route and
  // one summary route still serve both.
  assert.equal(app.match(/sheets\/:sheetSlug\/workspace/g).length, 1);
  assert.equal(app.match(/sheets\/:sheetSlug\/summary/g).length, 1);
});
