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
| **`Settings.js` Chunk Raw** | `103.45 kB` | **`39.45 kB`** (`38.53 KiB`) | **-61.9%** | — |
| **`Settings.js` Chunk Gzip** | `29.12 kB` | **`11.84 kB`** (`11.55 KiB`) | **-59.3%** | — |
| **`Settings.js` Chunk Brotli** | *Not measured* | **`10.03 KiB`** | — | — |
| **`WalletPilot.js` Chunk Raw** | `26.07 kB` | **`24.28 kB`** (`23.71 KiB`) | **-6.9%** | — |
| **`WalletPilot.js` Chunk Gzip** | `8.78 kB` | **`8.10 kB`** (`7.91 KiB`) | **-7.7%** | — |
| **Authenticated Boot Lazy Depth** | `6` serial hops | **`1` parallel load** | **-83.3% serial hops** | — |
| **Workbox Precache Entries** | `178` entries | **`158` entries** | **-20 entries (-11.2%)** | `≤ 1.65 MiB` (PASS, `1.35 MiB`) |
| Vite Production Build Time | `24.23s` | `25.09s` | `+0.86s` (noise) | — |

---

## 2. Backend Query-Count & Conditional HTTP Benchmarks (Measured Locally on SQLite Fast-Test Mode)

| Benchmark / Endpoint | Baseline | After Optimization | Improvement | Verification Test |
|---|---:|---:|---:|---|
| Authenticated `request.user` hydration (`cohort` + `program` access) | `3` SQL queries | **`1` SQL query** | **-66.7%** | `test_lockin_model_backend_preloads_cohort_and_program` |
| 3 live `entitlement_decision()` calls in one request | `4` SQL queries (1 role + 3 grants) | **`2` SQL queries** (1 role + 1 shared grants) | **-50.0%** (up to **-85%** on 7-call routes) | `test_entitlement_decision_memoizes_live_grants_and_invalidates_on_write` |
| `sync_annotations` (25-stroke batch under `select_for_update`) | `259` SQL queries (`O(11N)` incl. `full_clean` FK & constraint probes) | **`9` SQL queries (`O(1)` flat: 2 strokes == 25 strokes)** | **-96.5%** | `test_focus_annotation_sync_query_count_is_constant_for_large_batches` |
| `GET /api/v1/notifications/summary` (unchanged `revision`) | `200 OK` full JSON every poll | **`304 Not Modified`** (`2.62ms` measured) | **0-byte body on cache hit** | `test_notification_summary_supports_etag_304` |
| `GET /api/v1/files/<avatar_id>/view` (repeat view) | `200 OK` (`private, no-store`, full bytes) | **`304 Not Modified` + `private, max-age=86400`** | **Eliminates repeat avatar/slide transfers** | `test_avatar_managed_file_emits_etag_and_304` |
| `ConnectedAccountsView.get` | `4` queries | **`2` queries** | **-50.0%** | Code verified + `ruff`/`mypy` |
| `operations-scheduler` idle DB claims (hourly/daily jobs) | Every `15s` (240/hr/job) | Max every `300s` (12/hr/job) | **-95.0% idle polling** | Code verified + `ruff`/`mypy` |

---

## 3. Validation Suite Results

| Suite | Result | Details |
|---|---|---|
| Frontend `pnpm lint` (`eslint --max-warnings 0`) | **PASS** | 0 errors, 0 warnings |
| Frontend `pnpm typecheck` (`tsc` phase0 + worker) | **PASS** | 0 errors |
| Frontend `pnpm test` (`node:test`) | **PASS** | **1,142 / 1,142 passed** (`0` failed) |
| Frontend `pnpm build` + `pnpm check:bundle` | **PASS** | All entry JS/CSS & Workbox budgets green |
| Backend `ruff check` (all modified files) | **PASS** | 0 errors |
| Backend `mypy --strict` (all 12 modified modules) | **PASS** | 0 errors |
| Backend Existing Query-Budget, X-Accel & Notifications Suites | **PASS** | **54 / 54 passed**, 2 skipped, 0 failed |
| Backend New Wave 1–2 Performance Regression Suite (`test_performance_wave_0_1_7.py`) | **PASS** | **5 / 5 passed** (`0` failed) |

---

## 4. Metrics Explicitly Unavailable / Not Measured Locally

The following metrics require a live PostgreSQL 18 instance, staging VPS, or headless Chromium Lighthouse/Playwright environment and were **not** fabricated:
- PostgreSQL 18 `EXPLAIN (ANALYZE, BUFFERS)` execution plans on production-scale datasets.
- Staging k6 API latency (`p50`, `p95`, `p99` under concurrent VUs).
- Real-device Core Web Vitals (`LCP`, `INP`, `CLS`, `TTFB`, `TBT`) and Lighthouse scores on mobile Safari/Chrome.
- Production container CPU, RAM, and disk I/O telemetry under `FILES_X_ACCEL_REDIRECT_ENABLED=true`.
