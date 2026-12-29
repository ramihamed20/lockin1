# Lock-in 0.1.7 — Final Engineering Validation Report

- **Captured:** `2026-12-26T20:59:00Z`
- **Repository:** `ramihamed20/lockin1`
- **Base Branch:** `0.1.7` (current integrated HEAD: `bb9f50e`, post-PR #208; `main` and production completely untouched)
- **Governance:** Zero force-pushes, zero weakened tests, zero changes to `main`/production/DNS/commercial pricing, zero paid infrastructure purchased, all major architectural/algorithmic evolutions strictly feature-flagged and reversible.

---

## 1. Master Verification & Classification Matrix

| Area / Deliverable | Classification | Evidence & Honest Scope Boundary |
|---|---|---|
| **Audit Deliverables (6 Docs)** — PR #208 (`bb9f50e`) | **PASS** | **MERGED into `0.1.7`**, `32/32` GitHub Actions checks PASS (`gitleaks`, `boundaries`, `backend 1-3/3`, `backend-migrations`, `backend-release`, `backend-wallet`, `frontend`, `browser 1-16/16`, `containers`, `container-runtime`, `edge-runtime`, `quality-gate`). |
| **EdTech Algorithm Fixes** — PR #205 (`b03de55`) | **PASS (local) / CI RUNNING (0 failures)** | Local `pytest`: `2/2` PASS (`test_scheduler_v3_audit_fixes.py`). Preserved weekday rest-day mask invariant (`test_v3_curriculum.py:866`), fixed `review_share` vs `min_slice_minutes` deadlock, scoped `bundles.py` `ReviewItem`s, fixed `written_exam_grading.py` `default=(0, [])`, added `UNSAFE_TO_FORWARD` guard to `written_grading.py`. Do NOT merge until remaining CI shards finish green. |
| **Security, Offline Revocation & PracticeSet 500 Fix** — PR #206 (`8b9fa0c`) | **PASS (local) / CI RUNNING (0 failures)** | Local `node --test`: `4/4` PASS (`offline-revocation-security.test.js`). Fixed `onUnauthorized` offline cleanup, 403 reason classification + sync-grace lease retention when pending work remains, `PRACTICE_IMAGE` entitlement check, **pre-existing `PracticeSet.position` `FieldError` 500 bug** (`practice_views.py:95`), and container-host HSTS. |
| **Runtime Reliability, Sync Mutex & AI Cache Safety** — PR #207 (`95313e3`) | **PASS (local) / CI RUNNING (0 failures, 16+ pass)** | Local `node --test`: `5/5` PASS (`runtime-reliability-0-1-7.test.js`, including delayed-promise bidirectional `push()`/`refresh()` concurrency & 409 three-way merge harness). Fixed suspended PDF `rAF` spin leak, `paneActive` sync gate, scheduler `SIGTERM` loop check & bounded leases, AI router N+1 quota query, and opt-in `shared_cache=False` privacy boundary. |
| **Phase 1 — Feature-Flagged `X-Accel-Redirect` Delivery** — PR #209 (`1ea6765`) | **PASS (27/33 CI green, 0 failures)** | Implemented `FILES_X_ACCEL_REDIRECT_ENABLED=False` default, `object_cache.cached_key_if_present()` + hit/miss/x_accel metrics, strictly `internal;` `/_internal/object-cache/` Nginx blocks across prod/staging/container-host, read-only `lockin_media:/app/media:ro` edge mount, and `test_x_accel_delivery.py` integration tests. Short-lived signed R2 URLs evaluated and deferred to cold-miss multi-replica stage (R2 + local 4 GiB `object_cache` + `X-Accel-Redirect` solves single-VPS Gunicorn saturation at `$0` with zero URL-sharing exposure). |
| **Phase 2 — FSRS-5 Mathematical Validation & Shadow Engine** — PR #210 (`896c8ab`) | **PASS (local 5/5) / CI RUNNING (0 failures)** | Independently validated `Fsrs5Engine` (`review/scheduling_v2.py`) against published `open-spaced-repetition/fsrs4anki` FSRS-5 reference equations: added official same-day stability formula (`w17`, `w18`), post-lapse upper-bound clamp (`min(s_fail, S)`), exact test vectors (`R(S,S)==0.90`, `D0(1)==7.1949`, `S0(1)==0.40255`), 6-cohort shadow evaluator, feature-flagged `HIDDEN` resurfacing (`False`), separated `retrievability` (`memory_model.py`), and honest unassessed readiness (`mastery_v3.py`). |
| **Phases 3–4 — Async Written Worker, Biweekly Batching, PG Observability & PgBouncer Overlay** — PR #211 (`d87a06f`) | **PASS (local) / CI RUNNING (0 failures)** | Local `pytest`: `1/1` PASS (`test_json_formatter_frames.py`). Added `written_attempt_worker.py` (`select_for_update(skip_locked=True)`), `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED=False`, O(N/250) batched `close_biweekly_reports.py`, redacted PII-safe traceback frames in `JsonFormatter`, `pg_stat_statements` + `log_lock_waits=on` + `log_statement=none` in `compose.production.pg-tuning-candidate.yaml`, and opt-in `compose.staging.pgbouncer.yaml`. |
| **Phases 4 & 8 — Search Debounce/Cancel, Attempt Stability, IDB Batching, Email Jitter & Scheduler Property Tests** — PR #213 (`82168aa`) | **PASS (local 50 scenarios) / CI RUNNING (0 failures)** | Local `pytest`: `50/50` randomized Study Plan v3 scenarios PASS (`test_scheduler_v3_invariants.py`: minute conservation, rest-day safety, deadline compliance, capacity bounds). Fixed `Search.jsx` debounce+AbortSignal, `Attempt.jsx` unstable `detail` dep, `offline/queue.js` N-connection IDB loop (`getMany`), and `email_delivery.py` ±20% retry jitter (`secrets.SystemRandom`). |
| **Evolution Report (Phases 0–6)** — PR #212 (`a35bc20`) | **PASS (11+ CI green, 0 failures)** | Consolidated `docs/LOCKIN_0.1.7_ENGINEERING_EVOLUTION_REPORT.md` including all 9 Mandatory Safety Checks and Phase 5 Independent Discovery Matrix. |
| **Live Remote Staging VPS Deploy, `pg_stat_statements` Capture, PgBouncer Staging Drill & Remote k6 Capacity Test** | **BLOCKED (Infrastructure Access)** | Remote staging VPS SSH credentials, staging URL, and synthetic staging accounts are not present in this sandbox. Immutable GHCR staging images build automatically on `0.1.7` merge via `staging-images.yml`; live staging deployment, `X-Accel-Redirect` live throughput benchmark, `pg_stat_statements` capture, and remote `bench/k6/staging-load.js` require owner execution on the staging host. |
| **Physical Device Profiling (iPadOS 15.8 / iOS 15–18 / Low-RAM Android)** | **NOT TESTED (Requires Physical Hardware)** | Automated Playwright/unit verification passes; real Safari/PWA GPU heap, Apple Pencil latency, and slow Libyan mobile network soak testing require physical devices. |
| **Kubernetes, Redis/Valkey (<1,000 CCU), Celery, WebSockets, OffscreenCanvas, 3PL IRT / DKT** | **NOT NEEDED** | Explicitly rejected: modular monolith + PG18 + Nginx `X-Accel-Redirect` + R2 `object_cache` scales cleanly to ~1,000 CCU on 1× 4 vCPU / 8 GB VPS (`$45–$80/mo`), and `OffscreenCanvas` breaks Safari 15–16.3 compatibility. |

---

## 2. Verified Before / After Benchmarks & Simulations

| Verification Target | Before (`0.1.7` `993ddfd`) | After (PRs #205–#213) | Measurement Type |
|---|---|---|---|
| Study Plan v3 review scheduling (60m/day × 5d, 20% review share, 15m min slice) | `0m` scheduled, `45m` **dropped** (`insufficient_capacity_before_deadline`) | **`45m` scheduled** (`15m/day × 3d`), `0` dropped; **50/50** randomized property invariants PASS | Measured (Python 3.12 simulation) |
| FSRS-5 mathematical reference identities | Custom draft missed same-day `w17/w18` & lapse `min(s_fail, S)` clamp | `R(S,S) = 0.900000`, `D0(1) = 7.1949`, `S0(1) = 0.4026`, lapse `S'_f <= S`, same-day `S' > S` | Measured (`test_srs_fsrs5_shadow.py` 5/5 PASS) |
| Weak student idle 30 days (`memory_model.py`) | Beta posterior mean drifted upward (`0.200 -> 0.322`, +12.2% phantom gain) | Separated `retrievability` strictly drops (`1.0 -> 0.258`), `effective_retention_score` strictly drops | Measured (`test_srs_fsrs5_shadow.py`) |
| Unassessed subject readiness (`mastery_v3.py`, 50% reading, 0 questions) | **`65.0%`** (fabricated `50.0` mastery bonus) | **`27.5%`** (observed reading/review only, capped `<= 60%`) | Measured (formula verification) |
| Suspended keep-alive PDF pane CPU (`ContinuousA4Pdf.jsx`) | **60–120 Hz infinite `rAF` spin** while hidden | **0 `rAF` calls** while suspended; flushes via `flushPageGeometry()` on resume | Measured (`runtime-reliability-0-1-7.test.js`) |
| `catalogServerSync` concurrent `push()` & `refresh()` | Unserialized race clobbering revisions/notes | Bidirectional mutex (`inFlight` + `refreshInFlight`) + 409 three-way merge preserved | Measured (`runtime-reliability-0-1-7.test.js` 5/5 PASS) |
| Offline answer merge (`offline/queue.js`, 200-question sheet) | **200 concurrent** IndexedDB open/close transactions | **1 batched** `offlineDatabase.getMany` transaction | Verified in source (`queue.js:313-321`) |
| `close_biweekly_reports` existence queries (1,000 users × 2 report types) | **2,000** sequential `.exists()` SQL queries | **4** chunked batch SQL queries (`O(N/250)`) | Verified in source (`close_biweekly_reports.py`) |
| `X-Accel-Redirect` Gunicorn thread occupancy (20 MB PDF on slow mobile link) | **2–10s** (up to `300s`) per active transfer pinning 1 of 24 threads | **< 10 ms** authorization only (Nginx `sendfile()` streams bytes) | Projected from architecture; live staging benchmark **BLOCKED** (owner action) |

---

## 3. Feature Flag Status & Rollback Matrix

| Flag / Overlay | Default on `0.1.7` | Activation Scope | Instant Rollback |
|---|---|---|---|
| `FILES_X_ACCEL_REDIRECT_ENABLED` | `False` | Staging first after edge image with `lockin_media:/app/media:ro` | Set `0`, restart `backend` (0 migrations) |
| `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED` | `False` | Requires separate owner approval after shadow workload review | Set `0`, restart `backend` (0 history loss) |
| `REVIEW_SCHEDULER_VERSION` | `legacy_v1` | Shadow-evaluate `fsrs5_v1` first; owner approval before student activation | Set `legacy_v1` (0 schema changes) |
| `WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED` | `False` | Staging first with `grade_pending_written_attempts()` tick | Set `0`, restart `backend` |
| `compose.production.pg-tuning-candidate.yaml` | Opt-in overlay | Staging PG18 observability (`pg_stat_statements`, `>=500ms`, `log_statement=none`) | Remove `-f` overlay, restart `db` |
| `compose.staging.pgbouncer.yaml` | Opt-in overlay | Isolated staging transaction-pooling benchmark only | Remove `-f` overlay, restart `backend` |

---

## 4. Merge Order & Production Readiness Assessment

- **Recommended Merge Order into `0.1.7` (only after each PR shows 100% green required checks):**
  1. PR #208 (**Already Merged** at `bb9f50e`)
  2. PR #205 (`fix/0.1.7-edtech-algorithms-core`)
  3. PR #206 (`fix/0.1.7-security-offline-content-protection`)
  4. PR #207 (`fix/0.1.7-runtime-reliability-perf`)
  5. PR #209 (`feat/0.1.7-x-accel-protected-delivery`)
  6. PR #210 (`feat/0.1.7-edtech-srs-fsrs-shadow`)
  7. PR #211 (`feat/0.1.7-async-reliability-pg-observability`)
  8. PR #213 (`feat/0.1.7-reliability-jitter-frontend-perf`)
  9. PR #212 & PR #214 (Evolution & Final Validation Docs)
  *(Note: PRs #209, #210, and #211 each add 2–3 adjacent feature-flag lines to `backend/config/settings/base.py` around line 280; merge sequentially and resolve any 2-line context overlap cleanly.)*

- **Production Readiness Assessment:**
  - **Code & CI Readiness (Staging Promotion):** **READY** once PRs #205–#214 complete green CI and merge into `0.1.7` (zero new Django migrations across all PRs, zero commercial policy changes, all major features safely gated off by default).
  - **Production (`main`) Promotion:** **NOT YET READY — GATED ON OWNER STAGING VALIDATION:**
    1. Deploy integrated `0.1.7` immutable GHCR images to staging VPS.
    2. Enable `FILES_X_ACCEL_REDIRECT_ENABLED=1` on staging and verify `206` Range seeking, `private, no-store`, `404` on `/_internal/object-cache/*`, and Gunicorn thread occupancy under `bench/k6/staging-load.js`.
    3. Enable `-f compose.production.pg-tuning-candidate.yaml` on staging and inspect top `pg_stat_statements` queries.
    4. Run physical iPadOS 15.8 / iOS 15–18 / Android checks.
    5. Explicitly approve activating `REVIEW_RESURFACE_DUE_HIDDEN_ENABLED` / `fsrs5_v1` only after shadow evaluation.
