# Resume verification

## Active Reading checkpoint batch

Based on `0c05bf57`. The normal Focus reader offers a checkpoint on explicit request. The existing learner preference controls whether reviewed page cards are loaded. The reader discards mismatched source versions, keeps explanations hidden until requested, and records no assessed results. The grade and progress models remain under their existing activity owners.

The mocked real reader test passed in Chromium and WebKit. The affected PostgreSQL preference/expiry test and 72 Focus unit tests passed. The public knowledge generator accepted the refreshed Focus source evidence.

## Personal artifact ownership batch

Based on `406918e8`. Migration `intelligence.0007_aigeneratedartifact_owner` adds a nullable owner link. Existing rows are left unassigned. Newly generated drafts record an owner and recheck the memory epoch and source version before saving. Owners can remove their own artifact without a subscription. Owned records participate in personal export, reset, erasure, and suppression replay. Unassigned personal records cannot newly reach published status.

Three targeted PostgreSQL 18.4 tests passed for generation, deletion/reset and suppression replay. The expanded export isolation test passed on rerun. Model discovery and generation tests use provider mocks.

```sh
python -m pytest apps/intelligence/tests/test_google_ai_integration.py apps/intelligence/tests/test_p1_final_hardening.py --no-cov -q -k 'personal_artifact or unified_gateway_operations or automatic_external_suppression'
python manage.py makemigrations --check --dry-run
```

## Companion mapping batch

Based on `7736acc0`. The admin mapping report counts only published cards on the current edition source and matches anchors by card ID and source version. Page-based suggestions skip superseded page sources. Current question versions are filtered before applying the scan limit. Two PostgreSQL 18.4 mapping tests passed.

```sh
python -m pytest apps/intelligence/tests/test_p1_final_hardening.py --no-cov -q -k 'companion_coverage or wp02_bulk'
```

## Exam urgency batch

Based on `a62f8344`. Active scoped exams use the nearest deadline for an approved, visible concept mapping. The account-wide legacy fallback applies only when there are no upcoming scoped deadlines. Local PostgreSQL 18.4 reported two passes with five deselected, including the existing preventive-review scenario.

```sh
python -m pytest apps/intelligence/tests/test_p2_decision_engine_scenarios.py --no-cov -q -k 'exam_urgency or scenarios_07_to_13'
```

## Earlier release verification

Local checks ran on Windows with PostgreSQL 18.4 and synthetic accounts. The release branch includes the concurrent Study Plan changes through `ca9f0088`. The Google discovery change is `20d12f35`.

| Check | Result |
|---|---|
| Frontend release runner at `ca9f0088` | 1,051 passed, including the real Vite HTTP check for `/about/`. |
| Frontend builds at `ca9f0088` | Production and separate E2E fixture builds passed. |
| Intelligence and Study Plan regression at `82cee716` | 238 passed on local PostgreSQL 18.4. |
| Admin workspace and queue checks at `bb948cc9` | Combined Chromium run reported 184 passing and six focus failures. All six passed in the targeted rerun after the queue checks waited for startup to release focus. |
| Google gateway regression at `20d12f35` | Six passed on local PostgreSQL 18.4. Provider responses are mocked. |
| Backfill regressions at `9babf1c3` | Two passed on a separate synthetic PostgreSQL 18.4 schema. The tests cover late Focus completion and contention between independent sessions. |
| Question search focus at `40baf850` | One case passed in each of Chromium and WebKit. The original focus, animation and result count assertions remain in place. |
| WebKit API fixture rerun | All 17 Questions, Study Plan and checkout cases passed with service workers blocked for their mocked routes. Commit `236210e9` limits this setting to those three test files. |
| Targeted browser matrix at `236210e9` | 78 passed across Chromium and WebKit with the updated test settings. |
| Django migration drift | `manage.py makemigrations --check --dry-run` reported no changes. |
| Full Django regression | The coverage-enabled run used a reused PostgreSQL database. It showed missing migration seed data and stalled after printing 83% progress. The run was stopped. The first failing signup case passed on a new database with all migrations applied. A full fresh-database run with coverage is still required. |

The initial broad browser run was interrupted and the first two-browser attempt used Vite development without the dedicated PDF fixture server. The next run recorded 65 passes and 13 failures on the fixture build. The final rerun passed all 78 after the search focus and WebKit fixture fixes. Remote Staging activation, live provider use and production-equivalent performance remain unverified. No Linux Docker runtime was available on the test host.

## Reproduce

From `backend`, with the isolated PostgreSQL settings described in the [replay instructions](README.md):

```sh
python -m pytest apps/intelligence/tests apps/study_plans/tests --no-cov
python -m pytest apps/intelligence/tests/test_google_ai_integration.py --no-cov
python -m pytest apps/intelligence/tests/test_p1_final_hardening.py -k 'focus_session_completed_after_the_checkpoint or busy_source_preserves_cursor' --no-cov --no-migrations
python -m pytest
```

From `frontend`, with Chromium and WebKit installed:

```sh
node scripts/run-release-tests.mjs
node node_modules/vite/bin/vite.js build
node scripts/build-e2e.mjs
node node_modules/@playwright/test/cli.js test e2e/admin-workspace.spec.js e2e/admin-queues.spec.js --workers=2
```

Run the browser suite against the fixture build using the repository Playwright server. The fixture build is for tests only. With the standard Playwright config, `PLAYWRIGHT_WEBKIT=1` selects the configured WebKit Focus and navigation projects.

The 78-case run used this temporary `frontend/playwright.readiness.config.mjs` and `node node_modules/@playwright/test/cli.js test --config=playwright.readiness.config.mjs --workers=2`:

```js
import base from "./playwright.config.js";
const testMatch = [
  "public-search", "questions-sheet-practice", "subscription-guided",
  "pdf-split-visual", "pdf-range-requests", "account-security",
  "study-plan-v3", "intelligence-*"
].map(name => "**/" + name + ".spec.js");
export default {
  ...base,
  projects: ["chromium", "webkit"].map(browserName => ({
    name: browserName,
    testMatch,
    use: { browserName }
  }))
};
```
