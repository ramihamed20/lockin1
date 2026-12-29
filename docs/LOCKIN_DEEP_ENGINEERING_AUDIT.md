# Lock-in 0.1.7 — Deep Engineering, Architecture & Algorithm Evolution Audit

- **Date:** `2026-12-26`
- **Repository:** `ramihamed20/lockin1`
- **Base Branch:** `0.1.7` (`993ddfd`, post-PR #204; `main` and production untouched)
- **Scope:** Independent Principal Engineering, Architecture, Security, PostgreSQL, Performance, SRE, and EdTech Algorithm audit across all 45 Django apps, React/Vite/PWA frontend, PDF/Active Study reader, AI gateways, storage/media, and Docker/Nginx/Cloudflare infrastructure.
- **Companion Deliverables:**
  1. [docs/LOCKIN_ARCHITECTURE_MAP.md](LOCKIN_ARCHITECTURE_MAP.md)
  2. [docs/LOCKIN_ALGORITHM_REVIEW.md](LOCKIN_ALGORITHM_REVIEW.md)
  3. [docs/LOCKIN_SECURITY_AND_CONTENT_PROTECTION.md](LOCKIN_SECURITY_AND_CONTENT_PROTECTION.md)
  4. [docs/LOCKIN_SCALING_AND_COST_ROADMAP.md](LOCKIN_SCALING_AND_COST_ROADMAP.md)
  5. [docs/LOCKIN_ENGINEERING_BACKLOG.md](LOCKIN_ENGINEERING_BACKLOG.md)

---

## 1. Executive Verdict

Lock-in 0.1.7 has an unusually disciplined foundation for an independent modular monolith:
- **Financial & Wallet Integrity (`wallet2`, `payments`, `refunds`)**: Integer millimes arithmetic, deterministic lock ordering (`SubscriptionAccount -> TransferTopup/Subscription -> Wallet`), `assert_wallet_reconciled()`, PostgreSQL advisory locks, ECDSA P-256 Libyana gateway verification with 5-minute replay windows, and HMAC-verified Telegram operator callbacks. Zero P0 financial double-spend or ledger corruption bugs found.
- **Authentication & Baseline Security (`accounts`, `admin_control`)**: CSRF enforced on anonymous POSTs, `__Host-` production cookies, sliding + absolute session ceilings, DB-backed advisory-locked rate limits, split-token QR login, and strict capability-based admin RBAC.
- **R2 Read-Through Object Cache (`platform_core/storage.py`, `object_cache.py`)**: Cleanly solves Cloudflare R2 + PDF.js Range-request latency via SHA-256-verified 4 GiB local LRU read-through caching.
- **Written Exam Grading & AI Privacy (`written_exam_worker.py`, `ai_privacy.py`)**: Deterministic local triage first, batched 3-question async grading, exact substring evidence verification, zero-PII/anti-clinical gates, and read-only public MCP server.

However, **deep independent inspection uncovered genuine P0 and P1 engineering, algorithmic, security, and scaling flaws** that passing tests did not catch:

| Severity | Count Discovered | Implemented Now (PRs #205–#207) | Requires Owner Approval / Next Phase |
|---|---:|---:|---:|
| **P0** (Critical functional, security, or saturation risk) | **8** | **4 fixed** | 4 architectural/behavioral (documented with migration plans) |
| **P1** (Significant math, reliability, DB, or security gap) | **18** | **9 fixed** | 9 requiring schema/infra/policy sign-off |
| **P2** (Valuable performance/hygiene improvement) | **16** | **1 fixed** | 15 sequenced in backlog |
| **P3** (Optional future enhancement) | **8** | **0** | 8 low-priority items |
| **NOT NEEDED** (Explicitly rejected over-engineering) | **6** | — | Kubernetes, Redis/Celery today, ILP scheduler, 3PL IRT/DKT, pure-LLM written grading, replacing R2 read-through cache |

---

## 2. Implemented High-Confidence Fixes (Focused, Reversible PRs Against `0.1.7`)

All code fixes were isolated into 3 focused, reversible PRs targeting `0.1.7` (zero changes to `main`, production, pricing, or subscription policies):

| PR | Branch | Commit SHA | Verified Fixes Included |
|---|---|---|---|
| **PR #205** | `fix/0.1.7-edtech-algorithms-core` | `694d979` | 1. Study Plan v3 `date_minutes` override precedence (`scheduler_v3.py`, `workload_v3.py`)<br>2. Study Plan v3 `review_share` vs `min_slice_minutes` deadlock (`scheduler_v3.py`)<br>3. Recovery bundle `ReviewItem` subject/concept scoping (`intelligence/bundles.py`)<br>4. Empty rubric phrases `max()` crash (`written_exam_grading.py`)<br>5. Single-question written AI `UNSAFE_TO_FORWARD` PII/injection guard (`written_grading.py`)<br>6. Regression tests (`test_scheduler_v3_audit_fixes.py`) |
| **PR #206** | `fix/0.1.7-security-offline-content-protection` | `bb7d506` | 1. `App.jsx` `onUnauthorized` revokes offline lease & cached reader state (`forgetOfflineUser`)<br>2. `offline/coordinator.js` purges stored `lease` and downloaded paid PDFs on `403` denial<br>3. `files/views.py` enforces exact `_free_practice_set_ids` + allows `questions.access` on `PRACTICE_IMAGE`<br>4. `deploy/container-host/nginx.conf.template` restores `Strict-Transport-Security` header<br>5. Regression tests (`offline-revocation-security.test.js`) + `public-knowledge.json` digest refresh |
| **PR #207** | `fix/0.1.7-runtime-reliability-perf` | `ba88b94` | 1. Eliminated suspended keep-alive PDF `requestAnimationFrame` 60–120Hz spin leak (`ContinuousA4Pdf.jsx`)<br>2. Gated keep-alive background sync polling on `paneActive` (`CatalogFocusWorkspace.jsx`)<br>3. Serialized `catalogServerSync.refresh()` against in-flight `push()`/`drain()` (`catalogServerSync.js`)<br>4. Added `SIGTERM` loop check and explicit bounded `lease_seconds` on all 10 scheduler jobs (`run_operations_scheduler.py`)<br>5. Eliminated Smart Model Router N+1 quota query (`ai_router.py`)<br>6. Enabled cross-student `AIResponseCache` sharing for `PRIVACY_PUBLIC_CURRICULUM` (`ai_gateway.py`)<br>7. Regression tests (`runtime-reliability-0-1-7.test.js`) + `public-knowledge.json` digest refresh |

---

## 3. Before / After Reproducible Measurements

| Finding / Benchmark | Before (on `0.1.7` `993ddfd`) | After (PRs #205–#207) | Verification |
|---|---|---|---|
| Study Plan v3 Friday override (`date_minutes={"2026-12-25": 120}` on non-study weekday) | **`0` minutes** (silently zeroed) | **`120` minutes** (matches `availability.py` & frontend `model.js`) | `test_date_override_applies_on_non_study_weekday` PASS |
| Study Plan v3 review scheduling on 60m/day × 5d (`daily_review_share_pct=20`, `min_slice=15`) | **`0` min scheduled**, 45m task **dropped** (`insufficient_capacity_before_deadline`) | **`45` min scheduled** across 3 days (15m/day), **0 dropped** | `test_review_share_does_not_deadlock_below_min_slice_minutes` PASS |
| Suspended keep-alive PDF pane CPU activity (`ContinuousA4Pdf.jsx`) | **60–120 Hz infinite `rAF` spin** while pane hidden | **0 `rAF` calls** (deferred into `pendingPageGeometryRef` until resume) | `runtime-reliability-0-1-7.test.js` PASS |
| Inactive keep-alive workspace panes sync probes (`CatalogFocusWorkspace.jsx`) | Up to **4× duplicate** probes every 60s + every window focus | **1×** (active pane only) | `runtime-reliability-0-1-7.test.js` PASS |
| AI Smart Model Router quota SQL queries (`ai_router.py`) | `N + 1` queries (1 per candidate model) | **`2` queries total** (`O(1)` via `get_models_quota_snapshots`) | Static + CI verification |
| Public AI curriculum cache sharing (`ai_gateway.py`) | **0% cross-student hit rate** (keyed by `user_id`) | **Shared across all students** for `PRIVACY_PUBLIC_CURRICULUM` | Static + CI verification |
| Offline lease after server `401`/`403` revocation (`App.jsx`, `coordinator.js`) | Up to **24h continued offline access** to paid PDFs & account | **Immediate revocation** of lease + Cache Storage + IndexedDB content | `offline-revocation-security.test.js` PASS |
| Scheduler `SIGTERM` deploy shutdown (`run_operations_scheduler.py`) | Kept starting new jobs until `SIGKILL`, locking jobs for **2 hours** (`7200s`) | Exits cleanly between jobs; max stale lease bounded to **3–20 min** | Static + CI verification |

---

## 4. Mandatory Independent Discoveries (Beyond the Prompt)

These engineering issues were discovered independently during deep codebase inspection without being named in the prompt:

1. **`ReviewItem.State.HIDDEN` Spaced-Repetition Black Hole (P0)**
   - **What it is:** In `backend/apps/review/services.py:287-299`, answering a Review Bank question correctly sets `state = HIDDEN` and schedules `next_review_at` (+7d / +14d / +30d / +90d). However, `due_review_count` (`selectors.py:58`), `daily_review_items` (`selectors.py:113`), `planning.py:55`, and Study Plan v3 (`curriculum_sources_v3.py:52`) all filter strictly on `state = ACTIVE`, and no job ever reactivates `HIDDEN` items when `next_review_at <= now`.
   - **Why it matters:** Spaced repetition silently never resurfaces solved mistakes in Daily Review or Study Plans (only Weekly Recall queries `HIDDEN`).
   - **What should change:** Query `Q(state=ACTIVE) | Q(state=HIDDEN, next_review_at__lte=now)` in due/daily/study-plan selectors (requires owner approval because it changes visible daily review counts for existing students).
   - **Expected benefit:** Restores true spaced repetition across Daily Review and Study Plan v3 at zero infra cost.

2. **Phantom Mastery Gain From Inactivity (Beta Decay Toward 0.50, P1)**
   - **What it is:** `backend/apps/intelligence/memory_model.py:162-220` decays Beta parameters `(alpha, beta)` toward the uniform prior `(1, 1)` (`mean = 0.50`). Reproducible simulation: a weak student at `alpha=2, beta=8` (`mean = 0.200`) who does **nothing for 30 days** rises to **`0.322`** (`+12.2` percentage points of phantom mastery).
   - **Why it matters:** Weak concepts look healthier over time when ignored, suppressing recovery interventions.
   - **What should change:** Separate *estimated skill* (decays confidence/effective sample size, not upward mean) from *retrievability* $R(t) = (1 + \text{factor} \cdot t/S)^{-w}$ (FSRS-5 power-law forgetting curve, which strictly decreases toward `0` over time).

3. **Suspended Keep-Alive PDF Pane Infinite `requestAnimationFrame` Spin Leak (P1 — Fixed in PR #207)**
   - **What it is:** `ContinuousA4Pdf.jsx:1191-1212` spun `window.requestAnimationFrame(applyWhenSettled)` indefinitely while `renderControllerRef.current.suspended === true` (any background kept-alive workspace tab).
   - **Why it matters:** Drains iPad/mobile battery and burns main-thread frames continuously while the student reads another sheet.

4. **Coarse `User.objects.select_for_update()` Cross-Domain Lock Contention (P1)**
   - **What it is:** 13+ background workers (`intelligence/outbox.py`, `decision_engine.py`) and synchronous HTTP endpoints (`assessments`, `review`, `notifications`, `wallet2`) lock `accounts_user` with full `FOR UPDATE` (blocking `FOR KEY SHARE` FK checks) under a 3-second `POSTGRES_LOCK_TIMEOUT_MS`.
   - **What should change:** Switch non-PK mutations to `select_for_update(no_key=True)` and lock domain aggregate rows (`LearnerMemoryProfile`, `Attempt`) rather than `accounts_user`.

5. **Production `JsonFormatter` Discards Exception Tracebacks & `extra` Fields + Blocking `HttpsErrorReporter` (P1)**
   - **What it is:** `platform_core/logging/formatters.py:10-34` only logs `exception_type` (class name) and drops stack traces and structured `extra` keys (like `mcp_method`, `tool_name`). Simultaneously, `HttpsErrorReporter.capture_exception` (`providers.py:84-140`) executes a synchronous 3-second `urlopen` inside the request thread.
   - **Why it matters:** Makes production 500s hard to diagnose from stdout logs and creates cascading worker exhaustion if the error collector slows down.

6. **Container-Host Nginx Strips HSTS Without Re-Adding It & Omits `real_ip` + File Rate Limits (P1 — HSTS Fixed in PR #206)**
   - **What it is:** `deploy/container-host/nginx.conf.template` hid Django's HSTS header without defining `add_header Strict-Transport-Security`, omitted `limit_req`/`limit_conn` on `/api/v1/files/`, and forwarded raw proxy `$remote_addr` without `real_ip` resolution (risking global IP rate-limit collapse).

7. **EXIF/GPS PII Retention in Uploaded Avatars & Orphaned Storage Blobs on Delete (P1)**
   - **What it is:** `backend/apps/files/services.py:253-286` validates magic bytes and pixel dimensions (blocking decompression bombs), but stores student avatars verbatim (up to 5 MB) with raw EXIF/GPS metadata intact. Meanwhile, `files/signals.py:6-9` evicts local cache on `post_delete` without deleting the underlying R2/S3 blob.

8. **Four Disconnected Spaced-Repetition Engines & Unused Adaptive Strategy Loop (P1/P2)**
   - **What it is:** Lock-in contains an orphaned SM-2 engine (`progress/services.py:213-279`, 0 callers), an unused exam-horizon compressor (`review/policy.py:45-83`, 0 callers), the Review Bank fixed ladder (`review/services.py:287-309`), and the Intelligence concept ladder (`intelligence/memory_model.py:24`). Meanwhile, `compute_adaptive_strategy_profile` (`decision_engine.py:1505-1595`) computes student strategy profiles that are never consumed.

---

## 5. Remaining Risks & Owner Approval Checklist

Before proceeding with Phase 2 architectural or behavioral changes, owner approval is required for:

- [ ] **Approve PRs #205, #206, #207** to merge into `0.1.7` after verifying green CI runs.
- [ ] **Protected PDF Offloading (`X-Accel-Redirect` vs Short-Lived Presigned R2 URLs)**: Required before crossing ~300–500 concurrent users so `/api/v1/files/` stops pinning Gunicorn's 24 threads. Recommended: Nginx `X-Accel-Redirect` to verified `object_cache` on cache hit + short-lived signed R2 redirect on miss (zero new paid services).
- [ ] **Spaced-Repetition Unification (`ReviewItem.State.HIDDEN` reactivation + FSRS-5)**: Changes student-facing daily review counts and scheduling intervals; requires product/owner sign-off before changing student behavior.
- [ ] **Free Access 1.0 Post-Expiry Enforcement (`assessments/views.py`, `review/views.py`)**: Restricting expired subscribers from resuming previously started paid attempts or reviewing paid `ReviewItem`s touches subscription access policy — requires owner sign-off.
- [ ] **Scheduler Fast-Lane / Batch-Lane Container Split + PgBouncer**: Updating `compose.production.yaml` to run 2 `operations-scheduler` containers (`--only` fast vs batch) and introducing PgBouncer before scaling beyond 1 backend replica or activating `max_connections=40`.
- [ ] **PostgreSQL Slow-Query Logging (`log_min_duration_statement=500`, `pg_stat_statements`)**: Merging `compose.production.pg-tuning-candidate.yaml` settings into `compose.production.yaml` after staging validation.
- [ ] **Synchronous AI Offloading**: Moving single-question `WrittenAnswerView` AI grading (`written_views.py:519`) to an async lease/reaper pattern (matching `WrittenExamSession`) and bounding `invoke_ai` total failover latency below Gunicorn's 60s worker timeout.
- [ ] **Passkey Re-Authentication Requirement**: Requiring recent password/login confirmation before registering a new passkey (`accounts/views.py:843-878`).
