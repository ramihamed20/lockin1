# Lock-in 0.1.7 — Educational Intelligence & Algorithm Review

- **Scope:** Mathematical, algorithmic, and pedagogical audit of `review`, `study_plans`, `intelligence`, `questions`, `assessments`, `progress`, `streaks`, `rankings`, and `biweekly`.
- **Methodology:** Direct source inspection + reproducible Python 3.12 simulations (never assuming correctness from passing unit tests).

---

## 1. Critical Algorithmic Bugs (P0)

### 1.1 Spaced Repetition Black Hole (`ReviewItem.State.HIDDEN`)
- **Locations:** `backend/apps/review/services.py:287-299`, `backend/apps/review/selectors.py:55-62, 110-120`, `backend/apps/review/planning.py:55`, `backend/apps/study_plans/curriculum_sources_v3.py:49-54`.
- **Current Formula:** On a correct Review Bank answer, `answer_review_item` sets `item.state = ReviewItem.State.HIDDEN` and `item.next_review_at = answered_at + MASTERY_INTERVAL_DAYS[mastery_level]` (`{0: 0, 1: 7, 2: 14, 3: 30, 4: 90}`).
- **Defect:** `due_review_count()`, `daily_review_items()`, `planning.py`, and Study Plan v3 (`curriculum_sources_v3.py`) all filter strictly on `state=ReviewItem.State.ACTIVE`. No scheduled job ever transitions `HIDDEN -> ACTIVE` when `next_review_at <= now`. Consequently, solved mistakes **never resurface** in Daily Review or Study Plans (only Weekly Recall queries `HIDDEN`).
- **Additional Flaws in `review`:**
  - `horizon_review_interval_days` (`review/policy.py:45-62`, $\min(\text{base}[L], \max(1, \lfloor 0.45 d_{\text{exam}} \rfloor), d_{\text{exam}} - 1)$) is **dead code** (never called by `answer_review_item`).
  - `confidence="unsure"` (`review/services.py:287-299`) is recorded in `ReviewAnswerLog` but ignored when computing `mastery_level` and `next_review_at`.
  - Weekly Recall (`review/services.py:379-392`, `policy.py:99-133`) concatenates `[*due, *supplement]` and sorts the entire list by `review_priority`, letting non-due items beat overdue items and prematurely advancing `mastery_level` on early recalls.
- **Proposed Fix (Requires Owner Product Approval):** Update due/daily/study-plan selectors to query `Q(state=ACTIVE) | Q(state=HIDDEN, next_review_at__lte=now)`, preserve due-before-supplement ordering in Weekly Recall, and honor `confidence="unsure"` by halving interval growth.

### 1.2 Recovery Bundles Attach Unrelated Subjects' `ReviewItem`s (FIXED in PR #205)
- **Location:** `backend/apps/intelligence/bundles.py:517-539`.
- **Defect:** Queried `ReviewItem.objects.filter(user=locked_user, state=ACTIVE).order_by("next_review_at")[:2]` with **no subject or concept filter**, then labeled them `f"Spaced recall review ({concept.title_en})"`. A student remediating Cardiac Physiology received Anatomy or Pharmacology review items mislabeled as Cardiac Physiology.
- **Fix Implemented (PR #205):** Scoped `ReviewItem` lookup to the concept's anchored `qv_ids` / `question_id`s (falling back to `subject_key__iexact=concept.domain` only when unanchored; attaching 0 items if none match).

### 1.3 Study Plan v3 Date-Override Capacity Silently Zeroed Out (FIXED in PR #205)
- **Locations:** `backend/apps/study_plans/scheduler_v3.py:552-559`, `backend/apps/study_plans/workload_v3.py:280-287` vs `availability.py:8-13` & `frontend/src/studyPlan/model.js:121`.
- **Reproducible Simulation (Before vs After):**
  - Input: `weekdays=[0,1,2,3]` (Mon–Thu), `daily_minutes=90`, explicit Friday override `date_minutes={"2026-12-25": 120}`.
  - **Before (`993ddfd`):** `2026-12-25 -> 0 minutes` (because `day.weekday() not in wd` ran before `iso in dm`).
  - **After (PR #205):** `2026-12-25 -> 120 minutes` (matches frontend and `availability.py`).

### 1.4 Study Plan v3 Review-Share vs `min_slice_minutes` Deadlock (FIXED in PR #205)
- **Location:** `backend/apps/study_plans/scheduler_v3.py:217, 393-400, 427-436`.
- **Mathematical Cause:** When `daily_review_share_pct = 20` and `min_slice_minutes = 15`, any day with `free_cap < 75` minutes yields `review_cap_limit = round(free * 0.20) < 15`. The loop skips every day where `take < min_slice_minutes` until deadline day, dropping or deadline-dumping review work despite hundreds of free minutes.
- **Reproducible Simulation (Before vs After):**
  - Input: 5 days × 60 min/day (300 free min), one 45m `review_due` task, `daily_review_share_pct=20`, `min_slice_minutes=15`.
  - **Before (`993ddfd`):** `assignments = []`, `unscheduled = [('rev-1', 45, 'insufficient_capacity_before_deadline')]`.
  - **After (PR #205):** `45` minutes scheduled cleanly across 3 days (`15m/day`), `unscheduled = []`.

---

## 2. Mathematical & Modeling Flaws (P1)

### 2.1 Four Disconnected Spaced-Repetition Engines -> Unify on FSRS-5
Lock-in currently maintains **four** incompatible scheduling implementations:
1. `progress/services.py:213-279` — Orphaned SM-2 (`1 -> 6 -> round(I * EF)`, `EF ∈ [1.3, 3.0]`) with **zero production callers**.
2. `review/policy.py:45-83` — Exam-horizon compressor (`0.45 * d_exam`), **never called**.
3. `review/services.py:287-309` — Fixed mastery ladder (`0 / 7 / 14 / 30 / 90` days) with the `HIDDEN` black hole.
4. `intelligence/memory_model.py:24, 233-235` — Concept review ladder (`1 / 3 / 7 / 14 / 30` days).

**Research Comparison & Recommendation (FSRS-5 vs SM-2 / Fixed Ladders):**
- Published benchmarks on >700M Anki reviews show **FSRS-4.5/5** reduces RMSE of recall probability prediction by ~20–30% over SM-2 and achieves the same retention with ~15–25% fewer reviews.
- **Lightweight FSRS-5 fit for Lock-in:** Requires only 3 floats per `(user, item/concept)` — **Stability $S$** (days for retrievability to drop from 100% to 90%), **Difficulty $D \in [1, 10]$**, and `last_reviewed_at` — plus pure-Python arithmetic (`O(1)` time, zero ML infra, zero extra cost):
  $$R(t, S) = \left(1 + \frac{19}{81} \cdot \frac{t}{S}\right)^{-0.5}$$
  with exam-horizon clamping $I = \min\big(\text{round}(S_{\text{next}}), \max(1, \lfloor 0.45 \cdot d_{\text{exam}} \rfloor)\big)$ when an exam date is set in Study Plan v3.
- **NOT NEEDED:** Full 2PL/3PL IRT or Deep Knowledge Tracing (DKT) neural networks — data volume per medical cohort does not justify neural parameter estimation, and FSRS-5 delivers 90%+ of the pedagogical gain deterministically.

### 2.2 Beta Decay Toward 0.50 Causes Phantom Mastery Gain From Inactivity
- **Location:** `backend/apps/intelligence/memory_model.py:162-220`.
- **Current Formula:** $\alpha_t = 1 + (\alpha - 1) e^{-\ln(2) \Delta t / h}$, $\beta_t = 1 + (\beta - 1) e^{-\ln(2) \Delta t / h}$, posterior mean $\mu_t = \alpha_t / (\alpha_t + \beta_t)$.
- **Simulation Proof:** A struggling student with $\alpha = 2, \beta = 8$ ($\mu_0 = 0.200$) who does **zero study for 30 days** ($h = 14\text{d}$) rises to $\mu_{30} = 0.322$ (`+12.2%` phantom mastery!). Furthermore, `status = "needs_verification"` (`L207`) is unreachable on new objective events because `last_assessed_at` updates to `now` before the staleness check.
- **Proposed Fix:** Keep skill estimate $\hat{\theta} = \alpha / (\alpha + \beta)$ separate from memory retrievability $R(t, S)$ (which strictly decays toward `0` over time). Effective readiness = $\hat{\theta} \cdot R(t, S)$.

### 2.3 Inflated Readiness Score & Hardcoded `schedule_risk`
- **Location:** `backend/apps/study_plans/mastery_v3.py:167-176, 355-374`.
- **Defects:**
  1. `schedule_risk` (`L366`) is hardcoded to `compute_schedule_risk(0.80 if has_rescue else 1.10)` — it ignores actual remaining workload vs remaining capacity!
  2. `compute_readiness_score` (`L169, L356-357`) falls back to `mastery_pct = 50.0` when unassessed and `review_health_pct = 100.0` when `total_rev == 0`. Simulation: **0% coverage + 0 questions answered -> `47.5%` readiness**; 50% passive reading + 0 questions answered -> **`65.0%` readiness**!
  3. `determine_sheet_state` (`L371`) marks an entire **subject** `MASTERED` if `bool(passed_active_sheets)` is true (even if only 1 of 12 sheets passed Active Study).
- **Proposed Fix:** Compute true `schedule_ratio = remaining_capacity / max(1, remaining_workload)`; default unassessed `mastery_pct = 0.0` (or weight-redistribute with explicit "unassessed" confidence badge); require all scheduled sheets in the subject to pass before subject-level `MASTERED`.

### 2.4 Written Grading Edge Cases & Negation Windowing
- **Locations:** `backend/apps/questions/written_exam_grading.py:63-69` (FIXED in PR #205), `backend/apps/questions/written_grading.py:14, 58-59, 205` (PII guard FIXED in PR #205).
- **Remaining P1:** `written_grading.py:14, 58-59` applies a blanket `NEGATION` regex across the entire answer/sentence. Valid medical explanations like *"Unlike Type 1, Type 2 diabetes does **not** require insulin initially and is characterized by insulin resistance"* get falsely rejected when `"not"` appears anywhere in the sentence.
- **Proposed Fix:** Scope negation detection to a **±3 token window** preceding the matched rubric phrase (excluding contrast clauses like `"unlike"`, `"rather than"`, `"not only"`), and validate with a bilingual medical test corpus.

### 2.5 Other Verified P1/P2 Algorithmic Defects
- **Active Study 3-failure remediation cap bypass (`remediation_v3.py:40-44`):** `canonical_key` embeds `p{page_start}-{page_end}`, so shifting weak pages resets `consecutive_failures` to 1. Key by `(user, sheet_id, kind)` instead.
- **Decision Engine bugs (`decision_engine.py:374, 1052-1061, 1160-1169, 1549`):** `valid_evidences[:50]` truncates `prior_item_keys` (breaking unseen-item verification); Stage 2 (>7d) has no expiry timeout; `1.0 - float(r.baseline_score or 0.5)` treats legitimate `0.0` baseline as `0.5`, halving measured strategy gain.
- **Bayesian speed Jensen's bias (`workload_v3.py:126-148`):** Shrink speed multipliers in log-space ($\exp(\text{shrunk}(\ln r))$) instead of arithmetic mean of ratios.
- **Streaks `grace_days` read/write mismatch (`streaks/selectors.py:25-29` vs `services.py:46-63`):** Read path honors `grace_days`; write path ignores `grace_days` & `freeze_tokens` and scans non-distinct `StreakActivity` rows.
- **Rankings snapshot scope leak & TZ mismatch (`rankings/services.py:45-55, 108-113` vs `live.py:15-30, 72`):** Snapshot ignores `definition.scope` (mixing cohorts) and uses UTC month bounds while live ranking uses `Africa/Tripoli` and materializes `list(scores)` in Python.
- **Deterministic identical question order (`question_sampler_v3.py:116-123`):** All students receive identical question order; seed deterministic Fisher-Yates shuffle with `sha256(f"{user_id}:{sheet_id}:{attempt_seed}")`.
- **Biweekly report (`biweekly/services.py:28, 187-191, 201-214`):** Reads live mutable `ReviewItem.state` for historical periods and mixes UTC + `Africa/Tripoli` dates for `active_days`.
