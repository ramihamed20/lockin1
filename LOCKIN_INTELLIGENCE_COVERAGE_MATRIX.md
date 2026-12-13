# Lock-in Intelligence — Independent Coverage Matrix & Second-Pass Audit

- **Branch:** `0.1.6`
- **Baseline Commit:** `7297c56`
- **Audit Method:** Second independent cross-reference of EVERY model, API endpoint, service module, algorithm, decision/hypothesis/intervention/event enum, background command/scheduler lane, feature flag, frontend component & API wrapper, AI operation, admin control, existing test file, and cross-app integration against `LOCKIN_INTELLIGENCE_MASTER_CHECKLIST.md` (`LI-0001`–`LI-0496`).
- **Rule:** Every relevant component is mapped to ≥1 checklist ID OR explicitly marked out-of-scope with justification. Coverage limitations are stated honestly.

---

## 1. Backend Models Coverage (25 Intelligence Models + 15 Knowledge Models = 40 Models)

### 1.1 `backend/apps/intelligence/models.py` (19 Models — 100% Mapped)

| # | Model | Migration | Django Admin? | Mapped Checklist IDs |
|---:|---|---|---|---|
| 1 | `LearnerMemoryProfile` | `0001` | Registered | `LI-0006`, `LI-0007`, `LI-0093`, `LI-0105`–`LI-0109`, `LI-0301`–`LI-0303`, `LI-0433`, `LI-0435` |
| 2 | `LearningEvent` | `0001` | Registered | `LI-0019`–`LI-0046`, `LI-0466` |
| 3 | `LearningOutboxEvent` | `0001` | Registered | `LI-0058`, `LI-0410`, `LI-0447`, `LI-0448`, `LI-0463`, `LI-0464`, `LI-0466` |
| 4 | `ProcessedEvent` | `0001` | Registered | `LI-0060`, `LI-0061`, `LI-0442`, `LI-0451`, `LI-0467` |
| 5 | `BackfillJobCursor` | `0001` | Registered | `LI-0013`–`LI-0015`, `LI-0408`, `LI-0411`, `LI-0454` |
| 6 | `ContentQualityFlag` | `0002` | Registered | `LI-0062`, `LI-0211`, `LI-0403`, `LI-0412` |
| 7 | `LearningEvidence` | `0003` | Registered | `LI-0047`–`LI-0068`, `LI-0094`–`LI-0102`, `LI-0113`–`LI-0132`, `LI-0450` |
| 8 | `LearnerConceptState` | `0003` | Registered | `LI-0095`, `LI-0113`–`LI-0160`, `LI-0391`, `LI-0392`, `LI-0399`, `LI-0458` |
| 9 | `PrivacySuppressionLedgerReceipt` | `0004` | **Not registered** | `LI-0108`, `LI-0425`, `LI-0434`, `LI-0478` |
| 10 | `DecisionPolicyVersion` | `0005` | **Not registered** | `LI-0161`–`LI-0164`, `LI-0174`, `LI-0408` |
| 11 | `DirtyConceptQueue` | `0005` | **Not registered** | `LI-0161`, `LI-0449`, `LI-0458`, `LI-0465` |
| 12 | `DiagnosticHypothesis` | `0005` | **Not registered** | `LI-0133`–`LI-0146`, `LI-0165`–`LI-0173`, `LI-0297` |
| 13 | `LearningDecision` | `0005` | **Not registered** | `LI-0161`–`LI-0180`, `LI-0271`, `LI-0273` |
| 14 | `Intervention` | `0005` | **Not registered** | `LI-0181`–`LI-0214`, `LI-0310`, `LI-0314`, `LI-0429`, `LI-0471` |
| 15 | `StarmoNudgeDelivery` | `0005` | **Not registered** | `LI-0301`–`LI-0313`, `LI-0451` |
| 16 | `StrategyOutcomeRecord` | `0005` | **Not registered** | `LI-0233`–`LI-0238`, `LI-0377`, `LI-0393` |
| 17 | `SharedBundleCache` | `0006` | **Not registered** | `LI-0228`–`LI-0230`, `LI-0413`, `LI-0444` |
| 18 | `PersonalBundle` | `0006` | **Not registered** | `LI-0215`–`LI-0232`, `LI-0298`, `LI-0376`–`LI-0378`, `LI-0430`, `LI-0480` |
| 19 | `BundleItem` | `0006` | **Not registered** | `LI-0218`–`LI-0226`, `LI-0376`–`LI-0378`, `LI-0430`, `LI-0477` |

### 1.2 `backend/apps/intelligence/ai_models.py` (6 Models — 100% Mapped)

| # | Model | Migration | Django Admin? | Mapped Checklist IDs |
|---:|---|---|---|---|
| 20 | `AIModelRegistry` | `0007` | **Not registered** | `LI-0331`, `LI-0334`–`LI-0337`, `LI-0353`, `LI-0354` |
| 21 | `AIQuotaLedger` | `0007` | **Not registered** | `LI-0291`, `LI-0339`, `LI-0396`, `LI-0437` |
| 22 | `AIGatewayAuditLog` | `0007` | **Not registered** | `LI-0333`, `LI-0346`, `LI-0396`, `LI-0440` |
| 23 | `AIResponseCache` | `0007` | **Not registered** | `LI-0340`, `LI-0369`, `LI-0441`, `LI-0442` |
| 24 | `AIGeneratedArtifact` | `0007` | **Not registered** | `LI-0287`, `LI-0342`, `LI-0363`, `LI-0364`, `LI-0370` |
| 25 | `ContentSemanticEmbedding` | `0007` | **Not registered** | `LI-0343`, `LI-0344`, `LI-0453` |

### 1.3 `backend/apps/knowledge/models.py` (15 Models — 100% Classified)

| Group | Models | Coverage & Mapped Checklist IDs |
|---|---|---|
| WP-02 Knowledge Graph (5 models) | `CanonicalConcept`, `ConceptMergeRedirect`, `ConceptAlias`, `ConceptRelation`, `ContentAnchor` | **100% Mapped:** `LI-0069`–`LI-0092`, `LI-0402`, `LI-0414`–`LI-0417` |
| Study Tools / Explain AI (10 models) | `StudyToolSettings`, `Concept`, `ConceptSource`, `StudentArtifact`, `ArtifactReceipt`, `ExplainQuestion`, `ExplainAttempt`, `ExplainAIDailyBudget`, `ExplainAIEvaluation`, `McqConceptLink` | **100% Mapped / Classified:** `LI-0020`, `LI-0080`, `LI-0349`, `LI-0367`, `LI-0382`, `LI-0385` (UI disabled via `STUDY_TOOLS_ENABLED=false`) |

---

## 2. Backend API Endpoints Coverage (119 Endpoints Reviewed)

### 2.1 `backend/apps/intelligence/urls.py` (48 / 48 Endpoints Mapped = 100%)

| Group | Endpoints (`urls.py`) | Mapped Checklist IDs |
|---|---|---|
| P1 Student Core (6) | `/intelligence/status`, `/memory`, `/memory/profile`, `/memory/export`, `/memory/reset`, `/concepts/<concept_id>` | `LI-0001`–`LI-0010`, `LI-0093`–`LI-0112`, `LI-0391`, `LI-0392`, `LI-0404`, `LI-0427`, `LI-0428`, `LI-0433`–`LI-0435` |
| P2 Student Recommendations & Strategy (4) | `/recommendations`, `/recommendations/<id>/respond`, `/strategy`, `/strategy/reset` | `LI-0181`–`LI-0198`, `LI-0233`–`LI-0238`, `LI-0393`, `LI-0429` |
| P2 Student Bundles (3) | `/personal-bundles`, `/personal-bundles/<id>`, `/personal-bundles/<id>/items/<item>/complete` | `LI-0215`–`LI-0232`, `LI-0376`–`LI-0378`, `LI-0430`, `LI-0470` |
| P2 Student Plan Patches (3) | `/plan-patches`, `/plan-patches/<id>/apply`, `/plan-patches/<id>/rollback` | `LI-0258`–`LI-0266`, `LI-0431`, `LI-0470` |
| P2 Student Starmo (4) | `/starmo/context`, `/starmo/action`, `/starmo/message`, `/starmo/nudge-surface` | `LI-0279`–`LI-0314`, `LI-0432` |
| Student AI Gateway (4) | `/ai/generate`, `/ai/artifacts/<id>`, `/ai/explain-mistake`, `/search` | `LI-0287`, `LI-0295`, `LI-0332`, `LI-0342`, `LI-0343`, `LI-0361`–`LI-0363`, `LI-0432`, `LI-0489` |
| Admin Intelligence P1/P2 (15) | `/operations/admin/intelligence/`: `overview`, `p2-analytics`, `decision-policies`, `.../publish`, `shared-bundles`, `.../review`, `flags/toggle`, `flags/emergency-disable`, `backfill/dry-run`, `outbox/<id>/retry`, `quality-flags`, `.../quarantine`, `.../resolve`, `.../dismiss`, `issue-reports` | `LI-0394`, `LI-0395`, `LI-0403`, `LI-0406`–`LI-0413`, `LI-0426` |
| Admin AI Management (9) | `/operations/admin/ai/`: `overview`, `discover`, `models/<pk>`, `models/<pk>/probe`, `flags/<name>`, `emergency-kill-switch`, `artifacts`, `artifacts/<id>/review`, `suggest-mappings` | `LI-0331`, `LI-0334`, `LI-0345`, `LI-0353`–`LI-0356`, `LI-0364`, `LI-0396`, `LI-0426` |

### 2.2 `backend/apps/knowledge/urls.py` (25 / 25 Endpoints Mapped = 100%)
- **17 Admin Knowledge Graph endpoints** (`/operations/admin/knowledge/...`: concepts CRUD, bulk-import, publish, merge, aliases, alias review, relations, bulk-approve/approve/reject, anchors, suggest, bulk-review/review, coverage, legacy sheet-concept link) → Mapped to `LI-0069`–`LI-0092`, `LI-0402`, `LI-0414`–`LI-0417`, `LI-0426`.
- **8 Student Knowledge / Explain endpoints** (`/knowledge/...`: review recovery, library, mcq explain-links, document bootstrap, artifacts, attempts, AI evaluation) → Mapped to `LI-0020`, `LI-0349`, `LI-0367`, `LI-0382`, `LI-0385`.

### 2.3 `backend/apps/study_plans/urls.py` (46 Endpoints Reviewed)
- Intelligence-touching endpoints (V3 generate/analytics/settings/progress, assistant message/history, legacy task toggle, Admin StudyPlan V3 console) → Mapped to `LI-0257`–`LI-0278`, `LI-0348`, `LI-0397`, `LI-0421`.
- Remaining legacy V1/V2 CRUD-only endpoints (non-intelligence calendar/CRUD helpers) → Explicitly **OUT OF SCOPE** for Intelligence verification (non-intelligence CRUD).

---

## 3. Enums, Feature Flags, Commands & Services Coverage (100% Mapped)

| Component Class | Count | Exact Items | Coverage |
|---|---:|---|---|
| `LearningEvent.EventType` | **17** | All 17 verbatim values (11 active/partial + 6 zero-producer) | **100%** (`LI-0019`–`LI-0046`, `LI-0379`–`LI-0390`) |
| `DiagnosticHypothesis.HypothesisType` | **9** | `conceptual_gap`, `prerequisite_gap`, `forgetting_decay`, `application_gap`, `insufficient_evidence`, `needs_verification`, `content_defect_suspected`, `preventive_readiness`, `on_track` | **100%** (`LI-0133`–`LI-0146`, `LI-0165`–`LI-0173`) |
| `LearningDecision.DecisionType` | **8** | `no_action`, `short_diagnostic_check`, `targeted_recovery`, `prerequisite_recovery`, `preventive_review`, `delayed_verification`, `personal_bundle`, `escalate_content_quality` | **100%** (`LI-0161`–`LI-0180`) |
| `Intervention.InterventionType` | **7** | `targeted_recovery`, `prerequisite_recovery`, `short_diagnostic_check`, `preventive_review`, `delayed_verification`, `personal_bundle`, `plan_patch_suggestion` | **100%** (`LI-0181`–`LI-0198`) |
| Feature Flags (`flags.py`) | **12** | 4 P1 (`intelligence_core`, `content_quality_quarantine`, `history_backfill`, `knowledge_map`), 3 P2 (`smart_recovery_v1`, `personal_bundle_deterministic`, `starmo_proactive`), 5 AI (`google_ai_gateway`, `google_ai_starmo`, `google_ai_generation`, `google_ai_decisions`, `google_ai_embeddings`) | **100%** (`LI-0001`–`LI-0004`, `LI-0355`, `LI-0356`, `LI-0406`, `LI-0407`, `LI-0420`, `LI-0446`, `LI-0452`, `LI-0473`) |
| Management Commands (`intelligence`) | **4** | `process_intelligence_outbox`, `process_intelligence_decisions`, `backfill_intelligence_events`, `apply_privacy_suppression_ledger` | **100%** (`LI-0013`, `LI-0425`, `LI-0447`–`LI-0449`, `LI-0454`) |
| Operations Scheduler Lanes | **8** | `account_email_delivery` (#1), `intelligence_outbox_fast`, `intelligence_suppression_sync`, `intelligence_decisions`, `lock_in_expiry`, `study_plan_replan_tick`, `study_plan_ai_tick`, `written_exams` | **100%** (`LI-0257`, `LI-0277`, `LI-0347`, `LI-0423`, `LI-0456`) |
| Backend Service Modules (`apps/intelligence/`) | **20** | `events.py`, `outbox.py`, `memory_model.py`, `decision_engine.py`, `bundles.py`, `starmo.py`, `privacy.py`, `suppression_ledger.py`, `quality.py`, `backfill.py`, `flags.py`, `ai_gateway.py`, `ai_router.py`, `ai_quota.py`, `ai_privacy.py`, `ai_features.py`, `views.py`, `p2_views.py`, `ai_views.py`, `admin.py` | **100%** (every module mapped to multiple `LI-XXXX` IDs) |

---

## 4. Frontend Components & API Client Coverage

| Frontend Asset | Status | Mapped Checklist IDs |
|---|---|---|
| `frontend/src/api/intelligence.js` (including 10 unwired exported/client methods) | Partial (10 methods have 0 UI callers) | `LI-0287`, `LI-0295`, `LI-0343`, `LI-0411`, `LI-0413`, `LI-0489` |
| `frontend/src/pages/LearningMemory.jsx` | Active (no top-level Shell nav link) | `LI-0391`, `LI-0392`, `LI-0404`, `LI-0479`, `LI-0490`, `LI-0495`, `LI-0496` |
| `frontend/src/pages/PersonalBundleView.jsx` | Partial (undefined `.lm-*` CSS + no resource jump links) | `LI-0226`, `LI-0376`, `LI-0378`, `LI-0480` |
| `frontend/src/components/intelligence/ContextualIntelligenceStrip.jsx` (10 mount points) | Active | `LI-0272`, `LI-0298`, `LI-0312`, `LI-0384`, `LI-0455`, `LI-0482`, `LI-0492` |
| `frontend/src/workspace/assistance/{StudyCompanion,CompanionAiChat,StarmoIntelligencePanel,CompanionCharacter,useCompanionMotion}.jsx` | Partial (Focus still has Settings → "Smart Guidance" modal) | `LI-0284`, `LI-0285`, `LI-0294`, `LI-0315`–`LI-0330` |
| `frontend/src/lib/{livingCompanion,livingCompanionMotion,livingCompanionPolicy,originalCompanion,refinedCompanionMotion,starmoLivingLabMotion}.js` | Active (`STARMO_LIVING_MOTION_V2` extra hooks unwired) | `LI-0315`–`LI-0330` |
| `frontend/src/components/starmo-lab/StarmoLivingLab.jsx` | Experimental (100% simulated) | `LI-0324` |
| `frontend/src/studyPlan/v3/{StudyPlanV3,AssistantDrawer,AnalyticsPanel,PlanWizardModal,StudyPlanSettings}.jsx` | Partial (hardcodes Starmo `boy`) | `LI-0272`–`LI-0278`, `LI-0397`, `LI-0491` |
| `frontend/src/features/admin/{AIManagementAdmin,ContentQualityAdmin,DecisionEngineAdmin,KnowledgeGraphAdmin,StudyPlanAdmin}.jsx` | Partial (4 consoles use undefined `.a3-*` CSS) | `LI-0405`, `LI-0421`, `LI-0481` |
| `frontend/src/pages/Progress.jsx` (`dir` lag at L33/L139) | Partial | `LI-0398`, `LI-0490` |
| `frontend/src/workspace/knowledge/model.js` (`STUDY_TOOLS_ENABLED=false`) | Disabled | `LI-0382` |
| `frontend/src/lib/motion*.js` (Motion 6.0 — 7 modules) | Active | `LI-0487` |

---

## 5. Existing Automated Test Suite Audit (12 Backend Intelligence Test Files — 56 Tests)

| Test File (`backend/apps/intelligence/tests/`) | Focus Area | Existing Coverage vs Remaining Unverified Gaps |
|---|---|---|
| `test_wp01_events_outbox.py` | Event emission, outbox, idempotency | Unit/integration tests exist; live PostgreSQL multi-worker `SKIP LOCKED` concurrency needs explicit run (`LI-0448`) |
| `test_wp02b_content_quality.py` | Quality flags & quarantine | Covers flag workflow; needs Admin 3.0 UI & auto-escalation verification |
| `test_wp03_memory_privacy_backfill.py` | `beta_v1`, reset, export, backfill | Needs Active Study `active_study_question` mismatch check (`LI-0380`) |
| `test_p1_final_hardening.py` | P1 security, flags, suppression ledger | Needs multi-container epoch-file check (`LI-0457`) |
| `test_p2_decision_engine_scenarios.py` | Decision engine hypotheses & priorities | Needs snooze resurface (`LI-0310`) & periodic decay (`LI-0458`) checks |
| `test_p2_study_plan_bundles_starmo.py` | PlanPatch, PersonalBundle, Starmo | Needs `bundles.py:386` MCQ key & `:496` review concept filter verification |
| `test_p2_final_hardening_audit.py` | P2 IDOR, caps, rollback, policies | Needs PostgreSQL real concurrency & entitlement matrix tests |
| `test_domain_hooks_integration.py` | Domain app hooks | Does NOT catch missing V3 progress, Admin grading, or Active Study Review Bank hooks |
| `test_full_platform_integration.py` | End-to-end platform journeys | Needs re-run against current `7297c56` HEAD |
| `test_final_acceptance_journeys.py` | Acceptance journeys | Needs re-run; verify `rampclean.json` parity |
| `test_google_ai_integration.py` | Unified AI gateway, privacy, quota, router | All mocked; `GOOGLE_AI_STUDENT_APPROVED=False`; 0 frontend UI tests |
| `test_staging_google_ai_flags.py` | Flag DAG & staging safety | Does NOT cover `system_configuration/catalog.py` omission (`LI-0420`) |

---

## 6. Explicit Coverage Limitations & Out-of-Scope Classifications

### Coverage Limitations (Honest Disclosure — Cannot Claim 100% Runtime Verification Yet)
1. **Static Discovery Only:** All `496` items are `NOT TESTED` until individually executed against live PostgreSQL + browser environments in future verification sessions (`Verify LI-XXXX`).
2. **No Production Data Access:** Real student curriculum mapping coverage (`%` of production questions/sheets currently anchored to `CanonicalConcept`) cannot be measured from git source alone and must be queried via `GET /api/v1/operations/admin/knowledge/coverage` in Staging/Production (`LI-0402`).
3. **Live External AI Providers Untested:** Per constraint ("Do not generate unnecessary paid AI requests during discovery"), Google AI Studio and Cloudflare Workers AI live network paths were audited statically and must be verified via controlled staging/mocked runs.
4. **PostgreSQL Concurrency & Visual/iPad Checks:** `SELECT FOR UPDATE SKIP LOCKED`, multi-tab atomic nudge caps, `EXPLAIN ANALYZE` plans, dark/RTL screenshots, and real iPad pinch-zoom require live runtime verification.

### Explicitly Out-of-Scope Components (Justified)
- Non-intelligence billing/wallet/payment invoice ledgers (`payments`, `wallet`, `LockinCodesConsole`, `Finance`), except subscription entitlement gating (`LI-0005`, `LI-0292`, `LI-0438`, `LI-0474`).
- Static marketing site (`PublicSiteEditor`), Lofi background scenes (`LofiScenesPanel`), Class Schedule (`class_schedule`), Subject Requests (`SubjectRequestsInbox`), and non-intelligence auth email templates (only `account_email_delivery` scheduler priority #1 is in scope via `LI-0456`).
- Purely legacy V1/V2 Study Plan CRUD endpoints that do not emit events or interact with Intelligence.
