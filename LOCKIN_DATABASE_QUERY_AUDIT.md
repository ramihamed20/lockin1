# Lock-in 0.1.7 — Database & ORM Query Audit

- **Target Branch:** `0.1.7` (Base `b9525a8`)
- **Database Engine:** PostgreSQL 18 (production) / SQLite fast-test mode (`LOCKIN_TEST_USE_SQLITE=true`)
- **Regression Test Suite Added:** `backend/platform_core/tests/test_performance_wave_0_1_7.py`

---

## 1. Resolved Query Bottlenecks (Waves 1–2)

### 1.1 Per-Request `User` Hydration (`LockinModelBackend`)
- **Affected Files:** `backend/apps/accounts/authentication.py`, `backend/config/settings/base.py`
- **Root Cause:** Django's default `ModelBackend.get_user()` fetched only `accounts_user`. Every protected endpoint immediately accessed `user.cohort` and `cohort.program` (via `free_access_ends_at`, `UserSerializer`, and `allowed_cohort_node_paths`), adding **+2 SQL queries per authenticated request**.
- **Fix:** Added `LockinModelBackend(ModelBackend)` overriding `get_user()` to run `User._default_manager.select_related("cohort__program").get(pk=user_id)`.
- **Measured Result:** **3 queries → 1 query (-66.7%)** per authenticated user hydration (`test_lockin_model_backend_preloads_cohort_and_program`).

### 1.2 Live Entitlement Decision Memoization with Signal Epoch Invalidation
- **Affected Files:** `backend/apps/entitlements/services.py`, `backend/apps/entitlements/apps.py`
- **Root Cause:** `entitlement_decision()` executed `effective_grants_for_user(user=user, at=current).filter(entitlement__code=code)` on every invocation with no per-`User` caching. A single request to `assessments`, `questions`, `review`, or `GET /api/v1/subscriptions/current/` executed **4–7 identical `EntitlementGrant` + `Subquery(Subscription)` queries**.
- **Fix:** When `at is None`, `_live_effective_grants_for_user()` loads all active effective grants once per `User` instance into `user.__dict__["_lockin_effective_grants_cache"]` tagged with a module-level `_ENTITLEMENT_CACHE_EPOCH` incremented by `post_save`/`post_delete` signals on `EntitlementGrant` and `Subscription`.
- **Measured Result:** 3 consecutive entitlement checks drop from **4+ queries → 2 queries** (1 role lookup + 1 shared grants query), and up to **-75% to -85%** on multi-entitlement endpoints (`test_entitlement_decision_memoizes_live_grants_and_invalidates_on_write`).

### 1.3 Focus PDF Annotation Sync Batching (`sync_annotations`)
- **Affected Files:** `backend/apps/focus/annotation_services.py`
- **Root Cause:** Inside a `select_for_update()` lock on `FocusAnnotationCollection`, each stroke mutation executed 3–4 individual SQL queries (`filter().first()`, `exists()`, `full_clean()` uniqueness query, 1–2 `.save()` calls), plus per-row `.save()` in the delete loop. A 25–50 stroke Apple Pencil batch executed **80–200 SQL statements** while holding the row lock.
- **Fix:** Pre-fetched all `FocusAnnotation` rows for `mutation_ids` in 1 `id__in` query, validated `collection_id` in memory, ran `full_clean(validate_unique=False)`, persisted via `bulk_create` + `bulk_update`, and replaced the delete loop with 1 `select_for_update().values_list("id", flat=True)` + 1 `.update(deleted_at=saved_at, revision=F("revision") + 1, updated_at=saved_at)`.
- **Measured Result:** Query count is now **O(1) flat** (identical query count for 2 strokes vs 25 strokes, `≤ 12` total queries; `test_focus_annotation_sync_query_count_is_constant_for_large_batches`).

### 1.4 Intelligence Personal Bundle Read (`get_personal_bundle`)
- **Affected Files:** `backend/apps/intelligence/bundles.py`
- **Root Cause:** Iterating `bundle.items.all()` executed 7–8 queries per item (`active_quarantine_flag_for_target`, `_item_source_deleted`, duplicate `_item_version_stale`, `_node_authorized` → `EducationNode` + `allowed_cohort_node_paths`), causing **105–120 queries** for a 15-item bundle.
- **Fix:** Batch-loaded `ContentQualityFlag`, `LearningObject`, `QuestionVersion`, `StudyAssistanceIdea`, and `EducationNode` once before the loop, combined deleted + stale checks from the same pre-fetched row, and flushed `is_quarantined` updates via `BundleItem.objects.bulk_update(...)`.
- **Expected Reduction:** From **O(7N)** queries down to **O(1)** (≤ 6 batch queries regardless of bundle item count).

### 1.5 Cohort Academic Node Path Memoization (`allowed_cohort_node_paths`)
- **Affected Files:** `backend/apps/education/policies.py`, `backend/apps/education/apps.py`
- **Root Cause:** Every call under `COHORT_CONTENT_ENFORCEMENT=True` queried `cohort.content_nodes` and `added_subjects(user)`.
- **Fix:** Memoized per `User` instance keyed by `(_COHORT_PATHS_CACHE_EPOCH, user.cohort_id)`, invalidated via `post_save`/`post_delete`/`m2m_changed` signals on `StudentCohort` and `AddedCatalogSubject`.

### 1.6 PR `#218` Accounts & Session Hotspots
- **Affected Files:** `backend/apps/accounts/views.py` (`ConnectedAccountsView.get`), `backend/apps/accounts/services.py` (`touch_account_session`)
- **Fix:**
  - `ConnectedAccountsView.get`: Eliminated 2 redundant queries (`UserPasskey.count()` called twice + redundant `SocialIdentity.count()`).
  - `touch_account_session`: Guarded with `SESSION_SLID_AT` + `ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS` (300s) so `GET /api/v1/auth/session` no longer executes an unconditional `UPDATE accounts_accountsession` on every call.

### 1.7 Admin Free Access List N+1
- **Affected Files:** `backend/apps/admin_control/free_access_views.py`
- **Fix:** Added `_published_sheets_by_subject(subjects)` to replace the per-subject `_published_sheets_for_subject(subject)` loop with a single combined `LearningObject` query.

### 1.8 File Upload Transaction Scope & Operations Scheduler Polling
- **Affected Files:** `backend/apps/files/services.py`, `backend/apps/operations_integrations/management/commands/run_operations_scheduler.py`
- **Fix:**
  - Removed `@transaction.atomic` from `create_managed_file()` so SHA-256 hashing, `PdfReader`, `probe_video`, and synchronous S3 `PUT` do not hold PostgreSQL connections/transactions open.
  - Added per-job monotonic `next_check_at` throttling (capped at 300s) in `run_operations_scheduler.py`, cutting idle DB claim queries for hourly/daily jobs by up to **20×** (from every 15s to every 300s).

---

## 2. Wave 7: PostgreSQL 18 `EXPLAIN (ANALYZE, BUFFERS)` Verified Indexes & ORM Optimizations

Measured directly against local **PostgreSQL 18.7** (`postgres:18-alpine`) on a representative seeded dataset (`400` users, `4,800` `EntitlementGrant` rows, `20,000` `AccountSecurityEvent` rows, `2,400` `AccountSession` rows, `12,000` `RankingFact` rows):

1. **`EntitlementGrant` partial index (`entitlements.0011_perf_0_1_7_indexes`):**
   - `models.Index(fields=("user", "ends_at"), condition=Q(status="active"), name="entitlement_user_active_idx")`
   - **Measured PG18 `EXPLAIN (ANALYZE, BUFFERS)`:** Planner cost **`36.23 → 13.76` (-62.0%)**, index scan time **`0.047ms → 0.007ms` (-85%)**, warm execution **`0.195ms → 0.167ms`**, indexing only active grants.
2. **`AccountSession` composite index (`accounts.0020_perf_0_1_7_indexes`):**
   - `models.Index(fields=("last_seen_at", "expires_at"), name="acc_session_seen_exp_idx")`
   - **Measured PG18 `EXPLAIN (ANALYZE, BUFFERS)`:** Planner cost **`66.30 → 8.24` (-87.6%)**, eliminated `Sort` + `Rows Removed by Filter: 800`, buffers **`43 → 8` (-81.4%)**, execution time **`0.209ms → 0.045ms` (-78.5%)**.
3. **`AccountSecurityEvent` composite index (`accounts.0020_perf_0_1_7_indexes`):**
   - `models.Index(fields=("user", "-created_at"), name="acc_sec_event_user_time_idx")`
   - Serves user security timelines in descending timestamp order without sorting when event history exceeds page size.
4. **`LiveRankingView` (`backend/apps/rankings/live.py`):**
   - Implemented static parameterized PostgreSQL window CTE (`RANK()`, `ROW_NUMBER()`, `COUNT(*) OVER ()`, `MIN(score) OVER (...)`) returning **≤ 101 rows** (top 100 + viewer) instead of materializing all cohort scores into Python (with exact SQLite fallback).
   - **Measured PG18 (400 participants / 12,000 facts):** **`15.44ms → 13.04ms` (-15.5%)**, all `11/11` tests in `apps/rankings/tests/test_live.py` pass on PostgreSQL 18.
5. **`StudyPlanV3` Config & Permission Memoization (`backend/apps/study_plans/v3_services.py`, `apps.py`):**
   - Shared strictly request-scoped `CohortRolloutRule` + `PlannerConfigVersion` memoization across `is_v3_enabled_for_user()` and `active_planner_config()`, invalidated via `post_save`/`post_delete` + `request_started`/`request_finished`.
   - **Measured PG18:** 3 permission/config calls drop to **`1` SQL query** (`test_study_plan_v3_config_memoizes_within_request_and_invalidates_on_write`).
6. **`CatalogMaterialListView` Sheet-ID Reuse (`backend/apps/content/views.py`, `backend/apps/entitlements/free_access_policy.py`):**
   - Passes already-fetched ordered sheet IDs into `resolve_free_sheet_ids_for_subjects(..., ordered_sheets_by_subject=...)`, eliminating the redundant `LearningObject` query across all subject paths.
7. **Request-Boundary Correctness Hardening (`apps/entitlements/apps.py`, `apps/entitlements/services.py`, `apps/education/apps.py`):**
   - Enforced `starts_at`/`ends_at` filtering on cached grants and connected `request_started`/`request_finished` signals so out-of-band `QuerySet.update()` or multi-worker updates never serve stale entitlements.
