# Lock-in 0.1.7 — Prioritized Deep Engineering Backlog

- **Classification Key:**
  - **P0:** Critical security, data integrity, core educational correctness, or production saturation risk.
  - **P1:** Significant architectural, mathematical, reliability, database, or performance issue.
  - **P2:** Valuable optimization, accuracy improvement, or operational hygiene.
  - **P3:** Optional future enhancement.
  - **NOT NEEDED:** Technologies or rewrites explicitly rejected as unnecessary at Lock-in's scale.

---

## P0 — Critical Findings

| ID | Area | Finding & Exact Code Location | Status | Proposed Change / Owner Gate |
|---|---|---|---|---|
| **P0-1** | Security / Offline | `frontend/src/App.jsx:410-420` (`onUnauthorized`) did not revoke offline user scope/lease/downloads on server-initiated session revocation. | **FIXED (PR #206)** | Calls `forgetOfflineUser()` on `onUnauthorized`; verified by `offline-revocation-security.test.js`. |
| **P0-2** | EdTech / Study Plan | `backend/apps/study_plans/scheduler_v3.py:552-559` & `workload_v3.py:280-287` zeroed out explicit `date_minutes` overrides on non-study weekdays. | **FIXED (PR #205)** | Check `iso in date_minutes` before `day.weekday() not in weekdays`; verified by `test_scheduler_v3_audit_fixes.py`. |
| **P0-3** | EdTech / Study Plan | `backend/apps/study_plans/scheduler_v3.py:217, 393-400` deadlocked and dropped divisible review tasks when `review_cap_limit < min_slice_minutes` (any 30–70 min/day schedule). | **FIXED (PR #205)** | Floor `review_cap_limit` at `min(free, min_slice_minutes)` on non-empty study days; verified by `test_scheduler_v3_audit_fixes.py`. |
| **P0-4** | EdTech / Intelligence | `backend/apps/intelligence/bundles.py:517-539` attached arbitrary other-subject `ReviewItem`s to Recovery Bundles and mislabeled them as the target concept. | **FIXED (PR #205)** | Scoped `ReviewItem` lookup to anchored `qv_ids`/`question_id`s or `concept.domain`. |
| **P0-5** | EdTech / Spaced Rep | `backend/apps/review/services.py:287-299`, `selectors.py:55-62, 110-120`, `planning.py:55`, `curriculum_sources_v3.py:49-54`: `ReviewItem.State.HIDDEN` black hole prevents solved mistakes from resurfacing in Daily Review or Study Plan v3. | **OPEN (Owner Approval)** | Query `Q(state=ACTIVE) \| Q(state=HIDDEN, next_review_at__lte=now)` in due/daily/plan selectors; changes visible daily review counts. |
| **P0-6** | Scaling / PDF Delivery | `backend/apps/files/views.py:124-297` + `frontend/nginx/default.conf:78-96` + `compose.production.yaml:342`: unbuffered PDF streaming pins Gunicorn's 24 threads (first hard wall at ~300–500 CCU). | **OPEN (Owner Approval)** | Implement feature-flagged Nginx `X-Accel-Redirect` to `object_cache` on hit + short-lived signed R2 URL on miss; add `limit_conn`/`limit_req` to `deploy/container-host/nginx.conf.template`. |
| **P0-7** | AI / Workers | `backend/apps/questions/written_views.py:519-528` (`classify` blocks up to 57s in HTTP worker; Gunicorn kill leaves `WrittenAttempt` stuck in `processing`) & `backend/apps/intelligence/ai_gateway.py:279-280, 745` (up to 150s sync failover; `GOOGLE_AI_CONNECT_TIMEOUT_SECONDS` unused). | **OPEN (Next PR)** | Move single-question written AI grading to async lease/reaper (matching `WrittenExamSession`); cap interactive `invoke_ai` failover budget `< 25s` and wire connect timeout. |
| **P0-8** | Background Jobs | `backend/apps/admin_control/services.py:849-900` (`dispatch_notification_campaign`) runs synchronous per-recipient `send_mail()` with no SMTP connection reuse and no stale-`PROCESSING` recovery; `run_operations_scheduler.py` runs 18 jobs serially in 1 container. | **PARTIALLY FIXED (PR #207)** | PR #207 fixed `SIGTERM` loop exit & 2-hour stale leases. Next: split `operations-scheduler` into fast/batch containers (`--only`) and move campaign emails to durable outbox. |

---

## P1 — High-Priority Findings

| ID | Area | Finding & Exact Code Location | Status | Proposed Change |
|---|---|---|---|---|
| **P1-1** | Security / Offline | `frontend/src/offline/coordinator.js:372-407` kept stored 24h lease & paid PDFs after `403` denial. | **FIXED (PR #206)** | Purges `lease` and `clearOfflineDownloads(..., { logout: true })` on `403`. |
| **P1-2** | Security / Ingress | `deploy/container-host/nginx.conf.template:14-86` hid Django HSTS without emitting `Strict-Transport-Security`. | **FIXED (PR #206)** | Added `add_header Strict-Transport-Security "max-age=31536000" always;`. |
| **P1-3** | Security / AI | `backend/apps/questions/written_grading.py:205` lacked `UNSAFE_TO_FORWARD` PII/injection filter; `written_exam_grading.py:63-69` `max()` crashed on empty phrases. | **FIXED (PR #205)** | Added `UNSAFE_TO_FORWARD` check and `default=(0, 0)`. |
| **P1-4** | Frontend / PDF | `frontend/src/workspace/catalog/ContinuousA4Pdf.jsx:1191-1212` spun infinite 60–120Hz `rAF` loop while keep-alive pane was suspended. | **FIXED (PR #207)** | Deferred into `pendingPageGeometryRef` until resume. |
| **P1-5** | Frontend / Sync | `frontend/src/workspace/catalog/catalogServerSync.js:402-430` `refresh()` raced with in-flight `push()`/`drain()`; `CatalogFocusWorkspace.jsx:2474-2524` polled from inactive keep-alive panes. | **FIXED (PR #207)** | Serialized `refresh()` against `inFlight \|\| pending`; gated polling on `paneActive`. |
| **P1-6** | AI / Quota | `backend/apps/intelligence/ai_gateway.py:734-738` keyed `AIResponseCache` by `user_id` on public curriculum prompts; `ai_router.py:350-358` had N+1 quota queries. | **FIXED (PR #207)** | Shared cache for `PRIVACY_PUBLIC_CURRICULUM`; batched `get_models_quota_snapshots(models)`. |
| **P1-7** | EdTech / Math | `backend/apps/intelligence/memory_model.py:162-220`: Beta decay toward 0.50 gives struggling students phantom mastery gain (`0.200 -> 0.322` over 30 idle days) and makes `needs_verification` unreachable on objective events. | **OPEN (Owner Approval)** | Separate skill estimate from FSRS-5 retrievability decay $R(t, S)$. |
| **P1-8** | EdTech / Analytics | `backend/apps/study_plans/mastery_v3.py:167-176, 355-374`: hardcoded `schedule_risk` (`0.80`/`1.10`), `47.5%`/`65.0%` readiness with 0 questions answered, and subject-level `MASTERED` after 1 sheet. | **OPEN** | Compute real workload/capacity ratio, zero-default unassessed mastery, require full-subject coverage for `MASTERED`. |
| **P1-9** | EdTech / Grading | `backend/apps/questions/written_grading.py:14, 58-59` blanket `NEGATION` regex rejects valid medical answers containing "not"/"without"; `remediation_v3.py:40-44` cap bypassed when weak pages shift; `decision_engine.py:374, 1052, 1160, 1549` bugs. | **OPEN** | Scope negation to ±3-token window; key remediation by `(user, sheet_id, kind)`; fix `[:50]` truncation, Stage 2 expiry, and falsy-zero `baseline_score`. |
| **P1-10** | EdTech / Gamification | `streaks/selectors.py:25-29` vs `services.py:46-63` `grace_days` read/write mismatch; `rankings/services.py:45-55, 108-113` ignores `definition.scope` & UTC vs Tripoli mismatch. | **OPEN** | Honor `grace_days`/`freeze_tokens` in write path; filter snapshot by `definition.scope` and align `Africa/Tripoli` month boundaries. |
| **P1-11** | Database / Locks | `User.objects.select_for_update()` (13+ call sites across `intelligence`, `assessments`, `review`, `notifications`) takes full `FOR UPDATE` locks; `DailyMetric` (`analytics/services.py:36-45, 88-123`) hot-row contention & single-tx Python rebuild; `close_biweekly_reports.py:34-55` O(N) user loop. | **OPEN** | Switch non-PK locks to `select_for_update(no_key=True)`; SQL-aggregate `rebuild_daily_projections`; use `~Exists(...)` in `close_biweekly_reports`. |
| **P1-12** | Database / Scaling | No PgBouncer (`CONN_MAX_AGE=60` × threads vs `max_connections=40/100`); unconfigured `CACHES` (`LocMemCache` per worker). | **OPEN (Stage 1/2)** | Configure PostgreSQL `DatabaseCache` for shared config/cooldowns now; add PgBouncer before 2nd backend replica. |
| **P1-13** | Storage / Retention | `files/signals.py:6-9` leaks R2 blobs on delete; no orphan/quarantine sweep; `cleanup_operational_data.py` runs unbatched `.delete()` and skips `AuditRecord`, `AnalyticsFact`, `Notification`, `AccountSecurityEvent`, `AIResponseCache`, `AIQuotaLedger`, `AIGatewayAuditLog`. | **OPEN** | Add chunked `LIMIT 5000` deletes, retention sweeps for AI/notification/security/orphan-file tables, and monthly partitioning plan for `AuditRecord`/`AnalyticsFact`. |
| **P1-14** | Security / Media | `backend/apps/files/services.py:253-286` stores student avatars verbatim (up to 5 MB) with EXIF/GPS PII intact. | **OPEN** | Re-encode avatars via Pillow to WebP/JPEG stripping EXIF and capping size (~100 KB). |
| **P1-15** | Observability | `compose.production.yaml:241` lacks `log_min_duration_statement=500` & `pg_stat_statements`; `platform_core/logging/formatters.py:10-34` drops tracebacks & `extra` fields; `HttpsErrorReporter` (`providers.py:84-140`) blocks 3s synchronously on exceptions; no host disk/RAM/OOM exporter. | **OPEN** | Enable PG slow-query logging, include redacted frames in JSON logs, move `HttpsErrorReporter` to bounded background queue, add host disk/RAM alert script. |
| **P1-16** | Frontend / Hooks | `frontend/src/hooks/useAsyncData.js:42-59` ignores `deps` when `cacheKey` is set; `PwaLifecycleProvider.jsx:104-128` re-fetches all `/assets/*` as ArrayBuffers on every SW status change. | **OPEN** | Guard `warmLoadedAssets()` once per controller; warn/derive `cacheKey` when `deps` change. |

---

## P2 — Valuable Improvements

| ID | Area | Finding & Location | Status / Proposed Change |
|---|---|---|---|
| **P2-1** | Security / Content | `backend/apps/files/views.py:159-165` `PRACTICE_IMAGE` Free Access 1.0 bypass & `questions.access` denial. | **FIXED (PR #206)** |
| **P2-2** | Security / Policy | `assessments/views.py:318-457` & `review/views.py:105-250` post-expiry access to previously started paid attempts & paid review items. | **Requires Owner Policy Approval** |
| **P2-3** | Security / Auth | `accounts/views.py:843-878`, `passkeys.py:178, 292`: passkey registration lacks re-authentication & `require_user_verification=False`. | Require recent password/login confirmation before registering a passkey. |
| **P2-4** | Security / Ingress | `deploy/container-host/nginx.conf.template:41-84`: missing `limit_req`/`limit_conn` on `/api/v1/files/` and missing `real_ip` proxy resolution. | Mirror `frontend/nginx/default.conf` limits & trusted proxy `real_ip`. |
| **P2-5** | Content Protection | `block_file_export=True` sheets serve raw unwatermarked PDFs on `/view`. | Add optional per-user watermark + bulk-fetch anomaly logging. |
| **P2-6** | AI / Deterministic | `intelligence/ai_features.py:693-706` (`semantic_smart_search` Python cosine scan over `[:500]` JSON vectors); `ai_gateway.py:88-106` (static study-plan tips via LLM). | Replace with PostgreSQL `SearchVector` + `pg_trgm` and static bilingual tip dictionary. |
| **P2-7** | Frontend / Perf | `CatalogFocusWorkspace.jsx` (7,348 lines, 242 hooks) re-renders unmemoized `ContinuousA4Pdf`; `Attempt.jsx:79-87` unstable `detail` dep; `Search.jsx:33-39` unthrottled uncancellable keystrokes; 30+ `useAsyncData` loaders ignore `AbortSignal`; `offline/queue.js:313` opens N concurrent IDB connections. | Wrap `ContinuousA4Pdf` in `memo`; debounce `Search.jsx`; thread `signal`; use `offlineDatabase.getMany`. |
| **P2-8** | Database / Indexes | `WrittenExamSession.snapshot__has_key="preview"` without GIN/boolean; duplicate indexes on `PlanEntitlementRule`, `DailyActiveLearner`, `AccountEmailDelivery.status`; 16 `bulk_create` calls without `batch_size=500`. | Add `is_preview` boolean or partial index; drop redundant indexes via `CONCURRENTLY`; set `batch_size=500`. |
| **P2-9** | Background Jobs | Missing backoff jitter in `email_delivery.py:214`, `push.py:266`, `files/services.py:418`; `push.py:223` creates fresh `requests.Session()` per push (capped at 1.67 pushes/sec). | Add ±25% jitter; reuse `requests.Session` per batch. |
| **P2-10** | Storage / Media | `files/services.py:210-218` silently accepts corrupt PDFs (`PdfReadError`); `object_cache.py` emits 0 hit/miss/eviction metrics; no automated R2/media backup policy. | Reject unreadable PDFs; emit `object_cache.*` metrics; enable R2 bucket versioning/lifecycle. |
| **P2-11** | EdTech / Algo | `rankings/live.py:72` materializes full cohort `list(scores)`; `outbox.py:474` unbounded evidence scan; `streaks/services.py:98` non-distinct scan; `workload_v3.py:126` Jensen's bias; `question_sampler_v3.py:116` identical student ordering; `biweekly/services.py:187` mutable `ReviewItem.state`; unused `compute_adaptive_strategy_profile`. | Fix SQL aggregations, log-space speed shrinkage, deterministic per-user Fisher-Yates seed, and historical event queries. |

---

## P3 — Minor Hygiene & Future Enhancements

- `LockinCodePreviewView` (`payments/views.py:261-298`): add account-only + IP-only budgets and unify preview error messages.
- Google One Tap (`accounts/oauth.py:602-669`): add cookie-bound server nonce for single-use replay protection.
- Duplicate `X-Frame-Options` (`SAMEORIGIN` in `files/views.py:123` vs `DENY` in Nginx).
- Route remaining Nginx SSR/public/MCP `proxy_pass http://backend:8000` blocks through `http://lockin_backend` with HTTP/1.1 keepalive.
- `WorkspaceKeepAlive.jsx:230-244` render-body Map mutation; `Questions.jsx:410` missing keydown deps; `service-worker.js:246` undefined `cardToken` cache eviction; `offline/database.js` `onblocked` handler; `MotionProvider.jsx` split route direction from static motion policy.
- Hardcoded `Africa/Tripoli` in `review/policy.py`, `intelligence/outbox.py`, `rankings/live.py` vs per-user `StudyPlanProfile.timezone`; DST-safe `iso_week_start`.

---

## NOT NEEDED (Explicitly Rejected)

1. **Kubernetes / Microservices** — Modular monolith + Docker Compose + GHCR images scales cleanly to 5,000+ CCU.
2. **Redis / Valkey Today (<1,000 CCU)** — PostgreSQL `DatabaseCache` covers shared config/cooldowns without a new stateful service.
3. **Celery / RabbitMQ** — PostgreSQL `SKIP LOCKED` + split `operations-scheduler` (`--only`) provides transactional reliability with zero broker drift.
4. **2PL/3PL IRT or Deep Knowledge Tracing (DKT)** — Lightweight FSRS-5 `(S, D)` delivers 90%+ of pedagogical gain deterministically at `$0` ML cost.
5. **ILP / CP-SAT Study Plan Solver** — `scheduler_v3.py`'s $O((D+N)\log N)$ heap + DSU engine is ideal once the review-cap and date-override bugs are fixed.
6. **Pure-LLM Written Grading** — Local deterministic rubric triage + batched 3-question Cloudflare AI with quoted-evidence validation (`~$0.000107`/batch) is far superior on cost and accuracy.
