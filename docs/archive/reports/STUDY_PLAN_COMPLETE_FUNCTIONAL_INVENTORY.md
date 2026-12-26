# Lock-in Study Plan — Complete 100% Functional Inventory

- **Branch**: `0.1.6`
- **Baseline Commit**: `7297c56`
- **Discovery Scope**: 100% of Study Plan 3.0 (V3), Legacy Study Plan (V1/V2), Admin 3.0 Control Center, 12-Hour Automatic Rebalancing, Intelligence P1/P2 & Central Decision Engine, Unified Starmo & Starsea Companion, Study Plan Rescue Mode & Focus Start Rescue, Active Study / Questions / Written / Review / Offline / Notifications / Privacy Integrations, and Motion 6.0.
- **Linked Deliverables**:
  - `STUDY_PLAN_SYSTEM_MAP.md` (Architecture, Mermaid state/sequence/ER/flag diagrams)
  - `STUDY_PLAN_MASTER_CHECKLIST.md` (`SP-0001` – `SP-0374`, 374 independently verifiable scenarios)
  - `STUDY_PLAN_VERIFICATION_TRACKER.csv` (Machine-readable tracker with 100% ID parity)
  - `STUDY_PLAN_COVERAGE_MATRIX.md` (Component-to-checklist traceability matrix)
  - `STUDY_PLAN_MANUAL_TEST_GUIDE_AR.md` (Arabic step-by-step owner manual test guide)

---

## Executive Summary of Discovered Surface

| Metric | Discovered Count |
|---|---:|
| Functional Categories | **45** |
| Independently Verifiable Scenarios (`SP-0001` – `SP-0374`) | **374** (`373` `NOT TESTED`, `1` `NOT IMPLEMENTED` [Standalone Flashcards]) |
| Backend `study_plans` REST Endpoints | **46** (26 V3 + 7 V2 + 6 V1 + 7 Admin 3.0) |
| Connected Backend `intelligence` REST Endpoints | **48** (24 Student P1/P2/AI + 24 Admin P1/P2/AI) |
| Connected `focus` Rescue, `review`, `offline`, `notifications` Endpoints | **20** (2 Rescue + 11 Active Study/Planning + 6 Offline + 1 Study Reminder + Daily Review) |
| Total Backend API Endpoints Reviewed | **114** (46 core Study Plan + 68 directly connected endpoints) |
| Backend `study_plans` Models | **22** (5 Core/Legacy/Exam + 17 V3 additive tables) |
| Connected Backend `intelligence` + `focus` Rescue Models | **21** (13 Intelligence P1/P2 + 6 AI Gateway + 2 Focus Rescue) |
| Backend Background Workers & Management Commands | **9** (3 `study_plans` + 4 `intelligence` + `dispatch_study_reminders` + `run_operations_scheduler`) |
| Frontend Study Plan, Rescue, Intelligence, Starmo & Motion Modules Reviewed | **67+** components, pages, hooks, stores, APIs, copy & CSS files |
| Existing Automated Test Files Audited | **73** (36 backend pytest files / 267 tests; 21 frontend unit files / 91 tests; 16 Playwright E2E files / 82 tests) |

---

## Phase 1 — Complete System Discovery

### 1.1 Frontend Screens, Modals, Drawers, Buttons, Inputs & Interactions

#### A. Entry Router (`frontend/src/studyPlan/StudyPlanEntry.jsx`)
- Mounted at `/study-plan/*` (`App.jsx:877`) with `key="${user.id}-${user.cohort?.id || ''}"` so switching account/cohort forces a clean remount.
- Parallel `Promise.allSettled` probe: `GET /study-plan/v3/today` + `GET /study-plan/v2/exams`. Re-runs on `window.focus` and `document.visibilitychange` (`visibilityState !== 'hidden'`).
- **3 Render Outcomes**:
  1. `v3Result.value?.enabled === true` → Lazy-loads `StudyPlanV3.jsx` (never downloads V3 JS chunks for non-V3 cohorts).
  2. `v3Result` rejected with `status !== 403` (and not already in `v3`) → `<section role="alert">` bilingual error screen + `Try again` / `حاول مرة أخرى` button.
  3. `v3Result` 403 or `enabled !== true` → Renders legacy `pages/StudyPlan.jsx` (with `examNotice`: `plan.examDenied` on 403, `plan.examAccessError` on 5xx, `null` on ready).

#### B. Study Plan 3.0 Workspace (`frontend/src/studyPlan/v3/StudyPlanV3.jsx`)
- **Header Controls**: Workspace title, `Shadow Preview` badge (if `rollout.shadow_mode`), 12-hour `autoReplanNotice` (when any active/rescue plan has `auto_replan_enabled !== false`), `+ New Plan` button, `Starmo` drawer trigger button.
- **Global Banners & Strips**: `ContextualIntelligenceStrip(surface="study_plan", limit=1, compact)`, Offline snapshot banner (`role="status"`), HTTP 409 Conflict banner (`role="alert"` + `Refresh` button), transient toast/status banner, Rescue Mode banner (`role="status"` + `Adjust Daily Hours` button -> Settings tab).
- **5 URL-Synced Tabs (`?tab=today|plan|pool|analytics|settings`)**: WAI-ARIA `role="tablist"`, roving `tabIndex`, RTL-aware `ArrowLeft`/`ArrowRight`/`Home`/`End`, Motion 6.0 `useGlide` indicator.
  1. **Today Tab**:
     - Empty workspace (`plans.length === 0 && todayTasks.length === 0`): `.sp3-welcome` illustration + `Create my first plan` CTA.
     - Active Day Hero: Active plan title, `completed / total`, target date, `Plan` button, circular SVG progress ring (`role="progressbar"`).
     - 4 KPI Cards: `Planned today` (min), `Completed` (`done/total`), `Due reviews` (`<Link to="/review/daily">`), `Active plans`.
     - 7-Day Week Strip (`.sp3-week`): Clicking any day jumps to `Plan` tab anchored at that date.
     - Filter pills (`All` / `To do` / `Done`, `useGlide`), `Pull Next Task` button (`POST /v3/today/pull-next`).
     - Per-Task Card: Activity pill, subject, duration, page range, `question_count`, `Past Years` badge, `Pinned` badge, `Verified` (`objective`) vs `Self-reported · 0 XP` (`self_reported`), `Why:` `priority_reasons`, `Start`/`Continue` link (`task.start_url`), `Log Progress` modal trigger, `Mark Done (Self-reported)` (`POST /v3/tasks/:id/complete-manual`), `More actions ⋯` `<details>` (`Pin`/`Unpin`, `Defer`, `Replace`, `Dismiss`).
  2. **Plan Tab**:
     - Study Plans list: `+ New Plan`, per-plan status/mode/intensity/target date, `Pause Plan` (`POST /v3/plans/:id/pause`) / `Resume Plan` (`POST /v3/plans/:id/resume`), `Delete plan` (`ConfirmDialog` -> `PATCH /v3/plans/:id {status: 'archived'}`).
     - 14-Day Schedule grid: `Previous` (-14d) / `Next` (+14d) navigation, compact task cards.
     - Revision History card (latest 10 of 30): Trigger label, timestamp, `+created / -superseded`, `algorithm_version`, `Roll Back Future` button (`POST /v3/revisions/:id/rollback`).
  3. **Task Pool Tab**:
     - `#sp3-pool-tier` select (`urgent`, `core`, `remedial`, `review`, `optional`), `#sp3-pool-state` select (`pool_ready`, `curriculum_backlog`, `scheduled`, `in_progress`, `completed`, `deferred`, `dismissed`, `remediation_capped`).
     - Pool item cards: remaining/estimated minutes, `Past Years`, `effective_deadline`, `Restore` (if `dismissed|deferred`), `Dismiss` (if `pool_ready|scheduled`), `Load more` pagination (+50).
  4. **Analytics Tab** (`frontend/src/studyPlan/v3/AnalyticsPanel.jsx`, lazy-loaded):
     - `Refresh 48h Report` (`POST /v3/analytics/refresh`), Overall Readiness KPI (`X / 100`), Latest 48h Analysis timestamp, Report card (`AI-Assisted` vs `Deterministic Fallback`, `summary`, `recommendations[]`, `weak_areas[]`), Per-Subject grid (`sheet_state`, `schedule_risk`, graded count, readiness, 4 `MetricBar`s: `Verified Coverage`, `Task Completion`, `Mastery`, `Declared External`, plus `<10 graded answers` warning).
  5. **Settings Tab** (`frontend/src/studyPlan/v3/StudyPlanSettings.jsx`):
     - Daily minutes (`10..960`, presets `[60,120,180,240,360,480]`), Over-8h (`>480`) warning & required `acknowledge_over_8h` checkbox, Session minutes (`10..120`, presets `[15,25,45,60,90,120]`), Mode radios (`beginning`/`normal`/`custom`), Rhythm radios (`mixed`/`fragmented`/`continuous`), Review share (`5..50%`, presets `[10..50]` + meter bar), Post-exam `role="switch"` + conditional percentage (`0..100%`, presets `[0..100]`), `#sp3-tz` (`dir="ltr"`), `Save Availability` (`PUT /v3/availability`), `Reset Learning Profile` (`ConfirmDialog` -> `POST /v3/profile/reset`).
- **V3 Modals & Drawers**:
  - `PlanWizardModal.jsx` (lazy-loaded, 4 steps): Step 1 Goal (`#sp3-wiz-title`, `exam_period` vs `custom_date`, `#sp3-wiz-exam` / `#sp3-wiz-date`), Step 2 Subjects & Exclusions (`#sp3-subject-search`, subject checkboxes, read-only disabled `Auto-include newly published sheets`, expandable external exclusions), Step 3 Study Style (mode, intensity, edition, `includeCompanion`, `Check Feasibility`), Step 4 Feasibility Preview & Review (4 KPIs, unavailable-sheets warning, rescue/healthy status banner, `Create & Schedule Plan` with idempotent `client_request_id`).
  - `AssistantDrawer.jsx` (lazy-loaded): Slide-over drawer (`usePresence` + `useSheetDrag`), quota header (`GET /v3/assistant/status`), embedded `CompanionAiChat` (`planContext`, 3 starter chips, 600-char textarea, `Applied`/`Blocked` pills, `Confirm & Apply` cards with `ackOver8h` check for `>480m`) + inline `StarmoIntelligencePanel` (`activeActivity="study_plan"`, 3 autonomy mode toggles, `Suggest what to study`, `Why?`, `Recovery Bundle`, `Add to Plan` -> `Confirm Patch` / `Undo Plan Patch`, `Not now`).
  - 3 Inline Task Modals in `StudyPlanV3.jsx`: Partial Progress (`#sp3-prog-page`, `#sp3-prog-min`, `Mark entire task completed`), Defer (`#sp3-defer-date` `min=today`), Dismiss Tombstone (reason `<=120` chars).

#### C. Legacy Study Plan V1/V2 (`pages/StudyPlan.jsx`, `PlanSettings.jsx`, `TaskEditor.jsx`, `DayCapacityEditor.jsx`, `ReadingPlanPanel.jsx`, `LearningPreview.jsx`, `ReadingProgress.jsx`)
- 6 stage tabs (`?section=today|week|subjects|catchup|exam|progress`, defaults to `exam` if `?report=` present from `Biweekly.jsx`).
- V1 Weekly Planner: Multi-step `PlanSettings` (`beginning`/`normal`/`custom`, weekdays, readiness, subject ordering up to 12, weekly overrides, review minutes), `Preview this week` -> `Add these sessions`, manual `TaskEditor` (with live draft rebasing), `DayCapacityEditor`, `Catch-up` (`Move to today`).
- V2 Exam Planner: `ReadingPlanPanel` (auto-checks `GET /v2/exams/:id/changes`, carryover notice, edition/review/questions/active-study/difficulty/replan options, exam timetable) -> `LearningPreview` (shortfall, issues, `Confirm pages read`, period filters, `Save this plan` with ConfirmDialog) -> `ReadingProgress` (offline-queueable).

#### D. Admin Study Plan 3.0 Control Center (`frontend/src/features/admin/StudyPlanAdmin.jsx`)
- Route `/operations/admin/study-plan` (sidebar under Learning, gated on `study_plan.view`).
- 5 tabs: `Overview` (5 MetricCards + cohort health with k-anonymity `N >= 20`), `Cohort Rollout` (4 flags per cohort + `>=8`-char audit reason), `Planner Configs` (Draft creation + Publish/Rollback version history), `Sheet Difficulty` (UUID/level/rationale/reason override + classified list), `AI, Cost & Ops` (7d telemetry, 14d budget, Global AI Kill Switch, Quota override, background tick `ScheduledJobState` monitor).

#### E. Connected Frontend Surfaces
- **Focus Start Rescue** (`RescueEntry.jsx` on Dashboard; `StartRescue.jsx` portal dialog in `CatalogFocusWorkspace.jsx`): `Start`, `Another activity`, `Pause`/`Resume`, `Continue studying`, `Enough for today`/`Stop now`, `Change activity`, foreground 180s monotonic clock, `read`/`summary` (`explain` disabled).
- **Learning Memory & Bundles** (`LearningMemory.jsx` `/memory`; `PersonalBundleView.jsx` `/bundles/:id`): Export JSON, Reset Memory, 4D mastery bars (`NULL` unassessed), concept detail (2-hop prereqs + anchors), P2 Recommendations (`Accept`, `Dismiss 48h`, `Build Bundle`), Strategy weights & reset, Privacy toggles (`personalization_enabled`, `active_reading_enabled`, `starmo_mode`), Bundle step `Mark Done` & D20 post-expiry banners.
- **ContextualIntelligenceStrip** (`ContextualIntelligenceStrip.jsx`): Mounted across 10 surfaces (`home`, `study_plan`, `progress`, `review`, `materials`, `sheet_detail`, `questions`, `active_study_result`, `assessment_result`, `written_result`).
- **Starmo & Starsea** (`StudyCompanion.jsx`, `CompanionAiChat.jsx`, `StarmoIntelligencePanel.jsx`, `CompanionCharacter.jsx`, `TypedExplanation.jsx`, `CompanionCard.jsx`, `StarmoLivingLab.jsx`): `boy` (Starmo) / `girl` (Starsea) character switcher, page micro-cards, saved ideas, Sheet AI chat, 30/60fps canvas + still fallback, phone draggable bounds.
- **Global Settings** (`pages/Settings.jsx`): Companion, Appearance (EN/AR), Notifications (`StudyReminderSettings`), Offline (`OfflineSettings`), Personalization (`LearnFromOthersSettings`), Added Subjects, Privacy (Export/Delete), Motion 6.0 staging toggle.

---

### 1.2 Complete API Endpoint Inventory

#### A. Study Plan Core, V1, V2, V3 & Admin (`backend/apps/study_plans/urls.py` — 46 endpoints under `/api/v1/`)

| Group | Method & Path | View | Permission / Gate | Purpose |
|---|---|---|---|---|
| **V3 (26)** | `GET, PUT /study-plan/v3/availability` | `V3AvailabilityView` | `content.premium` + V3 | Read/save account daily budget, weekdays, exceptions, over-8h ack, review share, post-exam settings |
| | `GET, POST /study-plan/v3/plans` | `V3PlanCollectionView` | `content.premium` + V3 | List non-archived plans / create plan with scopes & exclusions + immediate replan |
| | `POST /study-plan/v3/plans/preview-feasibility` | `V3PlanFeasibilityPreviewView` | `content.premium` + V3 | Decomposed workload, feasibility ratio, rescue recommendation, suggested daily minutes |
| | `PATCH /study-plan/v3/plans/<uuid:plan_id>` | `V3PlanDetailView` | `content.premium` + V3 | Update goal/mode/edition/scopes/exclusions or set `completed`/`archived` (`409` revision fence) |
| | `POST /study-plan/v3/plans/<uuid:plan_id>/pause` | `V3PlanPauseView` | `content.premium` + V3 | Pause plan (`PAUSED`) & pause exclusive future auto items |
| | `POST /study-plan/v3/plans/<uuid:plan_id>/resume` | `V3PlanResumeView` | `content.premium` + V3 | Resume plan (`ACTIVE`/`RESCUE_ACTIVE`) & replan |
| | `GET /study-plan/v3/today` | `V3TodayView` | `content.premium` + V3 | Today's schedule, summary KPIs, rollout flags, availability, plans, due reviews, latest revision |
| | `POST /study-plan/v3/today/pull-next` | `V3PullNextView` | `content.premium` + V3 | Pull next eligible task into today respecting exam/capacity/prereq guards |
| | `POST /study-plan/v3/replan` | `V3ReplanView` | `content.premium` + V3 | Explicit user replan (optional `client_request_id`) |
| | `GET /study-plan/v3/calendar` | `V3CalendarView` | `content.premium` + V3 | Date-range schedule (`<= 42d`, default 14d; includes `PAUSED`, excludes `SUPERSEDED`/`DISMISSED`) |
| | `GET /study-plan/v3/pool` | `V3PoolView` | `content.premium` + V3 | Paginated shared `TaskPoolItem` browser (`plan_id`, `subject_id`, `tier`, `state`, `limit<=100`) |
| | `PATCH /study-plan/v3/tasks/<uuid:task_id>` | `V3TaskUpdateView` | `content.premium` + V3 | Pin/unpin, reschedule (`today..deadline`, capacity checked), adjust duration (`5..480m`) |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/dismiss` | `V3TaskDismissView` | `content.premium` + V3 | Tombstone dismiss (`StudyPlanItem` or `TaskPoolItem` ID) or per-plan suppress (`plan_id`) |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/restore` | `V3TaskRestoreView` | `content.premium` + V3 | Restore `dismissed`/`deferred` `TaskPoolItem` to `pool_ready` |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/defer` | `V3TaskDeferView` | `content.premium` + V3 | Defer task until `until_date >= today` |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/replace` | `V3TaskReplaceView` | `content.premium` + V3 | Replace open task slot with pinned/locked alternative from pool |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/complete-manual` | `V3TaskCompleteManualView` | `content.premium` + V3 | Self-reported completion (`0 XP`, emits `PLAN_TASK_COMPLETED`) |
| | `POST /study-plan/v3/tasks/<uuid:task_id>/progress` | `V3TaskProgressView` | `content.premium` + V3 | Partial/full self-reported progress (`client_request_id` idempotent, offline-queueable) |
| | `GET /study-plan/v3/revisions` | `V3RevisionListView` | `content.premium` + V3 | Latest 30 immutable `PlanRevision` records |
| | `POST /study-plan/v3/revisions/<uuid:revision_id>/rollback` | `V3RevisionRollbackView` | `content.premium` + V3 | Future-only (`>= today`) rollback preserving completed tasks, tombstones & evidence |
| | `GET /study-plan/v3/analytics` | `V3AnalyticsView` | `content.premium` + V3 | Live separated metrics (`<=25` subjects) + latest 48h report |
| | `POST /study-plan/v3/analytics/refresh` | `V3AnalysisRefreshView` | `content.premium` + V3 | Trigger/reuse 48h AI/deterministic analysis run |
| | `POST /study-plan/v3/profile/reset` | `V3ProfilePrivacyResetView` | `IsAuthenticated` ONLY | Privacy reset of `StudentLearningProfile` + `memory_epoch` bump + suppression record |
| | `GET /study-plan/v3/assistant/status` | `V3AssistantStatusView` | `content.premium` + V3 | Daily assistant quota status (`used`, `limit`, `remaining`, `local_day`) |
| | `POST /study-plan/v3/assistant/message` | `V3AssistantMessageView` | `content.premium` + V3 | Bilingual assistant chat (`SAFE_ACTIONS` execute; `CONFIRMED_ACTIONS` issue 10m token) |
| | `POST /study-plan/v3/assistant/confirm` | `V3AssistantConfirmView` | `content.premium` + V3 | Confirm & execute pending typed assistant action (`confirm_token` + revision fence) |
| **Admin 3.0 (7)** | `GET /operations/admin/study-plan/overview` | `AdminStudyPlanOverviewView` | `STUDY_PLAN_VIEW` | Cohort health (k-anonymity `N>=20`), active plans/rescue counts, AI budget today |
| | `GET, POST /operations/admin/study-plan/difficulties` | `AdminStudyPlanDifficultiesView` | `VIEW` / `MANAGE` | List / bulk override (`<=100`) 4-level `SheetDifficultyProfile` |
| | `GET, POST /operations/admin/study-plan/configs` | `AdminStudyPlanConfigsView` | `VIEW` / `MANAGE` | List / create validated `DRAFT` `PlannerConfigVersion` |
| | `POST /operations/admin/study-plan/configs/<uuid>/<action>` | `AdminStudyPlanConfigActionView` | `STUDY_PLAN_MANAGE` | `publish` or `rollback` config version |
| | `GET, PUT /operations/admin/study-plan/rollouts` | `AdminStudyPlanRolloutsView` | `VIEW` / `ROLLOUT` | List / upsert `CohortRolloutRule` (`enabled`, `shadow_mode`, `ai_enabled`, `assistant_enabled`) |
| | `GET, POST /operations/admin/study-plan/ai-telemetry` | `AdminStudyPlanAITelemetryView` | `VIEW` / `ROLLOUT` | 7d AI telemetry + 14d budget; POST one-click Global AI Kill Switch & quota override |
| | `GET /operations/admin/study-plan/operations` | `AdminStudyPlanOperationsView` | `STUDY_PLAN_VIEW` | `due_replans_backlog`, `revisions_24h`, `ScheduledJobState` for ticks |
| **V2 (7)** | `GET /study-plan/v2/exams` | `StudentExamListView` | `content.premium` + (V2 or V3) | List upcoming cohort & carryover exam periods |
| | `GET /study-plan/v2/exams/<uuid>/snapshot` | `StudentLearningSnapshotView` | `content.premium` + V2 | Syllabus fingerprint, inventory & evidence snapshot |
| | `POST /study-plan/v2/exams/<uuid>/reading-preview` | `StudentReadingPlanPreviewView` | `content.premium` + V2 | V2 EDF reading/active/question/review preview + HMAC `apply_token` |
| | `POST /study-plan/v2/exams/<uuid>/apply` | `StudentPlanApplyView` | `content.premium` + V2 | Atomic idempotent V2 plan apply (`PlannerRun`) |
| | `POST /study-plan/v2/exams/<uuid>/reading-progress` | `StudentReadingProgressView` | `content.premium` + V2 | Standalone V2 reading progress confirmation |
| | `POST /study-plan/items/<uuid>/progress` | `StudentTaskProgressView` | `content.premium` + V2 | V2 task-linked reading progress |
| | `GET /study-plan/v2/exams/<uuid>/changes` | `StudentPlanChangesView` | `content.premium` + V2 | Detect syllabus/question/settings/overdue drift since last apply |
| **V1 (6)** | `GET /study-plan` | `StudyPlanView` | `content.premium` | V1 range schedule (`<=42d`), `day_loads`, `overdue[:20]`, `progress` |
| | `PATCH /study-plan/profile` | `StudyPlanProfileView` | `content.premium` | Save V1 profile (`daily<=240`, `session<=120`, weekdays, subjects, readiness) |
| | `POST /study-plan/preview` | `StudyPlanPreviewView` | `content.premium` | Preview V1 Monday-anchored week + SHA-256 `preview_token` |
| | `POST /study-plan/generate` | `StudyPlanGenerateView` | `content.premium` | Persist previewed V1 week |
| | `POST /study-plan/items` | `StudyPlanItemCollectionView` | `content.premium` | Create manual item (`<=480m`, `<=48` sessions/day, idempotent) |
| | `PATCH, DELETE /study-plan/items/<uuid>` | `StudyPlanItemDetailView` | `content.premium` | Update/complete/reopen/pin or delete (soft-dismiss if `planning_key`) |

#### B. Connected Intelligence, Starmo/Starsea, Rescue, Review, Offline & Notifications Endpoints (68 endpoints)
- **Intelligence Student (24 endpoints in `apps/intelligence/urls.py`)**: `intelligence/status`, `memory`, `memory/profile`, `memory/export`, `memory/reset`, `concepts/<id>`, `recommendations`, `recommendations/<id>/respond`, `strategy`, `strategy/reset`, `personal-bundles` (GET/POST), `personal-bundles/<id>`, `personal-bundles/<id>/items/<item_id>/complete`, `plan-patches` (GET/POST), `plan-patches/<id>/apply`, `plan-patches/<id>/rollback`, `starmo/context`, `starmo/action`, `starmo/message`, `starmo/nudge-surface`, `ai/generate`, `ai/artifacts/<id>` (DELETE), `ai/explain-mistake`, `search`.
- **Intelligence & AI Admin (24 endpoints in `apps/intelligence/urls.py`)**: `overview`, `outbox/<id>/retry`, `quality-flags` (GET/POST + `quarantine`/`resolve`/`dismiss`), `issue-reports`, `p2-analytics`, `decision-policies` (GET/POST + `publish`), `shared-bundles` (GET/POST + `review`), `flags/toggle`, `flags/emergency-disable`, `backfill/dry-run`, `ai/overview`, `ai/discover`, `ai/models/<pk>` (PATCH + `probe`), `ai/flags/<name>`, `ai/emergency-kill-switch`, `ai/artifacts` (GET + `review`), `ai/suggest-mappings`.
- **Focus Start Rescue (2 endpoints in `apps/focus/urls.py`)**: `GET focus/rescue/suggestions`, `PUT focus/rescue/sessions/<uuid>` (`RescueThrottle = 120/min`).
- **Offline Sync (6 endpoints in `apps/offline/urls.py`)**: `offline/lease/`, `manifest/`, `sync/` (7 batch ops + `memory_epoch` fence), `questions/<sheet_id>/`, `active-study/<sheet_id>/`, `review/`.
- **Review & Notifications Connected Routes**: `GET review-bank/daily` (calls `review_exam_dates()`), `GET/PUT notifications/study-reminder` (shared quiet hours + `daily_plan_briefing` consumer).

---

### 1.3 Mathematical Formulas, Scheduling Rules & Automatic Decisions

1. **Sheet Effective Difficulty & Residual Hardness (`workload_v3.py`)**:
   - `difficulty_factors`: `easy=0.80, medium=1.00, advanced=1.25, hard=1.45`
   - `expected_hard_ratio`: `easy=0.10, medium=0.25, advanced=0.45, hard=0.65`
   - $\Delta_H = \text{clamp}\!\left(0.35 \cdot \frac{n_{\text{rated}}}{n_{\text{rated}} + 10} \cdot \left(\frac{n_{\text{hard}}}{n_{\text{rated}}} - r_{\text{expected}}\right),\ -0.15,\ +0.35\right)$
   - $D_{\text{eff}} = \text{clamp}(d_{\text{factor}} + \Delta_H,\ 0.55,\ 2.10)$
2. **Base Minutes Decomposition (`workload_v3.py`)**:
   - Reading: `round(pages * 4.5 * d_factor * u_reading)`
   - Active Study: `round(active_q * 1.8 * (1 + 0.5 * (d_factor - 1)) * u_practice)`
   - Practice / Past-Years MCQs: `round(q * 2.2 * D_eff * u_practice)` (capped at 8/batch in preview)
   - Written: `round(w * 4.0 * D_eff * u_practice)` (preview: `max(5, min(3, unattempted) * 4)`)
   - Review: `2.0 min/item` (preview capped at 80 items = 160m)
   - Companion: `5 min/sheet` in preview/curriculum (config `1.5 min/card` unused)
3. **Bayesian Speed Calibration (`workload_v3.py` — unwired live)**:
   - $u_{\text{post}} = \text{clamp}\!\left(\frac{5.0 \cdot \text{prior} + \sum \text{clamp}(r_i, 0.55, 1.85)}{5.0 + n},\ 0.55,\ 1.85\right)$ (`prior = cohort_prior` iff `cohort_n >= 20`, else `1.0`)
   - Uncertainty spread: `< 0.35 -> ±25%`, `< 0.70 -> ±16%`, `>= 0.70 -> ±10%`
4. **Feasibility Ratio & Rescue Hysteresis (`scheduler_v3.py`)**:
   - $\text{Feasibility} = \min_{d}\!\left(\frac{\text{prefix\_free}[d]}{\text{cumulative\_required}[d]}\right)$ over non-optional work.
   - Enter Rescue: `< 0.90`; Stay in Rescue: `[0.90, 1.00)`; Exit Rescue: `>= 1.00`.
5. **Topological Min-Heap & Capacity Rules (`scheduler_v3.py` & `runner_v3.py`)**:
   - Availability precedence: `date_minutes[iso]` > `weekly_minutes[weekday]` > `daily_minutes` (if weekday active) > `0`.
   - Beginning mode cap: `(10, 15, 20, 25)[min(completed_distinct_days // 3, 3)]`.
   - Welcome-Back Day 1 cap: `85%` when `has_missed_tasks` AND `days_since_last_activity >= 4` (untriggered live due to `last_activity_at` gap).
   - Exam day: same-subject blocked; other subjects get `post_exam_capacity_pct` (`40%`) iff `post_exam_study_enabled` AND ALL exams on that day have `ends_at`.
   - Daily review share: `20%` (`5..50%`); overflow permitted on deadline day only.
   - Heap key: `(is_optional, tier_rank[-1..4], rescue_past_rank, deadline, not_past_years, -pressure, -priority, key)` with DSU day-skip.
   - Active Task Pool Cap: `80` (`20..200`); excess unlocked non-`IN_PROGRESS` items demote to `curriculum_backlog` and auto-promote upon completion/dismissal.
   - Fixed 12h Auto-Rebalance: `AUTO_REPLAN_INTERVAL_HOURS = 12` enforced on read & validation; `run_replan_tick` every 300s (`batch=25, max=20s`, `SKIP LOCKED`).
6. **Study Plan 3.0 Mastery & Readiness (`mastery_v3.py`)**:
   - Recency weight: $w_i = e^{-\max(0, \text{age\_days}_i)/30.0}$; $\text{Mastery} = 100 \cdot \frac{\sum_{i \text{ correct}} w_i + 2.5}{\sum w_i + 5.0}$ (`NULL` if $n < 10$).
   - $\text{Readiness} = 0.35 \cdot \text{VerifiedCov} + 0.40 \cdot \text{Mastery} + 0.15 \cdot \text{ActiveStudyPass} + 0.10 \cdot \text{ReviewHealth}$.
7. **Intelligence 4D Mastery (`memory_model.py`) & Decision Engine (`decision_engine.py`)**:
   - Exponential decay $\tau = 45\text{d}$ (`understanding`, `application`), $\tau = 21\text{d}$ (`retention`, `recall`); Beta prior `(1, 1)`; `unassessed` strictly `NULL`.
   - Review spacing: `(1, 3, 7, 14, 30)` days by consecutive passes (`>= 0.75`).
   - Priority: $0.35\cdot\text{need} + 0.25\cdot\text{exam} + 0.20\cdot\text{val} + 0.10\cdot\text{conf} + 0.10\cdot\text{prereq}$.
   - Two-stage unseen verification (`>=0.70` Stage 1, `+3d..+7d` unseen `>=0.70` Stage 2 -> `VERIFIED`); `>=2` failed remediations -> auto `ContentQualityFlag`.

---

### 1.4 Background Workers & Scheduler Wiring

| Job Code / Command | Cadence | Limits | Production (`compose.production.yaml`) | Staging (`compose.staging.yaml`) | Local (`compose.yaml`) |
|---|---|---|---|---|---|
| `study_plan_replan_tick` (`run_study_plan_v3_tick`) | 300s (5m) | `batch=25, max=20s` | Active (`operations-scheduler`) | **Gated behind `staging-workers` profile** | Not run automatically |
| `study_plan_ai_tick` (`run_study_plan_ai_tick`) | 600s (10m) | `batch=15, max=20s` | Active (`operations-scheduler`) | **Gated behind `staging-workers` profile** | Not run automatically |
| `intelligence_outbox_fast` (`process_intelligence_outbox`) | 10s | `batch=250, max=3.5s, 25/user` | Active | Active (`intelligence-scheduler`) | Not run automatically |
| `intelligence_decisions` (`process_intelligence_decisions`) | 30s | `batch=50, max=2.5s` | Active | Active (`intelligence-scheduler`) | Not run automatically |
| `intelligence_suppression_sync` (`apply_privacy_suppression_ledger`) | 60s | `--reconcile-auto --fail-closed` | Active | Active (`intelligence-scheduler`) | Not run automatically |
| `study_reminders` (`dispatch_study_reminders`) | 60s | `SKIP LOCKED`, 2h window | Active | Gated (`staging-workers`) | Not run automatically |
| `written_exams` (`grade_written_exams`) | 15s | Skipped if `WRITTEN_EXAMS_ENABLED=False` | Active (when flag ON) | Gated (`staging-workers`) | Not run automatically |
| `backfill_study_plan_v3` | Manual CLI | `--batch-size 200`, `--dry-run` | Operator invoked | Operator invoked | Operator invoked |
| `backfill_intelligence_events` | Manual CLI | Resumable cursor, 10 sources | Operator invoked (`history_backfill`) | Hard-disabled in `staging.py` | Operator invoked |

---

### 1.5 Master Classification: Working, Incomplete, Discrepant/Broken, Hidden, Disabled & Legacy Features

#### Confirmed Discrepancies, Defects & Implementation Gaps (Do NOT fix during discovery — verify individually)

| # | Severity | Surface | Intended Behavior | Observed Implementation on `0.1.6` | Checklist ID(s) |
|---:|---|---|---|---|---|
| 1 | **High** | `StudentLearningProfile.last_activity_at` & Welcome-Back Ramp | 4-day silent absence triggers Welcome-Back Day-1 85% ramp | `last_activity_at` is ONLY updated in unused `record_question_retry_zero_xp`, never by live answers/reading/reviews — Welcome-Back will rarely/never trigger naturally. | `SP-0099`, `SP-0155` |
| 2 | **High** | `workload_v3.bayesian_speed_multiplier` | Personal speed (`u_reading`, `u_practice`) adapts from completed sessions | Zero non-test callers in `backend/apps/` — `u_reading`/`u_practice`/`u_confidence` remain stuck at `1.0 / 1.0 / 0.15`. | `SP-0080` |
| 3 | **High** | `remediation_v3.py` vs `integrations_v3._on_active_study_failure` | 3-fail checkpoint sets `REMEDIATION_CAPPED`, `deferred_until=+2d`, and difficulty alternative | Live signal handler bypasses `remediation_v3.py` completely; creates 5m per-page items and stops at 3 fails without setting `REMEDIATION_CAPPED` or `deferred_until`. | `SP-0147`, `SP-0148` |
| 4 | **High** | `intelligence_adapter.py:432-438` `apply_plan_patch` rollback | Patch rollback restores exact future schedule items | `before_specs` omits `page_start`, `page_end`, `question_ids`, `question_source`, `review_item_id`, `slice_index` — rollback can drop these fields on future items and creates 2 revisions per apply. | `SP-0232` |
| 5 | **High** | Unhandled `ValueError`/`KeyError` (HTTP 500 instead of 400) | Malformed UUID/int/missing keys return HTTP 400 | `V3PoolView`, `V3ReplanView`, `AdminStudyPlanDifficulties/Rollouts/AITelemetry`, `StudentRecommendationRespondView`, `StudentPlanPatchListCreateView` lack input try/except and return 500. | `SP-0361` |
| 6 | **High** | `notifications/reminders.py:170-208` vs `study_plans/reminders.py` | V3 daily briefing uses rescue/exam/48h-report fields gracefully | Consumer reads ONLY `count` & `minutes`; when `count=0` and `has_new_48h_report=True`, sends `"0 tasks, about 0 minutes."`. | `SP-0267` |
| 7 | **High** | `review_priorities.py:20-24` | Review Bank exam-proximity sorting works for V3 students | Checks ONLY `STUDY_PLAN_V2_ENABLED` / `STUDY_PLAN_V2_USER_IDS`; ignores `is_v3_enabled_for_user()`. | `SP-0171` |
| 8 | **Medium** | `StudyPlanV3.jsx` & `AssistantDrawer.jsx` Starsea persona | Respect student's selected companion (`Starmo` / `Starsea`) | Hardcodes `boy.png` & `character="boy"`, ignoring `Starsea` (`girl`) preference from Settings. | `SP-0237` |
| 9 | **Medium** | `assistant_v3.py:192` over-8h confirmation bypass | Setting `>480m/day` via assistant confirm requires explicit `acknowledge_over_8h=True` | Defaults `acknowledge_over_8h` to `True` whenever `daily_m > 480` if omitted on API confirm. | `SP-0239` |
| 10 | **Medium** | `v3_services.py` `paused_until` & `include_companion` | `paused_until` auto-resumes paused plan; toggling `include_companion` replans | Neither `run_replan_tick` nor `replan_user_v3` auto-resumes `paused_until <= today`; `include_companion` omitted from `schedule_fields` on PATCH. | `SP-0033`, `SP-0035`, `SP-0039` |
| 11 | **Medium** | `runner_v3.py:430-499` multi-plan mode & rescue coupling | Independent modes per plan | Uses `primary_mode = plans_to_replan[0].mode` across ALL replanned plans (a `beginning` plan caps a sibling `normal` plan to 10–25m/day) and writes one shared `rescue_active`. | `SP-0201` |
| 12 | **Medium** | `analysis_v3.py:386-404` `run_ai_analysis_tick` starvation | Fair 48h AI analysis across all active users | Slices `.distinct()[:batch_size * 2]` with NO ordering and no `SKIP LOCKED`; >30 active users can starve. | `SP-0261` |
| 13 | **Medium** | `mastery_v3.py` `MasterySnapshot` persistence & `schedule_risk` | Persist snapshots & show 4 risk bands (`on_track`/`tight`/`at_risk`/`critical`) | Always called with `persist=False` (table stays empty live); hardcodes `0.80 if has_rescue else 1.10` (`tight`/`critical` unreachable). | `SP-0260` |
| 14 | **Medium** | `page_mapping_v3.py` unwired | Automatic 1:1 PDF page mapping on new sheet versions | Zero non-test callers in `backend/apps/`. | `SP-0061` |
| 15 | **Medium** | `StudyPlan.intensity`, `auto_replan_hour_local`, `study_rhythm`, `gradual_growth` | Influence V3 scheduling/replan hour | Persisted on DB models, never read by `scheduler_v3`/`runner_v3`/`workload_v3`. | `SP-0071`, `SP-0022` |
| 16 | **Medium** | `usePlannedSourceNavigation.js` ignores `studyTool=companion` | Companion task link opens Focus Workspace with companion active | Backend emits `&studyTool=companion`, frontend ignores param (jumps to page only). | `SP-0122` |
| 17 | **Medium** | `compose.staging.yaml` `operations-scheduler` profile gate | 12h replan & 48h AI ticks run in staging | `operations-scheduler` gated behind `profiles: [staging-workers]`; default staging only runs `intelligence-scheduler`. | `SP-0191` |
| 18 | **Medium** | `settings/base.py` missing V3 & AI env declarations; `ai_views.py` `ConfigurationEntry` writes | Env flags configurable in prod; AI flags in `catalog.py` | `STUDY_PLAN_V3_ENABLED` absent from `base.py` (only in `staging.py`); 5 `google_ai_*` flags absent from `catalog.py` and written without `value_type="boolean"`; `GOOGLE_AI_STUDENT_APPROVED=False` hardcoded in `base.py:428`. | `SP-0008`, `SP-0222`, `SP-0289` |
| 19 | **Medium** | Flashcards policy contradiction | Zero flashcards in Study Plan 3.0 & platform | `intelligence.AIGeneratedArtifact` still supports `personal_flashcard` and `WelcomeOnboarding.jsx:91` promises `"flashcards"`. | `SP-0162`, `SP-0163` |
| 20 | **Low** | UI/UX, A11y & Legacy polish items | Complete modal dismiss, focus traps, Arabic parity, clean routes | Inline Progress/Defer/Dismiss modals lack Escape/backdrop close; Wizard/Drawer lack Tab focus trap; `routeMetadata.js` misses `/study-plan/*`; `StudyPlanAdmin.jsx` has English metric fragments in AR; `StudyPlanView` N+1 on V3 `written`/`comprehensive_exam` items; legacy `PATCH /study-plan/items/<id>` can mutate V3 items; `scheduling.py` omits `'questions'` from balance weights (gets 1.0); `assistant_enabled` default mismatch when no `CohortRolloutRule`. | `SP-0332`, `SP-0333`, `SP-0346`, `SP-0351`, `SP-0313`, `SP-0374` |

#### Hidden, Disabled & Flag-Gated Features
- **Motion 6.0 (`EXPRESSIVE_MOTION`)**: Strictly gated to `staging-<40-hex>` SHA builds (`vite.config.js:197`); disabled in production/local builds; rollback via `localStorage['lockin.staging.motion-version'] = '5.2'`.
- **Focus Start Rescue**: Disabled by default (`START_RESCUE_ENABLED=False`, `VITE_START_RESCUE_ENABLED=false`, `RESCUE_EXPLAIN_ENABLED=False`).
- **Intelligence 12-Flag DAG**: All 12 flags default `False` (fail-closed); `history_backfill` hard-disabled in `staging.py`; `GOOGLE_AI_STUDENT_APPROVED=False` hardcoded.
- **Written Exams 2.0 & AI**: `WRITTEN_EXAMS_ENABLED=False`, `WRITTEN_AI_ENABLED=False`.
- **Cloudflare Study Plan AI**: `ai_monthly_budget_approved=False` default + per-cohort `ai_enabled`/`assistant_enabled=False`.
- **Tier 2/3 AI Recovery Bundles**: Explicitly disabled (`tier_2_3_enabled=False`).
- **Unwired Frontend API Client Methods**: `studyPlanV3Api.replan()`, `getPlans()`, `getAvailability()`, `pausePlan(..., pausedUntil)`, `replaceTask(..., replacementPoolItemId)`, `getPool({planId, subjectId})`, `adminControlApi.updateStudyPlanRollout({configVersionId})`, and `intelligenceApi.aiGenerate` / `aiExplainMistake` / `smartSearch`.

---

## Phase 2 — Complete 30-Stage Student Journey (End-to-End Trace)

| Stage | Student Action | Frontend Surface | API Endpoint(s) | Backend Service & DB Mutation | Student-Facing Outcome & Key Edge/Failure Paths | Checklist IDs |
|---:|---|---|---|---|---|---|
| **1** | Opening Study Plan for the first time | `StudyPlanEntry.jsx` -> `StudyPlanV3.jsx` (`.sp3-welcome`) | `GET /v3/today` + `GET /v2/exams` | `is_v3_enabled_for_user` + `v3_today_payload` (read-only) | Empty welcome illustration + `Create my first plan` CTA; falls back to legacy if V3 403; shows `role="alert"` retry on 5xx without cache | `SP-0001`, `SP-0005`, `SP-0011`, `SP-0016` |
| **2** | Checking eligibility & access | `ProtectedRoute` + `StudyPlanEntry` | `SubscriptionProtectedPermission`, `StudyPlanV3Permission` | Checks `content.premium` (blocks Free & `questions.access`), `CohortRolloutRule` > `STUDY_PLAN_V3_USER_IDS` > `STUDY_PLAN_V3_ENABLED` > `universal_premium_rollout` | Premium enabled cohort enters V3; Free/Questions-only/Expired blocked 403 (`profile/reset` always allowed); `shadow_mode=True` blocks student | `SP-0001`–`SP-0015` |
| **3** | Creating a plan | `PlanWizardModal.jsx` (4 steps) | `POST /v3/plans/preview-feasibility` -> `POST /v3/plans` | `create_study_plan` (`client_request_id` idempotency) -> creates `StudyPlan`, `PlanScope`, `PlanScopeExclusion` -> immediate `replan_user_v3` | Wizard closes; Today & Plan populate; warns if `generation.status` is `no_work` or `awaiting_capacity` | `SP-0016`–`SP-0029` |
| **4** | Selecting a goal | Wizard Step 1 (`exam_period` vs `custom_date`) | `POST /v3/plans` | Validates `target_date >= today` or valid `exam_period_id`; `sp3_plan_goal_exam_valid` constraint | Exam goal locks `target_date` to official schedules; custom goal allows later edits (`PATCH /v3/plans/:id`) | `SP-0017`–`SP-0021`, `SP-0030`–`SP-0039` |
| **5** | Selecting examinations or custom deadlines | Wizard Step 1 `#sp3-wiz-exam` / `#sp3-wiz-date` | `GET /v2/exams` | `student_exam_periods` + `carryover_exam_period` + `exam_plan_target_date` | Only active-cohort upcoming tentative/confirmed periods (plus carryover if added subjects) appear; past dates rejected 400 | `SP-0040`–`SP-0049` |
| **6** | Loading eligible subjects | Wizard Step 2 (`#sp3-subject-search`) | `materials` catalog + `POST /v3/plans` | `student_subjects(user)` + `added_subjects(user)` authorization check | Only cohort & added subjects shown; foreign-cohort subjects rejected 400/403; Learn-From-Others subjects isolated | `SP-0050`, `SP-0058`, `SP-0274` |
| **7** | Automatically selecting curriculum | Wizard Step 2 (auto-checked subjects, locked `include_future_sheets=true`) | `POST /v3/plans` -> `curriculum_v3.refresh_curriculum` | Discovers published PDFs, Active Study checkpoints, unanswered MCQs, written banks/exams, mastery quizzes, due reviews | All authorized subjects pre-checked; new published sheets auto-added on future replans (`include_future_sheets=False` API-only) | `SP-0023`, `SP-0050`–`SP-0055` |
| **8** | Excluding subjects & sheets | Wizard Step 2 uncheck subject + expandable `Sheets already studied outside Lock-in` | `POST /v3/plans` (`exclusions`) | Inserts `PlanScopeExclusion(reason='studied_externally'|'manual_exclude')` | Excluded sheets generate 0 tasks; `studied_externally` reports ONLY as `declared_external_pct` (0% mastery inflation) | `SP-0053`, `SP-0056`, `SP-0057` |
| **9** | Selecting study mode & availability | Wizard Step 3 + Settings tab (`StudyPlanSettings.jsx`) | `PUT /v3/availability` | `save_v3_availability` (`expected_revision` 409 fence, `daily 10..960`, `session 10..120`, over-8h ack, `date > weekly > daily` precedence) | Updates `StudyPlanProfile` & immediately triggers `replan_user_v3(SETTINGS_CHANGE)`; >480m blocked without ack | `SP-0022`, `SP-0066`–`SP-0076` |
| **10** | Calculating workload & feasibility | Wizard Step 3 `Check Feasibility` -> Step 4 KPIs | `POST /v3/plans/preview-feasibility` | `workload_v3.preview_plan_feasibility` (7 components, $\Delta_H$, $D_{\text{eff}}$, uncertainty range, feasibility ratio, rescue recommendation) | Displays `days_available`, `available_minutes`, `estimated_required_minutes`, `feasibility_ratio`, unavailable sheets & rescue warnings | `SP-0024`, `SP-0025`, `SP-0077`–`SP-0084` |
| **11** | Generating tasks | Automatic during `POST /v3/plans` & replan | `POST /v3/plans`, `POST /v3/replan` | `curriculum_v3` creates canonical `TaskPoolItem`s + `PlanTaskLink`s (zero flashcards; pool capped at 80 active + `curriculum_backlog`) | Whole-page reading chunks, 7-tuple Active Study checkpoints, 8-Q `exam`/`ai-sheet` batches, written, comprehensive exam, review, optional companion | `SP-0085`–`SP-0094`, `SP-0176`–`SP-0182` |
| **12** | Organizing the daily schedule | Today tab + Plan 14-day Calendar | `GET /v3/today`, `GET /v3/calendar` | `scheduler_v3.build_schedule_v3` (topological min-heap, DSU day-skip, atomic protection, 15–90m slicing, 20% review share, exam days, dependencies) | Tasks placed chronologically honoring `reading -> active_study -> questions -> written -> comprehensive_exam` and daily capacities | `SP-0095`–`SP-0114`, `SP-0128`–`SP-0135` |
| **13** | Starting a task | Today/Plan card -> `Start` / `Continue` link | `serializers.task_start_url` | Deep-links to Focus PDF (`?studyPage=&studyVersion=&studyFile=`), Active Study (`&studyActivity=active_study`), Questions (`?plan_task=`), Written, Quiz, Review (`?item=`) | Opens exact target page/question/review (`studyTool=companion` currently ignored by frontend reader); invalid sources yield `start_url: null` | `SP-0122`, `SP-0145`, `SP-0153`, `SP-0164`, `SP-0170` |
| **14** | Recording study progress | Today card -> `Log Progress` modal | `POST /v3/tasks/:id/progress` | `record_v3_progress` (`StudyEvidence` idempotent via `client_request_id`, updates `completed_page_end`, `in_progress`/`completed`, offline-queueable) | Partial pages mark `in_progress` and advance `start_url` to `page+1`; offline queues `study_plan_progress` with duplicate 409 guard | `SP-0136`–`SP-0144`, `SP-0320`, `SP-0326` |
| **15** | Completing a task | `Mark Done (Self-reported)` OR objective domain completion | `POST /v3/tasks/:id/complete-manual` OR domain event hooks | Manual: `self_reported`, `0 XP`, emits `PLAN_TASK_COMPLETED`; Objective: `integrations_v3` marks `completed (objective)` + promotes `curriculum_backlog` | Card switches to completed badge (`Verified` vs `Self-reported · 0 XP`); focus/visibility refresh updates Today tab automatically | `SP-0121`, `SP-0139`, `SP-0144`, `SP-0178` |
| **16** | Answering questions | `pages/Questions.jsx` (`ExamSheetQuestions`) | Question answer API -> `QuestionAnswerRecorded` | `integrations_v3.reconcile_question_answer` completes batch once ALL `question_ids` match current `question_version_ids`; emits `QUESTION_ANSWERED` | Batch auto-completes on final question (`Verified`); retries log 0 XP & update recency-weighted mastery | `SP-0153`–`SP-0161` |
| **17** | Studying flashcards | **NOT IMPLEMENTED** in Study Plan 3.0 (Study Companion micro-cards in Focus instead) | None in Study Plan (`ai/generate` still has legacy `personal_flashcard`) | Explicitly excluded from `TaskPoolItem.Activity`, `workload_v3`, `analysis_v3` validator | Zero flashcard tasks exist; `WelcomeOnboarding.jsx:91` contradiction & `COMPANION` micro-card alternative documented | `SP-0162`, `SP-0163` |
| **18** | Reviewing mistakes | `/review/daily` & `/review/bank/:subjectKey` (`Review.jsx`) | `GET /review-bank/daily`, review answer API -> `ReviewAnswerRecorded` | `integrations_v3._on_review_answer` completes `REVIEW` tasks; `MistakeReflection`, `ReviewRecovery` (`?studyQuestion=`), unscored `RecoveryPass`, `horizon_review_interval_days` | Review task completes (`Verified`), emits `REVIEW_RECALLED` (`weight=1.20`); gap noted in `review_priorities.py` when V2=OFF | `SP-0170`–`SP-0175` |
| **19** | Updating mastery | `/study-plan?tab=analytics` & `/memory` | `GET /v3/analytics`, `GET /intelligence/memory` | V3: `mastery_v3` Bayesian recency ($\tau=30\text{d}, C_0=5$, `<10` NULL guard); P1: `memory_model.py` 4D Beta ($\tau=45/21\text{d}$, `unassessed=NULL`, 0 exposure inflation) | Analytics shows separated Coverage/Completion/Mastery/Readiness/External; `/memory` shows 4D concept mastery & prerequisites | `SP-0218`, `SP-0260`, `SP-0262` |
| **20** | Receiving recommendations | `ContextualIntelligenceStrip` (10 surfaces), `/memory`, `StarmoIntelligencePanel` | `GET /intelligence/recommendations`, `POST .../respond`, `POST /personal-bundles` | `decision_engine.py` (30s worker, 2-error diagnostic, 48h cooldown, 2-stage unseen verify 3–7d, auto Tier 0/1 Recovery Bundle, `PlanPatchProposal`) | Actionable strip (`Why?`, `Recovery Bundle`, `Snooze 24h`, `Dismiss`, `Memory`) synced live across surfaces; zero silent plan mutations | `SP-0229`–`SP-0236`, `SP-0249`–`SP-0259` |
| **21** | Using Starmo (and Starsea) | `AssistantDrawer.jsx` (Study Plan) & `StudyCompanion.jsx` (Focus) & `CompanionCard.jsx` | `/v3/assistant/*` & `/intelligence/starmo/*` | Safe actions execute (`5/day` quota), confirmed actions need 10m `confirm_token`; Starmo context `<=800` tokens `$0 AI`, 8 typed actions, 3 autonomy modes, Sheet chat fallback | Deterministic bilingual guidance works `$0 AI`; Study Plan drawer currently hardcodes Starmo (`boy`) ignoring Starsea (`girl`) preference | `SP-0237`–`SP-0248` |
| **22** | Automatically rebalancing every 12 hours | Header 12h notice + Plan tab Revision History | Background `run_study_plan_v3_tick` (every 300s) | `replan_user_v3(AUTO_12H)` (`User FOR UPDATE`, `SKIP LOCKED`, fixed 12h interval, protects completed/pinned/deferred/non-due plans, refreshes curriculum, enforces 80 cap) | Schedule stays fresh every 12h with immutable `PlanRevision(auto_12h)` and future-only rollback | `SP-0183`–`SP-0198` |
| **23** | Handling missed days | Replan + Welcome-Back ramp (V3) / Catch-up tab (Legacy) | `replan_user_v3` / `PATCH /study-plan/items/:id` | Unfinished tasks roll forward >= today without duplication; Welcome-Back 85% ramp on `>=4d` absence (gap: `last_activity_at` not updated live) | Missed work redistributes cleanly; Rescue Mode activates if backlog pushes feasibility `< 0.90` | `SP-0099`, `SP-0190`, `SP-0372` |
| **24** | Entering & exiting Rescue Mode | Today Rescue banner + `Adjust Daily Hours` CTA (separate from Focus Start Rescue) | `scheduler_v3.evaluate_rescue_hysteresis` | Enters `< 0.90` (`RESCUE_ACTIVE`), drops `optional`, boosts `is_past_years`; hysteresis holds `[0.90, 1.00)`; exits `>= 1.00` (`ACTIVE`) | Rescue banner guides student to adjust hours or extend custom deadline; exits smoothly without flapping | `SP-0206`–`SP-0214` |
| **25** | Preparing for examinations | Exam plan calendar, exam eve final review, daily reminders | `runner_v3` + `scheduler_v3` + `dispatch_study_reminders` | Exam day blocks same-subject work, scales other subjects to `post_exam_capacity_pct` (40%) if `ends_at` set; `final_review` schedules backward on exam eve | Realistic exam-week pacing; admin exam shifts auto-realign plan on replan | `SP-0042`–`SP-0049`, `SP-0100`, `SP-0267` |
| **26** | Handling overlapping examinations | Calendar + replan `warnings` | `runner_v3` + `scheduler_v3` | Same-day exams require ALL `ends_at` for post-exam capacity, block all examined subjects, emit `exam_conflict:<date>:<subjects>` when eve conflicts | Conflict warning surfaced; zero same-subject cramming on exam day | `SP-0043`, `SP-0047` |
| **27** | Completing a study plan | Plan tab (`Completed` status pill) | `PATCH /v3/plans/:id {status: 'completed'}` | Withdraws exclusive future auto items, stops 12h ticks, retains completed tasks & history | Plan moves to `Completed` without erasing past progress | `SP-0034`, `SP-0037` |
| **28** | Pausing or deleting a plan | Plan tab -> `Pause Plan` / `Resume Plan` / `Delete plan` (`ConfirmDialog`) | `POST /v3/plans/:id/{pause,resume}`, `PATCH {status: 'archived'}` | Pause sets future exclusive auto items `PAUSED` & halts ticks (`paused_until` does not auto-resume); Delete archives plan & frees pool slots | Clean pause/resume/archive without disturbing sibling active plans | `SP-0034`, `SP-0035`, `SP-0039`, `SP-0202` |
| **29** | Creating another plan | `+ New Plan` while 1+ active plans exist | `POST /v3/plans` | Deduplicates shared tasks via `TaskPoolItem.canonical_key` + `PlanTaskLink` (`Min(plan_deadline)`), shares single account budget | Multi-plan dashboard (`Active plans: N`), zero double-booking or duplicate work | `SP-0179`, `SP-0199`–`SP-0205` |
| **30** | Preserving previous learning progress | Archive Plan 1 -> Create Plan 2 -> inspect Pool, Analytics, `/memory` | `curriculum_v3`, `mastery_v3`, `privacy.py` | Completed `TaskPoolItem`, `StudyEvidence`, `QuestionAnswer`, `ActiveStudyAttempt`, `ReviewAnswerLog`, and `LearnerConceptState` survive plan deletion until explicit Memory Reset / Account Deletion | Plan 2 skips already-passed checkpoints & answered questions and preserves full mastery/readiness history | `SP-0140`, `SP-0276`–`SP-0280` |

---

## Phase 3 — Numbered 45-Category Functional Inventory

| # | Category | Permanent ID Range | Item Count | Core Scope Covered |
|---:|---|---|---:|---|
| 1 | **Access & Permissions** | `SP-0001` – `SP-0015` | 15 | Auth redirects, Free/`questions.access`/Expired blocking, privacy reset bypass, V3 cohort rollout precedence & shadow mode, pilot/universal rollout, `StudentExamListPermission`, cross-user isolation, free access windows, cohort remount, admin route guard, D20 post-expiry asymmetry |
| 2 | **Plan Creation** | `SP-0016` – `SP-0029` | 14 | Welcome card, 4-step wizard (`custom_date` & `exam_period`), `client_request_id` idempotency, strict validation, `no_work`/`awaiting_capacity` banners, Step 1–4 defaults/warnings/read-only controls, Escape/busy guard, `GET /v3/plans` |
| 3 | **Goals & Deadlines** | `SP-0030` – `SP-0039` | 10 | Plan `PATCH` & 409 revision fence, exam `target_date` lock, per-subject `subject_deadline`, `include_companion` replan gap, complete/archive lifecycle, pause/resume & `paused_until`, empty PATCH 400, 250-sheet cap |
| 4 | **Examinations** | `SP-0040` – `SP-0049` | 10 | Exam discovery filters, Tripoli 2027 seeded data, exam-day block & 40% post-exam capacity, overlapping exam conflicts, admin exam shifts (later & earlier), carryover Y2->Y1 exams, in-progress periods, theory/practical/oral types, `ExamPeriod.clean()` |
| 5 | **Subjects & Curriculum** | `SP-0050` – `SP-0058` | 9 | Authorized subject auto-selection, newly published sheet incorporation, deleted/unpublished reconciliation, `STUDIED_EXTERNALLY` vs `MANUAL_EXCLUDE`, `priority_order`, `include_future_sheets=False`, exclusion removal, cross-subject sheet rejection |
| 6 | **Sheets & Editions** | `SP-0059` – `SP-0065` | 7 | `university` vs `lockin` edition selection & page counts, 4-level `SheetDifficultyProfile` & 1–5 legacy map, `page_mapping_v3` unwired check, version-specific difficulty override, `university`-only `version.page_count` fallback, live edition switch, DB legacy level check |
| 7 | **Availability** | `SP-0066` – `SP-0076` | 11 | Standard availability save & immediate replan, >480m safety gate & auto-reset, `date > weekly > daily` precedence, review share 5–50% & post-exam 0–100%, 409 concurrency conflict, unused fields (`auto_replan_hour_local`, `study_rhythm`, `gradual_growth`), weekdays/date_minutes/weekly_minutes/session_minutes bounds |
| 8 | **Workload Estimation** | `SP-0077` – `SP-0084` | 8 | Full feasibility preview math, residual hardness $\Delta_H$ & $D_{\text{eff}}$, uncertainty range bands, Bayesian speed multiplier & unwired live calibration gap, companion/written/review-80/mastery-quiz component formulas |
| 9 | **Task Generation** | `SP-0085` – `SP-0094` | 10 | Reading chunk sizing, 7-tuple Active Study checkpoints, `exam`/`ai-sheet` 8-Q batches & version pinning, written banks & Written Exam 2.0, comprehensive exams/reviews/companion opt-in, zero flashcards, republished question re-sampling, `COMPLETED` preservation, `view='study'` filter, 8-char `difficulty` boundary |
| 10 | **Scheduling** | `SP-0095` – `SP-0107` | 13 | Atomic activity protection, 15–90m whole-page slicing, 20% review share & deadline overflow, Beginning mode 10–25m ramp, Welcome-Back 85% ramp & `last_activity_at` gap, final review backward placement, fixed/pinned load deduction, 14d calendar & 42d span cap, overloaded fixed work, manual reschedule capacity guard, 7-day strip jump, `PAUSED` visibility, post-exam rounding nuance |
| 11 | **Prioritization** | `SP-0108` – `SP-0114` | 7 | Strict tier ordering (`final_review -> urgent -> remedial -> review -> core -> optional`), EDF + pressure tie-breaking, past-years boost, `Why:` `priority_reasons`, `deferred_optional` guard, deterministic `canonical_key` tie-break, `remedial > review > core` |
| 12 | **Daily Tasks** | `SP-0115` – `SP-0127` | 13 | Today KPIs/ring/filters, `Pull Next Task` & 3 block reasons, Pin/Unpin, Defer modal & past-date rejection, Replace & empty-pool error, Dismiss tombstone & Restore, Manual complete (`0 XP`), 7-activity `start_url` launches, Progress modal dynamic fields, Pool-tab dismiss, Defer restore, Replace-completed rejection, Offline/busy button disable |
| 13 | **Task Dependencies** | `SP-0128` – `SP-0135` | 8 | Sequential reading chains, reading -> Active Study overlap, reading+Active Study -> Questions, subject-wide -> Written -> Comprehensive Exam, transitive `prerequisite_unscheduled`, dismiss-unblocks-downstream, pinned-reading pushes checkpoint, `pull-next` prerequisite enforcement |
| 14 | **Progress Tracking** | `SP-0136` – `SP-0144` | 9 | Partial reading progress modal, final-page/`mark_completed` auto-complete, `client_request_id` idempotency & 409 digest conflict, return-to-tab silent refresh, cross-plan progress preservation, `minutes=0` page update, `early_completion`, pre-replan catch-up reconciliation, `complete-manual` objective protection |
| 15 | **Active Study** | `SP-0145` – `SP-0152` | 8 | Deep-link range/difficulty launch & version tamper guard, 7-tuple checkpoint pass auto-complete & remediation archive, checkpoint failure 5m per-page remediation & 3-fail cap (vs bypassed `remediation_v3`), standalone `remediation_v3` unit check, `ActiveStudyQuiz` contextual strip, mismatched anchor rejection, exit guard/drafts, pilot route isolation |
| 16 | **Questions** | `SP-0153` – `SP-0161` | 9 | `?plan_task=` scoping, all-pinned-answered objective completion, 0-XP retries & `last_activity_at` note, stratified sampler level mixes & determinism, Comprehensive Exam launch & completion, Questions contextual strip, live `QUESTION_ANSWERED` emission, `question_ids` param, `AssessmentResult` strip |
| 17 | **Flashcards** | `SP-0162` – `SP-0163` | 2 | Zero-flashcards Study Plan 3.0 validator/copy policy; Standalone Flashcards confirmed `NOT IMPLEMENTED` + cross-app contradiction audit (`PERSONAL_FLASHCARD`, `WelcomeOnboarding.jsx:91`) |
| 18 | **Written Questions** | `SP-0164` – `SP-0169` | 6 | Written bank `?subject=&plan_task=` launch, final-grade-only (`status='final'`) completion, Written Exam 2.0 `&exam=` launch & completion, `WrittenExamResult` strip, `GRADE_FINALIZED` zero-raw-text emission, empty `question_ids` fallback URL |
| 19 | **Spaced Repetition** | `SP-0170` – `SP-0175` | 6 | Review `?item=` launch & `ReviewAnswerRecorded` completion, `review_exam_dates` exam-soon sort & V3-without-V2 gap, horizon-compressed intervals + `MistakeReflection` + `ReviewRecovery` + `RecoveryPass`, `?limit=` 1..20 & foreground timer, `unsure` priority boost, `Review` contextual strip |
| 20 | **Task Pool** | `SP-0176` – `SP-0182` | 7 | Pool tier/state filters & pagination, 80-item active cap & `curriculum_backlog` demotion, automatic backlog promotion on complete/dismiss, canonical multi-plan dedup, API `plan_id`/`subject_id` filter, `locked_by_user`/`IN_PROGRESS` cap immunity, orphan auto cleanup |
| 21 | **Automatic Rebalancing** | `SP-0183` – `SP-0198` | 16 | 12h due trigger (`auto_12h`), not-due skip, fixed 12h config lock, completed protection, pinned/locked/manual protection, deferred date retention, new/deleted curriculum sync, missed-day zero-duplication, missed-worker recovery & exam deadlines, concurrent `SKIP LOCKED`/`FOR UPDATE` safety, atomic failure rollback, Revision History & future-only rollback, `auto_replan_enabled=False` opt-out, manual `/replan` idempotency, legacy trigger rendering, unwired manual Replan UI check |
| 22 | **Multiple Plans** | `SP-0199` – `SP-0205` | 7 | Shared account daily budget, partial 12h replan `protected_pool_ids`, observed `beginning`+`normal` mode coupling bug, pause/delete sibling preservation, 3-plan `Min(plan_deadline)`, shared completion credit, per-plan `plan_id` suppression |
| 23 | **Rescue Mode** | `SP-0206` – `SP-0214` | 9 | Study Plan Rescue entry (`<0.90`), hysteresis `[0.90, 1.00)` & exit (`>=1.00`), optional drop & past-years boost, exact `0.900`/`1.000` boundaries, target-date extension exit, Focus Start Rescue flag gate, 180s foreground monotonic clock & zero-XP/zero-event isolation, `read`/`summary` cycling (`explain` off), other-source & Active Study page-cap guards |
| 24 | **Intelligence** | `SP-0215` – `SP-0228` | 14 | 12-flag fail-closed DAG & epoch cache, event emission/PII/idempotency/409, outbox fairness/`SKIP LOCKED`/backoff/dead-letter, 4D `beta_v1` mastery & `NULL` unassessed, Learn-From-Others isolation, quality quarantine & plan reconciliation, 10-source resumable backfill & dry-run, Google AI gateway (`STUDENT_APPROVED=False` fallback, privacy guard, quotas, circuit breaker), concept 2-hop detail, admin issue-reports bridge, `async_only` router filter, response cache, owner post-expiry artifact delete, model discovery |
| 25 | **Adaptive Learning** | `SP-0229` – `SP-0236` | 8 | Decision engine priority & 1-error abstention / 2-error diagnosis, 2-stage unseen verification (`3–7d`) & 2-fail quality escalation, observational strategy profile & post-expiry reset, `PlanPatchProposal` propose/confirm/revision-fence/rollback (& `before_specs` field gap), `/memory` search/filters/pagination, `delay_hours<24` exclusion, excluded/paused patch rejection, auto-cancel on entitlement loss/quarantine |
| 26 | **Starmo & Starsea** | `SP-0237` – `SP-0248` | 12 | AssistantDrawer quota & hardcoded `boy.png` vs Starsea gap, 3 safe deterministic EN/AR actions, 4 confirmed actions (`confirm_token`, revision fence, over-8h bypass bug), 5/day quota (`429`) & injection blocking, Starmo context (`<=800` tokens, 3 modes, quiet hours, distraction-free), 8 allowlisted typed actions, Focus `StudyCompanion` Starsea (`girl`) & Sheet AI fallback, unified `StarmoIntelligencePanel` sync, 1-per-open proactive nudge, `CompanionAiChat` ergonomics, `/starmo-lab`, phone draggable bounds |
| 27 | **Recommendations** | `SP-0249` – `SP-0254` | 6 | `ContextualIntelligenceStrip` 5 actions & live event sync, single-arbitrator dedup & 48h cooldown, strict `content.premium` paywall, 4 respond decisions (`accept`/`dismiss`/`snooze`/`complete`), `/memory` recommendation controls, silent collapse across 10 surfaces |
| 28 | **Recovery Bundles** | `SP-0255` – `SP-0259` | 5 | Tier 1 shared cache & Tier 0 deterministic assembly + SHA-256 checksum, live revalidation on quarantine/delete/stale/cohort/D20 post-expiry, auto-assembly (`auto_bundle_id`), step completion to `completed`, D20 list post-expiry |
| 29 | **Analytics** | `SP-0260` – `SP-0265` | 6 | Separated 5 metrics + `<10` sample guard + `persist=False`/`schedule_risk` gaps, 48h report refresh/fingerprint dedup/fallback/tick starvation, 5 canonical sheet states, `AnalyticsPanel` error & inline refresh failure UX, `/progress` -> `/memory` CTA, `ai_opt_in=False` opt-out |
| 30 | **Notifications** | `SP-0266` – `SP-0270` | 5 | Study Reminder settings CRUD/quiet-hours/24h pause/409, daily Study Plan briefing dispatch & 0-task wording defect, weekly `study.weekly` briefing, review-only `study.review`, shared quiet-hours propagation to Starmo |
| 31 | **Settings** | `SP-0271` – `SP-0275` | 5 | All V3 `StudyPlanSettings` controls & hydration, Global `/settings` adjacent sections, preset pills click-to-fill, `LearnFromOthersSettings` curriculum isolation, `OfflineSettings` pending/failed/Sync now/Dismiss |
| 32 | **Privacy** | `SP-0276` – `SP-0282` | 7 | V3 `profile/reset`, Intelligence opt-out/Export JSON/Memory Reset, Account export & throwaway deletion (shared admin config protection), 2-phase external NDJSON suppression ledger & PITR anti-resurrection, `active_reading_enabled`/`ai_personal_content_opt_in`, V3 reset while V3 disabled, Admin Overview zero-PII audit |
| 33 | **Admin Controls** | `SP-0283` – `SP-0293` | 11 | 3-tier Study Plan RBAC (`VIEW`/`MANAGE`/`ROLLOUT`) + AuditRecord, Overview k-anonymity `N<20`, Cohort Rollout toggles + audit reason, Planner Config Draft/Publish/Rollback, Sheet Difficulty override, AI Telemetry + Global Kill Switch + Quota + Operations tick monitor, Intelligence/Google AI kill switches & artifact review, Django Admin ExamPeriod/Difficulty, DecisionPolicy versioning, SharedBundle zero-PII review |
| 34 | **Database Integrity** | `SP-0294` – `SP-0302` | 9 | PostgreSQL Check & Unique constraints across `StudyPlanProfile`, `TaskPoolItem`, `StudyPlanItem`, `ExamPeriod`/`ExamSchedule`, V3 auxiliary tables, FK `PROTECT`/`SET_NULL` safety, `StudyEvidence`, `RescueSession`, Intelligence `[0,1]` & dedup indexes |
| 35 | **Security** | `SP-0303` – `SP-0311` | 9 | CSRF enforcement across all unsafe routes, cross-cohort leak prevention, `StrictSerializer` & XSS escaping, constant-time single-use user-bound tokens, AI secret/zero-PII audit & cache safety, rate-limit/throttle audit (`RescueThrottle` vs unthrottled `V3ReplanView`), forged Ed25519 offline lease rejection, `adminControl.js` client guards, `AdminAIModelProbeView` free-model gate |
| 36 | **Performance** | `SP-0312` – `SP-0318` | 7 | 5,000-unit scheduler benchmark, SQL query budgets & legacy `StudyPlanView` N+1 audit, 4 frontend lazy-load chunks, worker batch/time caps, `CompanionCharacter` hidden/off-screen pause & 30fps cap, `AbortController` race cancellation, `intelligence_outbox_fast` 3.5s budget |
| 37 | **Offline Behavior** | `SP-0319` – `SP-0325` | 7 | V3 read-only snapshots with cohort/lease isolation, V3 `study_plan_progress` queue & duplicate 409 guard, Focus Start Rescue offline `read` fallback & lease pause, offline Active Study & Review grading/queue, legacy V1/V2 offline snapshots, offline V2 reading progress queue, offline Review exam-proximity sorting |
| 38 | **Synchronization** | `SP-0326` – `SP-0331` | 6 | Reconnect cold-replay of `study_plan_progress` + regex guard + exponential backoff, `POST /offline/sync/` batch & `403 offline_memory_epoch_stale` fence, `rescue_session_sync` terminal-only `done`, 60s sync throttle & failure backoff, `lock-in:offline-sync` live badge update, cross-tab `storage` account-switch safety |
| 39 | **UI/UX** | `SP-0332` – `SP-0337` | 6 | `?tab=` URL sync & `/study-plan/*` title metadata gap, empty states/skeletons & inline-modal dismiss/empty-revision gaps, completed card cleanup, `More actions ⋯` unclipped menu, `ConfirmDialog` `aria-busy`, Assistant `Applied`/`Blocked` pills |
| 40 | **Motion 6.0** | `SP-0338` – `SP-0344` | 7 | Staging SHA gate & 5.2 rollback toggle, `ExpressiveRoutes` entrance & `useGlide` C0+C1 retargeting, `usePresence`/`createExpressivePresence`/RTL step slide/`useSheetDrag`, `prefers-reduced-motion: reduce`, `data-page-hidden` pause, `ConfirmDialog` bottom-sheet presence, Motion 5.x `useMotionRouteRegion` focusin/hidden abort |
| 41 | **Accessibility** | `SP-0345` – `SP-0350` | 6 | WAI-ARIA Tablist RTL keyboard nav & roving `tabIndex`, `ConfirmDialog` Tab trap/restoration & Wizard/Drawer/inline focus audit, legacy focus management, `StartRescue` dialog ARIA & `aria-live='off'`, `ProgressCalendarGrid` `role='grid'`, `:focus-visible` `2px` outlines |
| 42 | **Arabic & English** | `SP-0351` – `SP-0355` | 5 | 234/234 V3 & 250/250 legacy key parity + RTL layout + Admin AR fragment audit, Arabic `TypedExplanation` `Intl.Segmenter` joining, RTL wizard slide & directional SVG flip, `dir='ltr'` on fractions/timers/timezones, `<bdi>`/`dir='auto'` bidi isolation & Libya time |
| 43 | **Mobile, Tablet & Desktop** | `SP-0356` – `SP-0360` | 5 | Full 5-viewport (`360px`–`1440px`) layout & `>=44px` touch target audit, `360px` ultra-compact phone check, iPad portrait (`768px`) & landscape (`1024px`) orientation switch, `<=560px` bottom-sheet & `safe-area-inset-bottom`, `ContextualIntelligenceStrip` & `StartRescue` mobile stacking |
| 44 | **Failure Handling** | `SP-0361` – `SP-0367` | 7 | Unhandled HTTP 500 raw UUID/int parsing defects across 5 views, Cloudflare AI 12s timeout/retry/circuit breaker/daily site cap, HTTP 409 conflict banner & `Refresh` recovery, V3 task mutation 500 recovery, Wizard error preservation, `StudyPlanEntry` `getExams` 403 vs 500 handling, deleted/unpublished referenced content safety |
| 45 | **Legacy V1/V2 & Backfill Compatibility** | `SP-0368` – `SP-0374` | 7 | V1 weekly planner fallback & manual CRUD, V2 exam preview/Biweekly `?report=`/apply/progress/changes, idempotent `backfill_study_plan_v3` (`--dry-run` & live), V1 Beginning 12-day ramp, V1 Catch-up 20-item slice, V2 `adaptive_habits` 28-day median & growth curve, cross-version V1 `PATCH /items/<id>` vs V3 mutation risk |
