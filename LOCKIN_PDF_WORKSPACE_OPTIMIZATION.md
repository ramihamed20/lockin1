# Lock-in 0.1.7 — PDF Workspace (`CatalogFocusWorkspace` & `ContinuousA4Pdf`) Optimization Report

- **Primary Targets:** `frontend/src/pages/CatalogFocusWorkspace.jsx` (`7,351` lines), `frontend/src/workspace/catalog/ContinuousA4Pdf.jsx` (`1,614` lines)
- **PDF Engine:** `pdfjs-dist@6.3.289`

---

## 1. Bundle & Resource Reduction (Measured)

| Asset | Before (`0.1.7` + PR #220) | After Rebuild | Delta | Guardrail (`check-bundle.mjs`) |
|---|---:|---:|---:|---|
| **`CatalogFocusWorkspace-*.js` (raw)** | `489.7 KiB` (`501.47 kB`) | **`452.6 KiB` (`463.51 kB`)** | **-37.1 KiB (-7.6%)** (drops below 500 kB Vite warning) | — |
| **`CatalogFocusWorkspace-*.js` (gzip)** | `150.4 KiB` (`154.03 kB`) | **`139.7 KiB` (`143.02 kB`)** | **-10.7 KiB (-7.1%)** | **`≤ 150.0 KiB` (PASS)** |
| **`CatalogFocusWorkspace-*.css` (raw)** | `253.6 KiB` | **`243.9 KiB`** | **-9.7 KiB (-3.8%)** | — |
| **`CatalogFocusWorkspace-*.css` (gzip)** | `36.4 KiB` | **`34.9 KiB`** | **-1.5 KiB (-4.1%)** | — |

---

## 2. Optional Modules Lazy-Split Out of Reader Open Path

Ten secondary drawers, dialogs, and export engines were detached from the initial `CatalogFocusWorkspace` evaluation graph without altering existing workspace behavior or state ownership:

1. **`SheetTranslationPanel`** (`../workspace/catalog/SheetTranslationPanel.jsx`) — loaded only when `translationOpen` is true.
2. **`AnnotationSharePanel`** (`../workspace/catalog/AnnotationSharePanel.jsx`) — gated on `marksOpen` and wrapped in `<Suspense fallback={null}>`, moving `17.28 kB` JS + `annotation-share.css` out of reader boot.
3. **`StartRescue`** (`../rescue/StartRescue.jsx`) — lazy-loaded only when rescue is enabled for the sheet.
4. **`MySummaryDialog`, `SummaryReceiveCard`, `SummaryTextPanel`** (`../workspace/summary/MySummary.jsx`) — loaded only when summary UI is opened.
5. **`summaryPdf.js` (`buildSummaryPdf`)** — dynamically imported (`await import(...)`) only inside `receiveSummary`; `SUMMARY_COLORS` imported directly from lightweight `summaryFormat.js`.
6. **`workspaceExport.js` (`canvasesToPdf`, `renderWorkspacePage`)** — dynamically imported only when a student triggers PDF/PNG export.
7. **`PageThumbnails`** (`../workspace/catalog/PageThumbnails.jsx`) — loaded only when `thumbsPresence.mounted`.
8. **`PomodoroStudy`** (`../components/shared/PomodoroStudy.jsx`) — loaded only during Active Study Pomodoro runs.
9. **`StudyDock`** (`../components/lock-in/StudyDock.jsx`) — loaded only for `experience_version === 2` sessions.
10. **`ActiveStudyExitDialog`** (`../components/shared/CheckpointExitDialog.jsx`) — gated on `activeExitOpen`.

All 10 newly split optional chunks were also added to Workbox `globIgnores` in `frontend/vite.config.js` (cached at runtime on first use), keeping core offline PDF reading (`CatalogFocusWorkspace`, `ContinuousA4Pdf`, `pdf-*`, `pdf.worker`) fully precached.

---

## 3. Runtime & Mobile Memory Optimizations (`ContinuousA4Pdf.jsx`)

1. **Background-Tab PDF Resource Release (`!paneActive`):**
   - Previously, when switching tabs in `WorkspaceKeepAlive`, `A4PdfCanvas` zeroed `canvas.width = 0; canvas.height = 0` but left `loadedPageRef.current` (`PDFPageProxy`) alive in memory.
   - Now calls `releasePdfPageResources(loadedPageRef.current); loadedPageRef.current = null;` immediately on tab deactivation, freeing decoded operator lists, embedded images, and font buffers on multi-tab iPad/iPhone sessions.
2. **iOS/iPadOS `disableAutoFetch: true` Preservation (PR #220):**
   - Replaced `requestAnimationFrame` fallback in `rememberOpenedPdf()` with an 8s idle delay + active-gesture guard (`gestureActiveRef.current || renderControllerRef.current.suspended`), preventing full-document `getData()` fetches on Safari/iOS while scrolling or pinching.
3. **Scroll Geometry Coalescing (PR #220):**
   - Coalesced `pageObserver` `getBoundingClientRect()` loop to 1 `requestAnimationFrame` per frame and trimmed IntersectionObserver thresholds from 9 to 4 (`[0, 0.1, 0.5, 0.9]`).
4. **Verified Existing Architecture Preserved:**
   - Dual-canvas swap (`canvasRefs.current[0/1]`), priority `PdfRenderQueue` with generation-based task cancellation, `renderBudget.js` pixel-cap scaling, `DISTANT_CANVAS_EVICTION_MS` offscreen canvas eviction, and `X-Accel-Redirect` byte-range streaming (`206 Partial Content` + `If-Range`) remain intact.

---

## 4. Next-Wave Modularization Targets (`0.1.8`)

- Extract `ActiveStudyQuiz` + `StudyModeDialog` inline components (~900 lines) from `CatalogFocusWorkspace.jsx` into dedicated lazy modules (expected additional `-40–60 KiB` raw).
- Capture real-device Safari Web Inspector & Android Chrome memory/frame-time traces during rapid 100-page scroll + Apple Pencil drawing on staging.
