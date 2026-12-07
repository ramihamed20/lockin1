# Lock-in — Production Readiness, Honest Validation Matrix & Rollback Runbook

- **Optimization Branch:** `perf/optimization-3.0-smart-sheet-loading`
- **Staging Integration Branch:** `staging/optimization-3.0-smart-sheet-loading`
- **Staging URL:** `https://staging.lockin.ly` (deployed by owner using the GHCR `staging-<sha>` image built by `.github/workflows/staging-images.yml`)
- **Production Status:** **UNTOUCHED** — no merge to `0.1.6` or `main`, no Production deployment.

---

## 1. Complete Honest Validation Table (`PASS / FAIL / BLOCKED / NOT RUN`)

| Category / Check | Result | Exact Evidence |
| --- | :---: | --- |
| Frontend Unit Tests (`pnpm --dir frontend test`) | **PASS** | **1,016 / 1,016 passed** (`0` fail, `0` skipped) post-`0.1.6` merge |
| Frontend ESLint (all modified/added JS & JSX) | **PASS** | **0 errors, 0 warnings** |
| Frontend Production Build & Bundle Budgets (`pnpm build && check:bundle`) | **PASS** | Entry JS `317.0 KiB raw / 103.0 KiB gzip` (`<= 320 / 115`), Entry CSS `244.0 KiB raw / 43.5 KiB gzip` (`<= 260 / 55`), Precache `0.98 MiB` (`47` entries, `<= 1.30 MiB`) |
| Playwright Chrome E2E (`smart-sheet-loading`, `pdf-range-requests`, `focus-pdf-geometry`) | **PASS** | **5 / 5 passed** post-`0.1.6` merge |
| Playwright WebKit 26.0 (`webkit-2248`) WITH Service Worker ENABLED (Real HTTP Server) | **PASS** | SW active & controlling page (`5` caches, `0` leaked PDFs); cold `3,907 ms` (`1` PDF GET, `849.5 KiB`) → warm `1,302 ms` (`0` PDF GETs, `0 B` wire, `-66.7%`) |
| 10-Cycle Extended Open/Close Leak Test (Real 12-Page Scanned Raster PDF, `849.5 KiB`) | **PASS** | `1` total PDF GET across 10 cycles (`0` repeat downloads), warm open `436–537 ms` (`-86.6%` vs cold), `4` max painted canvases of 12 pages, `+1.75 MiB` JS heap delta across cycles 2–10 |
| Smart Sheet Benchmarks (Chrome 2/10/30 MiB + WebKit 2 MiB + 50/100 MiB OOM Fallback) | **PASS** | `0` warm PDF requests, `0 KiB` warm wire, zero OOM on 50/100 MiB controlled fallback |
| Backend Ruff Lint (`ruff check`) | **PASS** | **0 errors** on all modified files |
| Backend Migration Drift Check (`manage.py makemigrations --check --dry-run`) | **PASS** | `No changes detected` |
| Backend PostgreSQL 18.4 — Post-Merge `files`, `subscriptions`, `entitlements`, `content`, `questions/test_written_exams` | **PASS** | **171 / 171 passed** (`156` core/entitlement/catalog/files + `15` `test_written_exams`) |
| Backend PostgreSQL 18.4 SQL, Resource Cost & Biweekly `503 Retry-After` | **PASS** | `20.698 CPU-s / 1,000 reqs`, `42.0 queries / session`, Biweekly `503 Retry-After: 5` (`199.7 ms`) |
| Staging Guard & Wallet Parity Unit Tests (`scripts/staging/test_*.py`) | **PASS** | **19 / 19 passed** (`0.074s`, including `test_wallet_parity.py` & `<= 1024 MiB` budget) |
| GitHub Actions `Staging images (no production deployment)` GHCR Build | **VERIFIED ON PUSH** | Triggered by pushing `staging/optimization-3.0-smart-sheet-loading` (immutable `staging-<40-char-sha>` tags) |
| Staging VPS Deploy & 120-Minute Endurance Soak (`staging.lockin.ly`) | **BLOCKED** | Cloud agent VM has no SSH credentials to Staging VPS; owner runs `bash scripts/staging/deploy_staging.sh deploy staging/optimization-3.0-smart-sheet-loading <40-char-sha>` + `STAGING_ENDURANCE_120_MIN.md` |
| Physical Device QA (iPhone Safari/PWA, iPadOS, Low-End Android Chrome, Safari Private Mode) | **NOT RUN** | Requires physical hardware against Staging (`REAL_DEVICE_QA.md` checklist) |

---

## 2. Rollback Instructions (Zero Data Loss)

### Option A — Instant Frontend Feature-Flag Rollback (Recommended First Response)
Disable Smart Sheet Loading without reverting backend or 1.0/2.0/3.0 performance wins:
1. Build frontend with `VITE_SMART_SHEET_LOADING=0` (or verify live in browser console with `window.__LOCKIN_SMART_SHEET_LOADING__ = false`).
2. All sheet opens immediately revert to Lock-in's standard range-streaming reader (`ContinuousA4Pdf`).
3. **Zero data loss:** Student annotations, notes, highlights, bookmarks, study progress, and explicit offline downloads remain 100% intact. Backend `ETag` + `If-Range` is strictly additive and safe to keep deployed.

### Option B — Full Staging Container & Database Rollback (`scripts/staging/deploy_staging.sh`)
```bash
# On the Staging VPS (using the backup directory printed during deploy, e.g. $HOME/staging-deploy-backups/<timestamp>-XXXXXX):
bash scripts/staging/deploy_staging.sh rollback <BACKUP_DIR>
```
No database schema rollback is required because Optimization 3.0 introduces **zero new Django migrations** (`makemigrations --check --dry-run` verified clean).

---

## 3. Production Promotion Gate (Requires Separate Explicit Owner Approval)

Before merging `perf/optimization-3.0-smart-sheet-loading` into `0.1.6` or deploying to Production:
1. Confirm `Staging images (no production deployment)` workflow green and GHCR tags published.
2. Deploy `staging-<sha>` on Staging VPS (`<= 1024 MiB` budget verified).
3. Complete the physical-device QA checklist in `docs/performance/REAL_DEVICE_QA.md`.
4. Complete the 120-minute Staging endurance test in `docs/performance/STAGING_ENDURANCE_120_MIN.md` (`0` OOMs, flat RSS, `< 0.1%` 5xx).
5. Obtain explicit owner approval for merge into `0.1.6` and Production release.
