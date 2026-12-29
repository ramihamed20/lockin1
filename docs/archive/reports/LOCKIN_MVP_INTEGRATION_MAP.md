# Lock-in MVP — Minimal Safe Integration Map (Study Plan 3.0 ↔ Intelligence)

- **Branch:** `0.1.6` (Baseline `e6634cf`)
- **Launch Integration Mode:** **Recommendation-Only Deterministic Integration (`$0 AI`)**
- **Core Principle:** Zero unconfirmed or destructive plan mutations, zero duplicate tasks, zero paid AI dependency, and instant `<30s` independent rollback of either system.

---

## 1. End-to-End 12-Step MVP Feedback Loop

```mermaid
flowchart TD
    S1["1. Student creates Study Plan V3 (Custom or Exam Deadline)"] --> S2["2. Study Plan V3 generates Today tasks & Task Pool (12h auto-rebalance)"]
    S2 --> S3["3. Student opens task -> reads PDF / solves MCQs / Active Study / Review Bank"]
    S3 --> S4["4. Domain hooks emit LearningEvent + LearningOutboxEvent (transactional)"]
    S4 --> S5["5. operations-scheduler (10s) processes Outbox -> validates & weights LearningEvidence"]
    S5 --> S6["6. beta_v1 updates LearnerConceptState (4D mastery + confidence) & enqueues DirtyConceptQueue"]
    S6 --> S7["7. operations-scheduler (30s) runs DecisionEngine (reads StudyPlan exam deadlines for urgency)"]
    S7 --> S8["8. DecisionEngine emits DiagnosticHypothesis + LearningDecision + Intervention (PROPOSED)"]
    S8 --> S9["9. ContextualIntelligenceStrip (StudyPlanV3 / Focus / Home) & /memory show deterministic recommendation"]
    S9 --> S10["10. Student studies weak concept voluntarily (NO silent/auto PlanPatch mutation in MVP)"]
    S10 --> S11["11. Study Plan V3 12h auto-replan preserves completed tasks & daily budget"]
    S11 --> S12["12. New MCQ/Review evidence flows back to Step 4 -> updates mastery & resolves weakness"]
```

---

## 2. Step-by-Step Verification of Actual Code Wiring (12 Steps)

| Step | Feedback Loop Link | Actually Exists on `e6634cf`? | Exact Code Path | MVP Status & Missing Connections |
|---:|---|---|---|---|
| **1** | Create Study Plan V3 | **YES** | `PlanWizardModal.jsx` → `POST /study-plan/v3/plans` (`v3_services.py`) | Ready after `QF-04` (exam load error) + Gate `G-02`. |
| **2** | Generate daily tasks & Task Pool | **YES** | `replan_user_v3` → `Today`, `Plan`, `Task Pool` | Ready after `QF-02` + Gate `G-03`/`G-04`. |
| **3** | Student reads or solves questions | **YES** | Deep links from Today tasks → Focus PDF / Active Study / Questions / Review | Verified by Node `study-plan-v3.test.js` & `questions-workflow.test.js`. |
| **4** | Emit valid `LearningEvent` | **YES (Core) / PARTIAL (Edge)** | `questions/views.py`, `assessments/views.py`, `focus/views.py`, `review/services.py` → `emit_learning_event()` | **Core works** for Catalog PDF, Normal/Final/Past-Year MCQs, Quizzes, Review MCQs. **Gaps:** Active Study target-type (`QF-08`), Review Active Study drop (post-launch), V3 task completion 0 events (post-launch). |
| **5** | Process `LearningOutboxEvent` | **YES (Blocked in Prod without `QF-06`)** | `run_operations_scheduler` → `intelligence_outbox_fast` (10s, `batch=250`, `3.5s`, `25/user`) | **Requires `QF-06`** (`lockin_media:/app/media` mount on `operations-scheduler`) + Staging Gate `G-06`. |
| **6** | Update `LearnerConceptState` (`beta_v1`) | **YES** | `outbox.py` → `memory_model.py:compute_concept_state()` | 100% deterministic; requires verified `ContentAnchor` coverage in DB (`GET /operations/admin/knowledge/coverage`). |
| **7** | Detect weaknesses & read exam deadlines | **YES** | `run_operations_scheduler` → `intelligence_decisions` (30s) → `decision_engine.py` | Automatically reads `StudyPlan` `PlanScope` exam dates for `exam_urgency` (`<=3d=1.0`, `<=7d=0.85`, etc.) and `daily_minutes<=35m` (`limited_time`). |
| **8** | Generate simple deterministic recommendation | **YES** | `DecisionEngine` → `Intervention(status=PROPOSED)` (single arbitrator + 48h dismissal cooldown) | Zero duplicate competing recommendations per concept. |
| **9** | Surface recommendation to student / Study Plan | **YES** | `ContextualIntelligenceStrip` (mounted in `StudyPlanV3.jsx`, Focus, Home, Progress, Review) + `/memory` + baseline Starmo | **Recommendation-Only:** Disable `personal_bundle_deterministic` (`PersonalBundleView` lacks jump links) & disable `PlanPatchProposal` apply tonight. |
| **10** | Study Plan consumes approved intelligence signals | **RECOMMENDATION-ONLY IN MVP** | Study Plan V3 displays `ContextualIntelligenceStrip(surface='study_plan')` + exam dates feed DecisionEngine urgency | **Intentional MVP Safety Boundary:** Do NOT enable `PlanPatchProposal` apply/rollback tonight due to `SP-0015` (auth) + `intelligence_adapter.py:432` (rollback field loss). |
| **11** | Student continues studying & 12h rebalancing runs | **YES** | `run_study_plan_v3_tick` (300s) enforces `AUTO_REPLAN_INTERVAL_HOURS = 12` | Completed tasks strictly immutable; zero duplicate tasks. |
| **12** | New evidence updates memory & resolves weakness | **YES** | New MCQ/Review passes → `beta_v1` rises → `DecisionEngine` supersedes outdated weakness | Closed loop verified once Staging Gate `G-07` passes. |

---

## 3. Anti-Corruption Safeguards Enforced Tonight

| Hazard | How MVP Prevents It |
|---|---|
| **Unconfirmed / destructive Study Plan mutation** | `PlanPatchProposal` UI disabled in MVP; `QF-01` closes expired-user rollback hole; `QF-07` blocks legacy V1/V2 endpoints from mutating V3 tasks. |
| **Duplicate tasks** | `StudyPlan` creation uses `client_request_id` idempotency; `AUTO_12H` skips non-due plans; completed tasks never re-queued. |
| **Conflicting recommendations** | `Intervention` partial unique index + single-arbitrator logic + `starmo_proactive=OFF`. |
| **Inaccurate / fake mastery inflation** | Passive PDF reading & self-reported items strictly carry `weight = 0.0`; 24h same-item repeat decay (`1.0 → 0.25 → 0.0`); unassessed concepts stay `NULL` (never `0%`). |
| **External AI outage taking down launch** | All 5 Google AI flags + Cloudflare Study Plan AI + Written AI stay **OFF** tonight — 100% deterministic `$0 AI` execution. |
| **Cross-system privacy resurrection** | `memory_epoch` shared between `reset_learning_memory` and `POST /study-plan/v3/profile/reset`; `QF-06` fixes `operations-scheduler` access to `_privacy_suppression_ledger`. |
