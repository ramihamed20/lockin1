# Lock-in Public Feature Inventory (A10)

Last verified: 2026-11-28  
Reference SHA: `ca4bf951404c19fd32b6e2df127198d8af1865da`  
Machine-readable authority: [`backend/apps/public_site/feature_registry.json`](../backend/apps/public_site/feature_registry.json)

The registry records repository evidence. Staging and production verification require a separate environment record. Public guide eligibility is a content decision. Each tool still follows its account, entitlement and content availability rules.

## Visibility Contract

Every public tool route under `/study-tools/<slug>/` and `/en/study-tools/<slug>/` is gated programmatically by `feature_registry.json`:

- `public_indexable: true` (`verified-in-code` or `conditional`): eligible for HTTP 200 rendering, public navigation, `hreflang`, and `/sitemap.xml` (unless explicitly withdrawn by an administrator via `PublicPage.visible = False`).
- `public_indexable: false` (`coming-soon`, `unverified`, or `retired`):
  - Returns HTTP `404` with `X-Robots-Tag: noindex, nofollow, noarchive` on public requests, even if a `PublicPage` database row exists with `visible=True`.
  - Excluded from navigation (`primary`, `footer`, `tools`, `related`, `breadcrumbs`), `hreflang`, and `/sitemap.xml`.
  - Disallowed in `robots.txt`.
  - Cannot be published through `PATCH /api/v1/operations/admin/public-site/<lang>/<key>` (`action="publish"` returns HTTP `400`), while operator `preview` remains accessible with `noindex` and `Cache-Control: private, no-store`.

## Feature Status Matrix

| Page Key | Public Route (AR / EN) | Status | Indexable | Code Evidence | Gate / Disclosure |
|---|---|---|---|---|---|
| `tool-active` | `/study-tools/active/` · `/en/study-tools/active/` | `verified-in-code` | Yes | `backend/apps/focus/active_study.py`, `frontend/src/pages/CatalogFocusWorkspace.jsx` | Sheet question bank + entitlement |
| `tool-customize` | `/study-tools/customize/` · `/en/study-tools/customize/` | `verified-in-code` | Yes | `frontend/src/components/shared/ActiveStudyCustomization.jsx` | `availability.customization_available` |
| `tool-pomodoro` | `/study-tools/pomodoro/` · `/en/study-tools/pomodoro/` | `verified-in-code` | Yes | `frontend/src/lib/pomodoroStudy.js`, `frontend/src/components/shared/PomodoroStudy.jsx` | Presets 25/5, 45/10, 50/10; max 40 questions |
| `tool-questions` | `/study-tools/questions/` · `/en/study-tools/questions/` | `verified-in-code` | Yes | `backend/apps/questions/models.py`, `frontend/src/pages/Questions.jsx` | Cohort + published question sources |
| `tool-review` | `/study-tools/review/` · `/en/study-tools/review/` | `verified-in-code` | Yes | `backend/apps/review/models.py`, `frontend/src/pages/Review.jsx` | Daily Review + Weekly Recall |
| `tool-xp` | `/study-tools/xp/` · `/en/study-tools/xp/` | `verified-in-code` | Yes | `backend/apps/achievements/models.py`, `frontend/src/pages/Progress.jsx` | Qualifying server-recorded activities |
| `tool-reader` | `/study-tools/reader/` · `/en/study-tools/reader/` | `verified-in-code` | Yes | `backend/apps/focus/models.py`, `frontend/src/pages/CatalogFocusWorkspace.jsx` | File permissions + available editions |
| `tool-split` | `/study-tools/split/` · `/en/study-tools/split/` | `verified-in-code` | Yes | `frontend/src/pages/CatalogFocusWorkspace.jsx` | Viewport + opened sheet permissions |
| `tool-translation` | `/study-tools/translation/` · `/en/study-tools/translation/` | `conditional` | Yes | `frontend/src/api/sheetTranslation.js` | Published sheet translation required |
| `tool-companion` | `/study-tools/companion/` · `/en/study-tools/companion/` | `conditional` | Yes | `frontend/src/workspace/assistance/StudyCompanion.jsx` | Published companion deck required |
| `tool-plan` | `/study-tools/plan/` · `/en/study-tools/plan/` | `verified-in-code` | Yes | `backend/apps/study_plans/models.py`, `frontend/src/studyPlan/StudyPlanEntry.jsx` | `featureAvailability.js: study-plan (available)` |
| `tool-challenges` | `/study-tools/challenges/` · `/en/study-tools/challenges/` | `verified-in-code` | Yes | `backend/apps/rankings/models.py`, `frontend/src/pages/Ranked.jsx` | `featureAvailability.js: rank (available)` (Rank Mode) |
| `tool-lock-in` | `/study-tools/lock-in/` · `/en/study-tools/lock-in/` | `coming-soon` | **No (Held)** | `frontend/src/lib/featureAvailability.js` | `lock-in` marked `coming-soon` |
| `tool-friends` | `/study-tools/friends/` · `/en/study-tools/friends/` | `coming-soon` | **No (Held)** | `frontend/src/lib/featureAvailability.js`, `frontend/playwright.config.js` | Deferred with Lock-in Mode |
| `tool-flashcards` | `/study-tools/flashcards/` · `/en/study-tools/flashcards/` | `unverified` | **No (Held)** | `frontend/src/lib/constants.js` | No live standalone flashcards route |
| `tool-ai` | `/study-tools/ai/` · `/en/study-tools/ai/` | `coming-soon` | **No (Held)** | `frontend/src/workspace/knowledge/model.js` | `STUDY_TOOLS_ENABLED=false`; `explain` coming soon |
| `tool-rescue` | `/study-tools/rescue/` · `/en/study-tools/rescue/` | `coming-soon` | **No (Held)** | `frontend/src/rescue/model.js` | `RESCUE_ENABLED` false by default |
