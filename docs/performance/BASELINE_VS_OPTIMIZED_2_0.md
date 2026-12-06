# Lock-in 2.0 — Baseline vs Optimized Benchmarks

**Methodology:** All frontend measurements ran via `bench/bench_frontend_lab.mjs` (3 trials per scenario, reporting **median** and `min..max` range) against production `frontend/dist` served through `frontend/scripts/serve-dist.mjs` (`LOCKIN_PERFORMANCE_API=1 LOCKIN_PERFORMANCE_GZIP=1`) in headless Google Chrome on a quiet VM (zero competing builds/tests). Mobile slow-network emulation simulates Libya mobile conditions: **1.6 Mbps down / 750 Kbps up / 150 ms RTT + 4× CPU throttling** (`Pixel 5`, `393×851`, `2.75 DPR`).

> **Lab vs Field Disclaimer:** Local HTTP/1.1 lab runs measure exact wire bytes, request counts, Workbox cache footprint, canvas backing-store proxy bytes (`width × height × 4`), JS heap, and synthetic CPU timings. Real production field metrics over Cloudflare + TLS/HTTP2 + real low-end Android / Safari devices will differ and must be validated via Staging + field telemetry (`docs/performance/STAGING_VALIDATION_2_0.md`).

---

## 1. Bundle, Media & Workbox Precache Inventory (`pnpm check:bundle`)

| Artifact / Metric | Baseline (`ceae2514` / `0.1.6`) | Optimized 2.0 | Delta |
|---|---:|---:|---:|
| Entry JS (`index` + `react-vendor`) | `312.3 KiB` raw / `101.2 KiB` gzip | `312.9 KiB` raw / `101.7 KiB` gzip | `+0.5 KiB` gzip (within `115 KiB` budget) |
| Entry CSS (`index.css`) | `243.8 KiB` raw / `43.5 KiB` gzip | `244.0 KiB` raw / `43.5 KiB` gzip | `0.0 KiB` gzip (within `55 KiB` budget) |
| **Workbox Precache Manifest** | **`214` entries / `2,594.2 KiB` (`2.53 MiB`)** | **`66` entries / `1,875.8 KiB` (`1.83 MiB`)** | **`-69.2%` entries / `-27.7%` bytes** |
| **App-Shell Portion of Precache** (excl. `1.10 MiB` QR Card) | `~1.43 MiB` | **`~0.73 MiB`** | **`-49.0%`** |
| **CatalogFocusWorkspace JS** | `464.8 KiB` raw / `140.9 KiB` gzip | **`411.5 KiB` raw / `125.0 KiB` gzip** | **`-11.5%` raw / `-11.3%` gzip** |
| **CatalogFocusWorkspace CSS** | `211.8 KiB` raw / `30.7 KiB` gzip | **`193.0 KiB` raw / `27.3 KiB` gzip** | **`-8.9%` raw / `-11.1%` gzip** |
| **Study Companion Art (`boy` + `girl`)** | `1,454.6 KiB` (`722.1 + 732.5 KiB` PNG) | **`179.3 KiB` (`86.0 + 93.3 KiB` WebP)** | **`-87.7%`** |
| **Total Images, Fonts & Media (`dist/`)** | `4,839.8 KiB` | **`3,564.5 KiB`** | **`-26.4%` (`-1,275.3 KiB`)** |
| **Complete `dist/` Size** | `12,888.7 KiB` | **`11,621.9 KiB`** | **`-9.8%` (`-1,266.8 KiB`)** |

---

## 2. Frontend Lab Benchmarks (3 Trials Each, Quiet VM)

### 2.1 `mobile_cold_slow` (Cold Boot, Service Worker Blocked, 1.6 Mbps / 150ms RTT / 4× CPU)

| Metric | Baseline Median (`min..max`) | Optimized Median (`min..max`) | Delta |
|---|---:|---:|---:|
| FCP (`ms`) | `1,204` (`1204..1340`) | `1,208` (`1200..1220`) | `+0.3%` (tighter variance) |
| **LCP (`ms`)** | `5,376` (`5096..5824`) | **`4,644`** (`4348..4820`) | **`-13.6%` (`-732 ms`)** |
| **Dashboard Ready (`ms`)** | `9,019` (`8600..9120`) | **`6,478`** (`6447..6797`) | **`-28.2%` (`-2,541 ms`)** |
| **CLS** | `0.14` (`0.12..0.14`) | **`0.12`** (`0.12..0.13`) | **`-14.3%`** |
| TBT (`ms`) | `401` (`302..469`) | `496` (`256..506`) | `+23.7%` *(overlapping range; faster load compresses parse window)* |
| **HTTP Requests** | `142` (`142..142`) | **`97`** (`97..97`) | **`-31.7%` (`-45` reqs)** |
| **Transferred (`KiB`)** | `703.7` (`703.7..703.7`) | **`522.0`** (`522.0..522.0`) | **`-25.8%` (`-181.7 KiB`)** |
| JS Heap (`MiB`) | `8.50` (`8.32..8.65`) | **`8.04`** (`7.98..8.08`) | **`-5.4%`** |

### 2.2 `mobile_sw_install_and_warm` (PWA First Install + Warm Reload on Slow Network)

| Metric | Baseline Median (`min..max`) | Optimized Median (`min..max`) | Delta |
|---|---:|---:|---:|
| **SW Install Time (`ms`)** | `9,874` (`9626..9946`) | **`7,364`** (`6999..7382`) | **`-25.4%` (`-2,510 ms`)** |
| **SW Cache Entries** | `229` (`229..230`) | **`122`** (`122..122`) | **`-46.7%` (`-107` entries)** |
| **SW Cache Storage (`KiB`)** | `3,388.9` (`3388.9..3553.9`) | **`2,622.2`** (`2622.2..2622.2`) | **`-22.6%` (`-766.7 KiB`)** |
| Warm FCP (`ms`) | `232` (`184..264`) | **`220`** (`212..244`) | **`-5.2%`** |
| **Warm LCP (`ms`)** | `1,896` (`1812..1968`) | **`1,744`** (`1708..1956`) | **`-8.0%` (`-152 ms`)** |
| Warm TBT (`ms`) | `194` (`160..344`) | **`191`** (`126..192`) | **`-1.5%`** |
| Warm CLS | `0.04` (`0.04..0.06`) | `0.04` (`0.04..0.06`) | `0.0%` |
| **Warm Ready (`ms`)** | `4,048` (`3987..5089`) | **`3,540`** (`3481..3642`) | **`-12.5%` (`-508 ms`)** |
| **Warm Requests** | `149` (`147..149`) | **`97`** (`96..97`) | **`-34.9%` (`-52` reqs)** |

### 2.3 `mobile_nav_flow` (Dashboard → Materials → Subject → Questions → Review → Dashboard)

| Metric | Baseline Median (`min..max`) | Optimized Median (`min..max`) | Delta |
|---|---:|---:|---:|
| To Materials (`ms`) | `594` (`544..792`) | `1,086` (`1047..1094`) | `+82.8%` *(expected: Materials no longer eagerly downloaded on cold Dashboard boot on slow links)* |
| To Subject (`ms`) | `526` (`307..537`) | **`408`** (`399..442`) | **`-22.4%`** |
| To Questions (`ms`) | `766` (`730..821`) | **`721`** (`696..736`) | **`-5.9%`** |
| To Review (`ms`) | `706` (`686..707`) | `721` (`672..725`) | `+2.1%` |
| **Back to Dashboard (`ms`)** | `473` (`445..481`) | **`253`** (`249..283`) | **`-46.5%`** |
| Nav Total (`ms`) | `3,178` (`2876..3512`) | `3,292` (`3161..3313`) | `+3.6%` |
| **Nav API Requests** | `10` (`9..10`) | **`8`** (`8..8`) | **`-20.0%`** |
| Nav Transferred (`KiB`) | `13.4` (`13.1..14.6`) | `109.1` (`109.1..109.1`) | *(Combined Cold+Nav total: `717.1 → 631.1 KiB`, **`-86.0 KiB` net savings**)* |
| End JS Heap (`MiB`) | `10.47` (`9.42..12.11`) | **`10.00`** (`9.96..12.13`) | **`-4.5%`** |

### 2.4 `pdf_reader_mobile_slow` (41-Page PDF, Scroll 8 Pages + Zoom 120%, Slow Mobile)

| Metric | Baseline Median (`min..max`) | Optimized Median (`min..max`) | Delta |
|---|---:|---:|---:|
| **First Page Paint (`ms`)** | `17,809` (`17520..17889`) | **`14,887`** (`14733..15049`) | **`-16.4%` (`-2,922 ms`)** |
| **Peak Canvas GPU Proxy (`MiB`)** | `73.94` (`67.22..80.67`) | **`40.33`** (`33.61..40.33`) | **`-45.5%`** |
| **Settled Canvas GPU Proxy (`MiB`)** | `80.67` (`80.67..87.39`) | **`33.61`** (`33.61..33.61`) | **`-58.3%` (`-47.06 MiB`)** |
| **Peak / Settled Non-Zero Canvases** | `11` / `12` | **`6` / `5`** | **`-45.5%` / `-58.3%`** |
| **Peak Canvas DOM Nodes** | `86` (`86..86`) | **`38`** (`38..38`) | **`-55.8%`** |
| **Main-Thread TBT (`ms`)** | `6,265` (`3931..6885`) | **`2,261`** (`2218..2281`) | **`-63.9%` (`-4,004 ms`)** |
| **Transferred (`KiB`)** | `1,095.0` | **`866.4`** | **`-20.9%` (`-228.6 KiB`)** |
| **HTTP Requests** | `156` | **`108`** | **`-30.8%` (`-48` reqs)** |
| JS Heap (`MiB`) | `10.69` (`10.42..11.40`) | **`9.95`** (`9.54..10.52`) | **`-6.9%`** |

### 2.5 `pdf_reader_desktop_scroll` (41-Page PDF, Desktop `1280×800`, Scroll 10 Pages + Zoom 120%)

| Metric | Baseline Median (`min..max`) | Optimized Median (`min..max`) | Delta |
|---|---:|---:|---:|
| **First Page Paint (`ms`)** | `2,429` (`2387..2563`) | **`1,773`** (`1724..1788`) | **`-27.0%` (`-656 ms`)** |
| Peak Canvas GPU Proxy (`MiB`) | `107.54` (`95.59..107.54`) | `107.54` (`107.54..107.54`) | `0.0%` |
| **Settled Canvas GPU Proxy (`MiB`)** | `107.54` (`107.54..107.54`) | **`59.74`** (`59.74..59.74`) | **`-44.4%` (`-47.80 MiB`)** |
| **Settled Non-Zero Canvases** | `9` | **`5`** | **`-44.4%`** |
| **Main-Thread TBT (`ms`)** | `805` (`286..1335`) | **`54`** (`27..60`) | **`-93.3%`** |
| **Transferred / Requests** | `1,095.0 KiB` / `156` | **`866.4 KiB` / `108`** | **`-20.9%` / `-30.8%`** |

---

## 3. Backend SQL & `EXPLAIN (ANALYZE, BUFFERS)` Profile (PostgreSQL 18.4)

Run via `bench/bench_backend_queries.py --trials 5 --explain` against isolated PostgreSQL `18.4-alpine` seeded with synthetic benchmark data (`120` users, `60` active learners, `6` subjects, `96` PDFs, `1,425` progress rows, `720` review items).

| Endpoint | Baseline Queries | Optimized Queries | Baseline Median (`ms`) | Optimized Median (`ms`) | Baseline SQL (`ms`) | Optimized SQL (`ms`) | Slowest `EXPLAIN` Exec (`ms`, `read=0`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| **`GET /api/v1/learning/dashboard`** | `8` | **`7`** (`-12.5%`) | `49.93` | **`36.46`** (`-27.0%`) | `25.00` | **`18.00`** (`-28.0%`) | `0.40 ms` (Sort, hit=9) |
| **`GET /api/v1/subscriptions/current`** | `12` | **`10`** (`-16.7%`) | `37.14` | **`35.24`** (`-5.1%`) | `17.00` | **`14.00`** (`-17.6%`) | `0.59 ms` (Limit, hit=14) |
| `GET /api/v1/catalog/materials` | `10` | `10` | `108.78` | `113.04` | `35.00` | `33.00` | `1.94 ms` (Sort, hit=583) |
| `GET /api/v1/learning-objects?page_size=100` | `6` | `6` | `80.02` | `83.73` | `21.00` | `22.00` | `1.98 ms` (Limit, hit=21) |
| `GET /api/v1/review-bank` | `3` | `3` | `15.31` | `14.41` | `6.00` | `5.00` | `0.30 ms` (Sort, hit=9) |
| `GET /api/v1/review-queue` | `2` | `2` | `14.38` | `13.51` | `5.00` | `5.00` | `0.34 ms` (Sort, hit=9) |
| `GET /api/v1/notifications/summary` | `1` | `1` | `4.94` | `4.44` | `1.00` | `1.00` | `0.04 ms` (Limit, hit=2) |
| `GET /api/v1/progression/xp` | `1` | `1` | `4.86` | `4.10` | `1.00` | `1.00` | `0.01 ms` (Limit, hit=0) |
| `GET /api/v1/progression/streak` | `3` | `3` | `9.04` | `7.31` | `3.00` | `3.00` | `0.03 ms` (Limit, hit=1) |
| `GET /api/v1/written-exams` | `1` | `1` | `9.82` | `9.11` | `3.00` | `3.00` | `0.30 ms` (Sort, hit=9) |
| `GET /api/v1/biweekly/analysis` | `2` | `2` | `12.46` | `12.88` | `4.00` | `4.00` | `0.42 ms` (Sort, hit=9) |
| `GET /api/v1/entitlements/me` | `1` | `1` | `10.16` | `10.25` | `3.00` | `3.00` | `0.34 ms` (Sort, hit=8) |
| `GET /api/v1/bookmarks` | `2` | `2` | `13.84` | `13.51` | `5.00` | `4.00` | `0.28 ms` (Sort, hit=9) |
| `GET /api/v1/search?q=sheet` | `4` | `4` | `27.52` | `27.98` | `11.00` | `12.00` | `2.83 ms` (Limit, hit=78) |
| `GET /api/v1/operations/users?page_size=25` | `4` | `4` | `20.39` | `20.16` | `6.00` | `5.00` | `0.59 ms` (Limit, hit=6) |
| `GET /api/v1/intelligence/status` *(2.0 extended)* | — | `4` (`0` dup) | — | `25.41` | — | `9.00` | — |
| `GET /api/v1/operations/dashboards/overview` *(2.0 extended)* | — | `7` (`0` dup) | — | `11.14` | — | `7.00` | — |
| `GET /api/v1/operations/admin/study-plan/overview` *(2.0 extended)* | — | `7` (`0` dup) | — | `12.11` | — | `7.00` | — |
| `GET /api/v1/operations/admin/intelligence/overview` *(2.0 extended)* | — | `11` (`1` dup) | — | `19.86` | — | `10.00` | — |

---

## 4. Backend Docker cgroup v2 Graduated Concurrency & Soak Verification (`lockin-backend:perf2`)

Container profile: `python:3.13.14-slim`, `--memory=1536m --memory-swap=1536m --cpus=2.0`, Gunicorn `2w × 8t`, `max_requests=1000`, `jitter=100`, `POSTGRES_CONN_MAX_AGE=30`, `MALLOC_ARENA_MAX=2`, `MALLOC_TRIM_THRESHOLD_=131072`, `GUNICORN_MALLOC_TRIM_INTERVAL=50`.

| Run | Concurrency | Requests / Duration | Throughput (`req/s`) | p50 / p95 / p99 (`ms`) | `boot_idle` (`MiB`) | `settled_3s` cgroup / Anon (`MiB`) | `cgroup_peak` (`MiB`) | PG Conns | Errors | `events` (hi/max/oom) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Baseline `0.1.6` (`3w × 8t`)** *(from 1.0)* | `12` | `1,300` / `52.0s` | `25.00` | `238 / 1357 / 2186` | `177.3` | `546.0` / `536.6` | `547.0` | `≤24` | `0` | `0/0/0` |
| **Perf 2.0 Smoke (`c=6`)** | `6` | `488` / `16.0s` | **`30.48`** | `134 / 553 / 737` | `123.9` | **`232.9`** / `227.3` | `234.2` | `1–3` | **`0`** | **`0/0/0`** |
| **Perf 2.0 Standard (`c=12`)** | `12` | `1,288` / `48.1s` | **`26.81`** | `327 / 1221 / 1924` | `123.6` | **`256.2`** / `250.4` | `257.4` | `3–5` | **`0`** | **`0/0/0`** |
| **Perf 2.0 Stress (`c=24`)** | `24` | `1,928` / `65.6s` | **`29.39`** | `519 / 1854 / 3086` | `123.7` | **`227.9`** / `222.4` *(post-recycle)* | `300.8` | `2–3` | **`0`** | **`0/0/0`** |
| **Perf 2.0 Soak (`3,220` reqs)** | `12` | `3,220` / `151.3s` | `21.29` | `451 / 1449 / 2218` | `213.1`* | **`250.7`** / **`150.6`** *(82.3 USS)* | `382.6`* | `1–7` | **`0`** | **`0/0/0`** |

*\*The `3,220`-request soak run included `88.7–94.0 MiB` of reclaimable Linux kernel page cache (`file`) from streaming `100.72 MiB` of PDFs; actual anonymous RAM (`anon`) remained `118.5 → 251.0 → 150.6 MiB` settled after worker recycles, with `0` limit or OOM events.*
*\*Note: This VM soak ran `151.3 s` (`3,220` requests across multiple worker recycles). A full `60–120 minute` endurance soak on isolated staging hardware remains required prior to production promotion.*
