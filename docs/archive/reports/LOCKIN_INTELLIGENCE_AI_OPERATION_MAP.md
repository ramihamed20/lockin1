# Lock-in Intelligence — Complete AI Operation & Provider Map

- **Branch:** `0.1.6`
- **Baseline Commit:** `7297c56`
- **Core Architectural Fact:** Lock-in Intelligence currently contains **5 distinct AI execution stacks** across the repository — **1 Unified AI Gateway** (`backend/apps/intelligence/ai_gateway.py`) and **4 parallel, independent AI stacks** (`questions`, `study_plans`, `knowledge`, `content` CLI). Core P1/P2 Intelligence (memory, mastery, decay, decisions, bundles, plan patches, baseline Starmo) runs **100% deterministically with ZERO paid AI dependency**.

---

## 1. Master Inventory of All AI Stacks (5 Stacks)

| # | AI Stack | Location | Provider & Transport | Student Enabled by Default? | Quotas / Budgets | Circuit Breaker / Failover | Privacy / Output Validation |
|---:|---|---|---|---|---|---|---|---|
| **1** | **Unified Intelligence AI Gateway** | `backend/apps/intelligence/ai_gateway.py`, `ai_router.py`, `ai_quota.py`, `ai_privacy.py`, `ai_features.py` | Google AI Studio (`generativelanguage.googleapis.com`, `x-goog-api-key` header) + 1 seeded Cloudflare Written model | **NO** (`GOOGLE_AI_STUDENT_APPROVED=False` hardcoded + all 5 `google_ai_*` flags default `False`) | `AIQuotaLedger`: UTC RPM/TPM, Pacific RPD, shared pool, Tripoli `20/day` user cap, `15%` safety reserve | OPEN at `3` fails or `429` (`90s` cooldown), `404` auto-deprecates, quarantined needs probe, top-`3` failover, `128KB` cap, `25s` timeout | `ai_privacy.py` hard-blocks PII keys/restricted fields/clinical advice/prompt injection; redacts email/UUID/phone; JSON schema + MCQ validator + Decisions validator |
| **2** | **Written Exam AI Grading** | `backend/apps/questions/written_ai_transport.py`, `written_ai_budget.py`, `written_ai.py` | Cloudflare Workers AI (`/ai/v1/chat/completions`) | Conditional (`WRITTEN_EXAMS_ENABLED`) | `9,000` neuron cap; `WRITTEN_AI_SITE_DAILY_LIMIT` (**drift:** `300` in `base.py` vs `100` in `compose.production.yaml`) | Provider exhaustion flag + retryable error classification | Rubric schema validation; `confidence < 0.80` forces `uncertain` for human grading |
| **3** | **Study Plan V3 AI Gateway** | `backend/apps/study_plans/ai_gateway.py` | Cloudflare Workers AI (`/ai/run/{model}`) | Conditional (Cloudflare env vars) | `5/day` student assistant, `48h` auto-analysis cooldown; `500`/`1000`/`2M` site caps | `5` failures → `120s` breaker | Structured action proposals + explicit confirmation in `AssistantDrawer` |
| **4** | **Knowledge Explain AI Evaluation** | `backend/apps/knowledge/ai_evaluation.py` | Cloudflare Workers AI (`/ai/run/{model}`) | **NO in UI** (`STUDY_TOOLS_ENABLED=false` in `frontend/src/workspace/knowledge/model.js:6`) | `ExplainAIDailyBudget`: `50` user/day, `200`, `300` site/day | Error fallback without mutating attempt | `_validate_feedback()` enforces rubric key-point alignment |
| **5** | **Offline Content Authoring CLI** | `backend/apps/content/sheet_translation_batch.py`, `generate_companion_cards.py` | Local `agy` CLI subprocess | Operator CLI only (not in production VPS containers) | Local operator controlled | CLI retry/exit handling | Human admin review in `SheetTranslationEditor` / `CompanionImportPanel` |

---

## 2. Complete Inventory of All AI Operations (12 Operations)

| # | Operation | Stack | Endpoint / Command | Flag / Gate | Deterministic Fallback? | Frontend UI Wired? | Checklist IDs |
|---:|---|---|---|---|---|---|---|
| 1 | **Starmo Educational Reply Enhancement** | Stack #1 (Unified) | `POST /api/v1/intelligence/starmo/message` (`enhance_starmo_educational_reply`) | `google_ai_gateway` + `google_ai_starmo` + `GOOGLE_AI_STUDENT_APPROVED` | **YES** (deterministic baseline Starmo) | **YES** (`CompanionAiChat.jsx`) | `LI-0280`, `LI-0332`, `LI-0368` |
| 2 | **Grounded Artifact Generation (MCQ / Flashcard / Summary / Recall)** | Stack #1 (Unified) | `POST /api/v1/intelligence/ai/generate` (`generate_grounded_artifact`) | `google_ai_gateway` + `google_ai_generation` + `GOOGLE_AI_STUDENT_APPROVED` | Clean refusal/unavailable | **NO** (0 UI callers for `generateAIArtifact`) | `LI-0287`, `LI-0362`–`LI-0364`, `LI-0489` |
| 3 | **Concept Mistake Explanation** | Stack #1 (Unified) | `POST /api/v1/intelligence/ai/explain-mistake` (`explain_concept_mistake`) | `google_ai_gateway` + `GOOGLE_AI_STUDENT_APPROVED` | **YES** (deterministic mistake explanation) | **NO** (0 UI callers for `explainAIMistake`) | `LI-0295`, `LI-0489` |
| 4 | **Semantic Hybrid Smart Search** | Stack #1 (Unified) | `POST /api/v1/intelligence/search` (`smart_search`) | `google_ai_gateway` + `google_ai_embeddings` | **YES** (lexical overlap fallback) | **NO** (0 UI callers + 0 prod indexers) | `LI-0343`, `LI-0344`, `LI-0453`, `LI-0489` |
| 5 | **Content Embedding Indexing** | Stack #1 (Unified) | Internal: `ai_features.py:index_content_embedding` | `google_ai_gateway` + `google_ai_embeddings` | N/A | **NO** (0 production callers; tests only) | `LI-0344` |
| 6 | **Admin Concept Mapping Suggestions (Decisions API)** | Stack #1 (Unified) | `POST /api/v1/operations/admin/ai/suggest-mappings` (`suggest_concept_mappings_with_decisions_api`) | `google_ai_gateway` + `google_ai_decisions` | **YES** (`_deterministic_rank()`) | **YES** (`KnowledgeGraphAdmin` / `AIManagementAdmin`) | `LI-0345`, `LI-0371` |
| 7 | **Admin Live Model Discovery (`ListModels`)** | Stack #1 (Unified) | `POST /api/v1/operations/admin/ai/discover` | Admin + `GOOGLE_AI_API_KEY` | Keeps 12 seeded models | **YES** (`AIManagementAdmin`) | `LI-0334` |
| 8 | **Admin Model Health Probe** | Stack #1 (Unified) | `POST /api/v1/operations/admin/ai/models/<id>/probe` | Admin | Reports probe failure cleanly | **YES** (`AIManagementAdmin`) | `LI-0354` |
| 9 | **Written Exam Automated Rubric Grading** | Stack #2 (Cloudflare) | `manage.py grade_written_exams` (scheduler `15s`) | `WRITTEN_EXAMS_ENABLED` | Escalates `<0.80` or failure to manual admin grading | **YES** (`WrittenExamStudio` / `WrittenBank`) | `LI-0347`, `LI-0366` |
| 10 | **Study Plan V3 Conversational Assistant** | Stack #3 (Cloudflare) | `POST /api/v1/study-plan/v3/<plan_id>/assistant/message` | Cloudflare env vars + `5/day` cap | Graceful limit/error notice | **YES** (`AssistantDrawer.jsx`) | `LI-0274`, `LI-0294`, `LI-0348` |
| 11 | **Study Plan V3 Periodic AI Coaching Analysis** | Stack #3 (Cloudflare) | `manage.py run_study_plan_ai_tick` (scheduler `600s`, `48h` per plan) | Cloudflare env vars | Deterministic 12h rebalance still runs | **YES** (`StudyPlanV3`) | `LI-0277`, `LI-0348` |
| 12 | **Knowledge Explain-In-Your-Own-Words AI Feedback** | Stack #4 (Cloudflare) | `POST /api/v1/knowledge/documents/<document_id>/attempts/<attempt_id>/ai-evaluation` | Cloudflare env vars + `50/300` daily caps | Saved attempt persists without AI | **NO** (`STUDY_TOOLS_ENABLED=false`) | `LI-0349`, `LI-0367`, `LI-0382` |

*(Plus Stack #5 offline CLI tools: `sheet_translation_batch.py` and `generate_companion_cards.py` via local `agy` CLI — operator-side authoring only, never runtime student operations.)*

---

## 3. Seeded Model Registry (`AIModelRegistry`, 12 Models)

Seeded via `backend/apps/intelligence/ai_router.py` into `AIModelRegistry` (`ai_models.py`):
- **11 Google AI Free Tier Models** covering chat/educational enhancement, structured generation, decisions ranking, and text embeddings (`x-goog-api-key` header only; `GOOGLE_AI_STUDENT_APPROVED=False` hard-blocks student traffic until legal sign-off).
- **1 Cloudflare Workers AI Written Model** (`Gemma 4 26B` entry registered for unified visibility/inventory alongside `questions/written_ai_transport.py`).

---

## 4. Deterministic vs Paid/External AI Split

| Capability Group | Execution Mode | Requires External AI? |
|---|---|---|
| Event Ingestion, Transactional Outbox, Idempotency | 100% Deterministic | **No** |
| Concept Mapping, Redirects, Content Quarantine | 100% Deterministic | **No** |
| `beta_v1` Mastery, Confidence, Decay, Spaced Review Ladder | 100% Deterministic | **No** |
| Decision Engine, Hypotheses, Priority Score, Two-Stage Verification | 100% Deterministic | **No** |
| PersonalBundle Assembly, SharedBundleCache | 100% Deterministic | **No** |
| Study Plan V3 12-Hour Rebalancing, `PlanPatchProposal`, Rollback | 100% Deterministic | **No** |
| Proactive Nudges, Quiet Hours, Daily Caps, 8 Starmo Actions | 100% Deterministic | **No** |
| Baseline Starmo Conversation & Context Packet (`<=800` tokens) | 100% Deterministic | **No** |
| Starmo Reply Polish, Artifact Generation, Smart Search Embeddings, Decisions Ranking | Optional AI Enhancement (Stack #1) | Optional (with deterministic fallback) |
| Written Exam Rubric Grading, Study Plan V3 Assistant, Explain AI Feedback | External AI (Stacks #2–#4, Cloudflare) | Yes (graceful manual/deterministic fallback) |

---

## 5. AI Reliability, Grounding & Privacy Safeguards vs Real Limitations

### Implemented Safeguards
1. **Free-tier student hard-lock:** `GOOGLE_AI_STUDENT_APPROVED = False` in `ai_gateway.py`.
2. **Pre-transmission privacy sanitizer (`ai_privacy.py`):** Hard-blocks restricted PII keys, personal clinical advice, and English prompt-injection patterns; regex-redacts emails, UUIDs, phone numbers, and secret tokens.
3. **Header-only API key:** Strictly `x-goog-api-key` header (never URL query parameter, never logged in `AIGatewayAuditLog`).
4. **Curriculum authorization prior to grounding (`ai_features.py:63-128`):** `authorized_sheets()`, `authorized_question_versions()`, `resolve_authorized_sheet_grounding()` block unauthorized content before prompt assembly.
5. **Strict output validators:** `_validate_generated_mcq()` (structure + duplicate-stem check), `_validate_decisions_semantics()` (allowlisted concept keys + `[0,1]` probability clamp), `_validate_feedback()` (rubric points), `confidence < 0.80` written uncertainty gate.
6. **Human-in-the-loop review:** `AIGeneratedArtifact` lives isolated from canonical Question/Concept tables until reviewed via `AdminAIArtifactReviewView`.
7. **Dual emergency kill switches:** `AdminAIEmergencyKillSwitchView` (kills all 5 `google_ai_*` flags) and `AdminIntelligenceEmergencyDisableView` (kills P2 flags), propagating via shared flag epoch file.

### Verified Limitations & Gaps (Honestly Documented)
1. **No automated medical/dental fact-checker or NLI hallucination detector:** Syntactically valid but medically inaccurate claims pass schema validators and rely on grounding prompts + human admin review (`LI-0365`).
2. **Fragmented AI governance:** 4 parallel AI stacks bypass `apps/intelligence/ai_gateway.py`, `AIQuotaLedger`, `AIResponseCache`, and `AdminAIEmergencyKillSwitchView`.
3. **Unwired student AI UI:** `generateAIArtifact`, `explainAIMistake`, and `smartSearch` in `frontend/src/api/intelligence.js` have **0 UI callers** (`LI-0489`).
4. **Empty semantic index in production:** `index_content_embedding()` has **0 production callers** (`LI-0344`).
5. **Deployment config gaps:** `compose.production.yaml` and `.env.example` omit Google AI, Study Plan V3 AI, and Knowledge AI env vars; `WRITTEN_AI_SITE_DAILY_LIMIT` drifts (`300` vs `100`); `google_ai_gateway` and `google_ai_starmo` are missing from `system_configuration/catalog.py` (`LI-0352`, `LI-0420`).
