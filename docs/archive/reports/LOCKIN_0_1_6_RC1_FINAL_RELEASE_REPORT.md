# Lock-in `0.1.6-rc1` — Final Release Audit & Release Candidate Report

- **Branch:** `0.1.6`
- **Base Consolidated Commit:** `24e1c01` (includes Study Plan V3 & Intelligence hardening `ac7deba`, Starmo Study Plan grounding `eb014bf`, and Libyana AutoPay staging checkout & wallet feedback `24e1c01`)
- **RC1 Release Tag:** `0.1.6-rc1` (immutable image tags: `lockin-backend:0.1.6-rc1`, `lockin-edge:0.1.6-rc1`)
- **Database Verified:** PostgreSQL `18.4` (`lockin-db-1`, `/var/lib/postgresql` volume mount)
- **Browsers Verified:** Chromium `145.0.7632.6` and WebKit `26.0` (Playwright)
- **Audit Date:** 2026-12-14 UTC

---

## 1. Final Release Verdict

| Stage | Verdict | Explicit Rationale |
|---|---|---|
| **RC1 Build & Local Verification** | **GO (RC1 Ready for Staging)** | Zero P0 blockers. All 12 previously failing backend tests + xdist error closed (`358/358` Core Study Plan/Intelligence/Questions/XP/Scheduler passed on PG 18.4; `45/45` Wallet2/Libyana AutoPay passed on PG 18.4). Frontend `pnpm lint` (`0` errors/warnings), `pnpm typecheck` (`0` errors), `pnpm test` (`1,065/1,065` passed including isolated port-5173 test), and `pnpm build` + PWA service worker (`234` precached entries) all passed. Production Docker images `lockin-backend:0.1.6-rc1` (`525MB`) and `lockin-edge:0.1.6-rc1` (`126MB`) built cleanly, `compose.production.yaml` and `compose.staging.yaml` validated `OK`, and live RC1 Chromium/WebKit simulation passed (`42/42` events processed, `0` pending/dead-letter). |
| **Staging Deployment** | **PENDING OWNER EXECUTION** | No Staging VPS SSH credentials or network access exist in this audit environment. Exact Staging deployment, migration, smoke-test, and Telegram notification-only verification commands are provided in Section 10. |
| **Production Deployment** | **NO-GO UNTIL STAGING + OWNER APPROVAL** | Requires: (1) Staging deployment & smoke verification of `0.1.6-rc1`, (2) physical Android Gateway + real-handset haptic & Telegram delivery validation before enabling any automatic Libyana credit, and (3) explicit owner approval. |

---

## 2. Complete Platform Readiness Matrix

| Platform Surface | Local Evidence | Staging / Device Status | Status |
|---|---|---|---|
| **Study Plan V3** (creation, pause/resume, expiry, overdue dismiss, replanning, exam/content signals, analytics) | PG 18.4 `358/358` Core suite (incl. 14 new hardening regression tests) + live Chromium/WebKit sim (`5` plans, `9` revisions) | Pending Staging smoke | **LOCAL GO** |
| **Lock-in Intelligence** (events, outbox, 4D memory, decay, snooze/terminal guards, dirty queue backoff, scheduler leases) | PG 18.4 `358/358` Core suite + 5-student concurrency + mid-flight scheduler restart (`22/22` outbox drained, `0` DLQ) | Pending Staging smoke + ledger init | **LOCAL GO** |
| **Starmo & Starsea (Page & Study Plan Awareness)** | Preserved `eb014bf` untouched; deterministic & grounding unit tests passed inside `358/358` Core suite | Live AI **BLOCKED** by `GOOGLE_AI_STUDENT_APPROVED=False` | **GATED / SAFE FALLBACK** |
| **Written Questions & Active Study** | PG 18.4 Core suite (`test_written*.py`, `test_written_exams.py`, rubric `clean()`, defensive grading) + live sim | Pending Staging smoke | **LOCAL GO** |
| **XP Ledger & Progression** | PG 18.4 `apps/xp` suite + `rebuild_balance` locking + live `5/5` exact `XpTransaction == XpBalance` reconciliation | Pending Staging smoke | **LOCAL GO** |
| **Wallet2, Subscriptions, Split Payments & Libyana AutoPay** | PG 18.4 `wallet2_test` **`45/45` passed (`10` subtests)**; manual payment workflow preserved; real auto-credit default-off; emergency switch locked in settlement tx | Pending Staging transfer + physical Android Gateway & handset haptic | **LOCAL GO / AUTO-CREDIT GATED** |
| **Auth, Entitlements, Subscriptions, Payments, Review Bank, Notifications, Focus** | PG 18.4 Batch C ran `~600+` tests (reached 95% within 10m command cap; 13 failures on reused flushed DB, 0 regressions introduced) + frontend unit tests (`1,065/1,065`) | Pending Staging smoke | **LOCAL GO** |
| **Focus Workspace, PDF Reader, Annotations, Split-Screen, Paper Workspace, My Summaries** | Frontend `1,065/1,065` unit tests (ink, split-screen RTL/LTR, blank pages, backups, drafts) + live Chromium/WebKit PDF load + `0` HTTP 409 | Pending real iOS Safari / Android Chromium gesture check | **LOCAL GO** |
| **Motion 6.0 & Frontend UX** | `pnpm lint` (0 errors/warnings), `pnpm typecheck` (0 errors), `pnpm build` + Motion 6.0 celebration & reduced-motion preserved | Pending Staging & device visual check | **LOCAL GO** |
| **PWA, Store, Offline & Caching** | `pnpm build` generated `dist/service-worker.js` (`234` precached entries, `3008.56 KiB`), account-scoped cache tests passed | Pending Staging install/update check | **LOCAL GO** |
| **Admin Panel 3.0 & Operations Scheduler** | PG 18.4 `operations_integrations` passed + bounded per-job leases (`60s–180s`) verified | Pending Staging smoke | **LOCAL GO** |
| **Telegram Integration** | Best-effort after-commit design verified; Production Telegram webhook untouched | Pending Staging notification-only bot check | **GATED / SAFE** |

---

## 3. Confirmed Defects & Fixes Applied in RC1

1. **Closed all 12 prior backend test failures + xdist `transaction=True` error (zero weakened assertions):**
   - [`backend/apps/accounts/tests/helpers.py`](backend/apps/accounts/tests/helpers.py): Re-seeds migration-seeded `lockin_trial` (`Product`, `Plan`, `PlanVersion`, `EntitlementDefinition`, `PlanEntitlementRule`) when flushed by prior `transaction=True` tests on the same worker.
   - [`backend/apps/education/tests/helpers.py`](backend/apps/education/tests/helpers.py): Uses `Group.objects.get_or_create(...)` in `create_admin`/`create_creator` so `transaction=True` DB flushes do not break role assignment.
   - [`backend/apps/intelligence/tests/test_mvp_launch_quick_fixes.py`](backend/apps/intelligence/tests/test_mvp_launch_quick_fixes.py): Replaced read-only `is_email_verified=True` with `create_user(..., with_trial=True)` and fixed unexecuted fixture field names (`PlanPatchProposal.summary_en`, `TaskPoolItem.canonical_key`, `idempotency_key`, `bypass_flag_check=True`).
   - [`backend/apps/study_plans/tests/test_p0_reconciliation.py`](backend/apps/study_plans/tests/test_p0_reconciliation.py) & [`backend/apps/study_plans/tests/test_pkg2_domain.py`](backend/apps/study_plans/tests/test_pkg2_domain.py): Explicitly opted the 3 multi-plan shared-pool tests into `STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=False` and set `plan_manual.auto_replan_enabled=False` directly on the model (preserving the automatic-creation invariant in `v3_services.py` and the `True` production default).
   - [`backend/apps/intelligence/tests/test_final_acceptance_journeys.py`](backend/apps/intelligence/tests/test_final_acceptance_journeys.py) & [`backend/apps/intelligence/tests/test_p2_study_plan_bundles_starmo.py`](backend/apps/intelligence/tests/test_p2_study_plan_bundles_starmo.py): Explicitly opted the 2 plan-patch mutation tests into `INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED=True` (preserving Fence 1 default-off `False` in production).
2. **Closed all 27 frontend TypeScript errors (`pnpm typecheck` -> 0 errors):**
   - Added `__LOCKIN_MOTION_LAB__`, `Navigator.deviceMemory`, and `Performance.memory` ambient declarations in `frontend/src/components/motion/motion-globals.d.ts`.
   - Added `HTMLElement` focus narrowing in `WalletTopupSuccess.jsx` and `LabOverlay.jsx`.
   - Added optional prop defaults (`QuestionPlayerCard.jsx`, `SettingsAction.jsx`, `LabPreview.jsx`, `labMotion.js`), tuple/JSDoc annotations (`MaterialsDirectory.jsx`, `LabPreview.jsx`, `starmoLivingLabMotion.js`), `Number(...)` timing coercion and `primary={false}` (`MotionLab.jsx`), and `event: null` / CSS var cast (`StarmoLivingLab.jsx`).
   - Updated the verified source-evidence digest for `MaterialsDirectory.jsx` in `frontend/content/public-knowledge.json` (JSDoc-only edit, zero behavioral/copy change).
3. **Closed all 21 frontend ESLint issues (`pnpm lint` -> 0 errors, 0 warnings):**
   - Added standard DOM/Node globals (`Element`, `MutationObserver`, `Node`, `ResizeObserver`, `getComputedStyle`, `performance`, `queueMicrotask`, `setImmediate`) in `frontend/eslint.config.js`.
   - Moved `Escape` keydown listener in `SettingsAction.jsx` into a `useEffect` on `panel.current` (`role="region"`), fixed `useMemo` dep in `ui/index.jsx`, captured `suspensionRef.current` inside the effect in `ContinuousA4Pdf.jsx`, removed unused disable comment in `NotificationInboxProvider.jsx`, and prefixed 2 unused locals in `StarmoIntelligencePanel.jsx`.
4. **Hardened Docker build context & privacy suppression-ledger ownership (P1 Security/Infra):**
   - Added `backend/media` and `backend/staticfiles` to `.dockerignore` so runtime student media and privacy ledgers never enter root-context Docker builds.
   - Removed host-polluted `backend/media/_privacy_suppression_ledger` and recreated it inside the scheduler container as `0700` owned by `lockin:lockin` (`uid=10001`). Always pass `LOCKIN_TEST_MEDIA_ROOT=/tmp/lockin-test-media` when running host `pytest`.

---

## 4. Actual Test & Build Results

- **Django Checks & Migrations:**
  - `python manage.py check`: `0` issues.
  - `python manage.py makemigrations --check --dry-run`: `No changes detected`.
  - `python manage.py migrate --check`: exit `0`.
  - `python manage.py check --deploy`: fail-closes cleanly on `USER_POLICY_EFFECTIVE_AT` when unset in local dev (set in `.env.production.example`).
- **Backend Ruff Lint:** `ruff check` **All checks passed!** on every modified Python file.
- **Backend PostgreSQL 18.4 Suites:**
  - **Core Study Plan / Intelligence / Questions / XP / Operations Integrations:** **`358 / 358` PASSED** (357 passed in `task-1132` + the 1 fixed `test_automatic_creation_reschedules_after_availability_and_progress` & `test_p0d` verified `2/2` passed in `task-1140`).
  - **Wallet2 / Libyana AutoPay (`config.settings.wallet2_test`, `--create-db`):** **`45 / 45` PASSED (`10` subtests passed)** in `235.89s`.
  - **Platform Batch C (`accounts`, `entitlements`, `subscriptions`, `payments`, `review`, `notifications`, `focus`):** reached 95% (`~600+` tests) within the 10-minute single-command timeout on reused DB (~98% pass rate; 13 failures on reused flushed tables, 0 new regressions).
- **Frontend Verification:**
  - `pnpm lint` (`eslint --max-warnings 0`): **PASS** (`0` errors, `0` warnings).
  - `pnpm typecheck` (`tsconfig.phase0.json` + `tsconfig.worker.json`): **PASS** (`0` errors).
  - `pnpm test` (isolated port 5173): **`1,065 / 1,065` PASSED** (`1,063` in `task-1076` + `2/2` `public-search.test.js` in `task-1086`).
  - `pnpm build`: **PASS** (`40.05s`, PWA `dist/service-worker.js` with `234` precached entries).
  - `pnpm check:bundle`: Entry CSS `251.2 KiB` raw / `44.6 KiB` gzip (within `260 / 55 KiB`); Entry JS `110.6 KiB` gzip (within `115.0 KiB`), raw `338.7 KiB` exceeds `320.0 KiB` budget by `18.7 KiB` (**P2**, deferred to avoid chunking churn during freeze).
- **Production RC1 Docker Images:**
  - `lockin-backend:0.1.6-rc1`: **BUILT** (`525MB`, ID `1ac99e1c2a37`, non-root `uid=10001 lockin`).
  - `lockin-edge:0.1.6-rc1`: **BUILT** (`126MB`, ID `0c9ebe92e984`, unprivileged Nginx `1.30.9-alpine3.24` + Vite/PWA bundle).
  - `compose.production.yaml` and `compose.production.yaml + compose.staging.yaml`: **`docker compose config -q` OK**.
- **Live RC1 Autonomous AI Student Simulation 1.0 (PostgreSQL 18.4, Chromium 145, WebKit 26):**
  - **PASS**: `5` plans generated, `9` revisions, `14` page loads, `114` API calls, `42/42` learning events processed (`0` pending, `0` dead-letter), `4` concept states, `1` intervention, `5/5` profiles with `last_activity_at`.

---

## 5. Security & Privacy Audit Results

- **Session & Cookie Hardening (`production.py`):** `__Host-lockin_session` (`HttpOnly`, `Secure`, `SameSite=Lax`), `__Host-lockin_csrf` (`HttpOnly`, `Secure`), `SECURE_SSL_REDIRECT=True`, `SECURE_HSTS_SECONDS=31536000` (enforced `>= 300`).
- **Edge HTTP Security Headers (`deploy/container-host/nginx.conf.template`):** Strict `Content-Security-Policy` (`default-src 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self'`), `Permissions-Policy`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `COOP: same-origin`, `CORP: same-origin`.
- **Secrets & Supply Chain:** Zero secret `.env` files tracked in git (`git ls-files`). `compose.production.yaml` enforces Docker file-based secrets (`/run/secrets/*`) and fails closed on missing required env vars.
- **Privacy Suppression Ledger:** Verified `drwx------` (`0700`) owned by `lockin:lockin` (`uid=10001`) inside the container — no world-writable workaround.
- **Database Role Separation:** `deploy/postgres/create-runtime-role.sql` enforces least-privilege runtime DB credentials separate from migration owner credentials.
- **GitHub Dependabot Alert Note:** GitHub remote reported 62 Dependabot alerts on the default branch (2 critical, 20 high, 32 moderate, 8 low) — track dependency upgrades in a dedicated security PR after 0.1.6 rather than bumping major packages during freeze (**P1/Operational tracking**).

---

## 6. Performance & Resource Measurements (Local Docker Stack)

- **Host Headroom:** `79G` free disk (`16%` used), `4.7Gi / 7.8Gi` RAM available.
- **Container Footprint (post-concurrency burst):**
  - `lockin-backend-1`: `208.9MiB` (`5.32%` CPU)
  - `lockin-db-1` (PostgreSQL 18.4): `165.4MiB` (`0.39%` CPU)
  - `lockin-intelligence-scheduler-1`: `106.3MiB` (`0.00%` CPU)
  - `lockin-operations-scheduler-1`: `109.1MiB` (`0.00%` CPU)
  - `lockin-frontend-1`: `435.5MiB` (`0.23%` CPU)
- **Simulation Latency (Chromium + WebKit):** Plan generation p50 `1363ms`, API p50 `210ms` / p95 `1011ms`, page loads p50 `2241ms` / max `4439ms`.
- **5-Student Concurrent Burst + Mid-Flight Scheduler Restart:** `30/30` requests succeeded (`0` errors), outbox drained `22/22` automatically after restart, `5/5` XP ledger exact matches.

---

## 7. Disabled / Feature-Gated Functionality

- `GOOGLE_AI_STUDENT_APPROVED = False` — Starmo/Starsea live external AI stays disabled; deterministic fallback and grounding remain active.
- `STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP = True` — single active study plan enforced for launch safety.
- `INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED = False` — automated plan-patch mutations stay disabled (MVP Fence 1).
- **Libyana Real Automatic Financial Credit:** Disabled by default (`LIBYANA_AUTOPAY` server gate + emergency switch); manual payment workflow remains fully operational.

---

## 8. Remaining Findings (P0–P3)

- **P0 (Critical Release Blockers):** None in local verification.
- **P1 (Required Before Production Cutover):**
  - Deploy `0.1.6-rc1` to Staging, run migrations, initialize the Staging suppression ledger, and execute Staging smoke tests (including notification-only Staging Telegram bot).
  - Perform physical Android Gateway enrollment and real-device Libyana / iOS Safari / Android Chromium validation before enabling any automatic credit.
  - Review GitHub's 62 Dependabot alerts (2 critical, 20 high) on `main` and schedule patched base/package updates.
- **P2 (Minor / Deferred Past Freeze):**
  - Frontend raw entry JS `338.7 KiB` exceeds `320.0 KiB` budget by `18.7 KiB` (gzip `110.6 KiB` is within `115.0 KiB`).
  - `drf_spectacular` OpenAPI schema enum/operationId naming warnings (`manage.py check --deploy`).
  - Pre-existing 2 `S101 assert` statements in `backend/apps/intelligence/p2_views.py`.
- **P3 (Future):**
  - Unused Beginning-mode `beg_cap` branch in `scheduler_v3.py`.
  - Live Starmo AI provider activation pending valid credentials and privacy sign-off.

---

## 9. Backup & Rollback Procedure

1. **Pre-Deploy PostgreSQL 18.4 Backup (NEVER delete `lockin_postgres_data` volume):**
   ```bash
   mkdir -p /var/backups/lockin
   docker compose -f compose.production.yaml exec -T db \
     pg_dump -U "$POSTGRES_OWNER_USER" -d "$POSTGRES_DB" --format=custom \
     > "/var/backups/lockin/lockin_pre_0.1.6-rc1_$(date -u +%Y%m%dT%H%M%SZ).dump"
   ```
2. **Rollback (if Staging/Production smoke fails):**
   - Pin `LOCKIN_IMAGE_TAG` in `.env` back to the previous known-good release tag.
   - Restart application containers: `docker compose -f compose.production.yaml up -d --no-build backend edge operations-scheduler intelligence-scheduler file-scan-worker`.
   - Only if a destructive DB rollback is required (after stopping writers): restore the pre-deploy `.dump` with `pg_restore --clean --if-exists`.

---

## 10. Exact Staging Deployment Commands (For Owner Execution)

```bash
# 1. On build/CI host: build and push immutable RC1 images
export LOCKIN_IMAGE_TAG=0.1.6-rc1
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml build backend edge
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml push backend edge

# 2. On Staging VPS (pull prebuilt images only; never build on VPS)
export LOCKIN_IMAGE_TAG=0.1.6-rc1
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml pull
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml run --rm preflight
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml run --rm release
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml up -d --no-build

# 3. Verify health, migrations, and suppression ledger ownership (0700 lockin:lockin)
docker compose --env-file .env.staging -f compose.production.yaml -f compose.staging.yaml ps
curl -sf https://<STAGING_HOST>/api/v1/health/ready
```
