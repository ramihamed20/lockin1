# Lock-in — Full-Stack Optimization & Resource Efficiency 2.0

**Branch:** `perf/full-stack-optimization-2.0`  
**Base (`0.1.6` HEAD):** `d5971f74`  
**Preserved 1.0 Foundation (`perf/backend-memory-optimization`):** `ceae2514` (report: `docs/BACKEND_MEMORY_OPTIMIZATION_1_0.md`)  
**Scope:** End-to-end engineering optimization across Frontend (React/Vite/CSS/Motion), PWA/Service Worker, Focus PDF Reader, API/Network/SQL, Backend/Gunicorn/PostgreSQL, and Edge/Docker/Staging infrastructure — without removing features, degrading visual quality, changing API contracts/permissions/wallet invariants, or adding paid/external infrastructure (no Redis, Celery, or paid CDN).

---

## 1. Executive Summary & Architectural Continuity

Optimization 2.0 builds directly atop **Backend Memory Optimization 1.0** (`ceae2514`, itself directly atop `0.1.6` at `d5971f74`). All 1.0 gains (pre-fork URLConf + `gc.freeze()`, WeasyPrint subprocess isolation + `fcntl.flock`, lazy `pypdf`/`drf_spectacular`, `2w × 8t` Gunicorn tuning, glibc `MALLOC_ARENA_MAX=2` / `malloc_trim(0)`, and `<= 1024 MiB` staging limits) were preserved and re-verified on this branch.

### Headline Verified Improvements (Lab & Isolated Docker, Identical Conditions)

| Surface | Metric | Baseline (`ceae2514` / `0.1.6`) | Optimized 2.0 | Delta |
|---|---|---:|---:|---:|
| **Mobile Cold Boot (Slow 1.6 Mbps / 150ms RTT / 4× CPU)** | Dashboard Ready (`readyMs`) | `9,019 ms` | **`6,478 ms`** | **`-28.2%`** |
| **Mobile Cold Boot (Slow)** | LCP (`lcpMs`) | `5,376 ms` | **`4,644 ms`** | **`-13.6%`** |
| **Mobile Cold Boot (Slow)** | HTTP Requests / Wire Bytes | `142` / `703.7 KiB` | **`97` / `522.0 KiB`** | **`-31.7%` / `-25.8%`** |
| **PWA Service Worker** | Workbox Precache Manifest | `214 entries` (`2,594.2 KiB`) | **`66 entries` (`1,875.8 KiB`)** | **`-69.2%` / `-27.7%`** |
| **PWA Service Worker** | Install Time / Cache Storage | `9,874 ms` / `3,388.9 KiB` | **`7,364 ms` / `2,622.2 KiB`** | **`-25.4%` / `-22.6%`** |
| **PWA Warm Reload (Slow)** | Warm Ready / Warm Requests | `4,048 ms` / `149` | **`3,540 ms` / `97`** | **`-12.5%` / `-34.9%`** |
| **PDF Reader (Mobile Slow, 41p)** | First Page Paint | `17,809 ms` | **`14,887 ms`** | **`-16.4%`** |
| **PDF Reader (Mobile Slow, 41p)** | Peak / Settled Canvas GPU Proxy | `73.94` / `80.67 MiB` | **`40.33` / `33.61 MiB`** | **`-45.5%` / `-58.3%`** |
| **PDF Reader (Mobile Slow, 41p)** | Main-Thread TBT | `6,265 ms` | **`2,261 ms`** | **`-63.9%`** |
| **PDF Reader (Desktop, 41p)** | First Page Paint / TBT / Settled Canvas | `2,429 ms` / `805 ms` / `107.54 MiB` | **`1,773 ms` / `54 ms` / `59.74 MiB`** | **`-27.0%` / `-93.3%` / `-44.4%`** |
| **Media & Build Artifacts** | Companion Art (`boy` + `girl`) | `1,454.6 KiB` (PNG) | **`179.3 KiB` (WebP)** | **`-87.7%`** |
| **Backend SQL (PG 18.4)** | `GET /api/v1/learning/dashboard` | `8` queries (`49.93 ms`) | **`7` queries (`36.46 ms`)** | **`-12.5%` Q / `-27.0%` ms** |
| **Backend SQL (PG 18.4)** | `GET /api/v1/subscriptions/current` | `12` queries (`37.14 ms`) | **`10` queries (`35.24 ms`)** | **`-16.7%` Q** |
| **Backend RAM (Docker cgroup v2)** | `2w × 8t` c=12 Settled / Peak | `546.0` / `547.0 MiB` (`0.1.6` 3w×8t) | **`256.2` / `257.4 MiB`** | **`-53.1%` / `-52.9%`** |

---

## 2. Root-Cause Findings (Evidence-Driven)

1. **Cold-Boot Prefetch Storm (`frontend/src/App.jsx`)**:
   - After authentication, `App.jsx` unconditionally prefetched 8 entire route trees (`Dashboard`, `Questions`, `Review`, `Progress`, `Notifications`, `Settings`, `Subscription`, `Store`) plus an eager `loadMaterialsPage()` inside `requestIdleCallback` regardless of network speed, `Save-Data`, or device memory.
   - Impact on a 1.6 Mbps / 150 ms RTT mobile connection: **142 HTTP requests (`703.7 KiB`)** on cold Dashboard load, starving both Dashboard readiness (`9.0 s`) and initial PDF reader load (`17.8 s`, `156` requests, `1,095 KiB`).
2. **Workbox Precache Bloat (`frontend/vite.config.js` & `PwaLifecycleProvider.jsx`)**:
   - `globPatterns` included all `assets/*.{js,css}` and relied on a stale blacklist (`globIgnores`), leaking **Admin 3.0** (`WalletAdminPilot`, `FreeAccessManagement`, `DecisionEngineAdmin`, `adminControl`) and 150+ secondary chunks into every student's Workbox precache (`214 entries / 2.53 MiB`).
   - `warmLoadedAssets` buffered every warmed response via `res.arrayBuffer()` eagerly on page mount instead of cancelling the stream during idle time.
3. **Mobile PDF Reader Canvas & Bundle Retention (`ContinuousA4Pdf.jsx`, `CatalogFocusWorkspace.jsx`, `config.js`)**:
   - `IntersectionObserver` used `rootMargin: 160%` and `catalogOverscanPages = 3` even on compact phones (`<= 600 px` coarse pointer), with `4,000 ms` canvas eviction delay and without releasing PDF.js internal page caches (`releasePdfPageResources(pdfPage)`) after base canvas paint.
   - Result: `11–12` full-resolution decoded canvases (`80.67 MiB` GPU backing store proxy) stayed pinned on a phone (`107.54 MiB` on desktop), and `CatalogFocusWorkspace` eagerly bundled 8 optional modals/panels (`StudyDock`, `SheetTranslationPanel`, `AnnotationSharePanel`, `StartRescue`, `PageThumbnails`, `PomodoroStudy`, `ActiveStudyQuiz`, `ZoomWindow`) plus `workspaceExport.js` (`464.8 KiB` raw / `140.9 KiB` gzip).
4. **Unoptimized Companion Artwork & Non-Composited Mobile Animations**:
   - `frontend/src/assets/study-companion/{boy,girl}.png` totaled `1,454.6 KiB` (`722.1 + 732.5 KiB`) while identical-resolution lossless/high-quality WebP (`1254×1254 RGBA`) is `179.3 KiB` (`-87.7%`).
   - `.drawer-backdrop` animated `backdrop-filter` across frames on mobile GPUs; CSS animations kept ticking while the browser tab was hidden; `MotionProvider` and `NotificationInboxProvider` passed un-memoized context value objects; `offline/lease.js` re-imported the Ed25519 `CryptoKey` and re-verified immutable signatures on every read.
5. **Backend SQL Redundancies & Biweekly PDF Lock Hardening**:
   - `learning_dashboard_summary` always queried `Bookmark` even when `next_progress` was already found, and invoked `published_learning_objects()` (which prefetched `assets__managed_file`) just to read 3 scalar columns for `recent_content`.
   - `CurrentSubscriptionView` + `SubscriptionSerializer` re-evaluated `is_subscription_exempt()` and `free_access_ends_at()` multiple times per request and omitted `account__primary_user` / `transitions` eager loading.
   - `apps/biweekly/pdf.py` blocked indefinitely on `fcntl.flock(..., LOCK_EX)` and used `subprocess.run` without process-group termination, risking worker thread starvation past `GUNICORN_TIMEOUT_SECONDS=60` if a WeasyPrint child stalled.
6. **Edge HTML Compression & Single-Container Parity**:
   - `frontend/nginx/default.conf`, `deploy/staging/nginx.conf`, and `deploy/container-host/nginx.conf.template` compressed `location = /index.html` and `/assets/`, but served `location = /`, `location = /home/`, and `location = /en/home/` uncompressed.
   - Root single-container `Dockerfile` lacked `MALLOC_ARENA_MAX=2` and `MALLOC_TRIM_THRESHOLD_=131072` from `backend/Dockerfile`, and `frontend/nginx/nginx.conf` lacked `open_file_cache`.

---

## 3. Implemented Changes by Axis (Atomic Local Commits)

| Commit | Axis | Key Files | Verified Summary |
|---|---|---|---|
| `ceae2514` | Backend 1.0 (preserved) | `backend/config/gunicorn.py`, `backend/Dockerfile`, `apps/biweekly/pdf*.py`, `apps/content/*`, `compose.*.yaml`, `scripts/staging/*` | Preserved all 1.0 memory, CoW, allocator, WeasyPrint isolation, and staging budget wins. |
| `fd49e23a` | `perf(frontend)` | `frontend/src/App.jsx`, `frontend/src/lib/routePrefetch.js`, `frontend/src/components/ui/interactive.jsx`, `frontend/src/assets/study-companion/{boy,girl}.webp`, `CompanionCharacter.jsx`, `MotionProvider.jsx`, `NotificationInboxProvider.jsx`, `offline/lease.js`, `styles/{route-shell,motion}.css`, `main.jsx` | Replaced cold-boot prefetch storm with connection-aware intent prefetch; converted companion PNGs to WebP (`-87.7%`); memoized context values; cached verified Ed25519 key/claims; removed `backdrop-filter` transition; paused CSS animations in hidden tabs. |
| `5e39a459` | `perf(pwa)` | `frontend/vite.config.js`, `frontend/src/pwa/PwaLifecycleProvider.jsx` | Shell-only Workbox `manifestTransforms` allowlist (`214 → 66` precache entries, `2.53 → 1.83 MiB`); idle deduplicated `warmLoadedAssets` with stream cancel (`res.body?.cancel?.()`). Preserved offline-first QR Card & private API exclusions. |
| `303c8ec0` | `perf(reader)` | `frontend/src/workspace/config.js`, `frontend/src/workspace/catalog/{renderBudget,ContinuousA4Pdf}.jsx`, `frontend/src/pages/CatalogFocusWorkspace.jsx` | Added mobile/split `90%` `observerMargin`, `compactPhone` overscan cap (`1`), tighter canvas eviction (`1800ms / 500ms`), immediate `releasePdfPageResources(pdfPage)` after paint, lazy-split 8 optional workspace panels + dynamic export import (`CatalogFocusWorkspace` JS `-11.3%` gzip, CSS `-11.1%` gzip). |
| `5ce0783a` & `4b4db40c` | `perf(api)` + `fix(api)` | `frontend/src/api/{client,progress,learning}.js`, `backend/apps/progress/selectors.py`, `backend/apps/subscriptions/{selectors,serializers,views}.py`, `backend/apps/entitlements/free_access_policy.py`, `backend/apps/biweekly/{pdf,views}.py` | Strictly **opt-in** (`dedupe: true`) in-flight JSON `GET` coalescing with `structuredClone`, per-caller `AbortSignal` isolation, zero post-settlement caching, automatic clear on writes/session switches/401 (fail-closed for auth, offline leases, wallet, streak); trimmed `learning_dashboard` (`8→7` SQL) and `subscriptions_current` (`12→10` SQL); added bounded `LOCK_NB` timeout (`503 Retry-After: 5`) and process-group `SIGKILL` cleanup in Biweekly PDF rendering. |
| `243781a9` | `perf(infra)` | `Dockerfile`, `frontend/nginx/{nginx,default}.conf`, `deploy/staging/nginx.conf`, `deploy/container-host/nginx.conf.template` | Added static HTML gzip on `/`, `/home/`, `/en/home/` (keeping `/api/` and `location /` strictly uncompressed for BREACH defense), added `open_file_cache` in `nginx.conf`, aligned glibc allocator env vars in root `Dockerfile`. |
| `f636d36f` & `4a200937` | `test(perf)` | `frontend/tests/perf-optimizations-2-0.test.js`, `frontend/tests/materials-catalog.test.js`, `frontend/scripts/check-bundle.mjs`, `backend/platform_core/tests/test_memory_optimizations.py`, `bench/bench_frontend_lab.mjs`, `bench/bench_backend_queries.py` | Added unit/DB regression tests for all 2.0 optimizations, tightened `check-bundle.mjs` Workbox precache cap from `2.75 MiB → 2.10 MiB`, added reproducible lab and SQL benchmark harnesses. |

---

## 4. Guardrails & Invariants Preserved

- **Security & Auth**: Zero caching of authenticated JSON responses; opt-in GET coalescing defaults to **off** for `/auth/*`, `/offline/lease/`, `/wallet/*`, and `/payments/*`; `gzip on;` remains strictly prohibited on `/api/` and `location /` fallback; staging Mailpit `/__mail/` remains Basic-Auth protected with password-free staging entry.
- **Financial & Subscription Integrity**: No wallet ledger, idempotency, entitlement authority, or inactive-user checks altered; `free_access_ends_at` and `is_subscription_exempt` semantics preserved identically.
- **Zero Schema Migrations**: `manage.py makemigrations --check --dry-run` reports `No changes detected`. Rollback is purely image/code revert with zero DB rollback risk.
- **No Paid or External Dependencies Added**: Zero new npm or PyPI packages; zero Redis, Celery, or paid CDN added.
- **Visual Identity & UX**: All animations, themes, offline QR Card, PDF annotations, Active Study, and Study Companion artwork remain intact (`boy.webp`/`girl.webp` retain full `1254×1254 RGBA` resolution).

---

## 5. Remaining Bottlenecks & Next-Phase Opportunities

1. **`pdf.worker.min.mjs` (`383.5 KiB` gzip) and `pdf.js` (`161.0 KiB` gzip)**: Dominates cold PDF reader wire transfer (`544.5 KiB` gzip combined). Already isolated behind dynamic import and cached by Workbox/browser immutable cache (`max-age=31536000, immutable`). Further reduction would require upstream PDF.js build customization or removing PDF features (explicitly out of scope).
2. **Entry CSS (`244.0 KiB` raw / `43.5 KiB` gzip) and Entry JS (`312.9 KiB` raw / `101.7 KiB` gzip)**: Within configured budgets (`260 / 320 KiB` raw, `55 / 115 KiB` gzip), though splitting route-specific CSS out of global stylesheets and lazy-loading non-critical shell popovers could trim another ~10–15 KiB gzip in a future phase.
3. **Cold `mobile_cold_slow` Request Count (`97`, down from `142`)**: Driven by Vite's granular shared Rollup chunks for `Shell` (`13` imports) + `Dashboard` (`17` imports) + `16` independent Dashboard API reads. Over HTTP/2 (production TLS edge), multiplexing reduces per-request RTT penalty significantly compared to local HTTP/1.1 lab `serve-dist.mjs`; future consolidation of tiny `< 2 KiB` shared JS chunks or a BFF dashboard summary endpoint could further cut round-trips.
4. **Sequential `GET /api/v1/progression/streak` on Dashboard Boot**: Fired once by `Shell` and once by `Dashboard` after lazy chunk load (~1s later, non-overlapping). Unifying via a shared React context (`StreakProvider`) is a clean future follow-up.
5. **Real-Device & Extended Soak Verification**: Lab Chromium (`Pixel 5` emulation + `4×` CPU + `1.6 Mbps / 150 ms RTT`) and a `3,220`-request (`151 s`) Docker cgroup soak test passed cleanly, but **real physical iOS Safari / low-end Android testing** and a **60–120 minute staging endurance soak** must still be completed on Staging before Production promotion (see `docs/performance/STAGING_VALIDATION_2_0.md`).
