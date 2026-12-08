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

## 6. Live VPS Benchmark Results (16 Requests, `$0.00` Cost)

Executed directly on the Lock-in VPS against Google AI Studio project **`lookin-yt`** using Free Tier only (`$0.00` additional spend, synthetic dentistry fixtures only):

| Model ID | HTTP | Latency | Thinking Tokens | Visible Output / Result | Hardened Routing & Status |
| :--- | :---: | :---: | :---: | :--- | :--- |
| **`gemini-3.5-flash-lite`** | `200` | **1028 ms** | **0** | Bilingual EN/AR **PASS**, Structured JSON **PASS** | **Provisional Primary** (text + structured, 500 RPD) |
| **`gemini-3.1-flash-lite`** | `200` | **1389 ms** | **0** | Bilingual EN/AR **PASS** | **Fallback #1** (text + structured, independent 500 RPD) |
| **`gemma-4-31b-it`** | `200` | **3137 ms** | **0** *(was 507 / 14.98s)* | Bilingual EN/AR **PASS** (`thinkingLevel: MINIMAL`) | **High-RPD Text Tier** (14,400 RPD; `structured_output` gated until live probe passes) |
| **`gemini-3-flash-preview`** | `200` | 1466 ms | 0 | Bilingual EN/AR **PASS** | Low-RPD reserve (20 RPD) |
| **`gemini-3.6-flash`** | `200` | 4586 ms | 0 | Bilingual EN/AR **PASS** | Low-RPD reserve (20 RPD) |
| **`gemma-4-26b-a4b-it`** | `503` | — | — | Transient upstream capacity | Circuit-protected fallback only; `structured_output` disabled |
| **`gemini-3.8-flash`** | `503` | — | — | Transient upstream capacity | Reserve only (20 RPD) |
| **`gemini-4-hydrogen`** | `200` | — | 512 | **0 visible output** (starved at 512 cap) | Hardened: empty output rejected (`502/empty_visible_output`) + `maxOutputTokens=4096` |
| **`gemini-2.5-flash-lite`** | `404` | — | — | Unsupported on new `lookin-yt` project | Seeded `is_deprecated=True`; HTTP 404 now auto-deprecates & disables |
| **`gemini-decision-1`** | `400` *(fixed)* | — | — | Schema mismatch (root-caused & fixed below) | Fixed to official `questions` map (`noul` / `choice` + `instructions` + `criteria`) |
| **`gemini-embedding-2`** | `200` | — | — | **3072 dims**, related **`0.9512`**, unrelated **`0.6085`** | Active semantic search model (~24 KB JSON/vector, `content_hash` DB cache) |

---

## 7. Live Benchmark Hardening Implemented

1. **Capability-Aware & Quota-Aware Dynamic Routing (`backend/apps/intelligence/ai_router.py`)**:
   * Provisional primary **`gemini-3.5-flash-lite`** (`quality_score=0.92`) → Fallback #1 **`gemini-3.1-flash-lite`** (`quality_score=0.88`, independent 500 RPD) → **`gemma-4-31b-it`** (`quality_score=0.86`, 14,400 RPD, **text_generation only**; `structured_output` explicitly excluded until live VPS structured-JSON probe passes).
   * Added RPD headroom tiering (`rpd_remaining_local / rpd_effective_cap >= 0.20`) so when a primary model's independent free-tier pool drops below 20% headroom, traffic shifts automatically to healthy independent pools before hitting HTTP 429.
2. **Multi-Candidate Failover & Failure-Mode Hardening (`backend/apps/intelligence/ai_gateway.py`)**:
   * `invoke_ai` now fails over cleanly across up to the top **3** eligible verified models before falling back deterministically.
   * **Empty visible output** (e.g., `gemini-4-hydrogen` emitting thoughts only with 0 visible text) is detected and rejected as `502 / empty_visible_output`, failing over immediately to the next healthy candidate; reasoning models (`gemini-4-*`, `gemini-3.8-*`) now receive `maxOutputTokens=4096`.
   * **HTTP 404** (e.g., `gemini-2.5-flash-lite`) automatically marks `is_deprecated=True, is_enabled=False` in PostgreSQL and fails over to the next candidate.
   * **HTTP 429** trips the circuit breaker immediately (`force_open=True`) and fails over to the next candidate; **HTTP 503 / timeout / malformed JSON** record circuit failures and fail over; if all candidates fail, deterministic Lock-in Intelligence responds with zero error to the user.
3. **Decisions API HTTP 400 Root Cause & Fix (`ai_gateway.py`, `ai_features.py`, `bench/google_ai_vps_live_validation.py`)**:
   * **Root Cause**: Previous request sent `"questions"` as a JSON array with `"type": "yes_no"`, `"prompt"`, and `"options"`. Official `POST /v1beta/decisions` requires `"questions"` as a **JSON object map** keyed by `[A-Za-z0-9_-]{1,64}` using `"type": "noul"` (binary) or `"type": "choice"` with `"instructions"` and `"criteria": {option_key: description}`, and reports usage under `usage.total_input_tokens` (`total_output_tokens == 0`).
   * **Fix**: Implemented `_normalize_decision_questions()` in `ai_gateway.py`, updated `suggest_concept_mappings_with_decisions_api()` in `ai_features.py`, and updated section `[5/7]` of `bench/google_ai_vps_live_validation.py`.
4. **Embeddings Storage, Retrieval & DB-Level Caching (`ai_features.py`)**:
   * `index_content_embedding()` now checks PostgreSQL `ContentSemanticEmbedding` by `(target_type, target_id, content_hash, dimensions__gt=0)` before calling Google Embeddings API, preventing redundant re-embedding of unchanged curriculum sheets/concepts.
   * 3072-dim vector footprint is ~24 KB JSON per row (sustainable in PostgreSQL for Lock-in's curriculum catalog without introducing a vector DB).
5. **Expanded Standalone VPS Benchmark Script (`bench/google_ai_vps_live_validation.py`)**:
   * Now tests: `[1/7]` live discovery, `[2/7]` all candidate models with `MINIMAL`/`LOW` thinkingConfig, `[3/7]` **3-fixture bilingual (EN + AR) medical/dental scientific accuracy suite** (Amelogenesis/Enamel, Dental Pulp A-delta vs C-fibers, Periodontal Ligament/Sharpey's fibers), `[4/7]` **Structured JSON compatibility probe including Gemma 4 31B gate**, `[5/7]` **fixed official Decisions API `questions` map**, `[6/7]` **Embeddings Top-1/Top-2 retrieval accuracy + 3072-dim byte footprint + duplicate cache check**, and `[7/7]` 404 fallback probe (`--max-requests 45`, `$0.00`).

---

## 8. Executed Regression Validation Results

* **Ruff Lint**: `All checks passed!` across `backend/apps/intelligence/` and `bench/google_ai_vps_live_validation.py`.
* **Staging Compose & Control Script Validation**:
  * `bash -n scripts/staging/control.sh` → **PASS**
  * `compose.staging-google-ai.yaml` YAML validation → **PASS** (compatible with `scripts/staging/validate.py` `.runtime/staging/` secret-path rule)
* **PostgreSQL 18 Backend Regression Suite**:
  * `test_google_ai_integration.py` (**4/4 PASSED** — includes new test verifying multi-candidate 503 failover, empty-output failover, HTTP 404 auto-deprecation, Gemma 4 `structured_output` gate, RPD headroom routing, official Decisions API `questions` map payload, and 3072-dim `content_hash` embedding cache reuse).
  * `test_p0_integrity_and_safeguards.py` + Cloudflare `test_written_exam_ai_transport.py` (**18/18 PASSED** — confirms zero untracked external AI bypasses and 100% preservation of Cloudflare Written Questions 2.0).
* **Frontend Lint, Production Build & Playwright E2E**:
  * `pnpm run lint`: **0 errors, 0 warnings**.
  * `pnpm run build`: **PASSED** (Vite + PWA `dist/service-worker.js`, 216 precache entries).
  * Playwright Intelligence E2E (`intelligence-google-ai.spec.js`, `intelligence-p1.spec.js`, `intelligence-p2.spec.js`, `intelligence-full-platform.spec.js`): **11/11 PASSED (100%)**.
* **Branch Reconciliation (`origin/0.1.6`)**: Confirmed `origin/0.1.6` remains at `1380cc9989a49314cb4c84bbf81781c1615c58e7` (0 new diverged commits; not merged).

---

## 9. Secure Staging-Only Deployment & Rollback Plan

### 9.1 Host Secret Mounting (Container UID `10001:10001` & `validate.py` Compatible)
Because `backend/Dockerfile` runs as `USER 10001:10001` and `scripts/staging/validate.py` requires all Staging secrets under `./.runtime/staging/`, install the secret from `$HOME/.config/lockin-secrets/gemini_api_key` into `./.runtime/staging/gemini_api_key` with `0400` permissions owned by `10001:10001`:

```bash
# On the Lock-in VPS inside the repo directory:
mkdir -p .runtime/staging
sudo install -o 10001 -g 10001 -m 0400 \
  "$HOME/.config/lockin-secrets/gemini_api_key" \
  .runtime/staging/gemini_api_key
```

`scripts/staging/control.sh` automatically appends `-f compose.staging-google-ai.yaml` whenever `.runtime/staging/gemini_api_key` is non-empty (matching `written_ai_api_token`) and mounts `/run/secrets/gemini_api_key` with `GEMINI_API_KEY_FILE=/run/secrets/gemini_api_key` and `GOOGLE_AI_PROJECT_ID=lookin-yt` into `backend`, `intelligence-scheduler`, and `operations-scheduler`.

### 9.2 Exact Staging Deployment Steps (Zero Production Impact)
1. **Re-run the updated VPS live benchmark** (verifies fixed Decisions API HTTP 200, Gemma 4 structured-JSON gate, 3-fixture scientific suite, and Embeddings retrieval/storage):
   ```bash
   python3 bench/google_ai_vps_live_validation.py \
     --key-file "$HOME/.config/lockin-secrets/gemini_api_key" \
     --max-requests 45
   ```
2. **Validate & start Staging** (all 5 Google AI flags remain **`False`** by default):
   ```bash
   ./scripts/staging/control.sh validate
   ./scripts/staging/control.sh up
   ```
3. **Verify Staging Admin 3.0 AI Management Console**:
   * Open Admin 3.0 → AI Management, verify `lookin-yt` shows `Configured` (masked key hint only), `$0.00` spend, and Cloudflare Written Questions operational.
   * Click **Run Model Discovery** (`POST /api/v1/operations/admin/ai/discover`) to populate `free_tier_verified=True` from live `/v1beta/models`.
   * Keep student-facing flags (`google_ai_starmo`, `google_ai_generation`) **OFF** until 18+/EEA Free Tier compliance sign-off is completed by the owner.

### 9.3 Exact Instant Rollback Plan
* **Level 1 (Instant, <1s, zero restart)**: Click **Emergency Kill Switch** in Admin 3.0 AI Management (`POST /api/v1/operations/admin/ai/emergency-kill-switch`) — atomically disables all 5 Google AI feature flags and all Google AI models in PostgreSQL; all features immediately serve deterministic Lock-in Intelligence.
* **Level 2 (Secret removal)**: `rm -f .runtime/staging/gemini_api_key && ./scripts/staging/control.sh up` — Staging starts cleanly without `compose.staging-google-ai.yaml`, and Cloudflare Written Questions remains unaffected.
* **Level 3 (Git rollback)**: Check out previous Staging commit (migration `0006_google_ai_gateway_and_artifacts` is 100% expand-only with zero destructive drops on existing tables).

### 9.4 Remaining Gates Before Student-Facing Activation
1. Owner execution of updated `bench/google_ai_vps_live_validation.py` on VPS to confirm `gemini-decision-1` HTTP `200`, Gemma 4 31B structured-JSON compatibility result, and 3-fixture scientific benchmark scores.
2. Owner compliance sign-off on Google Gemini API Unpaid (Free Tier) 18+ age restriction and EEA/UK/Switzerland regional policy before enabling student-facing flags (`google_ai_starmo`, `google_ai_generation`).

---

**Final Status:** `LIVE_BENCHMARK_HARDENING_COMPLETE — STAGING READY (FLAGS DEFAULT OFF, $0.00 COST)`


