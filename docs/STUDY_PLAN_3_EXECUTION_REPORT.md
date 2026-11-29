# Study Plan 3.0 — Execution Report

> The draft PR remains in repair. The initial create, study, grading, and replan paths received production code changes. The integrated release gate remains open. [Repair evidence](STUDY_PLAN_3_REPAIR_MATRIX.md).

**Date:** 2026-11-29  
**Repository / Branch:** `ramihamed20/lockin1` → `feat/study-plan-v3` (base: `fix/stage01-ci-baseline` @ `7d19bfd4`)  
**Overall Readiness:** **REPAIR IN PROGRESS / RELEASE GATE OPEN**

---

## 1. Executive Summary

Study Plan 3.0 has been completed end-to-end across **PKG-1 through PKG-6** and lab-verified through **PKG-7 (`SP35–SP37` lab scope)** on real **PostgreSQL 18.4** and production **Vite/Workbox PWA** builds without introducing Redis, Celery, WebSockets, or any external heavy infrastructure.

All owner-approved product invariants are preserved:
- **Global 80% Active Study threshold** (`correct * 100 >= total * 80`) for new attempts across all evaluated modes without mutating historical completed attempts.
- **Zero Flash Cards** in models, APIs, UI, or copy (explicitly enforced by automated tests).
- **5 AI Assistant messages/day/account** (timezone-aware, atomic under PostgreSQL lock, configurable in Admin 3.0, with short-lived `confirm_token` bound to account + revision for large/destructive actions).
- **960 min/day (16h) technical cap** with mandatory warning & explicit confirmation above **480 min/day (8h)**.
- **Reduced post-exam study** (default 40% capacity for other subjects only when exam `ends_at` is known).
- **Custom Hybrid** protects manual and pinned tasks; **Dismiss** creates tombstones that never resurrect silently; **Rollback** restores future uncompleted tasks only without erasing completed items or `StudyEvidence`.
- **24h staggered replan** and **48h fingerprinted AI analysis** (skips AI call when evidence fingerprint is unchanged; deterministic local fallback runs when AI is disabled or degraded).
- **Full subscription gating (`content.premium`)** and per-cohort rollout isolation targeting **Tripoli Dentistry Year 2**.

---

## 2. Continuation Audit & Real Defects Closed After `84781e1e`

Rather than accepting prior handoff status at face value, all packages (`59b3df60..84781e1e`) were re-verified against PostgreSQL 18.4 and the full frontend suite. The following real cross-stack gaps were discovered and fixed before/during PKG-6 completion:

1. **Task Deep Links (`backend/apps/study_plans/serializers.py`):**
   - `task_start_url` previously dropped `?plan_task=<id>` for sampled question batches, omitted `&studyPageEnd=` for Active Study range tasks, and returned `None` for `written` and `companion` activities. Fixed across all activity types.
2. **Exact Question Batch Launching (`frontend/src/pages/Questions.jsx`, `frontend/src/api/catalogWorkspace.js`):**
   - `ExamSheetQuestions` did not read `?plan_task=` or `?question_ids=` from URL search params. Wired cleanly to backend `CatalogSheetQuestionListView`.
3. **Active Study Page-Range Launching (`frontend/src/pages/CatalogFocusWorkspace.jsx`, `frontend/src/api/focus.js`):**
   - `CatalogFocusWorkspace` ignored the `{ pageStart, pageEnd }` range returned by `usePlannedSourceNavigation`, and `focusApi.startManagedActiveStudy` did not forward `page_start`/`page_end`. Wired end-to-end while keeping existing Focus & offline contract assertions intact.
4. **v3 Task Pin / Reschedule & Assistant Quota Read APIs (`v3_views.py`, `v3_services.py`, `v3_serializers.py`, `urls.py`):**
   - Added `PATCH /api/v1/study-plan/v3/tasks/<id>` (pin/unpin, reschedule, resize with `expected_revision` 409 check and client status mutation blocked) and `GET /api/v1/study-plan/v3/assistant/status` (read-only quota display before sending a message).
5. **N+1 Prevention in `v3_today_payload` & `v3_calendar_payload`:**
   - Added `catalog_document` and `review_item` to `.select_related(...)` so `task_start_url` never triggers per-row queries.
6. **Offline Sync Allowlist for v3 Progress (`frontend/src/offline/studyPlan.js`):**
   - Extended `study_plan_progress` handler regex to permit `/study-plan/v3/tasks/<uuid>/progress` alongside v1/v2 paths.
7. **Public Knowledge Hash Verification (`frontend/content/public-knowledge.json`):**
   - Reviewed affected Active Study & Review public entries after PKG-4/PKG-6 edits and refreshed their verified SHA-256 hashes (`public-search.test.js` now 100% green).

---

## 3. PKG-6 Deliverables Built

### Student UI (`frontend/src/studyPlan/StudyPlanEntry.jsx` & `frontend/src/studyPlan/v3/*`)
- **Zero-regression Cohort Gating & Lazy Loading:** `StudyPlanEntry.jsx` probes `/api/v1/study-plan/v3/today`; non-pilot cohorts stay on v1/v2 `StudyPlan.jsx` without downloading Study Plan 3.0 chunks.
- **5 Core Sections:** `Today`, `Plan` (plans list + pause/resume + 14-day calendar + revision history & future-only rollback), `Task Pool` (5 priority tiers + state filters + explicit restore), `Analytics` (lazy chunk), and `Settings` (shared availability up to 960m with >480m confirmation + profile privacy reset).
- **Split Lazy Sub-Chunks:** `PlanWizardModal` (`2.77 kB gzip`), `AnalyticsPanel` (`1.77 kB gzip`), and `AssistantDrawer` (`2.00 kB gzip`) load strictly on demand so opening Today stays fast (`StudyPlanV3` is `13.51 kB gzip`, `index.js` remains `173.8 KiB gzip`, `index.css` remains `98.5 KiB gzip`).
- **Full AR/EN & RTL & Dark Mode:** Co-located bilingual copy (`studyPlanV3Copy.js`) with 100% key parity, CSS logical properties, >=44px touch targets, safe-area insets, and reduced-motion respect.

### Admin 3.0 Control Center (`frontend/src/features/admin/StudyPlanAdmin.jsx`)
- Mounted inside Admin 3.0 at `/operations/admin/study-plan` (lazy chunk `6.05 kB gzip`), guarded by `study_plan.view`, with mutations gated by `study_plan.manage` and `study_plan.rollout` (always enforced authoritatively on Django).
- Five operational tabs: **Overview** (zero-PII aggregates with `k_anonymity_met` `N >= 20`), **Cohort Rollout** (`enabled`, `shadow_mode`, `ai_enabled`, `assistant_enabled`), **Planner Configs** (Draft -> Validate -> Publish / Rollback), **Sheet Difficulty** (4-level `Easy / Medium / Advanced / Hard`), and **AI, Cost & Ops** (7-day telemetry, Global AI Kill Switch, quota override, and background tick status).

---

## 4. Explicit Remaining Blockers Before Production Activation

The following items are genuinely `BLOCKED` outside this sandbox and are **not** claimed as complete:
1. **Live VPS Resource Baseline & Load Test (`SP37`):** Must run `scripts/resource-baseline.sh` and 50–200 concurrent synthetic user tests on the actual Staging VPS (lab VM has 8GB RAM / 2 vCPU and cannot substitute for the production 4GB VPS).
2. **Live Cloudflare Workers AI Cost Sampling & Budget Approval (`SP29, SP37`):** Must run sanitized staging samples with live provider credentials and receive owner monthly spend ceiling approval before setting `ai_monthly_budget_approved=True`.
3. **Physical iPhone / iPad Safari & PWA Verification (`SP34, SP37`):** Automated Node/Playwright checks cannot substitute for real iOS Safari/iPadOS touch, safe-area, and offline lease checks.
4. **Shadow Mode (7d) & Tripoli Dentistry Year 2 Pilot (14d) (`SP38–SP40`):** Require staging/production deployment, verified production `StudentCohort.id`, and explicit owner authorization.
5. **Pre-existing Baseline Test Outside Scope:** `frontend/tests/pwa-icons.test.js:339` (`public app shell and card compression`) fails identically on base commit `7d19bfd4` due to prior commit `5d2c7c5` in `frontend/nginx/default.conf`; intentionally left untouched per scope guardrails.
