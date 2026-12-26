# Lock-in 0.1.7 — Algorithm Validation Report

- **Target Branch:** `0.1.7` (`0cff4eb`, post-PR #205/#206/#207/#208/#209/#212/#214 merge; PRs #210/#211/#213 in CI with 0 failures)
- **Classification Standard:** `VERIFIED PASS` | `FIXED AND VERIFIED` | `FEATURE FLAGGED — NOT ACTIVATED` | `PARTIALLY VERIFIED` | `REQUIRES OWNER ACTION`

---

## 1. FSRS-5 Mathematical Reference Validation (`backend/apps/review/scheduling_v2.py`, PR #210)

- **Status:** `FIXED AND VERIFIED` (engine & vectors) / `FEATURE FLAGGED — NOT ACTIVATED` (`REVIEW_SCHEDULER_VERSION=legacy_v1`)
- **Reference Specification:** `open-spaced-repetition/fsrs4anki` FSRS-5 (19 default weights `w[0..18]`, `FSRS5_PARAMETER_VERSION="fsrs5_default_v1"`, `DECAY=-0.5`, `FACTOR=19/81`).
- **Defects Caught & Fixed During Independent Audit:**
  1. Missing FSRS-5 same-day stability formula $S' = S \cdot e^{w_{17}(G - 3 + w_{18})}$ when `elapsed_days < 1.0`. **Fixed** in `scheduling_v2.py` (`896c8ab`).
  2. Missing post-lapse upper-bound clamp $\min(S'_f, S)$ allowing a lapse on very small $S$ to increase stability. **Fixed** in `scheduling_v2.py` (`896c8ab`).
  3. Pedagogical rating policy was coupled inside `ReviewOutcome`. **Decoupled** into versioned `LockinPedagogicalRatingPolicy` (`lockin_pedagogical_v1`) + pure `Fsrs5Engine.schedule_rating(state, rating)` (`22a44ae`).
- **Verified Independent Reference Test Vectors (`test_srs_fsrs5_shadow.py`, 6/6 PASS):**
  - Exact forgetting-curve identity: $R(10.0, 10.0) = 0.900000$ (`< 1e-6` error).
  - Initial stabilities match published weights: $S_0(1)=0.4026$, $S_0(2)=1.1839$, $S_0(3)=3.1730$, $S_0(4)=15.6911$.
  - Initial difficulty: $D_0(1) = w_4 = 7.1949$ and strictly monotonic $D_0(1) > D_0(2) > D_0(3) > D_0(4)$.
  - Multi-step recall growth (`Good -> +3d Good -> +10d Good`): strictly increasing stability.
  - Same-day review (`+2h Good` after `Again`): strictly increases stability via `w17`/`w18`.
  - Long-inactivity lapse (`+30d Again` from $S=0.45$): strictly clamped $S'_f \le 0.45$.

---

## 2. Legacy Scheduler Baseline Validation (`LegacyLadderEngine`)

- **Status:** `FIXED AND VERIFIED`
- **Defect Caught:** Initial `LegacyLadderEngine` incremented `mastery_level` on every correct answer, diverging from `backend/apps/review/services.py:288-291` where `REVIEW_BANK` sets `max(1, level)` (7 days) while `WEEKLY_RECALL` sets `min(4, max(1, level) + 1)`.
- **Correction (`22a44ae`):** `LegacyLadderEngine.schedule()` now branches identically on `outcome.context` (`review_bank` vs `weekly_recall`), verified by `test_legacy_ladder_engine_matches_production_review_bank_vs_weekly_recall`.

---

## 3. Pedagogical Rating Policy (`LockinPedagogicalRatingPolicy`, `lockin_pedagogical_v1`)

- **Status:** `VERIFIED PASS`
- **Rules Verified (`test_pedagogical_rating_policy_guards_guessing_long_delays_and_written`):**
  - Incorrect -> `1` (`Again`).
  - `confidence == "unsure"` OR `active_seconds > 120` (long interruption) -> `2` (`Hard`).
  - Ultra-fast MCQ/TF (`active_seconds < 3`, guessing/recognition guard) -> capped at `3` (`Good`), never `4` (`Easy`).
  - Written questions -> capped at `3` (`Good`) unless `score_ratio >= 0.95` and `5 <= active_seconds <= 60`.
  - Confident fluent MCQ (`3 <= active_seconds <= 12`) -> `4` (`Easy`).

---

## 4. Study Plan v3 Invariants & Readiness Accuracy

- **Status:** `FIXED AND VERIFIED` (PR #205 merged at `0cff4eb`, PR #210 & PR #213 in CI)
- **Study Plan v3 Scheduler (`scheduler_v3.py`):**
  - Fixed `review_share` vs `min_slice_minutes` deadlock (60m/day × 5d previously dropped 45m review task; now schedules 45m across 3 days).
  - Preserved weekday rest-day mask invariant (`test_v3_curriculum.py:866`).
  - **50-scenario randomized property-based suite** (`test_scheduler_v3_invariants.py`, PASS): verifies minute conservation (`scheduled + unscheduled == requested`), zero rest-day allocations, zero deadline violations, and daily capacity bounds.
- **Intelligence Memory Retention (`memory_model.py`, PR #210):**
  - Separated FSRS-5 power-law `retrievability` and `effective_retention_score` from Beta posterior mean so struggling students never gain phantom retention during 30-day inactivity (`day30.effective_retention_score < day0.effective_retention_score`).
- **Unassessed Readiness (`mastery_v3.py`, PR #210):**
  - Removed phantom `eff_mastery = 50.0` fallback when `mastery_score is None` (50% reading with 0 questions answered drops from `65.0%` to `27.5%`, capped `<= 60%`).

---

## 5. Written Grading Quality & Safety

- **Status:** `FIXED AND VERIFIED` (PR #205 merged at `0cff4eb`) / `PARTIALLY VERIFIED` (expanded live LLM medical corpus evaluation deferred to staging with live Cloudflare Workers AI credentials)
- **Verified Fixes:**
  - Empty rubric phrases `max(..., default=(0, []))` crash fixed (`written_exam_grading.py:69`).
  - Single-question written AI grading now enforces `UNSAFE_TO_FORWARD` PII & prompt-injection filter (`written_grading.py:208`).
  - Recovery bundles now scope attached `ReviewItem`s to the target concept's anchored questions or domain (`bundles.py:516-535`).
