# Lock-in — Smart Sheet Loading & Local PDF Cache Security Audit

> **Scope & Honest Boundary:** Browser-local caching (`Cache Storage` + `IndexedDB`) is an **authenticated performance and offline-study cache**, **not DRM**. Browser storage can be cleared by the user or OS (especially Safari/iOS under storage pressure), and local bytes on a device are governed by the browser's origin security boundary. Every server-side authorization invariant remains authoritative.

---

## 1. Security & Privacy Invariants Audit

| Invariant | Implementation | Verification Evidence | Status |
| --- | --- | --- | :---: |
| **Strict Account-Level Isolation** | Private per-user Cache Storage (`lock-in-private-offline-v1-${userId}`) + per-user IndexedDB (`offlineDatabase` keyed by `userId`), session-fenced via `captureOfflineSession(userId)` | `smart-sheet-loading.test.js` (account switch & cross-account read test) | **PASS** |
| **Live Subscription & Content Entitlement Enforcement** | Online opens ALWAYS call `/api/v1/catalog/documents/...` before cold download AND before warm cache open; `401`/`403`/locked marks cached access revoked (`setStoredPdfAccess(..., false)`) and enters `access_denied` | `smart-sheet-loading.test.js` + PostgreSQL 18.4 `apps/files/tests/test_subscription_gate.py` & `apps/entitlements/tests/` (`151/151 PASS`) | **PASS** |
| **Signed Offline Lease Expiration** | Offline opens require valid `offlineAccessStatus(userId).available === true`; expired or revoked leases block cached opens | `smart-sheet-loading.test.js` + `frontend/tests/offline-*.test.js` (`1,009/1,009 PASS`) | **PASS** |
| **Online-Only Policy Respect** | Documents flagged `onlineOnly` / `online_only` bypass local persistence completely and stream online only | `smart-sheet-loading.test.js` security invariants test | **PASS** |
| **Logout & Account-Switch Purge** | `invalidateOfflineSession()` notifies `onOfflineSessionInvalidated` → aborts all in-flight transfers, clears in-memory resume buffers, clears staged PDF bytes; `forgetOfflineUser()` deletes per-user Cache Storage & IDB metadata | `smart-sheet-loading.test.js` | **PASS** |
| **Document Version & Checksum Revalidation** | Downloads verify `%PDF-` magic header, exact `Content-Length`, and full `crypto.subtle.digest("SHA-256")` against server `checksum_sha256`; version mismatch invalidates stale cache and restarts cleanly on `200 OK` | `smart-sheet-loading.test.js` + Chrome/WebKit E2E (`smart-sheet-loading.spec.js`) + `test_delivery_cache.py` | **PASS** |
| **Partial / Corrupted Entry Prevention** | Atomic commit (Cache Storage write -> IDB commit under `mutateOfflineCache` lock -> rollback on failure); corrupted signature/checksum throws before saving | `smart-sheet-loading.test.js` | **PASS** |
| **HTTP Cache & Edge Protection** | Protected PDF responses strictly emit `Cache-Control: private, no-store` alongside strong `ETag` and RFC 9110 `If-Range`; Workbox precache strictly excludes `/api/v1/files/*` | `backend/apps/files/tests/test_delivery_cache.py` (`PASS` on Postgres 18.4) | **PASS** |
| **CSP `connect-src 'self'` Compliance** | Staged and cached PDFs are handed to PDF.js as `Uint8Array` (`{ data }`), never `blob:` URLs | `pdfSource.js` + Chrome & WebKit E2E (`4/4 PASS`) | **PASS** |
| **Preservation of Student Data on Cache Clear** | `clearSmartSheetCacheOnly` removes only `smart:*` PDF entries — never deletes annotations, notes, highlights, bookmarks, progress, or explicit offline downloads | `smart-sheet-loading.test.js` + `OfflineSettings.jsx` | **PASS** |
| **Adaptive OOM & Quota Protection** | Dynamic budget `min(200 MiB, 20% available quota with 50 MiB headroom)`, active-sheet LRU pinning, and `maxFullPrepareBytes` (`25/60/120 MiB`) controlled streaming fallback | `smart-sheet-loading.test.js` + Chrome `50/100 MiB` fallback check | **PASS** |

---

## 2. Zero-Leak Telemetry Audit (`frontend/src/lib/perfTelemetry.js`)

- Emits allowlisted scalar metrics only (`outcome`, `profile`, `sizeBucket`, `downloadMs`, `verifyMs`, `saveMs`, `prepareMs`).
- Never includes URLs, tokens, emails, user IDs, document titles, or PII.
- Inactive unless `VITE_PERF_RUM_ENDPOINT` is explicitly configured; verified by `frontend/tests/adaptive-performance.test.js`.
