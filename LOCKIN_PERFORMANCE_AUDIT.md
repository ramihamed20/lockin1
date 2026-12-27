# Lock-in 0.1.7 — Comprehensive Performance Audit & Architecture Optimization Report

- **Target Branch:** `0.1.7` (Base HEAD `b9525a8`, Feature Branch `perf/0.1.7-deep-performance-optimization`)
- **Audit Scope:** Full repository (Django/DRF backend, PostgreSQL ORM & indexing, React/Vite frontend, PDF.js reader, PWA/Workbox, ManagedFile storage & delivery, Nginx edge, Docker Compose infrastructure)
- **Prior Merged Work Respected (Not Duplicated):** PRs `#188`, `#195`, `#196`, `#200`, `#201`, `#202`, `#203`, `#207`, `#209`, `#211`, `#213`

---

## 1. Executive Summary

Lock-in `0.1.7` already had substantial optimization coverage from earlier waves (route-split CSS, lazy `AuthenticatedApp`, PDF byte-range streaming, WebP companions, `X-Accel-Redirect` plumbing, query budgets on search/notifications/lock-in, and async written AI grading). However, a full-stack audit against `b9525a8` (including recent PRs `#216`–`#218`) uncovered **critical remaining bottlenecks across every layer**:

| Priority | Bottleneck | Layer | Status |
|---|---|---|---|
| **P0** | Unmemoized `entitlement_decision()` firing 4–7 redundant DB queries per protected request | Backend / DB | **Fixed** |
| **P0** | `request.user` loaded without `select_related("cohort__program")` (+2 queries on every authenticated request) | Backend / Auth | **Fixed** |
| **P0** | Severe N+1 (150–200 queries/batch) inside `select_for_update()` lock in `sync_annotations` | Backend / Focus | **Fixed** |
| **P0** | 7–8× N+1 per item (105–120 queries/bundle) in `get_personal_bundle()` | Backend / Intelligence | **Fixed** |
| **P0** | 6-level serial `React.lazy` boot waterfall inside `AuthenticatedApp.jsx` | Frontend / Boot | **Fixed** |
| **P0** | `PwaLifecycleProvider` `warmLoadedAssets()` unbounded `fetch().arrayBuffer()` storm on boot/SW changes | Frontend / PWA | **Fixed** |
| **P0** | `LearningMemory.jsx` firing 4 parallel uncancelled API calls on every keystroke | Frontend / Network | **Fixed** |
| **P0** | `rememberOpenedPdf()` using `requestAnimationFrame` fallback on iOS/iPadOS Safari, defeating `disableAutoFetch: true` | PDF Reader / Mobile | **Fixed** |
| **P0** | `FILES_X_ACCEL_REDIRECT_ENABLED` not wired in `compose.production.yaml` (warm object-cache still held Gunicorn threads) | Infra / Delivery | **Fixed** |
| **P1** | `Settings.jsx` (PR `#218`) eagerly bundling all 18 sub-panels (`103.45 kB` raw / `29.12 kB` gzip) | Frontend / Bundle | **Fixed (-61.9% raw / -59.3% gzip)** |
| **P1** | `ContinuousA4Pdf.jsx` 9-threshold `pageObserver` running synchronous `getBoundingClientRect()` loop ~18×/page | PDF Reader / Mobile | **Fixed (rAF-coalesced, 4 thresholds)** |
| **P1** | `create_managed_file()` holding `@transaction.atomic` open during SHA-256, PDF/video probing, and S3 upload | Backend / Storage | **Fixed** |
| **P1** | Immutable UUID-keyed `AVATAR` and `PRACTICE_IMAGE` delivered with `private, no-store` and no `ETag` | Backend / Delivery | **Fixed (`ETag` + `304` + `max-age=86400`)** |
| **P1** | `NotificationSummaryView` always returning full JSON despite monotonic `revision` | Backend / API | **Fixed (weak `ETag` + `304 Not Modified`)** |
| **P1** | `ConnectedAccountsView` duplicate queries + `CurrentSessionView` unconditional DB `UPDATE` on every `GET` | Backend / Accounts | **Fixed** |
| **P1** | `AdminFreeAccess` per-subject N+1 sheet query loop | Backend / Admin | **Fixed** |
| **P1** | Unmemoized `allowed_cohort_node_paths(user)` repeating 2+ queries per call | Backend / Education | **Fixed** |
| **P1** | `NotificationInboxProvider`, `WeeklyReadyToast`, and `MyGroupCard` boot-time API contention | Frontend / Network | **Fixed** |
| **P1** | `WalletPilot.jsx` eagerly importing `WalletTopupSuccess.jsx` (pulling `motion/react`) | Frontend / Bundle | **Fixed** |
| **P1** | Workbox `globIgnores` denylist drift + `service-worker.js` unbounded `lock-in-card-release-*` cache leak | Frontend / PWA | **Fixed (178 → 158 precache entries)** |
| **P1** | `operations-scheduler` polling PostgreSQL every 15s for hourly/daily jobs | Backend / Worker | **Fixed (monotonic `next_check_at` cap 300s)** |
| **P2** | `navigationCache.js` invalidation key mismatch (`studyPlanV3:` vs `study-plan:`) | Frontend / Cache | **Fixed** |
| **P2** | Unmemoized `updateThemeSettings` / `setManualTheme` props in `App.jsx` | Frontend / React | **Fixed** |

---

## 2. Intentionally Rejected Optimizations (Security & Contract Invariants)

Per Lock-in's strict security and behavioral invariants, two candidate optimizations were explicitly **rejected** after verification against the test suite:

1. **Nginx `gzip on` on `location /api/` (Rejected — BREACH Protection):**
   - Verified by `frontend/tests/pwa-icons.test.js:343` (`protected API location must not enable gzip`).
   - Compressing authenticated JSON responses that may reflect user-controlled input alongside session/CSRF secrets creates a BREACH side-channel risk. `/api/` remains uncompressed; public static/card assets retain gzip.
2. **Persistent IndexedDB Connection Pooling in `frontend/src/offline/database.js` (Rejected — Logout Erasure Safety):**
   - Verified by `frontend/tests/offline-database.test.js` and `frontend/tests/legacy-apple-compat.test.js`.
   - `offlineDatabase` deliberately closes each `IDBDatabase` handle in `finally` so `indexedDB.deleteDatabase(...)` during logout/account cleanup is never blocked by an open handle in Safari/WebKit.

---

## 3. Remaining Performance Opportunities (Next Waves / Staging-Verified)

1. **PostgreSQL Production Tuning Promotion:** `compose.production.pg-tuning-candidate.yaml` (`shared_buffers=256MB`, `effective_cache_size=512MB`, `work_mem=4MB`, `max_connections=40`, `random_page_cost=1.1`) should be benchmarked on staging with `pg_stat_statements` and promoted into `compose.production.yaml`.
2. **PostgreSQL Composite/Partial Indexes (Requires Migration + Staging `EXPLAIN ANALYZE`):**
   - `EntitlementGrant`: partial index `(user_id, ends_at) WHERE status = 'active'`
   - `AccountSecurityEvent`: `(user_id, -created_at)`
   - `AccountSession`: `(last_seen_at, expires_at)`
3. **Direct-to-R2 Presigned Multipart Uploads (>10 MB):** For large PDFs/videos on unstable mobile connections, offloading upload bytes directly to Cloudflare R2 (`STORAGE_BACKEND=s3`) with server-side quarantine + ClamAV scan eliminates the 256 MB `/tmp` tmpfs pressure and enables resumability.
4. **Heavy Chunk Splitting in `CatalogFocusWorkspace.jsx` (`501.47 kB` raw / `154.02 kB` gzip):** Lazy-loading auxiliary drawers (`SheetTranslationPanel`, `AnnotationSharePanel`, `StartRescue`, `MySummaryDialog`, dynamic `summaryPdf.js`) can further cut reader open latency.
5. **Icon Barrel Tree-Shaking (`src/lib/icons.jsx`, `38.28 kB` raw):** Splitting workspace/store/settings-only Lucide icons out of the shared 98-icon lookup object.
6. **Nginx Keepalive on 9 Public/SSR Locations:** Switching remaining `proxy_pass http://backend:8000;` blocks in `frontend/nginx/default.conf` to `http://lockin_backend` with HTTP/1.1 keepalive after staging verification.
