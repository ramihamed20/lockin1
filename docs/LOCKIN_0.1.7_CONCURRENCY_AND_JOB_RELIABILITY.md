# Lock-in 0.1.7 — Concurrency, Async Grading & Background Job Reliability Report

- **Target Branch:** `0.1.7` (`0cff4eb` + PR #211 `2486109` & PR #213 `2de6e7d`)
- **Architecture Decision (ADR):** PostgreSQL 18 (`select_for_update(skip_locked=True)` + fencing tokens + transactional outbox) remains Lock-in's primary job-coordination system. Celery/RabbitMQ/Redis are **NOT NEEDED** at current scale (<1,000 CCU) and would violate the 4 GB VPS memory envelope without solving a demonstrated bottleneck.

---

## 1. Async Written Grading Concurrency Defect — Root Cause & Fix (PR #211, `2486109`)

- **Classification:** `FIXED AND VERIFIED` (expand-only migration + PostgreSQL concurrency tests; `FEATURE FLAGGED — NOT ACTIVATED` via `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=False`).
- **Original Race Condition:** The initial `written_attempt_worker.py` draft locked `WrittenAttempt`, read `status="processing"`, released the transaction, called Cloudflare Workers AI, and locked the row again on save. Two concurrent workers could both read `status="processing"` and both invoke Cloudflare Workers AI on the same attempt.
- **Durable PostgreSQL Protocol Implemented (`backend/apps/questions/written_attempt_worker.py` + `migrations/0013_writtenattempt_async_claim_fields.py`):**
  1. **Expand-Only Schema:** Adds nullable `claim_token` (UUID fencing token), `claim_expires_at` (lease deadline), `retry_count` (bounded `MAX_RETRIES=3`), `next_attempt_at` (backoff schedule), and composite index `written_attempt_claim_idx(status, claim_expires_at, next_attempt_at)`.
  2. **Atomic Claim (`claim_next_written_attempt`):** Short `@transaction.atomic` (<5 ms) uses `select_for_update(skip_locked=True)` filtering `status="processing"` AND `(claim_expires_at IS NULL OR claim_expires_at <= now)` AND `(next_attempt_at IS NULL OR next_attempt_at <= now)`. Stamps fresh `claim_token = uuid4()` and `claim_expires_at = now + 90s`, commits, and **releases the DB row lock BEFORE calling the external AI provider**.
  3. **Suspended Account Guard:** If `attempt.user.is_active` is `False`, transitions immediately to `status="review"` without calling Cloudflare Workers AI or consuming quota.
  4. **Fenced Save (`complete_claimed_written_attempt`):** Short `@transaction.atomic` locks row with `WHERE pk=attempt_id AND status='processing' AND claim_token=my_token`. A stale worker whose lease expired is fenced out (`returns False`), cannot overwrite newer results, and cannot emit duplicate `LearningEvent` or `WrittenAttemptGraded` events.
  5. **Bounded Retries with Jitter (`fail_claimed_written_attempt`):** On `ProviderUnavailable`, increments `retry_count`, applies exponential backoff with ±20% `secrets.SystemRandom` jitter, and transitions cleanly to terminal `status="review"` when `retry_count >= 3`.
  6. **Scheduler Integration:** Wired into `grade_written_exams.py` (`min_age_seconds=0` when async flag enabled, `min_age_seconds=90` in default sync mode to reap Gunicorn-timeout orphans).
- **External Exactly-Once Limitation (Documented):** Cloudflare Workers AI inference endpoints do not support provider-side idempotency keys. If a worker crashes *after* Cloudflare completes inference but *before* `complete_claimed_written_attempt` commits, recovery after the 90s lease may trigger one bounded retry; fencing guarantees database, score, and event consistency remain strictly exactly-once.
- **PostgreSQL Concurrency Test Suite (`backend/apps/questions/tests/test_written_attempt_concurrency.py`):**
  - Dual concurrent claims -> second worker receives `None`.
  - Worker crash + lease expiry -> fresh worker recovers; stale worker fenced out (`False`), newer result preserved.
  - `ProviderUnavailable` -> bounded retries with backoff -> terminal `"review"` fallback.
  - Suspended user -> `"review"` with 0 AI calls.

---

## 2. Operations Scheduler & Retry Reliability

| Mechanism | Status | Evidence |
|---|---|---|
| **Graceful `SIGTERM` Shutdown (`run_operations_scheduler.py:255`)** | `FIXED AND VERIFIED` (Merged PR #207) | Checks `if stopped.is_set(): break` between jobs; avoids `SIGKILL` mid-job during deploy. |
| **Bounded Per-Job Leases (`run_operations_scheduler.py:105-165`)** | `FIXED AND VERIFIED` (Merged PR #207) | Replaced `7200s` default inheritance on 10 jobs with explicit `180s`–`1200s` leases. |
| **Batched Biweekly Snapshot Checks (`close_biweekly_reports.py`)** | `FIXED AND VERIFIED` (PR #211) | Replaced `2N` per-user `.exists()` queries with 250-user chunked batch lookups (`O(N/250)`). |
| **Account Email Retry Backoff Jitter (`email_delivery.py:214`)** | `FIXED AND VERIFIED` (PR #213) | Bounded ±20% jitter via `secrets.SystemRandom().uniform(0.8, 1.2)`. |
| **Catalog Sync Bidirectional Mutex (`catalogServerSync.js`)** | `FIXED AND VERIFIED` (Merged PR #207) | `inFlight` + `refreshInFlight` serialization with 409 three-way merge preserved (`5/5` concurrency tests PASS). |
| **Fast/Batch Scheduler Container Split (`--only`)** | `REQUIRES OWNER ACTION` | Use existing `--only` CLI flag in `compose.production.yaml` before crossing 250–500 CCU. |
