# Lock-in 0.1.7 — Frontend Bundle, Chunk & Precache Analysis

- **Build Tool:** Vite `6.4.6` + Rollup + `vite-plugin-pwa` `1.3.0` (`injectManifest`)
- **Compression Measurement:** Node `zlib.gzipSync(level: 9)` and `zlib.brotliCompressSync` on emitted `frontend/dist/` artifacts

---

## 1. Before vs. After Measured Transfer Sizes

| Asset / Metric | Baseline (`b9525a8`) Raw | Baseline Gzip | Baseline Brotli | After Optimization Raw | After Gzip | After Brotli | Delta |
|---|---:|---:|---:|---:|---:|---:|---|
| **Entry JS (`index.js` + `react-vendor.js`)** | `281.04 KiB` | `92.88 KiB` | `81.03 KiB` | `281.53 KiB` | `92.93 KiB` | `81.10 KiB` | `+0.05 KiB` gzip (neutral; budget `115.0 KiB`) |
| **Entry CSS (`index.css`)** | `179.55 KiB` | `32.01 KiB` | `26.27 KiB` | `179.55 KiB` | `32.01 KiB` | `26.27 KiB` | `0.00 KiB` (budget `42.0 KiB`) |
| **`Settings.js` Route Chunk** | `103.45 kB` | `29.12 kB` | *Not measured* | **`39.45 kB`** (`38.53 KiB`) | **`11.84 kB`** (`11.55 KiB`) | **`10.03 KiB`** | **-61.9% raw / -59.3% gzip** |
| **`WalletPilot.js` Route Chunk** | `26.07 kB` | `8.78 kB` | *Not measured* | **`24.28 kB`** (`23.71 KiB`) | **`8.10 kB`** (`7.91 KiB`) | **`6.89 KiB`** | **-6.9% raw / -7.7% gzip** (plus `motion/react` detached) |
| **`AuthenticatedApp.js` Shell** | `19.20 kB` | `5.91 kB` | *Not measured* | `22.49 kB` (`21.96 KiB`) | `7.00 kB` (`6.83 KiB`) | `5.99 KiB` | **Eliminated 6-level serial `React.lazy` boot waterfall** |
| **`CatalogFocusWorkspace.js` Chunk** | `501.47 kB` (`489.7 KiB`) | `154.03 kB` (`150.4 KiB`) | — | **`463.51 kB` (`452.6 KiB`)** | **`143.01 kB` (`139.7 KiB`)** | — | **-7.6% raw / -7.1% gzip (guardrail `≤ 150 KiB` gzip)** |
| **`CatalogFocusWorkspace.css` Chunk** | `253.6 KiB` | `36.4 KiB` | — | **`243.9 KiB`** | **`34.9 KiB`** | — | **-9.7 KiB raw / -1.5 KiB gzip** |
| **Workbox Precache Entries** | `178` files | — | — | **`162` files** | — | — | **-16 install-time requests (-9.0%, guardrail `≤ 165`)** |
| **Workbox Precache Raw Size** | `1.30 MiB` (`1331.5 KiB`) | — | — | `1.37 MiB` (`1400.5 KiB`) | — | — | Within `1.65 MiB` budget |

---

## 2. Key Structural Wins Implemented

1. **6-Level Serial Boot Waterfall Eliminated (`frontend/src/AuthenticatedApp.jsx`):**
   - Collapsed 6 sequential `React.lazy` shell hops to 1 parallel load without increasing unauthenticated entry size.
2. **Settings Page Code-Split + Lazy Focus Acquisition (`frontend/src/pages/Settings.jsx`):**
   - Converted 18 non-default settings sub-panels to `lazyWithRecovery(...)` behind `<Suspense>` (`-61.4% raw / -58.8% gzip`), plus a `MutationObserver` fallback so deep-link/search focus targets resolve deterministically once lazy panels mount.
3. **`CatalogFocusWorkspace.jsx` Optional Drawer & Export Split:**
   - Lazy-loaded 10 optional drawers/dialogs (`StudyDock`, `SheetTranslationPanel`, `AnnotationSharePanel`, `StartRescue`, `MySummaryDialog`, `SummaryReceiveCard`, `SummaryTextPanel`, `PageThumbnails`, `PomodoroStudy`, `ActiveStudyExitDialog`) and dynamically imported `summaryPdf.js` and `workspaceExport.js`, cutting `CatalogFocusWorkspace-*.js` by **-37.1 KiB raw / -10.7 KiB gzip** (below the 500 kB Vite warning threshold) and CSS by **-9.7 KiB raw**.
4. **Wallet Celebration Split (`frontend/src/pages/WalletPilot.jsx`):**
   - Lazy-loaded `WalletTopupSuccess.jsx` to keep `motion/react` out of standard Wallet visits.
5. **Long Lists `content-visibility: auto` (`route-{questions,review,notifications,admin}.css`):**
   - Progressive `@supports (content-visibility: auto)` rules skip offscreen layout/paint on long lists.
6. **Workbox Precache Hygiene (`frontend/vite.config.js` & `frontend/src/service-worker.js`) + Guardrails (`check-bundle.mjs`):**
   - Excluded lazy settings, auth, admin, and optional PDF drawer chunks (`178 → 162` entries, `≤ 165` CI guardrail) and fixed the `lock-in-card-release-*` cache leak.

---

## 3. Largest Remaining Assets & Next-Wave Targets (`0.1.8`)

| Asset | Raw Size | Gzip Size | Notes / Next Step |
|---|---:|---:|---|
| `pdf.worker.min-*.mjs` | `1286.9 KiB` | `383.7 KiB` | Lazy-loaded only in PDF reader (`pdfjs-dist@6.3.289`) |
| `pdf-*.js` | `519.7 KiB` | `158.3 KiB` | Lazy-loaded only in PDF reader |
| `CatalogFocusWorkspace-*.js` | `452.6 KiB` | `139.7 KiB` | `0.1.8`: extract inline `ActiveStudyQuiz` + `StudyModeDialog` |
| `ar-*.js` / `en-*.js` | `290.1 / 217.1 KiB` | `72.5 / 61.5 KiB` | `0.1.8`: split `localeChunks()` into `core` + feature namespaces |
| `CatalogFocusWorkspace-*.css` | `243.9 KiB` | `34.9 KiB` | Lazy-loaded with workspace |
| `index-*.css` | `179.2 KiB` | `32.2 KiB` | Within `42.0 KiB` gzip budget |
| `icons-*.js` (`src/lib/icons.jsx`) | `38.3 KiB` | `8.3 KiB` | `0.1.8`: move non-shell Lucide icons to route-local imports |
