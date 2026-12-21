# Lock-in 0.1.7 — Improvements & Minor Features

**Branch:** `0.1.7`  
**Base:** `main`  
**Status:** In development  
**Previous branch:** `release/0.1.7` (merged into `main`; changes inherited)

## Release objective

Version 0.1.7 is an incremental release focused on improving the existing Lock-in experience, fixing issues, and introducing small, useful features without major architectural changes.

## Scope

- Improve existing features, usability, and accessibility.
- Fix bugs and regressions from previous releases.
- Refine responsive layouts for mobile, tablet, desktop, and PWA.
- Improve performance, reliability, and resource efficiency.
- Introduce small, clearly scoped features that benefit students or administrators.
- Preserve compatibility with existing user data, subscriptions, content, and study progress.

## Out of scope

- Major platform redesigns or architectural rewrites.
- Large new systems that require a dedicated release.
- Breaking changes without explicit approval.

## Development workflow

- Keep changes focused, reviewable, and documented.
- Add or update regression tests where appropriate.
- Validate frontend, backend, and affected workflows in staging.
- Do not merge into `main` or deploy to production without owner approval.

## Proposed implementation backlog (21 December 2026)

Source: owner-provided audit of main at `1352894`. The new branch inherits later fixes through main; revalidate every finding against this branch before editing. Counts, line numbers, severity and PR mergeability from the audit are hypotheses until confirmed. Do not treat a missing permission declaration alone as proof of an exploitable vulnerability.

### Package 1 — P1: authorization and critical reliability (start here)

- [ ] Audit every mounted intelligence endpoint (views, p2_views, ai_views), object ownership, cohort/tenant isolation and administrative capabilities. Use the existing entitlement and HasOperationalCapability mechanisms where applicable; preserve intentionally free endpoints and the current free-access policy, including Medicine cohorts 60/61. Do not add a blanket paid gate without mapping each endpoint. Test anonymous, free, paid, expired, cross-user and operator roles.
- [ ] Review sensitive exception handling in wallet2/libyana_autopay.py and study_plans/analysis_v3.py; add privacy-safe structured diagnostics and narrow exceptions where safe. Never log card codes, credentials, tokens or personal data. Preserve financial idempotency, balances and existing behavior.
- [ ] Verify intelligence scheduler health in staging validation and audit the google_ai_gateway / google_ai_starmo system configuration keys against the actual runtime configuration. Add only missing, supported entries and protect secrets.
- [ ] Review current security dependency alerts and Dependabot failures; prioritize confirmed security fixes with targeted compatibility tests.

### Package 2 — P1/P2: student experience and admin polish

- [ ] Verify and complete missing .a3-* styling for AIManagementAdmin, KnowledgeGraphAdmin, ContentQualityAdmin and DecisionEngineAdmin, using shared tokens, responsive layout and RTL.
- [ ] Complete missing .lm-* styles in PersonalBundleView; add authorized, valid navigation for supported bundle item types, with safe fallbacks for unavailable content.
- [ ] Replace language detection via document.documentElement.dir in affected React views with reactive useI18n where appropriate; preserve layout direction semantics and test live language switching.
- [ ] Respect the selected Starmo/Starsea character in AssistantDrawer; review adding /memory to primary navigation with mobile and tablet layout checks and applicable access policy. Navigation change requires owner approval.
- [ ] Audit unregistered intelligence models; register only operationally useful models with role-appropriate access, read-only controls for sensitive/audit/financial data and no secret exposure.
- [ ] Triage silent frontend catches in PDF/Focus, wallet/payment and PWA sync first; distinguish intentional best-effort behavior from user-impacting failures and introduce safe diagnostics and recovery.

### Package 3 — P2/P3: pending PRs and maintenance

| PR | Proposed treatment |
| --- | --- |
| #169 | Recheck current diff, base and CI; consider isolated recovery-trigger improvement. |
| #173 | Separate financial review and fix failing checks; no automatic credit/spend/withdrawal against unverified cards. Preserve reconciliation, risk controls, audit and owner approval. |
| #140 | Verify current pinned Django version and dependency compatibility; close only if confirmed redundant and approved. |
| #139 | Review security relevance and compatibility of bench dependency; rerun targeted checks if applicable. |
| #163 | Separate review of surplus accounting, reconciliation and conflicts; do not merge as part of routine polish. |
| #121 | Audit existing implementation before selectively porting useful PWA resilience changes; no wholesale merge. |

- [ ] Reduce giant files only as part of narrowly scoped fixes; no broad rewrite. Review splitting localization only if tests and bundle measurements support it.
- [ ] Inventory historical root reports and links; propose archival to docs/archive or docs/reports; move only with owner approval and preserve references.
- [ ] Address drf-spectacular/OpenAPI warnings incrementally with explicit serializers/schema annotations and schema regression tests.

### Acceptance criteria for all packages

- Each package uses focused PRs targeting `0.1.7`, with reproducible evidence and regression coverage, not direct changes to main.
- Run relevant lint, type checks, backend/frontend tests, migrations checks and builds; run complete production-quality-gate and secret-scan before promotion.
- Validate on staging (mobile, iPad, desktop, PWA, Arabic/English, subscription/payment journeys, and affected admin roles).
- Preserve existing production data, entitlement behavior, accounting and performance; no new service or resource-heavy feature without approval.
- Owner approval is required before production release. Live smoke checks after an approved deployment are mandatory.

## Release checklist

- [ ] Confirm and prioritize planned improvements.
- [ ] Implement and test approved small features.
- [ ] Resolve targeted bugs and regressions.
- [ ] Run relevant CI and regression tests.
- [ ] Validate in staging.
- [ ] Prepare release notes and obtain owner approval.

## Change log

Record approved changes here as development progresses.

| Change | Category | Status |
| --- | --- | --- |
| Release scope and development plan | Documentation | Completed |
| Platform-wide subscription availability, academic-term transitions, and checkout parity (#174) | Bug fixes | Inherited from main |
| Authentication, Google OAuth, email delivery, and session reliability (#175) | Bug fixes | Inherited from main |
| Previous release promotion (#176) | Release | Merged into main |

> The backlog is proposed, not implemented. Individual findings must be verified on the current branch before changes; deferred and approval-gated items must not be treated as release blockers without review.
