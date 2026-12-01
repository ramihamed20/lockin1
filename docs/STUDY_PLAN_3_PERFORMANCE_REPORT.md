# Study Plan 3.0 — Performance, SQL Plan & Bundle Report

> The new reproducible scripts are `scripts/performance/study_plan_scheduler.py` and `scripts/performance/study_plan_question_sampler.py`. From the repository root use `PYTHONPATH=backend python scripts/performance/study_plan_scheduler.py`. The sampler also requires `DJANGO_SETTINGS_MODULE=config.settings.test` and an isolated, migrated PostgreSQL database. Latest synthetic results are recorded in the repair matrix. Historical figures below were produced on a different commit and fixture. [Repair evidence](STUDY_PLAN_3_REPAIR_MATRIX.md).

**Date:** 2026-11-29  
**Branch:** `feat/study-plan-v3` (verified at `4e5bd28`)  

> **ENVIRONMENT SEPARATION NOTICE:** Every measurement in Sections 1–5 was captured on the **Lab VM** (2 vCPU, 8 GiB RAM, `postgres:18.4-alpine` in Docker). **Production VPS measurements (historically 2 vCPU / 4 GiB RAM / 40 GiB disk) have NOT been captured yet and remain `BLOCKED` until Staging/VPS access is authorized.** Do not treat Lab VM numbers as production VPS guarantees.

---

## 1. Lab Measurement Environment

| Parameter | Lab Value |
|---|---|
| Host OS / CPU | Ubuntu 24.04 Linux container host, `2` vCPU |
| Memory (at measurement) | `MemTotal: 8,150,016 kB`, `MemAvailable: 7,301,064 kB` (~7.0 GiB free), `SwapUsed: 0 kB` |
| PostgreSQL Version | `PostgreSQL 18.4 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit` |
| Dataset Seeded in PG 18.4 | `100,000` published `Question` + `QuestionVersion` rows on a single sheet (`exam` + `ai-sheet`, `easy`/`medium`/`hard`) |

---

## 2. PostgreSQL 18.4 — 100,000 Questions Stratified Sampler (`SP19` / `T09`)

- **Rows verified in `questions_question` / `questions_questionversion`:** `100,000`
- **Index exercised:** `qver_sampler_strat_idx (source_learning_object_id, source_kind, difficulty, id)` + `question_answer_user_question_unique (user_id, question_id)`
- **`ORDER BY RANDOM()` or full bank materialization in hot path:** **Zero**
- **20 consecutive calls to `sample_stratified_questions(..., batch_size=20, student_level="good", prefer_past_years=True)`:**
  - **p50:** `36.15 ms`
  - **p95:** `59.73 ms`
  - **max:** `90.56 ms`
  - **Output verified:** `20` unique questions (`easy: 2, medium: 8, hard: 10` = exact 10/40/50 mix; `exam: 11, ai-sheet: 9`)

### Verbatim PostgreSQL 18.4 `EXPLAIN (ANALYZE, BUFFERS)` Plan (100,000 rows)

```text
Limit  (cost=0.98..14.99 rows=10 width=44) (actual time=0.083..0.124 rows=10.00 loops=1)
  Buffers: shared hit=64
  ->  Nested Loop Anti Join  (cost=0.98..22827.91 rows=16299 width=44) (actual time=0.081..0.122 rows=10.00 loops=1)
        Buffers: shared hit=64
        ->  Nested Loop  (cost=0.83..20049.89 rows=16299 width=44) (actual time=0.060..0.093 rows=10.00 loops=1)
              Buffers: shared hit=44
              ->  Index Only Scan using qver_sampler_strat_idx on questions_questionversion qv  (cost=0.42..1532.08 rows=16299 width=28) (actual time=0.039..0.041 rows=10.00 loops=1)
                    Index Cond: ((source_learning_object_id = '1b922c2b-9199-4e46-a1fe-9bfb32fd58c3'::uuid) AND (source_kind = 'exam'::text) AND (difficulty = 'hard'::text))
                    Heap Fetches: 0
                    Index Searches: 1
                    Buffers: shared hit=4
              ->  Index Scan using questions_question_published_version_id_cf71614c on questions_question q  (cost=0.42..1.13 rows=1 width=32) (actual time=0.004..0.004 rows=1.00 loops=10)
                    Index Cond: (published_version_id = qv.id)
                    Filter: ((retired_at IS NULL) AND ((workflow_status)::text = 'published'::text))
                    Index Searches: 10
                    Buffers: shared hit=40
        ->  Index Only Scan using question_answer_user_question_unique on questions_questionanswer qa  (cost=0.15..0.17 rows=1 width=16) (actual time=0.003..0.003 rows=0.00 loops=10)
              Index Cond: ((user_id = 'b149dd38-97d5-4107-9294-f868021ff274'::uuid) AND (question_id = q.id))
              Heap Fetches: 0
              Index Searches: 10
              Buffers: shared hit=20
Planning Time: 7.767 ms
Execution Time: 0.223 ms
```

---

## 3. Pure Deterministic Scheduler Benchmarks (`build_schedule_v3`)

| Workload Size | p50 (ms) | p95 (ms) | Legacy Audit Baseline | Assignments | Unscheduled | Capacity/Pin/Deadline Invariants |
|---|---:|---:|---:|---:|---:|---|
| 135 units | `2.79` | `4.11` | — | 156 | 0 | **PASS** |
| 500 units | `6.83` | `7.83` | `227.24 ms` (target `<25 ms`) | 557 | 22 | **PASS** |
| 2,000 units | `37.74` | `136.44` | `3,327.46 ms` | 738 | 1,343 | **PASS** |
| 5,000 units | `61.57` | `73.14` | `11,335.72 ms` (**~184× faster**) | 741 | 4,327 | **PASS** |

### 100h Required vs 50h Available Rescue Deficit Scenario
- `rescue_active`: `True`
- `feasibility_ratio`: `0.50`
- `past_years_minutes`: `1,200 min` (100% of past-years units prioritized)
- `optional_minutes`: `0 min` (0 optional work displaced core work under deficit)

---

## 4. API Query Counts, Zero-Write Proofs & Latency (PostgreSQL 18.4)

| Read Operation | SQL Queries | Write / Lock Queries | p50 (ms) | p95 (ms) | Target |
|---|---:|---:|---:|---:|---|
| `v3_today_payload(user)` | `10` | **`0`** | `32.90` | `59.28` | `<150 ms`, 0 writes |
| `preview_plan_feasibility(user, data)` | `13` | **`0`** | `163.47` | `234.50` | `<=15` queries, `<400 ms`, 0 writes |

*Note on `v3_today_payload` query count:* 10 queries includes 4 `prefetch_related` subqueries (`scopes__catalog_subject`, `scopes__sheets`, `exclusions__sheet__published_version`, `exclusions__sheet__current_version`) with zero N+1 growth as task count increases. All writes and row locks are strictly absent on GET.

### PostgreSQL 18.4 Concurrency Proof (`T20`)
- **8 parallel assistant messages vs 5/day account limit:** `5 ok`, `3 HTTP 429` (`AssistantQuotaExceeded`)
- **4 parallel `save_availability` with identical `expected_revision`:** `1 ok`, `3 HTTP 409` (`PlanChanged`)
- **4 parallel `record_v3_progress` with identical `client_request_id`:** `4 ok`, strictly **`1` `StudyEvidence` row** created

### PostgreSQL 18.4 Backup / Restore Rehearsal (`SP35`)
- `pg_dump -Fc` (100,000 questions + Study Plan 3.0 tables): `12,241,031 bytes` (`11.67 MiB`) in **`2 s`**
- `pg_restore` into clean database: **`14 s`**
- Table parity (`questions_question`, `study_plans_studyplan`, `study_plans_taskpoolitem`, `study_plans_studyevidence`): `100000|2|5|1` == `100000|2|5|1` (**`PARITY=MATCH`**)

---

## 5. Frontend Production Build & Lazy-Chunk Budgets (`vite build` + `check-bundle.mjs`)

| Asset / Chunk | Raw Size | Gzip Size | Budget / Status |
|---|---:|---:|---|
| `index-*.js` (initial app entry) | `564.7 KiB` | **`173.8 KiB`** | `<= 350 KiB` (**PASS**) |
| `index-*.css` (initial app CSS) | `591.3 KiB` | **`98.5 KiB`** | `<= 100 KiB` (**PASS**, 0 bytes added) |
| `StudyPlanEntry-*.js` (route entry) | `63.02 kB` | `17.02 kB` | Lazy route (**PASS**) |
| `StudyPlanV3-*.js` (loaded only for enabled cohorts) | `47.61 kB` | **`13.51 kB`** | Lazy cohort chunk (**PASS**) |
| `StudyPlanV3-*.css` (co-located v3 CSS) | `7.3 kB` | `~2.0 kB` | Lazy cohort chunk (**PASS**) |
| `PlanWizardModal-*.js` (loaded on demand) | `9.21 kB` | **`2.77 kB`** | Lazy modal chunk (**PASS**) |
| `AssistantDrawer-*.js` (loaded on demand) | `5.07 kB` | **`2.00 kB`** | Lazy drawer chunk (**PASS**) |
| `AnalyticsPanel-*.js` (loaded on demand) | `4.92 kB` | **`1.77 kB`** | Lazy tab chunk (**PASS**) |
| `StudyPlanAdmin-*.js` (Admin 3.0 only) | `19.61 kB` | **`6.05 kB`** | Lazy admin chunk (**PASS**) |
| `dist/service-worker.js` (Workbox injectManifest) | `21.25 kB` | `7.29 kB` | Built cleanly (**PASS**) |

---

## 6. Unmeasured Production / Staging Items (`BLOCKED`)

The following measurements must be completed on the target Staging/VPS environment before Pilot activation:
1. Live VPS `scripts/resource-baseline.sh` (RSS, `MemAvailable >= 700 MiB`, swap stability, PSI, disk I/O under 3 Gunicorn workers + PostgreSQL 18.4).
2. Staging multi-user HTTP load test (`50 / 100 / 200` concurrent synthetic users, verifying `p95 < 500 ms` and `0` 5xx errors).
3. Live Cloudflare Workers AI latency & actual token/neuron cost across 100 sanitized staging samples (`p95 < 6s` analysis / `< 3.5s` assistant, valid JSON >= 98%, 100% schema validation).
