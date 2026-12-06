# Lock-in 2.0 — Staging Validation, Release Gate & Rollback Runbook

**Candidate Branch:** `perf/full-stack-optimization-2.0`  
**Base (`0.1.6`):** `d5971f74` (includes `perf/backend-memory-optimization` at `ceae2514`)  
**Deployment Status:** Local development & isolated verification complete; **NOT pushed, NOT merged, NOT deployed** (awaiting explicit owner approval).

---

## 1. Local Verification Matrix (`PASS / FAIL / NOT RUN / BLOCKED`)

| Check | Status | Actual Observed Result |
|---|---|---|
| Frontend ESLint (`pnpm lint`, `--max-warnings 0`) | **PASS** | `0` errors, `0` warnings |
| Frontend Build & Bundle Budgets (`pnpm build && pnpm check:bundle`) | **PASS** | Entry JS `101.7 KiB` gz (`<=115`), Entry CSS `43.5 KiB` gz (`<=55`), Workbox precache **`1.83 MiB`** (`<=2.10 MiB` tightened budget, `66` entries) |
| Frontend Release Unit Tests (`pnpm test`) | **PASS (0 new regressions)** | **`989 / 995` passed** (`+5` new Optimization 2.0 tests passed; `6` pre-existing `0.1.6` failures unchanged: `public-knowledge-dev.test.js:12`, `public-search.test.js:92`, `pwa-icons.test.js:137,341,373`, `pwa-update-manager.test.js:542`) |
| Frontend TypeScript (`pnpm typecheck`) | **PRE-EXISTING FAIL (0 new errors)** | `26` pre-existing `0.1.6` errors (`VITE_WALLET_PILOT`, `WrittenExam*`, `NotificationBell`); `0` errors in modified files |
| Frontend Focus PDF E2E (`focus-pdf-geometry.spec.js`, `pdf-range-requests.spec.js` in Chrome) | **PASS** | **`3 / 3` passed (`24.6s`)**: 64 mixed/rotated pages + jumps + tablet rotation (`10.4s`), 11.6 MB scanned PDF pixels (`4.4s`), edge byte-range allowance (`6.6s`) |
| Frontend Lab Benchmarks (`bench/bench_frontend_lab.mjs`, 3 trials, quiet VM) | **PASS** | Cold Ready `-28.2%`, Cold LCP `-13.6%`, Cold Requests `-31.7%`, SW Precache `-69.2%` entries / `-27.7%` bytes, Mobile PDF Settled Canvas `-58.3%`, Mobile PDF TBT `-63.9%` |
| Backend Ruff (`ruff check` on all touched/new Python files) | **PASS** | `All checks passed!` |
| Backend Mypy (`mypy` on touched files) | **PASS (0 new errors)** | `0` errors in modified modules (`27` pre-existing errors in untouched `apps/entitlements/services.py` & lines 146+ of `free_access_policy.py`) |
| Django System & Migration Drift Check (`manage.py check`, `makemigrations --check --dry-run`) | **PASS** | `0` issues; `No changes detected` (`0` schema migrations) |
| Backend PostgreSQL 18.4 Pytest Suite (targeted + new 2.0 tests) | **PASS** | **`102 passed, 0 failed`** (`test_memory_optimizations.py` 10/10, `progress`, `biweekly` incl. real WeasyPrint PDF, `entitlements/test_free_access_window.py`, `written_exams`, `admin_list_query_budget`, `managed_active_study`); `3` pre-existing `0.1.6` Free-Access-V1 failures in `apps/subscriptions/tests/` unchanged |
| Backend Docker cgroup v2 Graduated Load (`c=6, 12, 24`) + `3,220`-req Soak | **PASS** | `0` errors, `0` OOM, `0` cgroup limit events; `256.2 MiB` settled / `257.4 MiB` peak at `c=12`; `150.6 MiB` anon settled across `3,220` reqs |
| Staging Isolation & Budget Tests (`scripts/staging/test_*.py`) | **PASS** | `17 / 17` passed (`960 MiB <= 1024 MiB` staging runtime budget, password-free entry, Mailpit `/__mail/` Basic Auth) |
| Compose & Nginx Config Validation (`docker compose config`, BREACH/gzip audit) | **PASS** | `compose.production.yaml` & `compose.staging.yaml` valid; `gzip on;` verified on `/`, `/home/`, `/en/home/`, `/assets/` and strictly absent from `/api/` and `location /` |
| Real Physical Devices (iPhone/iPad Safari + low-end Android) | **NOT RUN (local VM)** | Requires Staging deployment and physical device QA before Production sign-off |
| Extended 60–120 Minute Endurance Soak on Staging-Equivalent Host | **NOT RUN (local VM)** | Local VM completed `151 s / 3,220 req` soak; full 60–120 min soak must run on isolated staging hardware (never on production VPS) |
| Live Staging Deployment / `staging-images.yml` GHCR Build | **BLOCKED (awaiting owner approval)** | Do not push, build hosted CI, or deploy until owner explicitly approves |

---

## 2. Resource Budgets & Host Coexistence (`3916 MiB` VPS)

### Production (`compose.production.yaml`)
- `backend`: `mem_limit: 1536m`, `GUNICORN_WORKERS=2`, `GUNICORN_THREADS=8`, `GUNICORN_PRELOAD_APP=true`, `GUNICORN_MAX_REQUESTS=1000`, `GUNICORN_MAX_REQUESTS_JITTER=100`, `GUNICORN_MALLOC_TRIM_INTERVAL=50`, `POSTGRES_CONN_MAX_AGE=30`, `MALLOC_ARENA_MAX=2`, `MALLOC_TRIM_THRESHOLD_=131072`.
- `db` (when bundled): `mem_limit: 1g`, `shm_size: 256mb`.
- `edge`: `mem_limit: 256m` (with `open_file_cache` + static HTML gzip on `/`, `/home/`, `/en/home/`).
- `operations-scheduler`: `mem_limit: 512m`.
- One-shot `release`: `768m`; `preflight`: `512m`.

### Staging (`compose.staging.yaml`) — Strictly `<= 1024 MiB` Persistent Budget
- Persistent core stack: `db (256m)` + `backend (512m, 1w × 4t)` + `edge (64m)` + `mailpit (64m)` + `tunnel (64m)` = **`960 MiB <= 1024 MiB`** (enforced automatically by `scripts/staging/validate.py`).
- One-shot `release (512m)` and `preflight (384m)` run sequentially before `backend`/`edge` start.
- **Safety rules**: `scripts/staging/deploy_staging.sh` refuses deployment if `MemAvailable < 640 MiB` or free disk `< 2 GiB`, never touches `lockin-production` containers, preserves password-free staging entry with Basic Auth on `/__mail/`, and skips `pg_restore` if failure occurs before DB modification.

---

## 3. Staging Deployment Procedure (After Explicit Owner Approval)

1. **Build Immutable Staging Images via `Staging Images Workflow` (`.github/workflows/staging-images.yml`)**:
   - Push the approved commit to a `staging/**` branch (e.g. `staging/perf-2-0`):
     ```bash
     git push origin perf/full-stack-optimization-2.0:refs/heads/staging/perf-2-0
     ```
   - Wait for `.github/workflows/staging-images.yml` to publish:
     - `ghcr.io/ramihamed20/lockin-backend:staging-<40-hex-sha>`
     - `ghcr.io/ramihamed20/lockin-edge:staging-<40-hex-sha>`
2. **Capture Pre-Deploy Resource Baseline on VPS (Read-Only)**:
   ```bash
   sh scripts/production/resource-baseline.sh
   ```
   Confirm `MemAvailable >= 640 MiB`, `0` OOM kills, and healthy production containers.
3. **Deploy to Staging Only (as normal `lockin` operator user, never root)**:
   ```bash
   bash scripts/staging/deploy_staging.sh deploy staging/perf-2-0 <40-hex-sha>
   ```
4. **Staging Verification Checklist**:
   - [ ] Password-free staging entry works at `https://staging.lockin.ly/`; Mailpit at `/__mail/` prompts for Basic Auth.
   - [ ] `curl -sI -H "Accept-Encoding: gzip" https://staging.lockin.ly/` returns `Content-Encoding: gzip`; `curl -sI -H "Accept-Encoding: gzip" https://staging.lockin.ly/api/v1/health/live` returns **no** `Content-Encoding: gzip`.
   - [ ] Chrome DevTools & real iPhone/iPad Safari + mid/low-tier Android: verify cold Dashboard boot, PWA install (`66` precache entries), offline QR Card (`/home/`), PDF sheet open/scroll/pinch-zoom/pen/highlighter/annotations/export, Active Study, Review, Wallet/Subscription, and Arabic RTL.
   - [ ] Run `sh scripts/production/resource-baseline.sh` again: confirm `lockin-staging` stays `<= 960 MiB` total and `lockin-production` is completely unaffected.
   - [ ] Run extended load/soak test ONLY on an isolated non-production benchmark host (never stress staging on the production VPS).

---

## 4. Rollback Plan (Zero-Migration, Fully Reversible)

### Staging Rollback
- If `deploy_staging.sh` failed before migrations, it automatically restarts previous containers without DB restore.
- To roll back a completed staging deploy:
  ```bash
  bash scripts/staging/deploy_staging.sh rollback ~/staging-deploy-backups/<timestamp-dir>
  ```

### Production Rollback (If Ever Promoted After Staging Sign-Off)
1. Because Optimization 2.0 introduces **zero database schema migrations**, rollback is purely image tag + env restoration:
   - Restore previous immutable `LOCKIN_IMAGE_TAG` in `.env.production`.
   - If rolling back 1.0 Gunicorn tuning as well, restore `GUNICORN_WORKERS=3` and `POSTGRES_CONN_MAX_AGE=60`.
   - Recreate `edge` and `backend` via standard Compose release workflow.
2. Service Worker rollback is automatic: the prior `edge` image serves the prior `service-worker.js` with a fresh Workbox manifest revision, replacing the 2.0 cache on next navigation.
