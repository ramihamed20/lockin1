# Study Plan 3.0 — Execution Ledger (SP01–SP40, F01–F32, T01–T24)

> The rows below are historical. Use the repair matrix for the current PR head, repaired findings, and checks still open. [Repair evidence](STUDY_PLAN_3_REPAIR_MATRIX.md).

**Repository:** `ramihamed20/lockin1`  
**Branch:** `feat/study-plan-v3`  
**Base Commit:** `7d19bfd419ce4fc25562fa3d2fe38f5198c282e2` (`fix/stage01-ci-baseline`)  
**Code Head Verified:** `4e5bd28` (prior to docs commit)  
**Rebuilt From Evidence:** 2026-11-29 (reconstructed directly from git commits, files, PostgreSQL 18.4 runs, and Node/Vite checks; no unverified claims carried over)

> **Status Legend:** `PASS` = acceptance criteria verified by real code + passing tests/measurements on this branch; `BLOCKED` = requires external hardware, live VPS access, live Cloudflare AI budget/credentials, or owner approval to execute Shadow/Pilot/Production stages.

---

## 1. Commit Chain on `feat/study-plan-v3`

| Order | SHA | Package / Scope |
|---|---|---|
| Base | `7d19bfd4` | `fix/stage01-ci-baseline` |
| 1 | `59b3df60` | PKG-1: baseline safety, entitlements, N+1, offline sync (`SP01–SP05`) |
| 2 | `ebc1229a` | PKG-2: v3 domain models, shared pool, 960m availability, rollback, backfill (`SP06–SP11`) |
| 3 | `c1921888` | PKG-3: decomposed workload, `O((D+N) log N)` scheduler, Rescue hysteresis, Welcome-Back, staggered tick (`SP12–SP16`) |
| 4 | `8717ccb6` | PKG-4: global 80% Active Study, 3-fail remediation cap, >100k stratified sampler, horizon review, PDF page map, mastery engine (`SP17–SP24`) |
| 5 | `22805821` | PKG-5: Cloudflare AI gateway, 48h fingerprinted analysis fallback, typed 5/day Assistant with `confirm_token` (`SP25–SP29`) |
| 6 | `84781e1e` | PKG-6 backend: Admin 3.0 Study Plan views, RBAC, k-anonymity, v3 reminders (`SP32–SP33` backend) |
| 7 | `59757df0` | PKG-6 student UI & contract polish: `StudyPlanV3` 5 sections + lazy Wizard/Analytics/Assistant, v3 task pin/reschedule, assistant status, exact batch & Active Study range deep links, offline v3 progress (`SP30–SP32, SP34`) |
| 8 | `d7400267` | PKG-6 Admin 3.0 UI & frontend tests: `StudyPlanAdmin.jsx`, RBAC navigation/route wiring, `study-plan-v3.test.js` (`SP33`) |
| 9 | `4e5bd28` | Focus & offline contract alignment preserving `startManagedActiveStudy` signature while forwarding page range |

---

## 2. Task-by-Task Ledger (`SP01–SP40`)

| ID | Package | Status | Commit(s) | Key Files | Refs (F / T / RQ) | Verification Evidence | Remaining Risks / Notes |
|---|---|---|---|---|---|---|---|
| SP01 | PKG-1 | `PASS` | `59b3df60`, `4e5bd28` | Repo audit + `docs/STUDY_PLAN_3_EXECUTION_LEDGER.md` | A00, F01–F32 | Verified HEAD, base `7d19bfd4`, branch isolation, classified pre-existing `pwa-icons.test.js:339` nginx mismatch outside Study Plan scope | None |
| SP02 | PKG-1 | `PASS` | `59b3df60` | `study_plans/views.py`, `serializers.py`, `models.py`, `evidence.py`, `0018_pkg1_dismissed_and_evidence_index.py` | F24, F25, F26, T16, T17 | `test_pkg1_baseline.py` (7 PG tests), `test_pkg6_admin_notifications.py` (client `superseded` 400) | None |
| SP03 | PKG-1 | `PASS` | `59b3df60` | `entitlements/access_permissions.py`, `administration/catalog.py`, `administration/migrations/0009_study_plan_capabilities.py`, `admin_control/services.py`, `frontend/src/features/admin/System.jsx` | F14, F22, F30, T19, RQ19, RQ20 | `biweekly` protected, `content.premium` enforced, `study_plan.view/manage/rollout` seeded, AuditLog filter `system_configuration` & `study_plan` fixed | None |
| SP04 | PKG-1 | `PASS` | `59b3df60`, `59757df0` | `study_plans/views.py`, `reading_preview.py`, `v3_services.py` | F13, F27 | PG 18.4 `v3_today_payload` = 10 SQL queries, 0 writes, p50 32.9ms; `test_pkg6_admin_notifications.py` max-query assertion passes | 10 queries vs ideal <=8 due to 2 empty `prefetch_related` relations; p95 59.3ms well below 150ms |
| SP05 | PKG-1 | `PASS` | `59b3df60`, `59757df0` | `focus/services.py`, `offline/sync.py`, `frontend/src/offline/studyPlan.js` | F30, F31, T20–T22 | Overlap prevention + `/offline/sync/` + v3 progress path validation; `offline-mode.test.js` & `study-plan-offline.test.js` pass | Live multi-device physical iOS offline test remains `BLOCKED` (SP37) |
| SP06 | PKG-2 | `PASS` | `ebc1229a` | `study_plans/v3_models.py`, `0019_study_plan_v3_domain.py`, `v3_serializers.py`, `urls.py` | F19, RQ01–RQ20 | 16 additive tables, expand-only migration, `makemigrations --check --dry-run` clean, v1/v2 routes preserved | None |
| SP07 | PKG-2 | `PASS` | `ebc1229a` | `study_plans/v3_services.py`, `exam_models.py` | F19, F32, T03, T10, T14, RQ01, RQ03 | Custom date without `ExamPeriod`, `include_future_sheets`, data-driven carryover, `studied_externally` exclusions (`test_pkg2_domain.py`) | None |
| SP08 | PKG-2 | `PASS` | `ebc1229a` | `study_plans/v3_services.py` (`upsert_pool_item`, `attach_reading_interval_to_plan`) | F19, T10, T11, RQ10 | Shared `TaskPoolItem` + M:N `PlanTaskLink` + interval deduplication (`1-10` & `6-15` -> only gap `11-15`) verified on PG 18.4 | None |
| SP09 | PKG-2 | `PASS` | `ebc1229a` | `study_plans/v3_services.py`, `v3_serializers.py`, `models.py` | F03, F17, T02, T11, RQ04, RQ12 | 960m technical cap, >480m explicit confirmation gate, 5->4 sheet difficulty mapping with legacy preservation (`test_pkg2_domain.py`) | None |
| SP10 | PKG-2 | `PASS` | `ebc1229a`, `59757df0` | `study_plans/v3_services.py`, `v3_views.py` | F11, F24, F25, T16, T17, T20, RQ13 | Tombstones, shared-plan selective suppression, future-only rollback preserving completed items & evidence, `PATCH /v3/tasks/<id>` pin/reschedule with 409 conflict | None |
| SP11 | PKG-2 | `PASS` | `ebc1229a` | `study_plans/management/commands/backfill_study_plan_v3.py` | T22, RQ20 | PG 18.4 rehearsal: `--dry-run` mutated 0 rows; run 1 created 1 plan + 5 pool items; run 2 created 0 (strictly idempotent) | None |
| SP12 | PKG-3 | `PASS` | `c1921888` | `study_plans/workload_v3.py` | F03, T01, RQ04 | Decomposed `W_read + W_active + W_normal + W_past + W_written + W_final + W_review + W_companion_optional`, residual `H` shrinkage, low-confidence priors (`test_pkg3_scheduler.py`) | Empirical parameter calibration awaits Shadow/Pilot data |
| SP13 | PKG-3 | `PASS` | `c1921888` | `study_plans/scheduler_v3.py` | F04, F18, T07, RQ07 | PG Lab bench: 500u p95 7.83ms (<25ms), 2000u p50 37.74ms, 5000u p50 61.57ms (vs legacy 11,336ms), 0 capacity/deadline/pin violations | None |
| SP14 | PKG-3 | `PASS` | `c1921888` | `study_plans/scheduler_v3.py` | F08, F18, T08, T11, RQ08, RQ11 | Rescue hysteresis (`<0.90` enter / `>=1.00` exit), 100h/50h deficit -> 1200m past-years & 0m optional; 40% post-exam capacity only when `ends_at` exists & for other subjects | 40% post-exam & hysteresis thresholds are engineering defaults subject to Pilot calibration |
| SP15 | PKG-3 | `PASS` | `c1921888` | `study_plans/scheduler_v3.py`, `v3_services.py` | F02, F15, T02, T13, RQ01, RQ13 | Beginning gradual cap respects rest/capacity, Custom Hybrid protects manual/pinned, Welcome-Back after 4-day silent absence (`test_pkg3_scheduler.py`) | None |
| SP16 | PKG-3 | `PASS` | `c1921888` | `study_plans/runner_v3.py`, `run_study_plan_v3_tick.py`, `run_operations_scheduler.py` | F11, F23, T12, T20, T21, RQ09 | Staggered 24h `next_replan_at`, bounded batch `skip_locked`, immediate `pull_next_available_task`, fallback resilience (`test_pkg3_scheduler.py`) | Production tick duration under live VPS load remains `BLOCKED` (SP37) |
| SP17 | PKG-4 | `PASS` | `8717ccb6`, `59757df0`, `4e5bd28` | `focus/managed_active_study.py`, `focus/views.py`, `focus/serializers.py`, `frontend/src/offline/activeStudy.js`, `api/focus.js`, `CatalogFocusWorkspace.jsx`, `usePlannedSourceNavigation.js` | F16, T05, RQ06 | Global 80% (`correct*100 >= total*80`) for new attempts while preserving historical attempts; page range `[page_start, page_end]` wired end-to-end; 30/30 `test_managed_active_study.py` + `active-study-student.test.js` pass | Global release gate requires owner sign-off prior to prod rollout |
| SP18 | PKG-4 | `PASS` | `8717ccb6` | `study_plans/remediation_v3.py`, `integrations_v3.py` | F16, T04, T05, RQ06 | Targeted weak-page remediation task, strict 3-consecutive-failure cap transitions to `remediation_capped` without granting mastery (`test_pkg4_integrations.py`) | None |
| SP19 | PKG-4 | `PASS` | `8717ccb6`, `59757df0` | `study_plans/question_sampler_v3.py`, `questions/models.py`, `0006_question_v3_sampler_and_retry.py`, `content/views.py`, `frontend/src/pages/Questions.jsx`, `api/catalogWorkspace.js` | F05, F12, F28, T09, RQ07 | 100,000 rows in PG 18.4: `Index Only Scan using qver_sampler_strat_idx`, `Execution Time: 0.223 ms`, full 20-q stratified batch p50 `36.15 ms` / p95 `59.73 ms`; exact `?plan_task=` launch wired end-to-end | None |
| SP20 | PKG-4 | `PASS` | `8717ccb6`, `59757df0` | `study_plans/integrations_v3.py`, `serializers.py` | F20, T06, T24, RQ05 | Capability resolver for reading, Active Study, normal/past questions, written, comprehensive exam, review, optional companion; zero Flash Cards anywhere | None |
| SP21 | PKG-4 | `PASS` | `8717ccb6`, `59757df0` | `study_plans/integrations_v3.py`, `v3_services.py` | F06, F07, F25, T04, T06, T12, T20, RQ14 | Partial page progress (7/10), retry logging with 0 duplicate XP, event-driven completion, concurrent idempotent receipt proof (`4 calls -> 1 StudyEvidence`) | None |
| SP22 | PKG-4 | `PASS` | `8717ccb6` | `review/policy.py`, `progress/selectors.py` | F29, T15, RQ08 | Unified `apps.review` with 1/3/7/14d horizon-compressed intervals; legacy `QuestionReview` preserved without deletion (`test_pkg4_integrations.py`) | None |
| SP23 | PKG-4 | `PASS` | `8717ccb6` | `study_plans/page_mapping_v3.py` | F21, T14, RQ14 | Text SHA-256 + visual perceptual hash matching; 1-to-1 exact transfer vs ambiguous/visual-drift review flag (`test_pkg4_integrations.py`) | None |
| SP24 | PKG-4 | `PASS` | `8717ccb6` | `study_plans/mastery_v3.py` | F10, T01, T05, T06, RQ15, RQ16 | Strictly separates Task Completion, Verified Coverage, Declared External, Bayesian Mastery (`insufficient_data` when n<10), Readiness 0–100, Schedule Risk (`test_pkg4_integrations.py`) | None |
| SP25 | PKG-5 | `PASS` | `22805821` | `study_plans/analysis_v3.py`, `v3_views.py` | RQ16 | Persistent `StudentLearningProfile`, numeric evidence summary only (zero raw PDF/PII sent), privacy reset endpoint `POST /v3/profile/reset` (`test_pkg5_ai.py`) | None |
| SP26 | PKG-5 | `PASS` | `22805821` | `study_plans/ai_gateway.py`, `analysis_v3.py`, `run_study_plan_ai_tick.py`, `run_operations_scheduler.py` | F23, T18, RQ09 | Reuses Cloudflare Workers AI pattern, 12s timeout, atomic budget, circuit breaker, 48h input fingerprint dedup, zero DB lock during HTTP (`test_pkg5_ai.py`) | Live Cloudflare AI latency & token cost require staging credentials (`BLOCKED` in SP37) |
| SP27 | PKG-5 | `PASS` | `22805821` | `study_plans/analysis_v3.py` | T18, RQ09, RQ16 | Deterministic local 48h fallback report updates even when AI is off/failing; unchanged fingerprint skips AI call (`test_pkg5_ai.py`) | None |
| SP28 | PKG-5 | `PASS` | `22805821`, `59757df0` | `study_plans/assistant_v3.py`, `v3_views.py` | T18, T19, T20, RQ17, RQ18 | Typed action allowlist, prompt-injection defense, atomic 5/day account quota (PG 18.4 proof: 8 parallel -> 5 ok + 3 HTTP 429), short-lived `confirm_token` bound to account & revision | None |
| SP29 | PKG-5 | `PASS` | `22805821`, `84781e1e` | `study_plans/ai_gateway.py`, `admin_views.py` | RQ19 | Token/latency/fallback telemetry stored in `StudyPlanAIBudget` & `AnalysisRun`, surfaced in Admin 3.0; fail-closed until `ai_monthly_budget_approved=True` | Owner budget ceiling approval required before live AI activation |
| SP30 | PKG-6 | `PASS` | `59757df0` | `frontend/src/studyPlan/StudyPlanEntry.jsx`, `frontend/src/studyPlan/v3/*` | F31, T23, RQ17 | 5 student sections (Today/Plan/Task Pool/Analytics/Settings) + multi-step Wizard (ExamPeriod & Custom Date, Beginning/Normal/Custom, >8h confirm); Vite build + lint + tsc + `study-plan-v3.test.js` pass | Real physical iOS/iPad browser verification remains `BLOCKED` (SP37) |
| SP31 | PKG-6 | `PASS` | `59757df0`, `4e5bd28` | `StudyPlanV3.jsx`, `studyPlanV3.js`, `Questions.jsx`, `CatalogFocusWorkspace.jsx`, `serializers.py`, `v3_views.py` | F12, F16, T12, T16, T17, T24, RQ13 | Deep links for Reading/Active Study(range)/Questions(`plan_task`)/Written/Review/Companion; Pin/Defer/Dismiss/Restore/Replace/Manual(0 XP)/Progress/Rollback/Pause/Resume; 409 revision banner | None |
| SP32 | PKG-6 | `PASS` | `84781e1e`, `59757df0` | `AssistantDrawer.jsx`, `AnalyticsPanel.jsx`, `reminders.py`, `test_pkg6_admin_notifications.py` | T18, T19, T21, RQ17, RQ18 | Live quota badge, `confirm_token` confirmation UI, 48h AI/fallback report display, v3 `daily_plan_briefing` projection (`test_pkg6_admin_notifications.py`) | None |
| SP33 | PKG-6 | `PASS` | `84781e1e`, `d7400267` | `admin_views.py`, `StudyPlanAdmin.jsx`, `adminControl.js`, `studioAreas.js`, `navigation.js`, `authz.js`, `OperationsAdmin.jsx` | F22, T19, RQ19 | Independent `study_plan.view/manage/rollout` RBAC, k-anonymity `N>=20`, Draft/Publish/Rollback configs, 4-level difficulty, cohort rollout, global AI kill switch, immutable AuditRecord | None |
| SP34 | PKG-6 | `PASS` | `59757df0`, `d7400267`, `4e5bd28` | `StudyPlanEntry.jsx`, `study-plan-v3.css`, `studyPlanV3Copy.js`, `offline/studyPlan.js` | F31, T22, T23 | Lazy-loaded v3 chunks (`StudyPlanV3` 13.51 kB gzip, `AnalyticsPanel` 1.77 kB, `AssistantDrawer` 2.00 kB, `PlanWizardModal` 2.77 kB; `index.js` 173.8 KiB, `index.css` 98.5 KiB); AR/EN parity; RTL logical CSS; PWA SW builds cleanly | Real iPhone/iPad Safari & WebKit CI runner remain `BLOCKED` (SP37) |
| SP35 | PKG-7 | `PASS` | `ebc1229a`, `4e5bd28` | `backfill_study_plan_v3.py`, PG 18.4 rehearsal | T22 | Fresh PG 18.4 migrate + `backfill --dry-run` (0 mutations) + idempotent apply + `pg_dump`/`pg_restore` across 100k questions & v3 tables (`PARITY=MATCH`, dump 2s, restore 14s) | Staging/prod DB rehearsal requires Staging access |
| SP36 | PKG-7 | `PASS` (Scoped) | `4e5bd28` | All Study Plan & Focus tests + frontend suite | T01–T24 | PG 18.4: 190/190 backend study_plans+Active Study tests pass; ruff 0 errors; mypy 0 errors (43 files); `makemigrations --check` clean; frontend: lint 0 warnings, tsc 0 errors, build+bundle budgets pass, 974/975 unit tests pass (1 pre-existing nginx baseline failure on `7d19bfd4`) | Full GitHub Actions CI run triggers upon Draft PR creation |
| SP37 | PKG-7 | `BLOCKED` (Partial Lab PASS) | `4e5bd28` | `docs/STUDY_PLAN_3_PERFORMANCE_REPORT.md` | T09, T20, T23 | **Lab PASS:** PG 18.4 100k `EXPLAIN ANALYZE` (0.223 ms), scheduler 135–5k, concurrency, bundle budgets. **BLOCKED:** Live VPS `resource-baseline.sh`, live staging 50–200 user load test, live Cloudflare AI 100-sample cost run, physical iPhone/iPad Safari testing | Requires Staging VPS, live AI key + budget, and physical iOS devices |
| SP38 | PKG-7 | `BLOCKED` | — | `docs/STUDY_PLAN_3_DEPLOYMENT_RUNBOOK.md` | — | 7-day Shadow Mode on Tripoli Dentistry Year 2 requires Staging/Production deployment and explicit owner authorization | Do not start without owner approval |
| SP39 | PKG-7 | `BLOCKED` | — | `docs/STUDY_PLAN_3_DEPLOYMENT_RUNBOOK.md` | RQ20 | 14-day Pilot on Tripoli Dentistry Year 2 requires verified production `StudentCohort.id`, Shadow sign-off, and owner approval | Do not start without owner approval |
| SP40 | PKG-7 | `BLOCKED` | — | `docs/STUDY_PLAN_3_DEPLOYMENT_RUNBOOK.md` | — | Gradual rollout & production release manifest require Pilot completion, AI-B review, and explicit owner deployment approval | Production untouched |

---

## 3. Audit Findings Traceability (`F01–F32`)

| Finding | Resolution on `feat/study-plan-v3` | Status |
|---|---|---|
| F01, F02 | Replaced naive rotation/uncapped Beginning with curriculum-driven `build_schedule_v3` respecting net capacity & rest days (`SP13, SP15`) | `PASS` |
| F03 | Decomposed workload estimator (`workload_v3.py`) + 4-level `SheetDifficultyProfile` + residual `H` shrinkage (`SP09, SP12`) | `PASS` |
| F04, F18 | Pressure-aware `O((D+N) log N)` heap scheduler + explicit activity weights + past-years priority + Rescue mode (`SP13, SP14`) | `PASS` |
| F05, F28 | Removed 10k cap & `order_by("?")`; added indexed `source_kind` (`qver_sampler_strat_idx`), `QuestionRetryLog`, and SQL stratified sampler verified on 100k PG rows (`SP19, SP21`) | `PASS` |
| F06, F07, F10 | Separated Attempted vs Correct vs Verified Coverage vs Declared External vs Bayesian Mastery vs Readiness vs Risk (`SP21, SP24`) | `PASS` |
| F08 | Added final review day reservation + configurable post-exam capacity (default 40%, 0 if no `ends_at`) for other subjects (`SP14`) | `PASS` |
| F09 | Bounded ordered habit queries & persistent `StudentLearningProfile` (`SP12, SP25`) | `PASS` |
| F11 | Added staggered 24h `run_study_plan_v3_tick` + `PlanRevision` + future-only rollback (`SP10, SP16`) | `PASS` |
| F12 | Added `?plan_task=` / `?question_ids=` exact batch launching in `CatalogSheetQuestionListView`, `task_start_url`, `catalogWorkspaceApi`, and `Questions.jsx` (`SP19, SP31`) | `PASS` |
| F13, F27 | Pure read-only `GET /v3/today`, `/v3/calendar`, `/v3/pool` with zero locks/writes and `select_related` optimization (`SP04`) | `PASS` |
| F14 | Preserved `content.premium` gate + added `CohortRolloutRule` + verified `questions-only`/expired 403 (`SP03, SP33`) | `PASS` |
| F15 | Kept Start Rescue isolated from Rescue Plan (`SP14, SP15`) | `PASS` |
| F16 | Enforced global 80% Active Study pass threshold on new attempts + page-range `[page_start, page_end]` launch & remediation (`SP17, SP18`) | `PASS` |
| F17 | Raised availability ceiling to 960m/day with mandatory confirmation >480m and separate session limit (`SP09`) | `PASS` |
| F19 | Built multi-plan `StudyPlan`, `PlanScope`, `PlanScopeExclusion`, `TaskPoolItem`, `PlanTaskLink`, shared availability (`SP06–SP08`) | `PASS` |
| F20 | Owner confirmed **zero Flash Cards** in scope; capability resolver falls back to Review Bank/Active Study/Companion without fabricating Flash Cards (`SP20`) | `PASS` |
| F21 | Added `PdfPageFingerprint` & `VersionPageMap` with text SHA-256 + visual hash ambiguity protection (`SP23`) | `PASS` |
| F22 | Built Admin 3.0 Study Plan Control Center (`StudyPlanAdmin.jsx` + 7 `/operations/admin/study-plan/*` endpoints + 3 capabilities + fixed AuditLog domain filter) (`SP03, SP33`) | `PASS` |
| F23 | Built lightweight Cloudflare AI gateway (`ai_gateway.py`) with 12s timeout, circuit breaker, atomic budgets, and bounded scheduler ticks (`SP26, SP29`) | `PASS` |
| F24, F25, F26 | Tombstone dismiss (`TaskPoolItem.State.DISMISSED`), early future task completion allowed, client `superseded` blocked (`SP02, SP10`) | `PASS` |
| F29 | Unified `apps.review` with 1/3/7/14d horizon-compressed policy while preserving legacy `QuestionReview` (`SP22`) | `PASS` |
| F30 | Protected `biweekly` under `PROTECTED_APP_ENTITLEMENTS`, prevented Focus/Lock-in overlap, timezone-aware boundaries (`SP03, SP05`) | `PASS` |
| F31 | Delivered 5-section Student UI, Assistant Drawer, lazy chunks, AR/EN RTL, v3 offline progress queue (`SP30–SP34`); WebKit/iOS physical device QA remains `BLOCKED` (`SP37`) | `PASS` (Code) / `BLOCKED` (Physical iOS) |
| F32 | Generalized carryover rules (`SP07`); live VPS Postgres 4GB tuning & `resource-baseline.sh` remain `BLOCKED` pending VPS access (`SP37`) | `PARTIAL / BLOCKED (VPS)` |
