# Lock-in Study Plan — System Architecture & Integration Map

- **Branch**: `0.1.6`
- **Discovery Anchor Commit**: `7297c56`
- **Scope**: Study Plan 3.0 (V3), Legacy Study Plan (V1/V2), Admin 3.0 Control Center, 12-Hour Automatic Rebalancing, Intelligence P1/P2 & Decision Engine, Unified Starmo & Starsea Companion, Focus Start Rescue vs. Study Plan Rescue Mode, Active Study / Questions / Written / Review / Offline / Notifications / Privacy Integrations, and Motion 6.0.

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client["Frontend SPA (React / Vite / PWA)"]
        Entry["StudyPlanEntry.jsx (/study-plan/*)"]
        SP3["StudyPlanV3.jsx (5 Tabs: Today, Plan, Pool, Analytics, Settings)"]
        Wiz["PlanWizardModal.jsx (4-Step Wizard)"]
        Asst["AssistantDrawer.jsx + CompanionAiChat.jsx"]
        StarmoUI["StarmoIntelligencePanel.jsx ($0 AI Guided Actions)"]
        LegacySP["pages/StudyPlan.jsx (V1/V2 Weekly & Exam Planner)"]
        AdminUI["features/admin/StudyPlanAdmin.jsx (5 Admin Tabs)"]
        CIStrip["ContextualIntelligenceStrip.jsx (10 Surfaces)"]
        MemUI["LearningMemory.jsx & PersonalBundleView.jsx"]
        FocusUI["CatalogFocusWorkspace.jsx + StudyCompanion.jsx + StartRescue.jsx"]
        OfflineFE["offline/studyPlan.js + rescueSync.js + coordinator.js (IndexedDB)"]
        Motion6["Motion 6.0 (MotionProvider, ExpressiveRoutes, useGlide, usePresence, useSheetDrag)"]
    end

    subgraph API["Django REST API (/api/v1/)"]
        SP3API["study_plans/v3_views.py (26 endpoints)"]
        SP2API["study_plans/v2_views.py (7 endpoints)"]
        SP1API["study_plans/views.py (6 endpoints)"]
        AdminAPI["study_plans/admin_views.py (7 endpoints)"]
        IntelAPI["intelligence/views.py + p2_views.py + ai_views.py (48 endpoints)"]
        RescueAPI["focus/rescue_views.py (2 endpoints)"]
        OffAPI["offline/views.py (6 endpoints)"]
    end

    subgraph Core["Backend Domain Engines (Modular Monolith)"]
        V3Svc["v3_services.py + curriculum_v3.py + workload_v3.py"]
        Sched["runner_v3.py + scheduler_v3.py (Topological Heap + DSU)"]
        Mastery["mastery_v3.py + analysis_v3.py + assistant_v3.py"]
        Adapter["intelligence_adapter.py (PlanPatchProposal)"]
        IntV3["integrations_v3.py (6 Domain Event Subscribers)"]
        IntelEng["intelligence: events.py -> outbox.py -> memory_model.py -> decision_engine.py -> bundles.py -> starmo.py"]
        AIGW["AI Gateways: study_plans/ai_gateway.py (Cloudflare) & intelligence/ai_gateway.py (Google AI)"]
        Privacy["accounts/personal_data.py + privacy_suppression.py + suppression_ledger.py"]
    end

    subgraph Workers["Background Scheduler (run_operations_scheduler)"]
        WReplan["study_plan_replan_tick (every 300s -> 12h due plans)"]
        WAI["study_plan_ai_tick (every 600s -> 48h analysis)"]
        WOutbox["intelligence_outbox_fast (every 10s)"]
        WDec["intelligence_decisions (every 30s)"]
        WSupp["intelligence_suppression_sync (every 60s)"]
        WRem["study_reminders (every 60s -> daily_plan_briefing)"]
    end

    subgraph DB["PostgreSQL (Production Truth)"]
        SPDB[("study_plans: 22 tables\n(5 legacy/exam + 17 V3)")]
        IntelDB[("intelligence: 19 tables\n(13 core/P2 + 6 AI)")]
        FocusDB[("focus / review / questions / assessments / content")]
        Ledger[("External NDJSON Privacy Suppression Ledger")]
    end

    Entry -->|"GET v3/today enabled=true"| SP3
    Entry -->|"403 or enabled!=true"| LegacySP
    SP3 --> Wiz & Asst & CIStrip & Motion6
    Asst --> StarmoUI
    SP3 --> SP3API
    SP3 -.-> OfflineFE
    LegacySP --> SP1API & SP2API
    AdminUI --> AdminAPI
    CIStrip & MemUI & StarmoUI --> IntelAPI
    FocusUI --> RescueAPI & IntelAPI
    OfflineFE --> OffAPI & SP3API & RescueAPI

    SP3API --> V3Svc & Sched & Mastery
    AdminAPI --> V3Svc
    IntelAPI --> IntelEng & Adapter & AIGW
    Adapter --> Sched & V3Svc
    FocusDB -->|"Domain Signals"| IntV3 & IntelEng
    IntV3 --> SPDB
    Sched & V3Svc & Mastery --> SPDB
    IntelEng --> IntelDB
    Workers --> Sched & Mastery & IntelEng & Privacy
    Privacy --> Ledger & DB
```

---

## 2. Entry Routing & Version Selection Decision Flow (`/study-plan`)

```mermaid
flowchart TD
    Start["Student navigates to /study-plan/*"] --> Auth{"Authenticated & active\ncontent.premium entitlement?"}
    Auth -->|"No auth"| Login["Redirect to Login"]
    Auth -->|"No content.premium\n(Free or questions.access only)"| Denied["403 SubscriptionProtectedPermission\n(except POST v3/profile/reset)"]
    Auth -->|"Yes"| Probe["StudyPlanEntry.jsx parallel probe:\n1. GET /study-plan/v3/today\n2. GET /study-plan/v2/exams"]

    Probe --> V3Check{"Backend is_v3_enabled_for_user(user)"}
    V3Check -->|"1. CohortRolloutRule exists"| RuleEval{"rule.enabled AND\nNOT rule.shadow_mode?"}
    RuleEval -->|"True"| V3On["200 enabled=true -> Lazy-load StudyPlanV3.jsx"]
    RuleEval -->|"False"| V3Off["403 -> Fallback to Legacy StudyPlan.jsx"]
    V3Check -->|"2. No cohort rule"| PilotCheck{"user.id in STUDY_PLAN_V3_USER_IDS\nOR STUDY_PLAN_V3_ENABLED\nOR universal_premium_rollout?"}
    PilotCheck -->|"True"| V3On
    PilotCheck -->|"False"| V3Off

    Probe -->|"Network / 5xx error\n(non-403) on v3/today"| OfflineCheck{"Valid IndexedDB snapshot\nfor (user, cohort) + lease?"}
    OfflineCheck -->|"Yes"| V3Offline["Render StudyPlanV3 with offline=true banner"]
    OfflineCheck -->|"No"| ErrorAlert["Render role=alert error + Try Again button"]

    V3Off --> V2Check{"STUDY_PLAN_V2_ENABLED\n& pilot match?"}
    V2Check -->|"Yes"| LegacyExam["Legacy StudyPlan.jsx + Exam ReadingPlanPanel (V2)"]
    V2Check -->|"No"| LegacyV1["Legacy StudyPlan.jsx (V1 Weekly/Manual; examNotice=plan.examDenied)"]
```

---

## 3. Study Plan 3.0 Lifecycle & State Machines

### 3.1 `StudyPlan.Status` Transitions

```mermaid
stateDiagram-v2
    [*] --> active: POST /study-plan/v3/plans\n(immediate replan_user_v3)
    active --> rescue_active: Replan feasibility < 0.90\n(rescue_enter_feasibility)
    rescue_active --> active: Replan feasibility >= 1.00\n(rescue_exit_feasibility hysteresis)
    active --> paused: POST /plans/{id}/pause\n(future auto items -> PAUSED)
    rescue_active --> paused: POST /plans/{id}/pause
    paused --> active: POST /plans/{id}/resume\n(when rescue_active=False)
    paused --> rescue_active: POST /plans/{id}/resume\n(when rescue_active=True)
    active --> completed: PATCH /plans/{id} status=completed
    rescue_active --> completed: PATCH /plans/{id} status=completed
    active --> archived: PATCH /plans/{id} status=archived\n(clears next_replan_at, withdraws future auto items)
    rescue_active --> archived: PATCH /plans/{id} status=archived
    paused --> archived: PATCH /plans/{id} status=archived
    completed --> archived: PATCH /plans/{id} status=archived

    note right of paused
        Observed Gap: paused_until date is stored
        but neither run_replan_tick nor replan_user_v3
        auto-resumes plans when paused_until <= today.
    end note
```

### 3.2 `TaskPoolItem.State` Transitions

```mermaid
stateDiagram-v2
    [*] --> pool_ready: curriculum_v3 / upsert_pool_item /\napply_plan_patch
    pool_ready --> scheduled: commit_plan_revision places slice
    pool_ready --> curriculum_backlog: enforce_active_task_pool_cap (>80)\nor unlinked cleanup
    scheduled --> curriculum_backlog: enforce_active_task_pool_cap demotion\n(supersedes unlocked future StudyPlanItems)
    deferred --> curriculum_backlog: enforce_active_task_pool_cap demotion
    curriculum_backlog --> pool_ready: promote_curriculum_backlog\n(when active count < 80)
    scheduled --> in_progress: partial record_v3_progress
    pool_ready --> in_progress: partial record_v3_progress
    scheduled --> deferred: POST /tasks/{id}/defer\n(sets deferred_until)
    pool_ready --> deferred: POST /tasks/{id}/defer
    deferred --> scheduled: replan on/after deferred_until
    deferred --> pool_ready: POST /tasks/{id}/restore
    scheduled --> dismissed: POST /tasks/{id}/dismiss\n(tombstone: never auto-resurrected)
    pool_ready --> dismissed: POST /tasks/{id}/dismiss
    dismissed --> pool_ready: POST /tasks/{id}/restore
    scheduled --> completed: objective signal (integrations_v3)\nor complete_manual_task (self_reported, 0 XP)
    in_progress --> completed: objective signal or complete_manual_task
    pool_ready --> completed: objective signal
    scheduled --> remediation_capped: remediation_v3 (>=3 fails)\n[NOTE: bypassed by live integrations_v3!]
    pool_ready --> archived: PlanPatch rollback / quarantine / privacy reset
    scheduled --> archived: PlanPatch rollback / quarantine / privacy reset
```

### 3.3 `PlanPatchProposal.Status` Transitions (Intelligence → Study Plan Adapter)

```mermaid
stateDiagram-v2
    [*] --> proposed: POST /intelligence/plan-patches\nor Starmo propose_study_plan_patch\n(15m confirm_token + expected_revision)
    proposed --> applied: POST /plan-patches/{id}/apply\n(valid token + revision match + premium + unquarantined)
    proposed --> expired: Apply attempted after confirm_expires_at
    proposed --> cancelled: Entitlement lost / sheet quarantined /\npersonalization opt-out / memory reset / suppression ledger
    applied --> rolled_back: POST /plan-patches/{id}/rollback\n(future-only rollback to before_revision)
```

---

## 4. 12-Hour Automatic Rebalancing & Scheduling Pipeline

```mermaid
sequenceDiagram
    autonumber
    participant Ops as run_operations_scheduler (every 300s)
    participant Tick as run_replan_tick (batch=25, max=20s)
    participant DB as PostgreSQL
    participant Replan as replan_user_v3 (User FOR UPDATE)
    participant Ev as integrations_v3.reconcile_open_plan_evidence
    participant Cur as curriculum_v3.refresh_curriculum
    participant Cap as enforce_active_task_pool_cap (<=80)
    participant Sched as scheduler_v3.build_schedule_v3
    participant Commit as commit_plan_revision

    Ops->>Tick: Claim ScheduledJobState("study_plan_replan_tick")
    Tick->>DB: SELECT StudyPlan (ACTIVE|RESCUE_ACTIVE, auto_replan=True, next_replan_at <= now)\nORDER BY next_replan_at, id FOR UPDATE SKIP LOCKED LIMIT 25
    Tick-->>DB: Extract unique user_ids & release claim tx

    loop For each user_id (until elapsed >= 20s)
        Tick->>Replan: replan_user_v3(user, trigger=AUTO_12H)
        Replan->>DB: Lock User row (SELECT FOR UPDATE)
        Replan->>Replan: Re-verify V3 enabled + content.premium + due plans still due
        Replan->>Replan: Sync ExamPeriod target_date drift; identify protected_pool_ids (non-due plans)
        Replan->>Ev: Catch-up reconcile Questions, Written, Written Exams, Review, Mastery, Active Study
        Replan->>Cur: Refresh authorized scopes, discover new sheets, drop deleted/excluded links
        Replan->>Cap: Demote lowest-priority unlocked items >80 to curriculum_backlog; promote available
        Replan->>Sched: Build horizon capacities (exam days, post-exam 40%, beginner cap, welcome-back 85%, fixed/pinned items, 20% review share)
        Sched->>Sched: Compute feasibility & Rescue Mode hysteresis (<0.90 enter / >=1.00 exit)
        Sched->>Sched: Topological min-heap (final_review -> urgent -> remedial -> review -> core -> optional) + DSU day-skip
        Replan->>Commit: Supersede ONLY unlocked/unpinned future auto items; bulk_create new StudyPlanItems + PlanRevision(AUTO_12H)
        Replan->>DB: Set last_replan_at = now, next_replan_at = now + 12h; update StudyPlan.status & rescue_active
    end
```

---

## 5. Multi-Plan Shared Pool & Cross-Domain Data Model

```mermaid
erDiagram
    User ||--o| StudyPlanProfile : "account budget & timezone"
    User ||--o| StudentLearningProfile : "V3 calibration & AI opt-in"
    User ||--o| LearnerMemoryProfile : "Intelligence P1/P2 privacy & Starmo mode"
    User ||--o{ StudyPlan : "multiple concurrent goals"
    StudyPlan }o--o| ExamPeriod : "optional exam period"
    StudyPlan ||--o{ PlanScope : "authorized subjects"
    StudyPlan ||--o{ PlanScopeExclusion : "studied_externally / manual_exclude"
    StudyPlan ||--o{ PlanTaskLink : "shared task links"
    TaskPoolItem ||--o{ PlanTaskLink : "deduplicated canonical_key"
    TaskPoolItem ||--o{ StudyPlanItem : "scheduled day slices"
    PlanRevision ||--o{ StudyPlanItem : "immutable revision snapshot"
    StudyPlan ||--o{ PlanPatchProposal : "Intelligence P2 patches"
    PlanPatchProposal }o--o| PlanRevision : "before / applied / rollback"
    User ||--o{ LearningEvent : "objective & exposure events"
    LearningEvent ||--o{ LearningOutboxEvent : "priority 1..4 queue"
    User ||--o{ LearnerConceptState : "4D Beta mastery"
    User ||--o{ Intervention : "single-arbitrator recommendations"
    User ||--o{ PersonalBundle : "Tier 0 / Tier 1 recovery"
    User ||--o{ RescueSession : "Focus 180s Start Rescue (isolated)"
```

---

## 6. Intelligence, Starmo/Starsea & Privacy Anti-Resurrection Pipeline

```mermaid
flowchart LR
    subgraph Sources["10 Domain Emitters"]
        Q["Questions & Retries"]
        AS["Active Study Checkpoints"]
        Rev["Review Bank & Weekly Recall"]
        W["Written & Written Exams"]
        Quiz["Assessments / Mastery Quizzes"]
        Exp["Reading / Summaries / Companion / Focus (weight=0)"]
    end

    subgraph P1["Intelligence P1 (10s Outbox)"]
        Emit["emit_learning_event()\n(PG CTE checks suppression + dedup)"]
        Outbox["process_intelligence_outbox\n(SKIP LOCKED, fair max 25/user)"]
        Beta["memory_model.py\n4D Beta Posterior\n(understanding, retention, application, recall)"]
    end

    subgraph P2["Intelligence P2 (30s Decision Engine)"]
        Dirty["DirtyConceptQueue"]
        Dec["decision_engine.py\nPriority = 0.35*need + 0.25*exam\n+ 0.20*val + 0.10*conf + 0.10*prereq"]
        Interv["Intervention (48h cooldown,\n2-stage unseen verify 3-7d,\n>=2 fails -> QualityFlag)"]
        Bundle["PersonalBundle\n(Tier 1 Cache -> Tier 0 Deterministic)"]
        Patch["PlanPatchProposal\n(15m confirm_token, revision fence)"]
    end

    subgraph Starmo["Unified Starmo & Starsea"]
        Ctx["starmo/context (<=800 tok, $0 AI)"]
        Act["8 Typed Actions ($0 AI)"]
        Nudge["starmo/nudge-surface\n(quiet:0, balanced:2/d, proactive:4/d,\nquiet hours + distraction-free)"]
        Chat["starmo/message\n(Sheet AI Chat -> Google AI\n[currently fallback: STUDENT_APPROVED=False])"]
    end

    subgraph Priv["Privacy & Anti-Resurrection"]
        Reset["Memory Reset / Account Erasure\n(memory_epoch += 1)"]
        WAL["2-Phase External NDJSON Ledger\n(HMAC-SHA256 + Hash Chain + pg_xid)"]
        OffFence["Offline Sync Fence\n(403 offline_memory_epoch_stale)"]
    end

    Sources --> Emit --> Outbox --> Beta --> Dirty --> Dec --> Interv
    Interv --> Bundle & Patch & Ctx
    Patch -->|"confirm_token"| SP["Study Plan 3.0\n(replan or today append)"]
    Ctx --> Act & Nudge & Chat
    Reset --> WAL & OffFence
    WAL -->|"60s reconcile + pre-backfill"| Outbox
```

---

## 7. Feature Flag DAG & Gating Hierarchy

```mermaid
flowchart TD
    subgraph SPFlags["Study Plan Gating"]
        SPSub["content.premium entitlement\n(strictly paid; questions.access blocked)"]
        CohortRule["CohortRolloutRule\n(enabled AND NOT shadow_mode)\nOverrides global flags!"]
        EnvV3["STUDY_PLAN_V3_ENABLED /\nSTUDY_PLAN_V3_USER_IDS\n(staging.py only; absent in base.py)"]
        Univ["PlannerConfigVersion\nuniversal_premium_rollout"]
        SPV2["STUDY_PLAN_V2_ENABLED /\nSTUDY_PLAN_V2_USER_IDS"]
        SPSub --> CohortRule --> EnvV3 --> Univ
    end

    subgraph IntelDAG["Intelligence 12-Flag Fail-Closed DAG (all default False)"]
        IC["intelligence_core"]
        CQQ["content_quality_quarantine"]
        HB["history_backfill\n(staging hard override: False)"]
        KM["knowledge_map"]
        SR["smart_recovery_v1"]
        PBD["personal_bundle_deterministic"]
        SPPro["starmo_proactive"]
        GAIG["google_ai_gateway"]
        GAIS["google_ai_starmo"]
        GAIGen["google_ai_generation"]
        GAID["google_ai_decisions"]
        GAIE["google_ai_embeddings"]

        IC --> CQQ & KM & GAIG
        CQQ --> HB & SR
        KM --> SR & GAID & GAIE
        SR --> PBD & SPPro
        GAIG --> GAIS & GAIGen & GAID & GAIE
        PBD --> GAIGen
    end

    subgraph OtherFlags["Adjacent & Client Flags"]
        RescueFlag["START_RESCUE_ENABLED (False)\n+ VITE_START_RESCUE_ENABLED (false)\n+ RESCUE_EXPLAIN_ENABLED (False)"]
        WrittenFlag["WRITTEN_EXAMS_ENABLED (False)\n+ WRITTEN_AI_ENABLED (False)"]
        GAIStudent["GOOGLE_AI_STUDENT_APPROVED = False\n(hardcoded in base.py:428)"]
        M6Flag["__LOCKIN_MOTION6_STAGING__\n(only when VITE_APP_VERSION matches\nstaging-<40-hex>; rollback via localStorage)"]
    end
```

---

## 8. Offline Caching, Queue Replay & Synchronization Flow

```mermaid
sequenceDiagram
    participant UI as StudyPlanV3 / Legacy / StartRescue
    participant IDB as IndexedDB (offlineDatabase)
    participant Coord as offline/coordinator.js
    participant API as Backend API

    Note over UI,IDB: Read Path (Online -> Cache; Connectivity Error -> Offline Snapshot)
    UI->>API: GET /study-plan/v3/today (or calendar / pool / week / exams)
    alt Online 200 OK
        API-->>UI: Fresh payload
        UI->>IDB: rememberPlan(user, cohort, key, payload)
    else Connectivity error (status 0, 429, >=500)
        UI->>IDB: restorePlan(user, cohort, key) [checks lease + cohort match]
        IDB-->>UI: { ...payload, offline: true, saved_at }
    end

    Note over UI,API: Write Path — Study Plan Progress (V3 & V2)
    UI->>API: POST /study-plan/v3/tasks/{id}/progress (client_request_id)
    alt Offline / Connectivity error
        UI->>IDB: Check hasPendingFor(userId, path) -> 409 if duplicate
        UI->>IDB: Enqueue local operation "study_plan_progress"
        UI-->>UI: Show pending offline banner (no optimistic UI mutation)
    end

    Note over Coord,API: Reconnect Replay (online / focus / 60s throttle)
    Coord->>API: GET /offline/lease/ (Ed25519 JWT with memory_epoch)
    Coord->>API: POST /offline/sync/ (batch <=100: questions, active_study, review, V2 progress)
    Coord->>API: Local handler "study_plan_progress" -> direct POST to validated regex path
    Coord->>API: Local handler "rescue_session_sync" -> PUT /focus/rescue/sessions/{id}
```

---

## 9. Two Separate "Rescue" Systems — Boundary Map

| Attribute | Study Plan 3.0 Rescue Mode | Focus Start Rescue ("بداية صغيرة") |
|---|---|---|
| **Domain Owner** | `backend/apps/study_plans/` | `backend/apps/focus/rescue*.py` |
| **Purpose** | Schedule triage when workload exceeds remaining time before exam/target | 3-minute (180s) anti-procrastination micro-start on a single PDF sheet |
| **Activation** | Automatic via `scheduler_v3` hysteresis (`feasibility < 0.90` enter, `>= 1.00` exit) | Manual user click in Dashboard `RescueEntry` or Focus `StartRescue` (flag-gated: `START_RESCUE_ENABLED` + `VITE_START_RESCUE_ENABLED`) |
| **Models / State** | `StudyPlan.status = "rescue_active"`, `StudyPlan.rescue_active = True` | `RescueSession` (`proposed`/`active`/`paused`/`stopped`/`continued`/`finished`), `RescueMutationReceipt` |
| **Behavior** | Drops `optional` tasks, prioritizes `is_past_years` questions, renders Rescue banner with link to Settings | Foreground-only 180s monotonic clock (>5s gap pauses), `read` or `summary` (`explain` disabled), auto-pauses at 180s |
| **Learning / XP Impact** | Affects task prioritization & schedule risk | Explicitly **ZERO** XP, **ZERO** `LearningEvent`, **ZERO** Study Plan progress |
| **Cross-Coupling** | Read by `intelligence/decision_engine.py` and `study_plans/reminders.py` | Completely independent of `apps/study_plans` (no FK, no signal) |
