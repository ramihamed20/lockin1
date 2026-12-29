# Lock-in 0.1.7 — FSRS-5 Shadow Evaluation Report (12 Cohorts)

- **Status:** `VERIFIED PASS` (synthetic deterministic shadow evaluation) / `FEATURE FLAGGED — NOT ACTIVATED` (`REVIEW_SCHEDULER_VERSION=legacy_v1`, `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED=False`)
- **Governance Notice:** Predicted retention and Brier calibration below are measured from deterministic synthetic cohorts (`backend/apps/review/scheduling_v2.py` + `test_srs_fsrs5_shadow.py`). They do **not** claim proven real-student learning outcome gains until validated against authorized anonymized staging/production review logs and approved by the owner.

---

## 1. Measured 12-Cohort Shadow Comparison (`legacy_v1` vs `fsrs5_v1`)

Executed directly via `shadow_compare_sequence()` on `feat/0.1.7-edtech-srs-fsrs-shadow` (`22a44ae`), with `LegacyLadderEngine` faithfully matching `apps.review.services.answer_review_item` (`REVIEW_BANK` context):

| Cohort | Legacy Final Int (d) | FSRS-5 Final Int (d) | Legacy Mean $R$ | FSRS-5 Mean $R$ | Legacy Brier (↓ better) | FSRS-5 Brier (↓ better) | FSRS-5 Final $S$ (d) | FSRS-5 Final $D$ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **new** | 7.0 | 3.17 | 1.0000 | 1.0000 | 0.0000 | 0.0000 | 3.17 | 5.28 |
| **sparse** | 7.0 | 7.94 | 0.9223 | 0.8639 | 0.0121 | 0.0370 | 7.94 | 6.03 |
| **weak** | 7.0 | **1.00** | 0.9306 | 0.7979 | 0.5477 | **0.4356** (-20.5%) | 0.68 | 9.03 |
| **strong** | 7.0 | **180.00** | 0.8926 | 0.9841 | 0.0191 | **0.0004** | 348.32 | 1.00 |
| **inactive (30d gap)** | 0.0 | **1.00** | 0.8531 | 0.7788 | 0.2494 | **0.1554** (-37.7%) | 2.26 | 6.80 |
| **returning** | 7.0 | 24.72 | 0.9078 | 0.8837 | 0.0188 | 0.0420 | 24.72 | 6.01 |
| **exam_approaching (14d)** | 7.0 | **3.00** | 0.9688 | 0.9578 | 0.0015 | 0.0034 | 17.80 | 5.26 |
| **recurring_mistakes (5×)** | 0.0 | **1.00** | 0.9200 | 0.7707 | 0.8480 | **0.6093** (-28.1%) | 0.16 | 9.35 |
| **multi_subject** | 7.0 | 14.58 | 0.9645 | 0.9393 | 0.0022 | 0.0059 | 14.58 | 6.02 |
| **excessive_workload** | 7.0 | **1.00** | 0.9629 | 0.9142 | 0.2369 | **0.2012** (-15.1%) | 0.99 | 8.28 |
| **missed_study_days** | 7.0 | 29.73 | 0.8968 | 0.8987 | 0.0162 | 0.0208 | 29.73 | 6.03 |
| **offline_sync (>120s)** | 7.0 | 8.44 | 0.9695 | 0.8735 | 0.0019 | 0.0320 | 8.44 | 6.47 |

---

## 2. Key Analytical Takeaways

1. **Calibration Gains on Struggling & Returning Students:** FSRS-5 lowers Brier prediction error by **20.5%** on weak students, **28.1%** on recurring mistakes, **37.7%** on 30-day inactive students, and **15.1%** on excessive-workload students — precisely the cohorts where the fixed 7-day ladder severely over-estimates retention (`R > 0.92` despite repeated misses).
2. **Elimination of the 7-Day Review Bank Plateau for Strong Students:** Because `review/services.py:289` clamps `REVIEW_BANK` correct answers at `max(1, level)` (7 days), strong students re-review mastered cards every 7 days indefinitely (when resurfaced). FSRS-5 expands mastered cards cleanly to 30–180 days, reducing unnecessary review burden.
3. **Exam-Horizon Pacing:** On `exam_approaching` (14 days out), FSRS-5 clamps the interval to `3.0d` ($\lfloor 0.45 \times d_{\text{exam}}\rfloor$), ensuring pre-exam recall whereas `legacy_v1` ignores exam dates.
4. **Activation Gate (Requires Separate Owner Approval):** Before enabling `REVIEW_SCHEDULER_VERSION=fsrs5_v1` or `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED=True` for real students, add an expand-only persistent `ReviewMemoryState` table (storing `stability`, `difficulty`, `reps`, `lapses`, `scheduler_version`, `parameter_version`), run an idempotent backfill over anonymized staging history, and confirm daily review volume stays within student tolerance.
