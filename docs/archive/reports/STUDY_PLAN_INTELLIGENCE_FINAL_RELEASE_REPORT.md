# Study Plan & Intelligence — Final Release Verification Report (`0.1.6`)

- **Branch:** `0.1.6` (verified on top of `eb014bf`, preserving concurrent Starmo development)
- **Database:** PostgreSQL 18.4 (`lockin-db-1`, not SQLite)
- **Browsers:** Chromium `145.0.7632.6` and WebKit `26.0` (Playwright)
- **Date:** 2026-12-14 UTC

---

## 1. Release Verdict

| Scope | Verdict | Rationale |
|---|---|---|
| **Local Readiness (Study Plan V3 & Lock-in Intelligence)** | **GO (with bounded caveats)** | All 14 new PostgreSQL 18.4 regression tests pass, 331 existing backend tests pass with 0 regressions, frontend `src/studyPlan/` lint + 728 unit tests + production build pass, all 5 live hardening scenarios + 5-student Chromium/WebKit concurrency + scheduler restart + XP reconciliation pass, and Autonomous AI Student Simulation 1.0 rerun matches/improves baseline. |
| **Staging / Production Readiness** | **PENDING STAGING VALIDATION** | All validation in this report was executed locally against Docker Compose. No Staging deployment, Staging smoke test, or Staging suppression-ledger initialization was run. Do not deploy to Production until Staging verification completes. |
| **Starmo Live AI** | **BLOCKED (By Design)** | `GOOGLE_AI_STUDENT_APPROVED = False` and the saved provider API key returns HTTP 400. Concurrent Starmo changes (`eb014bf`) were preserved untouched. |

---

## 2. Verified Fixes & Defects Caught During Final Verification

### Hardening fixes from `c028560` (now verified)
- **Intelligence:**
  - User- and mode-scoped `reading_progress` (`rm`/`ws`) and `companion_saved` idempotency keys (`backfill.py`) — eliminates cross-user and mode-toggle HTTP 409 conflicts.
  - Standardized `question:{id}` item keys (`backfill.py`) and multi-format `is_unseen` lookup (`bundles.py`).
  - 24h same-item decay counts distinct `event_id` instead of concept fan-out rows (`outbox.py`).
  - `StudentRecommendationsView` excludes actively snoozed interventions (`snoozed_until > now`) (`p2_views.py`).
  - `respond_to_intervention` rejects terminal statuses (`DISMISSED`, `COMPLETED`, `EXPIRED`) with `ValueError`; `evaluate_concept_for_user` preserves `auto_bundle_id` in `payload`; `DirtyConceptQueue` uses exponential backoff and drops poison rows after 5 failed attempts (`decision_engine.py`).
- **Scheduler (P0):**
  - Bounded per-job leases (`60s–180s`) in `run_operations_scheduler.py` instead of the global `7200s` default.
- **Written Questions & XP:**
  - `WrittenQuestion.clean()` rubric schema validation (`questions/models.py`), defensive `.get()` grading (`written_grading.py`, `written_views.py`), atomic `WrittenAnswerView` event emission, and `GRADE_FINALIZED` / `GRADE_CORRECTED` events in `AdminWrittenGradeView`.
  - `xp.services.rebuild_balance` locks `XpBalance` with `select_for_update()` before aggregating `XpTransaction`.
- **Study Plan V3:**
  - Single-active-plan MVP guard on `update_study_plan` and `resume_study_plan`; `include_companion` triggers replan; `pause_study_plan` rejects completed/archived plans and past dates (`v3_services.py`).
  - `v3_calendar_payload` hides `PAUSED` items; `v3_today_payload` `rescue_active` counts active plans only; `dismiss_task` dismisses overdue open items; `replace_task` restricts candidates to active unsuppressed `PlanTaskLink` within `available_minutes`.
  - `replan_user_v3` auto-completes expired non-continuous plans (`all_plans_expired`); `run_replan_tick` auto-resumes due paused plans (`runner_v3.py`).
  - Exam-date and content-publication signals (`ExamPeriod`, `ExamSchedule`, `ExamSyllabusScope`, `LearningObject`, `LearningObjectAsset`, `SheetDifficultyProfile`) mark affected plans due (`integrations_v3.py`).
  - Batched analytics queries in `mastery_v3.py` and prefetches in `v3_views.py`.
- **Frontend:**
  - Synchronous double-click `busyRef` guard, 10s focus-refresh cooldown, per-user `<StudyPlanV3 key={user?.id}>` remount, and hidden Pause button for completed/archived plans (`StudyPlanEntry.jsx`, `StudyPlanV3.jsx`).
- **Reverted in `c028560`:**
  - Partial anchor re-verification hook on republish (`content/services.py`, `questions/services.py`) remained reverted.

### Additional bugs caught and fixed during this verification pass
1. **`integrations_v3.py:mark_affected_plans_due`**:
   - Replaced `qs.update(...)` after `.distinct()` with `StudyPlan.objects.filter(pk__in=qs.values("pk")).update(...)` to avoid Django `TypeError` on joined/distinct updates.
   - Fixed `sheet_id` lookup to match ancestor `AcademicNode.path` prefixes (including trailing-slash `/.../` paths) in addition to exact `source_node_id`, so sheets attached to child lesson/unit nodes under a subject trigger active-plan replans.
2. **`runner_v3.py:run_replan_tick`**:
   - Expanded auto-resume coarse prefilter from `paused_until__lte=today_utc` to `paused_until__lte=today_utc + timedelta(days=1)` so UTC+2 (`Africa/Tripoli`) students resume at their local midnight.
   - Replaced `except Exception: errors += 0` with explicit handling: `DRFValidationError` (expected single-active-plan conflict) leaves the plan paused cleanly, while unexpected exceptions increment `errors += 1`.

---

## 3. Automated Validation Evidence

### Django Checks, Migrations & Backend Lint
- `python manage.py check`: **PASS** (`System check identified no issues (0 silenced)`).
- `python manage.py makemigrations --check --dry-run`: **PASS** (`No changes detected`).
- `python manage.py migrate --check`: **PASS** (exit 0, all migrations applied).
- `ruff check` on all new/modified backend files in this pass: **PASS** (`All checks passed!`; `p2_views.py` retains 2 pre-existing `S101 assert` lints outside our diff).

### Backend Tests (PostgreSQL 18.4)
- **New regression suites** (`backend/apps/study_plans/tests/test_release_hardening_regressions.py` and `backend/apps/intelligence/tests/test_release_hardening_regressions.py`):
  - **14/14 PASSED** in `6.17s` on PostgreSQL 18.4.
- **Full domain suite** (`apps/study_plans`, `apps/intelligence`, `apps/questions`, `apps/xp`, `apps/operations_integrations`):
  - **331 passed**, 12 failed, 1 error — **0 regressions** introduced by `c028560` or this pass.
  - All 12 failures / 1 error are pre-existing:
    - 3 `study_plans` multi-plan tests predating `STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=True`.
    - 2 `intelligence` plan-patch tests predating `INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED=False`.
    - 6 `test_mvp_launch_quick_fixes.py` tests passing read-only `is_email_verified` to `create_user`.
    - 1 `test_pkg5_ai.py::test_t20_concurrent_assistant_quota_cannot_exceed_5` + 1 `test_written_exams.py::test_concurrent_starts_use_one_attempt` (`xdist` / transactional DB isolation).

### Frontend Lint, Unit Tests & Production Build
- `npx eslint --max-warnings 0 src/studyPlan/`: **PASS** (`0 errors, 0 warnings`). Full-repo `pnpm lint` reports 21 pre-existing issues in unrelated files (`ExpressiveRoutes`, `ContinuousA4Pdf`, `StarmoLivingLab`, etc.).
- `pnpm test`: **728 passed** (1 failure on `public-knowledge-dev.test.js` solely due to `Port 5173 is already in use` by the running Docker frontend container).
- `pnpm build`: **PASS** in `22.95s` (Vite production bundle + PWA `dist/service-worker.js` with 233 precached entries).

---

## 4. Live Hardening, Concurrency & Browser Validation (PostgreSQL 18.4 + Chromium + WebKit)

### Expanded Hardening Scenarios (Isolated `sim.student1–5@lockin.test`)
| Scenario | Result | Evidence |
|---|---|---|
| P0 Reading Progress (cross-user + mode toggle) | **PASS** | 3/3 `PATCH` returned `200` (0× `409`), 3 `reading_progress` events stored across 2 users |
| Missed Days, Rescue Mode, Overdue Dismiss & Expiry | **PASS** | Tight plan entered rescue (`true`), overdue item dismissed (`0` remaining), expired plan auto-completed (`all_plans_expired`, `rescue_active=false`), new exam plan created (`201`) |
| Plan Lifecycle (Pause, Calendar Hide, Single-Active Guard, Auto-Resume) | **PASS** | Pause `200`, `0` paused items in calendar, conflicting resume blocked (`400`), `run_replan_tick` auto-resumed after conflict cleared (`status=active`, `errors=0`, `370ms`) |
| Admin Exam-Date & Content-Publication Signals | **PASS** | `exam_signal_due=true`, `target_updated=true` after tick (`611ms`, `errors=0`), `content_signal_due=true` |
| Repeated Mistakes, Snooze Hiding, Terminal Guard & Subscription Expire/Restore | **PASS** | Intervention created, snoozed hidden, terminal transition rejected, expired subscription `403`, restored `200` |

### Bounded 5-Student Concurrency + Scheduler Restart + Data Integrity
- **Concurrency burst:** 5 isolated students simultaneously (4 Chromium + 1 WebKit), 30 concurrent API requests + concurrent `run_replan_tick` + mid-flight `docker restart lockin-intelligence-scheduler-1`:
  - **PASS (`0` errors)**, total wall time `16,639ms`, API latency min `1743ms` / p50 `6770ms` / p95 `9320ms` / max `9513ms` (single-process Django dev server under simultaneous restart).
- **Outbox recovery after restart:** `22/22` `LearningEvent` rows processed (`pending=0`, `processing=0`, `done=22`, `failed=0`, `dead_letter=0`).
- **Authoritative XP ledger reconciliation:** `5/5` students exact match (`XpTransaction` sum == `XpBalance` before rebuild == `XpBalance` after `rebuild_balance`).
- **Scheduler job health (after fixing local `backend/media/_privacy_suppression_ledger` permissions created by host pytest):**
  - `intelligence_outbox_fast`: `succeeded` (`28ms`)
  - `intelligence_decisions`: `succeeded` (`8ms`)
  - `study_plan_replan_tick`: `succeeded` (`20ms`)
- **Container footprint (post-burst):**
  - `lockin-backend-1`: `208.9MiB` (`5.32%` CPU)
  - `lockin-db-1`: `165.4MiB` (`0.39%` CPU)
  - `lockin-intelligence-scheduler-1`: `106.3MiB` (`0.00%` CPU)
  - `lockin-operations-scheduler-1`: `109.1MiB` (`0.00%` CPU)
  - `lockin-frontend-1`: `435.5MiB` (`0.23%` CPU)

---

## 5. Autonomous AI Student Simulation 1.0 — Baseline vs. Post-Hardening Comparison

| Metric | Baseline (`02a4a27`) | Post-Hardening (`0.1.6`) | Delta / Status |
|---|---|---|---|
| Plans generated | 5 | 5 | Parity |
| Plan generation latency (p50 / max) | `1331ms` / `2040ms` | `1363ms` / `2186ms` | Parity |
| API latency (p50 / p95) | `216ms` / `927ms` (115 calls) | `210ms` / `1011ms` (114 calls) | Parity (p50 faster) |
| Page load latency (p50 / max) | `2217ms` / `4672ms` (14 loads) | `2241ms` / `4439ms` (14 loads) | Parity |
| Plan revisions | 9 | 9 | Parity |
| Learning events processed / pending / DLQ | `42 / 0 / 0` | `42 / 0 / 0` | Parity |
| Concept states / interventions | `4 / 1` | `4 / 1` | Parity |
| Profiles with `last_activity_at` | `2 / 5` | `5 / 5` | **Improved** |
| Browser console errors | 35 (pre-existing) | 35 (pre-existing) | 0 new errors |

---

## 6. Remaining Findings & Limitations (Classified)

- **P0 (Release Blockers):** None in Study Plan V3 or Lock-in Intelligence locally.
- **P1 (Must resolve before Production):**
  - Execute Staging deployment and run bounded Staging smoke tests (including verifying `intelligence_suppression_sync` with an initialized Staging suppression ledger).
  - Track/update the 12 pre-existing backend tests that predate MVP single-active-plan and plan-patch fences or use obsolete `is_email_verified` kwargs.
- **P2 (Minor / Hygiene):**
  - 2 pre-existing `S101 assert` statements in `backend/apps/intelligence/p2_views.py` and 21 pre-existing frontend eslint errors in unrelated non-Study-Plan modules.
  - Re-seed any legacy written-question fixtures through the validated import/admin service where needed.
- **P3 (Future):**
  - Beginning-mode `beg_cap` dead code in `scheduler_v3.py`.
  - Starmo live AI provider activation remains gated behind `GOOGLE_AI_STUDENT_APPROVED` and a valid provider key.
