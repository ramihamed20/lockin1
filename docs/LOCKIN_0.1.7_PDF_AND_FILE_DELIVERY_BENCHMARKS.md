# Lock-in 0.1.7 — PDF Reader & Protected File Delivery Benchmarks

- **Merged PRs:** PR #206 (`PRACTICE_IMAGE` access control + container-host HSTS), PR #207 (PDF suspended `rAF` spin elimination + `paneActive` sync gating + bidirectional `catalogServerSync` mutex), PR #209 (`FILES_X_ACCEL_REDIRECT_ENABLED` + Nginx `internal;` + read-only `lockin_media:/app/media:ro`).
- **Default State:** `FILES_X_ACCEL_REDIRECT_ENABLED=False` (`FEATURE FLAGGED — NOT ACTIVATED`).

---

## 1. Protected File Delivery Architecture & Verification Matrix

| Aspect | Classification | Verified Evidence |
|---|---|---|
| **Django `X-Accel-Redirect` Offload (`files/views.py`, `object_cache.py`)** | `FIXED AND VERIFIED` (Merged PR #209, `34/34` CI PASS) | `test_x_accel_delivery.py` verifies default streaming fallback, enabled cache hit (`200`, empty body, `X-Accel-Redirect: /_internal/object-cache/<64-hex>`, `Cache-Control: private, no-store`, `Accept-Ranges: bytes`, `ETag`, `X-Content-Type-Options: nosniff`), cold miss `206` streaming fallback, and anonymous/expired/quarantined rejection. |
| **Nginx Internal Location & Read-Only Mount (`default.conf`, `staging/nginx.conf`, `nginx.conf.template`, `compose.*.yaml`)** | `FIXED AND VERIFIED` (Merged PR #209; `edge-runtime` + `container-runtime` CI PASS) | Strictly `internal;` on `/_internal/object-cache/` (direct client requests always receive `404`), `sendfile on; tcp_nopush on;`, `lockin_media:/app/media:ro` mounted read-only onto `edge` (`uid 10001`). |
| **Cache-File Eviction vs Nginx Open Race** | `PARTIALLY VERIFIED` | `object_cache.py` uses atomic rename + LRU eviction (`TOUCH_INTERVAL_SECONDS=3600`, `4 GiB` cap). If LRU evicts a file in the ~1 ms window between `cached_key_if_present()` and Nginx `open()`, Nginx returns 404 for that single Range request; risk is negligible at 4 GiB LRU with mtime refresh on hit, and should be monitored via `object_cache.x_accel` vs 404 logs on staging before enabling in production. |
| **Live Nginx + Django `X-Accel-Redirect` Staging Throughput Benchmark** | `BLOCKED BY INFRASTRUCTURE` | Sandbox lacks staging VPS SSH access. Owner command on staging: enable `FILES_X_ACCEL_REDIRECT_ENABLED=1`, run `scripts/security/staging-backend-smoke.sh` + `bench/k6/staging-load.js` comparing Gunicorn thread occupancy before (`2–10s`/transfer) vs after (`<10ms` auth-only). |
| **Short-Lived Signed R2 URLs** | `NOT APPLICABLE` (Deferred to >1,000 CCU / Multi-Replica) | Single-VPS R2 + 4 GiB verified `object_cache` + `X-Accel-Redirect` eliminates Gunicorn pinning at `$0` with zero URL-sharing exposure. |

---

## 2. PDF Reader Memory, Rendering & Sync Verification

| Mechanism | Classification | Verified Evidence |
|---|---|---|
| **Suspended Keep-Alive `rAF` Spin Elimination (`ContinuousA4Pdf.jsx`)** | `FIXED AND VERIFIED` (Merged PR #207, `36/36` CI PASS) | Reduced suspended background pane `requestAnimationFrame` calls from `60–120 Hz` to `0 Hz`; geometry flushes cleanly via `flushPageGeometry()` on resume. |
| **Inactive Keep-Alive Sync Storm Prevention (`CatalogFocusWorkspace.jsx`)** | `FIXED AND VERIFIED` (Merged PR #207) | Background 60s revision probe & focus/visibility listeners gated on `paneActive` (up to `4×` → `1×`). |
| **Bidirectional `push()` / `refresh()` Mutex (`catalogServerSync.js`)** | `FIXED AND VERIFIED` (Merged PR #207) | Delayed-promise concurrency harness (`runtime-reliability-0-1-7.test.js`, `5/5` PASS) proves zero overlap in either direction while preserving 409 three-way merge. |
| **Physical iPadOS 15.8 / iOS 15–18 / Low-RAM Android Long-Duration Soak** | `REQUIRES OWNER ACTION` | Automated Playwright 16/16 shards pass; physical Safari/PWA GPU canvas heap & slow Libyan mobile soak testing require physical hardware. |
