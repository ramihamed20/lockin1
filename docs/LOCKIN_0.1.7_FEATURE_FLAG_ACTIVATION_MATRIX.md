# Lock-in 0.1.7 — Feature Flag Activation Matrix & Architectural Decision Records

---

## 1. Feature Flag Activation Matrix

| Feature | Flag / Overlay | Default (`0.1.7`) | Automated Tests (While Disabled) | Activation Requirements | Rollback (Preserves Student Data) |
|---|---|---|---|---|---|
| **FSRS-5 Spaced-Repetition Scheduler** | `REVIEW_SCHEDULER_VERSION` | `legacy_v1` | `test_srs_fsrs5_shadow.py` (6/6 PASS: 12 cohorts, reference vectors, pedagogical rating policy) | Add persistent expand-only `ReviewMemoryState` table, run anonymized staging shadow replay, obtain separate owner approval | Set `REVIEW_SCHEDULER_VERSION=legacy_v1` (zero history loss) |
| **Hidden Due-Review Resurfacing** | `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED` | `False` | `review/tests/test_api.py` (legacy default) + `review/selectors.py` flag branch | Validate daily review queue size on staging snapshot; obtain separate owner approval | Set `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED=0`, restart `backend` |
| **Async Single-Question Written AI Grading** | `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED` | `False` | `test_written_attempt_concurrency.py` (dual claim, lease expiry, stale fencing, retry exhaustion, suspended user) | Merge PR #211 (migration `0013`), validate `grade_written_exams` draining on staging with live Cloudflare AI | Set `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=0`, restart `backend` (pending attempts still reaped at 90s) |
| **Nginx `X-Accel-Redirect` Private File Offload** | `FILES_X_ACCEL_REDIRECT_ENABLED` | `False` | `test_x_accel_delivery.py` (`34/34` CI PASS on PR #209) | Deploy updated `edge` image (`lockin_media:/app/media:ro`), run staging `206` Range + `/_internal/` 404 smoke + k6 | Set `FILES_X_ACCEL_REDIRECT_ENABLED=0`, restart `backend` (instant fallback to Django streaming) |
| **Shared Public AI Response Cache** | `invoke_ai(..., shared_cache=...)` | `False` (opt-in only on `invoke_study_plan_ai`) | `ai_gateway.py` + `36/36` CI PASS on PR #207 | Only opt in on strictly non-personalized public curriculum prompts (`PRIVACY_PUBLIC_CURRICULUM` + zero student text) | Remove `shared_cache=True` from caller (instant user-scoped isolation) |
| **PostgreSQL 18 Tuning & Observability** | `compose.production.pg-tuning-candidate.yaml` | Opt-in overlay | `pg_stat_statements`, `log_lock_waits=on`, `log_statement=none`, `>=500ms` slow log | Launch staging with `-f compose.production.pg-tuning-candidate.yaml` and run `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;` | Remove `-f` overlay, restart `db` |
| **PgBouncer Transaction Pooling** | `compose.staging.pgbouncer.yaml` | Opt-in overlay | Compatible with `pg_advisory_xact_lock`, `CONN_MAX_AGE=0`, `DISABLE_SERVER_SIDE_CURSORS=1` | Activate ONLY if staging/prod measurements show >35 active PG connections or before scaling to 2+ backend replicas | Remove `-f` overlay, restart `backend` |

---

## 2. Concise Architectural Decision Records (ADRs)

- **ADR-01 (PostgreSQL as Primary Persistence & Job Coordination):** PostgreSQL 18 (`select_for_update(skip_locked=True)`, `pg_advisory_xact_lock`, durable fencing tokens) provides transactional consistency between student records, financial ledger (`wallet2`), and background jobs within the 4 GB VPS envelope. Celery/RabbitMQ/Redis are rejected at <1,000 CCU.
- **ADR-02 (Versioned FSRS-5 + Shadow Evaluation):** Replacing student review schedules silently risks sudden overdue-review surges. Separating pure FSRS-5 equations from `LockinPedagogicalRatingPolicy` and keeping `legacy_v1` default protects existing student progress while gathering empirical shadow evidence.
- **ADR-03 (Durable Lease-Fenced Async Grading):** Holding PostgreSQL row locks during external 12–57s AI HTTP calls exhausts DB connections; releasing locks without a `claim_token` allows duplicate AI calls and stale overwrites. Atomic `claim_token` + `claim_expires_at` + bounded jittered retries solve both cleanly.
- **ADR-04 (Feature-Flagged `X-Accel-Redirect`):** Offloading verified `object_cache` hits to Nginx eliminates the #1 scaling wall (Gunicorn 24-thread saturation at ~300–500 CCU) at `$0` extra infrastructure cost while keeping Django streaming as an instant fallback.
- **ADR-05 (Modular Monolith Preservation):** Keeping `accounts`, `wallet2`, `subscriptions`, `entitlements`, and learning domains inside one ACID database prevents distributed-transaction failure modes and minimizes operational surface area.
