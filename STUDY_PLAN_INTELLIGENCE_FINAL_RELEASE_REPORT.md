# Study Plan & Intelligence Final Release Report (0.1.6)

## Verdict: NO-GO (NOT YET VERIFIED)
Fixes were implemented from two read-only audits, but the validation needed for a GO was not completed. The work was stopped at the owner's request.

## Fixes implemented (unverified by tests)
- Intelligence: user-scoped reading/companion idempotency keys (removes cross-user and mode-toggle 409); standardized `question:{id}` item keys; the 24h decay counts distinct events; snoozed interventions are hidden; `auto_bundle_id` is preserved; a terminal-status guard on intervention responses; backoff and drop for dirty-concept failures.
- Scheduler: per-job lease durations (P0).
- Written: defensive rubric access; `WrittenQuestion.clean()` rubric validation; grade finalized/corrected events; the answer event is emitted inside the transaction.
- XP: `rebuild_balance` locks the balance row.
- Study Plan V3: single-active-plan guard on update/resume; pause/resume validation; auto-resume and auto-expire in the replanner; dismissing overdue tasks; `replace_task` guards; paused items excluded from the calendar; exam/content change signals mark plans for replan; future-sheet inclusion for WrittenExam; batched analytics queries.
- Frontend: action double-click guard, focus-refresh cooldown, per-user plan remount, pause hidden for completed plans.
- Reverted: the anchor re-verification hook on republish (it was partial and unvalidated).

## Verification status
- Backend pytest: NOT run. Frontend build and tests: not confirmed. Expanded live PostgreSQL 18.4, Chromium/WebKit and concurrency validation: NOT completed.
- Local only; no Staging validation.

## Remaining / P3
- Beginning-mode cap in `scheduler_v3.py` is dead code.
- Signal lookups in `integrations_v3.py` are unexercised.
- Starmo live AI stays BLOCKED (approval gate off).
- Add regression tests for every fix above.
