# Lock-in Intelligence — Learning Event & Data Flow Map

- **Branch:** `0.1.6`
- **Baseline Commit:** `7297c56`
- **Scope:** Complete end-to-end trace from all 16 student learning surfaces through all 17 `LearningEvent.EventType` definitions, transactional outbox, concept anchor resolution, `LearningEvidence`, `LearnerConceptState`, `DirtyConceptQueue`, `DecisionEngine`, `Intervention`, `PersonalBundle`, `PlanPatchProposal`, and `Starmo`.

---

## 1. End-to-End Event Lifecycle Flow

```mermaid
flowchart TD
    S["Student Learning Action (Questions / Focus / Review / StudyPlan / Assessments)"] --> H{"Domain Hook Wired?"}
    H -- "No (Silent Drop-off / Unsupported)" --> DROP["Zero LearningEvent emitted"]
    H -- "Yes (inside transaction.atomic)" --> E["emit_learning_event()"]
    E --> LE["LearningEvent (immutable append-only log)"]
    E --> LO["LearningOutboxEvent (status=PENDING, idempotency_key)"]
    LO --> W1["Scheduler Lane #2: intelligence_outbox_fast (10s, batch=250, 3.5s, 25/user)"]
    W1 --> LOCK["SELECT FOR UPDATE SKIP LOCKED (60s lease)"]
    LOCK --> IDEM{"ProcessedEvent exists or User Memory Paused/Reset?"}
    IDEM -- "Duplicate / Paused / Suppressed" --> SKIP["Mark DONE (no evidence created)"]
    IDEM -- "Valid" --> ANC["Resolve ContentAnchor + ConceptMergeRedirect + Quarantine Check"]
    ANC --> WT["Apply Base Weight * 24h Repeat Decay * Anchor Relevance Weight"]
    WT --> EV["Insert LearningEvidence (exposure=0.0 or scored>0)"]
    EV --> BETA["compute_concept_state() -> Upsert LearnerConceptState (beta_v1)"]
    BETA --> DQ["Enqueue DirtyConceptQueue (user, concept)"]
    LO -- "5 failures (5s/10s/20s/40s backoff)" --> DLQ["DEAD_LETTER (Admin retryable)"]
    DQ --> W2["Scheduler Lane #4: intelligence_decisions (30s, batch=50, 2.5s)"]
    W2 --> DE["evaluate_concept_for_user() (DecisionPolicyVersion)"]
    DE --> DH["DiagnosticHypothesis"]
    DE --> LD["LearningDecision (priority score)"]
    LD --> IV["Intervention (PROPOSED / VERIFIED / FAILED_REMEDIATION)"]
    IV --> STRIP["ContextualIntelligenceStrip (10 surfaces)"]
    IV --> ST["Starmo / Starsea (Context Packet <=800t, Nudge Cap, 8 Actions)"]
    IV --> PB["PersonalBundle + BundleItem"]
    IV --> PP["PlanPatchProposal -> Explicit Confirm -> StudyPlanV3 (+ Rollback)"]
    IV -- ">=2 FAILED_REMEDIATION" --> CQF["ContentQualityFlag (Auto Escalation)"]
```

---

## 2. Complete Inventory of All 17 `LearningEvent.EventType` Values

Verified verbatim from `backend/apps/intelligence/models.py` (`LearningEvent.EventType`) and repository-wide producer search:

| # | `EventType` Value | Producer Status | Exact Live Producer(s) / Backfill | Outbox Evidence Handling | Known Gaps / Defects | Checklist IDs |
|---:|---|---|---|---|---|---|
| 1 | `question_answered` | **ACTIVE** | `questions/views.py`, `assessments/views.py`, `backfill.py` | Weight `1.0` (`0.25` if hint); 24h repeat decay; `understanding`/`application` | `build_question_answer_event_kwargs` omits `source_kind` (`exam` vs `ai-sheet`) | `LI-0023`–`LI-0026`, `LI-0052` |
| 2 | `question_retried` | **ACTIVE** | `questions/views.py`, `backfill.py` | Weight `0.25` (reduced retry weight); 24h repeat decay | Historical benchmark had 187 HTTP 400s on retry (later fixed in `rampclean.json`) | `LI-0023`, `LI-0053`, `LI-0459` |
| 3 | `quiz_question_answered` | **ACTIVE** | `assessments/views.py`, `questions/views.py`, `backfill.py` | Independent scored attempt (`1.0` / `0.25`) | Verify consistent exam vs practice tagging | `LI-0024`, `LI-0025`, `LI-0036` |
| 4 | `active_study_answered` | **PARTIAL / BUGGY** | `focus/views.py`, `backfill.py:220` | Scored evidence when anchor resolves | **Target-type mismatch:** `backfill.py:220` emits `active_study_question` vs `ContentAnchor.TargetType.ACTIVE_STUDY_KEY = "active_study_key"` (`knowledge/models.py:446`); `focus/active_study.py` & `focus/rescue.py` emit 0 events | `LI-0020`, `LI-0021`, `LI-0380`, `LI-0381` |
| 5 | `written_submitted` | **ZERO LIVE PRODUCERS** | Enum declared only; no live emitter | Non-scored submission marker if emitted | Declared in schema with 0 producers | `LI-0027`, `LI-0041` |
| 6 | `grade_finalized` | **PARTIAL** | `questions/written_ai.py` (AI grader), `backfill.py` | Weight `1.00` (`1.10` `high_confidence_rubric`), `item_type_mult=1.35` | `AdminWrittenGradeView` & `AdminExamGradeView` emit **0 events** on manual grading | `LI-0027`, `LI-0028`, `LI-0055` |
| 7 | `review_recalled` | **PARTIAL** | `review/services.py:278`, `backfill.py` | Weight `1.20` → `recall` (`weekly_recall`/`recall`/`delayed_recall`) or `retention` | `review/services.py:278` skips ALL Active Study mistakes (`question_version_id is None`) | `LI-0030`, `LI-0054`, `LI-0390` |
| 8 | `explain_self_reviewed` | **PARTIAL / DISABLED UI** | `knowledge` explain attempt self-review hook / `backfill.py` | Strict exposure / self-reported (`weight=0.0`) | UI hard-disabled via `STUDY_TOOLS_ENABLED=false` (`frontend/src/workspace/knowledge/model.js:6`); `ExplainAIEvaluation` emits 0 events | `LI-0020`, `LI-0047`, `LI-0382` |
| 9 | `reading_progress` | **ACTIVE** | `focus/views.py`, `backfill.py` | Exposure only (`weight=0.0`); never inflates mastery | Passive reading cannot fake mastery | `LI-0019`, `LI-0048`, `LI-0379` |
| 10 | `video_segment_viewed` | **ZERO LIVE PRODUCERS** | Enum declared only | Exposure if emitted | Planned for Interactive Course; 0 producers | `LI-0035`, `LI-0388` |
| 11 | `interaction_answered` | **ZERO LIVE PRODUCERS** | Enum declared only | Scored if emitted | Planned for Interactive Course; 0 producers | `LI-0035`, `LI-0388` |
| 12 | `interaction_skipped` | **ZERO LIVE PRODUCERS** | Enum declared only | Exposure/signal if emitted | Planned for Interactive Course; 0 producers | `LI-0035`, `LI-0388` |
| 13 | `summary_submitted` | **ACTIVE** | `content/views.py` / summary endpoint | Exposure (`weight=0.0`) | Self-authored summary never directly inflates mastery | `LI-0038`, `LI-0047` |
| 14 | `session_completed` | **ACTIVE** | `focus/views.py` (`sessions/<id>/complete`), `backfill.py` | Session completion exposure (`weight=0.0`) | Tracks study consistency without inflating mastery | `LI-0019`, `LI-0034` |
| 15 | `plan_task_completed` | **PARTIAL** | Legacy `study_plans/services.py` (`toggle_task_completion`) | Exposure (`weight=0.0`) | Study Plan V3 `record_v3_progress` & `_complete_matching_task` emit **0 events** | `LI-0033`, `LI-0267` |
| 16 | `evidence_invalidated` | **ZERO LIVE PRODUCERS** | Enum declared only | Intended to void invalidated evidence | No automated caller emits on answer-key fix | `LI-0063`, `LI-0064` |
| 17 | `grade_corrected` | **ZERO LIVE PRODUCERS** | Enum declared only | Intended for admin re-grade reconciliation | `AdminWrittenGradeView` & `AdminExamGradeView` do NOT emit `grade_corrected` | `LI-0028`, `LI-0064` |

> **Verified Event Producer Summary:** Out of **17** `LearningEvent.EventType` enum values in `backend/apps/intelligence/models.py`, **11** have live or partial producers (`question_answered`, `question_retried`, `quiz_question_answered`, `active_study_answered`, `grade_finalized`, `review_recalled`, `explain_self_reviewed`, `reading_progress`, `summary_submitted`, `session_completed`, `plan_task_completed`) and **6** (`written_submitted`, `video_segment_viewed`, `interaction_answered`, `interaction_skipped`, `evidence_invalidated`, `grade_corrected`) have **ZERO live producers**.

---

## 3. Classification of All 16 Learning Activity Sources (Prompt Category B)

| # | Learning Activity Source | Integration Status | Event(s) Emitted | Evidence Classification | Verified Source / Gap |
|---:|---|---|---|---|---|
| 1 | **PDF Reading (Focus Workspace)** | `ACTIVE` | `page_viewed` | Passive exposure (`weight=0.0`) | `backend/apps/focus/views.py` |
| 2 | **Active Reading (Knowledge Study Tools / Explain)** | `DISABLED` | None (0 events) | Unwired; UI gated by `STUDY_TOOLS_ENABLED=false` | `frontend/src/workspace/knowledge/model.js:6`; `StudentArtifact` & `ExplainAIEvaluation` emit 0 events |
| 3 | **Active Study (Inline Focus Questions & Rescue)** | `PARTIAL` | `active_study_answered` | Scored (broken anchor lookup on backfill) | `backfill.py:220` target_type mismatch; `focus/active_study.py` & `focus/rescue.py` emit 0 events |
| 4 | **Normal Questions (Sheet / Practice MCQs)** | `ACTIVE` | `mcq_answered`, `mcq_retry`, `question_reported` | Verified scored (`1.0` / `0.25`) | `backend/apps/questions/views.py` |
| 5 | **Final Questions** | `ACTIVE` | `mcq_answered`, `mcq_retry` | Verified scored | Same question submission pipeline (`source_kind` omitted) |
| 6 | **Past-Year Questions** | `ACTIVE` | `mcq_answered`, `mcq_retry` | Verified scored | Same question submission pipeline |
| 7 | **Written Questions** | `PARTIAL` | `written_graded` (AI only) | Verified rubric (`1.0`/`1.1` × `1.35`) | `written_submitted` has 0 producers; `AdminWrittenGradeView` emits 0 events; `WRITTEN_EXAMS_ENABLED` gated |
| 8 | **Flashcards** | `ACTIVE` | `flashcard_reviewed` | Scored recall/retention | Dependent on ContentAnchor coverage |
| 9 | **Companion Cards** | `UNSUPPORTED` | None (0 events) | None | Generated/imported for UI display only; zero Intelligence hooks |
| 10 | **Review Bank** | `PARTIAL` | `review_recalled` | Verified recall/retention (`1.20`) | Silently drops ALL Active Study mistakes (`question_version_id is None` at `review/services.py:278`) |
| 11 | **Paper Workspace** | `UNSUPPORTED` | None (0 events) | None | Zero Intelligence hooks |
| 12 | **Study Plan** | `PARTIAL` | `plan_task_completed` (legacy V2 toggle only) | Exposure (`0.0`) | Study Plan V3 `record_v3_progress` & `_complete_matching_task` emit **0 events** |
| 13 | **Lock-in Mode** | `PARTIAL` | None emitted (consumed as distraction-free suppression surface) | Suppression only | `starmo.py` trusts client `surface='focus_lockin'`; does not query DB `LockInSession` |
| 14 | **Interactive Course** | `PLANNED` | 0 producers (`video_segment_viewed`, `interaction_answered`, `interaction_skipped` unused) | Planned schema only | Enum values exist with zero callers |
| 15 | **Examinations (`assessments`)** | `PARTIAL` | `mcq_answered` (exam MCQ attempts) | Verified scored | `source_kind='exam'` omitted from event kwargs; `AdminExamGradeView` emits 0 events |
| 16 | **External / Self-Reported Study & PersonalSheets** | `PARTIAL / UNSUPPORTED` | `self_reported_study` (`weight=0.0`); `PersonalSheet` emits 0 events | Strict `weight=0.0` exposure | Self-report never inflates mastery; `PersonalSheet` & `practice_sets` emit 0 events |

---

## 4. Background Processing & Scheduler Lanes (`run_operations_scheduler.py`)

| Priority Order | Lane Code | Management Command | Cadence | Batch / Budget / Caps | Role in Event Flow |
|---:|---|---|---|---|---|
| **1 (Strict #1)** | `account_email_delivery` | `dispatch_account_emails` | `60s` | Protected first | Auth emails never starved by Intelligence backlog |
| **2** | `intelligence_outbox_fast` | `process_intelligence_outbox` | `10s` | `batch=250`, `3.5s`, `4` batches, `25/user` | Consumes `LearningOutboxEvent` → `LearningEvidence` → `LearnerConceptState` → `DirtyConceptQueue` |
| **3** | `intelligence_suppression_sync` | `apply_privacy_suppression_ledger` | `60s` | `--reconcile-auto --fail-closed` | Enforces reset suppression across backup restores |
| **4** | `intelligence_decisions` | `process_intelligence_decisions` | `30s` | `batch=50`, `2.5s` | Consumes `DirtyConceptQueue` → `DiagnosticHypothesis` → `LearningDecision` → `Intervention` |
| **5** | `lock_in_expiry` | Lock-in session expiry | `60s` | Standard | Expires timed Lock-in Mode sessions |
| **6** | `study_plan_replan_tick` | `run_study_plan_v3_tick` | `300s` | `batch=25`, `20s` | Enforces approved **12-hour** (`AUTO_12H`) Study Plan V3 rebalancing |
| **7** | `study_plan_ai_tick` | `run_study_plan_ai_tick` | `600s` | `batch=15`, `20s` | Runs 48-hour Study Plan V3 Cloudflare AI coaching analysis |
| **8** | `written_exams` | `grade_written_exams` | `15s` | Skipped if `WRITTEN_EXAMS_ENABLED=False` | Grades written exams via Cloudflare Workers AI |

> **Critical Scheduling Gaps Verified:**
> 1. No periodic **Decay Sweeper** lane enqueues inactive `>30d` concepts into `DirtyConceptQueue`.
> 2. No **Snooze Resurfacer** flips expired `Intervention(status=SNOOZED)` back to `PROPOSED`.
> 3. No **Embedding Indexer** job calls `index_content_embedding()`.
> 4. No **Retention Purge** job cleans up expired `AIResponseCache` / old `ProcessedEvent` rows.
> 5. `DirtyConceptQueue` has no dead-letter / max-retry cap.
