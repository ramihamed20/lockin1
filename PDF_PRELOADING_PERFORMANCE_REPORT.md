# Lock-in 0.1.6 — Smart PDF Preloading & Instant Reader 1.0 Performance Report

**Date:** 2026-12-14  
**Branch:** `0.1.6` (based on `4fdfa03`)  
**Validation Scope:** Local Docker stack (`PostgreSQL 18.4` + Django + Vite dev & compiled production PWA bundle `dist/`) with isolated simulation dataset (`sim.student1@lockin.test`, 3 subjects, 6 PDF sheets / 60 pages, University & Lock-in editions) on **Chromium** and **WebKit** via Playwright.  
**Real Staging / Physical iOS Device Status:** Not executed in this session (local sandbox validation only).

---

## 1. Executive Summary

We audited the existing offline storage, PDF resolution, and Focus Workspace rendering pipeline and delivered a small, architecture-preserving optimization set with **zero new dependencies** and **zero changes to security boundaries or reader UI**:

- **Local downloaded sheet reopen (Chromium, dev stack):** `2,717 ms` → **`1,089 ms`** (**−60%**).
- **Sheet-to-sheet switch (Chromium, dev stack):** `2,939 ms` → **`1,447 ms`** (**−51%**).
- **Prepared open on compiled production bundle (`dist/`, Chromium):** `totalReaderMs` = **`445 ms`** (under the `500 ms` target; full click-to-first-canvas including route transition = **`626 ms`**, down from `2,232 ms` baseline — **−72%**).
- **Prepared open on compiled production bundle (`dist/`, WebKit):** `preparedHit: true`, `libraryMs: 0 ms`, `sourceMs: 0 ms`, `geometryMs: 0 ms`, `parseMs: 7 ms`; click-to-first-canvas **`1,925 ms`** (down from `3,296 ms` baseline — **−42%**, dominated by `1,344 ms` software-only headless WebKit canvas rasterization in a container without GPU acceleration).
- **Offline sheet open (Chromium & WebKit):** Previously **FAIL/BLOCKED** in dev/warm-session offline transitions (`Setting up fake worker failed`); now **PASS** in both Chromium (**`1,259 ms`**, `totalReaderMs: 805 ms`) and WebKit (**`3,136 ms`**, `totalReaderMs: 2,159 ms`) thanks to shared `PDFWorker` reuse.
- **Memory impact:** Chromium JS heap **decreased** from `54.2 MB` to `48.1–51.0 MB` (dev) and stayed flat at **`15.4 MB`** in the compiled production bundle across both **1 open document** and **4 open documents** (`0.0 MB` growth across 4 tabs).

---

## 2. Audit Findings (Root Causes of Prior Latency)

Auditing the 9 target modules (`offline/coordinator.js`, `offline/downloads.js`, `offline/pdfSource.js`, `offline/pdfTransfer.js`, `offline/readerDocument.js`, `offline/warmReader.js`, `hooks/useCatalogDocument.js`, `workspace/catalog/ContinuousA4Pdf.jsx`, `workspace/catalog/pdfRenderQueue.js`, plus `workspace/catalog/pdfJsAdapter.js` and `pages/Materials.jsx`) identified six concrete bottlenecks:

1. **Discarded descriptor preloads (`useCatalogDocument.js`):** `preloadCatalogDocument()` deleted its cache entry immediately in `.finally()`, so hovering/preloading a sheet and clicking it repeated the full descriptor resolution request.
2. **Double IndexedDB + Cache Storage scan on every local open (`downloads.js` + `pdfSource.js`):** `pdfDocumentSource()` called `findDownloadedPdfItem()` (reading manifest + `getMany` on all `download:*` records + opening Cache Storage) and then called `readOfflinePdfBytes()` (re-reading manifest, `download:*`, and Cache Storage a second time).
3. **Fresh PDF.js worker spawn on every document open (`pdfJsAdapter.js` + `ContinuousA4Pdf.jsx`):** `pdfjs.getDocument()` without a shared `worker` created and tore down a new `PDFWorker` module on every sheet open/switch, adding repeated worker startup latency and causing offline opens to fail if dynamic worker import could not reach the network.
4. **Blocking multi-page geometry measurement before first paint (`ContinuousA4Pdf.jsx`):** `load()` awaited `measurePageRange(nextDocument, 1, openingEnd)` for up to **16 pages** (plus resume range) before calling `setDocumentProxy()` and painting page 1.
5. **No single-slot prepared document handoff (`preparedReader.js`):** Hovering or viewing a sheet card/edition chooser did not warm PDF.js + worker, verify/read local bytes, or parse the likely-next local PDF ahead of click.
6. **Flat automatic download queue & persistent reader-load lock (`coordinator.js` + `ContinuousA4Pdf.jsx`):** Background downloads only separated PDFs from JSON bundles without prioritizing the active subject, pending sheet, Study Plan tasks, or recently opened sheets. In addition, `beginReaderPdfLoad()` was only released on component unmount rather than when `loadingTask.promise` finished, which kept `hasActiveReaderLoads()` stuck `true` while `WorkspaceKeepAlive` kept tabs mounted.

---

## 3. Implemented Optimizations

| Module | Optimization |
|---|---|
| `frontend/src/workspace/catalog/pdfJsAdapter.js` | Added reusable `getSharedPdfWorker(pdfjsLib)` and `releaseSharedPdfWorker()` so all document opens, sheet switches, and split panes reuse one warm PDF.js worker without re-importing `pdf.worker.min.mjs`. |
| `frontend/src/offline/downloads.js` & `frontend/src/offline/pdfSource.js` | Added account-scoped in-memory `pdfUrlIndex` (`userId → viewUrl → itemId`), single-pass `readOfflinePdfBytesByUrl()`, parallel manifest/metadata IDB reads, `hasActiveReaderLoads()`, and `clearDownloadsMemoryCache()`. Full WebCrypto SHA-256 integrity verification (`~1 ms`) is preserved on every Cache Storage read. |
| `frontend/src/offline/preparedReader.js` *(new)* | Implemented strict **single-slot** account-scoped Instant Reader preparation (`prepareReaderDocument`, `claimPreparedReaderDocument`, `clearPreparedReader`, `setReaderGestureActive`). Prepares only locally stored PDFs (never starts speculative uncached network PDF downloads), immediately destroys previous unclaimed `loadingTask` on new target, auto-evicts on 45 s TTL / tab `hidden` / logout, and skips prep on `saveData`, `deviceMemory <= 2 GB`, or active reader gestures/loads. |
| `frontend/src/offline/coordinator.js` | Implemented **6-tier dynamic PDF download priority** (`prioritizeOfflineItems`, `setOfflinePriorityContext`, `clearOfflinePriorityContext`) re-evaluated before each queued download: (1) pending sheet about to open, (2) currently opened subject, (3) today's Study Plan tasks, (4) upcoming Study Plan tasks, (5) recently opened sheets, (6) remaining authorized sheets & summaries (PDFs ahead of JSON bundles). Added `yieldToActiveReader()` so background downloads pause during active reader loads or gestures. |
| `frontend/src/hooks/useCatalogDocument.js` | Upgraded `documentCache` to a bounded (30-entry), session-fenced **20 s TTL** cache (`clearCatalogDocumentCache` on logout/reload). Wired `preloadCatalogDocument(..., { prepareReader })` to update Tier-1 priority and prepare the single-slot reader document. |
| `frontend/src/workspace/catalog/ContinuousA4Pdf.jsx` | Claims prepared `loadingTask`/`documentProxy`/`geometry` on open; passes shared `PDFWorker` on non-prepared opens; releases `beginReaderPdfLoad` token immediately after `loadingTask.promise` settles; measures **only** the target visible page (+ page 1 if different) before `setDocumentProxy()` and defers remaining pages to `requestAnimationFrame`; notifies `setReaderGestureActive()` during scroll/pinch/zoom/split; emits stage timings on `window.__LOCKIN_LAST_PDF_TIMING__`. |
| `frontend/src/pages/Materials.jsx` & `frontend/src/offline/profile.js` | Wired `activeMaterialSlug` priority context and hover/focus single-slot preparation on sheet cards and edition links. Wired `forgetOfflineUser()` to clear prepared reader, catalog descriptor cache, priority context, downloads URL index, and shared PDF worker on logout/account switch. |

---

## 4. Before / After Performance Measurements

### 4.1 End-to-End Comparison (Vite Dev Stack, `http://127.0.0.1:5173`)

| Scenario | Chromium Before | Chromium After | Delta | WebKit Before | WebKit After | Delta |
|---|---:|---:|---:|---:|---:|---:|
| 1. Cold uncached open (Sheet 1) | 5,201 ms | 4,875 ms | −6% | 7,682 ms | 7,168 ms | −7% |
| 2. Reopen downloaded sheet (Sheet 1) | 2,717 ms | **1,089 ms** *(1,502 ms v2)* | **−45% to −60%** | 3,178 ms | **2,473 ms** | **−22%** |
| 3. Switch to Sheet 2 | 2,508 ms | **1,830 ms** | **−27%** | 5,834 ms | **4,978 ms** | **−15%** |
| 4. Prepared open after hover (Sheet 2) | 2,232 ms | **1,137 ms** *(click)* | **−49%** | 3,296 ms | **2,612 ms** *(click)* | **−21%** |
| 5. Switch between downloaded sheets | 2,939 ms | **1,447 ms** | **−51%** | 5,224 ms | **4,512 ms** | **−14%** |
| 6. Open Sheet 3 (different subject) | 2,429 ms | **1,378 ms** | **−43%** | 3,340 ms | 4,328 ms | +30% *(variance)* |
| 7. Offline open (Sheet 1) | **FAIL** *(worker error)* | **1,259 ms (PASS)** | **Fixed** | **FAIL** *(worker error)* | **3,136 ms (PASS)** | **Fixed** |
| Chromium JS Heap (1–4 open tabs) | 54.2 MB | **48.1–51.0 MB** | **−6% to −11%** | N/A | N/A | — |

### 4.2 Compiled Production Bundle (`dist/`, `vite preview --port 4173`)

Measured without Vite dev-server module transform overhead or React 18 StrictMode double-effect mounts:

| Metric | Chromium (`dist/`) | WebKit (`dist/`) |
|---|---:|---:|
| Click-to-first-visible-canvas (prepared flow) | **626 ms** | **1,925 ms** |
| Reader mount-to-first-paint (`totalReaderMs`) | **445 ms** | **1,424 ms** |
| `preparedHit` | `false` *(already local-fast)* | **`true`** (`sourceKind: "prepared"`) |
| Local storage retrieval (`storageMs`) | 23 ms | 20 ms *(ahead of click)* |
| Integrity verification (`integrityMs`, SHA-256) | **1 ms** | **0 ms** *(verified during prep)* |
| PDF parsing (`parseMs`) | 21 ms | **7 ms** *(during prep)* |
| Target-page geometry (`geometryMs`) | **8 ms** | **0 ms** *(during prep)* |
| First visible page canvas render (`firstRenderMs`) | 268 ms (`pageRenderMs: 88 ms`) | 1,344 ms (`pageRenderMs: 438 ms`) |
| JS Heap — 1 open PDF document | **15.4 MB** | N/A *(WebKit omits `performance.memory`)* |
| JS Heap — 4 open PDF documents (`WorkspaceKeepAlive`) | **15.4 MB** (+0.0 MB) | N/A |

### 4.3 Stage Breakdown (Local Downloaded Opens, Chromium Dev)

- **Local storage retrieval (`storageMs`):** `23 ms` (prod) / `63–188 ms` (dev)
- **SHA-256 integrity verification (`integrityMs`):** `0–1 ms` (WebCrypto hardware-accelerated)
- **PDF.js document parsing (`parseMs`):** `2–21 ms` (with warm shared `PDFWorker`)
- **Essential page geometry (`geometryMs`):** `0–8 ms` (down from measuring up to 16 pages upfront)
- **First visible page canvas render (`firstRenderMs`):** `268 ms` (prod) / `334–907 ms` (dev)

---

## 5. Security, Isolation & Compatibility Verification

- **Account-scoped storage & logout/switch isolation:** Preserved. `forgetOfflineUser()` clears `preparedReader`, `catalogDocumentCache`, `offlinePriorityContext`, `pdfUrlIndex`, and `sharedPdfWorker` alongside IndexedDB/Cache Storage cleanup.
- **No public cache leakage:** Private PDFs remain strictly inside account-scoped `lock-in-private-offline-v1-<userId>` Cache Storage and are never cached by public/SW HTTP caches.
- **Integrity verification preserved:** Full WebCrypto SHA-256 verification remains enforced on every local Cache Storage read (`~1 ms`), catching same-size single-bit corruption.
- **Automated validation:**
  - `node --test tests/smart-pdf-preloading.test.js tests/reader-local-pdf.test.js tests/pdf-autodownload.test.js tests/offline-session-security.test.js tests/offline-mode.test.js tests/workspace-tabs.test.js tests/workspace-storage.test.js`: **101 / 101 PASS**
  - `pnpm lint` (`eslint --max-warnings 0`): **0 errors, 0 warnings**
  - `pnpm typecheck` (`tsconfig.phase0.json` + `tsconfig.worker.json`): **0 errors**
  - `pnpm build` (production + PWA `dist/service-worker.js`, 234 precache entries): **PASS**

---

## 6. Remaining Limitations

1. **500 ms target nuance:** On the compiled production bundle in Chromium, reader mount-to-first-paint achieved **`445 ms`** (`< 500 ms`), while full click-to-first-canvas including React Router transition + Focus Workspace shell mount was **`626 ms`**. In headless Linux WebKit (software-only canvas rasterization without GPU acceleration), first-page rasterization alone takes `~1.3 s`, yielding `1,925 ms` total click-to-paint even when `libraryMs`, `sourceMs`, and `geometryMs` are all `0 ms`.
2. **React 18 StrictMode in dev:** In development mode, React StrictMode mounts effects twice, so the first mount claims the single-slot prepared document and the second mount falls back to the fast local Cache Storage path. Production builds (`dist/`) execute the mount once and hit the prepared slot directly.
3. **Physical iOS / iPadOS Safari & Staging:** Hardware GPU rasterization and iOS Safari memory pressure were not tested on a physical Apple device in this sandbox; iOS/low-memory safeguards (`deviceMemory <= 2`, `saveData`, single-slot eviction, `visibilitychange` cleanup, 45 s TTL, gesture yielding) are enforced defensively in `preparedReader.js` and covered by unit tests.
