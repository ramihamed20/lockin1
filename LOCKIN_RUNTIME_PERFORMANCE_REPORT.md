# Lock-in 0.1.7 — Runtime Performance Engineering Report

- **Branch:** `perf/0.1.7-deep-performance-optimization` targeting `0.1.7` (integrated through `origin/0.1.7` `a3df573`)
- **Validation Database:** PostgreSQL 18.7 (`postgres:18-alpine` with `pg_stat_statements`)
- **Frontend Toolchain:** Vite `6.4.6`, React `18.3.1`, Workbox `7.4.1`, `pdfjs-dist` `6.3.289`

---

## 1. Executive Summary

This report consolidates measured runtime improvements across **Phase Zero (CI Regression Recovery)** and **Waves 7–10 (PostgreSQL 18 EXPLAIN-Verified Indexing & ORM, VPS Resource Benchmarking, `CatalogFocusWorkspace` PDF Rebuild, Long-List Rendering, Workbox Precache Hygiene, and Permanent CI Guardrails)**.

| Surface | Key Change | Measured Outcome | Verification |
|---|---|---|---|
| **Phase Zero CI Recovery** | Kept `ModelBackend` fallback in `AUTHENTICATION_BACKENDS`, request-scoped entitlement expiry + `request_started`/`request_finished` signals, restored `private, no-store` on non-workspace files, added `MutationObserver` lazy focus in `Settings.jsx`, ran `ruff format` | **193/193** previously failing backend tests pass on PostgreSQL 18; **1,144/1,144** frontend unit tests pass; `ruff` + `mypy` + `eslint` + `tsc` 0 errors | PostgreSQL 18 `pytest`, `pnpm test`, `ruff`, `mypy` |
| **PostgreSQL 18 Indexes** | Partial index `entitlement_user_active_idx` on `EntitlementGrant`, composite indexes `acc_sec_event_user_time_idx` & `acc_session_seen_exp_idx` | `EntitlementGrant` planner cost **`36.23 → 13.76` (-62.0%)**, index scan **`0.047ms → 0.007ms` (-85%)**; `AccountSession` 24h analytics **`0.209ms → 0.045ms` (-78.5%)**, buffers **`43 → 8` (-81.4%)** | Real PostgreSQL 18 `EXPLAIN (ANALYZE, BUFFERS)` on 400 users / 4,800 grants / 20,000 events / 2,400 sessions |
| **ORM & Query Deduplication** | PostgreSQL window CTE in `LiveRankingView`, request-scoped `StudyPlanV3` rollout/config memoization, `CatalogMaterialListView` sheet-ID reuse | `LiveRankingView` (400 participants / 12,000 facts): **`15.44ms → 13.04ms` (-15.5%)**, transfers **≤ 101 rows** instead of O(N) cohort rows; `StudyPlanV3` 3 config/permission checks **`3+ queries → 1 query`** | PostgreSQL 18 `pytest` (`apps/rankings/tests/test_live.py` 11/11, `test_performance_wave_0_1_7.py` 7/7) |
| **PDF Reader (`CatalogFocusWorkspace`)** | Lazy-split 10 optional drawers/dialogs + dynamic `import()` for `summaryPdf.js` & `workspaceExport.js`; release hidden-tab `PDFPageProxy` resources in `ContinuousA4Pdf.jsx` | `CatalogFocusWorkspace-*.js`: **`489.7 KiB → 452.6 KiB` raw (-7.6%)**, **`150.4 KiB → 139.7 KiB` gzip (-7.1%)**; CSS **`253.6 KiB → 243.9 KiB` raw**; background tabs release decoded page bitmaps/operator lists on tab switch | `pnpm build` + `pnpm check:bundle` |
| **Long Lists & PWA** | Progressive `@supports (content-visibility: auto)` on question, review, notification, and admin rows; Workbox `globIgnores` updated for lazy PDF drawers | Workbox precache **`162 entries` (`1.37 MiB`, budget `≤ 165` / `≤ 1.65 MiB`)**; offscreen long-list layout/paint skipped in Chromium/Firefox/Safari 18+ | `pnpm build` + `pnpm check:bundle` |

---

## 2. Modified Files (This Continuation Wave)

### Backend
- `backend/config/settings/base.py` — `AUTHENTICATION_BACKENDS` keeps `ModelBackend` fallback after `LockinModelBackend`.
- `backend/apps/accounts/services.py` — `establish_account_session` uses `settings.AUTHENTICATION_BACKENDS[0]`.
- `backend/apps/accounts/models.py` & `backend/apps/accounts/migrations/0020_perf_0_1_7_indexes.py` — `acc_sec_event_user_time_idx` & `acc_session_seen_exp_idx`.
- `backend/apps/entitlements/models.py` & `backend/apps/entitlements/migrations/0011_perf_0_1_7_indexes.py` — partial index `entitlement_user_active_idx`.
- `backend/apps/entitlements/services.py` & `backend/apps/entitlements/apps.py` — `starts_at`/`ends_at` expiry check + `request_started`/`request_finished` epoch invalidation.
- `backend/apps/entitlements/free_access_policy.py` & `backend/apps/content/views.py` — `ordered_sheets_by_subject` reuse in `CatalogMaterialListView`.
- `backend/apps/education/apps.py` — `request_started`/`request_finished` epoch invalidation for cohort paths.
- `backend/apps/files/views.py` — restored `private, no-store` without `ETag` for non-workspace private files (`AVATAR`, `PRACTICE_IMAGE`).
- `backend/apps/focus/annotation_services.py` & `backend/apps/intelligence/bundles.py` — `ruff format` compliance.
- `backend/apps/rankings/live.py` — static parameterized PostgreSQL window CTE (`RANK()`, `ROW_NUMBER()`, `COUNT(*) OVER ()`, `MIN(score) OVER (...)`).
- `backend/apps/study_plans/v3_services.py` & `backend/apps/study_plans/apps.py` — strictly request-scoped memoization with write + request-boundary invalidation.
- `backend/platform_core/tests/test_performance_wave_0_1_7.py` — 7 permanent regression tests.

### Frontend
- `frontend/src/pages/Settings.jsx` — `MutationObserver` lazy-section focus acquisition.
- `frontend/src/pages/CatalogFocusWorkspace.jsx` — lazy-split 10 optional panels/dialogs + dynamic export imports.
- `frontend/src/workspace/catalog/ContinuousA4Pdf.jsx` — release `PDFPageProxy` resources when kept tabs become inactive.
- `frontend/src/styles/route-{questions,review,notifications,admin}.css` — progressive `content-visibility: auto`.
- `frontend/vite.config.js` — Workbox `globIgnores` hygiene for lazy PDF drawer chunks.
- `frontend/scripts/check-bundle.mjs` — permanent chunk & precache entry count guardrails.
- `frontend/content/public-knowledge.json` — refreshed verified `evidenceDigests`.

---

## 3. Storage & File Delivery Architecture (Cloudflare R2 Direct Multipart + X-Accel-Redirect + Static Gzip)

### 3.1 Cloudflare R2 Direct Multipart Uploads (>10 MiB PDFs / Videos) — Design Specification
Lock-in's production backend runs with a `256 MB` `/tmp` tmpfs and `client_max_body_size 92m`. Direct-to-R2 multipart uploads should be piloted in `0.1.8` using the existing `STORAGE_BACKEND=s3` (`boto3`) stack without bypassing `ManagedFile` security invariants:
1. **Authorized Init (`POST /api/v1/files/uploads/init`)**: Validates role (`IsCreatorOrAdministrator`), storage quota, declared MIME type, and `CONTENT_MAX_*_BYTES`; creates a `ManagedFile` row in `validation_status=UPLOADING`, `scan_status=PENDING`, and calls R2 `create_multipart_upload` into a `quarantine/` key prefix.
2. **Resumable Part Signing (`POST /api/v1/files/uploads/<id>/parts`)**: Issues short-lived (5 min) presigned `UploadPart` URLs for `5–10 MiB` chunks with client-side progress, retry with jitter, and `AbortController` cancellation.
3. **Server-Side Verification & Promotion (`POST /api/v1/files/uploads/<id>/complete`)**: Calls `complete_multipart_upload`, verifies exact `ContentLength` + magic bytes / PDF/video probe + SHA-256, keeps the object in `QUARANTINE` until ClamAV (`file-scan-worker`) records `CLEAN`, then promotes to `READY`.
4. **Aborted Upload Cleanup**: R2 bucket lifecycle rule (`AbortIncompleteMultipartUpload` after 24h) + scheduled cleanup of stale `UPLOADING` rows.

### 3.2 `X-Accel-Redirect` & Static Gzip Evaluation
- **`X-Accel-Redirect`**: Verified wired in `compose.production.yaml` (`FILES_X_ACCEL_REDIRECT_ENABLED:-true`) and `frontend/nginx/default.conf` (`location ^~ /_internal/object-cache/` with `internal; sendfile on; tcp_nopush on;`). Django checks authorization, `If-Range`, and `ScanStatus` before emitting `X-Accel-Redirect` and releasing the DB connection (`connection.close()`).
- **Static Gzip (`gzip_static on`)**: Recommended only for public hashed `/assets/` (eliminates origin CPU compression while Cloudflare serves Brotli to clients). Authenticated `/api/` MUST remain uncompressed (`gzip off`, enforced by `frontend/tests/pwa-icons.test.js` for BREACH protection).

---

## 4. Remaining Bottlenecks & Unmeasured Staging Telemetry

The following items require a live staging VPS / real mobile hardware and are explicitly marked **not measured locally**:
- Staging k6 concurrency load tests (`p50`/`p95`/`p99` API latency under 50–250 VUs with defined CPU/RAM stop conditions).
- Real-device Core Web Vitals (`LCP`, `INP`, `CLS`, `TTFB`, lab `TBT`) and Safari/iOS WebKit memory profiler traces on iPhone/iPad standalone PWA.
- Staging `X-Accel-Redirect` byte-range hit rate and `pg_stat_statements` top-20 query distribution over 24h traffic.

## 5. Rollback Considerations
- All code optimizations are modular, zero-downtime, and independently revertible by commit.
- New PostgreSQL indexes (`accounts.0020_perf_0_1_7_indexes`, `entitlements.0011_perf_0_1_7_indexes`) are additive (`CREATE INDEX`) and safe to roll back with `DROP INDEX`.
- `compose.production.yaml` PostgreSQL settings were **not** modified automatically; `compose.production.pg-tuning-candidate.yaml` remains opt-in.
