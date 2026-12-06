# Lock-in — 120-Minute Staging Endurance & Resource Testing Plan / Status

- **Status:** **`BLOCKED` (Pending Owner VPS Execution)**
- **Reason:** This remote agent VM has GitHub CLI (`gh`) and git push access to build & publish the Staging GHCR images (`staging/optimization-3.0-smart-sheet-loading`), but does **not** hold SSH credentials or network access to the private Lock-in Staging VPS (`staging.lockin.ly`). Per non-negotiable engineering rules, a short local benchmark is **not** substituted or claimed as a 120-minute Staging endurance test.

---

## 1. Local Pre-Staging Resource Evidence (Verified on Isolated PostgreSQL 18.4 & Chrome)

| Metric | Local Verified Result | Staging 120-Min Target |
| --- | --- | --- |
| Backend compute cost (`bench_resource_cost.py`, 110 reqs / 11 endpoints) | `20.698 CPU-s / 1,000 reqs`, `42.0 SQL queries / session`, `99.2 KiB / session` | Stable over 120 min, zero upward drift |
| Biweekly PDF concurrency lock | `HTTP 503` + `Retry-After: 5` in `199.7 ms` | Zero stacked WeasyPrint OOM spikes |
| Frontend 5-cycle repeated open/close leak check (`2 MiB` cached sheet) | JS Heap flat: `[19.04, 22.39, 24.94, 20.33, 23.31]` MiB | Flat JS heap & bounded canvas allocation |
| Staging guard unit tests (`scripts/staging/test_*.py`) | `17 / 17 PASS` | Container limit persists at `<= 1024 MiB` |
| Backend `2w × 8t` + `GUNICORN_MALLOC_TRIM_INTERVAL=50` + `MALLOC_ARENA_MAX=2` | Verified in 1.0/2.0 & preserved in 3.0 | Steady-state RSS `<= 350 MiB` on Staging (`<= 1024 MiB` budget), `0` OOMs |

---

## 2. Exact 120-Minute Staging VPS Endurance Runbook (For Owner Execution)

### Step 1 — Deploy the Built GHCR Staging Tag on the Staging VPS
```bash
# On the Staging VPS (never Production):
./scripts/staging/deploy_staging.sh staging-<STAGING_BRANCH_SHA>
```
Confirm before starting the soak:
- Staging container memory limit is `1024 MiB` (`docker inspect --format '{{.HostConfig.Memory}}' lockin-staging-backend`).
- Host free RAM headroom `>= 800 MiB` and free disk `>= 5 GiB`.
- Production containers are untouched (`docker ps`).
- Staging backup snapshot exists before migration.

### Step 2 — Run 120-Minute Mixed Workload Against `https://staging.lockin.ly` (Synthetic Accounts Only)
```bash
# Run from an isolated test runner against Staging (never Production):
python3 bench/loadgen.py \
  --base-url https://staging.lockin.ly \
  --duration-seconds 7200 \
  --concurrency 8 \
  --mix auth,dashboard,catalog,pdf_cold,pdf_warm,active_study,written,flashcards,study_plan_v3,wallet_read,biweekly_pdf,admin_read \
  --out /tmp/staging_endurance_120m.json
```

### Step 3 — Sample Host/Container Memory Every 60 Seconds During the 120-Minute Window
```bash
./bench/collect.sh --container lockin-staging-backend --pg-container lockin-staging-postgres --duration 7200 --interval 60 --out /tmp/staging_metrics_120m.csv
```

### Step 4 — Pass / Fail Acceptance Gates for Staging Soak
| Gate | Pass Criterion |
| --- | --- |
| OOM events (`memory.events oom` / `oom_kill`) | **0** |
| Backend container steady-state RSS / cgroup usage | `<= 1024 MiB` hard limit; no unbounded linear growth over minutes 30 → 120 |
| Worker recycling (`max_requests=1000`, `jitter=100`) | Clean worker recycles with `0` dropped 502s |
| HTTP 5xx error rate (excluding expected `503 Retry-After` under concurrent Biweekly PDF test) | `< 0.1%` |
| API p95 / p99 latency | No regression vs. 2.0/3.0 baseline |
| Repeat PDF storage/egress requests for cached sheets | `0` PDF GETs while cache valid |
