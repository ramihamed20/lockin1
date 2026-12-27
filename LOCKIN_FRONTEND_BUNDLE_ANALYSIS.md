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
| **Workbox Precache Entries** | `178` files | — | — | **`158` files** | — | — | **-20 install-time requests (-11.2%)** |
| **Workbox Precache Raw Size** | `1.30 MiB` (`1331.5 KiB`) | — | — | `1.35 MiB` (`1381.9 KiB`) | — | — | Within `1.65 MiB` budget |

---

## 2. Key Structural Wins Implemented

1. **6-Level Serial Boot Waterfall Eliminated (`frontend/src/AuthenticatedApp.jsx`):**
   - Previously, `AuthenticatedApp` lazily loaded `SubscriptionSessionProvider` → `NotificationInboxProvider` → `Shell` → `RouteLoadingBoundary` → `ProtectedRoute` → `Dashboard` in a 6-hop serial chain (because React 18 does not render children while a parent suspends).
   - Statically importing those always-needed authenticated shell primitives inside the already-lazy `AuthenticatedApp.jsx` collapses cold authenticated boot from 6 sequential round-trips to 1 parallel load without increasing unauthenticated entry size.
2. **Settings Page Code-Split (`frontend/src/pages/Settings.jsx`):**
   - Converted 18 eagerly imported settings sub-panels (`AppearanceThemesSection`, `ConnectedAccountsCard`, `OfflineSettings`, `PaymentHistory`, `PasskeyManager`, `SessionList`, `DevicePushSettings`, `StudyReminderSettings`, `Feedback`, `PublicKnowledgeSettings`, etc.) to `lazyWithRecovery(...)` behind a section-level `<Suspense>`.
   - Cut `Settings.js` by **61.9% raw** (`103.45 kB` → `39.45 kB`) and **59.3% gzip** (`29.12 kB` → `11.84 kB`).
3. **Wallet Celebration Split (`frontend/src/pages/WalletPilot.jsx`):**
   - Lazy-loaded `WalletTopupSuccess.jsx` (which imports `motion` + `motion/react`), preventing celebration animation dependencies from loading on standard Wallet visits.
4. **Workbox Precache Hygiene (`frontend/vite.config.js` & `frontend/src/service-worker.js`):**
   - Deduplicated `globIgnores` and excluded newly added lazy Settings/Auth/Admin sub-panel chunks (`-20` install-time precache entries).
   - Fixed an unbounded `lock-in-card-release-*` CacheStorage leak in `service-worker.js` when `cardToken` is undefined.

---

## 3. Largest Remaining Assets & Next-Wave Targets

| Asset | Raw Size | Gzip Size | Notes / Next Step |
|---|---:|---:|---|
| `pdf.worker.min-*.mjs` | `1286.9 KiB` | `383.7 KiB` | Lazy-loaded only in PDF reader; standard `pdfjs-dist@6.3.289` worker |
| `pdf-*.js` | `519.7 KiB` | `158.3 KiB` | Lazy-loaded only in PDF reader |
| `CatalogFocusWorkspace-*.js` | `489.7 KiB` | `150.4 KiB` | Next-wave split: lazy-load `SheetTranslationPanel`, `AnnotationSharePanel`, `StartRescue`, `MySummaryDialog`, `summaryPdf.js` |
| `ar-*.js` / `en-*.js` | `290.1 / 217.1 KiB` | `72.5 / 61.5 KiB` | Locale dictionaries (only active locale fetched); future split by admin vs student namespaces |
| `CatalogFocusWorkspace-*.css` | `253.6 KiB` | `36.4 KiB` | Lazy-loaded with workspace |
| `index-*.css` | `179.6 KiB` | `32.2 KiB` | Further migrate remaining route-specific selectors out of `styles.css` / `responsive.css` |
| `icons-*.js` (`src/lib/icons.jsx`) | `38.3 KiB` | `8.3 KiB` | Static 98-icon lookup barrel; split non-shell icons to direct route-local `lucide-react` imports |
