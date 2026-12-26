# Study Plan Verification Report — Package SP-P01

- **Package**: `SP-P01` — Access, Entitlements & V3/Legacy Entry Routing
- **Branch**: `0.1.6`
- **Baseline Commit Verified**: `6fc7cf4884ebed6115143c978b069569c7b49864`
- **Verification Date**: 2026-12-13
- **Included Items**: 16 (`SP-0001`–`SP-0015`, `SP-0366`)
- **Application Code Modified**: **NONE** (strictly read-only verification pending owner approval)

## Summary Results

| Metric | Count |
| --- | --- |
| Total Items in `SP-P01` | 16 |
| **PASS** | 9 (`SP-0001`, `SP-0002`, `SP-0004`, `SP-0005`, `SP-0006`, `SP-0009`, `SP-0010`, `SP-0012`, `SP-0014`) |
| **PARTIAL** | 6 (`SP-0003`, `SP-0007`, `SP-0008`, `SP-0011`, `SP-0013`, `SP-0366`) |
| **FAIL** | 1 (`SP-0015`) |
| **BLOCKED** | 0 |
| **Awaiting Fix / Owner Decision** | 5 functional/config defects (`SP-0003`, `SP-0007`, `SP-0008`, `SP-0015`, `SP-0366`) + 2 UX/routing polish items (`SP-0001` subpath mismatch, `SP-0011` retry busy state) |
| **Owner Approved** | 0 / 16 (Awaiting Owner Review) |

## Automated Evidence Executed

1. **Isolated PostgreSQL 16 Verification Suite** (`lockin-verify-pg`, `config.settings.test`, real Django migrations + constraints):
   - Custom `SP-P01` verification harness: **11/11 PASSED** in `6.46s` covering `SP-0001`–`SP-0010`, `SP-0012`, `SP-0014`, `SP-0015`.
   - Existing backend baseline suites (`test_pkg1_baseline.py`, `test_pkg2_domain.py`, `test_p0_reconciliation.py`): **22/22 PASSED** on PostgreSQL 16.
2. **Frontend Node Unit Suites** (Node.js 22):
   - `frontend/tests/study-plan-v3.test.js` + `frontend/tests/study-plan.test.js`: **15/15 PASSED**.
   - `frontend/tests/subscription-flow.test.js` + `subscription-session.test.js` + `study-plan-offline.test.js` + `session-bootstrap.test.js`: **22/22 PASSED**.
   - Custom `SP-P01` frontend verification harness (`authz.js` runtime + route/entry contract): **5/5 PASSED**.

## Per-Item Verification Matrix

| ID | Capability | Status | Awaiting Fix | Summary of Actual Result & Evidence |
| --- | --- | --- | --- | --- |
| `SP-0001` | Unauthenticated access redirect on `/study-plan` | **PASS** | No (low-priority note) | Backend returns 401/403 on all V1/V2/V3 & reset endpoints (`test_sp_0001_unauthenticated_blocked`). `canAccessRoute(null, "/study-plan") === false`; `ProtectedRoute.jsx:57` redirects to `/` with `state={{ from: location }}`. Boundary finding: `/study-plan/subpath` is rejected by `authz.js` despite `App.jsx` wildcard `/study-plan/*`. |
| `SP-0002` | Free user blocked from Study Plan (`content.premium` required) | **PASS** | No | PostgreSQL test (`test_sp_0002_free_user_blocked`) confirmed HTTP 403 across `v3/today`, `study-plan`, `v2/exams`, `POST v3/plans` even with `FREE_ACCESS_V1_ENABLED=True` and cohort V3 enabled. `ProtectedRoute.jsx` excludes `/study-plan` from `freeAccessRoute`. |
| `SP-0003` | Questions-only subscriber blocked from Study Plan | **PARTIAL** | Yes | Backend PostgreSQL test (`test_sp_0003_questions_only_blocked_and_upgrade_unlocks`) PASS: `tripoli_y2_questions_pre` receives 403 and immediately gets 200 upon upgrade to full plan. **Defect**: `ProtectedRoute.jsx:152` hardcodes `plan_code.startsWith("tripoli_y2_questions_")` instead of checking entitlements. |
| `SP-0004` | Expired subscriber blocked from Study Plan but retains privacy reset | **PASS** | No | PostgreSQL test (`test_sp_0004_expired_subscriber_blocked_but_retains_privacy_reset`) PASS: expired user gets 403 on `v3/today` & `v3/replan`, yet `POST v3/profile/reset` returns 200 `{reset: true, u_reading: 1.0, u_practice: 1.0}` and increments `user.memory_epoch` by +1. |
| `SP-0005` | V3 cohort rollout precedence (`enabled=True, shadow_mode=False`) | **PASS** | No | PostgreSQL test (`test_sp_0005_sp_0006_sp_0007...`) PASS: returns 200 `{enabled: true, schema_version: 3}` when `CohortRolloutRule(enabled=True, shadow_mode=False)`. |
| `SP-0006` | V3 cohort rollout circuit breaker (`enabled=False` overrides global flags) | **PASS** | No | PostgreSQL test PASS: `CohortRolloutRule(enabled=False)` returns 403 even with `STUDY_PLAN_V3_ENABLED=True`, `STUDY_PLAN_V3_USER_IDS=[user.pk]`, and `universal_premium_rollout=True`. |
| `SP-0007` | V3 cohort `shadow_mode=True` blocks student UI access | **PARTIAL** | Yes | PostgreSQL test PASS for 403 gate (`0` shadow revisions created). **Defects**: (1) `StudyPlanV3.jsx` renders an unreachable `Shadow Preview` badge; (2) no shadow comparison worker exists, making `shadow_mode=True` functionally identical to `enabled=False`. |
| `SP-0008` | V3 pilot allowlist (`STUDY_PLAN_V3_USER_IDS`) and `universal_premium_rollout` fallback | **PARTIAL** | Yes | PostgreSQL test (`test_sp_0008...`) PASS for all 3 fallback branches (all off → 403, `universal_premium_rollout=True` → 200 incl. `cohort=None`, allowlist restricts to listed user). **Defect**: `STUDY_PLAN_V3_ENABLED` & `STUDY_PLAN_V3_USER_IDS` are missing from `base.py` and `compose.production.yaml` (declared only in `staging.py`). |
| `SP-0009` | `StudentExamListPermission` dual V2/V3 access on `GET /study-plan/v2/exams` | **PASS** | No | PostgreSQL test (`test_sp_0009...`) PASS: with `STUDY_PLAN_V2_ENABLED=False` and V3 enabled, `GET /v2/exams` returns 200 `{enabled: true}`, `GET /v2/exams/<id>/snapshot` returns 403, and `cohort=None` returns 200 `{results: []}`. |
| `SP-0010` | Cross-user horizontal access isolation on V3 plans, tasks, revisions, and pool | **PASS** | No | PostgreSQL test (`test_sp_0010...`) PASS: User A gets 404 on User B's plan `PATCH`/`pause`, task `PATCH`/`dismiss`/`progress`, `revisions/<id>/rollback`, and `assistant/confirm` token; `GET /v3/pool?plan_id=<B>` returns 200 `{total: 0, results: []}`; User B's plan stays intact. |
| `SP-0011` | `StudyPlanEntry` non-403 error alert & retry recovery | **PARTIAL** | No (polish note) | Node unit tests + `StudyPlanEntry.jsx` audit PASS (`role="alert"`, bilingual message, retry increments `attempt`, refocus preserves loaded V3 state). **Limitation/Polish**: Live browser DOM/network test not run (`node_modules` absent); retry button lacks in-flight loading/disabled state. |
| `SP-0012` | Temporary program-wide free access window (`dentistry-benghazi` active vs `human-medicine` expired) | **PASS** | No | PostgreSQL test (`test_sp_0012...`) PASS: at 2026-12-13 15:00 Tripoli, `dentistry-benghazi` gets 200, `human-medicine` gets 403; at `BENGHAZI_FREE_ACCESS_ENDS_AT + 1s`, `dentistry-benghazi` gets 403. Note: dates are hardcoded in `free_access.py`. |
| `SP-0013` | Cohort-switch remount isolation on `/study-plan/*` (`key={user.id-user.cohort.id}`) | **PARTIAL** | No | Node unit tests (`verify_sp_p01_frontend.test.mjs`, `study-plan-offline.test.js`) + `App.jsx:877` audit PASS. **Limitation**: Live browser cohort-switch E2E test not executed in VM (`node_modules` absent). |
| `SP-0014` | Admin `/operations/admin/study-plan` frontend route guard (`study_plan.view`) | **PASS** | No | Frontend `authz.js` runtime test PASS + Backend PostgreSQL test (`test_sp_0014...`) PASS (`GET /api/v1/operations/admin/study-plan/overview` returns 403 for student, `Role.CREATOR`, `Role.MODERATOR`, and 200 for `Role.ADMINISTRATOR`). |
| `SP-0015` | Post-expiry Intelligence D20 read-only vs `plan-patches/<id>/rollback` asymmetry verification | **FAIL** | Yes | PostgreSQL test (`test_sp_0015...`) reproduced defect live: expired user gets 200 on `/intelligence/memory` (with `post_expiry_readonly_notice`), 403 on `/recommendations`, `/starmo/action`, `POST /plan-patches`, **yet `POST /api/v1/intelligence/plan-patches/<id>/rollback` returns 200 `status="rolled_back"` and mutates Study Plan items** because `p2_views.py:479-485` omits `_require_premium(user)`. |
| `SP-0366` | `StudyPlanEntry` distinguishes `getExams` 403 (`plan.examDenied`) vs 500 (`plan.examAccessError`) with `onRetryExams` | **PARTIAL** | Yes | Legacy `StudyPlan.jsx:217` + `studyPlanMessages.js` PASS (bilingual notices + retry button). **Defect**: V3 (`StudyPlanEntry.jsx:79`) does NOT pass `examNotice` or `onRetryExams` to `<StudyPlanV3>`, so a `getExams` 500 silently renders `examPeriods=[]` with no retry UI. Live browser DOM test also pending. |

## Discovered Defects & Recommended Modifications (Pending Owner Approval)

1. **`SP-0015` [HIGH — Entitlement Security Asymmetry]**: Add `_require_premium(request.user)` to `StudentPlanPatchRollbackView` in `backend/apps/intelligence/p2_views.py:479-485` (unless owner explicitly approves post-expiry rollback as a permanent user undo right, in which case document it explicitly in contract & tests).
2. **`SP-0366` [MEDIUM — V3 Silent Exam Load Failure]**: Forward `examNotice` and `onRetryExams` props to `<StudyPlanV3>` in `frontend/src/studyPlan/StudyPlanEntry.jsx:79` and render a compact retry notice inside V3 when `getExams` fails with 5xx.
3. **`SP-0003` [MEDIUM — Brittle Frontend Plan-Code Prefix]**: Replace `plan_code?.startsWith("tripoli_y2_questions_")` in `frontend/src/components/auth/ProtectedRoute.jsx:152` with entitlement-based detection (has questions grant, lacks `content.premium`).
4. **`SP-0007` [LOW/MEDIUM — Dead Shadow Preview UI & Unimplemented Shadow Runner]**: Either remove the unreachable `Shadow Preview` badge from `StudyPlanV3.jsx` (and clarify in Admin UI that `shadow_mode` currently disables student V3 access) OR implement a real background shadow comparison job.
5. **`SP-0008` [LOW/MEDIUM — Missing Base/Production Env Setting Declarations]**: Declare `STUDY_PLAN_V3_ENABLED` and `STUDY_PLAN_V3_USER_IDS` with safe defaults in `backend/config/settings/base.py` so ops env overrides behave consistently across staging and production.
6. **`SP-0001` [LOW — Route Allowlist Consistency]**: Align `frontend/src/lib/authz.js` with `App.jsx:877` (`/study-plan/*` vs exact `/study-plan`) so subpaths either work consistently or redirect cleanly to `/study-plan`.
7. **`SP-0011` [LOW — Retry Button Busy Feedback]**: Show a brief loading/disabled state on the "Try again" button in `StudyPlanEntry.jsx:88` while retrying after a non-403 error.

## Verification Limitations

- Live browser DOM/Playwright execution (`SP-0011`, `SP-0013`, `SP-0366`, and visual redirect confirmation for `SP-0001`) could not run inside this VM because `frontend/node_modules` is not installed and application files were kept strictly untouched. All backend/PostgreSQL and Node.js unit/runtime checks were executed live with real evidence.
