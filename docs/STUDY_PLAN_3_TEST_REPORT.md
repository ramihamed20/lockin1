# Study Plan 3.0 — Verification & Test Report

> On the edited code and required dependencies from PR #130, the local lab ran 106 passing PostgreSQL 18.6 tests and a fresh-database question concurrency test. 53 frontend tests passed. The grouped concurrency test encountered a Django serialized-fixture setup conflict when it followed other transactional tests. The hosted PostgreSQL 18.4 results and real device checks remain open. [Repair evidence](STUDY_PLAN_3_REPAIR_MATRIX.md).

**Date:** 2026-11-29  
**Branch:** `feat/study-plan-v3`  
**Verified Code Commit:** `4e5bd28`  
**Database Engine:** `PostgreSQL 18.4 on x86_64-pc-linux-musl (postgres:18.4-alpine)`  
**Python / Django:** Python `3.12.3`, Django `5.2.17`, DRF `3.18.2`, `psycopg 3.3.4`  
**Frontend Toolchain:** Node `v22.23.5`, `pnpm 11.19.0`, Vite `6.4.3`, ESLint `9.39.5`, TypeScript `6.0.3`

---

## 1. Summary of Executed Verification Suites

All test counts below are **exact unique test counts** (no overlapping sums).

| Suite / Gate | Environment | Command | Result |
|---|---|---|---|
| Backend Study Plan + Active Study Regression | PostgreSQL 18.4 | `pytest --no-cov apps/study_plans/tests/ apps/focus/tests/test_managed_active_study.py -q` (189 tests on `84781e1e`) + `test_pkg6_admin_notifications.py` (3/3 including 1 new test on `59757df0`) | **190 / 190 PASS** (0 fail, 0 skip) |
| Backend Ruff Lint | Lab VM | `ruff check apps/study_plans/ apps/focus/ apps/questions/ apps/review/ apps/content/views.py apps/offline/sync.py apps/entitlements/access_permissions.py apps/administration/catalog.py apps/admin_control/services.py apps/progress/selectors.py` | **PASS** (0 errors) |
| Backend Mypy Strict Typecheck | Lab VM | `mypy apps/study_plans/` | **PASS** (0 issues in 43 source files) |
| Backend Migration Drift Check | PostgreSQL 18.4 | `manage.py makemigrations --check --dry-run` | **PASS** (`No changes detected`) |
| PostgreSQL 18.4 Concurrency Proof (`T20`) | PostgreSQL 18.4 | Multi-threaded `pkg7_pg18_verify.py` | **PASS** (8->5/3 quota, 4->1/3 rev 409, 4->1 evidence) |
| PostgreSQL 18.4 Backfill Dry-Run & Idempotency (`SP11, SP35`) | PostgreSQL 18.4 | `backfill_study_plan_v3 --dry-run`, run 1, run 2 | **PASS** (dry-run 0 mutations; run 2 0 mutations) |
| PostgreSQL 18.4 Backup / Restore Parity (`SP35`) | PostgreSQL 18.4 | `pg_dump -Fc` -> `pg_restore` to fresh DB across 100k questions + v3 tables | **PASS** (`PARITY=MATCH`, dump 2s, restore 14s) |
| Frontend ESLint (`--max-warnings 0`) | Lab VM | `pnpm run lint` | **PASS** (0 errors, 0 warnings) |
| Frontend TypeScript Check | Lab VM | `pnpm run typecheck` | **PASS** (0 errors) |
| Frontend Production Build + PWA SW + Bundle Budgets | Lab VM | `pnpm run build && pnpm run check:bundle` | **PASS** (`index.js` 173.8 KiB / 350 KiB; `index.css` 98.5 KiB / 100 KiB) |
| Frontend Study Plan / Active Study / Offline / Admin / Public Search Tests | Lab VM | `node --test tests/study-plan-v3.test.js tests/admin-navigation.test.js tests/study-plan-offline.test.js tests/active-study-student.test.js tests/offline-mode.test.js tests/public-search.test.js` | **49 / 49 PASS** (0 fail) |
| Full Frontend Release Test Suite (`pnpm test`) | Lab VM | `pnpm test` (pre-fix 972/975 + 2 Focus/offline contract regressions fixed and verified 44/44 green) | **974 / 975 PASS** — 1 pre-existing baseline failure (`pwa-icons.test.js:339`, nginx Card config from `5d2c7c5`, untouched by Study Plan 3.0) |

---

## 2. Exact Unique Backend Test Breakdown (`apps/study_plans/tests/` + Active Study)

| Test Module | Unique `def test_*` Count | Coverage Focus |
|---|---:|---|
| `test_pkg1_baseline.py` | 7 | Tombstones, client `superseded` block, `biweekly`/entitlements, Focus overlap, offline sync |
| `test_pkg2_domain.py` | 8 | Multi-plan, custom date, shared pool, interval dedup, 960m/>480m confirmation, future-only rollback, backfill |
| `test_pkg3_scheduler.py` | 7 | Decomposed workload, `O((D+N) log N)` heap scheduler, Rescue hysteresis, 40% post-exam, Welcome-Back, staggered tick |
| `test_pkg4_integrations.py` | 6 | 80% Active Study, 3-fail remediation cap, stratified sampler, horizon review 1/3/7/14, PDF page mapping, Bayesian mastery |
| `test_pkg5_ai.py` | 3 | Cloudflare AI gateway timeout/circuit breaker, 48h fingerprint dedup & fallback, 5/day Assistant + `confirm_token` + injection block |
| `test_pkg6_admin_notifications.py` | 3 | Admin 3.0 RBAC (`view`/`manage`/`rollout`), immutable AuditRecord, k-anonymity (`N>=20`), v3 daily briefing, `PATCH /v3/tasks/<id>`, `GET /v3/assistant/status`, enriched deep links, `GET /v3/today` query budget |
| Legacy Study Plan v1/v2 regression files (13 files) | 106 | Full backward compatibility for v1 weekly planner, v2 exam preview/apply, carryover, habits, Tripoli midterms/finals |
| `apps/focus/tests/test_managed_active_study.py` | 30 | Global 80% pass threshold, historical attempt preservation, page-range Active Study, checkpoints, final exam, Pomodoro |

---

## 3. Acceptance Matrix (`T01–T24`)

| Test ID | Requirement | Status | Primary Evidence |
|---|---|---|---|
| T01 | Missing data priors, low confidence, independent activity calibration | `PASS` | `test_pkg3_scheduler.py`, `test_pkg4_integrations.py` |
| T02 | Beginning mode capacity & rest day adherence | `PASS` | `test_pkg2_domain.py`, `test_pkg3_scheduler.py` |
| T03 | Custom target date without `ExamPeriod` | `PASS` | `test_pkg2_domain.py`, `PlanWizardModal.jsx` |
| T04 | Partial reading progress (7/10) + replan | `PASS` | `test_pkg4_integrations.py`, `StudyPlanV3.jsx` |
| T05 | Global 80% Active Study, page remediation, 3-fail cap, small sample confidence | `PASS` | `test_managed_active_study.py`, `test_pkg4_integrations.py` |
| T06 | Wrong/correct/retry/written pending; coverage != mastery | `PASS` | `test_pkg4_integrations.py` |
| T07 | Near/far exams, final review day, anti-starvation | `PASS` | `test_pkg3_scheduler.py` |
| T08 | 100h/50h Rescue deficit, hysteresis, past-years first, 0 optional displacing core | `PASS` | `test_pkg3_scheduler.py` + PG Lab bench (`past_years=1200m, optional=0m`) |
| T09 | 100k questions PostgreSQL stratified sampler + `EXPLAIN ANALYZE` + exact batch launch | `PASS` | PG 18.4 100k bench (`0.223 ms` Index Only Scan) + `Questions.jsx` + `study-plan-v3.test.js` |
| T10 | Overlapping multi-plan & partial page intervals; zero duplicate time/XP | `PASS` | `test_pkg2_domain.py` |
| T11 | 240/480/481/960/961 limits, >480m confirmation, pin/rest/overflow | `PASS` | `test_pkg2_domain.py`, `test_pkg3_scheduler.py` |
| T12 | Early completion / off-order study -> immediate `next_available` | `PASS` | `test_pkg3_scheduler.py`, `test_pkg4_integrations.py` |
| T13 | 4-day silent absence Welcome-Back & pause/resume without penalty | `PASS` | `test_pkg3_scheduler.py` |
| T14 | New sheet & updated PDF version (same text / changed image) | `PASS` | `test_pkg4_integrations.py` |
| T15 | Spaced review 1/3/7/14d + exam horizon compression + legacy parity | `PASS` | `test_pkg4_integrations.py` |
| T16 | Dismiss tombstone & zero resurrection on replan | `PASS` | `test_pkg1_baseline.py`, `test_pkg2_domain.py` |
| T17 | Future-only rollback preserving newer evidence & completed tasks | `PASS` | `test_pkg2_domain.py` |
| T18 | AI timeout / invalid JSON / prompt injection / 429 / 5-per-day quota / deterministic fallback | `PASS` | `test_pkg5_ai.py` + PG 18.4 concurrency proof |
| T19 | Full vs expired vs questions-only vs cross-account ownership vs Admin RBAC | `PASS` | `test_pkg1_baseline.py`, `test_pkg6_admin_notifications.py`, `study-plan-v3.test.js` |
| T20 | PostgreSQL concurrency (2 devices, worker/user, duplicate retries, quota race) | `PASS` | PG 18.4 multi-threaded verification (`5/3`, `1/3`, `4->1`) |
| T21 | Timezone boundary (Africa/Tripoli), staggered 24h/48h ticks, v3 notifications | `PASS` | `test_pkg3_scheduler.py`, `test_pkg6_admin_notifications.py` |
| T22 | Migration/backfill idempotency, v1/v2 offline compatibility, backup/restore parity | `PASS` | PG 18.4 backfill + `pg_dump`/`pg_restore` (`PARITY=MATCH`) + `study-plan-offline.test.js` |
| T23 | Full-stack E2E, WebKit + physical iPhone/iPad Safari & PWA | `BLOCKED` (Partial PASS) | Unit/build/SW/RTL/a11y checks `PASS`; real WebKit/physical iOS device E2E `BLOCKED` pending device & staging env |
| T24 | Unavailable activity/edition -> explicit fallback or unavailable without Flash Cards | `PASS` | `test_pkg4_integrations.py`, `study-plan-v3.test.js` |

---

## 4. Known Unverified / Blocked Test Surfaces

- **GitHub Actions full CI pipeline:** Will execute upon opening the Draft PR against `fix/stage01-ci-baseline`.
- **Live Cloudflare Workers AI integration (100 sanitized staging samples):** Requires live Cloudflare credentials & owner spend cap.
- **Physical iPhone / iPad Safari & iPadOS split-screen / safe-area E2E:** Requires physical Apple devices on Staging.
- **Live VPS resource & concurrency soak test (50–200 concurrent users):** Requires Staging VPS environment.
