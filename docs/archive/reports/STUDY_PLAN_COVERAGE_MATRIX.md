# Lock-in Study Plan — 100% Coverage Verification Matrix

- **Branch**: `0.1.6` | **Baseline Commit**: `7297c56`
- **Master Checklist Range**: `SP-0001` – `SP-0374` (374 independently verifiable scenarios across 45 categories)
- **Purpose**: Prove 100% traceability from every Study Plan & connected system route, API endpoint, frontend component, backend service, database model, state enum, feature flag, background worker, integration hook, and existing test file to one or more permanent `SP-xxxx` checklist IDs (or document explicit out-of-scope justification).

---

## 1. All 46 `study_plans` Backend Routes (`backend/apps/study_plans/urls.py`)

| # | Route (`/api/v1/...`) | Method(s) | View Class | Linked Checklist ID(s) |
|---:|---|---|---|---|
| 1 | `operations/admin/study-plan/overview` | GET | `AdminStudyPlanOverviewView` | `SP-0283`, `SP-0284`, `SP-0282` |
| 2 | `operations/admin/study-plan/difficulties` | GET, POST | `AdminStudyPlanDifficultiesView` | `SP-0283`, `SP-0287`, `SP-0361` |
| 3 | `operations/admin/study-plan/configs` | GET, POST | `AdminStudyPlanConfigsView` | `SP-0283`, `SP-0286` |
| 4 | `operations/admin/study-plan/configs/<uuid>/<action>` | POST | `AdminStudyPlanConfigActionView` | `SP-0283`, `SP-0286` |
| 5 | `operations/admin/study-plan/rollouts` | GET, PUT | `AdminStudyPlanRolloutsView` | `SP-0283`, `SP-0285`, `SP-0361` |
| 6 | `operations/admin/study-plan/ai-telemetry` | GET, POST | `AdminStudyPlanAITelemetryView` | `SP-0283`, `SP-0288`, `SP-0361` |
| 7 | `operations/admin/study-plan/operations` | GET | `AdminStudyPlanOperationsView` | `SP-0283`, `SP-0288`, `SP-0315` |
| 8 | `study-plan/v3/availability` | GET, PUT | `V3AvailabilityView` | `SP-0066`–`SP-0076`, `SP-0271`, `SP-0303`, `SP-0305` |
| 9 | `study-plan/v3/plans` | GET, POST | `V3PlanCollectionView` | `SP-0017`–`SP-0021`, `SP-0029`, `SP-0050`, `SP-0058`, `SP-0303` |
| 10 | `study-plan/v3/plans/preview-feasibility` | POST | `V3PlanFeasibilityPreviewView` | `SP-0024`, `SP-0025`, `SP-0059`, `SP-0077`–`SP-0084`, `SP-0365` |
| 11 | `study-plan/v3/plans/<uuid>` | PATCH | `V3PlanDetailView` | `SP-0010`, `SP-0030`–`SP-0037`, `SP-0057`, `SP-0064`, `SP-0195`, `SP-0211` |
| 12 | `study-plan/v3/plans/<uuid>/pause` | POST | `V3PlanPauseView` | `SP-0010`, `SP-0035`, `SP-0039`, `SP-0202`, `SP-0364` |
| 13 | `study-plan/v3/plans/<uuid>/resume` | POST | `V3PlanResumeView` | `SP-0035`, `SP-0202`, `SP-0364` |
| 14 | `study-plan/v3/today` | GET | `V3TodayView` | `SP-0001`–`SP-0008`, `SP-0011`, `SP-0012`, `SP-0115`, `SP-0313`, `SP-0319`, `SP-0367` |
| 15 | `study-plan/v3/today/pull-next` | POST | `V3PullNextView` | `SP-0116`, `SP-0127`, `SP-0135`, `SP-0364` |
| 16 | `study-plan/v3/replan` | POST | `V3ReplanView` | `SP-0010`, `SP-0192`, `SP-0196`, `SP-0198`, `SP-0303`, `SP-0308`, `SP-0361` |
| 17 | `study-plan/v3/calendar` | GET | `V3CalendarView` | `SP-0102`, `SP-0105`, `SP-0106`, `SP-0313`, `SP-0319` |
| 18 | `study-plan/v3/pool` | GET | `V3PoolView` | `SP-0010`, `SP-0176`–`SP-0182`, `SP-0313`, `SP-0319`, `SP-0361` |
| 19 | `study-plan/v3/tasks/<uuid>` | PATCH | `V3TaskUpdateView` | `SP-0010`, `SP-0104`, `SP-0117`, `SP-0363` |
| 20 | `study-plan/v3/tasks/<uuid>/dismiss` | POST | `V3TaskDismissView` | `SP-0010`, `SP-0120`, `SP-0124`, `SP-0205`, `SP-0364` |
| 21 | `study-plan/v3/tasks/<uuid>/restore` | POST | `V3TaskRestoreView` | `SP-0120`, `SP-0125` |
| 22 | `study-plan/v3/tasks/<uuid>/defer` | POST | `V3TaskDeferView` | `SP-0118`, `SP-0188`, `SP-0364` |
| 23 | `study-plan/v3/tasks/<uuid>/replace` | POST | `V3TaskReplaceView` | `SP-0119`, `SP-0126`, `SP-0364` |
| 24 | `study-plan/v3/tasks/<uuid>/complete-manual` | POST | `V3TaskCompleteManualView` | `SP-0121`, `SP-0144` |
| 25 | `study-plan/v3/tasks/<uuid>/progress` | POST | `V3TaskProgressView` | `SP-0010`, `SP-0136`–`SP-0138`, `SP-0141`, `SP-0142`, `SP-0320`, `SP-0326` |
| 26 | `study-plan/v3/revisions` | GET | `V3RevisionListView` | `SP-0194`, `SP-0197`, `SP-0333` |
| 27 | `study-plan/v3/revisions/<uuid>/rollback` | POST | `V3RevisionRollbackView` | `SP-0010`, `SP-0194` |
| 28 | `study-plan/v3/analytics` | GET | `V3AnalyticsView` | `SP-0260`, `SP-0262`, `SP-0263`, `SP-0313` |
| 29 | `study-plan/v3/analytics/refresh` | POST | `V3AnalysisRefreshView` | `SP-0261`, `SP-0263`, `SP-0265`, `SP-0362` |
| 30 | `study-plan/v3/profile/reset` | POST | `V3ProfilePrivacyResetView` | `SP-0004`, `SP-0276`, `SP-0281` |
| 31 | `study-plan/v3/assistant/status` | GET | `V3AssistantStatusView` | `SP-0237` |
| 32 | `study-plan/v3/assistant/message` | POST | `V3AssistantMessageView` | `SP-0238`–`SP-0240`, `SP-0246`, `SP-0303`, `SP-0337`, `SP-0362` |
| 33 | `study-plan/v3/assistant/confirm` | POST | `V3AssistantConfirmView` | `SP-0010`, `SP-0239`, `SP-0306`, `SP-0337`, `SP-0363` |
| 34 | `study-plan/v2/exams/<uuid>/reading-progress` | POST | `StudentReadingProgressView` | `SP-0324`, `SP-0369` |
| 35 | `study-plan/items/<uuid>/progress` | POST | `StudentTaskProgressView` | `SP-0324`, `SP-0369` |
| 36 | `study-plan/v2/exams/<uuid>/apply` | POST | `StudentPlanApplyView` | `SP-0306`, `SP-0369` |
| 37 | `study-plan/v2/exams/<uuid>/reading-preview` | POST | `StudentReadingPlanPreviewView` | `SP-0369`, `SP-0373` |
| 38 | `study-plan/v2/exams/<uuid>/changes` | GET | `StudentPlanChangesView` | `SP-0369` |
| 39 | `study-plan/v2/exams` | GET | `StudentExamListView` | `SP-0002`, `SP-0009`, `SP-0040`, `SP-0045`, `SP-0046`, `SP-0366`, `SP-0369` |
| 40 | `study-plan/v2/exams/<uuid>/snapshot` | GET | `StudentLearningSnapshotView` | `SP-0009`, `SP-0063`, `SP-0369` |
| 41 | `study-plan` | GET | `StudyPlanView` | `SP-0001`–`SP-0003`, `SP-0313`, `SP-0323`, `SP-0368`, `SP-0371`, `SP-0372` |
| 42 | `study-plan/profile` | PATCH | `StudyPlanProfileView` | `SP-0368` |
| 43 | `study-plan/preview` | POST | `StudyPlanPreviewView` | `SP-0368` |
| 44 | `study-plan/generate` | POST | `StudyPlanGenerateView` | `SP-0306`, `SP-0368` |
| 45 | `study-plan/items` | POST | `StudyPlanItemCollectionView` | `SP-0368` |
| 46 | `study-plan/items/<uuid>` | PATCH, DELETE | `StudyPlanItemDetailView` | `SP-0368`, `SP-0372`, `SP-0374` |

---

## 2. Connected Backend Routes (`intelligence`, `focus` Rescue, `review`, `offline`, `notifications`)

| Subsystem | Route Group | Linked Checklist ID(s) |
|---|---|---|
| `intelligence` Student P1 (6) | `status`, `memory`, `memory/profile`, `memory/export`, `memory/reset`, `concepts/<id>` | `SP-0015`, `SP-0215`, `SP-0218`, `SP-0223`, `SP-0233`, `SP-0277`, `SP-0280` |
| `intelligence` Student P2 (14) | `recommendations` + `/respond`, `strategy` + `/reset`, `personal-bundles` (list/create/detail/complete), `plan-patches` (list/create/apply/rollback), `starmo/{context,action,message,nudge-surface}` | `SP-0015`, `SP-0229`–`SP-0236`, `SP-0241`–`SP-0259`, `SP-0304`, `SP-0306`, `SP-0361` |
| `intelligence` Student AI (4) | `ai/generate`, `ai/artifacts/<id>`, `ai/explain-mistake`, `search` | `SP-0163`, `SP-0222`, `SP-0227`, `SP-0304`, `SP-0307` |
| `intelligence` Admin P1/P2 (15) | `overview`, `outbox/<id>/retry`, `quality-flags` (+ `quarantine`/`resolve`/`dismiss`), `issue-reports`, `p2-analytics`, `decision-policies` (+ `publish`), `shared-bundles` (+ `review`), `flags/{toggle,emergency-disable}`, `backfill/dry-run` | `SP-0215`, `SP-0217`, `SP-0220`, `SP-0221`, `SP-0224`, `SP-0289`, `SP-0292`, `SP-0293` |
| `intelligence` Admin AI (9) | `ai/{overview,discover,models/<pk>,models/<pk>/probe,flags/<name>,emergency-kill-switch,artifacts,artifacts/<id>/review,suggest-mappings}` | `SP-0222`, `SP-0228`, `SP-0289`, `SP-0311` |
| `focus` Start Rescue (2) | `focus/rescue/suggestions`, `focus/rescue/sessions/<uuid>` | `SP-0212`–`SP-0214`, `SP-0304`, `SP-0308`, `SP-0321`, `SP-0328` |
| `review` Connected (1) | `review-bank/daily` | `SP-0170`–`SP-0175`, `SP-0325` |
| `offline` Connected (6) | `offline/{lease,manifest,sync,questions/<id>,active-study/<id>,review}/` | `SP-0319`–`SP-0327`, `SP-0309` |
| `notifications` Connected (1) | `notifications/study-reminder` | `SP-0266`–`SP-0270` |

---

## 3. All Backend Service Modules (`study_plans` & Connected Subsystems)

| Module Path | Key Functions / Responsibilities | Linked Checklist ID(s) |
|---|---|---|
| `backend/apps/study_plans/models.py` | `StudyPlanProfile`, `StudySheetDifficulty`, `PlannerRun`, `StudyPlanItem`, `StudyEvidence` | `SP-0294`, `SP-0296`, `SP-0299`, `SP-0300`, `SP-0368`, `SP-0369` |
| `backend/apps/study_plans/exam_models.py` | `ExamPeriod`, `ExamSchedule`, `ExamSyllabusScope`, `valid_carryover_pair` | `SP-0040`, `SP-0041`, `SP-0045`, `SP-0047`, `SP-0049`, `SP-0297` |
| `backend/apps/study_plans/v3_models.py` | 15 V3 tables, `AUTO_REPLAN_INTERVAL_HOURS=12`, `default_planner_config`, `map_legacy_difficulty` | `SP-0060`, `SP-0065`, `SP-0183`, `SP-0295`, `SP-0298`, `SP-0299` |
| `backend/apps/study_plans/v3_services.py` | `is_v3_enabled_for_user`, `active_planner_config`, `validate_planner_config`, `save_v3_availability`, `create/update/pause/resume_study_plan`, `upsert_pool_item`, `enforce_active_task_pool_cap`, `promote_curriculum_backlog`, `dismiss/restore/defer/replace/complete_manual/record_v3_progress`, `commit/rollback_plan_revision`, `reset_student_learning_profile` | `SP-0005`–`SP-0008`, `SP-0017`–`SP-0039`, `SP-0066`–`SP-0076`, `SP-0117`–`SP-0126`, `SP-0136`–`SP-0144`, `SP-0177`–`SP-0182`, `SP-0185`, `SP-0194`, `SP-0276` |
| `backend/apps/study_plans/curriculum_v3.py` | `refresh_curriculum` (reading chunks, checkpoints, `exam`/`ai-sheet` 8-Q batches, written, written-exam, comprehensive exam, review, companion, link reconciliation) | `SP-0051`–`SP-0056`, `SP-0085`–`SP-0094`, `SP-0189` |
| `backend/apps/study_plans/curriculum_sources_v3.py` | `unattempted_written_questions` & source queries | `SP-0088`, `SP-0082`, `SP-0165` |
| `backend/apps/study_plans/workload_v3.py` | `compute_residual_delta_h`, `estimate_sheet_workload`, `bayesian_speed_multiplier`, `estimate_range_from_confidence`, `preview_plan_feasibility`, `mastery_quiz_minutes` | `SP-0077`–`SP-0084` |
| `backend/apps/study_plans/scheduler_v3.py` | `build_schedule_v3`, `build_horizon_capacities`, `beginner_daily_cap`, `evaluate_rescue_hysteresis`, topological heap & DSU | `SP-0095`–`SP-0114`, `SP-0206`–`SP-0211`, `SP-0312` |
| `backend/apps/study_plans/runner_v3.py` | `replan_user_v3`, `run_replan_tick`, `pull_next_task_into_today`, `available_study_minutes`, dependency DAG | `SP-0042`–`SP-0044`, `SP-0099`, `SP-0107`, `SP-0116`, `SP-0128`–`SP-0135`, `SP-0183`–`SP-0193`, `SP-0199`–`SP-0202` |
| `backend/apps/study_plans/question_sampler_v3.py` | `sample_stratified_questions`, `_allocate_counts`, `DEFAULT_MIX_BY_LEVEL` | `SP-0087`, `SP-0110`, `SP-0156` |
| `backend/apps/study_plans/mastery_v3.py` | `compute_bayesian_mastery`, `compute_readiness_score`, `determine_sheet_state`, `compute_schedule_risk`, `student_analytics_payload` | `SP-0053`, `SP-0056`, `SP-0260`, `SP-0262` |
| `backend/apps/study_plans/page_mapping_v3.py` | `fingerprint_pdf_bytes`, `build_strict_version_page_map` (unwired live) | `SP-0061` |
| `backend/apps/study_plans/remediation_v3.py` | `handle_active_study_failure`, `reset_remediation_on_pass` (bypassed live) | `SP-0147`, `SP-0148` |
| `backend/apps/study_plans/analysis_v3.py` | `run_student_analysis_48h`, `validate_analysis_output`, `build_deterministic_report`, `run_ai_analysis_tick` | `SP-0162`, `SP-0261`, `SP-0265`, `SP-0315` |
| `backend/apps/study_plans/assistant_v3.py` | `handle_assistant_message`, `confirm_assistant_action`, `_parse_deterministic_intent`, `_execute_typed_action`, `_INJECTION_PATTERNS` | `SP-0237`–`SP-0240`, `SP-0306` |
| `backend/apps/study_plans/ai_gateway.py` | `is_ai_permitted`, `reserve_site_ai_budget`, `call_cloudflare_json`, circuit breaker | `SP-0261`, `SP-0288`, `SP-0307`, `SP-0362` |
| `backend/apps/study_plans/integrations_v3.py` | `register_learning_subscribers`, 6 domain signal handlers, `reconcile_open_plan_evidence`, `record_question_retry_zero_xp` | `SP-0143`, `SP-0146`, `SP-0147`, `SP-0150`, `SP-0154`, `SP-0155`, `SP-0157`, `SP-0165`, `SP-0166`, `SP-0170` |
| `backend/apps/study_plans/intelligence_adapter.py` | `propose_plan_patch`, `apply_plan_patch`, `rollback_plan_patch`, `reconcile_intelligence_plan_tasks_for_user`, `reconcile_quarantined_plan_tasks` | `SP-0220`, `SP-0232`, `SP-0235`, `SP-0236`, `SP-0277`, `SP-0306` |
| `backend/apps/study_plans/reminders.py` | `daily_plan_briefing` (V3 + V2 fallback) | `SP-0267` |
| `backend/apps/study_plans/availability.py` | `available_minutes`, `preference_priority` | `SP-0068`, `SP-0368` |
| `backend/apps/study_plans/services.py` | V1 `profile_for`, `save_profile`, `beginner_progress`, `preview_plan`, `generate_plan`, `validate_day`, `PlanChanged` | `SP-0368`, `SP-0371`, `SP-0306` |
| `backend/apps/study_plans/scheduling.py` | V2 `build_schedule_preview` EDF scheduler | `SP-0369` |
| `backend/apps/study_plans/adaptive_habits.py` | V2 `difficulty_multiplier`, `habit_snapshot`, `adaptive_capacity` | `SP-0369`, `SP-0373` |
| `backend/apps/study_plans/evidence.py` | V2 `reading_estimate`, `evidence_pages`, `report_progress`, `remaining_minutes` | `SP-0369` |
| `backend/apps/study_plans/learning_snapshot.py` | `student_exam_periods`, `carryover_exam_period`, `exam_scopes`, `student_exam_schedules`, `student_learning_snapshot`, `exam_plan_default_scopes`, `exam_plan_target_date` | `SP-0040`, `SP-0045`, `SP-0046`, `SP-0063`, `SP-0369` |
| `backend/apps/study_plans/reading_preview.py`, `active_preview.py`, `question_preview.py`, `apply_preview.py` | V2 exam preview, active/question batch builders & HMAC apply | `SP-0369`, `SP-0306` |
| `backend/apps/study_plans/task_progress.py` | V1/V2 `reconcile_review_tasks`, `reconcile_active_tasks`, `reconcile_question_tasks` | `SP-0368`, `SP-0369` |
| `backend/apps/study_plans/review_priorities.py` | `review_exam_dates` (exam-proximity hook for `review/daily.py`) | `SP-0171` |
| `backend/apps/study_plans/serializers.py`, `v3_serializers.py`, `views.py`, `v2_views.py`, `v3_views.py`, `admin_views.py`, `admin.py`, `apps.py`, `urls.py` | Serializers (`task_start_url`), API views, Admin views, Django Admin, `StudyPlansConfig.ready()`, URL routing | `SP-0001`–`SP-0374` |
| `backend/apps/intelligence/{models,ai_models,flags,events,outbox,memory_model,decision_engine,bundles,starmo,ai_gateway,ai_router,ai_quota,ai_privacy,ai_features,privacy,quality,suppression_ledger,backfill}.py` | Full Intelligence P1/P2, Starmo/Starsea, Recovery Bundles, Google AI Gateway, Privacy & Suppression Ledger | `SP-0215`–`SP-0259`, `SP-0277`–`SP-0280`, `SP-0289`, `SP-0292`, `SP-0293`, `SP-0302`, `SP-0307`, `SP-0311`, `SP-0318` |
| `backend/apps/focus/{rescue_models,rescue,rescue_views,planning}.py` | Focus Start Rescue (180s) & Active Study planning adapters | `SP-0086`, `SP-0146`, `SP-0152`, `SP-0212`–`SP-0214`, `SP-0301`, `SP-0308` |
| `backend/apps/review/{daily,planning,policy,services}.py` | Daily review exam sort, horizon review spacing, `REVIEW_RECALLED` emitter | `SP-0170`–`SP-0175`, `SP-0369` |
| `backend/apps/offline/{views,sync,review}.py` | Ed25519 JWT lease, `memory_epoch` fence, 7 batch replay ops | `SP-0309`, `SP-0327` |
| `backend/apps/notifications/reminders.py` | `StudyReminderView` & `dispatch_study_reminders` briefing consumer | `SP-0266`–`SP-0270` |
| `backend/apps/accounts/{personal_data,privacy_suppression,deletion_processing}.py` | Personal data export/erasure (shared config exclusion) & 2-phase external suppression ledger | `SP-0278`, `SP-0279` |
| `backend/apps/entitlements/{access_permissions,free_access_policy,free_access}.py` | `content.premium` paywall, `PAID_ONLY_ACTIONS`, temporary free windows | `SP-0002`–`SP-0004`, `SP-0012` |

---

## 4. All Frontend Components, Pages, Hooks, Stores, APIs & Stylesheets

| File Path | Role | Linked Checklist ID(s) |
|---|---|---|
| `frontend/src/studyPlan/StudyPlanEntry.jsx` | `/study-plan/*` V3 vs Legacy probe, focus/visibility refresh, error retry | `SP-0005`–`SP-0007`, `SP-0011`, `SP-0013`, `SP-0314`, `SP-0366` |
| `frontend/src/studyPlan/v3/StudyPlanV3.jsx` | 5-tab V3 workspace, KPIs, week strip, task cards, inline Progress/Defer/Dismiss modals, calendar, pool, revisions | `SP-0016`, `SP-0034`, `SP-0035`, `SP-0102`, `SP-0105`, `SP-0115`–`SP-0127`, `SP-0136`, `SP-0139`, `SP-0176`, `SP-0194`, `SP-0197`, `SP-0198`, `SP-0206`, `SP-0237`, `SP-0317`, `SP-0319`, `SP-0320`, `SP-0332`–`SP-0336`, `SP-0339`, `SP-0345`, `SP-0346`, `SP-0363`, `SP-0364` |
| `frontend/src/studyPlan/v3/PlanWizardModal.jsx` | 4-step Plan Creation Wizard, feasibility preview, RTL slide, Escape guard | `SP-0016`–`SP-0028`, `SP-0050`, `SP-0053`, `SP-0059`, `SP-0340`, `SP-0346`, `SP-0352`, `SP-0365` |
| `frontend/src/studyPlan/v3/StudyPlanSettings.jsx` | Availability presets, over-8h safety gate, mode/rhythm, review/post-exam, timezone, privacy reset | `SP-0066`, `SP-0067`, `SP-0069`, `SP-0076`, `SP-0271`, `SP-0273`, `SP-0276`, `SP-0353` |
| `frontend/src/studyPlan/v3/AnalyticsPanel.jsx` | Separated Coverage/Completion/Mastery/Readiness/External bars & 48h report refresh | `SP-0260`, `SP-0261`, `SP-0263`, `SP-0314` |
| `frontend/src/studyPlan/v3/AssistantDrawer.jsx` | Slide-over Starmo drawer (`usePresence` + `useSheetDrag`), quota, chat & intelligence panel | `SP-0237`–`SP-0248`, `SP-0255`, `SP-0314`, `SP-0340`, `SP-0346` |
| `frontend/src/studyPlan/v3/studyPlanV3Copy.js` | 234 EN / 234 AR bilingual dictionary (`sp3Text`) | `SP-0162`, `SP-0351` |
| `frontend/src/studyPlan/v3/study-plan-v3.css` | Fluid mobile-first V3 CSS, RTL switch/logical props, reduced-motion, 44px targets | `SP-0341`, `SP-0350`, `SP-0351`, `SP-0356`–`SP-0359` |
| `frontend/src/pages/StudyPlan.jsx` & `studyPlan/{PlanSettings,TaskEditor,DayCapacityEditor,ReadingPlanPanel,LearningPreview,ReadingProgress,model,sections}.*` | Legacy V1 weekly planner & V2 exam planner + CSS (`route-study-plan.css`, `study-plan.css`, `connected.css`, `sections.css`) | `SP-0323`, `SP-0324`, `SP-0347`, `SP-0354`, `SP-0356`–`SP-0358`, `SP-0368`–`SP-0373` |
| `frontend/src/features/admin/StudyPlanAdmin.jsx` & `api/adminControl.js` | 5-tab Admin 3.0 Control Center & client UUID/reason guard | `SP-0014`, `SP-0283`–`SP-0288`, `SP-0310`, `SP-0351` |
| `frontend/src/api/{studyPlan,studyPlanV3,intelligence,rescue,review}.js` | Typed REST clients & IndexedDB fallback wrappers | `SP-0001`–`SP-0374` |
| `frontend/src/offline/{studyPlan,rescueSync,activeStudy,review,coordinator,OfflineSettings}.*` | Account/cohort-scoped snapshot cache, `study_plan_progress` / `rescue_session_sync` / `active_study` / `review` offline replay | `SP-0275`, `SP-0319`–`SP-0331` |
| `frontend/src/rescue/{RescueEntry,StartRescue,useStartRescue,model,storage,rescue.css}` | Dashboard entry & Focus 180s Start Rescue dialog, clock & IndexedDB store | `SP-0212`–`SP-0214`, `SP-0321`, `SP-0328`, `SP-0331`, `SP-0348`, `SP-0360` |
| `frontend/src/components/intelligence/ContextualIntelligenceStrip.jsx` | 10-surface compact recovery recommendation strip | `SP-0149`, `SP-0158`, `SP-0161`, `SP-0167`, `SP-0175`, `SP-0249`, `SP-0254`, `SP-0264`, `SP-0360` |
| `frontend/src/pages/{LearningMemory,PersonalBundleView,Progress,Biweekly,Questions,Review,Settings,WelcomeOnboarding}.jsx` | Connected Memory, Bundle, Progress, Biweekly `?report=`, Questions `?plan_task=`, Review `?item=`, Settings, Onboarding | `SP-0153`, `SP-0160`, `SP-0163`, `SP-0170`, `SP-0173`, `SP-0233`, `SP-0253`, `SP-0255`–`SP-0259`, `SP-0264`, `SP-0272`–`SP-0275`, `SP-0277`, `SP-0349`, `SP-0369` |
| `frontend/src/workspace/assistance/{StudyCompanion,StarmoIntelligencePanel,CompanionAiChat,CompanionCharacter,TypedExplanation,useCompanionMotion}.*` & `CompanionCard.jsx` & `StarmoLivingLab.jsx` | Unified Starmo & Starsea pet, canvas rig, micro-cards, Sheet AI chat, P2 guided actions & Living Lab | `SP-0237`–`SP-0248`, `SP-0316`, `SP-0351`, `SP-0352` |
| `frontend/src/workspace/knowledge/{usePlannedSourceNavigation,ReviewRecovery}.*` & `CatalogFocusWorkspace.jsx` & `ActiveStudyQuiz.jsx` | Deep-link reader/Active Study/Explain handoffs (`studyPage`, `studyActivity`, `studyQuestion`) | `SP-0122`, `SP-0145`, `SP-0149`, `SP-0151`, `SP-0172` |
| `frontend/src/components/motion/*` & `frontend/src/lib/{motion*,expressive*}.js` & `ConfirmDialog.jsx` | Motion 6.0 staging gate, springs, `ExpressiveRoutes`, `useGlide`, `usePresence`, `useSheetDrag`, reduced-motion | `SP-0336`, `SP-0338`–`SP-0344`, `SP-0346` |
| `frontend/src/lib/{studyPlanMessages,featureAvailability,authz,notificationRoutes,routeMetadata,navigationRoute}.js` | Legacy 250/250 copy, route permissions, notification destinations, metadata | `SP-0014`, `SP-0269`, `SP-0332`, `SP-0351` |

---

## 5. Database Models & Every State / Status Enum

| Model | State / Status Field(s) | Enum Values Covered | Linked Checklist ID(s) |
|---|---|---|---|
| `StudyPlan` | `status`, `mode`, `goal_type`, `intensity`, `edition` | `draft` (unused), `active`, `rescue_active`, `paused`, `completed`, `archived`; `beginning`/`normal`/`custom`; `exam_period`/`custom_date`; `relaxed`/`balanced`/`intensive`; `university`/`lockin` | `SP-0017`, `SP-0018`, `SP-0022`, `SP-0030`–`SP-0039`, `SP-0059`, `SP-0206`–`SP-0211` |
| `TaskPoolItem` | `state`, `tier`, `activity`, `evidence_source` | `pool_ready`, `curriculum_backlog`, `scheduled`, `in_progress`, `completed`, `deferred`, `dismissed`, `remediation_capped`, `archived`; all 5 tiers; all 8 activities; `objective`/`self_reported`/`legacy` | `SP-0085`–`SP-0094`, `SP-0108`, `SP-0120`–`SP-0126`, `SP-0147`, `SP-0148`, `SP-0176`–`SP-0182`, `SP-0295` |
| `StudyPlanItem` | `status`, `activity`, `evidence_source`, `question_source` | `planned`, `in_progress`, `completed`, `deferred`, `paused`, `superseded`, `dismissed`; all 8 activities | `SP-0106`, `SP-0121`, `SP-0136`, `SP-0186`, `SP-0296`, `SP-0368`, `SP-0374` |
| `PlanRevision` | `trigger` | `manual_apply`, `auto_12h`, `auto_24h`, `auto_48h`, `welcome_back`, `rollback`, `assistant`, `settings_change`, `shadow` | `SP-0007`, `SP-0099`, `SP-0183`, `SP-0194`, `SP-0197`, `SP-0298` |
| `PlannerConfigVersion` | `status` | `draft`, `published`, `rolled_back` | `SP-0185`, `SP-0286`, `SP-0288` |
| `SheetDifficultyProfile` | `level`, `source` | `easy`/`medium`/`advanced`/`hard`; `ai_precomputed`/`admin_override`/`migrated_legacy`/`default` | `SP-0060`, `SP-0062`, `SP-0065`, `SP-0287`, `SP-0370` |
| `MasterySnapshot` | `sheet_state`, `schedule_risk`, `confidence` | `not_started`..`mastered`; `on_track`..`critical`; `insufficient_data`..`high` | `SP-0260`, `SP-0262` |
| `AnalysisRun` | `status` | `running`, `succeeded`, `fallback`, `failed`, `skipped_unchanged` | `SP-0261`, `SP-0265`, `SP-0298` |
| `AssistantActionLog` | `status` | `proposed`, `executed`, `rejected`, `failed` (unused), `rate_limited` (unused) | `SP-0238`–`SP-0240`, `SP-0298` |
| `PlanPatchProposal` | `scope`, `patch_type`, `status` | `minor_within_budget`/`major_requires_approval`; 5 patch types; `proposed`/`applied`/`rejected`(unused)/`rolled_back`/`expired`/`cancelled` | `SP-0232`, `SP-0235`, `SP-0236`, `SP-0298` |
| `ExamPeriod` / `ExamSchedule` | `status`, `kind`, `exam_type` | `draft`/`tentative`/`confirmed`; `midterm`/`final`/`other`; `theory`/`practical`/`oral` | `SP-0040`, `SP-0047`, `SP-0297` |
| `RescueSession` | `status`, `task_type`, `exit_reason` | `proposed`/`active`/`paused`/`stopped`/`continued`/`finished`; `read`/`summary`/`explain`(disabled); 11 exit reasons | `SP-0212`–`SP-0214`, `SP-0301` |
| `LearnerConceptState` / `Intervention` / `PersonalBundle` | `status` | 6 concept states; 10 intervention states; 5 bundle states (`tier_0`/`tier_1`) | `SP-0218`, `SP-0229`–`SP-0231`, `SP-0250`, `SP-0252`, `SP-0255`–`SP-0259` |

---

## 6. Feature Flags, Settings & Background Workers

| Flag / Worker | Type | Default | Linked Checklist ID(s) |
|---|---|---|---|
| `CohortRolloutRule` (`enabled`, `shadow_mode`, `ai_enabled`, `assistant_enabled`) | DB per-cohort | `False` | `SP-0005`–`SP-0007`, `SP-0285` |
| `STUDY_PLAN_V3_ENABLED` / `STUDY_PLAN_V3_USER_IDS` / `universal_premium_rollout` | Env (staging only) / DB config | `False` | `SP-0008` |
| `STUDY_PLAN_V2_ENABLED` / `STUDY_PLAN_V2_USER_IDS` | Env | `False` (`True` staging) | `SP-0009`, `SP-0171`, `SP-0369` |
| `FREE_ACCESS_V1_ENABLED` & Free Windows | Env / Code | `False` (prod) | `SP-0002`, `SP-0012` |
| `WRITTEN_EXAMS_ENABLED` / `WRITTEN_AI_ENABLED` | Env | `False` | `SP-0088`, `SP-0166` |
| `START_RESCUE_ENABLED` + `VITE_START_RESCUE_ENABLED` + `RESCUE_EXPLAIN_ENABLED` | Env / Code | `False` | `SP-0212`–`SP-0214` |
| `KNOWLEDGE_ENABLED` / `KNOWLEDGE_AI_ENABLED` | Env | `True` / `False` | `SP-0214`, `SP-0172` |
| 12 Intelligence & Google AI DAG flags (`intelligence_core`..`google_ai_embeddings`) | DB `ConfigurationEntry` | All `False` | `SP-0215`, `SP-0222`, `SP-0289` |
| `GOOGLE_AI_ENABLED` / `GOOGLE_AI_STUDENT_APPROVED` / `GOOGLE_AI_FREE_MODELS` | Env / Hardcoded | `False` / `False` / `{}` | `SP-0222`, `SP-0228`, `SP-0311` |
| `__LOCKIN_MOTION6_STAGING__` & `lockin.staging.motion-version` | Build SHA / `localStorage` | `false` (prod) | `SP-0338`–`SP-0344` |
| `run_operations_scheduler` (`study_plan_replan_tick` -> `run_study_plan_v3_tick` 300s; `study_plan_ai_tick` -> `run_study_plan_ai_tick` 600s; `intelligence_outbox_fast` -> `process_intelligence_outbox` 10s; `intelligence_decisions` -> `process_intelligence_decisions` 30s; `intelligence_suppression_sync` -> `apply_privacy_suppression_ledger` 60s; `study_reminders` -> `dispatch_study_reminders` 60s; `written_exams` -> `grade_written_exams` 15s) | Periodic scheduler | Production active (`staging-workers` gated in staging) | `SP-0183`–`SP-0193`, `SP-0217`, `SP-0229`, `SP-0261`, `SP-0267`, `SP-0279`, `SP-0315`, `SP-0318` |
| `backfill_study_plan_v3` & `backfill_intelligence_events` | Operator CLI | On-demand | `SP-0221`, `SP-0370` |

---

## 7. Existing Automated Test Suite Cross-Reference (73 Files Audited)

| Suite | Files | Existing Coverage | Mapped Checklist IDs & Uncovered Gaps |
|---|---|---|---|
| Backend `study_plans/tests/` (21 files, 168 tests) | `test_api`, `test_planner`, `test_scheduling`, `test_foundation*`, `test_reading_preview`, `test_apply_preview`, `test_adaptive`, `test_carryover`, `test_habit_adaptation`, `test_question_preview`, `test_tripoli_*`, `test_pkg1`–`test_pkg6`, `test_p0_reconciliation`, `test_v3_curriculum` | V1/V2/V3 core domain, 80 cap, 12h cadence, scheduler, integrations, Cloudflare AI, Admin RBAC, Tripoli exams | Covers core backend for `SP-0001`–`SP-0211`, `SP-0260`–`SP-0261`, `SP-0283`–`SP-0288`, `SP-0368`–`SP-0373`. **Zero tests** for raw UUID/int 500s (`SP-0361`) or live `last_activity_at` Welcome-Back (`SP-0099`). |
| Backend `intelligence/tests/` (12 files, 60 tests) | `test_wp01`–`test_wp03`, `test_domain_hooks`, `test_p1/p2_final_hardening`, `test_p2_decision_engine_scenarios`, `test_p2_study_plan_bundles_starmo`, `test_full_platform_integration`, `test_final_acceptance_journeys`, `test_google_ai_integration`, `test_staging_google_ai_flags` | Outbox, 4D mastery, quarantine, privacy ledger, decision engine, bundles, `PlanPatchProposal`, Starmo, Google AI gateway | Covers `SP-0215`–`SP-0259`, `SP-0277`–`SP-0280`, `SP-0289`, `SP-0292`, `SP-0293`. **Zero tests** for `StudentPlanPatchRollbackView` post-expiry policy (`SP-0015`) or `p2_views` raw `int()` 500s (`SP-0361`). |
| Backend `focus` & `notifications` (3 files, 39 tests) | `test_rescue.py`, `test_page_active_study.py`, `test_study_briefings.py` | Start Rescue API, Active Study pages/offline, Study briefings | Covers `SP-0145`–`SP-0152`, `SP-0212`–`SP-0214`, `SP-0266`–`SP-0270`. |
| Frontend Unit `frontend/tests/` (21 files, 91 tests) | `study-plan*.test.js`, `plan-sections`, `start-rescue`, `intelligence-p1/p2`, `companion-*`, `living-companion`, `starmo-living-lab`, `motion-*`, `review-*` | Copy parity, offline progress, Start Rescue clock/store, companion motion, Motion 5/6 springs | Covers unit aspects of `SP-0162`, `SP-0213`, `SP-0243`, `SP-0247`, `SP-0319`–`SP-0325`, `SP-0338`–`SP-0344`, `SP-0351`. |
| Frontend E2E `frontend/e2e/` (16 files, 82 tests) | `study-plan*.spec.js`, `intelligence-*.spec.js`, `plans-current-access`, `companion-*`, `profile-companion`, `motion-5*`, `focus-app-motion` | V1/V2/V3 student flows, Memory/Bundles/Starmo, Motion 5.x | **Confirmed E2E Gaps**: ZERO E2E for Start Rescue (`SP-0212`–`SP-0214`), ZERO E2E for Admin Study Plan 3.0 (`SP-0283`–`SP-0288`), ZERO E2E for V3 Written/Written Exam (`SP-0164`–`SP-0167`), stale `auto_48h` mock in `study-plan-v3.spec.js` (`SP-0197`), Motion 6 E2E skipped outside staging SHA (`SP-0338`–`SP-0340`), ZERO E2E for student Google AI (`SP-0222`). |

---

## 8. Explicitly Out-of-Scope Components (Justified)

| Component / App | Justification |
|---|---|
| `apps/payments`, `apps/wallet2`, `apps/invoices`, `apps/refunds`, `apps/commerce_integrations`, `android/libyana-gateway` | Commercial billing/checkout pipelines; Study Plan consumes ONLY the resulting `entitlements` decision (`content.premium` / `questions.access`), which IS covered in `SP-0002`–`SP-0004` and `SP-0012`. |
| `apps/community`, `apps/moderation`, `apps/rankings`, `apps/cosmetics`, `apps/telegram_content`, `apps/class_schedule` | Independent platform verticals with zero Study Plan domain ownership, FKs, or runtime signal subscriptions. |
| `frontend/src/workspace/ink/*`, `PaperWorkspace.jsx`, `LockInLobby.jsx`, `LockInLive.jsx`, `LockInMode.jsx` | PDF stylus ink engine and live group study rooms; Study Plan only hands off to `CatalogFocusWorkspace` (`?studyPage=`/`studyActivity=`, covered in `SP-0122`, `SP-0145`) and reads legacy `FocusSession` minutes in V2 `adaptive_habits.py` (`SP-0373`). |
| `frontend/src/pages/LearningObjectStudy.jsx` | Verified during discovery to read zero Study Plan query params (`plan_task`, `studyPage`, etc.) and have no Study Plan integration. |
