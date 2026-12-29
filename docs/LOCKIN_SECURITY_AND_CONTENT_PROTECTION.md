# Lock-in 0.1.7 — Security, Paid-Content Protection & Financial Integrity Audit

- **Scope:** Paid PDF/media delivery lifecycle, offline lease revocation, OWASP Top 10 / auth / sessions / QR / OAuth / passkeys, Free Access 1.0 object-level enforcement, Nginx/Cloudflare edge headers, and `wallet2` / payments / refunds financial atomicity.

---

## 1. Paid Content & Protected PDF Delivery Lifecycle

### 1.1 Current End-to-End Architecture (Verified in Source)
1. **Private Object Storage (`backend/config/settings/storage.py:22, 65-78`, `compose.production.yaml:84-93`):** Production enforces private Cloudflare R2 (`STORAGE_BACKEND=s3`, `default_acl=None`, `querystring_auth=True`, `CacheControl: private, max-age=0, no-store`). No `/media/` route exists in Nginx (`deploy/container-host/nginx.conf.template:105-107`).
2. **Authorization & Delivery (`backend/apps/files/views.py:124-297`):**
   - Permanent URL shape: `/api/v1/files/<uuid>/view` and `/api/v1/files/<uuid>/download` (no bearer token in URL, so URLs shared across accounts fail immediately with `401`/`403` because session auth + entitlement check runs on every request).
   - Supports HTTP `Range` (`206 Partial Content`, `64 KiB` chunks), `If-Range` with strong ETag, `Cache-Control: private, no-store`, and `connection.close()` before streaming (`views.py:295-296`).
   - Uses local 4 GiB SHA-256-verified LRU read-through cache (`platform_core/object_cache.py`) in front of R2.
3. **Cache-Key & SW Isolation (`frontend/src/service-worker.js:138-140`):**
   - Service worker explicitly bypasses `/api/` and `Range` requests (zero cross-user API caching).
   - Offline PDFs stored per-user in Cache Storage (`lock-in-private-offline-v1-<userId>`) and questions in per-user IndexedDB (`lock-in-offline-v1-<userId>`), gated client-side by a 24-hour Ed25519-signed JWT lease (`backend/apps/entitlements/offline_lease.py:27`).

### 1.2 Architecture Comparison: Protecting & Scaling Paid PDFs

| Architecture Option | Auth & URL-Sharing Safety | Gunicorn Thread Pinning | HTTP Range & PDF.js | Offline & Annotation Compat | Complexity & Cost | Verdict for Lock-in |
|---|---|---|---|---|---|---|
| **Current: Django `StreamingHttpResponse` + `object_cache`** | **High** (session-checked per request; shared URLs useless) | **CRITICAL BOTTLENECK** (pins 1 of 24 threads per transfer up to 300s) | Works (`206`), but 5–8 DB queries per Range chunk | Full | `$0` extra | **Keep <300 CCU; replace before 500 CCU** |
| **Nginx `X-Accel-Redirect` to `object_cache` (Recommended Phase 1)** | **High** (Django authorizes in <10ms, returns internal header; Nginx streams bytes at C speed) | **Eliminated** on cache hits (95%+ of reads) | Native Nginx `206` Range + `sendfile` | Full (same `/api/v1/files/` URL) | `$0` extra; ~30 lines Nginx + Django | **RECOMMENDED FIRST STEP** |
| **Short-Lived Presigned R2 URLs (30–60s TTL) on Cache Miss** | **Medium-High** (shareable only for 30–60s; never public CDN cached) | **Eliminated** on cache misses too | Native R2 `206` Range (requires CORS + Range renewal on expiry) | Full | `$0` egress on R2 | **RECOMMENDED COMPLEMENT for cache misses & multi-replica** |
| **Cloudflare Worker Signed-Cookie / Edge Proxy** | **High** (account-bound HMAC cookie checked at edge) | **Eliminated** | Native Range; zero origin bandwidth | Requires cookie renewal logic | Worker request fees + extra deploy artifact | **DEFER until >5,000 CCU or global multi-region** |
| **Public CDN Cache** | **UNSAFE** (cross-user leak / bypass) | Eliminated | Native | — | — | **FORBIDDEN (Never cache paid PDFs publicly)** |

### 1.3 Realistic DRM & Watermarking Assessment
- **Hard Reality:** No browser-delivered PDF can be made cryptographically impossible to copy once rendered to a subscribed user's screen or fetched by PDF.js.
- **`block_file_export=True` Gap (`content/policies.py:145-156`, `files/views.py:124-297`):** Currently blocks `/download` and omits the sheet from the offline manifest, but `/view` still serves exact unwatermarked PDF bytes.
- **Pragmatic Deterrence (P2):**
  1. For high-value `block_file_export=True` sheets, add lightweight per-user forensic watermarking (subtle diagonal user ID/email stamp or PDF metadata fingerprint) generated on demand and cached per `(user_id, file_id)` with short TTL.
  2. Add sequential bulk-fetch anomaly logging on `/api/v1/files/<id>/view` (e.g., >20 distinct paid PDFs fetched in 10 minutes by one account) to flag scraping/credential-sharing accounts.

---

## 2. Verified Security Findings & Fixes

| ID | Severity | Finding & Exact Location | Status |
|---|---|---|---|
| **SEC-1** | **P0** | **`App.jsx:410-420` (`onUnauthorized`) did not revoke offline user scope/lease/downloads.** A server-revoked session could go offline and reload right back into User A's offline account via `restoreOfflineUser()`, or leave `CURRENT_USER_KEY` and `preparedReader` resident on shared devices. | **FIXED in PR #206** (`bb7d506`) + regression test |
| **SEC-2** | **P1** | **`frontend/src/offline/coordinator.js:372-407` did not revoke offline lease or paid downloads on `403`.** Revoked/refunded/expired subscribers kept up to 24h of offline access to paid PDFs & answer keys after the server explicitly denied `/offline/lease/`. | **FIXED in PR #206** (`bb7d506`) + regression test |
| **SEC-3** | **P1** | **`deploy/container-host/nginx.conf.template:14-86` stripped Django's HSTS header without emitting `Strict-Transport-Security`** and omitted `limit_req`/`limit_conn` on `/api/v1/files/` + `real_ip` proxy resolution. | **HSTS FIXED in PR #206**; `limit_conn` & `real_ip` tracked in Backlog |
| **SEC-4** | **P1** | **Single-question written AI grading (`written_grading.py:205`) bypassed `UNSAFE_TO_FORWARD` PII & prompt-injection filter** (unlike `written_exam_worker.py:44-51`). | **FIXED in PR #205** (`694d979`) |
| **SEC-5** | **P1** | **Uploaded student avatars & images (`files/services.py:253-286`) retain raw EXIF/GPS PII** (up to 5 MB verbatim). | **Backlog P1** (re-encode via Pillow to strip EXIF) |
| **SEC-6** | **P2** | **Free Access 1.0 bypass on paid `PRACTICE_IMAGE` files (`files/views.py:159-165`).** Granted free access to *all* paid practice slides whenever a subject had any free sheet, and wrongly denied `questions.access`-only subscribers when `FREE_ACCESS_V1_ENABLED=False`. | **FIXED in PR #206** (`bb7d506`) |
| **SEC-7** | **P2** | **Free Access 1.0 post-expiry leakage on `assessments/views.py:318-457` and `review/views.py:105-250`.** Expired subscribers can continue resuming/submitting previously started paid attempts and reviewing paid `ReviewItem`s with full explanations. | **Requires Owner Policy Sign-Off** (Backlog P2) |
| **SEC-8** | **P2** | **Passkey registration lacks re-authentication & sets `require_user_verification=False` (`accounts/views.py:843-878`, `passkeys.py:178, 292`).** A hijacked session can register a persistent passkey surviving password changes. | **Backlog P2** (require recent re-auth) |
| **SEC-9** | **P3** | **`LockinCodePreviewView` (`payments/views.py:261-298`)** rate-limits only on `(user, IP)` (no user-only or IP-only budget) and exposes distinct state errors; Google One Tap (`accounts/oauth.py:602-669`) lacks single-use nonce replay protection; duplicate `X-Frame-Options` (`SAMEORIGIN` vs `DENY`) on `/api/v1/files/`. | **Backlog P3** |

---

## 3. Financial & Auth Controls Verified Strong (No Action Required)

- **Wallet2 & Payments (`wallet2/ledger.py`, `checkout.py`, `peer_transfers.py`, `refunds.py`, `gateway.py`):** Strict integer millimes, positive-amount bounds, deterministic `select_for_update()` lock ordering (`SubscriptionAccount -> TransferTopup/Subscription -> Wallet`; `peer_transfers` sorted by `pk`/`account_id`), `assert_wallet_reconciled()`, `pg_advisory_xact_lock`, ECDSA P-256 gateway signatures with 5-minute replay windows, and HMAC-verified Telegram operator callbacks with deterministic idempotency keys.
- **Auth, CSRF & RBAC (`accounts/`, `admin_control/`, `settings/production.py`):** `CsrfEnforcedSessionAuthentication` on all unsafe requests, `__Host-` cookies, `MinimumLengthValidator(12)`, anti-enumeration on login/register/reset/passkey-options, `/admin/` blocked (`404`) at Nginx, and capability-gated operator APIs.
