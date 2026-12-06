# Lock-in — Baseline vs. Optimized 3.0 Benchmark Comparison

- **Baseline SHA:** `0c6279bf` (`0.1.6` + Backend Memory 1.0 + Full-Stack Optimization 2.0 + baseline test reconciliations, before Optimization 3.0 changes)
- **Optimized Branch:** `perf/optimization-3.0-smart-sheet-loading`
- **Hardware & Environment:** Dedicated Linux VM (Ubuntu 24.04), Node v22.23.5, Google Chrome headless (`/usr/bin/google-chrome`), PostgreSQL 18.4 (`postgres:18.4-alpine` isolated container), Python 3.12.
- **Methodology:**
  - Frontend lab scenarios: **3 trials each** on a quiet VM (`bench/bench_frontend_lab.mjs --trials 3`), reporting **median (min..max)**.
  - Smart Sheet multi-size scenarios: **3 trials each** for `2 MiB` and `10 MiB` (`mobile_slow`: Pixel 5, 4× CPU, 1.6 Mbps down / 750 Kbps up / 150 ms RTT; `desktop_fast`: 20 Mbps / 30 ms RTT), plus **1 trial** for `30 MiB` (`desktop_fast`).
  - Backend SQL & resource cost: **5 trials** per endpoint (`bench/bench_backend_queries.py --trials 5 --explain`) and **10 rounds** (`110` session requests, `bench/bench_resource_cost.py --rounds 10`) on PostgreSQL 18.4 seeded with 2,000 synthetic learners, 192 PDFs, 1,536 questions, and 10,794 progress rows.

---

## 1. Frontend Build & Precache Budgets

| Asset Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta | Budget | Status |
| --- | ---: | ---: | ---: | ---: | :---: |
| Entry JS (raw) | 318.2 KiB | **317.1 KiB** | -1.1 KiB (-0.3%) | 320.0 KiB | PASS |
| Entry JS (gzip) | 103.5 KiB | **103.0 KiB** | -0.5 KiB (-0.5%) | 115.0 KiB | PASS |
| Entry CSS (raw) | 244.0 KiB | **244.0 KiB** | 0.0 KiB | 260.0 KiB | PASS |
| Entry CSS (gzip) | 43.5 KiB | **43.5 KiB** | 0.0 KiB | 55.0 KiB | PASS |
| Workbox install precache (entries) | 66 | **47** | **-19 (-28.8%)** | — | PASS |
| Workbox install precache (raw) | 1,903.2 KiB (1.86 MiB) | **1,000.2 KiB (0.98 MiB)** | **-903.0 KiB (-47.4%)** | 1.30 MiB | PASS |
| `smartSheetLoader` on Dashboard boot | N/A | **0 KiB (lazy on click)** | Zero boot tax | — | PASS |
| `policyContent.js` on auth boot | 25.0 KiB (7.4 KiB gzip) | **0 KiB (`policyVersion.js` split)** | **-25.0 KiB raw** | — | PASS |

---

## 2. Frontend Lab Benchmark — 3-Trial Medians (`baseline_3_0_lab.json` vs `optimized_3_0_lab.json`)

### 2.1 `mobile_cold_slow` (Pixel 5, 4× CPU, 1.6 Mbps / 150 ms RTT, SW blocked)

| Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta |
| --- | ---: | ---: | ---: |
| FCP (ms) | 1,200 (1,192..1,372) | **1,188** (1,176..1,204) | -12 ms (-1.0%) |
| LCP (ms) | 4,384 (4,376..4,692) | **4,388** | +4 ms (+0.1%, parity) |
| **TBT (ms)** | 377 (245..455) | **277** | **-100 ms (-26.5%)** |
| CLS | 0.12 | 0.13 | +0.01 |
| Ready (ms) | 6,368 (6,315..6,730) | 6,423 | +55 ms (+0.9%) |
| JS Heap (MiB) | 8.24 (8.19..8.34) | **8.21** | -0.03 MiB (-0.4%) |
| Wire transferred (KiB) | 522.0 | **519.7** | **-2.3 KiB (-0.4%)** |
| API requests (count) | 16 | **15** | **-1 (-6.3%)** |
| **Duplicate API requests** | 1 | **0** | **-100%** |

### 2.2 `mobile_sw_install_and_warm` (Pixel 5, 4× CPU, 1.6 Mbps / 150 ms RTT)

| Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta |
| --- | ---: | ---: | ---: |
| SW install time (ms) | 6,501 (6,455..6,856) | **6,438** | -63 ms (-1.0%) |
| **SW cache entries** | 122 | **105** | **-17 (-13.9%)** |
| **SW cache total raw (KiB)** | 2,622.3 | **1,727.9** | **-894.4 KiB (-34.1%)** |
| Warm FCP (ms) | 188 | 204 | +16 ms |
| Warm LCP (ms) | 1,336 (1,320..1,452) | 1,344 | +8 ms (+0.6%) |
| **Warm TBT (ms)** | 121 (66..157) | **97** | **-24 ms (-19.8%)** |
| Warm CLS | 0.06 | **0.06** | 0.00 |
| Warm duplicate APIs | 0 (0..1) | **0 (0..0)** | Eliminated |

### 2.3 `mobile_nav_flow` (Dashboard → Materials → Subject → Questions → Review → Dashboard)

| Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta |
| --- | ---: | ---: | ---: |
| Initial duplicate APIs | 1 | **0** | **-100%** |
| Back to Dashboard (ms) | 305 (228..324) | **244** | **-61 ms (-20.0%)** |
| End JS Heap (MiB) | 10.61 (10.51..11.69) | **9.94** | **-0.67 MiB (-6.3%)** |
| Nav total (ms) | 2,937 (2,929..3,056) | 3,130 | +193 ms (+6.6%) |

### 2.4 `pdf_reader_mobile_slow` (41-Page PDF, Pixel 5, 4× CPU, 1.6 Mbps / 150 ms RTT, Scroll + Zoom)

| Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta |
| --- | ---: | ---: | ---: |
| First page paint (ms) | 14,684 (14,524..14,818) | **14,618** | -66 ms (-0.4%) |
| **Peak canvas memory (MiB)** | 40.33 (33.61..40.33) | **33.61** | **-6.72 MiB (-16.7%)** |
| Settled canvas memory (MiB) | 33.61 | **33.61** | 0.00 MiB |
| **TBT (ms)** | 3,634 (3,106..8,906) | **1,651** | **-1,983 ms (-54.6%)** |
| JS Heap (MiB) | 10.32 (9.95..11.14) | **9.82** | **-0.50 MiB (-4.8%)** |

### 2.5 `pdf_reader_desktop_scroll` (41-Page PDF, Desktop 1280×800, 10-Page Scroll + Zoom 120%)

| Metric | Baseline (`0c6279bf`) | Optimized 3.0 | Delta |
| --- | ---: | ---: | ---: |
| First page paint (ms) | 1,615 (1,571..1,629) | 1,629 | +14 ms (+0.9%) |
| **Peak canvas memory (MiB)** | 107.54 | **95.59** | **-11.95 MiB (-11.1%)** |
| **Settled canvas memory (MiB)** | 107.54 | **59.74** | **-47.80 MiB (-44.4%)** |
| Settled non-zero canvases | 9 | **5** | **-4 (-44.4%)** |
| **TBT (ms)** | 659 (365..1,712) | **48** | **-611 ms (-92.7%)** |
| JS Heap (MiB) | 10.45 (9.32..11.52) | **9.76** | **-0.69 MiB (-6.6%)** |

---

## 3. Smart Sheet Loading — Multi-Size Cold vs. Warm Results (`bench/bench_smart_sheet.mjs`)

| Scenario (Trials) | Cold Download Done (ms) | Cold Download→Paint (ms) | Cold Total Click→Paint (ms) | Cold PDF Reqs / Wire | Cold Progress Bar | **Warm Click→Paint (ms)** | **Warm PDF Reqs / Wire** | **Speedup (Cold→Warm)** | Canvas / Heap (MiB) |
| --- | ---: | ---: | ---: | :---: | :---: | ---: | :---: | :---: | :---: |
| **Chrome Mobile Slow — 2 MiB** (3) | 10,982 (10,953..10,989) | 10,129 (9,978..10,234) | 21,118 (20,960..21,187) | **1** / 2,047.9 KiB | Visible | **1,981** (1,944..1,990) | **0 / 0 KiB** | **10.7× (-90.6%)** | 13.44 / 13.01 |
| **Chrome Desktop Fast — 2 MiB** (3) | 3,653 (3,634..3,657) | 1,636 (1,577..1,655) | 5,293 (5,211..5,308) | **1** / 2,047.9 KiB | Visible | **711** (682..739) | **0 / 0 KiB** | **7.4× (-86.6%)** | 5.98 / 12.30 |
| **Chrome Mobile Slow — 10 MiB** (3) | 51,566 (51,535..51,580) | 10,335 (10,311..10,349) | 61,884 (61,877..61,915) | **1** / 10,240.5 KiB | Visible | **2,142** (2,053..2,239) | **0 / 0 KiB** | **28.9× (-96.5%)** | 13.44 / 13.09 |
| **Chrome Desktop Fast — 10 MiB** (3) | 7,343 (7,239..7,345) | 1,668 (1,658..1,725) | 9,001 (8,907..9,070) | **1** / 10,240.5 KiB | Visible | **770** (762..786) | **0 / 0 KiB** | **11.7× (-91.4%)** | 5.98 / 34.27 |
| **Chrome Desktop Fast — 30 MiB** (1) | 16,207 | 1,671 | 17,878 | **1** / 30,720.5 KiB | Visible | **836** | **0 / 0 KiB** | **21.4× (-95.3%)** | 5.98 / 77.83 |
| **WebKit (`webkit-2388`)** | — | — | — | — | — | — | — | **BLOCKED** | Driver expects `webkit-2248`; VM has `webkit-2388` (protocol mismatch) |

Key Smart Sheet invariants verified across all 13 runs:
- **Zero double-download:** `coldPdfRequestCount === 1` on every cold trial (staged `Uint8Array` handoff works cleanly).
- **Zero warm PDF egress:** `warmPdfRequestCount === 0` and `warmPdfWireKiB === 0` on every warm trial across 2, 10, and 30 MiB.
- **No progress bar flicker on warm hit:** `warmSkippedProgressBar === true` across every warm trial.
- **Sub-second warm desktop opens even for 30 MiB PDFs:** `711 ms` (2 MiB), `770 ms` (10 MiB), `836 ms` (30 MiB).

---

## 4. Backend PostgreSQL 18.4 SQL & Resource-Cost Benchmarks

### 4.1 SQL Profile (`bench/bench_backend_queries.py --trials 5 --explain`, PostgreSQL 18.4)

| Endpoint | Status | Queries | Duplicate SQL | Median (ms) | SQL Time (ms) | Payload (bytes) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| `learning_dashboard` | 200 | 7 | 0 | 28.23 | 15.00 | 692 |
| `recent_catalog_study` | 200 | 2 | 0 | 10.00 | 3.00 | 14 |
| `catalog_materials` | 200 | **10** | **0** | 144.23 | 46.00 | 98,188 |
| `learning_objects_100` | 200 | 6 | 0 | 75.35 | 22.00 | 120,498 |
| `review_bank` | 200 | 3 | 0 | 12.19 | 4.00 | 69 |
| `review_queue` | 200 | 2 | 0 | 10.41 | 4.00 | 24 |
| `notifications_summary` | 200 | 1 | 0 | 3.15 | 1.00 | 31 |
| `xp_summary` | 200 | 1 | 0 | 2.96 | 1.00 | 130 |
| `streak_summary` | 200 | 3 | 0 | 6.67 | 3.00 | 403 |
| `written_exams` | 200 | 1 | 0 | 8.19 | 3.00 | 30 |
| `subscriptions_current` | 200 | 10 | 0 | 28.43 | 12.00 | 1,034 |
| `entitlements_me` | 200 | 1 | 0 | 9.41 | 3.00 | 940 |
| `bookmarks` | 200 | 2 | 0 | 13.18 | 5.00 | 52 |
| `admin_overview` | 200 | 7 | 0 | 12.66 | 7.00 | 1,432 |
| `admin_sp3_overview` | 200 | 7 | 0 | 13.08 | 8.00 | 210 |

### 4.2 Student Session Resource Cost & Biweekly PDF `503 Retry-After` (`bench/bench_resource_cost.py --rounds 10`)

| Metric | Measured Value (PostgreSQL 18.4) |
| --- | ---: |
| Student session endpoints | 11 endpoints × 10 rounds = 110 requests |
| CPU-seconds per 1,000 requests | **20.698 CPU-s** |
| Wall-seconds per 1,000 requests | **27.945 s** |
| DB queries per student session | **42.0 queries** (3,818.2 / 1,000 reqs) |
| Raw API JSON per student session | **99.2 KiB** |
| Process RSS (before → after 110 reqs) | 117.69 MiB → 130.70 MiB |
| **Biweekly PDF lock contention check** | **PASS** — `HTTP 503`, `Retry-After: 5`, `wait_ms: 199.71 ms` |
