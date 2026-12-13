# Lock-in MVP — Prioritized Quick Fixes (Awaiting Owner Approval)

- **Branch:** `0.1.6` (Baseline `e6634cf`)
- **Rule:** **ZERO application code modified yet.** Apply ONLY the fixes explicitly approved by the project owner, followed immediately by targeted regression tests.

---

## Priority Tier 1 — Mandatory Launch Blockers (MUST Fix Before Tonight's Deploy)

### `QF-01` — Block Post-Expiry Study Plan Mutation on `PlanPatchRollback` (`SP-0015` Live FAIL)
- **Problem:** Expired subscribers receive `403` on `/recommendations`, `/starmo/action`, and `POST /plan-patches`, **but `POST /api/v1/intelligence/plan-patches/<id>/rollback` returns `200` and mutates Study Plan tasks** because `_require_premium(user)` was omitted.
- **Affected Files:** `backend/apps/intelligence/p2_views.py` (`StudentPlanPatchRollbackView`, lines 479–485).
- **Checklist IDs:** `SP-0015`, `LI-0262`, `LI-0438`, `LI-0474`.
- **Proposed Solution:** Add `_require_premium(user)` at the start of `StudentPlanPatchRollbackView.post()` (preserving `/memory`, `/memory/export`, `/memory/reset` as post-expiry D20 privacy rights).
- **Estimated Complexity:** `Trivial` (~2 lines, 5 min).
- **Dependencies:** None.
- **Required Regression Tests:** Re-run `SP-0015` test confirming `403` for expired user and `200` for active premium owner + `404` for non-owner.

### `QF-02` — Fix Malformed API Inputs Returning HTTP 500 Instead of HTTP 400 (`SP-0361`)
- **Problem:** Passing malformed UUIDs, non-integer limits, or missing required JSON keys raises unhandled `ValueError`/`KeyError` (HTTP `500`) on `V3PoolView`, `V3ReplanView`, `StudentRecommendationRespondView`, and `StudentPlanPatchListCreateView`.
- **Affected Files:** `backend/apps/study_plans/views_v3.py`, `backend/apps/intelligence/p2_views.py`.
- **Checklist IDs:** `SP-0361`, `LI-0188`, `LI-0293`.
- **Proposed Solution:** Add small shared `_parse_uuid()` / `_parse_int()` helpers returning DRF `ValidationError` (HTTP `400`) on malformed inputs across student-facing MVP endpoints.
- **Estimated Complexity:** `Low` (~35 lines, 20 min).
- **Dependencies:** None.
- **Required Regression Tests:** Targeted API tests passing `"not-a-uuid"`, `"abc"`, and `{}` to all 4 endpoints asserting HTTP `400` and zero `500`s.

### `QF-06` — Mount `lockin_media:/app/media` on `operations-scheduler` in `compose.production.yaml`
- **Problem:** In `compose.production.yaml`, `operations-scheduler` inherits `read_only: true` (`L168`) and does **NOT** mount `lockin_media:/app/media` (unlike `backend:L362`). Consequently: (1) Admin flag toggles & Emergency Kill Switches written to `/app/media/_runtime_state/intelligence_flags.epoch` never invalidate the scheduler's cache, and (2) `intelligence_suppression_sync` (`--reconcile-auto --fail-closed`, every 60s) cannot read the ledger written by `backend` and fails with `EROFS` on lock/write.
- **Affected Files:** `compose.production.yaml` (`operations-scheduler` service, lines 366–403).
- **Checklist IDs:** `LI-0006`, `LI-0423`, `LI-0425`, `LI-0452`, `LI-0457`, `SP-0191`, `SP-0215`, `SP-0279`.
- **Proposed Solution:** Add `volumes: ["lockin_media:/app/media"]` to `operations-scheduler` in `compose.production.yaml` (matching `backend`).
- **Estimated Complexity:** `Trivial` (~2 lines, 5 min).
- **Dependencies:** None.
- **Required Regression Tests:** `docker compose -f compose.production.yaml config` validation + Staging check confirming `backend` flag toggle bumps `/app/media/_runtime_state/intelligence_flags.epoch` visible inside `operations-scheduler`, and `intelligence_suppression_sync` exits `0`.

---

## Priority Tier 2 — High-Value MVP Polish & Safety Quick Fixes (Strongly Recommended Tonight)

### `QF-03` — Replace Hardcoded Questions-Only Prefix in `ProtectedRoute.jsx` (`SP-0003`)
- **Problem:** `ProtectedRoute.jsx:152` checks `plan_code.startsWith("tripoli_y2_questions_")` instead of entitlement flags, risking wrong UX gating for any new questions-only plan code.
- **Affected Files:** `frontend/src/components/auth/ProtectedRoute.jsx` (line 152).
- **Checklist IDs:** `SP-0003`, `LI-0009`.
- **Proposed Solution:** Detect questions-only via server entitlements (`hasQuestionsAccess && !hasContentPremium`) rather than hardcoded plan-code prefix.
- **Estimated Complexity:** `Trivial` (~5 lines, 10 min).
- **Dependencies:** None.
- **Required Regression Tests:** `frontend/tests/subscription-flow.test.js` + `SP-0003` unit test with non-Tripoli questions-only plan code.

### `QF-04` — Forward `examNotice` and `onRetryExams` to `<StudyPlanV3>` (`SP-0366`)
- **Problem:** When `GET /study-plan/v2/exams` fails with `500`, `StudyPlanEntry.jsx:79` drops `examNotice` and `onRetryExams`, causing Study Plan V3 wizard to silently show an empty exam list with no retry button.
- **Affected Files:** `frontend/src/studyPlan/StudyPlanEntry.jsx` (line 79), `frontend/src/studyPlan/v3/StudyPlanV3.jsx`.
- **Checklist IDs:** `SP-0366`, `SP-0011`.
- **Proposed Solution:** Pass `examNotice` and `onRetryExams` props to `<StudyPlanV3>` and render a compact bilingual `role="alert"` retry banner when `examNotice` is non-empty.
- **Estimated Complexity:** `Low` (~18 lines, 15 min).
- **Dependencies:** None.
- **Required Regression Tests:** `frontend/tests/study-plan-v3.test.js` + mocked `500` on `/v2/exams`.

### `QF-05` — Declare `STUDY_PLAN_V3_ENABLED` & `STUDY_PLAN_V3_USER_IDS` in `base.py` & `compose.production.yaml` (`SP-0008`)
- **Problem:** `STUDY_PLAN_V3_ENABLED` and `STUDY_PLAN_V3_USER_IDS` are only declared in `staging.py`, missing from `base.py` and `compose.production.yaml`, making production pilot/rollout env overrides silently ignored.
- **Affected Files:** `backend/config/settings/base.py`, `compose.production.yaml`.
- **Checklist IDs:** `SP-0008`.
- **Proposed Solution:** Declare `STUDY_PLAN_V3_ENABLED = env_bool("STUDY_PLAN_V3_ENABLED", False)` and `STUDY_PLAN_V3_USER_IDS = env_list("STUDY_PLAN_V3_USER_IDS")` in `base.py` and pass through in `compose.production.yaml` defaulting to `false` / empty.
- **Estimated Complexity:** `Trivial` (~6 lines, 5 min).
- **Dependencies:** None.
- **Required Regression Tests:** `SP-0008` rollout precedence test under `config.settings.production` defaults.

### `QF-07` — Block Legacy V1/V2 Item Endpoints from Mutating V3-Owned Tasks (`SP-0374`)
- **Problem:** Legacy `PATCH/DELETE /study-plan/items/<id>` can mutate tasks created by Study Plan V3 (`in_progress`/`deferred`/`paused`), risking schedule corruption if an old client/tab calls legacy endpoints.
- **Affected Files:** `backend/apps/study_plans/views.py`.
- **Checklist IDs:** `SP-0374`.
- **Proposed Solution:** Reject legacy `PATCH/DELETE` with HTTP `409` (`v3_managed_task`) whenever the target item belongs to a V3 plan or `is_v3_enabled_for_user(request.user)` is `True`.
- **Estimated Complexity:** `Low` (~10 lines, 10 min).
- **Dependencies:** None.
- **Required Regression Tests:** Attempt legacy `PATCH`/`DELETE` on a V3-scheduled item → assert HTTP `409` and unchanged DB row.

### `QF-08` — Fix Active Study Target-Type Mismatch (`active_study_question` → `active_study_key`)
- **Problem:** `backend/apps/intelligence/backfill.py:220` (and live projection mapping if mismatched) uses `target_type="active_study_question"`, while `ContentAnchor.TargetType.ACTIVE_STUDY_KEY` is `"active_study_key"` (`knowledge/models.py:446`), causing Active Study answers to miss concept anchors.
- **Affected Files:** `backend/apps/intelligence/backfill.py` (line 220) + verify `outbox.py` target-type normalization.
- **Checklist IDs:** `LI-0092`, `LI-0380`.
- **Proposed Solution:** Align emitted/projected target type to `ContentAnchor.TargetType.ACTIVE_STUDY_KEY` (`"active_study_key"`) with backward-compatible lookup alias in `outbox.py`.
- **Estimated Complexity:** `Low` (~8 lines, 15 min).
- **Dependencies:** None.
- **Required Regression Tests:** Emit `active_study_answered` on an anchored Active Study key → run `process_intelligence_outbox` → verify `LearningEvidence` & `LearnerConceptState` update.

---

## Priority Tier 3 — Optional Tonight (Only If Time Permits After Tier 1 & 2)

### `QF-09` — Fix Review Bank Exam-Proximity Sorting for V3 Students (`SP-0171`)
- **Problem:** `review_priorities.py:20-24` checks only `STUDY_PLAN_V2_ENABLED`, ignoring `is_v3_enabled_for_user()`.
- **Affected Files:** `backend/apps/study_plans/review_priorities.py`.
- **Checklist IDs:** `SP-0171`.
- **Proposed Solution:** Include `or is_v3_enabled_for_user(user)` in the eligibility check (~3 lines, 10 min).

### `QF-10` — Fix Snoozed Recommendation Resurfacing (`LI-0186`, `LI-0310`)
- **Problem:** `Intervention(status=SNOOZED)` stays snoozed forever after `snoozed_until` passes because `starmo.py:293` and `StudentRecommendationsView` filter `PROPOSED` only while the partial unique index blocks creating a new one.
- **Affected Files:** `backend/apps/intelligence/p2_views.py`, `backend/apps/intelligence/starmo.py`, `backend/apps/intelligence/decision_engine.py`.
- **Checklist IDs:** `LI-0186`, `LI-0310`.
- **Proposed Solution:** Auto-reopen expired `SNOOZED` (`snoozed_until <= now`) to `PROPOSED` in `evaluate_concept_for_user()` and `GET /recommendations` (~12 lines, 15 min).
