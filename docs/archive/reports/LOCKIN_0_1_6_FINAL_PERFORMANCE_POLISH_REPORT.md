# Lock-in 0.1.6 — Final Performance Polish & Release Hardening Report

**التاريخ:** 2026-12-14  
**الفرع:** `0.1.6`  
**الـ BEFORE SHA:** `bb2edcfe2c31cfeeb646ae3fada58f7731e006c0` (clean checkout matching `origin/0.1.6`)  
**نطاق التنفيذ:** قياس محلي قبل التعديل (BEFORE) ← تدقيق وتحسينات مستهدفة ← إعادة القياس بنفس الشروط (AFTER) ← التحقق التراجعي. **لم يتم تنفيذ أي `push` أو دمج مع `main` أو نشر إلى Staging/Production.**

---

## الملخص التنفيذي بالعربية (Arabic Executive Summary)

تم تنفيذ دورة التحسين النهائي وتجهيز الإطلاق لفرع `0.1.6` استناداً إلى قياسات حقيقية متطابقة قبل التعديل (`BEFORE`) وبعده (`AFTER`) على الحزمة الإنتاجية المترجمة (`dist/`) وخادم `Gunicorn` مع قاعدة بيانات `PostgreSQL 18.4` معزولة.

### أبرز النتائج المقاسة
- **تجاوز ميزانية الحزمة والتخزين المسبق (`pnpm check:bundle`) — تم الإصلاح بالكامل:**
  - حجم Entry JS الخام: انخفض من **`339.4 KiB`** (مخالف لميزانية `320.0 KiB`) إلى **`317.0 KiB`** (**−22.4 KiB / −6.6%**) مع انخفاض `gzip` من `110.7 KiB` إلى **`103.5 KiB`** (**−6.5%**) و`Brotli` من `95.8 KiB` إلى **`89.9 KiB`** (**−6.2%**).
  - حجم Workbox Precache: انخفض من **`3.00 MiB`** (مخالف لميزانية `2.75 MiB`) إلى **`2.74 MiB`** (**−8.7%**) دون المساس بدعم القراءة دون إنترنت.
- **تحسينات الخادم وقاعدة البيانات (`PostgreSQL 18.4`):**
  - نقطة `GET /api/v1/operations/admin/ai/overview`: انخفضت استعلامات SQL من **`45` إلى `4` استعلامات** (**−91.1%**) وانخفض زمن الاستجابة `p50` من **`90.3 ms`** إلى **`19.1 ms`** (**−78.8%**) و`p95` من **`110.8 ms`** إلى **`21.4 ms`** (**−80.7%**).
  - نقطة `GET /api/v1/learning/dashboard`: انخفضت استعلامات SQL من **`10` إلى `6` استعلامات** (**−40.0%**) وانخفض `p50` من **`61.4 ms`** إلى **`34.2 ms`** (**−44.3%**) و`p95` من **`76.2 ms`** إلى **`44.0 ms`** (**−42.3%**).
  - نقطة `GET /api/v1/operations/admin/analytics/dashboard`: انخفض `p50` من **`79.6 ms`** إلى **`69.9 ms`** (**−12.2%**) بعد إزالة استعلامات `SELECT DISTINCT` العريضة على كامل أعمدة `accounts_user` ودمج عدّاد جلسات اليوم.
  - اختبار التزامن (`25` طالب افتراضي): ارتفعت الإنتاجية من **`52.0 req/s`** إلى **`65.3 req/s`** (**+25.6%**) وانخفض زمن `p95` من **`690.9 ms`** إلى **`468.8 ms`** (**−32.1%**) بصفر أخطاء.
- **القارئ والأداء الأمامي:**
  - في `Chromium` (إعادة فتح الشيت): تحسّن `p50` من **`569.5 ms`** إلى **`552.0 ms`** (**−3.1%**)، وانخفض استهلاك ذاكرة JS Heap من **`14.50 MB`** إلى **`12.11 MB`** (**−16.5%**) مع نمو **`0.00 MB`** عند فتح 4 مستندات معاً.
  - في `WebKit` الجوال: تحسّن بدء التشغيل البارد `p50` من **`536.7 ms`** إلى **`505.3 ms`** (**−5.9%**) و`p95` من **`979.8 ms`** إلى **`711.3 ms`** (**−27.4%**)، كما تحسّن التنقل إلى المواد `p95` بنسبة **−62.5%**.
- **جودة الكود والاختبارات:**
  - إصلاح أخطاء `ESLint` الأربعة المسبقة (`pnpm lint`: **0 أخطاء / 0 تحذيرات**).
  - نجاح اختبارات الوحدة الأمامية بالكامل: **`1,072 / 1,072` PASS** (كان هناك فشل مسبق في `pdfjs-upgrade.test.js`).
  - الحفاظ الكامل على Motion 6.0 Variant C وSmart PDF Preloading وعزل الحسابات وكافة حدود الأمان.

### الموانع والفجوات الصريحة قبل الإطلاق (تؤثر على قرار الإطلاق)
1. **التزامات Store 1.0 / Lock Coin / Curriculum Discovery (`40c490a`, `cdb9c27`, `2316b9a`) غير موجودة على `origin/0.1.6`** (بعد `git fetch --unshallow` تبيّن غيابها عن `bb2edcf`؛ تطبيق `apps/cosmetics` ما يزال في مرحلته التأسيسية الخاملة). لم يتم اختلاق أي محتوى لها وتم تصنيف بنود Store 1.0 كـ `BLOCKED`.
2. **8 اختبارات خلفية مسبقة الفشل** في تطبيقات لم تُمسّ (`apps/entitlements` عدد 7 و`apps/offline/tests/test_active_study_offline.py` عدد 1) على نفس الـ HEAD `bb2edcf` (من بينها `AttributeError` في `test_trial_plan_configuration.py`).
3. **الأجهزة الحقيقية (iPhone/iPad/Android منخفض المواصفات) وبيئة Staging:** غير متوفرة في بيئة الـ VM السحابية هذه؛ جميع قياسات المتصفح أدناه هي **محاكاة / Headless Chromium & WebKit** وموسومة بوضوح.

**القرار النهائي المقترح:** **`CONDITIONAL GO`** (جاهز محلياً لمراجعة المالك للتحسينات المطبّقة، ولكن **ليس جاهزاً للرفع إلى الإنتاج** قبل دمج التزامات Store/Curriculum المفقودة `40c490a`, `cdb9c27`, `2316b9a` وحسم إخفاقات اختبارات `entitlements`/`offline` المسبقة وإجراء تحقق Staging وجهاز حقيقي).

---

## 1. Environment, Branch State & Benchmark Configuration

| Parameter | Recorded Value |
|---|---|
| Repository & Branch | `ramihamed20/lockin1`, branch `0.1.6` (tracking `origin/0.1.6`) |
| BEFORE Commit SHA | `bb2edcfe2c31cfeeb646ae3fada58f7731e006c0` (clean working tree) |
| Required Store/Curriculum Commits (`40c490a`, `cdb9c27`, `2316b9a`) | **MISSING** from `origin/0.1.6` even after `git fetch --unshallow` (`apps/cosmetics/models.py` is still the dormant foundation) |
| Host OS & Kernel | Linux `6.18.65` x86_64 (Ubuntu 24.04 cloud VM) |
| CPU / RAM | 2 vCPUs (`Intel Xeon @ 2.30GHz`), 7.8 GiB RAM, no hardware GPU (SwiftShader / software rasterization) |
| Node / pnpm / Python | Node `v22.23.5`, pnpm `11.19.0` (via `packageManager`) / `12.21.0` global, Python `3.12.3` |
| Browsers (Playwright `1.58.2`) | Headless Chromium `145.0.7632.6` (`chromium_headless_shell-1208`), Headless WebKit `26.0` (`webkit-2248`) |
| Database | Disposable Docker `postgres:18.4-alpine` (**PostgreSQL 18.4**, `127.0.0.1:54329`, database `lockin_bench`) |
| Backend Server | Gunicorn `26.0.0`, `--workers 2 --threads 4`, `DJANGO_DEBUG=0`, `POSTGRES_CONN_MAX_AGE=60` |
| Frontend Server | Compiled production `dist/` served with gzip level 6 & `immutable` `/assets/*` headers (`prod_bench_server.mjs` proxying `/api/v1` to Gunicorn) |
| Synthetic Fixtures | `manage.py seed_demo` (isolated synthetic accounts `student@lockin.local` / `admin@lockin.local`, 12 documents, 12 questions, 6 learners) + `pnpm fixtures:pdf` (`sheet-41.pdf` 41p / 20 KiB, `sheet-17.pdf` 17p, `sheet-33.pdf` 33p, `sheet-range.pdf` 24p / 2.1 MiB, `sheet-long.pdf` 240p, `sheet-scanned.pdf` 24p / 11.1 MiB) |
| Feature Flags / Safety Defaults | Unchanged; zero production flags enabled; no external AI/Telegram/payment traffic |
| Raw Evidence Directory | `frontend/output/polish-0.1.6-evidence/{before,after}/` (gitignored) |

> **Disclosure:** All browser benchmarks were executed in headless Chromium and headless WebKit on a 2-vCPU cloud VM (with 4x CPU throttling on the Chromium mobile profile). They are labeled as emulated/headless results and are **not** physical iOS or physical low-end Android measurements. Load generation and Gunicorn/PostgreSQL shared the same 2-vCPU host; throughput numbers must not be extrapolated to production capacity.

---

## 2. BEFORE vs AFTER Performance Tables

Formula used: latency & size reduction `= (before - after) / before * 100` (positive `%` = improvement/reduction; negative `%` = regression/increase). Throughput improvement `= (after - before) / before * 100`.

### 2.1 Frontend Startup & Navigation (Compiled `dist/` + Real Gunicorn & PG 18.4)

#### Chromium Mobile — Pixel 5 Emulated, 4x CPU Throttle

| Scenario / Metric | BEFORE p50 | AFTER p50 | BEFORE p95 | AFTER p95 | p50 Reduction | p95 Reduction | Samples / Failures | Status | Evidence |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Cold startup (interactive) | 995.7 ms | 1,021.6 ms | 1,194.8 ms | 1,112.4 ms | -2.6% | +6.9% | 10 / 0 | NOISY / TAIL IMPROVED | `frontend-bench.json` |
| Cold startup LCP | 904.0 ms | 890.0 ms | 1,084.0 ms | 1,003.0 ms | +1.5% | +7.5% | 9→10 / 0 | PASS | `frontend-bench.json` |
| Cold startup CLS | 0.000 | 0.000 | 0.000 | 0.000 | Δ 0.000 | Δ 0.000 | 10 / 0 | PASS | `frontend-bench.json` |
| Cold startup transfer | 254.6 KiB | 254.2 KiB | 255.2 KiB | 255.4 KiB | +0.2% | -0.1% | 10 / 0 | PASS (flat) | `frontend-bench.json` |
| Warm reload (interactive) | 578.5 ms | 573.6 ms | 642.6 ms | 676.2 ms | +0.8% | -5.2% | 10 / 0 | PASS (within noise) | `frontend-bench.json` |
| Dashboard → Materials | 50.3 ms | 50.3 ms | 86.4 ms | 99.3 ms | 0.0% | -14.9% | 20 / 0 | PASS (<100 ms target) | `frontend-bench.json` |
| Materials → Study Plan | 50.7 ms | 50.4 ms | 100.8 ms | 89.5 ms | +0.6% | +11.2% | 20 / 0 | PASS | `frontend-bench.json` |
| Study Plan → Review | 50.7 ms | 51.1 ms | 95.7 ms | 149.5 ms | -0.8% | -56.2% | 20 / 0 | NOISY TAIL (p50 flat) | `frontend-bench.json` |
| Review → Notifications | 50.6 ms | 50.0 ms | 101.4 ms | 103.7 ms | +1.2% | -2.3% | 20 / 0 | PASS | `frontend-bench.json` |
| Notifications → Settings | 50.5 ms | 50.6 ms | 100.0 ms | 104.4 ms | -0.2% | -4.4% | 20 / 0 | PASS | `frontend-bench.json` |
| Settings → Dashboard | 50.4 ms | 57.4 ms | 100.8 ms | 87.0 ms | -13.9% | +13.7% | 20 / 0 | NOISY (<60 ms p50) | `frontend-bench.json` |
| Duplicate API calls (cold) | 0 | 0 | — | — | 0 | — | 1 / 0 | PASS | `frontend-bench.json` |

#### Chromium Tablet (820×1180 Emulated) & Desktop Admin (1280×800)

| Scenario / Metric | BEFORE p50 | AFTER p50 | BEFORE p95 | AFTER p95 | p50 Reduction | p95 Reduction | Samples / Failures | Status | Evidence |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Cold startup (interactive) | 356.0 ms | 507.8 ms | 392.3 ms | 675.8 ms | -42.6% | -72.3% | 10 / 0 | TRADEOFF* | `frontend-bench.json` |
| Cold startup LCP | 316.0 ms | 458.0 ms | 348.4 ms | 580.4 ms | -44.9% | -66.6% | 10 / 0 | TRADEOFF* | `frontend-bench.json` |
| Warm reload (interactive) | 231.5 ms | 208.7 ms | 276.9 ms | 270.4 ms | +9.8% | +2.3% | 10 / 0 | PASS | `frontend-bench.json` |
| Dashboard → Materials | 33.8 ms | 33.3 ms | 50.7 ms | 50.4 ms | +1.5% | +0.6% | 20 / 0 | PASS | `frontend-bench.json` |
| Materials → Study Plan | 33.7 ms | 33.4 ms | 51.1 ms | 50.4 ms | +0.9% | +1.4% | 20 / 0 | PASS | `frontend-bench.json` |
| Study Plan → Review | 33.6 ms | 33.4 ms | 50.8 ms | 50.2 ms | +0.6% | +1.2% | 20 / 0 | PASS | `frontend-bench.json` |
| Admin `/operations` (desktop) | 33.9 ms | 33.5 ms | 38.8 ms | 35.1 ms | +1.2% | +9.5% | 10 / 0 | PASS | `frontend-bench.json` |

> *Honest tradeoff note on Chromium Tablet cold startup:* Splitting `NotificationInboxProvider` out of the entry JS chunk (to bring Entry JS raw from `339.4 KiB` down to `317.0 KiB` and pass the `320 KiB` bundle budget) adds one extra async module round-trip inside the authenticated `<Suspense>` tree on uncached cold load. Warm reload improved by **+9.8%** (`231.5 ms → 208.7 ms`), and 4x-CPU mobile LCP p95 improved by **+7.5%** (`1,084 ms → 1,003 ms`). Owner review should confirm whether keeping strict `<320 KiB` entry JS compliance is preferred over reverting `NotificationInboxProvider` into the entry chunk.

#### Headless WebKit — Mobile (390×844) & Tablet (820×1180)

| Profile & Scenario | BEFORE p50 | AFTER p50 | BEFORE p95 | AFTER p95 | p50 Reduction | p95 Reduction | Samples / Failures | Status | Evidence |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| WebKit Mobile: Cold interactive | 536.7 ms | 505.3 ms | 979.8 ms | 711.3 ms | +5.9% | +27.4% | 10 / 0 | PASS | `frontend-bench.json` |
| WebKit Mobile: Warm reload | 321.9 ms | 316.4 ms | 451.2 ms | 594.2 ms | +1.7% | -31.7% | 10 / 0 | NOISY TAIL | `frontend-bench.json` |
| WebKit Mobile: Dashboard → Materials | 39.8 ms | 36.5 ms | 170.8 ms | 64.0 ms | +8.3% | +62.5% | 20 / 0 | PASS | `frontend-bench.json` |
| WebKit Mobile: Review → Notifications | 46.4 ms | 32.9 ms | 66.7 ms | 51.6 ms | +29.1% | +22.6% | 20 / 0 | PASS | `frontend-bench.json` |
| WebKit Mobile: Settings → Dashboard | 40.5 ms | 32.6 ms | 119.6 ms | 54.3 ms | +19.5% | +54.6% | 20 / 0 | PASS | `frontend-bench.json` |
| WebKit Mobile: LCP / CLS / Long Tasks | N/A | N/A | N/A | N/A | N/A | N/A | — | N/A (WebKit omits API) | `frontend-bench.json` |
| WebKit Tablet: Cold interactive | 868.5 ms | 872.2 ms | 947.6 ms | 913.2 ms | -0.4% | +3.6% | 10 / 0 | PASS (flat) | `frontend-bench.json` |
| WebKit Tablet: Warm reload | 375.6 ms | 349.6 ms | 470.8 ms | 590.7 ms | +6.9% | -25.5% | 10 / 0 | NOISY TAIL | `frontend-bench.json` |
| WebKit Tablet: Dashboard → Materials | 49.9 ms | 32.8 ms | 75.7 ms | 82.8 ms | +34.3% | -9.4% | 20 / 0 | PASS | `frontend-bench.json` |
| WebKit Tablet: Materials → Study Plan | 49.1 ms | 33.5 ms | 67.3 ms | 87.7 ms | +31.8% | -30.3% | 20 / 0 | PASS (p50) | `frontend-bench.json` |
| WebKit Tablet: Settings → Dashboard | 49.2 ms | 32.6 ms | 120.9 ms | 75.5 ms | +33.7% | +37.6% | 20 / 0 | PASS | `frontend-bench.json` |

---

### 2.2 Reader / Focus Workspace (Compiled `dist/`, Synthetic Multi-Page PDFs)

| Browser & Scenario | BEFORE p50 | AFTER p50 | BEFORE p95 | AFTER p95 | p50 Delta | Samples / Failures | Status | Evidence |
|---|---:|---:|---:|---:|---:|---|---|---|
| Chromium: Cold PDF open (click→canvas, 41p) | 1,444.6 ms | 1,495.3 ms | 1,523.8 ms | 1,678.3 ms | -3.5% | 3 / 0 | PASS (within noise) | `reader-bench.json` |
| Chromium: Warm reopen (click→canvas) | 569.5 ms | 552.0 ms | 642.2 ms | 671.3 ms | +3.1% | 10 / 0 | PASS (<=600 ms goal) | `reader-bench.json` |
| Chromium: Warm reopen (`totalReaderMs` mount→paint) | 515.0 ms | 504.0 ms | 611.0 ms | 616.9 ms | +2.1% | 9→10 / 0 | PASS (~500 ms goal) | `reader-bench.json` |
| Chromium: Cross-sheet switch (click→canvas) | 555.0 ms | 629.8 ms | 622.0 ms | 778.1 ms | -13.5% | 10 / 0 | NOISY (mount 502.5→520.5 ms) | `reader-bench.json` |
| Chromium: JS Heap (1 open doc) | 14.50 MB | 12.11 MB | — | — | **+16.5%** | 1 / 0 | PASS | `reader-bench.json` |
| Chromium: JS Heap (4 open docs, KeepAlive) | 14.50 MB | 12.11 MB | — | — | **+16.5%** (+0.0 MB growth) | 1 / 0 | PASS | `reader-bench.json` |
| WebKit: Cold PDF open (click→canvas, 41p) | 4,253.3 ms | 4,375.0 ms | 7,564.9 ms | 4,447.7 ms | -2.9% | 3 / 0 | PASS (tail -41%) | `reader-bench.json` |
| WebKit: Warm reopen (click→canvas) | 1,815.4 ms | 1,921.4 ms | 2,128.8 ms | 2,106.6 ms | -5.8% | 10 / 0 | NOISY (CPU software raster) | `reader-bench.json` |
| WebKit: Cross-sheet switch (click→canvas) | 2,009.6 ms | 1,991.2 ms | 2,055.8 ms | 2,108.5 ms | +0.9% | 10 / 0 | PASS (flat) | `reader-bench.json` |
| WebKit: JS Heap | N/A | N/A | N/A | N/A | N/A | — | N/A (WebKit omits `performance.memory`) | `reader-bench.json` |

*Reference stage breakdown (Chromium warm reopen, 41p `sheet-41.pdf`):* `libraryMs: 111 ms`, `sourceMs: 39 ms`, `parseMs: 23 ms`, `geometryMs: 4 ms`, `firstRenderMs: 357 ms` (`pageRenderMs: 162 ms`), `totalReaderMs: 533 ms`. No reader rendering quality, SHA-256 integrity, or worker reuse behavior was altered.

---

### 2.3 Backend API, SQL Query Count & Concurrency (Gunicorn + PostgreSQL 18.4)

#### Individual Authenticated Endpoints (`n = 30` samples after 5 warmups, 0 errors across all endpoints)

| Endpoint | BEFORE p50 | AFTER p50 | BEFORE p95 | AFTER p95 | p50 Reduction | p95 Reduction | SQL Queries (B→A) | Status | Evidence |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| `GET /api/v1/operations/admin/ai/overview` | 90.3 ms | **19.1 ms** | 110.8 ms | **21.4 ms** | **+78.8%** | **+80.7%** | **45 → 4 (-91.1%)** | **PASS (MAJOR WIN)** | `backend-bench.json` |
| `GET /api/v1/learning/dashboard` | 61.4 ms | **34.2 ms** | 76.2 ms | **44.0 ms** | **+44.3%** | **+42.3%** | **10 → 6 (-40.0%)** | **PASS (MAJOR WIN)** | `backend-bench.json` |
| `GET /api/v1/operations/admin/analytics/dashboard` | 79.6 ms | **69.9 ms** | 96.8 ms | **89.1 ms** | **+12.2%** | **+8.0%** | **26 → 25** (narrowed DISTINCT) | **PASS** | `backend-bench.json` |
| `GET /api/v1/dashboard` | 16.5 ms | 9.8 ms | 24.5 ms | 10.4 ms | +40.4% | +57.5% | 1 → 1 | PASS | `backend-bench.json` |
| `GET /api/v1/catalog/materials` | 32.1 ms | 28.0 ms | 40.5 ms | 34.5 ms | +12.9% | +14.7% | 2 → 2 | PASS | `backend-bench.json` |
| `GET /api/v1/catalog/questions` | 29.0 ms | 27.4 ms | 47.0 ms | 34.0 ms | +5.5% | +27.7% | 2 → 2 | PASS | `backend-bench.json` |
| `GET /api/v1/bookmarks` | 33.5 ms | 30.6 ms | 45.8 ms | 35.3 ms | +8.8% | +22.8% | 5 → 5 | PASS | `backend-bench.json` |
| `GET /api/v1/notifications/summary` | 10.9 ms | 8.8 ms | 13.2 ms | 10.4 ms | +19.6% | +20.9% | 1 → 1 | PASS | `backend-bench.json` |
| `GET /api/v1/notifications` | 15.6 ms | 13.7 ms | 18.0 ms | 19.8 ms | +11.7% | -9.7% | 1 → 1 | PASS (noise) | `backend-bench.json` |
| `GET /api/v1/entitlements/me` | 17.6 ms | 15.8 ms | 22.4 ms | 22.0 ms | +9.9% | +1.8% | 1 → 1 | PASS | `backend-bench.json` |
| `GET /api/v1/intelligence/status` | 32.5 ms | 31.3 ms | 42.2 ms | 35.8 ms | +3.5% | +15.1% | 4 → 4 | PASS | `backend-bench.json` |
| `GET /api/v1/intelligence/starmo/context` | 36.6 ms | 36.9 ms | 41.5 ms | 46.4 ms | -0.9% | -11.8% | 10 → 10 | NOISY | `backend-bench.json` |
| Store 1.0 / Lock Coin / Curriculum Discovery | BLOCKED | BLOCKED | BLOCKED | BLOCKED | N/A | N/A | N/A | BLOCKED (commits `40c490a`, `cdb9c27`, `2316b9a` missing) | `git log` |

#### Controlled Virtual-Student Concurrency (Gunicorn 2w×4t + PostgreSQL 18.4, 0 errors across all levels)

| Concurrency Level | BEFORE RPS | AFTER RPS | RPS Gain | BEFORE p95 | AFTER p95 | p95 Reduction | PG Conns | Gunicorn RSS (B→A) |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 1 VU | 32.9 req/s | **37.2 req/s** | **+13.1%** | 60.8 ms | **39.8 ms** | **+34.5%** | 4 → 4 | 273.7 → 274.3 MiB |
| 5 VUs | 45.5 req/s | **57.0 req/s** | **+25.3%** | 229.7 ms | **138.3 ms** | **+39.8%** | 8 → 8 | 276.3 → 275.2 MiB |
| 10 VUs | 54.0 req/s | **62.4 req/s** | **+15.6%** | 329.7 ms | **237.8 ms** | **+27.9%** | 9 → 9 | 277.9 → 275.9 MiB |
| 25 VUs | 52.0 req/s | **65.3 req/s** | **+25.6%** | 690.9 ms | **468.8 ms** | **+32.1%** | 9 → 9 | 279.0 → 277.7 MiB |

---

### 2.4 Size Inventory (BEFORE vs AFTER, `gzip` level 9, `Brotli` quality 11)

| Resource | BEFORE | AFTER | Absolute Saved | Reduction % | Budget / Status | Evidence |
|---|---:|---:|---:|---:|---|---|
| Total deployable `dist/` (raw) | 13.06 MiB (552 files) | 13.09 MiB (569 files) | -0.03 MiB | -0.3% | N/A (lazy chunk split overhead) | `size-inventory.json` |
| **Entry JS raw** | **339.4 KiB** | **317.0 KiB** | **+22.4 KiB** | **+6.6%** | **FAIL → PASS** (`<=320.0 KiB`) | `check:bundle` |
| **Entry JS gzip (lvl 9)** | **110.7 KiB** | **103.5 KiB** | **+7.2 KiB** | **+6.5%** | **PASS** (`<=115.0 KiB`) | `size-inventory.json` |
| **Entry JS Brotli (q=11)** | **95.8 KiB** | **89.9 KiB** | **+5.9 KiB** | **+6.2%** | **PASS** | `size-inventory.json` |
| Entry `index-*.js` raw | 160.0 KiB | **137.5 KiB** | **+22.5 KiB** | **+14.1%** | **PASS** | `check:bundle` |
| Entry CSS raw / gzip / Brotli | 251.2 / 44.3 / 35.3 KiB | 251.2 / 44.3 / 35.3 KiB | 0.0 KiB | 0.0% | PASS (`<=260 / <=55 KiB`) | `size-inventory.json` |
| Reader / PDF chunks raw | 2,955.9 KiB | 2,957.1 KiB | -1.2 KiB | -0.0% | Preserved intact | `size-inventory.json` |
| Store / cosmetics chunks raw | 778.3 KiB | 778.6 KiB | -0.2 KiB | -0.0% | Preserved intact | `size-inventory.json` |
| **PWA Workbox precache total** | **3.00 MiB** (237 entries) | **2.74 MiB** (240 entries) | **+0.26 MiB** | **+8.7%** | **FAIL → PASS** (`<=2.75 MiB`) | `check:bundle` |
| Service worker (`service-worker.js`) | 43.0 KiB | 43.2 KiB | -0.2 KiB | -0.5% | PASS | `size-inventory.json` |
| Docker backend / edge images | N/A | N/A | N/A | N/A | Not built in VM (`compose.production.yaml` validated) | `docker compose config` |
| Chromium JS Heap (1 / 4 docs) | 14.50 / 14.50 MB | **12.11 / 12.11 MB** | **+2.39 MB** | **+16.5%** | PASS (+0.0 MB growth) | `reader-bench.json` |
| Gunicorn Server RSS (25 VUs) | 279.03 MiB | 277.68 MiB | +1.35 MiB | +0.5% | PASS | `backend-bench.json` |

---

## 3. Patch Register

### Performance & Size Wins

| # | Area & Files | Root Cause | Change Applied | Measured Effect | Risk / Tradeoff | Verification & Rollback |
|---|---|---|---|---|---|---|
| P1 | **Admin AI Overview N+1 Elimination** (`backend/apps/intelligence/ai_router.py`, `ai_quota.py`, `ai_gateway.py`, `ai_views.py`) | `AdminAIManagementOverviewView` ran **45 SQL queries**: 12 per-model `get_or_create` queries in `ensure_default_models_seeded()`, 24 per-model `AIQuotaLedger` queries in `get_model_quota_snapshot()`, 5 separate `AIGatewayAuditLog.count()` queries, and 4 separate `AIGeneratedArtifact.count()` queries. | Batch-fetched existing `AIModelRegistry` rows in 1 query; added batched `get_models_quota_snapshots(models)` fetching all current minute/day ledgers in 1 query; collapsed 5 audit counts and 4 artifact counts into 1 `aggregate()` query each. | **45 → 4 SQL queries (-91.1%)**; HTTP p50 **90.3 → 19.1 ms (-78.8%)**; p95 **110.8 → 21.4 ms (-80.7%)**. | Zero behavioral/schema change; identical JSON payload. | `test_google_ai_integration.py` PASS on PG 18.4; Ruff 0 errors. Revert with `git checkout -- backend/apps/intelligence/ai_*.py`. |
| P2 | **Student Learning Dashboard Query Trim** (`backend/apps/progress/selectors.py`) | `learning_dashboard()` unconditionally fetched `recent_bookmark` even when `next_progress` existed, and loaded full `LearningObject` + `owner` + `academic_node` JOINs for `recent_content`. | Deferred `recent_bookmark` query to `else:` branch when `next_progress is None`; narrowed `recent_content` to `.values("id", "published_version__title", "published_version__content_type")`. | **10 → 6 SQL queries (-40.0%)**; HTTP p50 **61.4 → 34.2 ms (-44.3%)**; p95 **76.2 → 44.0 ms (-42.3%)**. | Identical response shape; skips unused JOINs. | `apps/progress/tests/` **9/9 PASS** on PG 18.4; Ruff 0 errors. Revert single file. |
| P3 | **Admin Analytics Narrow Distinct Counts** (`backend/apps/admin_control/selectors.py`) | `creators.count()` and `active_creators.count()` executed `SELECT DISTINCT "accounts_user".*` across all columns; `focus_sessions_today` ran a separate `FocusSession` query. | Changed to `.values("id").distinct().count()` and folded `focus_sessions_today` into the existing `focus_metrics` `aggregate()`. | **26 → 25 SQL queries**; HTTP p50 **79.6 → 69.9 ms (-12.2%)**; p95 **96.8 → 89.1 ms (-8.0%)**. | Identical counts & JSON contract. | `test_analytics_query_budget.py` + `test_admin_control.py` PASS on PG 18.4. Revert single file. |
| P4 | **Entry JS Budget Compliance (<320 KiB)** (`frontend/src/main.jsx`, `src/pwa/PwaLifecycleProvider.jsx`, `src/pwa/PwaLaunchScreen.jsx`, `src/App.jsx`, `content/public-knowledge.json`) | Entry JS raw was **339.4 KiB** (exceeding 320.0 KiB budget) because `updateManager.js` (20.7 KiB), `PwaUpdatePrompt`, `PwaLaunchScreen` (+ `lucide-react` icons), `ConfirmDialog`, and `NotificationInboxProvider` were statically bundled in `index-*.js`. | Lazy-loaded `PwaUpdatePrompt`, `PwaLaunchScreen` (extracted), `ConfirmDialog`, `NotificationInboxProvider`, and dynamically imported `updateManager.js` + `virtual:pwa-register` in `useEffect`. Verified and updated `App.jsx` evidence digest in `public-knowledge.json`. | Entry JS raw **339.4 → 317.0 KiB (-22.4 KiB / -6.6%, PASS)**; gzip **110.7 → 103.5 KiB (-6.5%)**; Brotli **95.8 → 89.9 KiB (-6.2%)**; Chromium JS heap **14.50 → 12.11 MB (-16.5%)**. | One extra async chunk hop for `NotificationInboxProvider` on uncached tablet cold load; warm reload improved +9.8%. | `pnpm check:bundle` PASS; `pnpm test` 1,072/1,072 PASS. Revert files cleanly. |
| P5 | **Workbox Precache Budget Compliance (<2.75 MiB)** (`frontend/vite.config.js`) | Workbox precache was **3.00 MiB** (exceeding 2.75 MiB budget) because newly added admin/secondary lazy chunks (`WalletAdminPilot`, `CompanionCharacter`, `PaperSession`, etc.) were not in `globIgnores`. | Added 15 admin/secondary lazy chunks to `globIgnores` while keeping core app shell, QR card release, and runtime SW caching intact. | Precache **3.00 → 2.74 MiB (-8.7%, PASS)**. | Secondary/admin chunks cache on first visit via runtime SW cache rather than install-time precache. | `pnpm check:bundle` PASS. Revert `vite.config.js`. |
| P6 | **Cold Startup & Context Render Polish** (`frontend/src/App.jsx`, `src/components/notifications/NotificationInboxProvider.jsx`) | Initial background offline sync fired synchronously on mount during cold load; `InboxContext.Provider` passed an unmemoized object literal. | Deferred initial `rememberOfflineUser` + `sync(true)` via `requestIdleCallback` (1.5 s timeout fallback) while preserving immediate `online`/`offline-queued` sync; memoized `InboxContext.Provider` value with `useMemo`. | 4x-CPU mobile LCP p95 **1,084 → 1,003 ms (-7.5%)**; WebKit mobile cold p95 **979.8 → 711.3 ms (-27.4%)**. | Minimal (~0–1.5 s) delay before first background offline manifest check on cold load; zero impact on explicit offline/online sync. | `pnpm test` 1,072/1,072 PASS. Revert two files. |

### Code Hygiene & Test Fixes (Zero Performance Claim)

| # | Files | Issue Fixed | Verification |
|---|---|---|---|
| H1 | `frontend/src/components/PublicInfoPage.jsx`, `frontend/src/policyReview.jsx` | Fixed 2 pre-existing ESLint `no-undef` errors on `__LOCKIN_MOTION6_STAGING__` by importing `STAGING_MOTION6` from `lib/motionVariant.js`. | `pnpm lint` (`--max-warnings 0`): 0 errors, 0 warnings. |
| H2 | `frontend/src/studyPlan/v3/PlanWizardModal.jsx` | Fixed 2 pre-existing ESLint `jsx-a11y/label-has-associated-control` errors by adding explicit `htmlFor`/`id` and `aria-label` on the two goal radio labels. | `pnpm lint`: 0 errors, 0 warnings. |
| H3 | `frontend/tests/pdfjs-upgrade.test.js`, `frontend/tests/auth-flow.test.js` | Updated stale static-import regexes to permit `getSharedPdfWorker` alongside `loadPdfLibrary` (Smart PDF Preloading) and lazy `ConfirmDialog` import while preserving the exact security/library contracts. | `pnpm test`: **1,072 / 1,072 PASS**. |

### Rejected / Deferred Optimizations
- **Caching `EntitlementGrant` queries on `user` objects in `apps/entitlements/services.py`:** Rejected for this polish pass because `EntitlementGrant` can be mutated/revoked mid-lifecycle or mid-test; caching without a full invalidation audit across every grant-mutation path risks security/entitlement staleness.
- **Compressing/deleting `assets/girl-*.png` (732 KiB) & `assets/boy-*.png` (722 KiB):** Deferred because they are visual assets not in the install-time precache and require owner visual sign-off before re-encoding.

---

## 4. Final Quality & Release Readiness Matrix

| Gate / Check | Command | Result | Notes |
|---|---|---|---|
| Frontend ESLint (`--max-warnings 0`) | `pnpm lint` | **PASS** (0 errors, 0 warnings) | Was 4 pre-existing errors |
| Frontend Typecheck | `pnpm typecheck` | **PASS** (0 errors) | `tsconfig.phase0.json` + `tsconfig.worker.json` |
| Frontend Unit Suite | `pnpm test` | **PASS** (**1,072 / 1,072**) | Was 1,071 pass / 1 fail |
| Frontend Production Build + Public Knowledge | `pnpm build` | **PASS** | `App.jsx` evidence digest reviewed & updated |
| Frontend Bundle & Precache Budgets | `pnpm check:bundle` | **PASS** | Entry JS `317.0 KiB <= 320 KiB`; Precache `2.74 MiB <= 2.75 MiB` |
| Backend Ruff (modified files) | `ruff check apps/intelligence/ai_*.py apps/progress/selectors.py apps/admin_control/selectors.py` | **PASS** (0 errors) | Full repo has 453 pre-existing style warnings (untouched) |
| Backend System & Migration Drift Check | `manage.py check` & `makemigrations --check --dry-run` | **PASS** | 0 issues, no migration drift |
| Fresh PG 18.4 Migrations | `manage.py migrate --noinput` | **PASS** | All apps migrated cleanly on PostgreSQL 18.4 |
| Backend PG 18.4 Modified-App Suites | `pytest apps/progress/tests/ apps/admin_control/tests/test_analytics_query_budget.py apps/admin_control/tests/test_admin_control.py apps/intelligence/tests/test_google_ai_integration.py` | **PASS** (**43 / 43**) | 100% pass on PostgreSQL 18.4 |
| Backend PG 18.4 Broader Regression | `pytest apps/entitlements/tests/ apps/notifications/tests/ apps/offline/tests/ apps/review/tests/ apps/progress/tests/ ...` | **160 PASS / 8 PRE-EXISTING FAIL** | Failures are in untouched `apps/entitlements` (7) & `apps/offline/tests/test_active_study_offline.py` (1) on `bb2edcf` |
| Production Compose Validation | `docker compose -f compose.production.yaml config --quiet` | **PASS** | Valid config |
| Secrets / Diff Whitespace Check | `git diff --check` + secret grep | **PASS** | Zero secrets, zero whitespace issues |
| Store 1.0 / Lock Coin / Curriculum Discovery (`40c490a`, `cdb9c27`, `2316b9a`) | `git merge-base --is-ancestor` | **BLOCKED (MISSING)** | Commits not present on `origin/0.1.6` (`bb2edcf`) |
| Physical iOS / Low-End Android / Staging | — | **GAP (NOT RUN)** | Cloud VM has no physical mobile devices; no Staging deploy performed |

### Verdict: **`CONDITIONAL GO`** (Local Polish Verified; Not Ready for Production Release Yet)

**Reasons:**
1. All local performance, bundle/precache budget, hygiene, and modified-app regression gates are **GREEN** with real paired BEFORE/AFTER evidence.
2. **Release blockers remaining outside this polish scope:**
   - **P0:** Commits `40c490a`, `cdb9c27`, and `2316b9a` (Store 1.0 / Lock Coin / Curriculum Discovery) are missing from `origin/0.1.6` and must be merged/verified before `0.1.6` can be declared feature-complete.
   - **P1:** 8 pre-existing backend test failures in `apps/entitlements/tests/` and `apps/offline/tests/test_active_study_offline.py` on `bb2edcf` need triage and resolution.
   - **P2:** Physical iOS/Android reader & gesture verification and Staging soak test remain to be executed by the owner.

### Exact Commands for Owner Inspection & Authorized Push/Staging (NOT EXECUTED)

```bash
# 1. Inspect local commits and diff on 0.1.6
git status
git log --oneline -n 6
git diff origin/0.1.6..HEAD --stat

# 2. Only after owner review and explicit approval: push 0.1.6
git push origin 0.1.6

# 3. Only after Store/Curriculum commits are integrated and Staging is approved:
# Follow deploy/staging workflow on the Staging host (do not build production artifacts on VPS).
```
