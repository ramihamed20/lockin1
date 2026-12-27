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
| **P1** | Immutable UUID-keyed `AVATAR` and `PRACTICE_IMAGE` caching policy | Backend / Delivery | **Reverted to `private, no-store` (Security Invariant preserved)** |
| **P1** | `NotificationSummaryView` always returning full JSON despite monotonic `revision` | Backend / API | **Fixed (weak `ETag` + `304 Not Modified`)** |
| **P1** | `ConnectedAccountsView` duplicate queries + `CurrentSessionView` unconditional DB `UPDATE` on every `GET` | Backend / Accounts | **Fixed** |
| **P1** | `AdminFreeAccess` per-subject N+1 sheet query loop | Backend / Admin | **Fixed** |
| **P1** | Unmemoized `allowed_cohort_node_paths(user)` repeating 2+ queries per call | Backend / Education | **Fixed (request-scoped)** |
| **P1** | `NotificationInboxProvider`, `WeeklyReadyToast`, and `MyGroupCard` boot-time API contention | Frontend / Network | **Fixed** |
| **P1** | `WalletPilot.jsx` eagerly importing `WalletTopupSuccess.jsx` (pulling `motion/react`) | Frontend / Bundle | **Fixed** |
| **P1** | Workbox `globIgnores` denylist drift + `service-worker.js` unbounded `lock-in-card-release-*` cache leak | Frontend / PWA | **Fixed (178 → 162 precache entries, `≤ 165` guardrail)** |
| **P1** | `operations-scheduler` polling PostgreSQL every 15s for hourly/daily jobs | Backend / Worker | **Fixed (monotonic `next_check_at` cap 300s)** |
| **P1** | `CatalogFocusWorkspace.jsx` eagerly bundling 10 optional drawers/dialogs + PDF export engines (`501.47 kB` raw) | PDF Reader / Bundle | **Fixed (`463.51 kB` raw / `143.01 kB` gzip; hidden-tab `PDFPageProxy` cleanup added)** |
| **P1** | PostgreSQL 18 indexes (`EntitlementGrant`, `AccountSecurityEvent`, `AccountSession`) + `LiveRankingView` / `StudyPlanV3` / `CatalogMaterialListView` ORM hotspots | Backend / DB | **Fixed & verified via PG18 `EXPLAIN (ANALYZE, BUFFERS)`** |
| **P2** | `navigationCache.js` invalidation key mismatch (`studyPlanV3:` vs `study-plan:`) | Frontend / Cache | **Fixed** |
| **P2** | Unmemoized `updateThemeSettings` / `setManualTheme` props in `App.jsx` | Frontend / React | **Fixed** |
| **P2** | Long-list offscreen layout/paint overhead (questions, review, notifications, admin tables) | Frontend / CSS | **Fixed (`@supports (content-visibility: auto)`)** |

---

## 2. Intentionally Rejected / Reverted Optimizations (Security & Contract Invariants)

Per Lock-in's strict security and behavioral invariants, three candidate optimizations were explicitly **rejected or reverted** after verification against the test suite:

1. **Nginx `gzip on` on `location /api/` (Rejected — BREACH Protection):**
   - Verified by `frontend/tests/pwa-icons.test.js:343` (`protected API location must not enable gzip`).
2. **Persistent IndexedDB Connection Pooling in `frontend/src/offline/database.js` (Rejected — Logout Erasure Safety):**
   - Verified by `frontend/tests/offline-database.test.js` and `frontend/tests/legacy-apple-compat.test.js`.
3. **Browser Caching (`max-age=86400` + `ETag`) on `AVATAR` / `PRACTICE_IMAGE` (Reverted — Private File No-Store Invariant):**
   - Verified by `backend/apps/focus/tests/test_lofi_scenes.py::test_other_private_files_are_still_never_cached`. Only `WORKSPACE_MEDIA` (Lo-Fi clips) is cacheable; all other private files remain `private, no-store` without `ETag` (PDFs retain `If-Range` ETag without cacheability).

---

## 3. Remaining Performance Opportunities (See `LOCKIN_0_1_8_TECHNOLOGY_ROADMAP.md`)

1. **PostgreSQL Tuning Candidate Staging Promotion:** Benchmarked locally in `LOCKIN_POSTGRES_RESOURCE_TUNING.md` (`-74.7%` index build time); keep opt-in until 24h staging `pg_stat_statements` sign-off.
2. **Direct-to-R2 Presigned Multipart Uploads (>10 MiB):** Design documented in `LOCKIN_RUNTIME_PERFORMANCE_REPORT.md` for `0.1.8`.
3. **i18n Feature-Namespace Splitting & Icon Barrel Trimming (`src/lib/icons.jsx`):** Targeted for `0.1.8`.
4. **Nginx `gzip_static on` on `/assets/` & Keepalive on remaining public/SSR locations:** Targeted for `0.1.8` staging verification.
