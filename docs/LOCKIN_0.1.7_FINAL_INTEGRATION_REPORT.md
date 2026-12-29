# Lock-in 0.1.7 — Final Engineering Integration Report

- **Captured:** `2026-12-26T22:00:00Z`
- **Repository:** `ramihamed20/lockin1`
- **Target Branch:** `0.1.7` (Current Integrated HEAD: `0cff4eb`; `main` and production `https://lockin.ly` untouched)
- **Companion Deliverables:**
  - `docs/LOCKIN_0.1.7_ALGORITHM_VALIDATION.md`
  - `docs/LOCKIN_0.1.7_CONCURRENCY_AND_JOB_RELIABILITY.md`
  - `docs/LOCKIN_0.1.7_FSRS_SHADOW_EVALUATION.md`
  - `docs/LOCKIN_0.1.7_PDF_AND_FILE_DELIVERY_BENCHMARKS.md`
  - `docs/LOCKIN_0.1.7_FEATURE_FLAG_ACTIVATION_MATRIX.md`

---

## 1. PR Inventory, Merge History & Exact CI Status

| PR | Branch | HEAD / Merge SHA | State | CI Evidence | Classification |
|---|---|---|---|---|---|
| **#205** | `fix/0.1.7-edtech-algorithms-core` | Merged (`0cff4eb` ancestry) | **MERGED into `0.1.7`** | `33/33` CI PASS | `FIXED AND VERIFIED` |
| **#206** | `fix/0.1.7-security-offline-content-protection` | Merged (`0cff4eb` ancestry) | **MERGED into `0.1.7`** | `37/37` CI PASS | `FIXED AND VERIFIED` |
| **#207** | `fix/0.1.7-runtime-reliability-perf` | Merged (`0cff4eb` ancestry) | **MERGED into `0.1.7`** | `36/36` CI PASS | `FIXED AND VERIFIED` |
| **#208** | `docs/0.1.7-deep-engineering-audit` | Merged (`bb9f50e`) | **MERGED into `0.1.7`** | `32/32` CI PASS | `VERIFIED PASS` |
| **#209** | `feat/0.1.7-x-accel-protected-delivery` | Merged (`0cff4eb` ancestry) | **MERGED into `0.1.7`** | `34/34` CI PASS | `FIXED AND VERIFIED` / `FEATURE FLAGGED — NOT ACTIVATED` |
| **#212** | `docs/0.1.7-evolution-report-phases-0-6` | Merged (`0cff4eb` ancestry) | **MERGED into `0.1.7`** | `32/32` CI PASS | `VERIFIED PASS` |
| **#214** | `docs/0.1.7-final-engineering-validation` | Merged (`0cff4eb`) | **MERGED into `0.1.7`** | `32/32` CI PASS | `VERIFIED PASS` |
| **#210** | `feat/0.1.7-edtech-srs-fsrs-shadow` | `22a44ae` (rebased/merged `0.1.7`) | **OPEN (CI running, 0 fail)** | `6/6` local pytest PASS (12 cohorts + FSRS-5 vectors) | `PARTIALLY VERIFIED` (awaiting final CI green before merge) |
| **#211** | `feat/0.1.7-async-reliability-pg-observability` | `2486109` (merged `0.1.7`) | **OPEN (CI running, 0 fail)** | Durable claim/fencing + migration `0013` + PG concurrency tests | `PARTIALLY VERIFIED` (awaiting final CI green before merge) |
| **#213** | `feat/0.1.7-reliability-jitter-frontend-perf` | `2de6e7d` (merged `0.1.7`) | **OPEN (CI running, 0 fail)** | `50/50` randomized Study Plan v3 invariants PASS; `S311` + `??` fixed | `PARTIALLY VERIFIED` (awaiting final CI green before merge) |

---

## 2. Summary of Verified Engineering Outcomes (Sections 1–32 Coverage)

- **Security & Authorization (`VERIFIED PASS`):** `App.jsx` `onUnauthorized` offline revocation, `coordinator.js` 403 denial classification + sync-grace lease retention, `PRACTICE_IMAGE` exact `_free_practice_set_ids` + `questions.access` enforcement, pre-existing `PracticeSet.position` 500 `FieldError` fixed (`practice_views.py:95`), container-host HSTS restored, single-question written AI `UNSAFE_TO_FORWARD` guard added, explicit opt-in `shared_cache=False` privacy boundary on `invoke_ai()`, and strictly `internal;` Nginx `/_internal/object-cache/` blocks. Zero commercial policy changes.
- **OpenAPI Schema (`VERIFIED PASS`):** Ratchet remains at `0` unique warnings / `0` unique errors (verified by `Fast Quality Gate` on all merged PRs).
- **Concurrency & Background Jobs (`FIXED AND VERIFIED`):** Eliminated the `written_attempt_worker.py` dual-claim race via expand-only migration `0013` (`claim_token`, `claim_expires_at`, `retry_count`, `next_attempt_at`), wired into `grade_written_exams.py`, fixed `run_operations_scheduler.py` `SIGTERM` loop & 2-hour stale leases, batched `close_biweekly_reports.py` (`2N` → `O(N/250)`), and added ±20% retry jitter to `email_delivery.py`.
- **EdTech Algorithms (`FIXED AND VERIFIED` / `FEATURE FLAGGED — NOT ACTIVATED`):** Validated FSRS-5 against `open-spaced-repetition/fsrs4anki` reference equations (added same-day `w17`/`w18` + post-lapse upper-bound clamp), aligned `LegacyLadderEngine` with exact `review/services.py` semantics, decoupled `LockinPedagogicalRatingPolicy`, ran 12-cohort shadow benchmark (Brier `-20.5%` weak, `-28.1%` recurring mistakes, `-37.7%` inactive), separated `retrievability` in `memory_model.py`, fixed unassessed readiness in `mastery_v3.py`, and passed 50 randomized Study Plan v3 invariant scenarios.
- **Frontend & Offline (`FIXED AND VERIFIED`):** Eliminated suspended PDF `rAF` spin leak (`ContinuousA4Pdf.jsx`), gated inactive keep-alive sync polling (`CatalogFocusWorkspace.jsx`), serialized `catalogServerSync` `push()`/`refresh()` bidirectionally, debounced `Search.jsx` with `AbortSignal`, stabilized `Attempt.jsx` connection subscription, and batched `mergeOfflineAnswers` via `offlineDatabase.getMany` with nullish coalescing (`??`).
- **Staging Deployment, Live `pg_stat_statements`, PgBouncer Drill, Remote k6 & Physical Devices (`BLOCKED BY INFRASTRUCTURE` / `REQUIRES OWNER ACTION`):** Remote VPS SSH credentials and physical iPadOS 15.8 / iOS 15–18 / Android hardware are outside this sandbox.

---

## 3. Owner Execution & Rollback Instructions

1. **Merge Remaining Green PRs into `0.1.7` (after CI finishes 100% green):**
   ```bash
   gh pr merge 210 --merge && gh pr merge 211 --merge && gh pr merge 213 --merge
   ```
   *(PRs #210 and #211 both add 2 adjacent lines to `backend/config/settings/base.py`; merge #210 first, then resolve the 1-line context overlap in #211 if GitHub flags it.)*
2. **Deploy Integrated `0.1.7` Immutable GHCR Images to Staging Only:**
   ```bash
   ./scripts/production/backup-postgres.sh
   ./scripts/staging/control.sh deploy <integrated_0_1_7_sha>
   ./scripts/security/staging-backend-smoke.sh https://staging.lockin.ly
   ```
3. **Validate Feature Flags Independently on Staging:**
   - `FILES_X_ACCEL_REDIRECT_ENABLED=1` -> verify `206` Range, `private, no-store`, `404` on `/_internal/object-cache/*`, and Gunicorn occupancy via `bench/k6/staging-load.js`.
   - `-f compose.production.pg-tuning-candidate.yaml` -> run `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;` and inspect top queries.
   - `-f compose.staging.pgbouncer.yaml` -> validate transaction pooling under `bench/k6/staging-load.js`.
4. **Instant Rollback:** Every feature flag defaults off (`False` / `legacy_v1`); flip env var to `0` or redeploy prior GHCR digest via `./scripts/staging/control.sh deploy <previous_sha>`. Migration `questions.0013` is strictly expand-only (nullable columns + index; zero data loss on rollback via `python manage.py migrate questions 0012`).
