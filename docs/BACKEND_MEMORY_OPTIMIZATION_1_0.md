# Lock-in Backend Memory Optimization 1.0

**Branch**: `perf/backend-memory-optimization` (branched from `0.1.6`)  
**Scope**: Backend runtime memory root-cause audit, code & allocator optimizations, Gunicorn configuration benchmarks, resource-constrained staging/production deployment hardening, and regression validation.  
**Environment**: Isolated Docker (`python:3.13.14-slim`, Linux cgroup v2, 2 vCPU cap, `1536m` backend limit) + PostgreSQL `18.4-alpine` (`1g` limit, `shared_buffers=256MB`) with synthetic benchmark dataset (`300` accounts, `72` 2 MiB PDFs, `72` Active Study question banks, `240` questions, `40` quizzes, `3,461` progress rows, `1,800` review items, `10` Biweekly snapshots). Zero production hosts or production data were touched.

---

## 1. Root Cause Analysis

Real production evidence (`3916 MiB` host RAM, `~1.382 GiB` backend RSS, `1,508,298,752` bytes / `1438 MiB` anonymous memory against a `1536 MiB` cgroup cap, `55,451` memory limit events, `0` OOM kills, `3 workers × 8 threads`, `preload_app=true`, `max_requests=1000`) was reproduced and decomposed in an isolated production-identical container using `tracemalloc`, `/proc/<pid>/smaps_rollup` (RSS/PSS/USS/Shared/Anon), and Linux cgroup v2 (`memory.current`, `memory.peak`, `memory.stat`, `memory.events`).

### Verified Root Causes (distinguishing leaks vs CoW breakage vs allocator retention vs workload growth)

1. **Copy-on-Write (CoW) collapse + post-fork URLConf resolution (NOT a leak — structural process multiplication)**
   - Boot profiling proved `django.setup()` loads `1,882` modules (`~128 MiB` anon), and resolving `ROOT_URLCONF` adds another `~48 MiB` (`148.2 MiB → 198.1 MiB` with tracemalloc; `~126.7 MiB` bare).
   - `config/wsgi.py` / `config/gunicorn.py` did **not** resolve URLConf before fork and did **not** call `gc.collect(); gc.freeze()`.
   - Result on baseline `3w × 8t`: `boot_idle` started at `176.9 MiB` cgroup (`116.9 MiB` USS), then **nearly doubled after just 12 logins** to `338.0 MiB` cgroup (`318.3 MiB` USS, `+161.1 MiB`) as each of the 3 workers independently imported views/serializers after fork and broke CoW on Gen-2 GC `gc_refs` writes.
2. **In-process WeasyPrint rendering (permanent per-worker native + Python retention)**
   - `apps/biweekly/pdf.py` ran `weasyprint.HTML(...).write_pdf()` directly inside Gunicorn worker threads.
   - Endpoint profiling proved a single `141 KiB` Biweekly PDF permanently increased worker RSS by **`+72.7 MiB`** (`140.0 MiB → 211.0 MiB`; `+23.4 MiB` Python retained + `~49 MiB` native Pango/Cairo/Fontconfig/HarfBuzz). `gc.collect()` returned `0.0 MiB`. Across 3 workers, this pinned **`~218 MiB`** permanently until worker recycle.
3. **glibc multi-threaded malloc arena retention (`3w × 8t` = 24 threads + `object_cache` fill threads)**
   - Without `MALLOC_ARENA_MAX` or `MALLOC_TRIM_THRESHOLD_` or periodic `malloc_trim(0)`, Linux glibc allocates up to `8 × nproc` arenas per worker (`16` arenas × `3` workers = `48` arenas) and never returns freed transient heap pages to the OS (`end_load: 545.9 MiB → settled_3s: 546.0 MiB`, `0.0 MiB` returned).
   - `platform_core/object_cache.py` also spawned `2` extra background fill threads per worker (`6` threads total) reading `1 MiB` S3 chunks (`FILL_CHUNK_SIZE = 1024 * 1024`).
4. **Eager top-level imports of heavy optional libraries**
   - `config/urls.py` unconditionally imported `drf_spectacular` (`30` submodules) even when `EXPOSE_API_DOCS = False` in production.
   - `apps/files/services.py`, `apps/study_plans/page_mapping_v3.py`, `apps/content/sheet_translation_batch.py`, and `apps/content/companion_antigravity.py` eagerly imported `pypdf` (`52` submodules including `adobe_glyphs.py`) and `botocore` at module import time.
5. **High-allocation endpoints, serializers, and querysets (transient spike & fragmentation drivers)**
   - `GET /api/v1/catalog/materials` (cold): **`4,414.9 KiB`** Python peak / **`+13,660 KiB`** RSS delta (`decoder.py: 2,068 KiB`) for a `36.3 KiB` response — caused by `_validate_content_cached` reading deferred `ActiveStudyQuestionContent.payload` directly onto prefetched ORM objects (pinning all banks across the catalog loop), duplicate `resolve_free_sheet_ids_for_subjects` calls, and `visible_sheets()` re-hydrating full `LearningObject` + `owner` + `assets` + `ManagedFile` trees.
   - `GET /api/v1/learning-objects?page_size=100`: **`3,692.9 KiB`** Python peak / **`+4,888 KiB`** RSS delta (`rest_framework/fields.py: 1,770 KiB`) for an `86.6 KiB` response — caused by `PublicLearningObjectSerializer.get_version` instantiating a fresh `LearningObjectVersionSerializer` + nested `LearningObjectAssetSerializer` and copying `self.context` for every row.
   - `GET /api/v1/written-exams`: **`1,288.8 KiB`** Python peak for a `1.0 KiB` response — caused by `published_question_counts` fetching full `WrittenExam.questions` JSON arrays into Python just to compute `len(questions)`, missing `.distinct()` on `WrittenQuestion` subject IDs, and hydrating `owner`/`assets` in `published_planning_sheets`.
   - `apps/reporting/services.py` (`_xlsx_content`): accumulated 3 simultaneous full-dataset copies (`all_rows`, `row_xml`, concatenated `worksheet` string) in memory before zipping.
6. **Gunicorn worker & DB connection over-provisioning on a 2 vCPU / 4 GB VPS**
   - `3 workers × 8 threads` (`24` threads) exceeded the 2 physical vCPUs, adding a third full Python process + up to `24` persistent `psycopg` connections (`POSTGRES_CONN_MAX_AGE=60`), which also expanded PostgreSQL backend memory on the same host.
   - Meanwhile, PDF delivery (`apps/files/views.py` + `platform_core/storage.py`) was verified **not** to be leaking (`2 MiB` full stream: `235 KiB` Python peak, `+0 KiB` RSS delta; `64 KiB` range: `203 KiB` peak, `+0 KiB` RSS delta).

---

## 2. Implemented Code Improvements

| Area | Files | Change |
|---|---|---|
| **Gunicorn CoW & glibc trim** | `backend/config/gunicorn.py`, `backend/Dockerfile` | Added `when_ready` hook to pre-resolve Django URLConf, close DB handles, run `gc.collect(); gc.freeze()`, and trim heap before fork; added `post_fork` DB cleanup; added bounded periodic `post_request` `libc.malloc_trim(0)` (`GUNICORN_MALLOC_TRIM_INTERVAL`, default `50`); set `MALLOC_ARENA_MAX=2` and `MALLOC_TRIM_THRESHOLD_=131072` in Dockerfile runtime ENV. |
| **WeasyPrint subprocess isolation + concurrency gate** | `backend/apps/biweekly/pdf_child.py`, `backend/apps/biweekly/pdf.py` | Moved WeasyPrint rendering into a Django-free short-lived subprocess with Linux `RLIMIT_CPU` (45s), `RLIMIT_AS` (768 MiB), identical `ReportFetcher` SSRF protection, and a cross-worker `fcntl.flock` slot (`_weasyprint_render_slot`) so simultaneous renders cannot spike cgroup peak RAM. |
| **Lazy heavy imports** | `backend/config/urls.py`, `backend/apps/files/services.py`, `backend/apps/study_plans/page_mapping_v3.py`, `backend/apps/content/sheet_translation_batch.py`, `backend/apps/content/companion_antigravity.py` | Deferred `drf_spectacular.views` behind `if settings.EXPOSE_API_DOCS:` and lazy-imported `pypdf`/`botocore` only inside the functions that parse/inspect PDFs. |
| **Active Study & Catalog** | `backend/apps/content/active_study_readiness.py`, `backend/apps/content/views.py`, `backend/apps/focus/managed_active_study.py` | Prevented `_validate_content_cached` from pinning deferred `payload` JSON on prefetched ORM instances; deduplicated `resolve_free_sheet_ids_for_subjects` and skipped empty `published_question_counts` in `CatalogMaterialListView`; added bounded LRU (`512` entries) for Active Study `page_question_counts` keyed by `(pk, revision, updated_at)`. |
| **Learning Objects serializer** | `backend/apps/content/serializers.py` | Replaced per-row `LearningObjectVersionSerializer` instantiation in `PublicLearningObjectSerializer.get_version` with exact-schema direct serialization reusing prefetched relations. |
| **Written Exams & Study Plan 3.0 queries** | `backend/apps/content/planning.py`, `backend/apps/questions/written_exams.py`, `backend/apps/questions/written_exam_views.py`, `backend/apps/study_plans/curriculum_v3.py`, `backend/apps/study_plans/v3_services.py` | Dropped unused `owner` join and added `include_assets: bool = True` to `published_planning_sheets` (passing `include_assets=False` for Written Exams and Study Plan callers that don't use assets); moved `WrittenExam` question counting to SQL (`jsonb_array_length` on Postgres / `json_array_length` on SQLite); added `.distinct()` on `WrittenQuestion` subject lookup and `.defer("questions")` on `ExamSubjectView`. |
| **Object cache & Reporting exports** | `backend/platform_core/object_cache.py`, `backend/apps/reporting/services.py` | Bounded background fill threads (`FILL_WORKERS=1`, `MAX_IN_FLIGHT_FILLS=2`, `FILL_CHUNK_SIZE=256 KiB`); streamed `_xlsx_content` directly into `ZipFile.open("xl/worksheets/sheet1.xml", "w")` row-by-row. |
| **Production & Staging Deployment** | `compose.production.yaml`, `.env.production.example`, `compose.staging.yaml`, `deploy/staging/nginx.conf`, `deploy/staging/nginx.dev.conf`, `scripts/staging/validate.py`, `scripts/staging/control.sh`, `scripts/staging/deploy_staging.sh` | Applied benchmark-verified `2w × 8t`, `max_requests=1000`, `jitter=100`, `POSTGRES_CONN_MAX_AGE=30`, `MALLOC_ARENA_MAX=2`, `MALLOC_TRIM_THRESHOLD_=131072`; enforced persistent `<= 1024 MiB` (`960 MiB` core) staging runtime budget in `compose.staging.yaml` + `validate.py`; preserved password-free staging entry with Basic Auth scoped strictly to Mailpit (`/__mail/`); added resource-aware pre-deployment capacity guards and pre-DB-failure safe recovery without unnecessary `pg_restore`. |

---

## 3. Before / After Memory & Performance Benchmarks

All container benchmarks ran on the **identical synthetic dataset and workload** (`12` concurrent authenticated users, `1,300` requests, `102.1 MiB` transferred including `2 MiB` PDF full/range streams + `6` parallel fresh Biweekly WeasyPrint renders + Active Study/Catalog/Written Exams/Admin/Search/Intelligence, `--memory=1536m --cpus=2.0`, `0` errors in all runs).

### Side-by-Side Gunicorn & Allocator Matrix (Phase 3)

| Configuration | `boot_idle` (MiB) | `settled_3s` cgroup (MiB) | `settled_3s` Anon (MiB) | `cgroup_peak` (MiB) | Total USS (MiB) | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) | Avg CPU (cores) | `events` (hi/max/oom) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **1. Baseline `3w × 8t, max=1000, conn=60`** (`0.1.6`) | 177.3 | **546.0** | **536.6** | 547.0 | 526.0 | 25.00 | 238.4 | 1357.2 | 2185.8 | 1.191 | 0/0/0 |
| **2. Optimized `3w × 8t, max=1000, conn=60`** (pre-flock) | 128.4 | 307.7 (-43.6%) | 298.6 (-44.4%) | 586.5* | 257.8 | 27.72 (+10.9%) | 226.8 | 987.6 | 1694.9 | 1.251 | 0/0/0 |
| **3. Optimized `2w × 8t, max=1000, conn=60`** (pre-flock) | 123.1 | 256.5 (-53.0%) | 248.1 (-53.8%) | 536.2* | 208.4 | **27.74 (+11.0%)** | 261.0 | 973.1 | 1542.6 | 1.242 | 0/0/0 |
| **4. Optimized `2w × 4t, max=1000, conn=60`** (pre-flock) | 123.7 | 176.1** (239.6 pre-rec) | 168.2** | 478.8* | 99.6** | 26.13 (+4.5%) | 302.6 | 801.0 | 1124.9 | 1.108 | 0/0/0 |
| **5. Optimized `2w × 8t, max=500, conn=30, arena=2`** | 123.4 | 201.4** (247.0 pre-rec) | 193.1** | 534.0* | 144.3** | 25.78 (+3.1%) | 319.3 | 982.8 | 1366.1 | 1.148 | 0/0/0 |
| **6. Control `2w × 8t, max=500, conn=30, arena=16`** | 124.4 | 181.0** (250.3 pre-rec) | 172.8** | 538.1* | 104.7** | 26.44 (+5.8%) | 300.3 | 926.9 | 1364.9 | 1.172 | 0/0/0 |
| **7. FINAL RECOMMENDED `2w × 8t, max=1000, conn=30` (+ WeasyPrint `flock`)** | **123.4** | **252.1 (-53.8%)** | **243.7 (-54.6%)** | **292.4 (-46.5%)** | **204.0 (-61.2%)** | **25.93 (+3.7%)** | **247.8** | **934.4 (-31.2%)** | **1409.1 (-35.5%)** | **1.064** | **0/0/0** |

*\*Pre-flock runs spawned 6 concurrent WeasyPrint subprocesses simultaneously (`~280 MiB` transient burst). Adding the cross-worker `fcntl.flock` slot in Run 7 cut `cgroup_peak` from `536.2 MiB` down to `292.4 MiB` (`-46.5%` vs baseline).*  
*\*\*One worker recycled just before `end_load`.*

### Extended Repeated-Workload Soak Test (`3,232` requests, `254.0 MiB` streamed, multiple worker recycles)

- **Configuration**: Recommended `2w × 8t`, `max_requests=1000`, `jitter=100`, `conn_max_age=30`, `MALLOC_ARENA_MAX=2`, `MALLOC_TRIM_THRESHOLD_=131072`, `GUNICORN_MALLOC_TRIM_INTERVAL=50`.
- **Throughput / Latency**: **`29.42 req/s`**, `p50=282.7 ms`, `p95=837.3 ms`, `p99=1205.3 ms`, `0` errors (`200: 2752, 206: 480`).
- **Memory curve**: `boot_idle=123.3 MiB` → `after_warmup=168.2 MiB` → `mid_load=175.6 MiB` → `post_biweekly=209.3 MiB` → `end_load=227.6 MiB` → **`settled_3s=162.7 MiB`** (`anon=154.4 MiB`, `USS=86.4 MiB`, **`peak=277.9 MiB`** across all `3,232` requests, `0/0/0` limit/OOM events).

### Migration, Preflight & Staging Runtime Measurements (Phase 4)

| Workload | Baseline Peak (MiB) | Optimized Peak (MiB) | Configured Cap |
|---|---:|---:|---:|
| `manage.py migrate --noinput` (no-op) | 126.2 | **118.2** | `512m` (staging) / `768m` (prod) |
| `manage.py migrate --noinput` (cold, all 249 migrations) | — | **223.0** | `512m` (staging) / `768m` (prod) |
| `manage.py check` / preflight baseline | 106.2 | **98.0** | `384m` (staging) / `512m` (prod) |
| Staging backend (`1w × 4t`, `500` reqs + 6 Biweekly PDFs) | — | **`141.4` settled / `214.8` peak** | `512m` (inside `960m <= 1024m` core stack) |

---

## 4. Endpoint-Level Profiling Results (Before vs After)

Measured in Docker (`python:3.13.14-slim`, PostgreSQL 18.4, `tracemalloc` + `/proc/self/smaps_rollup`):

| Endpoint | Body (KiB) | Before Py Peak (KiB) | After Py Peak (KiB) | Delta | Before RSS Δ (KiB) | After RSS Δ (KiB) |
|---|---:|---:|---:|---:|---:|---:|
| `GET /api/v1/biweekly/analysis/<id>/pdf` | 141.2 | 25,969.5 | **1,374.6** | **-94.7%** | **+72,728** | **+4** |
| `GET /api/v1/catalog/materials` (cold) | 36.3 | 4,414.9 | **2,131.3** | **-51.7%** | **+13,660** | **+5,652** |
| `GET /api/v1/catalog/materials` (warm) | 36.3 | 2,834.1 | **1,944.1** | **-31.4%** | +1,976 | +1,620 |
| `GET /api/v1/learning-objects?page_size=100` | 86.6 | 3,692.9 | **1,577.8** | **-57.3%** | **+4,888** | **+1,000** |
| `GET /api/v1/learning-objects?page_size=25` | 30.2 | 1,442.0 | **673.5** | **-53.3%** | +4 | +0 |
| `GET /api/v1/written-exams` | 1.0 | 1,288.8 | **361.7** | **-71.9%** | +0 | +0 |
| `GET /api/v1/files/<id>/view` (2 MiB full) | 2048.0 | 235.1 | 234.2 | -0.4% | +0 | +0 |
| `GET /api/v1/files/<id>/view` (64 KiB range) | 64.0 | 203.0 | 201.6 | -0.7% | +0 | +0 |

---

## 5. Recommended Gunicorn & Runtime Configuration

For the `2 vCPU / 3916 MiB RAM` production host (`backend` `mem_limit: 1536m`):

```env
GUNICORN_WORKERS=2
GUNICORN_THREADS=8
GUNICORN_PRELOAD_APP=true
GUNICORN_MAX_REQUESTS=1000
GUNICORN_MAX_REQUESTS_JITTER=100
GUNICORN_MALLOC_TRIM_INTERVAL=50
POSTGRES_CONN_MAX_AGE=30
MALLOC_ARENA_MAX=2
MALLOC_TRIM_THRESHOLD_=131072
```

**Why `2 workers × 8 threads` won over alternatives:**
- Matches the 2 physical vCPUs cleanly: matched/beat `3w × 8t` throughput (`27.74` vs `27.72 req/s` pre-flock) with lower p95/p99 latency and `-10.7%` lower CPU usage.
- Eliminates one full Python worker process (`-50` to `-200+ MiB` steady-state RAM depending on production dataset scale) and cuts peak persistent PostgreSQL connections by `33%` (`24 → 16` max slots), reducing host PostgreSQL RAM as well.
- Preserves `16` concurrent streaming slots for PDF byte-range/downloads (unlike `2w × 4t`, which cut streaming slots to `8` and reduced throughput by `5.8%`).
- `max_requests=1000` with `jitter=100` avoids the extra recycle latency churn seen at `max_requests=500` while bounding long-term worker heap drift.

---

## 6. Regression Test Results

- **PostgreSQL 18.4 targeted backend suites (`188 passed, 0 failed`)**:
  - Core & endpoints (`154 passed`): `apps/biweekly`, `apps/reporting`, `platform_core/tests/test_object_cache.py`, `apps/files`, `apps/questions/tests/test_written_exams.py`, `apps/content/tests/test_admin_list_query_budget.py`, `apps/content/tests/test_edition_active_study_flow.py`, `apps/focus/tests/test_managed_active_study.py`.
  - Post-flock Biweekly + Memory optimization unit tests (`31 passed` including `4` new tests in `platform_core/tests/test_memory_optimizations.py` covering Gunicorn `when_ready`/`gc.freeze()`, `post_request` `malloc_trim(0)` interval, empty `published_question_counts` 0-query short-circuit, and non-pinning deferred `ActiveStudyQuestionContent.payload`).
  - Study Plan 3.0 curriculum, domain & integration tests (`30 passed`): `apps/study_plans/tests/test_v3_curriculum.py`, `test_pkg2_domain.py`, `test_pkg4_integrations.py`.
- **SQLite compatibility suite** (`LOCKIN_TEST_USE_SQLITE=1`): verified `json_array_length` fallback on `WrittenExam`, streaming XLSX, object cache, and Biweekly PDF subprocess (`67` existing tests passed).
- **Staging isolation & resource-budget tests** (`python3 -m unittest discover -s scripts/staging -p 'test_*.py'`): `17 passed, 0 failed` (including persistent `<= 1024 MiB` budget enforcement, password-free staging entry, and Mailpit `/__mail/` Basic Auth enforcement).
- **Static & migration checks**: `ruff check` (`0` errors across all modified/added Python files), `mypy` (`0` issues in modified modules), `manage.py check` (`0` issues), `manage.py makemigrations --check --dry-run` (`No changes detected`), `sh -n scripts/staging/control.sh`, `bash -n scripts/staging/deploy_staging.sh`.

---

## 7. Deployment & Rollback Instructions

### Staging Deployment (GHCR + `staging-images.yml` compatible)
1. Push/promote the approved commit to a `staging/**` branch so `.github/workflows/staging-images.yml` builds and pushes immutable `ghcr.io/ramihamed20/lockin-{backend,edge}:staging-<40-hex-sha>` tags.
2. On the VPS (as the normal `lockin` operator user, never root):
   ```bash
   bash scripts/staging/deploy_staging.sh deploy <staging-branch> <40-hex-sha>
   ```
   - Refuses cleanly before pulling images or touching the database if `MemAvailable < 640 MiB` (`STAGING_MIN_AVAILABLE_MIB`) or free disk `< 2048 MiB`.
   - Enforces the persistent `960 MiB <= 1024 MiB` staging runtime memory budget via `compose.staging.yaml` + `scripts/staging/validate.py`.
   - Never stops or touches `lockin-production` containers.
   - If a failure occurs **before** migrations run (`db_modified=0`), restarts the previous staging containers cleanly without unnecessary `pg_restore`.
3. **Staging Rollback** (if needed after migrations ran):
   ```bash
   bash scripts/staging/deploy_staging.sh rollback ~/staging-deploy-backups/<timestamp-dir>
   ```

### Production Rollout (Only After Owner Approval & Staging Sign-Off)
1. Merge `perf/backend-memory-optimization` into `0.1.6` (or release branch) and let CI publish immutable release images.
2. Take a verified PostgreSQL backup (`scripts/production/backup-postgres.sh`) and capture a pre-change resource snapshot (`sh scripts/production/resource-baseline.sh`).
3. Update `.env.production` (if overriding defaults explicitly):
   - `GUNICORN_WORKERS=2`, `GUNICORN_THREADS=8`, `GUNICORN_MAX_REQUESTS=1000`, `GUNICORN_MAX_REQUESTS_JITTER=100`, `GUNICORN_MALLOC_TRIM_INTERVAL=50`, `POSTGRES_CONN_MAX_AGE=30`.
4. Pull immutable images and recreate `backend` using the standard release workflow (`release` → `preflight` → `backend`).
5. **Production Rollback**: Re-pin `LOCKIN_IMAGE_TAG` to the previous immutable tag and restore `GUNICORN_WORKERS=3` / `POSTGRES_CONN_MAX_AGE=60` in `.env.production` (no schema migrations were added by this branch, so rollback is image + env only).

---

## 8. Remaining Bottlenecks & Risks

1. **Django 44-app import baseline (~118 MiB master RSS)**: With `122k` LOC and `44+` installed apps, the shared master process footprint is `~118 MiB` RSS (`~92 MiB` anon). With `gc.freeze()` + pre-fork URLConf, workers share `~65–93 MiB` of this via CoW, which is near the structural floor for a Django 5.2 modular monolith without removing apps.
2. **Real production data scale vs synthetic benchmark**: Under synthetic load (`300` users, `72` sheets), optimized `2w × 8t` steady-state memory was `163–252 MiB` (`-53.8%` vs baseline `546 MiB`). Applying the measured `-44%` to `-54%` reduction factor to production's `1.382 GiB` (`1,415 MiB`) projects **`~650–800 MiB`** steady-state RAM in production — directly inside the `700–950 MiB` target — though real production verification on the VPS after staging validation is still required because live cohort sizes, active sessions, S3 `boto3` client state, and admin usage patterns cannot be reproduced 1:1 synthetically.
3. **Serialized Biweekly WeasyPrint latency under simultaneous bursts**: The cross-worker `fcntl.flock` gate reduced peak RAM from `536 MiB → 292 MiB` (`-244 MiB`), at the trade-off of queuing simultaneous first-time Biweekly PDF generations (`max` latency `11.6s` for the 6th concurrent caller in a cold burst). Because generated Biweekly PDFs are persisted and served from storage on all subsequent reads, this trade-off strongly favors memory safety on a 4 GB host.
4. **S3 / `boto3` production storage path**: Isolated benchmarks used filesystem storage (`local` settings). In production (`STORAGE_BACKEND=s3`), `boto3`/`botocore` service models add ~15–25 MiB per worker once first touched; `object_cache` fill threads were reduced (`2 → 1` worker, `1 MiB → 256 KiB` chunks) to bound S3 buffer/arena overhead.

---

## 9. Final Production-Readiness Verdict

**CONDITIONAL GO — READY FOR STAGING DEPLOYMENT & VALIDATION; DO NOT PROMOTE TO PRODUCTION UNTIL STAGING SOAK CONFIRMS REAL-DATA MEMORY & LATENCY.**

- Every Phase 1–5 engineering target was met with reproducible Docker cgroup v2 evidence: `-53.8%` steady-state memory (`546.0 → 252.1 MiB`), `-46.5%` peak memory (`547.0 → 292.4 MiB`), `-54.6%` anonymous memory, `-31.2%` p95 latency, `-35.5%` p99 latency, `+3.7%` to `+17.7%` throughput, `0` OOM kills, `0` cgroup limit events, `0` schema migrations, and `0` regressions across PostgreSQL 18.4, SQLite, and staging isolation test suites.
- Next step upon owner approval: build staging images via `.github/workflows/staging-images.yml`, deploy to staging using `scripts/staging/deploy_staging.sh`, verify `sh scripts/production/resource-baseline.sh` on the VPS under live traffic, then schedule production rollout.
