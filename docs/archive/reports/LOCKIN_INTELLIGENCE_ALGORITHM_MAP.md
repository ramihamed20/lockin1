# Lock-in Intelligence — Complete Algorithm, Formula & Policy Map

- **Branch:** `0.1.6`
- **Baseline Commit:** `7297c56`
- **Rule:** Every formula, constant, weight, threshold, and policy below is extracted verbatim from the repository source code. Zero invented or assumed formulas.

---

## 1. Master Index of Discovered Algorithms & Calculations (18 Total)

| # | Algorithm / Calculation | Engine / App | Source File & Function | Status | Checklist IDs |
|---:|---|---|---|---|---|
| 1 | `beta_v1` 4-Dimension Mastery Posterior | Intelligence Core | `backend/apps/intelligence/memory_model.py:compute_concept_state` | `IMPLEMENTED` | `LI-0113`–`LI-0132` |
| 2 | `beta_v1` Confidence Score | Intelligence Core | `backend/apps/intelligence/memory_model.py:compute_concept_state` | `IMPLEMENTED` | `LI-0122`–`LI-0125`, `LI-0149` |
| 3 | Exponential Forgetting Decay (`tau=45d / 21d`) & 30d Staleness | Intelligence Core | `backend/apps/intelligence/memory_model.py:BetaV1Config` | `IMPLEMENTED` (lazy; no periodic sweeper) | `LI-0147`–`LI-0160`, `LI-0458` |
| 4 | Deterministic Spaced Review Ladder `(1, 3, 7, 14, 30)` | Intelligence Core | `backend/apps/intelligence/memory_model.py:REVIEW_SPACING_DAYS` | `IMPLEMENTED` | `LI-0151` |
| 5 | Outbox Attempt Weighting & 24h Same-Item Repeat Decay | Intelligence Core | `backend/apps/intelligence/outbox.py` | `IMPLEMENTED` | `LI-0047`–`LI-0068` |
| 6 | Outbox Exponential Backoff & Dead-Letter Policy | Intelligence Core | `backend/apps/intelligence/outbox.py` | `IMPLEMENTED` | `LI-0447`–`LI-0448`, `LI-0463`–`LI-0464` |
| 7 | Decision Engine Priority Scoring Formula | Intelligence P2 | `backend/apps/intelligence/decision_engine.py:evaluate_concept_for_user` | `IMPLEMENTED` | `LI-0161`–`LI-0180` |
| 8 | Exam Urgency Step Function & Daily Budget Constraint | Intelligence P2 | `backend/apps/intelligence/decision_engine.py` | `IMPLEMENTED` | `LI-0163`, `LI-0245`–`LI-0256`, `LI-0276` |
| 9 | Weakness & Misconception Detection (14d Error Window + Prereq DFS) | Intelligence P2 | `backend/apps/intelligence/decision_engine.py` | `IMPLEMENTED` | `LI-0133`–`LI-0146` |
| 10 | Two-Stage Unseen Remediation Verification & Auto-Escalation | Intelligence P2 | `backend/apps/intelligence/decision_engine.py` | `IMPLEMENTED` | `LI-0199`–`LI-0214` |
| 11 | Non-VARK Adaptive Strategy Profile Estimator | Intelligence P2 | `backend/apps/intelligence/decision_engine.py:compute_adaptive_strategy_profile` | `PARTIALLY IMPLEMENTED` (computed, never consumed downstream) | `LI-0233`–`LI-0244`, `LI-0393` |
| 12 | Deterministic PersonalBundle Assembly & Time-Budget Sizing | Intelligence P2 | `backend/apps/intelligence/bundles.py:assemble_personal_bundle` | `PARTIALLY IMPLEMENTED` (unseen MCQ key & review concept bugs) | `LI-0215`–`LI-0232` |
| 13 | Proactive Nudge Eligibility, Quiet Hours & Daily Cap Policy | Intelligence P2 (Starmo) | `backend/apps/intelligence/starmo.py:evaluate_proactive_nudge` | `PARTIALLY IMPLEMENTED` (snooze & same-day dedup gaps) | `LI-0301`–`LI-0314` |
| 14 | Unified AI Gateway Circuit Breaker, Quota Reserve & Failover | Intelligence AI | `backend/apps/intelligence/ai_gateway.py`, `ai_router.py`, `ai_quota.py` | `IMPLEMENTED` (`GOOGLE_AI_STUDENT_APPROVED=False`) | `LI-0331`–`LI-0341` |
| 15 | Hybrid Semantic + Lexical Smart Search (`0.75*cos + 0.25*lex`) | Intelligence AI | `backend/apps/intelligence/ai_features.py:smart_search` | `PARTIALLY IMPLEMENTED` (no prod indexer, no UI) | `LI-0343`–`LI-0344`, `LI-0453` |
| 16 | Study Plan V3 Subject Mastery & Exam Readiness (`mastery_v3.py`) | Study Plans V3 (Parallel) | `backend/apps/study_plans/mastery_v3.py` | `IMPLEMENTED` (decoupled from `LearnerConceptState`) | `LI-0245`–`LI-0256`, `LI-0268`, `LI-0270` |
| 17 | Study Plan V3 Bayesian Learning Speed & Shrinkage Workload (`workload_v3.py`) | Study Plans V3 (Parallel) | `backend/apps/study_plans/workload_v3.py` | `IMPLEMENTED` (decoupled from `LearnerMemoryProfile`) | `LI-0269`, `LI-0445` |
| 18 | Written Exam AI Neuron Budgeting & Uncertainty Gate (`<0.80`) | Questions (Parallel) | `backend/apps/questions/written_ai.py`, `written_ai_budget.py` | `IMPLEMENTED` | `LI-0347`, `LI-0366` |

---

## 2. Detailed Formulas, Constants & Thresholds

### 2.1 `beta_v1` 4-Dimension Mastery Posterior (`backend/apps/intelligence/memory_model.py`)

Configurable via `SystemConfiguration` key `intelligence_beta_v1_config` (loaded defensively by `flags.py:get_active_beta_v1_config`).

- **Prior:** $\alpha_0 = 1.0$, $\beta_0 = 1.0$ (`Beta(1, 1)` uniform prior).
- **Dimensions:** `understanding`, `application`, `retention`, `recall`.
- **Decay time constants ($\tau$):**
  - `understanding`: `45.0` days
  - `application`: `45.0` days
  - `retention`: `21.0` days
  - `recall`: `21.0` days
- **Difficulty multipliers:**
  - `easy`: `0.85`
  - `medium`: `1.00`
  - `hard`: `1.25`
- **Item-type multipliers:**
  - `true_false`: `0.70`
  - `single_choice`: `1.00`
  - `multiple_select`: `1.15`
  - `written_rubric`: `1.35`
- **Effective evidence weight for evidence $e$ aged $\Delta t$ days:**
  $$w_{\text{eff}}(e) = e.\text{weight} \times m_{\text{diff}}(e) \times m_{\text{item}}(e) \times \exp\!\left(-\frac{\Delta t}{\tau_{\text{dim}}}\right)$$
  (where exposure/self-reported events have $e.\text{weight} = 0.0$ and therefore contribute `0` to $\alpha$ and $\beta$).
- **Posterior accumulation per dimension $d$:**
  $$\alpha_d = 1.0 + \sum_{e \in E_d} w_{\text{eff}}(e) \cdot e.\text{outcome}, \qquad \beta_d = 1.0 + \sum_{e \in E_d} w_{\text{eff}}(e) \cdot (1 - e.\text{outcome})$$
- **Dimension score:**
  $$\text{score}_d = \begin{cases} \text{NULL} & \text{if } \sum_{e \in E_d} w_{\text{eff}}(e) = 0 \text{ (unassessed — NEVER 0.0)} \\ \operatorname{round}\!\left(\frac{\alpha_d}{\alpha_d + \beta_d},\, 4\right) & \text{otherwise} \end{cases}$$

### 2.2 `beta_v1` Confidence Score & Concept Status Classification (`memory_model.py`)

Let $W = \sum_e w_{\text{eff}}(e)$ be total effective non-exposure weight, $I$ be distinct `item_key` count, $S$ be distinct session count, and $t_{\text{last}}$ be days since `last_assessed_at`.

$$\text{confidence} = \operatorname{round}\!\left(\operatorname{clamp}_{[0,1]}\!\left(\min\!\left(1,\, \frac{\ln(1 + W)}{\ln(1 + 8)}\right) \cdot \left(0.45 \cdot \min\!\left(1, \frac{I}{4}\right) + 0.35 \cdot \min\!\left(1, \frac{S}{3}\right) + 0.20 \cdot \exp\!\left(-\frac{t_{\text{last}}}{45}\right)\right)\right),\, 3\right)$$

- **Thresholds:**
  - `min_evidence_count = 4`
  - `min_distinct_items = 3`
  - `verification_gap_days = 30.0` (distinct from `21.0`-day retention $\tau$)
  - `good_evidence`: overall/target mastery $\ge 0.78$ AND `confidence >= 0.60` AND `distinct_sessions >= 2`
  - `needs_practice`: mastery $< 0.58$ (with sufficient evidence)
  - `needs_verification`: `days_since_last_assessed > 30.0`
  - `insufficient_evidence`: below `min_evidence_count=4` or `min_distinct_items=3`
  - `unassessed`: zero scored evidence (all dimension scores `NULL`)

### 2.3 Deterministic Spaced Review Ladder (`memory_model.py:24`)

- `REVIEW_SPACING_DAYS = (1, 3, 7, 14, 30)`
- Counts consecutive independent passing events (`outcome >= 0.75`) on distinct `item_key`s from most recent backward:
  - 0 passes → `1` day
  - 1 pass → `3` days
  - 2 passes → `7` days
  - 3 passes → `14` days
  - $\ge 4$ passes → `30` days
- `next_review_at = last_assessed_at + timedelta(days=review_interval_days)`.
- Note: Fixed deterministic ladder; does **not** use SM-2 or FSRS per-item ease factors.

### 2.4 Outbox Evidence Weighting & 24-Hour Repeat Decay (`backend/apps/intelligence/outbox.py`)

| Evidence / Source Type | Base Weight | Dimension Target |
|---|---:|---|
| Passive exposure (`reading_progress`, self-reported, `plan_task_completed`, etc.) | `0.0` | Exposure only (zero mastery impact) |
| Independent MCQ (`question_answered`, no hint, not retry) | `1.00` | `understanding` (or `application` if clinical/application) |
| MCQ with hint or retry (`question_retried` / hint used) | `0.25` | Same as base |
| Review Bank recall (`review_recalled`) | `1.20` | `recall` (if `weekly_recall`/`recall`/`delayed_recall`) else `retention` |
| Written rubric grade (`grade_finalized`) | `1.00` (`1.10` if `high_confidence_rubric`) | `understanding` / `application` |
| Hard question (`hard`) | `1.00` | Scaled by `difficulty_mult=1.25` in `beta_v1` |
| Clinical application (`clinical_application`) | `1.25` | `application` |

- **24-hour same-item repeat decay:**
  - `0` prior scored attempts on same `item_key` in last 24h → `base_weight`
  - `1` prior scored attempt in last 24h → `min(base_weight, 0.25)`
  - `>= 2` prior scored attempts in last 24h → `0.0` (blocks grinding/spamming same question)
- **Anchor relevance scaling:**
  $$w_{\text{stored}} = w_{\text{after\_repeat}} \times \text{anchor.relevance\_weight}$$
- **Outbox retry backoff & lease:**
  - Backoff seconds: $\min(300,\, 5 \times 2^{\text{attempt} - 1})$ → `5s, 10s, 20s, 40s`
  - `max_attempts = 5` → transitions to `DEAD_LETTER`
  - Worker claim lease: `60` seconds (`SELECT FOR UPDATE SKIP LOCKED`)
  - Scheduler defaults: interval `10s`, `batch_size=250`, `time_budget=3.5s`, `max_batches=4`, `per_user_cap=25`

### 2.5 Decision Engine Priority, Urgency, Hypotheses & Verification (`decision_engine.py`, `models.py`)

Versioned via `DecisionPolicyVersion` (single active published row). Default policy parameters:

- **Priority score formula:**
  $$\text{priority} = 0.35 \cdot \text{need} + 0.25 \cdot \text{exam\_urgency} + 0.20 \cdot \text{expected\_value} + 0.10 \cdot \text{confidence} + 0.10 \cdot \text{prereq\_value}$$
- **Exam urgency step function (days to nearest mapped Study Plan exam):**
  - $\le 3$ days → `1.00`
  - $\le 7$ days → `0.85`
  - $\le 14$ days → `0.65`
  - $\le 30$ days → `0.40`
  - $> 30$ days → `0.20`
  - No exam date → `0.15`
- **Daily budget constraint:** Active Study Plan `daily_minutes <= 35` sets `limited_time = True`.
- **Mastery & Staleness thresholds:**
  - `weak_threshold = 0.55`
  - `strong_threshold = 0.80`
  - `stale_days_threshold = 30`
  - `prereq_max_depth = 2` (acyclic `ConceptRelation` DFS)
- **14-day repeated-error misconception window:**
  - Low-priority pattern: $\ge 2$ errors across $\ge 2$ distinct items → priority scale `0.72`
  - High-priority pattern: $\ge 3$ errors across $\ge 2$ sessions or $\ge 2$ sources → priority scale `1.00`
- **Cooldowns:**
  - Dismissal cooldown: `48` hours
  - Intervention creation cooldown: `48` hours
- **Two-stage unseen remediation verification:**
  - **Stage 1 (immediate post-remediation):** Unseen item score $\ge 0.70$ advances to awaiting delayed check.
  - **Stage 2 (delayed retention window):** Unseen item answered in `[72h, 168h]` (3–7 days) after Stage 1:
    - score $\ge 0.70$ → `VERIFIED`
    - score $< 0.50$ → `FAILED_REMEDIATION`
- **Auto content-quality escalation:**
  - $\ge 2$ `FAILED_REMEDIATION` outcomes on the same concept/item triggers `ContentQualityFlag` creation + `ESCALATE_CONTENT_QUALITY` decision.

### 2.6 Non-VARK Adaptive Strategy Profile (`decision_engine.py:compute_adaptive_strategy_profile`)

- Explicitly **rejects VARK** learning-style labels.
- Requires `>= 4` non-exposure `StrategyOutcomeRecord` rows with `delay_hours >= 24`.
- **Adjusted effectiveness score per record:**
  $$\text{adj} = \frac{\text{gain}}{\max(0.25,\, 1 - \text{baseline})} \times m_{\text{diff}} \times \left(0.5 + 0.5 \cdot \min\!\left(1.5,\, \frac{15}{\operatorname{clamp}(\text{duration\_min},\, 5,\, 60)}\right)\right)$$
- **Bounded strategy shift:** clamped to `[-0.25, +0.25]` (+ optional `±0.05` explicit student preference nudge).
- **Current status:** Implemented and exposed at `GET /api/v1/intelligence/strategy`, but **never consumed** by `DecisionEngine` or `PersonalBundle` assembly, and only 2 of 8 strategy activity types auto-record `StrategyOutcomeRecord`.

### 2.7 Proactive Nudge Policy (`backend/apps/intelligence/starmo.py`)

| Guidance Mode | Daily Cap (Africa/Tripoli day) | Min Priority Threshold | Feature Flag Gate |
|---|---:|---:|---|
| `quiet` | `0` | `1.01` (impossible) | None |
| `balanced` (default) | `2` | `0.72` | `smart_recovery_v1` |
| `proactive` | `4` | `0.45` | `starmo_proactive` (falls back to `balanced` if OFF) |

- **Distraction-free surfaces (always suppressed):** `{"quiz", "video", "exam", "focus_lockin"}`.
- **Quiet hours:** Reads `StudyReminder` quiet hours in `Africa/Tripoli` local clock.
- **Context packet hard cap:** `<= 800` estimated tokens (`len(chars) / 4 <= 800`).

### 2.8 Unified AI Gateway Routing, Quota & Hybrid Search (`ai_gateway.py`, `ai_quota.py`, `ai_features.py`)

- **Transport bounds:** `128 KB` max wire payload, `25s` timeout, max `1` retry on HTTP `503`/`504`, `0` retries on `429`/`4xx`/`502`, top-`3` candidate failover.
- **Circuit breaker:** Trips `OPEN` at `3` consecutive failures or HTTP `429`; `90s` cooldown; `QUARANTINED` requires explicit Admin probe; HTTP `404` auto-deprecates model.
- **Quota ledger (`AIQuotaLedger`):** `15%` safety reserve (`effective_limit = floor(0.85 * raw_limit)`); enforces UTC minute RPM & TPM, Pacific (`America/Los_Angeles`) RPD, shared pool, and `Africa/Tripoli` per-user daily cap (`20/day`).
- **Response cache (`AIResponseCache`):** SHA-256 key, default TTL `3600s`.
- **Hybrid Smart Search (`ai_features.py:smart_search`):**
  $$\text{hybrid\_score} = 0.75 \cdot \cos(\vec{q}, \vec{d}) + 0.25 \cdot \text{lexical\_overlap}(q, d)$$
  Filtered to `hybrid_score > 0.15` over top `500` authorized `ContentSemanticEmbedding` rows.

### 2.9 Parallel Study Plan V3 Algorithms (`study_plans/mastery_v3.py`, `workload_v3.py`)

Operate **independently** of `backend/apps/intelligence`:

- **Mastery V3 (`mastery_v3.py`):**
  - Prior: `Beta(2.5, 2.5)`
  - Decay: $\exp(-\text{age\_days} / 30)$
  - Insufficient evidence threshold: `< 10` samples
- **Exam Readiness V3 (`mastery_v3.py`):**
  $$\text{readiness} = 0.35 \cdot \text{coverage} + 0.40 \cdot \text{mastery} + 0.15 \cdot \text{pacing/consistency} + 0.10 \cdot \text{review/exam}$$
  - Risk ratio thresholds: `1.05` / `0.90` / `0.70`
- **Workload & Learning Speed V3 (`workload_v3.py`):**
  - Hierarchical shrinkage $\Delta_H$ for sheet/page duration estimates.
  - Bayesian personal study speed multiplier $u$.
  - Cohort k-anonymity gate: requires `N >= 20` distinct students before applying cohort priors.
- **Auto-rebalancing policy (`study_plans/models.py`, migration `0024_auto_replan_12h`):**
  - `AUTO_REPLAN_INTERVAL_HOURS = 12` (`AUTO_12H`).

### 2.10 Parallel Written Exam AI Budgeting (`questions/written_ai.py`, `written_ai_budget.py`)

- **Neuron ceiling:** `9,000` neurons daily budget reservation.
- **Confidence escalation gate:** AI rubric confidence `< 0.80` forces status `uncertain` for human grading.
- **Site daily limit drift (discovered defect):** `300` in `backend/config/settings/base.py` vs `100` in `compose.production.yaml`.

---

## 3. Unsupported / Missing Algorithms Honestly Documented

1. **No periodic mastery-decay sweeper:** `beta_v1` decay and 30-day `needs_verification` are mathematically defined, but no background job enqueues inactive `>30d` concepts into `DirtyConceptQueue` (`LI-0155`, `LI-0458`).
2. **No SM-2 / FSRS ease-factor spacing:** Uses fixed `(1, 3, 7, 14, 30)` pass ladder (`LI-0151`).
3. **No mid-session adaptive difficulty / IRT (Item Response Theory):** No dynamic item-difficulty adaptation or adaptive Smart Session re-sequencing exists (`LI-0233`–`LI-0244`, `LI-0373`–`LI-0375`).
4. **No automated guessing-time detector:** No response-latency anomaly filter separates fast random guessing from thoughtful answers (`LI-0057`).
5. **No unified cross-engine mastery reconciliation:** `LearnerConceptState` (`beta_v1`) and Study Plan V3 (`mastery_v3.py`) compute separate scores with different priors (`Beta(1,1)` vs `Beta(2.5,2.5)`) and different sample thresholds (`4` vs `10`) (`LI-0268`).
