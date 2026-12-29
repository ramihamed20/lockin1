# Lock-in 0.1.7 — Performance Regression Matrix & Phase Zero Recovery

---

## 1. Phase Zero CI Regression Recovery Matrix

Every GitHub Actions failure on PR #220 (`run 52127727807`) was diagnosed to root cause and resolved without weakening any security or behavioral test:

| Failing CI Job(s) | Failing Tests / Checks | Root Cause | Permanent Fix | Verified Result |
|---|---|---|---|---|
| `backend (1/3)`, `(2/3)`, `(3/3)` | 35+ auth, session, Google OAuth, Telegram OIDC, Passkey, QR login, sliding session, password rotation, and admin HTTP tests (`403 Forbidden` / `KeyError`) | `base.py` replaced `AUTHENTICATION_BACKENDS` with only `LockinModelBackend`, while `accounts/services.py:998` still called `login(..., backend="django.contrib.auth.backends.ModelBackend")`. Django rejected sessions whose `_auth_user_backend` was not listed. | Kept `ModelBackend` as fallback second entry in `AUTHENTICATION_BACKENDS` (preserving existing production sessions) and updated `establish_account_session` to use `settings.AUTHENTICATION_BACKENDS[0]`. | **193/193 PASS** on real PostgreSQL 18 |
| `backend (1/3)` | `apps/files/tests/test_subscription_gate.py::test_expired_subscription_is_still_refused_the_premium_study_file` (`200 == 403`) | Per-`User` entitlement memoization persisted across `APIClient` requests reusing the same `User` object after `QuerySet.update()` expired the subscription, and did not re-check `starts_at`/`ends_at`. | Filtered cached grants by `starts_at <= current` and `ends_at > current` AND connected `request_started`/`request_finished` signals in `EntitlementsConfig` and `EducationConfig`. | **PASS** on PostgreSQL 18 + new boundary test |
| `backend (1/3)` | `apps/focus/tests/test_lofi_scenes.py::test_other_private_files_are_still_never_cached` (`private, max-age=86400 != private, no-store`) | `files/views.py` enabled `max-age=86400` + `ETag` for `AVATAR` and `PRACTICE_IMAGE`, violating the explicit private-file no-store security invariant. | Restored `Cache-Control: private, no-store` without `ETag` for all non-`WORKSPACE_MEDIA` private files (keeping `WORKSPACE_MEDIA` immutable cache and PDF `If-Range` ETag). | **PASS** on PostgreSQL 18 |
| `backend-release` | `ruff format --check .` | Unformatted `apps/focus/annotation_services.py` and `apps/intelligence/bundles.py`. | Ran `ruff format` across backend; verified `ruff check` + `ruff format --check`. | **PASS** (1,150 files formatted, 0 lint errors) |
| `browser (13/16)`, `(14/16)` | `e2e/settings-redesign.spec.js` (5 viewports: `phone-ar`, `phone-en`, `ipad-ar`, `ipad-landscape-ar`, `desktop-en`) — `expect(#settings-payment-history-heading).toBeFocused()` | Lazy-splitting `Settings.jsx` wrapped `<PaymentHistory />` in `<Suspense>`, so the focus `useEffect` ran before the lazy chunk mounted and fell back to the section heading. | Added a `MutationObserver` on `#settings-v2-detail` in `Settings.jsx` to focus and scroll to the deep-link anchor heading immediately once the lazy sub-panel mounts. | Code verified + `eslint`/`tsc`/`pnpm test` (**1,144/1,144 PASS**); CI browser shards will confirm live Chromium E2E |
| Merge conflict | `frontend/content/public-knowledge.json` | Diverged from `origin/0.1.7` (`a3df573`, PRs `#216`–`#219`). | Merged `origin/0.1.7` cleanly preserving all recent Settings/Side Menu/Auth/Telegram/Passkey/QR work; refreshed verified `evidenceDigests`. | **9/9 PASS** (`tests/public-search.test.js`) |

---

## 2. Permanent Performance Guardrails Matrix

| Guardrail | Enforcement Location | Threshold / Invariant |
|---|---|---|
| **Entry JS Raw / Gzip** | `frontend/scripts/check-bundle.mjs` | `≤ 320.0 KiB` raw (`281.5 KiB`), `≤ 115.0 KiB` gzip (`93.1 KiB`) |
| **Entry CSS Raw / Gzip** | `frontend/scripts/check-bundle.mjs` | `≤ 220.0 KiB` raw (`179.2 KiB`), `≤ 42.0 KiB` gzip (`32.2 KiB`) |
| **`CatalogFocusWorkspace-*.js` Gzip** | `frontend/scripts/check-bundle.mjs` | **`≤ 150.0 KiB` gzip** (current: `139.7 KiB`) |
| **`Settings-*.js` Gzip** | `frontend/scripts/check-bundle.mjs` | **`≤ 15.0 KiB` gzip** (current: `11.7 KiB`) |
| **Workbox Precache Size & Count** | `frontend/scripts/check-bundle.mjs` | **`≤ 1.65 MiB`** (`1.37 MiB`) and **`≤ 165` entries** (`162`) |
| **Session User Hydration** | `test_performance_wave_0_1_7.py` | `1` SQL query for `user + cohort + program` |
| **Entitlement Memoization & Expiry** | `test_performance_wave_0_1_7.py` | `2` SQL queries for 3 checks + immediate write & request-boundary invalidation |
| **Study Plan V3 Config Memoization** | `test_performance_wave_0_1_7.py` | `1` SQL query for permission + 2 config calls + immediate write invalidation |
| **Focus Annotation Sync Scaling** | `test_performance_wave_0_1_7.py` | Constant `O(1)` queries (`2 strokes == 25 strokes`, `≤ 12` queries) |
| **Live Ranking Query Budget** | `apps/rankings/tests/test_live.py` | Bounded queries (`≤ 6`, PostgreSQL CTE returns `≤ 101` rows) |
| **Private File No-Store Invariant** | `test_lofi_scenes.py` + `test_performance_wave_0_1_7.py` | Non-workspace private files emit `private, no-store` and no `ETag` |
| **Protected API BREACH Guard** | `frontend/tests/pwa-icons.test.js` | `location /api/` must never enable `gzip` |
