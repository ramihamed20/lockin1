# Lock-in Intelligence — System Architecture & Integration Map

- **Branch:** `0.1.6`
- **Baseline Commit:** `7297c56`
- **Architecture Style:** Modular Monolith (Django/DRF + PostgreSQL transactional outbox + single `run_operations_scheduler` process + React/Vite PWA). Zero Redis, Celery, or WebSockets introduced.

---

## 1. High-Level Ecosystem Architecture

```mermaid
flowchart LR
    subgraph FE["Frontend PWA (React/Vite + Motion 6.0)"]
        LM["LearningMemory (/memory)"]
        PBV["PersonalBundleView (/intelligence/bundles/:id)"]
        STRIP["ContextualIntelligenceStrip (10 Surfaces)"]
        SC["StudyCompanion + CompanionAiChat + StarmoIntelligencePanel"]
        SLAB["StarmoLivingLab (/starmo-lab, 100% simulated)"]
        SPV3["StudyPlanV3 + AssistantDrawer + AnalyticsPanel"]
        A3["Admin 3.0 (KG / Quality / Decision / AI / StudyPlan)"]
    end

    subgraph BE["Django Modular Monolith (PostgreSQL)"]
        subgraph INT["apps/intelligence (25 Models, 48 URLs, 12 Flags)"]
            EV["Events & Transactional Outbox"]
            MEM["beta_v1 Mastery & LearnerMemory"]
            DEC["DecisionEngine + Interventions"]
            BUN["PersonalBundle + SharedBundleCache"]
            STR["Starmo Engine + Nudge Cap"]
            AIG["Unified AI Gateway (12 Models)"]
            PRV["Privacy Reset, Export & Suppression Ledger"]
        end

        subgraph KG["apps/knowledge (15 Models, 25 URLs)"]
            KGG["WP-02 Knowledge Graph (CanonicalConcept, Redirect, Alias, Relation, ContentAnchor)"]
            KGE["Explain AI & Study Tools (UI disabled)"]
        end

        subgraph SP["apps/study_plans (46 URLs)"]
            SPIA["intelligence_adapter.py (PlanPatchProposal)"]
            SP3["V3 Engine (12h Auto-Replan, mastery_v3, workload_v3)"]
            SPAI["Study Plan V3 Cloudflare AI Gateway"]
        end

        subgraph DOM["Learning & Platform Domains"]
            Q["questions (+ Written Cloudflare AI)"]
            ASS["assessments"]
            FOC["focus (PDF, Active Study, Lock-in)"]
            REV["review (Review Bank)"]
            CNT["content"]
            ACC["accounts & entitlements"]
            SYSC["system_configuration"]
        end

        SCH["run_operations_scheduler (7 Intelligence/AI Lanes + Email #1)"]
    end

    subgraph EXT["External AI Providers"]
        GAI["Google AI Studio (GOOGLE_AI_STUDENT_APPROVED=False)"]
        CF["Cloudflare Workers AI"]
    end

    LM & PBV & STRIP & SC --> INT
    A3 --> INT & KG & SP
    SPV3 --> SP & STRIP
    Q & ASS & FOC & REV & SP --> EV
    EV --> SCH
    SCH --> MEM & DEC & PRV & SP3 & SPAI & Q
    MEM & DEC & BUN --> KGG
    DEC & STR --> SPIA --> SP3
    AIG --> GAI
    SPAI & KGE & Q --> CF
    INT --> ACC & SYSC
```

---

## 2. Core Data Model Relationship Diagram (25 Intelligence + 5 WP-02 KG Models)

```mermaid
erDiagram
    User ||--o| LearnerMemoryProfile : owns
    User ||--o{ LearningEvent : emits
    LearningEvent ||--o| LearningOutboxEvent : enqueues
    LearningOutboxEvent ||--o| ProcessedEvent : deduplicates
    User ||--o{ LearningEvidence : accumulates
    CanonicalConcept ||--o{ LearningEvidence : anchors
    CanonicalConcept ||--o{ ContentAnchor : maps_content
    CanonicalConcept ||--o{ ConceptAlias : aliases
    CanonicalConcept ||--o{ ConceptRelation : prereq_dag
    CanonicalConcept ||--o{ ConceptMergeRedirect : merges_into
    User ||--o{ LearnerConceptState : tracks_mastery
    CanonicalConcept ||--o{ LearnerConceptState : for_concept
    User ||--o{ DirtyConceptQueue : queues_eval
    DecisionPolicyVersion ||--o{ LearningDecision : governs
    User ||--o{ DiagnosticHypothesis : diagnoses
    User ||--o{ LearningDecision : prioritizes
    LearningDecision ||--o{ Intervention : recommends
    Intervention ||--o{ StarmoNudgeDelivery : nudges
    Intervention ||--o{ PersonalBundle : remediates_via
    SharedBundleCache ||--o{ PersonalBundle : seeds
    PersonalBundle ||--o{ BundleItem : contains
    User ||--o{ StrategyOutcomeRecord : measures
    User ||--o{ AIGeneratedArtifact : owns
    AIModelRegistry ||--o{ AIQuotaLedger : caps
    AIModelRegistry ||--o{ AIGatewayAuditLog : audits
```

---

## 3. Feature Flag Dependency DAG (`backend/apps/intelligence/flags.py`)

All **12** flags default to `False` and propagate across workers via shared epoch token (`bump_shared_flag_epoch()`):

```mermaid
flowchart TD
    CORE["intelligence_core (P1 Root)"]
    CORE --> CQQ["content_quality_quarantine (P1)"]
    CORE --> HBF["history_backfill (P1)"]
    CORE --> KMAP["knowledge_map (P1)"]
    CORE --> SRV1["smart_recovery_v1 (P2 Root)"]
    SRV1 --> PBD["personal_bundle_deterministic (P2)"]
    SRV1 --> SPR["starmo_proactive (P2)"]

    AIGW["google_ai_gateway (AI Root)"]
    AIGW --> AIST["google_ai_starmo"]
    AIGW --> AIGE["google_ai_generation"]
    AIGW --> AIDE["google_ai_decisions"]
    AIGW --> AIEM["google_ai_embeddings"]
```

---

## 4. Intervention & Two-Stage Verification State Machine

```mermaid
stateDiagram-v2
    [*] --> PROPOSED : DecisionEngine emits Intervention
    PROPOSED --> ACCEPTED : Student accepts / starts bundle
    PROPOSED --> DISMISSED : Student dismisses (48h cooldown)
    PROPOSED --> SNOOZED : Student snoozes (BUG - never auto-resurfaces)
    PROPOSED --> EXPIRED : Expiry elapsed or independently mastered
    ACCEPTED --> COMPLETED : Remediation / PersonalBundle finished
    COMPLETED --> STAGE1_PASSED : Unseen check >= 0.70
    STAGE1_PASSED --> VERIFIED : Delayed unseen check in 72h-168h >= 0.70
    STAGE1_PASSED --> FAILED_REMEDIATION : Delayed unseen check < 0.50
    COMPLETED --> FAILED_REMEDIATION : Remediation fails
    FAILED_REMEDIATION --> ContentQualityFlag : >=2 failures auto-escalate
```

---

## 5. Cross-App Integration Matrix (17 Platform Surfaces)

| Domain / App | Direction | Current Integration State | Exact Coupling Mechanism |
|---|---|---|---|
| `apps/knowledge` (WP-02 KG) | Core Dependency | **ACTIVE** | `CanonicalConcept`, `ContentAnchor`, `ConceptRelation`, `ConceptMergeRedirect` |
| `apps/knowledge` (Explain AI / Study Tools) | Parallel | **DISABLED IN UI / UNWIRED** | `STUDY_TOOLS_ENABLED=false`; `StudentArtifact`/`ExplainAIEvaluation` emit 0 events |
| `apps/questions` (MCQs) | Producer + Consumer | **ACTIVE** | Emits `mcq_answered`, `mcq_retry`, `question_reported`; consumed by bundles (`item_key` mismatch bug) |
| `apps/questions` (Written AI) | Producer | **PARTIAL** | AI grader emits `written_graded`; `AdminWrittenGradeView` emits 0; `written_submitted` has 0 producers |
| `apps/assessments` (Exams) | Producer | **PARTIAL** | Emits `mcq_answered` (omits `source_kind='exam'`); `AdminExamGradeView` emits 0 |
| `apps/focus` (PDF / Active Study / Lock-in) | Producer + Surface | **PARTIAL** | `page_viewed` active; `active_study_answered` has target_type mismatch; `active_study.py` & `rescue.py` emit 0 |
| `apps/review` (Review Bank) | Producer + Consumer | **PARTIAL** | Emits `review_recalled` for MCQs; silently skips Active Study mistakes; bundles pull review items without concept filter |
| `apps/study_plans` (V3) | Bidirectional | **PARTIAL** | `PlanPatchProposal` + 12h auto-replan + exam dates work; V3 progress emits 0 `plan_task_completed`; parallel `mastery_v3.py`, `workload_v3.py`, `ai_gateway.py` |
| `apps/content` | Target Content | **PARTIAL** | Sheets/pages anchored; `mark_anchors_for_reverification` has 0 callers; `PersonalSheet` & Companion Cards emit 0 |
| `apps/accounts` | Auth & Curriculum Scope | **ACTIVE** | User auth, RBAC, curriculum node visibility (`_authorized_node_ids_for_user`) |
| `apps/entitlements` | Access Gating | **PARTIAL** | `_require_premium` selective in `p2_views.py`; `apps.intelligence` missing from `PROTECTED_APP_ENTITLEMENTS` |
| `apps/system_configuration` | Flag & Config Store | **PARTIAL** | Stores flags & `intelligence_beta_v1_config`; missing `google_ai_gateway` & `google_ai_starmo` in `catalog.py` |
| `apps/operations_integrations` | Scheduler | **ACTIVE** | Runs all 7 Intelligence/AI lanes behind `account_email_delivery` (#1) |
| `apps/progress`, `analytics`, `reporting`, `discovery`, `biweekly` | Legacy Analytics | **DECOUPLED (0 integration)** | Zero imports or shared state with `apps/intelligence` |
| `apps/offline` | Offline Sync | **DECOUPLED** | No direct Intelligence offline-queue bridge |
| `frontend` Contextual Strip | Student UI | **ACTIVE (10 mounts)** | Mounts across 10 pages with `lockin:intelligence-sync` CustomEvent |
| `frontend` Admin Panel 3.0 | Admin UI | **PARTIAL** | 4 Intelligence consoles mounted, all 4 use undefined `.a3-*` CSS classes |
