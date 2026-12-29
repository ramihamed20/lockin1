# Lock-in 0.1.7 — Performance Optimization Changelog

Branch: `perf/0.1.7-deep-performance-optimization` (targeting `0.1.7`, base `b9525a8`)

---

## Wave 1: Database & ORM Query Elimination

- **`backend/apps/accounts/authentication.py` & `backend/config/settings/base.py`**
  - Added `LockinModelBackend(ModelBackend)` overriding `get_user()` with `select_related("cohort__program")` and registered it in `AUTHENTICATION_BACKENDS`. Eliminates 2 extra `SELECT` queries on every authenticated API request.
- **`backend/apps/entitlements/services.py` & `backend/apps/entitlements/apps.py`**
  - Added request-scoped per-`User` memoization (`_live_effective_grants_for_user`) for `entitlement_decision(at=None)` with a module-level `_ENTITLEMENT_CACHE_EPOCH` invalidated via `post_save`/`post_delete` signals on `EntitlementGrant` and `Subscription`. Eliminates 4–7 redundant entitlement queries per protected request.
- **`backend/apps/focus/annotation_services.py`**
  - Replaced per-mutation `SELECT`/`EXISTS`/`full_clean()`/`.save()` loops and per-delete `.save()` loops inside `sync_annotations` with single-query `id__in` prefetch, `full_clean(validate_unique=False)`, `bulk_create`, `bulk_update`, and single-statement `.update(deleted_at=..., revision=F("revision") + 1)`.
- **`backend/apps/intelligence/bundles.py`**
  - Eliminated 7–8× N+1 per item in `get_personal_bundle()` by batch-prefetching `ContentQualityFlag`, `LearningObject`, `QuestionVersion`, `StudyAssistanceIdea`, and `EducationNode` once before the item loop and flushing `is_quarantined` changes with `bulk_update`.
- **`backend/apps/education/policies.py` & `backend/apps/education/apps.py`**
  - Added epoch-invalidated per-`User` memoization to `allowed_cohort_node_paths()`, hooked to `StudentCohort` / `AddedCatalogSubject` `post_save`/`post_delete` and `StudentCohort.content_nodes.through` `m2m_changed`.
- **`backend/apps/accounts/views.py` & `backend/apps/accounts/services.py`**
  - Eliminated 2 duplicate queries in `ConnectedAccountsView.get()` by computing `passkey_count` once and deriving `usable_methods` from already-loaded `identities`.
  - Throttled `touch_account_session()` using `SESSION_SLID_AT` + `ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS` (300s) so `GET /api/v1/auth/session` stops issuing unconditional `UPDATE accounts_accountsession` writes.
- **`backend/apps/admin_control/free_access_views.py`**
  - Added `_published_sheets_by_subject(subjects)` to eliminate the per-subject `LearningObject` query loop in the Admin Free Access list view.

## Wave 2: Backend API, File Delivery & Worker Efficiency

- **`backend/apps/files/services.py`**
  - Removed `@transaction.atomic` from `create_managed_file()` so SHA-256 hashing, `PdfReader`, `probe_video`, and synchronous S3 `PUT` never hold a PostgreSQL transaction/connection open.
- **`backend/apps/files/views.py`**
  - Added `IMMUTABLE_IMAGE_CACHE_CONTROL = "private, max-age=86400"` with strong `ETag` and `304 Not Modified` (`If-None-Match`) for immutable UUID-keyed `AVATAR` and `PRACTICE_IMAGE` objects while keeping `PDF`/`AUDIO` `private, no-store`.
- **`backend/apps/notifications/views.py`**
  - Added weak `ETag` (`W/"notif-{user.id}-{revision}"`), `304 Not Modified` handling, `Cache-Control: private, no-cache`, and `Vary: Cookie` to `NotificationSummaryView.get()`.
- **`backend/apps/operations_integrations/management/commands/run_operations_scheduler.py`**
  - Added per-job monotonic `next_check_at` throttling (capped at 300s) to cut idle DB claim polling for hourly/daily scheduled jobs by up to 95%.
- **`backend/platform_core/tests/test_performance_wave_0_1_7.py`**
  - Added 5 dedicated regression tests covering `LockinModelBackend`, `entitlement_decision` memoization + invalidation, O(1) `sync_annotations` batching, `NotificationSummaryView` `ETag`/`304`, and `AVATAR` `ETag`/`304`.

## Wave 3: Frontend Boot Waterfall, React Rendering & Bundle Reduction

- **`frontend/src/AuthenticatedApp.jsx`**
  - Statically imported always-needed shell primitives (`SubscriptionSessionProvider`, `NotificationInboxProvider`, `Shell`, `ProtectedRoute`, `RouteLoadingBoundary`, `NotFoundPage`) inside lazy `AuthenticatedApp.jsx`, collapsing the 6-level serial `React.lazy` authenticated boot waterfall to 1 parallel load.
- **`frontend/src/pages/Settings.jsx`**
  - Converted 18 non-default settings sub-panels to `lazyWithRecovery(...)` behind a section-level `<Suspense>`, reducing `Settings.js` by **61.9% raw (`103.45 kB` → `39.45 kB`)** and **59.3% gzip (`29.12 kB` → `11.84 kB`)**.
- **`frontend/src/pages/LearningMemory.jsx`**
  - Debounced search `query` (300ms via `useDebouncedValue`), split static metadata (`recommendations`, `listPersonalBundles`, `strategy`) into a mount-only effect, and attached `AbortController` + sequence guard to `intelligenceApi.memory()`.
- **`frontend/src/pages/WalletPilot.jsx`**
  - Lazy-loaded `WalletTopupSuccess.jsx` to keep full `motion` / `motion/react` out of the `WalletPilot` route chunk.
- **`frontend/src/components/notifications/NotificationInboxProvider.jsx`**
  - Deferred `inbox.load("all")` warm-up to `requestIdleCallback` so boot bandwidth prioritizes Dashboard APIs.
- **`frontend/src/components/biweekly/WeeklyReadyToast.jsx`**
  - Deferred `biweeklyApi.history("analysis")` to idle time with a 5-minute `sessionStorage` cooldown across workspace remounts.
- **`frontend/src/components/myGroup/MyGroupCard.jsx`**
  - Raised `freshMs` from `0` to `60_000` (already invalidated on `/my-group` writes).
- **`frontend/src/lib/navigationCache.js`**
  - Added `"studyPlanV3:"` to `WRITE_DEPENDENCIES` for `/study-plan` and study activity mutations.
- **`frontend/src/App.jsx`**
  - Memoized `updateThemeSettings` and `setManualTheme` with `useCallback`.

## Waves 4–6: PDF Reader, PWA & Infrastructure

- **`frontend/src/workspace/catalog/ContinuousA4Pdf.jsx`**
  - Replaced the immediate `requestAnimationFrame` fallback for `rememberOpenedPdf()` on Safari/iOS with an 8s idle delay + active-gesture guard (`gestureActiveRef.current || renderControllerRef.current.suspended`), restoring `disableAutoFetch: true` on all iOS/iPadOS devices.
  - Coalesced `pageObserver` `getBoundingClientRect()` geometry checks to 1 `requestAnimationFrame` per frame and trimmed observer thresholds from 9 to 4 (`[0, 0.1, 0.5, 0.9]`).
- **`frontend/src/pwa/PwaLifecycleProvider.jsx`**
  - Replaced unbounded startup `fetch(url).then(res => res.arrayBuffer())` loop in `warmLoadedAssets()` with controller-deduplicated idle/rAF warming, concurrency cap of 2, and `res.body?.cancel?.()`.
- **`frontend/src/service-worker.js`**
  - Fixed unbounded `lock-in-card-release-*` CacheStorage leak in `activate` when `cardToken` is undefined.
- **`frontend/vite.config.js`**
  - Deduplicated Workbox `globIgnores` and excluded lazy settings/auth/admin sub-panel chunks (`178` → `158` precache entries).
- **`frontend/content/public-knowledge.json`**
  - Updated verified SHA-256 evidence digests for the 4 modified behavior-preserving source files (`App.jsx`, `Settings.jsx`, `WeeklyReadyToast.jsx`, `annotation_services.py`).
- **`compose.production.yaml`**
  - Wired `FILES_X_ACCEL_REDIRECT_ENABLED: "${FILES_X_ACCEL_REDIRECT_ENABLED:-true}"` into `backend.environment` so warm `object_cache` hits are offloaded to Nginx (`/_internal/object-cache/`) instead of holding Gunicorn threads.

## Phase Zero & Waves 7–10: Regression Recovery, PG18 Indexing/ORM, PDF Rebuild & Guardrails

- **Phase Zero Regression Recovery (`9a5d200`):**
  - Merged latest `origin/0.1.7` (`a3df573`, PRs `#216`–`#219`) cleanly without overwriting Settings/Side Menu/Auth/Telegram/Passkey/QR improvements.
  - Kept `django.contrib.auth.backends.ModelBackend` as fallback in `AUTHENTICATION_BACKENDS` and updated `establish_account_session` to use `settings.AUTHENTICATION_BACKENDS[0]`.
  - Enforced `starts_at`/`ends_at` checks on cached grants and connected `request_started`/`request_finished` signals in `EntitlementsConfig` and `EducationConfig`.
  - Restored `private, no-store` without `ETag` on non-workspace private files in `backend/apps/files/views.py`.
  - Added `MutationObserver` lazy-section focus acquisition in `frontend/src/pages/Settings.jsx`.
  - Formatted `annotation_services.py` and `bundles.py` with `ruff format`.
- **Wave 7: PostgreSQL 18 Indexes & ORM (`2458594`):**
  - Added `entitlement_user_active_idx` (`entitlements.0011_perf_0_1_7_indexes`), `acc_sec_event_user_time_idx` and `acc_session_seen_exp_idx` (`accounts.0020_perf_0_1_7_indexes`).
  - Added static parameterized PostgreSQL window CTE to `backend/apps/rankings/live.py`.
  - Added strictly request-scoped `CohortRolloutRule` + `PlannerConfigVersion` memoization to `backend/apps/study_plans/v3_services.py` and `apps.py`.
  - Passed already-fetched ordered sheet IDs from `CatalogMaterialListView` into `resolve_free_sheet_ids_for_subjects()`.
- **Waves 8–10: PDF Workspace Rebuild, Long Lists, Workbox Hygiene & Guardrails (`4a24a23`):**
  - Lazy-split 10 optional drawers/dialogs and dynamically imported `summaryPdf.js` and `workspaceExport.js` in `CatalogFocusWorkspace.jsx` (`-37.1 KiB` raw / `-10.7 KiB` gzip).
  - Released hidden-tab `PDFPageProxy` resources in `ContinuousA4Pdf.jsx` when `!paneActive`.
  - Added progressive `@supports (content-visibility: auto)` rules to `route-{questions,review,notifications,admin}.css`.
  - Excluded newly split optional PDF drawer chunks in `frontend/vite.config.js` Workbox `globIgnores` (`162` entries, `1.37 MiB`).
  - Added permanent route-chunk & precache guardrails to `frontend/scripts/check-bundle.mjs` and backend query-budget tests to `backend/platform_core/tests/test_performance_wave_0_1_7.py`.
