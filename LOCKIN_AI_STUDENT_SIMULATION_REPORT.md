# Lock-in — Autonomous AI Student Simulation 1.0 Report

**Branch:** `0.1.6` (validated on top of commit `d6330ed` + `compose.yaml` PostgreSQL 18.4 volume mount fix)  
**Validation Scope:** **Local Docker Compose Validation** (real PostgreSQL 18.4, real Django 5.2.20 backend, real Vite/React frontend, real background scheduler workers, real Playwright Chromium & WebKit browsers — zero application mocking).  
**Staging Validation:** **Not executed** (all testing ran in an isolated local Docker Compose environment; no Staging or Production environments or real student accounts were touched).  
**Date:** 2026-12-13 (UTC)

---

## 1. Executive Summary & Verdict Matrix

| Validation Area | Status | Key Evidence |
|---|---|---|
| Docker Compose + PostgreSQL 18.4 boot | **PASS** (after fix) | Fixed release-blocking PG 18.4 mount in `compose.yaml` (`/var/lib/postgresql/data` -> `/var/lib/postgresql`); all 5 containers healthy |
| Test Dataset Seeding (via real services) | **PASS** | 5 isolated students (`content.premium`), 3 subjects, 6 original 10-page PDFs (60 pages, 24 WeasyPrint PDFs across University/Lock-in editions + optional summaries), 180 source-grounded questions (144 MCQ/TF + 36 Written), 6 `CanonicalConcept`s, 186 `ContentAnchor`s |
| Plan Creation UI (`PlanWizardModal` + `examPeriods`) | **PASS** | Student 1 created exam-period plan through the 4-step UI wizard (`#sp3-exam` visible, zero crash); 5/5 plans created (`201 Created`) |
| Chromium 145 & WebKit 26.0 Rendering | **PASS** | Zero uncaught `pageerror`s across all 5 personas; Focus PDF, Lock-in edition, optional `/summary`, Study Plan, Arabic RTL, Learning Memory, and Analytics all rendered |
| Exam Deadline & Day-Off Compliance | **PASS** | `131/131` scheduled exam-period tasks scheduled strictly before each subject's exam date (`0` violations); `0` tasks scheduled on Student 3's two days off |
| Answer Scoring, Written Grading & XP Accuracy | **PASS** | 32 MCQ/TF answers + 3 retries + 2 written attempts graded cleanly (`201 Created`); `0` XP on wrong answers; `0` duplicate XP on idempotent answer repost (`created=false`); half-XP first-retry bonus (`5 XP`) + `0 XP` on second retry |
| Learning Event & Outbox Pipeline | **PASS** | `42/42` learning events (`question_answered`, `question_retried`, `reading_progress`, `plan_task_completed`) processed (`outbox done=42, pending=0, failed=0, dead_letter=0`) |
| Background Workers (`intelligence` & `operations`) | **PASS** | Both scheduler containers ran continuously, ticking `intelligence_outbox_fast`, `intelligence_suppression_sync`, `intelligence_decisions`, and `study_plan_replan_tick` |
| Automatic Replanning & Plan Adaptation | **PASS** | High performer transitioned `beginning -> normal` with automatic task completion; struggling student received `+10` targeted review tasks & a `targeted_recovery` intervention; rest-day/defer/exclusion edits adapted cleanly |
| Study Plan Assistant (`/study-plan/v3/assistant/message`) | **PASS** | Returned `200 OK` in `479 ms` with live `explain_plan` summary |
| Starmo & Starsea Page-Aware Privacy Gate & Fallback | **PASS** | Both companions returned `200 OK` (`415 ms` / `269 ms`), enforced `GOOGLE_AI_STUDENT_APPROVED=False` privacy gate (`AIGatewayAuditLog: privacy_blocked / student_approval_required`), and served safe deterministic fallback |
| Live External Google AI LLM Generation | **BLOCKED** | Blocked by (1) intentional repo safety gate `GOOGLE_AI_STUDENT_APPROVED = False` in `backend/config/settings/base.py:436`, and (2) environment's saved `$GEMINI_API_KEY` returning HTTP `400 INVALID_ARGUMENT ("API key not valid")` from `generativelanguage.googleapis.com` |
| Staging Environment Validation | **BLOCKED** | Executed locally in Docker Compose; no Staging deployment/credentials were used in this run |

---

## 2. Environment & Architecture Verified

All services ran via Docker Compose (`compose.yaml` + isolated local simulation override):

- **Database:** `postgres:18.4-alpine` (`PostgreSQL 18.4 on x86_64-pc-linux-musl`) — **not SQLite**
- **Backend:** Django `5.2.20` (`config.settings.local`, `WRITTEN_EXAMS_ENABLED=true`, `GOOGLE_AI_ENABLED=true`) on `http://127.0.0.1:8000`
- **Frontend:** Vite/React SPA (`HashRouter`) on `http://127.0.0.1:5173`
- **Background Workers:**
  - `lockin-intelligence-scheduler-1`: `python manage.py run_operations_scheduler --only intelligence_outbox_fast,intelligence_suppression_sync,intelligence_decisions`
  - `lockin-operations-scheduler-1`: `python manage.py run_operations_scheduler` (including `study_plan_replan_tick`)
- **Playwright Browsers:**
  - **Chromium:** `145.0.7632.6`
  - **WebKit:** `26.0`

---

## 3. Independently Seeded Test Dataset

Seeded exclusively through Lock-in's real backend domain services (`create_managed_file`, `create_learning_object`, `submit_for_review`, `publish_catalog_learning_object`, `import_questions`, `create_canonical_concept`):

- **5 Isolated Student Accounts** (`sim.student1@lockin.test` … `sim.student5@lockin.test`) in cohort `sim-year-2`, each with an active `content.premium` `EntitlementGrant` and `CohortRolloutRule` enabled (`ai_enabled=True`, `assistant_enabled=True`).
- **3 Academic Subjects** under `ExamPeriod` *"Simulation Midterm Exams 2026"*:
  1. **Dental Anatomy** (`sim-dental-anatomy`) — Exam Date: `2026-12-20` (+7 days)
  2. **Oral Pathology** (`sim-oral-pathology`) — Exam Date: `2026-12-25` (+12 days)
  3. **Pharmacology** (`sim-pharmacology`) — Exam Date: `2026-12-31` (+18 days)
- **6 Original 10-Page PDF Sheets (60 total pages):**
  - Each sheet published in **University edition** and **Lock-in edition**, plus 2-page **University summary** and 2-page **Lock-in summary** (24 WeasyPrint PDFs, 12 active `CatalogDocument` records).
- **180 Source-Grounded Questions:**
  - **144 MCQ / True-False** (`72` `ai_sheet` + `72` `exam` imported via `import_questions` with `lockin_questions_v1` schema).
  - **36 Written Questions** (`explain` rubric-graded questions).
- **Knowledge Graph:** `6` published `CanonicalConcept`s and `186` approved `ContentAnchor`s (`sheet_page`, `question_version`, `written_question`).

---

## 4. Autonomous Student Simulations & Before-vs-After Plan Comparisons

### Student 1 — Amina Al-Mansoor (High Performer, Chromium Desktop)
- **Actions:** Created exam-period plan via the 4-step `PlanWizardModal` UI (verifying `examPeriods` selector renders without crash) with `include_lockin_summary=true` and `90 min/day`; opened Dental Anatomy University PDF in Focus Workspace; synced reading progress across pages `1 -> 2 -> 3` (`3/3` PATCH `200 OK`); answered `12/12` questions correctly (`140 XP`); verified idempotent duplicate POST returned `created=false` (`0 XP`); verified 1st retry awarded half-XP bonus (`5 XP`) and 2nd retry awarded `0 XP` (total `145 XP`); completed 1 task via `complete-manual` and 1 via `progress` (`mark_completed=true`); ran automatic replan (`615 ms`).
- **Before vs. After Plan Comparison:**

| Metric | Initial Plan | Subsequent Plan (After High Performance) | Logical Justification |
|---|---|---|---|
| Mode / Intensity | `beginning` / `balanced` | `normal` / `balanced` | Transitioned from onboarding (`beginning`) to `normal` after verified study activity |
| Scheduled Items | `34` | `32` (`-2`) | Completed/progressed work reduced remaining scheduled workload |
| Pool States | `scheduled: 25, pool_ready: 2` | `scheduled: 22, in_progress: 2, pool_ready: 2, completed: 1` | Automatic completion + manual/progress updates accurately reflected in pool state |
| Dental Anatomy Mastery | `None` (`insufficient_data`) | `85.29` (`low` confidence), `understanding_score=0.8922` (`improving`) | 12/12 correct answers + reading evidence raised mastery cleanly without overclaiming high confidence on 1 sheet |

- **Screenshots:**
  - ![Plan Wizard Exam Periods](artifacts/ai-student-simulation-1.0/01-student1-plan-wizard-exam-periods.png)
  - ![Student 1 Study Plan Today](artifacts/ai-student-simulation-1.0/02-student1-study-plan-today.png)
  - ![Student 1 Focus PDF Chromium](artifacts/ai-student-simulation-1.0/03-student1-focus-pdf-chromium.png)

---

### Student 2 — Bilal Ben-Ali (Struggling Student — Deliberate Mistakes, Chromium Desktop)
- **Actions:** Created exam-period plan (`60 min/day`, Mon–Fri, `include_lockin_summary=true`); deliberately answered `10 WRONG` (`0 XP`) and `2 RIGHT` (`20 XP`) in Oral Pathology; repeated a wrong answer via `/retry` (`0 XP`); submitted `2` weak written answers (verified `201 Created` after aligning seeded rubric JSON to `{"concept", "phrases", "weight"}`); processed Intelligence outbox (`204.18 ms`, 14 evidences created) and decisions (`623.85 ms`); triggered replan (`724 ms`); inspected `/memory` and `/study-plan?tab=analytics`.
- **Before vs. After Plan Comparison:**

| Metric | Initial Plan | Subsequent Plan (After 10 Deliberate Mistakes) | Logical Justification |
|---|---|---|---|
| Mode / Intensity | `beginning` / `balanced` | `normal` / `balanced` | Real study telemetry activated adaptive planning |
| Task Pool Total | `27` | `37` (`+10`) | 10 Review Bank items created from the 10 wrong answers were automatically injected into the study pool |
| Scheduled Items | `28` | `38` (`+10`) | All 10 targeted review items were scheduled before the Oral Pathology exam (`2026-12-25`) |
| Oral Pathology Mastery | `None` | `26.47`, `understanding_score=0.3235` (`needs_practice`) | Accurately flagged concept as `needs_practice` with `evidence_count=13` |
| Intelligence Intervention | None | `Smart recovery: Odontogenic Cysts & Periapical Pathology` (`targeted_recovery`, `priority_score=0.4317`, `baseline_score=0.2332`) | Justified targeted recovery intervention directly grounded in the weak concept |

- **Screenshots:**
  - ![Student 2 Learning Memory Weak Concept](artifacts/ai-student-simulation-1.0/04-student2-learning-memory-weak.png)
  - ![Student 2 Analytics Progress](artifacts/ai-student-simulation-1.0/05-student2-analytics-progress.png)

---

### Student 3 — Dina El-Sharif (Arabic RTL Schedule Changer — Defer, Rest Days & Days Off, Chromium Desktop)
- **Actions:** Created custom-date Arabic plan (*"خطة دينا الدراسية"*, `60 min/day`, 7 days/week, 1 day off `2026-12-16`); deferred task #1 to `+2d` (`deferOk=true`); dismissed task #2 and restored it (`dismissRestoreOk=true`); updated availability via `PUT /api/v1/study-plan/v3/availability` to `120 min/day`, removed Friday & Saturday as rest days (`weekdays=[0,1,2,3,6]`), and added a second day off (`2026-12-17`).
- **Before vs. After Plan Comparison:**

| Metric | Initial Plan | Subsequent Plan (After Rest Days, Defer & Capacity Change) | Logical Justification |
|---|---|---|---|
| Today's Tasks / Minutes | `2` tasks / `60 min` | `4` tasks / `120 min` | Doubling daily capacity immediately doubled today's scheduled minutes |
| Active Study Days Span | `10` days (`2026-12-13` to `2026-12-23`) | `5` days (`2026-12-13` to `2026-12-21`) | Higher daily capacity compressed the schedule while respecting rest days |
| Tasks on Days Off (`12-16`, `12-17`) | `0` | `0` | Hard constraint preserved: zero items scheduled on either day off |

- **Screenshot:**
  - ![Student 3 Arabic RTL Study Plan](artifacts/ai-student-simulation-1.0/06-student3-arabic-rtl-study-plan.png)

---

### Student 4 — Faisal Al-Ghariani (Outside-Plan Studier, Chromium Desktop)
- **Actions:** Created exam-period plan with `include_lockin_summary=false` (`21` pool items vs `27` when optional summaries are enabled); studied Pharmacology Sheet 1 directly outside the plan (`8/8` correct, `100 XP`, `understanding_score=0.8039`, `improving`); marked PH1 as `studied_externally` via `PATCH /api/v1/study-plan/v3/plans/<id>`.
- **Before vs. After Plan Comparison:**

| Metric | Initial Plan | Subsequent Plan (After Outside Study + Exclusion) | Logical Justification |
|---|---|---|---|
| Task Pool Total | `21` (summaries excluded) | `18` (`-3`) | Removing PH1 (`studied_externally`) cleanly pruned its 3 pool items without disturbing other subjects |
| Scheduled Items | `30` (`7` days) | `25` (`-5`, `6` days) | Replanned remaining subjects into fewer days while keeping exam deadlines intact |

---

### Student 5 — Huda Al-Fitouri (WebKit 26.0 + Lock-in Edition + Optional Summary + Starmo/Starsea AI)
- **Actions:** Created exam-period plan in **WebKit 26.0** with `edition="lockin"`, `include_lockin_summary=true`, `90 min/day`, 6 days/week; loaded Study Plan, Lock-in edition PDF workspace, and optional Lock-in `/summary` route in WebKit; tested `starmo` (Dental Anatomy p.1), `starsea` (Pharmacology p.1), and `study-plan/v3/assistant/message`.
- **Plan Observation:** Auto-selected `intensity=relaxed` (`35` scheduled items across `8` days, `27` pool items) — logically justified because `6 days/week × 90 min` comfortably exceeds the minimum required hours before exams.
- **AI Grounding Observation:**
  - `study-plan/v3/assistant/message`: **PASS** (`200 OK`, `479 ms`, returned structured `explain_plan` action + live summary).
  - `starmo` & `starsea` (`/api/v1/intelligence/starmo/message`): **PASS for privacy gate & deterministic fallback** (`200 OK`, `415 ms` / `269 ms`, logged `AIGatewayAuditLog` `status="privacy_blocked"`, `fallback_reason="student_approval_required"`). **BLOCKED for live LLM generation** because `GOOGLE_AI_STUDENT_APPROVED = False` in `backend/config/settings/base.py:436` and the environment's saved `$GEMINI_API_KEY` returned HTTP `400 INVALID_ARGUMENT ("API key not valid")` when probed against `generativelanguage.googleapis.com`.
- **Screenshots:**
  - ![Student 5 WebKit Study Plan](artifacts/ai-student-simulation-1.0/07-student5-webkit-study-plan.png)
  - ![Student 5 WebKit Lock-in PDF](artifacts/ai-student-simulation-1.0/08-student5-webkit-lockin-pdf.png)

---

## 5. Measurements Summary

### 5.1 Study Plan Generation Time (PostgreSQL 18.4)
| Student | Browser | Goal | Optional Summary | Pool Items | Scheduled Items | Latency |
|---|---|---|---|---|---|---|
| Student 1 | Chromium 145 | `exam_period` (UI Wizard) | Yes | 27 | 34 | **1,439 ms** |
| Student 2 | Chromium 145 | `exam_period` | Yes | 27 | 32 | **1,196 ms** |
| Student 3 | Chromium 145 | `custom_date` | Yes | 27 | 35 | **1,072 ms** |
| Student 4 | Chromium 145 | `exam_period` | No | 21 | 30 | **2,040 ms** |
| Student 5 | WebKit 26.0 | `exam_period` (`lockin`) | Yes | 27 | 35 | **1,331 ms** |

### 5.2 Page Loading Speed (Chromium vs. WebKit)
| Route | Chromium 145 | WebKit 26.0 |
|---|---|---|
| `/auth` | `1,222 – 1,675 ms` | `1,768 ms` |
| `/study-plan` | `3,535 – 3,609 ms` | `4,070 ms` |
| `/materials/.../workspace` (PDF.js) | `2,963 ms` | `4,672 ms` |
| `/materials/.../summary` (Optional Summary) | — | `1,041 ms` |
| `/memory` | `883 ms` | — |
| `/study-plan?tab=analytics` | `2,217 ms` | — |

### 5.3 API Response & Replanning Latency
- **Total Student API Calls Measured:** `115`
- **API Latency:** `min = 39 ms`, **`p50 = 216 ms`**, **`p95 = 927 ms`**, `max = 2,039 ms`
- **Replanning Engine (`run_replan_tick`):** Student 1 **`615 ms`** (`0` errors), Student 2 **`724 ms`** (`0` errors)
- **Intelligence Pipeline:** Outbox batch (`14` events) **`204.18 ms`**; Decisions batch (`2` users) **`623.85 ms`**

### 5.4 Database Consistency Audit (PostgreSQL 18.4)
- **Exam Deadline Violations:** `0 / 131` active exam-period items (`Dental Anatomy <= 2026-12-19`, `Oral Pathology <= 2026-12-24`, `Pharmacology <= 2026-12-29`).
- **Outbox Consistency:** `42` learning events emitted -> `42` `ProcessedEvent` records -> `LearningOutboxEvent(done=42, pending=0, processing=0, failed=0, dead_letter=0)`.
- **XP Integrity:** Student 1 = `145 XP` (`140` answers + `5` 1st-retry bonus + `0` 2nd-retry + `0` duplicate POST); Student 2 = `20 XP` (`0` for 10 wrong + `20` for 2 right); Student 4 = `100 XP` (`8` outside-plan correct).

### 5.5 Container Resource Consumption (`docker stats`)
| Container | Before (CPU / RAM) | After (CPU / RAM) |
|---|---|---|
| `lockin-db-1` (PostgreSQL 18.4) | `7.98%` / `71.71 MiB` | `5.85%` / `76.07 MiB` |
| `lockin-backend-1` (Django 5.2) | `3.08%` / `208.1 MiB` | `3.07%` / `209.8 MiB` |
| `lockin-frontend-1` (Vite dev) | `0.28%` / `250.5 MiB` | `0.29%` / `614.6 MiB` |
| `lockin-intelligence-scheduler-1` | `0.00%` / `111.0 MiB` | `0.00%` / `111.4 MiB` |
| `lockin-operations-scheduler-1` | `0.00%` / `114.8 MiB` | `0.00%` / `115.5 MiB` |

---

## 6. Confirmed Release-Blocking Bug Found & Fixed

1. **`compose.yaml` PostgreSQL 18.4 volume mount crash (FIXED):**
   - **Root Cause:** `compose.yaml:18` mounted `lockin_postgres_data:/var/lib/postgresql/data` on `postgres:18.4-alpine`. PostgreSQL 18+ Docker images require mounting `/var/lib/postgresql` (matching `compose.production.yaml:236`) and immediately exit with code 1 otherwise.
   - **Fix:** Updated `compose.yaml` volume mount from `/var/lib/postgresql/data` to `/var/lib/postgresql`.
   - **Verification:** Rebuilt and booted the full 5-container stack cleanly on PostgreSQL 18.4; ran all 5 student simulations end-to-end with zero DB errors.

---

## 7. Overall Student Experience Assessment

- **Strengths:** Fast and accurate Study Plan v3 generation (`1.1–2.0s`), reliable exam deadline and day-off enforcement (`0` violations), responsive Focus PDF & optional summary viewing in both Chromium and WebKit, clean Arabic RTL layout, and verifiable Intelligence loop (10 deliberate mistakes -> 10 Review Bank items -> `needs_practice` concept state -> `targeted_recovery` intervention -> `+10` scheduled review items on replan).
- **Non-Blocking Notes:**
  - Expected `403` console entries appear when student sessions probe `/api/v1/operations/session` or unauthenticated `/#/auth` probes `/api/v1/auth/session` before login.
  - Expected `404` console entry appears when opening a sheet with no bookmark yet (`/api/v1/bookmarks/catalog/...`).
  - Live external Gemini chat remains gated behind `GOOGLE_AI_STUDENT_APPROVED = False` (intentional privacy hold) and requires a valid `GEMINI_API_KEY` when authorized for Staging/Production.

---

## 8. Study Plan Awareness regression extension

The PostgreSQL extension uses the repository's synthetic curriculum and real Django planner records. They cover exam and rest dates, missed and completed
tasks, changing mastery estimates, recorded Intelligence decisions, follow-ups,
account isolation, stale proposals, duplicate confirmations and provider
failures. Chromium and WebKit exercise the assistant drawer with API fixtures. The
PostgreSQL checks mock the model transport and use real permissions, plan
records, quotas, and confirmation services.

The focused run passed 12 PostgreSQL tests, 13 Chromium tests, 13 WebKit
tests, and 12 frontend unit tests. The repository-wide TypeScript check
reported diagnostics in files outside this change.

Run the planning simulations with PostgreSQL in the backend directory.

```sh
pytest --no-cov apps/intelligence/tests/test_student_simulation_study_plan.py apps/study_plans/tests/test_pkg5_ai.py
```

From the frontend directory, build the browser fixtures and run the Starmo
scenario with `--project=chromium` and `--project=webkit-study-plan`.

Private planning context requires explicit deployment approval through
`STUDY_PLAN_CONTEXT_AI_APPROVED`, the existing Study Plan Workers AI
configuration, and the existing cohort, budget and student opt-out controls.
The approval setting defaults to false. Saved plan facts are shown when live
AI is unavailable.
