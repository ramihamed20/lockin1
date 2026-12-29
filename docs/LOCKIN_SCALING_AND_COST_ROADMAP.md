# Lock-in 0.1.7 — Scaling, Capacity Engineering & Cost Roadmap

- **Baseline Production Topology (`compose.production.yaml`):** 1× VPS (2 vCPU / 4 GB RAM), `backend` = `3 workers × 8 threads = 24 threads` (`1536m`), `db` = PostgreSQL 18.4 (`1g`, `max_connections=100` default / `40` in `pg-tuning-candidate.yaml`, `CONN_MAX_AGE=60`), `operations-scheduler` = 1 serial container (`512m`), `edge` = Nginx (`256m`), Cloudflare R2 private bucket + 4 GiB local read-through `object_cache`.
- **Guiding Principle:** Distinguish **registered users** from **concurrent active users (CCU)** and **requests/sec (RPS)**. Do NOT adopt Kubernetes, Redis, Celery, or read replicas until measurable thresholds justify them.

---

## 1. Workload Model & Capacity Math (100 to 10,000 Concurrent Users)

- **Registered vs Concurrent Users:** Typical university exam-season peak concurrency is **5–15% of active cohort** (e.g., 1,000 CCU ≈ 7,000–20,000 registered students).
- **Per-CCU Traffic Profile:** `0.10–0.20` API RPS (mix of catalog/review/study-plan JSON + PDF Range bursts + Focus heartbeats), avg JSON latency `50–80 ms`, `4–6` DB queries/req (session + user + entitlement + view).
- **Unbuffered PDF Streaming Factor:** ~`3–5%` of CCU actively transferring PDF/audio bytes over mobile/ADSL links (`2–10s` per transfer), pinning 1 Gunicorn thread per transfer under the current Django `StreamingHttpResponse` architecture.

| Concurrent Users (CCU) | Est. Registered Users | Est. API RPS | Est. DB QPS | JSON Threads Needed | PDF Stream Threads (Current) | Total Threads vs 24 Cap | DB Conns Needed (Direct `CONN_MAX_AGE=60`) | First Bottleneck & Exhaustion Verdict |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **100** | 1k–2k | 10–20 | 60–120 | 1–2 | 3–5 | **4–7 / 24** | 29–30 | **Healthy on 1× 2 vCPU / 4 GB VPS.** Primary risk: `operations-scheduler` HOL blocking & sync AI calls (fixed/mitigated in PR #207 + Phase 2). |
| **500** | 4k–8k | 50–100 | 300–600 | 5–8 | 15–25 | **20–33 / 24 (SATURATED)** | 30–40 | **FIRST HARD WALL (~300–500 CCU):** Unbuffered `/api/v1/files/` saturates all 24 Gunicorn threads; 2 shared vCPUs saturate; `/api/v1/health/ready` times out (`3s`). |
| **1,000** | 8k–15k | 100–200 | 600–1,200 | 10–16 | 30–50 (0 if offloaded) | **40–66** (10–16 offloaded) | 50–75 (exceeds `max_connections=40`) | **Must offload PDF streaming** (`X-Accel-Redirect` + signed R2) & scale to 4 vCPU / 8 GB. `DailyMetric` & `User` row locks cause p99 spikes. |
| **5,000** | 35k–75k | 500–1,000 | 3,000–6,000 | 40–80 | 150–250 (0 if offloaded) | **40–80 JSON-only** | **200–350 (CRASHES PG `max_connections=100`)** | **Must add PgBouncer (transaction pooling)** + 3–4 backend replicas + dedicated PG (4–8 vCPU / 16–32 GB) + shared cache (Redis) for sessions/entitlements + async `DailyMetric` rollup. |
| **10,000** | 75k–150k | 1,000–2,000 | 6,000–12,000 | 80–160 | 300–500 (0 if offloaded) | **80–160 JSON-only** | **400–700 (IMPOSSIBLE without PgBouncer)** | **Must add PG read replica** for analytics/biweekly/reporting, 6–10 stateless backend replicas behind LB, Redis cluster/managed instance, monthly partitioning on `AuditRecord`/`AnalyticsFact`. |

---

## 2. Staged Scaling Roadmap & Estimated Monthly Costs

| Stage | Target CCU | Concrete Infrastructure & Code Changes | Measurable Trigger to Enter Stage | Est. Monthly Cost (USD) |
|---|---|---|---|---:|
| **Stage 0 (Current 0.1.7)** | `0 – 250` | Single 2 vCPU / 4 GB VPS, Cloudflare Free/Pro, R2 (`$0` egress), split `operations-scheduler` into fast/batch containers (`--only`), apply PG tuning (`random_page_cost=1.1`, `shared_buffers=256MB`, `log_min_duration_statement=500`), PostgreSQL `DatabaseCache` for config/cooldowns | Current baseline | **\$20 – \$35/mo** |
| **Stage 1 (Offload & Harden)** | `250 – 1,000` | **Nginx `X-Accel-Redirect`** to `object_cache` + short-lived signed R2 URL on miss; upgrade single VPS to **4 vCPU / 8 GB RAM**; switch `User.select_for_update()` to `no_key=True`; move single-question written AI & campaign SMTP to async queues; SQL-batch `close_biweekly_reports` & `rebuild_daily_projections` | Gunicorn thread utilization >60%, `/api/v1/files/` p95 >500ms, or CPU >70% sustained | **\$45 – \$80/mo** |
| **Stage 2 (Pool & Split DB)** | `1,000 – 5,000` | Add **PgBouncer** (`transaction` pooling, `CONN_MAX_AGE=0`); separate **Dedicated PostgreSQL** (4–8 vCPU / 16–32 GB NVMe); **2–4 stateless backend replicas** behind Nginx/Cloudflare LB; introduce **1 managed Redis/Valkey** instance for sessions, entitlement cache (15–30s TTL), rate limits, and YouTube cooldown; monthly partitioning on `AuditRecord` & `AnalyticsFact` | Sustained >150 RPS, DB CPU >65%, >35 active DB connections, or `DailyMetric` lock waits >50ms | **\$180 – \$420/mo** |
| **Stage 3 (Read Replica & Edge)** | `5,000 – 10,000` | Add **PostgreSQL Read Replica** (route `reporting`, `analytics`, `biweekly`, `rankings` reads); **6–10 backend replicas**; Cloudflare Worker signed-cookie edge proxy for R2 PDFs if origin bandwidth >2 TB/mo; dedicated worker pool for push/email/AI | Primary DB read IOPS >70%, analytics/biweekly impacting OLTP p99, or >5,000 CCU | **\$600 – \$1,300/mo** |

---

## 3. Technologies Worth Adopting vs Explicitly Avoided (`NOT NEEDED`)

### Worth Adopting (When Triggered)
1. **Nginx `X-Accel-Redirect` + Short-Lived Signed R2 URLs (Stage 1, `$0`):** Eliminates the #1 scaling wall (Gunicorn thread starvation on PDF downloads) while keeping 100% Django entitlement enforcement and zero R2 egress cost.
2. **PgBouncer in Transaction Pooling Mode (Stage 2, `$0` self-hosted):** Mandatory before scaling past 1 backend replica or lowering PG `max_connections`; decouples 200–700 app threads into 30–60 efficient PG server connections.
3. **PostgreSQL `pg_stat_statements` + `log_min_duration_statement=500` (Stage 0, `$0`):** Closes the #1 observability blind spot (slow SQL queries) with negligible overhead.
4. **PostgreSQL Native FTS (`SearchVector` + `pg_trgm`) (Stage 1, `$0`):** Replaces the pure-Python `[:500]` JSON vector cosine scan in `semantic_smart_search` (`ai_features.py:693`), eliminating 21 MB JSON deserialization per query and saving Google AI embedding RPD.
5. **Redis/Valkey (Stage 2 ONLY, >1,000 CCU):** Worth adopting *only* once multi-replica session/entitlement caching and cross-replica rate limiting justify an extra stateful service.

### Explicitly Avoided (`NOT NEEDED` at Current Scale)
1. **Kubernetes / EKS / GKE:** Massive operational overhead and `$200+/mo` control-plane/node tax for a workload that runs cleanly on Docker Compose + immutable GHCR images up to 5,000+ CCU.
2. **Celery + RabbitMQ/Redis Broker:** Lock-in's PostgreSQL `select_for_update(skip_locked=True)` queues + `operations-scheduler` split into fast/batch lanes provide transactional outbox guarantees with zero broker drift.
3. **WebSockets / Django Channels:** Visibility-aware + offline-aware polling (`useLiveConnection.js`, fixed in PR #203) handles Lock-in Teams and notifications cleanly without stateful connection-fanout infrastructure.
4. **Microservices / Separate Auth or Billing Services:** Preserving the modular monolith keeps `wallet2` + `subscriptions` + `entitlements` inside a single ACID PostgreSQL transaction boundary.
5. **Cloudflare R2 Replacement / Migration to S3:** R2's `$0` egress pricing + Lock-in's 4 GiB local read-through `object_cache` is already optimal for PDF-heavy medical education workloads.

---

## 4. Migration & Rollback Plans

- **Stage 0 -> Stage 1 (Zero-Downtime, Reversible):**
  - `X-Accel-Redirect`: Gate behind a Django setting (`FILES_X_ACCEL_REDIRECT_ENABLED=False` default); flip to `True` in staging first, verify `206 Partial Content` + `Cache-Control: private, no-store` via `staging-backend-smoke.sh`, and roll back instantaneously by flipping env var to `False`.
  - Scheduler fast/batch split: Uses the **existing** `--only` CLI flag in `run_operations_scheduler.py` — zero schema changes; rollback by restoring single container in `compose.production.yaml`.
  - PG tuning (`compose.production.pg-tuning-candidate.yaml`): Apply on staging first, run `bench/k6/staging-load.js` and verify `pg_stat_statements`; rollback by removing override file and restarting `db`.
- **Stage 1 -> Stage 2 (PgBouncer):**
  - Deploy PgBouncer sidecar container on internal Docker network, point `DATABASE_URL` to PgBouncer port `6432` with `CONN_MAX_AGE=0` and `DISABLE_SERVER_SIDE_CURSORS=True`. Verify `pg_advisory_xact_lock` (transaction-scoped, fully compatible with PgBouncer transaction pooling — never session-scoped!). Rollback by pointing `DATABASE_URL` back to `db:5432`.
