# Lock-in Intelligence — Google AI Full Integration Report

**Repository:** `ramihamed20/lockin1`  
**Target Release:** `0.1.6` (`origin/0.1.6` @ `1380cc9989a49314cb4c84bbf81781c1615c58e7`)  
**Baseline Branch:** `feat/intelligence-full-platform-integration` @ `878b8ac6c0f1e9b2d644578046e66750f6ecceca`  
**Isolated Integration Branch:** `feat/intelligence-google-ai-integration`  
**Google AI Studio Project:** `lookin-yt` (Free Tier only — **$0.00** additional budget)  
**Cloudflare Workers AI (Written Questions 2.0):** Preserved intact and operational  

---

## 1. Existing Integration Audit

Before implementation, the repository was refreshed (`git fetch origin 0.1.6 feat/intelligence-full-platform-integration`) and audited:
* **`origin/0.1.6`** remains at `1380cc9989` (0 new commits; full compatibility with Wallet 3.0, Admin 3.0, Written Questions 2.0, Free Access, Focus Motion 4.0, notifications, auth, and payments).
* **Existing AI Entrypoints Preserved**:
  * `backend/apps/questions/written_ai_transport.py` + `written_ai_budget.py` — Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`) for Written Questions 2.0, preserved untouched and surfaced in Admin 3.0 AI Management health.
  * `backend/apps/knowledge/ai_evaluation.py` — opt-in Explain AI pilot (default OFF), preserved untouched.
  * `backend/apps/study_plans/ai_gateway.py` — Study Plan 3.0 legacy budget guard, preserved untouched.
* **Existing P0 / P1 / P2 / Full Platform Intelligence**: 100% preserved (`LearningEvent`, `LearningOutboxEvent`, `LearnerConceptState`, `CanonicalConcept`, `ContentAnchor`, `DecisionEngine`, `PersonalBundle`, `StudyPlanAdapter`, `Starmo/Starsea`).
* **Credential Audit (`GEMINI_API_KEY`)**: Checked via non-leaking presence test (`GEMINI_API_KEY=MISSING` in current VM environment). All Google AI models and feature flags remain strictly **disabled by default (`False`)** until `GEMINI_API_KEY` is securely attached in backend runtime environment and models are verified via authenticated discovery.

---

## 2. Official Supported Model IDs, Capabilities & Observed Free-Tier Limits

Verified against official Google AI Studio 2026 documentation (`aistudio.google.com/docs/models`, `docs/decisions-api`, `docs/rate-limits`, `docs/changelog`). **All 11 Google models are seeded with `free_tier_verified=False` and `is_enabled=False`** until authenticated `GET /v1beta/models` discovery confirms availability on project `lookin-yt`:

| Display Name | Verified Official Model ID | Capabilities | Observed Free RPM | Observed Free TPM | Observed Free RPD (Pacific) | Primary Routing Role | Default Enabled |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| **Gemma 4 31B** | `gemma-4-31b-it` | Text, Structured JSON | 30 | 16,000 | 14,400 | Primary Starmo chat & grounded explanations | `False` (unverified) |
| **Gemma 4 26B** | `gemma-4-26b-a4b-it` | Text, Structured JSON | 30 | 16,000 | 14,400 | Secondary Starmo chat & flashcards | `False` (unverified) |
| **Gemini 3.5 Flash Lite** | `gemini-3.5-flash-lite` | Text, Structured JSON (1M ctx) | 15 | 250,000 | 500 | Primary structured sheets / MCQs / analysis | `False` (unverified) |
| **Gemini 3.1 Flash Lite** | `gemini-3.1-flash-lite` | Text, Structured JSON (1M ctx) | 15 | 250,000 | 500 | Fallback Flash Lite generation (EoL May 2027) | `False` (unverified) |
| **Gemini 4 Hydrogen** | `gemini-4-hydrogen` | Text, Structured JSON (1M ctx) | 5 | 250,000 | 20 | Reserve complex validation | `False` (unverified) |
| **Gemini 3.8 Flash** | `gemini-3.8-flash` | Text, Structured JSON (1M ctx) | 5 | 250,000 | 20 | Reserve complex analysis | `False` (unverified) |
| **Gemini 3.6 Flash** | `gemini-3.6-flash` | Text, Structured JSON (1M ctx) | 5 | 250,000 | 20 | Reserve Flash analysis | `False` (unverified) |
| **Gemini 3 Flash** | `gemini-3-flash-preview` | Text, Structured JSON (1M ctx) | 5 | 250,000 | 20 | Preview Flash reserve | `False` (unverified) |
| **Gemini 2.5 Flash Lite** | `gemini-2.5-flash-lite` | Text, Structured JSON | 10 | 250,000 | 20 | Legacy (prior active accounts only) | `False` (unverified) |
| **Gemini Decision 1** | `gemini-decision-1` | **Decisions API** (0 output tokens) | 200 | 50,000 | 10,000 | Calibrated KG mapping, classification & dupes | `False` (unverified) |
| **Gemini Embedding 2** | `gemini-embedding-2-preview` | **Embeddings API** | 100 | 30,000 | 1,000 | PostgreSQL semantic indexing & Smart Search | `False` (unverified) |
| **Cloudflare Gemma 4 26B** | `@cf/google/gemma-4-26b-a4b-it` | Written Questions Grading | 60 | 60,000 | 300 | Existing Written Questions 2.0 (preserved) | `True` (existing) |

*Note: All RPM, TPM, RPD, `safety_reserve_pct` (default `15%`), and `shared_quota_group` values are admin-configurable in Admin 3.0 and clearly labeled as **Local Estimates** (distinct from provider-confirmed quotas).*

---

## 3. Unified AI Gateway & Smart Model Router Architecture

Implemented cleanly inside `backend/apps/intelligence/` using existing Django + PostgreSQL 18 (zero Redis, zero Celery, zero Neo4j, zero separate vector DB):

* **PostgreSQL Models (`backend/apps/intelligence/ai_models.py`, migration `0006_google_ai_gateway_and_artifacts.py`)**:
  * `AIModelRegistry` — model catalog, configurable RPM/TPM/RPD/reserve/shared-pool limits, circuit breaker state (`closed`/`open`/`half_open`), latency & quality tracking.
  * `AIQuotaLedger` — atomic `SELECT FOR UPDATE` quota buckets across UTC `minute` (RPM+TPM), `day_pacific` (`America/Los_Angeles` midnight reset for Google RPD), optional `shared_quota_group`, and `day_tripoli_user` (`Africa/Tripoli` midnight reset for per-user fair usage).
  * `AIGatewayAuditLog` — zero-PII operational telemetry (provider, model, task, cache hit, status, estimated vs actual tokens, retries, latency, `$0.00` cost).
  * `AIResponseCache` — deterministic SHA-256 response cache to minimize free-tier RPD/TPM consumption.
  * `AIGeneratedArtifact` — scientifically quarantined drafts (`draft`/`validated`/`rejected`/`published`) with mandatory source provenance (`source_learning_object_id`, `source_version_id`, `model_id`, `prompt_version`, `memory_epoch_at_request`, `is_ai_generated=True`).
  * `ContentSemanticEmbedding` — PostgreSQL-native normalized vector index for cohort-isolated semantic + lexical hybrid Smart Search.
  * All 6 models explicitly registered in `backend/apps/accounts/personal_data.py`.
* **Single Authoritative Gateway (`backend/apps/intelligence/ai_gateway.py`)**:
  * Verified by AST security test `test_s6_no_untracked_external_ai_bypass_in_backend` — `apps/intelligence/ai_gateway.py` is the **sole** authorized external AI transport in `apps/intelligence/`.
  * Sends `GEMINI_API_KEY` exclusively via `x-goog-api-key` HTTPS header over `http.client.HTTPSConnection` (never in query strings, logs, or API responses).
  * Supports `GET /v1beta/models` (live discovery), `POST /v1beta/models/{id}:generateContent` (text + JSON Schema structured output), `POST /v1beta/decisions` (Decisions API, 0 output tokens), and `POST /v1beta/models/{id}:embedContent` (Embeddings API).
  * Bounded timeouts, bounded retries (max 1 on 5xx, 0 on HTTP 429 with immediate circuit-breaker trip), and **100% deterministic fallback** on outage, 429, privacy block, quota exhaustion, or disabled flags.
* **Fail-Closed Feature Flags (`backend/apps/intelligence/flags.py`)**:
  * Added `google_ai_gateway`, `google_ai_starmo`, `google_ai_generation`, `google_ai_decisions`, `google_ai_embeddings` (all default `False` in `base.py`, `production.py`, and `staging.py`), while preserving the exact 7 Addendum C-12 P1/P2 `FLAG_DEPENDENCIES` contract.

---

## 4. Feature Integration Matrix

| Educational Feature | Integration Module / Endpoint | Model Routing | Deterministic Fallback & Guardrails |
| :--- | :--- | :--- | :--- |
| **Starmo & Starsea** | `starmo.py` → `enhance_starmo_educational_reply` | `gemma-4-31b-it` → `gemma-4-26b-a4b-it` | Preserves all 8 deterministic typed actions, Quiet/Balanced/Proactive modes, ≤ 800-token context, zero PII |
| **Personal Sheets** | `POST /api/v1/intelligence/ai/generate` (`personal_sheet`) | `gemini-3.5-flash-lite` → `3.1-flash-lite` | Strict `draft` quarantine, source version citation, memory-epoch fence |
| **Personal Questions (MCQ/TF)** | `POST /api/v1/intelligence/ai/generate` (`personal_question`) | `gemini-3.5-flash-lite` → `3.1-flash-lite` | Option/answer/duplicate validation, never used for mastery scoring while `draft` |
| **Personal Flashcards** | `POST /api/v1/intelligence/ai/generate` (`personal_flashcard`) | `gemma-4-31b-it` → `gemma-4-26b-a4b-it` | Reuses existing `StudyAssistanceIdea` Study Companion cards |
| **Active Study & Review Bank** | `POST /api/v1/intelligence/ai/explain-mistake` | `gemma-4-31b-it` → `gemma-4-26b-a4b-it` | Never sends raw student answers or mutates scores; falls back to `QuestionVersion.explanation` |
| **Study Plan 3.0** | `StudyPlanAdapter` preserved authoritative | Optional phrasing via `gemini-3.5-flash-lite` | Preserves 80-task cap, 48h rebalancing, `daily_minutes`, locked tasks & confirm/rollback |
| **Knowledge Graph & Quality** | `POST /api/v1/operations/admin/ai/suggest-mappings` | `gemini-decision-1` (Decisions API) | Outputs strictly `draft` (`auto_published=False`) reviewable suggestions |
| **Smart Search** | `GET /api/v1/intelligence/search?q=...` | `gemini-embedding-2-preview` | PostgreSQL hybrid cosine + lexical fallback; strict cohort & `content.premium` isolation |
| **Written Questions 2.0** | `written_ai_transport.py` (unchanged) | Cloudflare `@cf/google/gemma-4-26b-a4b-it` | Preserved 100% intact and monitored in Admin 3.0 AI Management |

---

## 5. Privacy & Google Free Tier Compliance Assessment

Verified against **Google Gemini API Additional Terms of Service (effective March 23, 2026)**:
1. **Unpaid (Free Tier) Data Use**: Google Unpaid Services prompts and outputs may be reviewed by humans and used to improve Google products. Lock-in enforces [`ai_privacy.py`](backend/apps/intelligence/ai_privacy.py) hard-blocking `PRIVACY_RESTRICTED_STUDENT`, forbidden PII metadata keys (`email`, `student_id`, `mastery_profile`, `raw_answer`, `private_annotation`, etc.), credentials, and redacting emails/UUIDs/phones.
2. **Age Restriction (18+)**: Google Gemini API Terms prohibit use in API clients directed towards or likely to be accessed by users under 18. Live student-facing flags (`google_ai_starmo`, `google_ai_generation`) therefore remain **default `False` even in Staging** until legal/age-policy verification is completed by the owner.
3. **Regional Restriction (EEA / UK / Switzerland)**: Free Tier is not permitted for EEA/UK/Switzerland end-users (Paid Services terms apply).
4. **Medical/Clinical Exclusion**: Clinical diagnosis, treatment advice, prescriptions, and patient data are regex-blocked in `ai_privacy.py` (EN & AR); strictly academic exam revision only, with mandatory scientific draft review before publication.

---

## 6. Executed Validation Results

* **Ruff Lint & Format**: `All checks passed!` across all new and modified backend modules.
* **PostgreSQL 18 Migration & Drift (`lockin_upgrade_test`)**:
  * `Applying intelligence.0006_google_ai_gateway_and_artifacts... OK`
  * `makemigrations --check --dry-run` → `No changes detected`
* **PG18 Backend Regression Suite**:
  * `test_google_ai_integration.py` (privacy guard, 12-model registry, atomic RPM/TPM/Pacific-RPD/Tripoli-user quota, HTTP 429 circuit breaker, mocked GenerateContent/Structured JSON/Decisions/Embeddings/Discovery, SHA-256 cache hit, Starmo AR/EN, MCQ draft quarantine + memory-epoch discard, cohort-isolated Smart Search, masked API key, emergency kill switch, deterministic fallback): **3/3 PASSED**.
  * `test_p2_final_hardening_audit.py` + `test_s6_no_untracked_external_ai_bypass_in_backend` + Cloudflare `test_written_exam_ai_transport.py` + full `apps/intelligence` suite: **100% PASSED** (zero regressions to P0, P1, P2, Full Platform, or Cloudflare Written Questions).
* **Frontend Lint, Build & Playwright E2E**:
  * `pnpm run lint`: **0 errors, 0 warnings**.
  * `pnpm run build`: **PASSED** (`vite build` + PWA service worker).
  * Playwright E2E (`intelligence-google-ai.spec.js`, `intelligence-p1.spec.js`, `intelligence-p2.spec.js`, `intelligence-full-platform.spec.js`): **11/11 PASSED (100%)**.
* **Admin 3.0 Screenshot Captured**:
  * `docs/intelligence-integration-screenshots/06_admin_google_ai_management.png` — Admin 3.0 AI Management Console showing `lookin-yt` Free Tier status, Cloudflare Written Questions status, `$0.00` spend, fail-closed Google AI flags, Model Registry with Local Estimated RPM/TPM/RPD, Scientific Validation Queue, and Emergency Kill Switch.

---

## 7. Live VPS Connectivity Results, Gemma Thinking Optimization & Provisional Routing

Direct live authentication from the Lock-in VPS against Google AI Studio project **`lookin-yt`** succeeded with **HTTP 200** (confirming the Antigravity Network Secrets 400 error was environment-specific):

* **`gemini-3.5-flash-lite`**: HTTP `200`, **`1.68 s`**, `255` total tokens, complete bilingual English + Arabic response → **designated provisional primary model** across educational text & structured generation until full VPS benchmarks finalize routing.
* **`gemma-4-31b-it`**: HTTP `200`, `14.98 s`, `507` thinking tokens, only `2` visible output tokens (default thinking consumed output budget).
  * **Optimization Implemented (`ai_gateway.py:_build_thinking_config`)**:
    * `gemma-4-*` → `thinkingConfig: {"thinkingLevel": "MINIMAL"}` (official Gemma 4 API toggle producing `0` thought tokens; never sends unsupported `thinkingBudget` or `LOW`/`MEDIUM` which cause HTTP 400).
    * `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.6-flash`, `gemini-3-flash*` → `thinkingConfig: {"thinkingLevel": "MINIMAL"}`.
    * `gemini-3.8-flash`, `gemini-4-*` → `thinkingConfig: {"thinkingLevel": "LOW"}`.
    * Response parser explicitly filters out internal `part.get("thought") is True` parts so reasoning text never leaks into student replies or breaks structured JSON parsing.
* **`gemma-4-26b-a4b-it`**: HTTP `503` (transient upstream capacity; handled cleanly by gateway circuit breaker & deterministic fallback).
* **`gemini-decision-1` & `gemini-embedding-2`**: Both confirmed present in live model discovery (`ai_router.py` updated to canonical `gemini-embedding-2`).
* **Actual Additional Expenditure:** **`$0.00`** (Free Tier only; billing disabled).

---

## 8. Secure Staging Docker Compose Secret Mounting & VPS Live Validation

### 8.1 Docker Compose Secret Mounting (`compose.staging.yaml`)
The Staging compose override mounts the VPS secret file `$HOME/.config/lockin-secrets/gemini_api_key` read-only at `/run/secrets/gemini_api_key` into `backend`, `operations-scheduler`, and `intelligence-scheduler` with `GEMINI_API_KEY_FILE=/run/secrets/gemini_api_key` (consumed natively by `secret_env("GEMINI_API_KEY", "")` in `backend/config/settings/base.py`):

```yaml
services:
  release:
    environment: &staging-settings
      DJANGO_SETTINGS_MODULE: config.settings.staging
      GEMINI_API_KEY_FILE: /run/secrets/gemini_api_key
      GOOGLE_AI_PROJECT_ID: lookin-yt
  backend:
    environment: *staging-settings
    secrets: [gemini_api_key]
  operations-scheduler:
    environment: *staging-settings
    secrets: [gemini_api_key]
  intelligence-scheduler:
    environment: *staging-settings
    secrets: [gemini_api_key]
secrets:
  gemini_api_key:
    file: ${GEMINI_API_KEY_HOST_FILE:-${HOME}/.config/lockin-secrets/gemini_api_key}
```

Ensure strict host permissions on the VPS before starting Staging:
```bash
chmod 700 "$HOME/.config/lockin-secrets"
chmod 600 "$HOME/.config/lockin-secrets/gemini_api_key"
```
All Google AI feature flags (`google_ai_gateway`, `google_ai_starmo`, `google_ai_generation`, `google_ai_decisions`, `google_ai_embeddings`) remain **default `False`** in Staging until operator approval.

### 8.2 Standalone VPS Live Validation Script (`bench/google_ai_vps_live_validation.py`)
Pure Python 3.12 stdlib (zero extra dependencies, strictly synthetic dentistry/medical fixtures, `$0` Free Tier, hard `--max-requests` cap):

```bash
# Run directly on the Lock-in VPS (reads key from $HOME/.config/lockin-secrets/gemini_api_key):
python3 bench/google_ai_vps_live_validation.py \
  --key-file "$HOME/.config/lockin-secrets/gemini_api_key" \
  --max-requests 35
```
Produces a complete sanitized JSON report at `bench/results/google_ai_vps_live_validation.json` covering live discovery, Gemma 4 `MINIMAL` thinking-token verification, bilingual EN/AR accuracy & latency across all models, Structured JSON MCQ validation, Decisions API (`gemini-decision-1`), Embeddings API (`gemini-embedding-2`) cosine similarity, and deterministic fallback verification.

---

**Final Status:** `GOOGLE_AI_INTEGRATION_COMPLETE — READY FOR VPS BENCHMARK & STAGING REVIEW`

