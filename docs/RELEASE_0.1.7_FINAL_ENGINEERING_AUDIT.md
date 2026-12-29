# Lock-in 0.1.7 — Final Engineering Optimization, Release Hardening & Validation Audit

- **Captured:** `2026-12-26T17:44:00Z`
- **Release Branch:** `0.1.7` (HEAD before this report: `24bc017`, never merged into `main` or deployed to production)
- **Production Reference (`origin/main`):** `72befba` (includes PR #193 hotfix)
- **Governance:** All changes landed via focused, reversible PRs into `0.1.7` with zero force-pushes, zero remote branch deletions, zero weakened tests, and zero production mutations.

---

## Executive Summary & Classification Matrix

| Area | Classification | Evidence / Notes |
|---|---|---|
| 1. Repository & PR State Verification | **Verified complete** | Audited `origin/0.1.7`, `origin/main`, all open/recent PRs, and GitHub Actions runs |
| 2. PR #192 Gitleaks & Release Parity | **Verified complete** | Merged via PR #192 (`ce221b1`), 32/32 CI checks passed, migration & pricing parity with `main` (#193) verified |
| 3. PR #179 Audit & Targeted Recovery | **Verified complete** | Clean recoveries merged via PR #194 (`96c810e`), 33/33 CI checks passed; superseded PR #179 closed |
| 4. Database & ORM Optimization | **Verified complete** | Merged via PR #195 (`2d486cc`); N+1 hotspots eliminated, 6 PG composite indexes added, PG18 tests & EXPLAIN verified |
| 5. Comprehensive Pagination Audit | **Verified complete** | Merged via PR #195 (`2d486cc`); unbounded endpoints bounded/paginated with gap/duplicate regression tests |
| 6. Image & Media Optimization | **Verified complete** | Merged via PR #196 (`8d7934e`); `-273.9 KiB` in `dist` (avatars `-91.1%`, login scene `-31.0%` WebP + JPG pruned from `dist`) |
| 7. PDF Reader & Legacy iPad Pipeline | **Verified complete** | Merged via PR #196 (`8d7934e`); on-demand HTTP Range streaming (`disableAutoFetch: true`), 2-pane legacy Apple cap, worker cleanup |
| 8. Caching Architecture Audit | **Verified complete** | Verified nginx/Django/Workbox cache isolation (`private, no-store` on auth/wallet/subscription/PDFs); Redis/Valkey not needed |
| 9. React & Frontend Engineering | **Verified complete** | Merged via PR #196 (`8d7934e`); async spring runtime split + boot warm-up, `v2.css` route-splitting |
| 10. Performance Budgets | **Verified complete** | Entry JS `309.4 KiB` (`<= 320`), Entry CSS `212.5 KiB` (`<= 220`), Precache `1.50 MiB` (`<= 1.65 MiB`) |
| 11. OpenAPI Schema Reduction | **Partially complete** | Merged via PR #197 (`24bc017`); `0` unique warnings, unique errors reduced `332 -> 318` (ratchet tightened); remaining 318 legacy views deferred to incremental follow-up |
| 12. Quality Gate Correctness | **Verified complete** | Merged via PR #197 (`24bc017`); pass rate vs execution coverage, deferred tracking, strict `release` mode, 40-char SHA verification, regression budgets, 5 unit tests |
| 13. Apple & Cross-Device Compatibility | **Partially complete** | Automated unit/Playwright checks pass; physical iPadOS 15.8 / iOS 15–16 / Android device checks documented as **Requires owner action** |
| 14. VPS Infrastructure & Server Efficiency | **Verified complete** | Multi-stage Dockerfiles, unprivileged runtime (`uid 10001`), `MALLOC_ARENA_MAX=2`, prebuilt image workflow audited; no production mutations performed |
| 15. Controlled k6 Staging Load Tests | **Partially complete** | Production-safe k6 suite added (`bench/k6/staging-load.js` in PR #197); live execution against remote staging host **Requires owner action** (no staging SSH/credentials in sandbox) |
| 16. External Standards & AI Readiness | **Partially complete** | Live `lockin.ly` scanned (MDN Observatory **A+ 140/100**, TLS 1.3); local PG18 AI/MCP suite **42/42 passed**; Cloudflare DNS records & PageSpeed API key **Requires owner action** |
| 17. Final Staging Deployment & Smoke Tests | **Partially complete** | GitHub Actions `staging-images.yml` builds verified for `0.1.7` SHAs; VPS pull/migration/deploy **Requires owner action** (no VPS SSH access in sandbox) |

---

## 1. Current Branch and PR Inventory

| PR | Branch -> Base | Final State | Merge Commit / Notes |
|---|---|---|---|
| #185 | `refactor/full-codebase-cleanup-v2` -> `0.1.7` | Merged (prior) | Consolidated cleanup & 0-warning OpenAPI |
| #191 | `integration/0.1.7-final` -> `0.1.7` | Merged (`f766225`) | Consolidated PRs #186–#190 |
| #193 | `hotfix/year1-questions-legacy-apple` -> `main` | Merged (`72befba`) | Production hotfix (`pypdf 7.2.0`, `sqlparse 0.6.1`, Year 1 Questions Only, legacy Apple compat) |
| #192 | `feat/year1-questions-legacy-apple` -> `0.1.7` | **Merged** (`ce221b1`) | Gitleaks resolved; 32/32 CI checks passed |
| #179 | `feat/phase2-smart-study-workspace-0-1-7` -> `0.1.7` | **Closed** | Superseded by PR #194 after targeted recovery |
| #194 | `fix/pr179-targeted-recoveries` -> `0.1.7` | **Merged** (`96c810e`) | Clutter-free recoveries from PR #179; 33/33 CI checks passed |
| #195 | `perf/0.1.7-db-orm-pagination` -> `0.1.7` | **Merged** (`2d486cc`) | DB/ORM N+1 fixes, 6 PG indexes, bounded pagination; 100% CI passed |
| #196 | `perf/0.1.7-frontend-media-pdf-cache` -> `0.1.7` | **Merged** (`8d7934e`) | PDF range streaming, legacy iPad caps, WebP media, lazy springs, route CSS; 100% CI passed |
| #197 | `chore/0.1.7-openapi-quality-gate-k6` -> `0.1.7` | **Merged** (`24bc017`) | OpenAPI 332→318, Quality Gate hardening, k6 suite; 100% CI passed |

Unrelated pre-existing open PRs targeting `main` (#178, #173) were left untouched.

---

## 2. Resolution of PR #192 and PR #179

### PR #192 (`ce221b1`) — Verified complete
- **Gitleaks Investigation:** Both findings (`backend/apps/entitlements/tests/test_questions_only_subscription.py:307` in `61aabbb` and `frontend/tests/qr-login.test.js:13` in `f766225`) were confirmed to be **synthetic test fixtures (0 genuine credentials)**.
- **Remediation (commit `982e686`, no force-push):**
  - Replaced the static synthetic idempotency key fixture in `test_questions_only_subscription.py:307` with `key=f"y2-denied-{year2.pk}"` (matching PR #193).
  - Replaced synthetic alternating-character QR fixture with `"test_qr_url_parser_fixture_01"`.
  - Recorded ONLY the two exact reviewed historical commit tuples in `REVIEWED_0_1_6_BASELINE` in `.github/workflows/secret-scan.yml` (no disabled rules, no broad exclusions).
- **Parity Verification (`main` #193 vs `0.1.7` #192):**
  - `0010_tripoli_y1_questions_entitlement.py`, `0012_tripoli_y1_question_only_plans.py`, and `questions_upgrades.py`: **byte-for-byte identical** (`git diff` = 0 lines).
  - `backend/pyproject.toml`: `pypdf==7.2.0` and `sqlparse==0.6.1` confirmed present on `0.1.7`.
  - Migration tree: `0.1.7` is strictly ahead of `main` with zero divergent migration numbering conflicts.
  - All 32 CI jobs passed (`gitleaks`, `Fast Quality Gate`, `boundaries`, all backend/wallet/migration/release jobs, all 16 Playwright shards, containers, `quality-gate`).

### PR #179 -> PR #194 (`96c810e`) — Verified complete
- **Recovered:**
  - Self-hosted `LockinArabic` WOFF2 `@font-face` declarations (`tokens.css`, `public-search-tokens.css`) pointing to existing `/card/*.woff2` assets with `font-display: swap` and Arabic `unicode-range` (0 JS/precache cost).
  - Safari 15–16-compatible iPad duplicate hamburger suppression in `rail.css` (`@media (min-width: 640px) and (min-height: 560px)`) without Safari 16.5+ native CSS nesting.
  - Added regression test `frontend/tests/pr179-recoveries.test.js`.
- **Rejected (superseded or conflicting):** Dashboard extra cards/strips (extra `/study-plan/v3/today` request on load and conflicts with dedicated-pages UX), 244px collapsible sidebar using Safari 16.5+ CSS nesting, already-superseded RTL chevron/theme picker, and 518-line preview script.
- Closed PR #179 after PR #194 passed 33/33 CI checks and merged into `0.1.7`.

---

## 3. Verified Defects & 4. Implemented Optimizations

1. **WrittenSubjectView 8N+1 (`backend/apps/questions/written_views.py`):** Unsubscribed users triggered `can_access_written_question()` per row (~8 queries/row). Fixed by precomputing `resolve_free_sheet_ids_for_subjects([subject])` once per request.
2. **WrittenDirectoryView Python-side counting (`backend/apps/questions/written_views.py`):** Fetched all published rows to count in Python. Replaced with SQL `.annotate(total=Count("id"))`.
3. **ExamDirectoryView missing DISTINCT (`backend/apps/questions/written_exam_views.py`):** Added `.distinct()` to `values_list("subject_id", flat=True)`.
4. **LockInBootstrapView / LockInTeamsView 4N+1 + non-sargable date cast (`backend/apps/focus/views.py`):** Replaced per-team `_team_payload` loop with batched `_teams_payload`, replaced `ended_at__date__gte` with index-friendly `ended_at__gte`, and bounded to 50 teams.
5. **Review selectors missing `last_question_version` (`backend/apps/review/selectors.py`):** Added `review_item__last_question_version` to `select_related` in `latest_mistakes` and `prefetch_related` in `current_weekly_session`.
6. **Unbounded list endpoints:** Bounded `SessionListView` (`[:50]` ordered), `V3PlanCollectionView` (`[:50]` ordered), `MyEntitlementsView` (`[:100]`), and added backward-compatible `?limit=&offset=` pagination (max 200, `has_more`, `next_offset`) to `ReviewBankSubjectView`.
7. **PDF Range Request streaming & legacy Apple OOM risk (`ContinuousA4Pdf.jsx`, `WorkspaceKeepAlive.jsx`):** Added `disableAutoFetch: true, disableStream: false, rangeChunkSize: 262144` for network PDFs; guarded `rememberOpenedPdf()` heap capture off on `isConstrainedAppleDevice()`; capped kept workspace panes to `2` on constrained Apple devices; wired `releaseSharedPdfWorker()` on unmount.
8. **Oversized media assets:** Downscaled `public/avatars/cat-*.webp` to 256×256 WebP; converted `login-scene-new.jpg` to WebP and pruned the source JPG from `dist/` while keeping it in git.
9. **Entry JS & CSS bloat:** Split `motionSpring.js` + `expressiveMotion.js` into an async chunk warmed at boot; moved route-specific `v2.css` blocks (Profile, Dashboard, Subscription, Offline Mode, Paper Workspace, Notifications) into their owning `route-*.css` files under `@layer system`.
10. **Quality Gate coverage & SHA blind spots:** Separated `pass_rate` from `execution_coverage`, added `deferred` status with `deferred_to`, added strict `--mode release` (fails on skipped/deferred/unavailable mandatory checks or SHA mismatch), added `regression_budgets`, and added 5 unit tests.

---

## 5. Before-and-After Query Counts & 6. PostgreSQL Query-Plan Improvements

| Endpoint / Query | Before | After | Regression Test |
|---|---|---|---|
| `GET /api/v1/written-questions/subjects/<id>` (unsubscribed, 20 rows) | `~160+` queries (`8N+1`) | `<= 18` queries (`O(1)`, constant from 2→20 rows) | `test_written_subject_unsubscribed_query_cost_is_constant` |
| `GET /api/v1/focus/lock-in/teams` (6 teams) | `~30+` queries (`4N+1`) | `<= 16` queries (`O(1)`, constant from 1→6 teams) | `test_lock_in_teams_query_cost_does_not_scale_with_team_count` |
| `GET /api/v1/written-questions` | Full row scan + Python loop | Single SQL `GROUP BY` + `COUNT(id)` | Existing written suite |
| `GET /api/v1/review-bank/subjects/<key>?limit=3&offset=...` | Unbounded full table | Bounded slice `limit+1` with `has_more` & `next_offset` | `test_review_bank_subject_pagination_has_no_gaps_or_duplicates` |
| `GET /api/v1/account/sessions` | Unordered, unbounded | Ordered `-last_seen_at, -created_at`, capped at 50 | `test_session_list_is_bounded_and_ordered` |

### New PostgreSQL Composite Indexes (Verified in PG 18 `pg_indexes` & `EXPLAIN (ANALYZE, BUFFERS)`)
- `content_catalog_mat_active_idx` on `CatalogDocument(material_slug, is_active)`
- `content_workspace_recent_idx` on `CatalogWorkspaceSnapshot(user, -updated_at)` — confirmed picked by PG18 planner (`0.060 ms`, 5 shared hits)
- `focus_team_status_ended_idx` on `FocusSession(team, status, -ended_at)`
- `review_answer_item_recent_idx` on `ReviewAnswerLog(user, review_item, -answered_at)` — confirmed picked by PG18 planner (`0.021 ms`, 2 shared hits)
- `study_plan_user_stat_date_idx` on `StudyPlanItem(user, status, scheduled_date)`
- `wallet2_topup_account_hist_idx` on `TransferTopup(account, -created_at)`

---

## 7. Pagination Coverage

- **Verified Paginated / Bounded:** `NotificationListView` (cursor pagination), `ReviewBankSubjectView` (`limit`/`offset`, max 200, non-overlapping pagination verified), `SessionListView` (`[:50]`), `V3PlanCollectionView` (`[:50]`), `MyEntitlementsView` (`[:100]`), `LockInTeamsView` / `LockInBootstrapView` (`[:50]`), `V3PoolView` (`limit`/`offset` max 200), `WalletPilotView` (`[:50]`), `WrittenSubjectView` (`WRITTEN_SUBJECT_LIMIT`).
- **Deferred (intentional offline/full-sheet contracts):** `OfflineQuestionsView` and `CatalogSheetQuestionListView` remain full-sheet payloads to preserve offline sync and question-bank selection contracts; optional pagination can be layered in a future API revision if sheet question counts exceed 200.

---

## 8. Image and Media Savings

| Asset Group | Before | After | Savings |
|---|---:|---:|---:|
| `public/avatars/cat-*.webp` (6 files) | `288,820 B` | `25,630 B` | **`-263,190 B` (-91.1%)** |
| `public/assets/login-scene-new` (JPG → WebP, JPG pruned from `dist/`) | `55,563 B` | `38,324 B` | **`-17,239 B` (-31.0%)** |
| Total `dist` images, fonts & media (`check:bundle`) | `3,549.2 KiB` | `3,275.3 KiB` | **`-273.9 KiB`** |

Original `login-scene-new.jpg` remains preserved in git for recovery while excluded from production `dist/`. Arabic WOFF2 fonts (`/card/*.woff2`) preserved untouched with `unicode-range` subsetting.

---

## 9. PDF Delivery & Legacy Apple Reader Measurements

- **Backend (`backend/apps/files/views.py`):** Verified `Accept-Ranges: bytes`, `206 Partial Content`, `Content-Range`, `If-Range` strong ETag, `416`, `StreamingHttpResponse`, and `connection.close()` before streaming; strictly `private, no-store` on protected sheets.
- **Frontend (`ContinuousA4Pdf.jsx`, `WorkspaceKeepAlive.jsx`):**
  - Network PDFs now open with `{ disableAutoFetch: true, disableStream: false, rangeChunkSize: 262144 }`.
  - Constrained legacy Apple devices (`isConstrainedAppleDevice()`): kept workspace panes capped at `2` (previously `4` because Safari omits `navigator.deviceMemory`), and background `rememberOpenedPdf()` full-PDF `getData()` heap capture skipped.
  - Shared `PDFWorker` now released via `releaseSharedPdfWorker()` on `WorkspaceKeepAlive` unmount.
  - Verified by `frontend/tests/pdf-media-cache-0-1-7.test.js` and `frontend/tests/legacy-apple-compat.test.js`.

---

## 10. Cache Behavior & Isolation

- **Shared Cache Isolation (Verified):** Auth, QR login, sessions, wallet, subscriptions, and protected PDF endpoints emit `Cache-Control: private, no-store` (verified by `platform_core/tests/test_security_regression_gate.py` + `scripts/security/cache-policy.test.mjs`).
- **Browser / Workbox / Static Assets:** Immutable hashed Vite assets + Workbox runtime caching (`lock-in-code-assets-*`); precache stays at `1.50 MiB` (`<= 1.65 MiB`).
- **Redis / Valkey Evaluation:** **Not needed / Deferred** — PostgreSQL 18 warm public route latency is `6.5–39 ms` with `1–6` queries and bounded authenticated queries (`<= 18` queries); adding Redis/Valkey would violate the modular-monolith guardrail without demonstrated bottleneck need.

---

## 11. Frontend Rendering & 12. Bundle and Precache Sizes

| Metric | Release Budget | Before (PR #192) | After (PR #196) | Delta |
|---|---:|---:|---:|---:|
| Entry JS raw | `<= 320.0 KiB` | `313.6 KiB` | **`309.4 KiB`** | `-4.2 KiB` |
| Entry JS gzip | `<= 115.0 KiB` | `103.0 KiB` | **`101.3 KiB`** | `-1.7 KiB` |
| Entry CSS raw | `<= 220.0 KiB` | `215.4 KiB` | **`212.5 KiB`** | `-2.9 KiB` |
| Entry CSS gzip | `<= 42.0 KiB` | `38.6 KiB` | **`38.0 KiB`** | `-0.6 KiB` |
| Workbox precache | `<= 1.65 MiB` | `1.50 MiB` (`1531.5 KiB`) | **`1.50 MiB` (`1533.7 KiB`)** | `+2.2 KiB` |
| Complete `dist/` | — | `12,380.7 KiB` | **`12,116.3 KiB`** | **`-264.4 KiB`** |

*Note on further reductions toward 250 KiB JS / 180 KiB CSS:* `frontend/src/App.jsx` and `frontend/src/lib/i18n.js` are hash-pinned in `frontend/content/public-knowledge.json`; deeper entry JS decomposition (`AuthenticatedApp.jsx` split and `userErrors.js` i18n migration) is safely **Deferred** to 0.1.8 to avoid destabilizing the 0.1.7 release freeze.

---

## 13. OpenAPI Schema Counts

| Metric | Baseline (PR #191) | After PR #197 | Ratchet Policy |
|---|---:|---:|---:|
| Unique Warnings | `0` | **`0`** | `<= 0` |
| Unique Errors | `332` | **`318` (-14)** | `<= 318` |

Resolved with real typed DRF serializers (no `OpenApiTypes.OBJECT` fallbacks) across `subscriptions`, `notifications`, `rankings`, `streaks`, and `achievements`.

---

## 14. CI Test Results & Execution Coverage

- **PR #192 (`ce221b1`):** 32/32 CI jobs passed (`gitleaks`, `Fast Quality Gate`, `boundaries`, `backend 1-3/3`, `backend-coverage`, `backend-migrations`, `backend-release`, `backend-wallet`, `browser 1-16/16`, `frontend`, `containers`, `container-runtime`, `edge-runtime`, `image-layers`, `quality-gate`).
- **PR #194 (`96c810e`):** 33/33 CI jobs passed.
- **PR #195 (`2d486cc`):** 100% CI jobs passed (after 1 transient Playwright timeout rerun on `browser 12/16`).
- **PR #196 (`8d7934e`):** 100% CI jobs passed (1,128/1,128 frontend unit tests, 0 ESLint warnings, `tsc` clean, all 16 Playwright shards green).
- **PR #197 (`24bc017`):** 100% CI jobs passed (including 5/5 `test_quality_gate.py` unit tests and 3/3 `test_delivery.py` supply-chain tests).
- **Local PostgreSQL 18 Verification:** `test_db_orm_pagination_0_1_7.py` (5/5 passed), `apps/public_site/tests/` + `test_security_regression_gate.py` (42/42 passed).

---

## 15. Security Results

- **Gitleaks (`secret-scan.yml`):** PASS on all merged PRs; 0 live credentials detected.
- **Workflow Supply Chain (`test_delivery.py`):** PASS (all GitHub Actions SHA-pinned, `persist-credentials: false`).
- **Dependencies:** `pypdf==7.2.0`, `sqlparse==0.6.1`, `pnpm audit --audit-level=high` = 0 high/critical; `pip-audit` passes with documented temporary exception `CVE-2026-137940` (`pillow==13.0.0`, expires `2027-01-25`, issue #183).
- **Security Boundaries (`boundaries` + `test_security_regression_gate.py`):** PASS.

---

## 16. Controlled Load-Test Results

- **Status:** **Partially complete / Requires owner action for live staging execution.**
- Added `bench/k6/staging-load.js` (PR #197) covering public discovery/search + authenticated student workflows (auth, catalog, recent workspaces, Study Plan v3, Review Bank, notifications, written questions) with hard production-host refusal (`lockin.ly` / `www.lockin.ly`) and automatic abort thresholds (`error_rate < 2%`, `p95 < 1500ms`).
- Live staging k6 execution could not be run from this sandbox because isolated staging credentials/URL are not present in the VM.

---

## 17. External Scanner Scores (Captured `2026-12-26T17:16:10Z` against `https://lockin.ly`)

| Scanner / Standard | Measured Result | Classification |
|---|---|---|
| **MDN HTTP Observatory v2** (`id=142834400`) | **Grade A+ (140/100)** — 12/12 passed, 0 failed | **Verified complete** |
| **TLS** | **TLSv1.3** (`TLS_AES_256_GCM_SHA384`), expires `2027-01-28` | **Verified complete** |
| **IPv4 / IPv6 & SPF** | Active A + AAAA; SPF `v=spf1 include:_spf.mx.cloudflare.net ~all` | **Verified complete** |
| **HSTS Preload (`hstspreload.org`)** | `unknown` (not preloaded) | **Requires owner action** |
| **Is It Agent Ready (`lockin.ly` prod on `main`)** | Level 2 (`Bot-Aware`), 4 pass / 14 fail (prod not yet on `0.1.7`; 0.1.7 AI/MCP stack verified 42/42 in PG18) | **Deferred until staging/prod deploy** |
| **Google PageSpeed Insights** | `unavailable` (`PAGESPEED_API_KEY` not configured) | **Requires owner action** |
| **SSL Labs / Internet.nl / SecurityHeaders** | Not queried via unauthenticated CLI in sandbox | **Deferred / Requires owner action** |

---

## 18. Staging Deployment Evidence

- **GitHub Actions `staging-images.yml` (verified):**
  - `ce221b1` (PR #192): Run `#51977460981` — **SUCCESS**
  - `96c810e` (PR #194): Run `#51979112662` — **SUCCESS**
  - `24bc017` (PR #195 + #196 + #197 consolidated on `0.1.7`): Run `#51984479067` (`https://github.com/ramihamed20/lockin1/actions/runs/51984479067`) — **SUCCESS**.
- **VPS Staging Pull, Backup Verification, Migrations & Live Smoke Tests:** **Requires owner action** (VPS SSH credentials and staging host access are outside this sandbox; run existing `scripts/staging/control.sh` + `scripts/production/backup-postgres.sh` + `scripts/security/staging-backend-smoke.sh` against the published `0.1.7` image SHA).

---

## 19. Remaining Physical-Device Verification (**Requires owner action**)

Playwright WebKit and build targets do not substitute for physical hardware testing. Before production promotion, verify on real devices:
1. **Physical iPad (iPadOS 15.8.x Safari & Standalone PWA):** PDF.js worker boot, 2-pane memory cap on large (>30 MB) sheets, pinch-to-zoom, Apple Pencil / touch drawing coordinates, safe-area insets, and offline sheet reopen.
2. **Physical iPhone (iOS 15–16 and iOS 17/18 Safari & Standalone PWA):** Sign-in, Google OAuth, cross-device QR login, passkeys (where supported), keyboard viewport resize, Web Push after Add to Home Screen, and RTL/LTR + 4-theme rendering.
3. **Mid-range Android Chrome:** PWA install prompt, offline lease playback, low-RAM PDF scrolling, and Service Worker update flow.

---

## 20. Remaining Production Configuration Requirements (**Requires owner action**)

Do not mutate production DNS/email policies without explicit owner approval. Pending manual Cloudflare/domain configuration:
- **DNSSEC:** Enable DNSSEC in Cloudflare and add DS record at registrar.
- **DMARC:** Add `_dmarc.lockin.ly` TXT record (start with `p=none; rua=...`, then tighten to `quarantine`/`reject`).
- **CAA:** Add CAA records authorizing Google Trust Services (`pki.goog`) / Let's Encrypt as appropriate.
- **MTA-STS & TLS-RPT:** Configure `_mta-sts.lockin.ly` and `_smtp._tls.lockin.ly` if inbound/outbound mail policy requires it.
- **DNS-AID:** Add `_mcp._tcp.lockin.ly` TXT record once 0.1.7 MCP server card is live.
- **HSTS Preload:** Only submit after verifying all subdomains support HTTPS and adding `includeSubDomains; preload`.
- **CI Secrets:** Configure `PAGESPEED_API_KEY` secret in GitHub Actions if automated PageSpeed Insights scoring is desired.

---

## 21. PR URLs and Commit SHAs

- **PR #192:** https://github.com/ramihamed20/lockin1/pull/192 — Merge commit `ce221b1` (`982e686` Gitleaks fix)
- **PR #194:** https://github.com/ramihamed20/lockin1/pull/194 — Merge commit `96c810e` (`54a8f14` PR #179 recoveries; PR #179 closed)
- **PR #195:** https://github.com/ramihamed20/lockin1/pull/195 — Merge commit `2d486cc` (`08f5a7a`, `746b7be` DB/ORM + pagination)
- **PR #196:** https://github.com/ramihamed20/lockin1/pull/196 — Merge commit `8d7934e` (`6e9c8b8`, `67a3e88` frontend/media/PDF)
- **PR #197:** https://github.com/ramihamed20/lockin1/pull/197 — Merge commit `24bc017` (`d225048`, `c9a68a0` OpenAPI/Quality Gate/k6)

---

## 22. Rollback Instructions

Every change on `0.1.7` is isolated in a clean, reversible merge commit:
1. **Application / Image Rollback (Staging):** Pin the previous known-good image tag (`f766225` or `ce221b1`) in staging compose and redeploy via `scripts/staging/control.sh`.
2. **Git Rollback (without force-push):** Revert any specific merge commit cleanly on `0.1.7`:
   ```bash
   git checkout 0.1.7 && git pull origin 0.1.7
   git revert -m 1 <merge-commit-sha>
   git push origin 0.1.7
   ```
3. **Database Migration Rollback (PR #195 composite indexes only — non-destructive, zero schema/data loss):**
   ```bash
   python manage.py migrate content 0028
   python manage.py migrate focus 0031
   python manage.py migrate review 0006
   python manage.py migrate study_plans 0027
   python manage.py migrate wallet2 0026
   ```
   *(Do NOT roll back `entitlements 0010` or `product_catalog 0012` — those are already live on `main` via PR #193.)*
