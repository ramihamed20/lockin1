# Lock-in — Staging Validation Matrix & Release Readiness (Optimization 3.0)

- **Branch:** `perf/optimization-3.0-smart-sheet-loading`
- **Base `0.1.6` SHA:** `d5971f74927e3ee6f1e36e7a51b1be7bc417ea9d`
- **Integrated Prior Releases:** Backend Memory 1.0 (`ceae251409fa6153eaf27b0d240c67d3aa9090c0`), Full-Stack Optimization 2.0 (`98970b1dd89d5989be83d9588d057562195437bb`)
- **Approval State:** Local development, tests, and benchmarks only. **No `git push`, no merge, no full CI trigger, no Staging deploy, and zero Production contact.**
- **Verdict:** **`GO FOR STAGING`** (ready for owner-approved push + `Staging Images Workflow` + Staging soak & real-device iOS/Android verification before Production).

---

## 1. Honest Verification Matrix (`PASS / FAIL / NOT RUN / BLOCKED`)

| Check / Suite | Scope & Environment | Result | Evidence / Exact Counts |
| --- | --- | :---: | --- |
| **Frontend Unit Tests (`pnpm test`)** | Node 22 (`frontend/scripts/run-release-tests.mjs`), includes 6 reconciled `0.1.6` tests + 12 new 3.0 Smart Sheet & Adaptive Perf tests | **PASS** | **1,007 / 1,007 passed** (0 fail, 0 skipped) |
| **Frontend Production Build & Bundle Budgets (`pnpm build && pnpm check:bundle`)** | Vite 6 + Workbox `injectManifest` | **PASS** | Entry JS `317.1 KiB raw / 103.0 KiB gzip` (budget `320 / 115`), Entry CSS `244.0 / 43.5 KiB`, Workbox precache `0.98 MiB` (47 entries, budget `1.30 MiB`) |
| **Frontend ESLint (all modified/added JS & JSX)** | `pnpm --dir frontend exec eslint` | **PASS** | **0 errors, 0 warnings** |
| **Playwright E2E — Smart Sheet Loading (`e2e/smart-sheet-loading.spec.js`)** | Real Chrome (`/usr/bin/google-chrome`) against built `dist/` | **PASS** | **2 / 2 passed** (cold progress bar + SHA-256 verify + auto-open + warm `0` PDF requests; cancel keeps user on sheet list & never opens reader) |
| **Playwright E2E — PDF Range Requests & Focus Geometry (`e2e/pdf-range-requests.spec.js`, `e2e/focus-pdf-geometry.spec.js`)** | Real Chrome against `build:e2e` (production `dist/` immediately restored afterward) | **PASS** | **3 / 3 passed** (`5 / 5` combined E2E run) |
| **Frontend Lab Benchmark (`bench/bench_frontend_lab.mjs --trials 3`)** | Quiet VM, Chrome headless, 3 trials each across 5 scenarios | **PASS** | Mobile cold TBT `-26.5%`, dup APIs `1 → 0`, SW cache `-34.1%`, mobile PDF TBT `-54.6%`, desktop PDF TBT `-92.7%` & settled canvas `-44.4%` |
| **Smart Sheet Multi-Size Benchmark (`bench/bench_smart_sheet.mjs`)** | Chrome headless: `2 MiB` (3 trials), `10 MiB` (3 trials), `30 MiB` (1 trial) | **PASS** | `coldPdfRequestCount = 1` (no double download), `warmPdfRequestCount = 0`, `warmPdfWireKiB = 0`, warm reopen `711–836 ms` desktop / `1,981–2,142 ms` slow mobile (`7.4×–28.9×` speedup) |
| **Backend Ruff Lint (`ruff check`)** | All modified Python files + `bench/bench_resource_cost.py` | **PASS** | **0 errors** (`All checks passed!`) |
| **Backend Pytest on PostgreSQL 18.4 (`--create-db --no-cov`)** | `apps/files/tests/{test_delivery_cache,test_files,test_subscription_gate}.py` + `apps/subscriptions/tests/{test_entitlement_convergence,test_subscription_edges}.py` (includes 3 reconciled Free Access tests + new ETag/`If-Range` test) | **PASS** | **49 / 49 passed** on PostgreSQL 18.4 (`0` fail) |
| **Backend SQL & EXPLAIN Benchmark (`bench/bench_backend_queries.py --trials 5 --explain`)** | PostgreSQL 18.4 seeded with 2,000 learners, 192 PDFs, 1,536 questions, 10,794 progress rows | **PASS** | `catalog_materials`: 10 queries (0 dup); `review_bank`: 3 queries; `notifications_summary`/`xp_summary`/`entitlements_me`: 1 query each |
| **Backend Resource Cost & Biweekly PDF `503 Retry-After` (`bench/bench_resource_cost.py --rounds 10`)** | PostgreSQL 18.4, 110 session requests + lock saturation test | **PASS** | `20.698 CPU-s / 1,000 reqs`, `42.0 queries / session`, `99.2 KiB / session`; Biweekly PDF contention returns **`HTTP 503`** + **`Retry-After: 5`** in `199.7 ms` |
| **Pre-existing Legacy `0.1.6` Free-Access Drift Tests (Outside 3.0 Scope)** | `apps/entitlements/tests/test_access_permissions.py` (2), `test_trial_plan_configuration.py` (4), `apps/content/tests/test_catalog_workspace.py` (1), `test_sheet_editions.py` (2) | **FAIL (Pre-existing on `0.1.6`)** | 9 pre-existing legacy tests written before `0.1.6` Free Access v1 / auto-trial removal; unrelated to 3.0 changes, recorded transparently |
| **Playwright WebKit Benchmark & E2E** | VM has `/opt/ms-playwright/webkit-2388`, repo Playwright expects `webkit-2248` | **BLOCKED** | Binary/protocol revision mismatch on local VM (`webkit-2248` vs `webkit-2388`); run on Staging / macOS Safari or after matching Playwright WebKit build |
| **Real Physical Hardware QA (iOS Safari, iPadOS Touch/Pinch, Older Android Chrome, Safari Private Mode)** | Requires real mobile devices against Staging HTTPS | **NOT RUN** | Must execute on Staging before Production promotion |
| **Staging 60–120 min Soak & 1024 MiB Container Budget Verification** | Requires owner-approved Staging deployment (`Staging Images Workflow`) | **NOT RUN** | Must execute on Staging VPS (`2w × 8t`, `GUNICORN_MALLOC_TRIM_INTERVAL=50`, `MALLOC_ARENA_MAX=2`) |

---

## 2. Rollback Verification

- **Flag-only instant rollback:** `VITE_SMART_SHEET_LOADING=0` (build-time) or `window.__LOCKIN_SMART_SHEET_LOADING__ = false` (runtime) — verified by unit test in `frontend/tests/smart-sheet-loading.test.js` and clean code path in `useSmartSheetOpen.js` & `SmartPreparedPdf.jsx`.
- **Preserved student data on rollback:** Annotations, notes, highlights, bookmarks, study progress, and explicit offline downloads remain untouched in IndexedDB/Cache Storage and server snapshots.
- **Backend compatibility:** Strong `ETag` and RFC 9110 `If-Range` in `ManagedFileView` are strictly additive and safe to leave deployed even if the frontend flag is toggled off.

---

## 3. Staging Deployment Checklist (Pending Owner Approval)

1. Owner reviews commits on `perf/optimization-3.0-smart-sheet-loading` and approves push.
2. Push branch and trigger **`Staging Images Workflow`** only (never full CI or Production deploy).
3. Verify Staging runtime invariants:
   - Staging backend container memory limit stays `1024 MiB` across container recreate, steady-state RSS `< 350 MiB`, zero OOM events.
   - Password-free Staging entry and protected Mailpit remain intact.
   - Production containers are never stopped or mutated.
4. Execute Staging manual & device checks:
   - Real iOS Safari + iPadOS Safari + Safari Private Browsing (verify `storage_unavailable` → "Open without saving" fallback, touch/pinch zoom, Arabic RTL progress bar).
   - Real Android Chrome on 3G/Slow 4G (cold download progress, disconnect/reconnect `If-Range` + `206` resume, warm instant reopen with 0 PDF requests in DevTools, cancel & switch-sheet race, logout purge + second-account isolation, Settings "Clear cached sheets only").
   - 60–120 minute Staging soak monitoring backend RSS, cgroup memory limit events, S3 GET/Range ratio, and p95/p99 latency.
5. Only after all Staging checks pass, request explicit owner approval for merge into `0.1.6` / Production release.
