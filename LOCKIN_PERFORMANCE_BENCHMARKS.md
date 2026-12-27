# Lock-in 0.1.7 — Performance Benchmarks & Verification Results

All measurements below were captured directly on branch `perf/0.1.7-deep-performance-optimization` vs. `0.1.7` baseline `b9525a8`. Unmeasured staging/production metrics are explicitly marked.

---

## 1. Frontend Build, Bundle & Precache Benchmarks (Measured)

| Metric | Baseline (`b9525a8`) | After Optimization | Change | Budget (`gate-policy.json`) |
|---|---:|---:|---:|---:|
| Entry JS Raw (`index` + `react-vendor`) | `281.04 KiB` | `281.53 KiB` | `+0.49 KiB` (+0.17%) | `≤ 320.0 KiB` (PASS) |
| Entry JS Gzip | `92.88 KiB` | `92.93 KiB` | `+0.05 KiB` (+0.05%) | `≤ 115.0 KiB` (PASS) |
| Entry JS Brotli | `81.03 KiB` | `81.10 KiB` | `+0.07 KiB` (+0.09%) | — |
| Entry CSS Raw | `179.55 KiB` | `179.55 KiB` | `0.00 KiB` | `≤ 220.0 KiB` (PASS) |
| Entry CSS Gzip | `32.01 KiB` | `32.01 KiB` | `0.00 KiB` | `≤ 42.0 KiB` (PASS) |
| Entry CSS Brotli | `26.27 KiB` | `26.27 KiB` | `0.00 KiB` | — |
| **`Settings.js` Chunk Raw** | `103.45 kB` | **`39.92 kB`** | **-61.4%** | — |
| **`Settings.js` Chunk Gzip** | `29.12 kB` | **`12.01 kB`** (`11.7 KiB`) | **-58.8%** | `≤ 15.0 KiB` (PASS) |
| **`CatalogFocusWorkspace.js` Raw** | `501.47 kB` (`489.7 KiB`) | **`463.51 kB`** (`452.6 KiB`) | **-7.6%** | — |
| **`CatalogFocusWorkspace.js` Gzip** | `154.03 kB` (`150.4 KiB`) | **`143.01 kB`** (`139.7 KiB`) | **-7.1%** | `≤ 150.0 KiB` (PASS) |
| **`CatalogFocusWorkspace.css` Raw** | `253.6 KiB` | **`243.9 KiB`** | **-3.8%** | — |
| **`WalletPilot.js` Chunk Raw** | `26.07 kB` | **`24.28 kB`** | **-6.9%** | — |
| **`WalletPilot.js` Chunk Gzip** | `8.78 kB` | **`8.11 kB`** | **-7.6%** | — |
| **Authenticated Boot Lazy Depth** | `6` serial hops | **`1` parallel load** | **-83.3% serial hops** | — |
| **Workbox Precache Entries** | `178` entries | **`162` entries** | **-16 entries (-9.0%)** | `≤ 165` entries, `≤ 1.65 MiB` (PASS, `1.37 MiB`) |
| Vite Production Build Time | `24.23s` | **`12.69s`** | — | — |

---

## 2. Backend PostgreSQL 18 Query-Count, `EXPLAIN (ANALYZE, BUFFERS)` & `pgbench` Benchmarks (Measured)

| Benchmark / Endpoint | Baseline | After Optimization | Improvement | Verification |
|---|---:|---:|---:|---|
| Authenticated `request.user` hydration (`cohort` + `program`) | `3` SQL queries | **`1` SQL query** | **-66.7%** | `test_lockin_model_backend_preloads_cohort_and_program` (PG18) |
| 3 live `entitlement_decision()` calls in one request | `4` SQL queries | **`2` SQL queries** | **-50.0%** (up to **-85%** on 7-call routes) | `test_entitlement_decision_memoizes_live_grants_and_invalidates_on_write` (PG18) |
| `StudyPlanV3` permission + 2 config reads in one request | `3+` SQL queries | **`1` SQL query** | **-66.7%** | `test_study_plan_v3_config_memoizes_within_request_and_invalidates_on_write` (PG18) |
| `sync_annotations` (25-stroke batch under `select_for_update`) | `259` SQL queries | **`9` SQL queries (`O(1)` flat)** | **-96.5%** | `test_focus_annotation_sync_query_count_is_constant_for_large_batches` (PG18) |
| `EntitlementGrant` active query (`entitlement_user_active_idx`) | Cost `36.23`, idx `0.047ms` | Cost **`13.76`**, idx **`0.007ms`** | **-62.0% cost / -85% idx scan** | PG18 `EXPLAIN (ANALYZE, BUFFERS)` (4,800 rows) |
| `AccountSession` 24h active query (`acc_session_seen_exp_idx`) | Cost `66.30`, `0.209ms`, `43` buffers | Cost **`8.24`**, **`0.045ms`**, **`8` buffers** | **-78.5% time / -81.4% buffers** | PG18 `EXPLAIN (ANALYZE, BUFFERS)` (2,400 rows) |
| `LiveRankingView` (400 participants, 12,000 facts) | `15.44ms` (`400` rows to Python) | **`13.04ms`** (`≤ 101` rows to Python) | **-15.5% time, O(1) row transfer** | PG18 benchmark + `apps/rankings/tests/test_live.py` (11/11) |
| `pgbench -i -s 15` PK index build (`1g` RAM container) | `2.85s` (default PG18) | **`0.72s`** (tuning candidate) | **-74.7%** | Local Docker PG18 (`190.2 MiB / 1 GiB` RAM) |
| `GET /api/v1/notifications/summary` (unchanged `revision`) | `200 OK` full JSON | **`304 Not Modified`** | **0-byte body on cache hit** | `test_notification_summary_supports_etag_304` (PG18) |
| `GET /api/v1/files/<avatar_id>/view` (privacy invariant) | `private, no-store` | **`private, no-store` (preserved)** | Security invariant intact | `test_avatar_managed_file_preserves_private_no_store_policy` (PG18) |

---

## 3. Validation Suite Results

| Suite | Result | Details |
|---|---|---|
| Frontend `pnpm lint` (`eslint --max-warnings 0`) | **PASS** | 0 errors, 0 warnings |
| Frontend `pnpm typecheck` (`tsc` phase0 + worker) | **PASS** | 0 errors |
| Frontend `pnpm test` (`node:test`) | **PASS** | **1,144 / 1,144 passed** (`0` failed) |
| Frontend `pnpm build` + `pnpm check:bundle` | **PASS** | All entry JS/CSS, route chunk (`CatalogFocusWorkspace`, `Settings`), and Workbox budgets green |
| Backend `ruff check .` & `ruff format --check .` | **PASS** | 0 errors, 1,150+ files formatted |
| Backend `mypy` (all modified modules) | **PASS** | 0 errors |
| Backend Phase Zero Regression Suite (PostgreSQL 18) | **PASS** | **193 / 193 passed** (`0` failed) across auth, OAuth, Telegram OIDC, Passkey, QR, sliding sessions, security regressions, subscription gate, lofi/private files, admin HTTP, planner |
| Backend Rankings + Performance Guardrails (PostgreSQL 18) | **PASS** | **11/11** `test_live.py` + **7/7** `test_performance_wave_0_1_7.py` passed (`0` failed) |

---

## 4. Metrics Explicitly Unavailable / Not Measured Locally

The following metrics require a live staging VPS or real mobile hardware and were **not** fabricated:
- Staging k6 API latency (`p50`, `p95`, `p99` under concurrent VUs).
- Real-device Core Web Vitals (`LCP`, `INP`, `CLS`, `TTFB`, lab `TBT`) and iOS/iPadOS Safari memory profiler traces.
- Production container CPU, RAM, and disk I/O telemetry under `FILES_X_ACCEL_REDIRECT_ENABLED=true`.
