# Lock-in — Optimization 3.0 Architecture & Engineering Report

- **Branch:** `perf/optimization-3.0-smart-sheet-loading`
- **Base `0.1.6` SHA:** `d5971f74927e3ee6f1e36e7a51b1be7bc417ea9d`
- **Prior Perf Continuity:**
  - Backend Memory Optimization 1.0 (`perf/backend-memory-optimization` @ `ceae251409fa6153eaf27b0d240c67d3aa9090c0`) — **integrated in full**
  - Full-Stack Optimization 2.0 (`perf/full-stack-optimization-2.0` @ `98970b1dd89d5989be83d9588d057562195437bb`) — **integrated in full**
- **Target Constraints:** Existing modular monolith stack (Django/DRF + PostgreSQL 18.4 + React/Vite/PWA + PDF.js + Gunicorn `2w × 8t` + Nginx); zero added paid services, Redis, Celery, or WebSockets; zero weakening of security, subscription/entitlement, financial, or CSP invariants.

---

## 1. Executive Summary & Priorities

Optimization 3.0 delivers five concrete engineering pillars designed for students on older phones and slow/unstable mobile networks (1.6 Mbps / 150 ms RTT Libya profile) while reducing repeat server/S3 bandwidth and CPU cost:

1. **P0 — Smart Sheet Loading & Secure Local Cache (Primary Feature):**
   - Replaces blank-reader waiting on uncached sheets with in-place, real byte-based progress below the clicked sheet card/edition (`SmartSheetProgressBar`), automatic reader opening upon completion, and instant zero-PDF-network warm reopens from account-scoped private Cache Storage + IndexedDB.
   - Eliminates double-downloading via short-lived session-fenced staged bytes handoff (`stagePreparedPdfBytes`) and supports RFC 9110 `ETag` + `If-Range` + HTTP `206` resumable transfers while preserving `Cache-Control: private, no-store` on all protected PDFs.
   - Zero cold-boot overhead on Dashboard: `useSmartSheetOpen` lazily imports `smartSheetLoader.js` on click, and `Dashboard.jsx` lazy-mounts `SmartSheetProgressBar` only when an active snapshot exists.
2. **P1 — Adaptive Performance Engine (`frontend/src/lib/adaptivePerformance.js`):**
   - Classifies runtime devices into `constrained`, `balanced`, and `capable` profiles using `deviceMemory`, `hardwareConcurrency`, `NetworkInformation` (`effectiveType`, `saveData`), and EWMA long-task pressure (`PerformanceObserver`).
   - Immediate downgrade under stress, conservative 15-second upward hysteresis, hidden-tab pause, and safe `"balanced"` default when browser APIs are absent (e.g., iOS Safari).
   - Governs route prefetching (`routePrefetch.js`), workspace keep-alive LRU (`WorkspaceKeepAlive.jsx`), edition preloading (`Materials.jsx`), parallel PDF.js warmup, and Split Screen concurrency (`smartSheetLoader.js`).
3. **P2 — Boot Payload, Precache Size & Duplicate API Elimination:**
   - Extracted `POLICY_VERSION` into `frontend/src/lib/policyVersion.js` so `PolicyNotice.jsx` and `Subscription.jsx` no longer pull the 25 KiB `policyContent.js` legal prose bundle onto every authenticated boot.
   - Moved `card/release/**/*.webp` marketing visuals (~880 KiB) from install-time Workbox precache into versioned on-demand runtime caching in `service-worker.js` while keeping `/home/`, `/en/home/`, and Card HTML/CSS/JS/SVG/woff2 offline: install-time Workbox precache dropped from **`1.86 MiB (66 entries)` → `0.98 MiB (47 entries)` (`-47.5%`)**, and total SW cache dropped **`2,622.3 KiB → 1,727.9 KiB` (`-34.1%`)**. Tightened CI precache budget in `frontend/scripts/check-bundle.mjs` from `1.95 MiB` → `1.30 MiB`.
   - Added opt-in `seedAsyncDataCache` + `freshMs: 10_000` in `frontend/src/hooks/useAsyncData.js` so Shell's `StreakCard` seeds Dashboard's streak cache, eliminating the duplicate sequential `GET /api/v1/progression/streak` on cold boot (`duplicateApiRequests: 1 → 0`) without mutating `motivationApi.streakSummary`.
   - Also reconciled all 6 pre-existing `0.1.6` frontend test failures (fixing a real missing `/card* → /home/` redirect in `deploy/staging/nginx.dev.conf`) and all 3 pre-existing Free Access backend test failures in atomic baseline commits (`bf50f194`, `0c6279bf`).
4. **P3 — PDF Reader Main-Thread Yielding & Split Screen Queue:**
   - Added a 1-frame `requestAnimationFrame` yield between consecutive queued page rasterizations in `pdfRenderQueue.js` (0 ms delay on page 1) and chunked batch yielding in off-screen page measurement in `ContinuousA4Pdf.jsx`.
   - Cut mobile slow-network PDF TBT by **`-54.6%`** (`3,634 ms → 1,651 ms`) and desktop scroll PDF TBT by **`-92.7%`** (`659 ms → 48 ms`), while reducing desktop settled canvas memory by **`-44.4%`** (`107.54 → 59.74 MiB`).
   - Added Split Screen download queueing (`enqueueSplitSheetLoad`) prioritizing the active pane and capping concurrent full-PDF transfers by Adaptive Performance profile.
5. **P4 & P5 — Backend Delivery Contract, Catalog SQL Trim & Privacy-Safe RUM:**
   - `backend/apps/files/views.py`: Emits strong versioned `ETag` (`"{id}:{sha256[:16]}"`) on all delivered managed files while strictly keeping `Cache-Control: private, no-store` on protected PDFs; enforces RFC 9110 `If-Range` (`206` on exact ETag match, full `200` restart on mismatch).
   - `backend/apps/content/views.py` & `backend/apps/questions/written_exams.py`: Deferred unused `summary`/`metadata` columns in `_published_documents_by_subject`, checked `published_question_counts(all_sheet_ids)` before `visible_sheets(...)` (avoiding redundant queries when no published written exams exist), and passed `has_access=full_access` to avoid duplicate entitlement checks.
   - `frontend/src/lib/perfTelemetry.js`: Allowlisted scalar timing/bucket/outcome RUM (`sendBeacon` on `pagehide`/`visibilitychange` only when `VITE_PERF_RUM_ENDPOINT` is explicitly configured; zero URLs, tokens, titles, or PII).

---

## 2. S3 / Backend Bandwidth & Resource Cost Analysis

### 2.1 First Open vs. Repeated Opens (Smart Sheet Loading vs. Streaming Range Requests)

| Sheet Size | Mode | 1st Open Requests (PDF) | 1st Open Egress | Reopen #2..#N Requests (PDF) | Reopen #2..#N Egress | Total Egress Over 5 Opens | Total Egress Over 10 Opens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **2 MiB** | Streaming Range (2.0) | 3–8 Range GETs | ~1.2–2.0 MiB | 3–8 Range GETs each | ~1.2–2.0 MiB each | ~6.0–10.0 MiB | ~12.0–20.0 MiB |
| **2 MiB** | **Smart Sheet 3.0** | **1 GET** (`200`) | **2.0 MiB** | **0 PDF GETs** (metadata auth only) | **0 MiB** | **2.0 MiB (`-67%` to `-80%`)** | **2.0 MiB (`-83%` to `-90%`)** |
| **10 MiB** | Streaming Range (2.0) | 8–24 Range GETs | ~4.5–10.0 MiB | 8–24 Range GETs each | ~4.5–10.0 MiB each | ~22.5–50.0 MiB | ~45.0–100.0 MiB |
| **10 MiB** | **Smart Sheet 3.0** | **1 GET** (`200`) | **10.0 MiB** | **0 PDF GETs** (metadata auth only) | **0 MiB** | **10.0 MiB (`-56%` to `-80%`)** | **10.0 MiB (`-78%` to `-90%`)** |
| **30 MiB** | Streaming Range (2.0) | 15–60 Range GETs | ~12.0–30.0 MiB | 15–60 Range GETs each | ~12.0–30.0 MiB each | ~60.0–150.0 MiB | ~120.0–300.0 MiB |
| **30 MiB** | **Smart Sheet 3.0** | **1 GET** (`200`) | **30.0 MiB** | **0 PDF GETs** (metadata auth only) | **0 MiB** | **30.0 MiB (`-50%` to `-80%`)** | **30.0 MiB (`-75%` to `-90%`)** |

**Break-even & Edge Impact:**
- **Single-open skimmers (opened once, read 1–2 pages, never reopened):** Smart Sheet transfers the full file once instead of ~25–50% via Range GETs — higher first-open bytes, but strictly `1` backend/S3 GET instead of `6–30` Range GETs (dramatically fewer Gunicorn thread acquisitions and S3 GET ops).
- **Typical university study pattern (student reopens a sheet 4–12× across a term + exam week):** Break-even occurs on **Reopen #2**; across 5–10 opens, total backend/S3 PDF egress drops **`56%–90%`** and PDF Gunicorn requests drop **`80%–98%`**.
- **Interrupted downloads:** RFC 9110 `If-Range` + `Range: bytes=<offset>-` resumes cleanly without discarding already-downloaded bytes unless the file version changed.

### 2.2 Backend Compute Cost (Measured on PostgreSQL 18.4, 2,000 Learners / 192 Sheets)

Measured via `bench/bench_resource_cost.py --rounds 10` (110 requests across 11 core student session endpoints):
- **CPU cost:** `20.698 CPU-seconds / 1,000 requests` (~`20.7 ms` CPU/req)
- **Wall time:** `27.945 s / 1,000 requests` (~`27.9 ms` wall/req)
- **Database queries:** `42.0 queries / student session` (`3,818.2 queries / 1,000 requests`, 0 duplicates)
- **API JSON payload per session:** `99.2 KiB` raw (~`18 KiB` gzipped)
- **Biweekly PDF concurrency protection:** Confirmed `HTTP 503` + `Retry-After: 5` in `199.7 ms` under simulated lock saturation (preventing stacked WeasyPrint child RSS spikes).

---

## 3. Feature Flag & Instant Rollback Plan

Smart Sheet Loading is controlled by `frontend/src/offline/smartSheetConfig.js`:
- **Build-time kill switch:** Set `VITE_SMART_SHEET_LOADING=0` and rebuild the frontend image.
- **Runtime diagnostic override:** `window.__LOCKIN_SMART_SHEET_LOADING__ = false`.
- **Zero data loss on rollback:** Disabling Smart Sheet Loading returns all sheet clicks immediately to Lock-in's standard streaming reader (`ContinuousA4Pdf`) without touching any student annotations, notes, bookmarks, study progress, or explicit offline downloads.
- **Backend compatibility:** Adding strong `ETag` and RFC 9110 `If-Range` to `ManagedFileView` is strictly additive and backwards-compatible with every existing client and `Cache-Control: private, no-store` rule.
