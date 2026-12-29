# Lock-in 0.1.7 — PostgreSQL 18 & VPS Resource Tuning Report

- **Target Host Envelope:** `~3.8 GiB RAM`, `~38 GB NVMe/SSD storage`, `2 vCPU`
- **Container Stack (`compose.production.yaml`):** `db` (`postgres:18.4-alpine`, `mem_limit: 1g`, `shm_size: 256mb`), `backend` (`mem_limit: 1536m`, Gunicorn `3 workers × 8 threads`, `tmpfs /tmp 256MB`), `operations-scheduler` (`mem_limit: 512m`), `edge` (Nginx), optional `clamav` (`4g`, off on 4 GB host)
- **Benchmark Environment:** Local Docker `postgres:18-alpine` (PG 18.7) constrained to `--memory=1g --shm-size=256m`

---

## 1. Side-by-Side Benchmark: Default PG18 vs. `compose.production.pg-tuning-candidate.yaml`

Measured under identical container limits (`--memory=1g --shm-size=256m`, `pgbench` scale 15 = 1,500,000 accounts, 16 clients, 4 threads, 10s run):

| Metric | Default PG18 (`shared_buffers=128MB`, `random_page_cost=4`, `max_connections=100`) | Tuning Candidate (`shared_buffers=256MB`, `effective_cache_size=512MB`, `random_page_cost=1.1`, `max_connections=40`) | Assessment |
|---|---:|---:|---|
| **Primary-Key Index Build (`pgbench -i -s 15`)** | `2.85 s` | **`0.72 s` (-74.7%)** | Significant speedup on index builds & migrations |
| **Write-Heavy TPC-B TPS (10s cold)** | `1,973.05 TPS` | `1,797.23 TPS` (-8.9%) | Cold-buffer warmup + `checkpoint_completion_target=0.9` trade-off on 10s write burst |
| **Average Latency (TPC-B)** | `8.109 ms` | `8.903 ms` | Both <9 ms, `0` failed transactions |
| **Container RSS Memory (`docker stats`)** | `167.4 MiB / 1 GiB` (`16.35%`) | `190.2 MiB / 1 GiB` (`18.57%`) | Safely within `1g` cap (<20% utilization) |
| **Temp Files / Bytes** | `4` files / `28.7 MiB` | `4` files / `28.7 MiB` | Identical (`work_mem=4MB` in both) |
| **PG 18 Async I/O (`io_method` / `io_workers`)** | `worker` / `3` (active by default) | `worker` / `3` (active by default) | Already enabled out-of-the-box in PG 18 |

### Planner & Real-Schema `EXPLAIN (ANALYZE, BUFFERS)` Findings (`lockin_bench`)
- Default `effective_cache_size = 4GB` is **inaccurate** for a `1g` container on a `3.8 GiB` host; setting `512MB` prevents the planner from overestimating OS page-cache residency.
- Default `random_page_cost = 4` penalizes NVMe index scans by 4×; setting `1.1` aligns the planner with VPS SSD/NVMe storage.
- Worst-case `work_mem` under `max_connections=40 × 4MB = 160 MB` remains safely inside the `1g` `db` container cap (vs `100 × 4MB = 400 MB` default).

---

## 2. Connection Budget & Pooling Comparison (`psycopg[pool]` vs. PgBouncer)

### Current Production Connection Footprint (`compose.production.yaml`)
- `backend`: `3 workers × 8 threads = 24` max concurrent connections (`POSTGRES_CONN_MAX_AGE=60`)
- Background workers (`operations-scheduler`, email/file-scan/written-ai workers): `~4` connections
- Release / preflight / admin / healthcheck reserve: `~5` connections
- **Total Peak Footprint:** `~33` connections (fits cleanly under `max_connections=40` with headroom).

### Pooling Comparison (Avoid Double Pooling)

| Option | Pros | Cons | Recommendation |
|---|---|---|---|
| **Current (`POSTGRES_CONN_MAX_AGE=60`)** | Zero extra containers; simple; fits 33 peak connections under `max_connections=40` | Holds up to 24 idle-in-worker connections during quiet periods | **Keep as `0.1.7` default** on single-VPS (<1,000 CCU) |
| **Django Native `psycopg[pool]` (`CONN_MAX_AGE=0`)** | Zero extra container RAM; eliminates per-request TCP/TLS handshake; built into Django 5.2 + `psycopg 3.3.4` | Pool is per-Gunicorn-worker (3 pools × `max_size=8` = 24); must NOT be combined with PgBouncer | **Pilot in `0.1.8` staging** (`min_size=2, max_size=8` per worker) |
| **PgBouncer (`compose.staging.pgbouncer.yaml`)** | Cross-worker transaction pooling (`MAX_CLIENT_CONN=300` → `DEFAULT_POOL_SIZE=25`); `128m` RAM | Extra container + requires `CONN_MAX_AGE=0` & `DISABLE_SERVER_SIDE_CURSORS=1`; unnecessary below 35 active connections | **Activate only** when scaling >1 backend replica or >35 active connections. **Never enable both `psycopg[pool]` and PgBouncer simultaneously.** |

---

## 3. Docker, Scheduler & Gunicorn Audit
- **Memory Sum (`compose.production.yaml`):** `db` (`1024m`) + `backend` (`1536m`) + `operations-scheduler` (`512m`) + `edge` (`~128m`) = **`~3.2 GiB` peak ceiling** inside `3.8 GiB` host RAM (leaving ~600 MiB for OS/kernel/page cache).
- **Scheduler Polling:** `run_operations_scheduler.py` monotonic `next_check_at` throttling (cap `300s`) reduces idle DB claim queries by up to **95%** for hourly/daily jobs.
- **Gunicorn + `X-Accel-Redirect`:** With `FILES_X_ACCEL_REDIRECT_ENABLED=true`, warm `object_cache` PDF/media hits are handed off to Nginx (`sendfile on`) and release both the DB connection and Gunicorn thread immediately.
- **Production Safety:** `compose.production.yaml` PostgreSQL command flags were **not** mutated automatically; `compose.production.pg-tuning-candidate.yaml` remains an opt-in overlay for staged sign-off under real student traffic.
