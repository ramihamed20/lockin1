# Lock-in Study Plan 3.0 & Intelligence — Emergency MVP Launch Readiness

- **Branch:** `0.1.6`
- **Assessment Baseline Commit:** `4984169` (Quick Fixes + Fences applied on top)
- **Date:** `2026-12-13` (Pre-Launch Candidate Build)
- **Program Status:** Exhaustive 62-package (`870`-item) verification program temporarily paused for tonight's MVP launch; all `870` items and `62` packages preserved intact for post-launch continuation.
- **Quick Fixes & Safety Fences Implemented:** `QF-01`, `QF-06`, `QF-02`, `QF-07`, `QF-03`, `QF-04`, `QF-05`, `QF-08` + Recommendation-Only Server/UI Fence (`INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED=False`) + Single-Active-Plan MVP Guard (`STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=True`).
- **Live Verification Evidence Executed Locally:** `63/63` focused Node tests PASS (incl. `frontend/tests/mvp-launch-quick-fixes.test.js`), `py_compile` PASS across all 9 Python files, `docker compose -f compose.production.yaml config --quiet` PASS.
- **Pending / BLOCKED Before Production GO:** Live PostgreSQL 18.4 Django regression run (`test_mvp_launch_quick_fixes.py` + Gate A–C suites) and Staging Chromium/WebKit phone+iPad RTL/LTR browser smoke (`Gate D`) — unavailable inside this offline VM; must execute on isolated Staging before any Production deploy or flag enablement.

---

## 1. Executive Launch Verdict (Separate System Decisions)

| System / Layer | Verdict | Rationale |
|---|---|---|
| **Study Plan 3.0 MVP** | **`CONDITIONAL GO`** | Core V3 wizard, custom/exam deadlines, subject/sheet exclusions, daily budget, task generation, completion, Task Pool, 12h auto-rebalancing (`AUTO_12H`), and plan deletion are implemented and backed by `SP-P01` PG16 tests (`33/33` passed) + `103/103` live frontend Node tests. Requires **5 small Quick Fixes** (`QF-01`, `QF-02`, `QF-03`, `QF-04`, `QF-05`) and a 15-minute Staging PG18.4 E2E smoke before flipping cohorts ON. |
| **Lock-in Intelligence MVP (P1 Core + Recommendation-Only P2)** | **`CONDITIONAL GO`** | Deterministic P1 (`intelligence_core`, `content_quality_quarantine`, `knowledge_map`) + recommendation-only P2 (`smart_recovery_v1`) run **100% `$0 AI` deterministically** without Google AI or Cloudflare AI. **Blocked right now by 2 launch blockers**: (1) `compose.production.yaml` `operations-scheduler` lacks `lockin_media:/app/media` volume under `read_only: true` (breaks flag-epoch sync & `intelligence_suppression_sync`!), and (2) `SP-0015` expired subscriber can call `POST /plan-patches/<id>/rollback` (`p2_views.py:479`). Fixing `QF-01` + `QF-06` + `QF-07` + `QF-08` unlocks a clean deterministic MVP tonight. |
| **Study Plan ↔ Intelligence Integration (MVP)** | **`CONDITIONAL GO` (Recommendation-Only)** | **DO NOT enable autonomous/applied `PlanPatchProposal` mutations tonight** (`intelligence_adapter.py:432` rollback field loss + `SP-0015` auth bug). Launch **Recommendation-Only integration** (`ContextualIntelligenceStrip` + `/memory` + baseline deterministic Starmo) alongside `QF-01`, `QF-06`, `QF-07`, `QF-08` so students get real mastery + weakness recommendations with zero risk of corrupting Study Plan tasks. |

> **Bottom Line:** **NO-GO as-is without fixes** due to `QF-01` (`SP-0015` post-expiry mutation) and `QF-06` (`compose.production.yaml` `operations-scheduler` missing `lockin_media:/app/media` under `read_only: true`). **CONDITIONAL GO tonight** once the owner approves the minimal Quick Fix bundle (`QF-01`–`QF-08`, ~1–2 hours total engineering + staging smoke) and keeps all non-MVP advanced/AI features disabled.

---

## 2. Classification Summary (Categories A–E)

Full machine-readable classification of all 39 MVP-evaluated capability groups is in `LOCKIN_MVP_FEATURE_MATRIX.csv`.

| Category | Meaning | Count of Capability Groups | Launch Action |
|---|---|---:|---|
| **A — `READY NOW`** | Implemented, accessible, stable, backed by live verification evidence (`SP-P01` PG16 + `103/103` Node tests) | **9** | Enable immediately once blockers resolved |
| **B — `QUICK FIX`** | Small isolated fix (`<=30` LOC) + targeted regression test makes it launch-ready tonight | **7** | Apply ONLY after explicit owner approval (`LOCKIN_MVP_QUICK_FIXES.md`) |
| **C — `NEEDS VERIFICATION ONLY`** | Implemented cleanly, needs focused Staging PG18.4 + browser smoke tonight before enabling | **8** | Execute `LOCKIN_MVP_RELEASE_GATES.md` checklist on Staging tonight |
| **D — `POST-LAUNCH`** | Substantial work, incomplete UX, or non-essential advanced features | **11** | Keep **DISABLED / HIDDEN** for tonight; tracked in `LOCKIN_POST_LAUNCH_BACKLOG.md` |
| **E — `LAUNCH BLOCKER`** | Critical security, data integrity, or production deployment failure | **4** | **MUST resolve or disable surface before Production GO** |

---

## 3. Audit of All 11 Immediate Launch Risks (Prompt §6)

| # | Risk from Prompt §6 | Current Status on `e6634cf` | Classification | Launch Mitigation Tonight |
|---:|---|---|---|---|
| 1 | **Expired subscription plan-patch rollback authorization (`SP-0015`)** | **CONFIRMED LIVE FAIL** (`p2_views.py:479-485` omits `_require_premium(user)`; expired user mutates Study Plan via rollback) | **E — LAUNCH BLOCKER** | **`QF-01`** (1-line `_require_premium` check + regression test) AND keep plan-patch UI disabled in MVP. |
| 2 | **Missing scheduler execution / volume mount in deployment (`compose.production.yaml`)** | **CONFIRMED LIVE BLOCKER**: `operations-scheduler` runs in prod, **BUT** inherits `read_only: true` (`L168`) and **does NOT mount `lockin_media:/app/media`** (unlike `backend:L362`). `intelligence_flags.epoch` won't sync to scheduler and `intelligence_suppression_sync` fails on `EROFS`! Also `compose.staging.yaml` gates `operations-scheduler` behind `staging-workers` profile. | **E — LAUNCH BLOCKER** | **`QF-06`** (mount `lockin_media:/app/media` on `operations-scheduler` in `compose.production.yaml` + verify scheduler tick in Staging). |
| 3 | **Plan-patch rollback field loss (`intelligence_adapter.py:432-438`)** | **CONFIRMED**: `before_specs` omits `page_start`, `page_end`, `question_ids`, `question_source`, `review_item_id`, `slice_index`. | **E — LAUNCH BLOCKER (for patch apply)** | **Mitigate by Scope Tonight:** Launch **Recommendation-Only** integration (do not expose PlanPatch apply/rollback to students tonight); fix `before_specs` post-launch or via `QF-10`. |
| 4 | **Malformed API inputs causing HTTP 500 (`SP-0361`)** | **CONFIRMED**: Raw `UUID()` / `int()` / missing keys raise 500 on `V3PoolView`, `V3ReplanView`, `StudentRecommendationRespondView`, `StudentPlanPatchListCreateView`, Admin views. | **E — LAUNCH BLOCKER (reliability)** | **`QF-02`** (wrap UUID/int parsing in clean 400 validation helpers across student-facing MVP views). |
| 5 | **Hardcoded questions-only subscription detection (`SP-0003`)** | **CONFIRMED PARTIAL**: Backend blocks 403 properly, but `ProtectedRoute.jsx:152` hardcodes `plan_code.startsWith("tripoli_y2_questions_")`. | **B — QUICK FIX** | **`QF-03`** (check entitlements instead of hardcoded prefix). |
| 6 | **Silent examination-loading errors in V3 (`SP-0366`)** | **CONFIRMED PARTIAL**: `StudyPlanEntry.jsx:79` omits `examNotice` and `onRetryExams` when rendering `<StudyPlanV3>`. | **B — QUICK FIX** | **`QF-04`** (pass `examNotice` & `onRetryExams` to `StudyPlanV3`). |
| 7 | **Unwired settings (`STUDY_PLAN_V3_ENABLED`, `STUDY_PLAN_V3_USER_IDS`) (`SP-0008`)** | **CONFIRMED PARTIAL**: Declared only in `staging.py`, absent from `base.py` and `compose.production.yaml`. | **B — QUICK FIX** | **`QF-05`** (declare safe defaults in `base.py` & `compose.production.yaml`; use `CohortRolloutRule` in Admin 3.0 for controlled rollout). |
| 8 | **Over-8-hour acknowledgment bypass (`assistant_v3.py:192`)** | **CONFIRMED**: Assistant confirm defaults `acknowledge_over_8h=True` when `daily_m > 480`. | **D — POST-LAUNCH (Disabled Tonight)** | Keep `assistant_enabled=False` per cohort tonight (Cloudflare Study Plan AI disabled for MVP); `PUT /v3/availability` enforces over-8h properly. |
| 9 | **Legacy endpoints modifying V3 tasks (`SP-0374`)** | **CONFIRMED**: Legacy `PATCH/DELETE /study-plan/items/<id>` can target V3 items if called directly. | **B — QUICK FIX** | **`QF-07`** (guard legacy item mutation when `STUDY_PLAN_V3` owns item or user is V3-active). |
| 10 | **Incorrect multi-plan scheduling behavior (`SP-0201`)** | **CONFIRMED**: `runner_v3.py:430-499` applies `plans_to_replan[0].mode` (`beginning`) across sibling `normal` plans. | **D — POST-LAUNCH (Documented Guard)** | Keep single-plan guidance for MVP or `QF-09` (use per-plan mode / non-beginning precedence) if approved. |
| 11 | **Intelligence event producers not emitting live events** | **CONFIRMED**: Active Study `backfill.py:220` (`active_study_question` ≠ `active_study_key`), Review Bank Active Study drop (`review/services.py:278`), V3 progress 0 events (`services_v3.py`), Admin written grading 0 events, 6 zero-producer event types. | **B — QUICK FIX (Core 2) / D — POST-LAUNCH (Rest)** | **`QF-08`** fixes `active_study_question` → `active_study_key` + `review/services.py:278` (or accept MCQ + Catalog PDF + Review MCQ as MVP core producers and defer Active Study/V3 progress to post-launch). |

---

## 4. Minimal Safe Deployment Configuration Tonight (Production)

### Required Environment Variables & Flags
- **Study Plan 3.0:**
  - `STUDY_PLAN_V3_ENABLED=false` globally (or controlled per cohort via Admin 3.0 `CohortRolloutRule(enabled=True, shadow_mode=False, ai_enabled=False, assistant_enabled=False)`).
  - `STUDY_PLAN_V2_ENABLED=false` (V3 students still access `GET /v2/exams` via `StudentExamListPermission`).
  - `AUTO_REPLAN_INTERVAL_HOURS = 12` (hardcoded & preserved).
- **Lock-in Intelligence (100% Deterministic `$0 AI`):**
  - `intelligence_core = ON`
  - `content_quality_quarantine = ON`
  - `knowledge_map = ON`
  - `smart_recovery_v1 = ON` *(Recommendation-Only mode — keep `personal_bundle_deterministic = OFF` until PersonalBundleView links/CSS & `bundles.py:386/496` are fixed!)*
  - `history_backfill = OFF` *(run controlled post-launch after live traffic is verified)*
  - `starmo_proactive = OFF` *(keep balanced/passive strip only; avoids same-day duplicate nudge & snooze bugs)*
  - **All 5 Google AI flags = `OFF`** (`google_ai_gateway`, `google_ai_starmo`, `google_ai_generation`, `google_ai_decisions`, `google_ai_embeddings`) + keep `GOOGLE_AI_STUDENT_APPROVED = False`.
- **Disabled Non-MVP Subsystems:**
  - `START_RESCUE_ENABLED=false`, `VITE_START_RESCUE_ENABLED=false`
  - `WRITTEN_EXAMS_ENABLED=false`, `WRITTEN_AI_ENABLED=false`
  - `STUDY_TOOLS_ENABLED=false` (already disabled in `frontend/src/workspace/knowledge/model.js:6`)
  - Cloudflare Study Plan AI (`ai_enabled=False`, `assistant_enabled=False`, `ai_monthly_budget_approved=False`)
  - Motion 6.0 remains staging-only (`vite.config.js:197`); production keeps stable Motion 5.2.

### Required Database Migrations & Workers
- **Migrations:** Run `python manage.py release` (applies `study_plans` through `0024_auto_replan_12h`, `intelligence` through `0007_*`, `knowledge` through latest).
- **Workers (`compose.production.yaml`):**
  - `operations-scheduler` runs `python manage.py run_operations_scheduler` (executes `account_email_delivery` #1, `intelligence_outbox_fast` 10s, `intelligence_suppression_sync` 60s, `intelligence_decisions` 30s, `study_plan_replan_tick` 300s).
  - **MANDATORY PRE-DEPLOY FIX (`QF-06`):** Mount `lockin_media:/app/media` on `operations-scheduler` so `intelligence_flags.epoch` and `_privacy_suppression_ledger` are shared and writable!

### Instant Rollback Procedure (< 30 Seconds, Zero Data Loss)
1. **Intelligence Kill:** Click `Emergency Disable` in Admin 3.0 (`POST /api/v1/operations/admin/intelligence/flags/emergency-disable`) or set `intelligence_core = OFF` → immediately disables all P1/P2 surfaces cleanly while preserving student D20 export/reset.
2. **Study Plan V3 Kill:** Set `CohortRolloutRule(enabled=False)` in Admin 3.0 → instantly routes cohort back to stable legacy fallback without deleting any V3 plan rows.
3. **AI Kill:** All AI flags are already `OFF` for MVP.

---

## 5. Preserved Evidence & Unavailable Tests Disclosure

- **Executed Live in This Session (`e6634cf`):** **103 / 103** frontend Node.js unit tests PASSED (`study-plan-v3`, `study-plan`, `study-plan-offline`, `study-assistance`, `study-reminder`, `active-study-student`, `active-study-pages`, `active-study-prompt`, `subscription-flow`, `subscription-session`, `session-bootstrap`, `review-bank`, `review-session`, `questions-workflow`, `starmo-living-lab`, `start-rescue`, `pwa-lifecycle`, `production-edge`, `recent-sheet-account-isolation`).
- **Preserved Prior PG16 Evidence (`e6634cf` / `SP-P01_VERIFICATION_REPORT.md`):** `11/11` SP-P01 custom PG16 tests + `22/22` Study Plan PG16 baseline tests PASSED; `SP-0015` FAIL confirmed live.
- **Not Executed in This VM (Must Run on Staging PG18.4 Before Final GO):**
  1. Full Django backend pytest/manage.py suite on PostgreSQL 18.4 (`django` is not installed in VM system Python and no Docker images are cached locally).
  2. Live Playwright browser tests on real mobile (`390px`) and iPad (`768px`/`1024px`) viewports (`frontend/node_modules` not installed in VM).
  3. Live Staging `operations-scheduler` tick verification after `QF-06` volume mount.
