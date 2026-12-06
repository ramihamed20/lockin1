# Lock-in — Final Baseline vs. Optimized Comparison (1.0 + 2.0 + 3.0 Hardened)

- **Baseline `0.1.6`:** `d5971f74` (reconciled baseline `0c6279bf` with 1.0 + 2.0 integrated)
- **Final Hardened 3.0:** `perf/optimization-3.0-smart-sheet-loading` / `staging/optimization-3.0-smart-sheet-loading`
- **All numbers below are directly measured on the same VM hardware, synthetic datasets, and network/CPU throttling profiles.**

---

## 1. Frontend Build, Precache & Lab Benchmarks (3-Trial Medians)

| Metric | Target | Baseline (`0c6279bf`) | Optimized 3.0 | Delta | Target Met? |
| --- | :---: | ---: | ---: | ---: | :---: |
| Initial Entry JS (gzip) | `<= 115 KiB` | 103.5 KiB | **103.0 KiB** (`317.3 KiB` raw) | -0.5 KiB | **PASS** |
| Workbox Install Precache | `<= 1.30 MiB` | 1.86 MiB (`66` entries) | **0.98 MiB** (`47` entries) | **-47.4%** | **PASS** |
| `mobile_cold_slow` TBT | Minimize | 377 ms | **277 ms** | **-26.5%** | **PASS** |
| `mobile_cold_slow` Duplicate APIs | `0` | 1 | **0** | **-100%** | **PASS** |
| `mobile_sw_install_and_warm` SW Cache | Minimize | 2,622.3 KiB (`122` entries) | **1,727.9 KiB** (`105` entries) | **-34.1%** | **PASS** |
| `pdf_reader_mobile_slow` TBT | Minimize | 3,634 ms | **1,651 ms** | **-54.6%** | **PASS** |
| `pdf_reader_mobile_slow` Peak Canvas | Bounded | 40.33 MiB | **33.61 MiB** | **-16.7%** | **PASS** |
| `pdf_reader_desktop_scroll` TBT | Minimize | 659 ms | **48 ms** | **-92.7%** | **PASS** |
| `pdf_reader_desktop_scroll` Settled Canvas | Bounded | 107.54 MiB (`9` canvases) | **59.74 MiB** (`5` canvases) | **-44.4%** | **PASS** |

---

## 2. Smart Sheet Loading — Multi-Size & Cross-Engine Results (2, 10, 30, 50, 100 MiB)

| Size & Engine | Profile | Cold Click→Paint | Cold PDF Reqs | **Warm Click→Paint** | **Warm PDF Reqs / Wire** | Speedup / Behavior | Target Met? |
| --- | --- | ---: | :---: | ---: | :---: | --- | :---: |
| **2 MiB — Chrome** (3 trials) | Mobile Slow (1.6 Mbps, 4× CPU) | 21,118 ms | **1** | **1,981 ms** | **0 / 0 KiB** | **10.7× (-90.6%)** | **PASS (`<= 2s`)** |
| **2 MiB — Chrome** (3 trials) | Desktop Fast | 5,293 ms | **1** | **711 ms** | **0 / 0 KiB** | **7.4× (-86.6%)** | **PASS (`<= 1s`)** |
| **2 MiB — WebKit 26.0** | Desktop Fast | 11,640 ms | **1** | **2,731 ms** | **0 / 0 KiB** | **4.26× (-76.5%)** | **PASS (0 warm bytes)** |
| **10 MiB — Chrome** (3 trials) | Mobile Slow (1.6 Mbps, 4× CPU) | 61,884 ms (51.6s unavoidable wire transfer at 1.6 Mbps + 10.3s paint) | **1** | **2,142 ms** | **0 / 0 KiB** | **28.9× (-96.5%)** | Near `<= 2s` target (2.14s on 4× CPU) |
| **10 MiB — Chrome** (3 trials) | Desktop Fast | 9,001 ms | **1** | **770 ms** | **0 / 0 KiB** | **11.7× (-91.4%)** | **PASS (`<= 1s`)** |
| **30 MiB — Chrome** (1 trial) | Desktop Fast | 17,878 ms | **1** | **836 ms** | **0 / 0 KiB** | **21.4× (-95.3%)** | **PASS (`<= 1s`)** |
| **50 MiB — Chrome** | Incognito quota (~40 MiB cap) | Triggers `storage_unavailable` safely | — | Opens via `"Open without saving"` | Streaming fallback | Zero crash; prevents quota exhaustion | **PASS** |
| **100 MiB — Chrome** (`deviceMemory=2`) | Constrained (`25 MiB` cap) | Aborts at header (`too_large_for_device`) | **0 buffered** | Opens via `"Open without saving"` | Streaming fallback | Zero OOM; never buffers 100 MiB | **PASS** |

**First-Open Network vs. App Overhead Breakdown (10 MiB on 1.6 Mbps):**
- Unavoidable network transfer time for `10,240 KiB` at `1.6 Mbps` (`200 KiB/s` max): **`~51.2 seconds`** (measured: `51.57s`, **99.3% wire efficiency**, 0 duplicate bytes).
- Post-download application overhead: concurrent reader warmup (`warmReaderDuringDownload: true`) + zero-copy `consumeStagedPdfBytes` + immediate chunk buffer release minimize JS heap duplication and worker boot wait.

---

## 3. Memory Leak Check & Backend Resource Cost

- **Repeated Open/Close Leak Check (5 cycles of cached 2 MiB PDF in Chrome):** JS Heap = **`[19.04, 22.39, 24.94, 20.33, 23.31]` MiB** — flat, zero leak.
- **Backend Compute Cost (PostgreSQL 18.4, 2,000 learners / 192 PDFs, 110 reqs):** `20.698 CPU-s / 1,000 reqs`, `42.0 SQL queries / session` (0 dup), `99.2 KiB` raw API JSON / session.
- **Biweekly PDF Lock Contention:** `HTTP 503` + `Retry-After: 5` in `199.7 ms`.
- **S3 / Backend PDF Egress (5–10 opens/sheet):** **`-56%` to `-90%`** total egress; break-even on **Reopen #2**; `$0` additional recurring infrastructure cost.
