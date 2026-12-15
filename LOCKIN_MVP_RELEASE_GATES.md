# Lock-in MVP — Focused Pre-Launch Release Gates (`G-01` – `G-10`)

- **Branch:** `0.1.6` (Baseline `e6634cf`)
- **Rule:** Every gate must pass on **isolated synthetic test data** against **PostgreSQL 18.4** (matching `compose.production.yaml:207`) + Staging browser before flipping production rollout flags ON. Zero real student data touched; zero paid AI calls.

---

## 1. Evidence Already Executed & Preserved (`e6634cf`)

| Suite | Environment | Result | Scope Covered |
|---|---|---|---|
| **Live Frontend Node Unit Suite (Batch 1)** | Node 22 (This VM) | **34 / 34 PASS** (`3.07s`) | `study-plan-v3`, `study-plan`, `study-plan-offline`, `study-assistance`, `study-reminder`, `active-study-student` |
| **Live Frontend Node Unit Suite (Batch 2)** | Node 22 (This VM) | **30 / 30 PASS** (`0.74s`) | `subscription-flow`, `subscription-session`, `session-bootstrap`, `active-study-pages`, `active-study-prompt` |
| **Live Frontend Node Unit Suite (Batch 3)** | Node 22 (This VM) | **39 / 39 PASS** (`1.29s`) | `review-bank`, `review-session`, `questions-workflow`, `starmo-living-lab`, `start-rescue`, `pwa-lifecycle`, `production-edge`, `recent-sheet-account-isolation` |
| **`SP-P01` PG16 Harness (Preserved from `e6634cf`)** | PostgreSQL 16 (`SP-P01_VERIFICATION_REPORT.md`) | **11 / 11 PASS** *(reproduced `SP-0015` FAIL)* | Auth, Free/Questions-Only/Expired gating, Cohort Rollout, Cross-user IDOR, Admin RBAC, Free Access window |
| **Study Plan Baseline PG16 Suites (Preserved)** | PostgreSQL 16 (`SP-P01_VERIFICATION_REPORT.md`) | **22 / 22 PASS** | `test_pkg1_baseline.py`, `test_pkg2_domain.py`, `test_p0_reconciliation.py` |

### Unavailable in This VM (Must Run on Staging PG18.4 / CI Before Production GO)
- Django backend test runner (`django` not installed in VM Python; no Docker images cached offline).
- Live Playwright/browser DOM testing on real mobile (`390px`) and iPad (`768px`/`1024px`) (`frontend/node_modules` absent in VM).

---

## 2. Mandatory Pre-Launch Release Gates (`G-01` – `G-10`)

| Gate | Name | Required Fixes First | Exact Verification Command / Procedure (Synthetic Data Only) | Pass Criteria | Current Status |
|---|---|---|---|---|---|
| **`G-01`** | **Auth, Subscription & Cross-Account Isolation** | `QF-01`, `QF-03` | Run `SP-P01` suite + `test_p1_final_hardening.py` + `test_p2_final_hardening_audit.py` on PG18.4 | Expired user gets `403` on `plan-patches/<id>/rollback`, `200` on `/memory/export` & `/memory/reset`; zero cross-user IDOR; non-Tripoli questions-only blocked in UI | **BLOCKED (`QF-01`)** |
| **`G-02`** | **Study Plan V3 Creation & Exam Selection** | `QF-02`, `QF-04`, `QF-05` | Run `test_pkg2_domain.py` + `test_v3_curriculum.py`; create custom-date & exam-period plans with subject/sheet exclusions on Staging | HTTP `201` scheduled; malformed UUID returns `400` (0 `500`s); mocked `/v2/exams` `500` shows retry alert in V3 | **PENDING STAGING** |
| **`G-03`** | **Daily Tasks, Completion & Progress Persistence** | `QF-07` | Complete Reading, Active Study, and Question tasks in V3; reload page; attempt legacy `PATCH /study-plan/items/<id>` on V3 item | Progress persists across reload; legacy mutation returns `409` (`v3_managed_task`) | **PENDING STAGING** |
| **`G-04`** | **Task Pool, Basic Settings & Plan Deletion** | `QF-02` | Inspect Task Pool, update daily availability (`PUT /v3/availability`), pause/resume, and delete synthetic plan | Zero orphaned tasks; clean delete; over-8h requires explicit `acknowledge_over_8h=True` | **PENDING STAGING** |
| **`G-05`** | **12-Hour Automatic Rebalancing & Scheduler Health** | `QF-06` | Run `python manage.py run_study_plan_v3_tick --batch-size=25` + verify `operations-scheduler` container logs in Staging | Due plan (`>=12h`) rebalances preserving completed tasks; not-due plan skipped; `account_email_delivery` stays #1 | **BLOCKED (`QF-06`)** |
| **`G-06`** | **Event Delivery, Outbox, Mastery & `/memory`** | `QF-06`, `QF-08` | Submit 4 synthetic MCQs + 1 Active Study answer → run `process_intelligence_outbox` → check `GET /intelligence/memory` & `/concepts/<id>` | `LearningEvent` → `LearningEvidence` → `LearnerConceptState` updates cleanly; passive PDF stays `weight=0.0`; unassessed stays `NULL` | **PENDING STAGING** |
| **`G-07`** | **Weakness Detection, Deterministic Recommendations & Strip** | `QF-02`, `QF-06` | Submit 3 wrong MCQs on anchored concept → run `process_intelligence_decisions` → load `StudyPlanV3` & Focus | `DiagnosticHypothesis` + `Intervention(PROPOSED)` generated with `$0 AI`; `ContextualIntelligenceStrip` displays cleanly; Dismiss sets 48h cooldown | **PENDING STAGING** |
| **`G-08`** | **AI Provider Outage Fallback & Zero-AI Baseline** | None | Keep all 5 `google_ai_*` flags OFF + block outbound HTTP → call `POST /intelligence/starmo/message` & `GET /intelligence/starmo/context` | HTTP `200` deterministic reply & `<=800` token packet; zero `500` errors; zero outbound AI requests | **PENDING STAGING** |
| **`G-09`** | **Privacy Reset, Suppression Ledger & Worker Recovery** | `QF-06` | Execute `POST /intelligence/memory/reset` → verify `/app/media/_privacy_suppression_ledger/` written & readable inside `operations-scheduler` → run `apply_privacy_suppression_ledger --reconcile-auto --fail-closed` + simulate expired outbox lease | Reset increments `memory_epoch`, wipes synthetic user data, suppression sync exits `0` inside scheduler, expired 60s outbox lease reclaims cleanly | **BLOCKED (`QF-06`)** |
| **`G-10`** | **Mobile (`390px`) & iPad (`768px`/`1024px`) RTL/LTR Smoke** | `QF-04` | Open `/study-plan`, `/memory`, and Focus Workspace on real/emulated Phone (`390x844`) & iPad (`1024x768`) in Arabic RTL & English LTR | Zero horizontal overflow, readable dark/light contrast, usable 44px touch targets, PDF pinch-zoom unobstructed by strip | **PENDING BROWSER** |

---

## 3. Staging Backend Command Pack (Run After Owner Approves Quick Fixes)

```bash
# 1. Validate production compose after QF-06
docker compose -f compose.production.yaml config > /dev/null

# 2. Run focused Study Plan + Intelligence MVP backend tests on PG18.4
python manage.py test \
  apps.intelligence.tests.test_mvp_launch_quick_fixes \
  apps.study_plans.tests.test_pkg1_baseline \
  apps.study_plans.tests.test_pkg2_domain \
  apps.study_plans.tests.test_pkg3_scheduler \
  apps.study_plans.tests.test_p0_reconciliation \
  apps.intelligence.tests.test_wp01_events_outbox \
  apps.intelligence.tests.test_wp02b_content_quality \
  apps.intelligence.tests.test_wp03_memory_privacy_backfill \
  apps.intelligence.tests.test_p1_final_hardening \
  apps.intelligence.tests.test_p2_decision_engine_scenarios \
  apps.intelligence.tests.test_p2_final_hardening_audit \
  apps.intelligence.tests.test_domain_hooks_integration \
  --keepdb --verbosity=2
```
