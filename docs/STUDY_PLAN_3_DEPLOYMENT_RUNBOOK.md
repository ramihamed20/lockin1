# Study Plan 3.0 — Deployment, Migration, Pilot & Rollback Runbook

> The current draft still has open code and CI gates. Deployment, rollout, and paid AI remain subject to the existing owner approvals and staging evidence. [Repair evidence](STUDY_PLAN_3_REPAIR_MATRIX.md).

**Status:** REPAIR IN PROGRESS / RELEASE GATE OPEN  
**Branch:** `feat/study-plan-v3`  
**Base Branch:** `fix/stage01-ci-baseline` (`7d19bfd4`)  
**Pilot Cohort Target:** Dentistry — Year 2 — University of Tripoli (verify exact production `StudentCohort.id` prior to enabling)

> **CRITICAL RELEASE RULE:** Do **not** deploy, run production migrations, toggle cohort rollout flags, or enable paid Cloudflare AI on production without explicit owner authorization, a fresh verified PostgreSQL backup, and an approved monthly AI budget ceiling.

---

## 1. Release Architecture & Separation of Gates

Study Plan 3.0 ships inside the existing Lock-in Django/PostgreSQL modular monolith (zero Redis/Celery/WebSocket additions). It has **three independent release gates**:

1. **Global 80% Active Study Policy (`SP17`)** — applies platform-wide to **new** Active Study attempts (historical completed attempts and in-progress attempts retain their starting contract via versioned policy). Requires platform-wide QA sign-off independent of cohort rollout.
2. **Study Plan 3.0 Core Cohort Rollout (`CohortRolloutRule.enabled`, `shadow_mode`)** — gated per cohort (`Tripoli Dentistry Year 2`). Non-pilot cohorts continue using Study Plan v1/v2 with zero v3 JS bundle download (`StudyPlanEntry.jsx` lazy-loads `StudyPlanV3` only when `/api/v1/study-plan/v3/today` returns `enabled: true`).
3. **AI 48h Analysis & Study Assistant (`ai_enabled`, `assistant_enabled`, `ai_monthly_budget_approved`)** — independently gated by both per-cohort flags and a global `ai_monthly_budget_approved` kill switch (`default: False`). When disabled or degraded, the deterministic scheduler, 48h local fallback report, and deterministic assistant parser continue working with zero core downtime.

---

## 2. Pre-Deployment Checklist (Staging & Production)

Before applying migrations to Staging (or Production after explicit owner sign-off):

1. **Verify target image digests & commit SHA** — confirm prebuilt container images match the approved commit SHA (never build production artifacts on the VPS).
2. **Take a verified PostgreSQL backup** before running any migration:
   ```bash
   pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" -f "lockin_pre_sp3_$(date -u +%Y%m%dT%H%M%SZ).dump"
   pg_restore --list "lockin_pre_sp3_*.dump" | head -n 40
   ```
3. **Capture VPS resource baseline** (must be measured on the target VPS — lab VM metrics do not substitute for VPS measurements):
   - Run `scripts/resource-baseline.sh` (or host memory/CPU/swap/PSI/disk check).
   - Confirm `MemAvailable >= 700 MiB` and stable swap before rollout.
4. **Verify migration plan (expand-only, zero destructive drops/renames)**:
   ```bash
   python manage.py migrate --plan
   ```
   Expected new migrations:
   - `administration.0009_study_plan_capabilities`
   - `questions.0006_question_v3_sampler_and_retry`
   - `study_plans.0018_pkg1_dismissed_and_evidence_index`
   - `study_plans.0019_study_plan_v3_domain`

---

## 3. Expand & Backfill Execution Procedure

### Step 1 — Apply Expand-Only Migrations
```bash
python manage.py migrate --noinput
python manage.py check --deploy
```
- All 4 migrations are strictly additive (`CreateModel`, `AddField`, `AddIndex`, `AddConstraint`, data-preserving capability seed).
- Existing v1/v2 endpoints (`/api/v1/study-plan*`, `/api/v1/study-plan/v2/*`) continue serving unmodified.

### Step 2 — Dry-Run Backfill (Zero Mutations)
```bash
python manage.py backfill_study_plan_v3 --batch-size 200 --dry-run
```
Inspect reported counts (`profiles`, `plans`, `pool_items`, `difficulty_profiles`) and confirm zero errors.

### Step 3 — Execute Idempotent Backfill
```bash
python manage.py backfill_study_plan_v3 --batch-size 200
```
- Re-running the command is safe and idempotent (verified in Lab PostgreSQL 18.4 rehearsal: second run mutates 0 rows).
- Legacy `StudyPlanProfile`, `StudyPlanItem`, `StudyEvidence`, and `QuestionReview` records are never deleted.

### Step 4 — Verify Operations Scheduler Wiring
`run_operations_scheduler` invokes:
- `run_study_plan_v3_tick` (staggered 24h replan batch with bounded batch size and `skip_locked`)
- `run_study_plan_ai_tick` (48h fingerprinted analysis batch; skips unchanged data and respects global `ai_monthly_budget_approved` switch)

Monitor job state via **Admin 3.0 → Study Plan 3.0 → AI, Cost & Ops** (`/api/v1/operations/admin/study-plan/operations`).

---

## 4. Phased Rollout Protocol (Owner Approval Required for Each Stage)

### Stage A — Shadow Mode (Recommended 7 Days)
1. Identify the exact `StudentCohort.id` for **Tripoli Dentistry Year 2** in Admin 3.0 → Study Plan 3.0 → Cohort Rollout.
2. Enable `shadow_mode=True`, `enabled=False`, `ai_enabled=False`, `assistant_enabled=False` with a documented audit reason.
3. Verify zero disruption to student v2 schedules while collecting feasibility ratios, unscheduled-minute distributions, and latency telemetry.

### Stage B — Controlled Pilot (Recommended 14 Days)
1. Confirm **full-subscription entitlement** (`content.premium`) gating on test accounts (`full` allowed; `questions-only`, `expired`, and `no-subscription` denied with 403).
2. Confirm Tripoli Dentistry Year 2 exam schedules, subjects, published sheets, and 4-level sheet difficulties (`Easy / Medium / Advanced / Hard`).
3. Enable `enabled=True`, `shadow_mode=False` for Tripoli Dentistry Year 2 only (via `PUT /api/v1/operations/admin/study-plan/rollouts`, requires `study_plan.rollout` capability + audit reason).
4. Keep `ai_monthly_budget_approved=False` until staging cost telemetry is reviewed and an explicit monthly budget ceiling is approved by the owner.
5. Once budget is approved, enable `ai_enabled=True` and `assistant_enabled=True` (default quota: **5 messages/day/account**).

### Stage C — Gradual Cohort Expansion
Do **not** expand beyond Tripoli Dentistry Year 2 until:
- Zero P0/P1 blockers remain
- Pilot telemetry (completion, rescue rate, unscheduled minutes, AI latency/spend, RAM/5xx) is signed off by the owner
- Real iPhone Safari + iPad WebKit + offline/PWA device checks are signed off

---

## 5. Emergency Kill Switches & Rollback Procedure

### Level 1 — Disable Paid AI Only (Instant, Zero Data Loss)
- **Admin 3.0 UI:** Study Plan 3.0 → AI, Cost & Ops → **Pause Global AI (Kill Switch)** (requires `study_plan.rollout` + audit reason).
- **API:** `POST /api/v1/operations/admin/study-plan/ai-telemetry` with `{"ai_monthly_budget_approved": false, "reason": "<incident reason>"}`.
- **Effect:** Immediate fail-closed stop to external Cloudflare AI calls; Study Plan 3.0 deterministic scheduling, 48h local fallback reports, and deterministic assistant continue normally.

### Level 2 — Disable Study Plan 3.0 for a Cohort (Instant, Zero Data Loss)
- **Admin 3.0 UI:** Study Plan 3.0 → Cohort Rollout → uncheck `enabled` for the cohort + save with audit reason.
- **API:** `PUT /api/v1/operations/admin/study-plan/rollouts` with `{"cohort_id": "<uuid>", "enabled": false, "shadow_mode": false, "ai_enabled": false, "assistant_enabled": false, "reason": "<incident reason>"}`.
- **Effect:**
  - `/api/v1/study-plan/v3/*` immediately returns `403` for that cohort.
  - `StudyPlanEntry.jsx` seamlessly falls back to v1/v2 `StudyPlan.jsx` on next load/focus.
  - All `StudyEvidence`, completed `StudyPlanItem`, `TaskPoolItem`, and `PlanRevision` records remain intact.
  - Never wipe student IndexedDB or PWA caches on rollback.

### Level 3 — Rollback Planner Config Version (Instant, Audited)
- **Admin 3.0 UI:** Study Plan 3.0 → Planner Configs → **Rollback** on the active version (requires `study_plan.manage` + audit reason).
- **Effect:** Marks the version `rolled_back` so `active_planner_config()` resolves to the prior published version or built-in defaults.

### Level 4 — Student Future-Only Revision Rollback
- Students can roll back any unwanted replan via **Plan → Revision History → Roll Back Future** (`POST /api/v1/study-plan/v3/revisions/<id>/rollback`).
- Restores only future uncompleted tasks; never erases completed items or `StudyEvidence`.

### Level 5 — Application Image Rollback
- Because all 4 schema migrations are strictly additive/expand-only, rolling back container images to the prior release digest does **not** require destructive `migrate` reversal or restoring an older database dump over newer student progress.

---

## 6. Hard Stop / Abort Triggers

Immediately execute Level 1 or Level 2 rollback if any of the following occurs:
- Any loss of student progress or `StudyEvidence`
- Cross-account data leak or entitlement bypass (`questions-only`/`expired` gaining v3 write/read access)
- Duplicate XP award on retry or manual completion
- Scheduled tasks exceeding configured daily cap or silently moving pinned/manual tasks
- Auth/session/notification starvation or sustained 5xx errors
- Host OOM, swap thrashing, or `MemAvailable` sustained below safe margin
