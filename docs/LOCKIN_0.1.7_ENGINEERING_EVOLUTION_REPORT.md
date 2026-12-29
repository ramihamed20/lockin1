# Lock-in 0.1.7 — Advanced Engineering Implementation & Architecture Evolution Report (Phases 0–6)

- **Date:** `2026-12-26`
- **Repository:** `ramihamed20/lockin1`
- **Target Branch:** `0.1.7` (`main` and production untouched; zero DNS, pricing, or infrastructure mutations)
- **Integrated Audit Baseline:** PR #208 merged into `0.1.7` (`bb9f50e`)

---

## 1. Implementation PR Inventory (Focused, Reversible, Feature-Flagged)

| Phase | PR | Branch | HEAD SHA | Summary of Verified Changes | Feature Flag / Default |
|---|---|---|---|---|---|
| **Phase 0** | **#208** | `docs/0.1.7-deep-engineering-audit` | `bb9f50e` | Six deep engineering audit deliverables (**MERGED** into `0.1.7`, 32/32 CI PASS) | Docs only |
| **Phase 0** | **#205** | `fix/0.1.7-edtech-algorithms-core` | `44b4dc7` | Study Plan v3 `date_minutes` precedence, `review_share` vs `min_slice_minutes` deadlock fix, recovery bundle `ReviewItem` scoping, `written_exam_grading` `default=(0, [])`, single-question `UNSAFE_TO_FORWARD` guard | Always-on bug fixes |
| **Phase 0** | **#206** | `fix/0.1.7-security-offline-content-protection` | `c7394d1` | `App.jsx` `onUnauthorized` offline cleanup, `coordinator.js` 403 reason classification + sync-grace lease preservation, `offline_lease.py` explicit 403 codes, `PRACTICE_IMAGE` exact free-set + `questions.access`, container-host HSTS | Always-on security fixes |
| **Phase 0** | **#207** | `fix/0.1.7-runtime-reliability-perf` | `95313e3` | Eliminated suspended PDF `rAF` spin leak, `paneActive`-gated keep-alive sync polling, bidirectional `catalogServerSync` `push()`/`refresh()` serialization + 409 merge preservation, scheduler `SIGTERM` loop check & bounded leases, AI router batch quota lookup, opt-in `shared_cache=True` | `shared_cache=False` default |
| **Phase 1** | **#209** | `feat/0.1.7-x-accel-protected-delivery` | `1ea6765` | Feature-flagged Nginx `X-Accel-Redirect` offload for verified `object_cache` hits, `object_cache` hit/miss/x_accel metrics, strictly `internal;` Nginx `/_internal/object-cache/` locations across prod/staging/container-host, read-only `lockin_media:/app/media:ro` edge mount, Django integration tests (`test_x_accel_delivery.py`) | `FILES_X_ACCEL_REDIRECT_ENABLED=False` |
| **Phase 2** | **#210** | `feat/0.1.7-edtech-srs-fsrs-shadow` | `e4df868` | Versioned `SpacedRepetitionEngine` protocol + `Fsrs5Engine` (`fsrs5_v1`) + deterministic 6-cohort shadow evaluator (`scheduling_v2.py`), feature-flagged `ReviewItem.State.HIDDEN` resurfacing (`selectors.py`), separated FSRS-5 `retrievability` & `effective_retention_score` (`memory_model.py`), honest unassessed readiness (`mastery_v3.py`) | `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED=False`, `REVIEW_SCHEDULER_VERSION=legacy_v1` |
| **Phases 3–4** | **#211** | `feat/0.1.7-async-reliability-pg-observability` | `a4a3058` | Durable `select_for_update(skip_locked=True)` `WrittenAttempt` worker (`written_attempt_worker.py`), O(N/250) batched `close_biweekly_reports.py`, redacted PII-safe traceback frames in `JsonFormatter` (`formatters.py`), `pg_stat_statements` + `log_lock_waits=on` + `log_statement=none` (`pg-tuning-candidate.yaml`), opt-in `compose.staging.pgbouncer.yaml` | `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=False`, overlays opt-in |

---

## 2. Mandatory Safety Checks Verification Matrix

| # | Mandatory Safety Check | Verification & Hardening Applied | Test Evidence |
|---|---|---|---|
| **1** | Offline revocation must not destroy unsynchronized student annotations or answers | Verified `profile.js:isRetainedOfflineWork()` preserves all `operation:`, `queue:`, `as-run:`, `answer:`, `review-answer:`, and `knowledge:*:artifact:*` keys; `coordinator.js` purges paid downloads immediately on entitlement `403` while retaining `"lease"` if `flushed.remaining.length > 0`. | `offline-revocation-security.test.js` (4/4 PASS) |
| **2** | A `403` response must be interpreted according to its actual denial reason | Added `code="offline_access_denied"` / `"offline_access_expired"` in `offline_lease.py:92-103` and `shouldRevokeOfflineContent(error)` in `coordinator.js:22-29` rejecting `not_authenticated`, `authentication_failed`, `csrf_failed`, and CSRF messages. | `offline-revocation-security.test.js` (4/4 PASS) |
| **3** | Shared public-curriculum AI cache must never include personalized prompts or student data | Added explicit opt-in `shared_cache: bool = False` on `invoke_ai()` (`ai_gateway.py:657, 736`); personalized callers (`sheet_chat.py`, etc.) stay strictly user-scoped; only `invoke_study_plan_ai` (fixed topic enum) opts in. | `ai_gateway.py` + CI checks |
| **4** | Scheduler lease expiration must not allow duplicate execution of long-running jobs | Replaced `7200s` default inheritance with explicit per-job leases (`180s`–`1200s` > `WORKER_POSTGRES_STATEMENT_TIMEOUT_MS=300s`), plus `if stopped.is_set(): break` for graceful `SIGTERM` exit. | `run_operations_scheduler.py` |
| **5** | Catalog synchronization must not allow refresh/push races in either direction | Added bidirectional `inFlight` + `refreshInFlight` promise serialization in `catalogServerSync.js:365-439` while preserving post-409 conflict three-way merges. | `runtime-reliability-0-1-7.test.js` (5/5 PASS, delayed-promise concurrency harness) |
| **6** | Suspended PDF geometry must be correctly applied when workspace resumes | Verified `ContinuousA4Pdf.jsx:820` (`setRenderSuspension`) calls `flushPageGeometry()` on resume, flushing all entries stored in `pendingPageGeometryRef` with 0 `rAF` spin while suspended. | `runtime-reliability-0-1-7.test.js` |
| **7** | Entitlement enforcement must preserve existing commercial access policy | `files/views.py:150-180` enforces exact `_free_practice_set_ids` + `has_question_bank_access(user)` for `PRACTICE_IMAGE`; zero changes to pricing, plans, or subscription rules. | `files/views.py` + backend CI |
| **8** | Review scheduling changes must preserve student history | All `ReviewItem` / `ReviewAnswerLog` history is untouched; `HIDDEN` resurfacing and `fsrs5_v1` are feature-flagged (`False` / `legacy_v1`) pending shadow evaluation and owner activation. | `test_srs_fsrs5_shadow.py` (4/4 PASS) |
| **9** | Signed URLs / `X-Accel-Redirect` must not introduce cross-user authorization bypasses | `X-Accel-Redirect` runs strictly *after* all session, entitlement, Free Access 1.0, validation, and ClamAV checks; Nginx `/_internal/object-cache/` is marked `internal;` (direct requests return `404`), and emits `Cache-Control: private, no-store`. | `test_x_accel_delivery.py` |

---

## 3. Phase 5 — Independent Engineering Discovery Matrix

| Candidate Technique | Implemented in Lock-in? | Correct / Sufficient? | Adoption Decision | Rationale, Cost & Verification |
|---|---|---|---|---|
| **HTTP Request Coalescing / Single-Flight Deduplication** | Partial (`catalogServerSync.js` `refreshInFlight` added in PR #207; `object_cache._in_flight`) | Good on sync & cache fills; missing on cold `ManagedFile` fills across workers | **ADOPTED** (sync & cache); **DEFER** cross-process single-flight | Local `_in_flight` + atomic `.partial` lock handles per-file fill dedup at `$0`. |
| **Cache Stampede Protection** | Partial (`object_cache._claim(partial)`) | Good for files; `AIResponseCache` lacks single-flight lock | **DEFER (P2)** | Low stampede risk at <500 CCU; add DB advisory lock if `AIResponseCache` miss bursts appear. |
| **Circuit Breakers** | Yes (`ai_router.py` CLOSED/OPEN/HALF_OPEN, 90s cooldown) | Correct and tested | **KEEP** | Already tracks per-model failure thresholds and cooldowns. |
| **Bulkheads** | Partial (separate `file-scan-worker`, `operations-scheduler`) | Missing fast/batch scheduler bulkhead | **ADOPT (Stage 1)** | Split `operations-scheduler` into 2 containers using existing `--only` flag (`$0`). |
| **Backpressure & Adaptive Rate Limiting** | Yes (Nginx `limit_req`/`limit_conn`, DB advisory-locked `AttemptBudget`) | Good on VPS; missing `limit_conn` on `container-host` | **HARDEN (P2)** | Mirror `limit_req`/`limit_conn` into `deploy/container-host/nginx.conf.template`. |
| **Optimistic Concurrency Control (OCC)** | Yes (`catalogServerSync` `workspaceRevision` + 409 merge) | Fixed bidirectional race in PR #207 | **KEEP** | Verified with concurrency harness in `runtime-reliability-0-1-7.test.js`. |
| **Transactional Outbox & Idempotency Keys** | Yes (`LearningOutboxEvent`, `AccountEmailDelivery`, `wallet2` idempotency keys) | Strong; `dispatch_notification_campaign` still bypasses outbox | **EXTEND (P1)** | Route campaign emails through durable outbox with SMTP connection reuse. |
| **Content-Addressable Storage (CAS)** | Partial (`ManagedFile.checksum_sha256` indexed, `object_cache` keyed by SHA-256 of blob name) | Good for cache; blob storage uses UUID paths | **DEFER (P3)** | Ref-counted CAS adds deletion complexity not justified at current storage size. |
| **Incremental Sync / Delta Updates / ETags** | Yes (`catalog.probe()`, strong ETag + `If-Range` + `304` on `WORKSPACE_MEDIA`) | Solid | **KEEP** | Already avoids full downloads when revisions match. |
| **Web Workers & OffscreenCanvas** | Yes (shared PDF.js `PDFWorker`); `OffscreenCanvas` not used | Correct — Safari 15–16.3 lacks `OffscreenCanvas` 2D support | **REJECT `OffscreenCanvas`** | Would break Lock-in's explicit iPadOS 15.8 / iOS 15–16 compatibility contract. |
| **PDF Page Virtualization & Memory Pressure** | Yes (nearby-page windowing, double-buffered canvas zeroing, 2-pane Apple cap) | Fixed suspended `rAF` spin leak in PR #207 | **KEEP** | Verified for constrained iPad/mobile RAM. |
| **Materialized Views / Incremental Aggregation** | Partial (`DailyMetric`, `MasterySnapshot`, `BiweeklySnapshot`) | `rebuild_daily_projections` still row-by-row Python | **IMPROVE (P1)** | Replace Python replay with SQL `GROUP BY ... ON CONFLICT DO UPDATE`. |
| **Adaptive Polling** | Yes (`useLiveConnection.js` visibility + offline guards; `CatalogFocusWorkspace` `paneActive` gate) | Solid after PR #203 & PR #207 | **KEEP** | Avoids WebSockets complexity while eliminating idle/hidden/offline polls. |
| **SLOs, Error Budgets & Distributed Tracing** | Partial (`run_quality_gate.py` budgets; `request_id` correlation) | Missing live p99/error-budget alerting; full OTel tracing overkill | **ADOPT lightweight SLOs; REJECT full OTel APM** | Track `/api/v1/health/ready`, p95/p99 latency, and `pg_stat_statements` at `$0`. |
| **Feature Flags & Canary Deployment** | Yes (`IntelligenceFlag` + env flags in PRs #209–#211) | Strong | **KEEP** | All major Phase 1–4 switches default off and toggle instantaneously. |
| **Expand-Contract Migrations** | Yes (strict expand-only models, zero destructive migrations in 0.1.7) | Strong | **KEEP** | Verified by `backend-migrations` CI job. |
| **Software Supply-Chain Security & SBOM** | Yes (SHA-pinned GitHub Actions, Trivy backend/edge scans, `pnpm audit`, `pip-audit`, Gitleaks) | Strong; optional CycloneDX SBOM upload on release tags | **KEEP (+ P3 SBOM)** | Zero high/critical npm vulns; single tracked Pillow exception. |
| **Timezone Correctness** | Partial (`StudyPlanProfile.timezone` vs hardcoded `Africa/Tripoli` in `review`/`rankings`/`biweekly`) | Minor DST/cohort mismatch (`iso_week_start`, UTC vs Tripoli month bounds) | **IMPROVE (P2)** | Standardize cohort/user timezone helpers and DST-safe midnight truncation. |
| **AI Prompt/Model Versioning & Cross-User Privacy** | Yes (`prompt_version`, `AIModelRegistry`, `ai_privacy.py`, explicit `shared_cache=False` default in PR #207) | Strong after PR #207 | **KEEP** | Zero cross-user leakage of personalized prompts. |
| **Deterministic Alternatives to AI** | Strong in written exams (`local_grade` first); weak in `semantic_smart_search` (`[:500]` JSON cosine) & static study tips | Replace Python JSON cosine with PG FTS (`SearchVector` + `pg_trgm`) | **ADOPT (P2)** | Eliminates 21 MB JSON deserialization/query and saves Google AI embedding RPD. |

---

## 4. Feature-Flag Activation & Rollback Playbooks (Staging First)

1. **`FILES_X_ACCEL_REDIRECT_ENABLED` (PR #209):**
   - **Staging enable:** Set `FILES_X_ACCEL_REDIRECT_ENABLED=1` in staging `.env` after deploying the updated `edge` image (`lockin_media:/app/media:ro`). Verify `206 Partial Content`, `Cache-Control: private, no-store`, and `404` on direct `GET /_internal/object-cache/<key>`.
   - **Instant rollback:** Set `FILES_X_ACCEL_REDIRECT_ENABLED=0` and restart `backend` (0 schema changes).
2. **`REVIEW_RESURFACE_DUE_HIDDEN_ENABLED` & `REVIEW_SCHEDULER_VERSION` (PR #210):**
   - **Shadow validation first:** Run `shadow_compare_sequence()` on anonymized staging review histories and review daily workload impact with owner before flipping `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED=1` or `REVIEW_SCHEDULER_VERSION=fsrs5_v1`.
   - **Instant rollback:** Flip back to `False` / `legacy_v1` (zero student history lost or mutated).
3. **`WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED` (PR #211):**
   - **Staging enable:** Set `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=1` and verify `grade_pending_written_attempts()` drains `processing` attempts cleanly.
   - **Instant rollback:** Set `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=0`.
4. **PostgreSQL Observability & PgBouncer (PR #211):**
   - **Staging observability:** Launch with `-f compose.production.pg-tuning-candidate.yaml` and inspect `pg_stat_statements` + slow query logs (`>= 500ms`, `log_statement=none`).
   - **Staging PgBouncer test:** Launch with `-f compose.staging.pgbouncer.yaml` and run `bench/k6/staging-load.js` to confirm transaction-pooling compatibility.
   - **Instant rollback:** Remove overlay flag and restart containers.
