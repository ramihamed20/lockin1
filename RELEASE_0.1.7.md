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

## Phase 2 — Lock-in Smart Study Workspace (Dashboard & Navigation)

- **Collapsible Desktop Sidebar (`244px` ⇄ `88px`) & Direct Active Subjects:** Desktop (`≥ 1200px`) opens with a clean labelled sidebar (persisted collapse preference) including a 1-click **Active Subjects** list powered by the shared `useCatalogMaterials` summary cache (zero extra API calls). iPad (`640px–1199px`) uses the compact rail, and iPhone (`< 640px`) uses the 4+1 bottom bar.
- **Deduplicated Navigation & Zero Duplicate Hamburgers:** Removed duplicate Topbar hamburger triggers on iPad and portrait phones (keeping landscape phone compatibility), promoted **Study Plan** (`/study-plan`) to primary navigation, and removed redundant Notifications/Settings entries from the rail.
- **Topbar 4-Theme Quick Picker & Compact Mobile Account Sheet:** Replaced the 2-state night/day toggle with an accessible 4-theme popover (`Night`, `Day`, `Dawn`, `Sunset`), converted the mobile full-height account sidepanel into a compact Bottom Sheet, and added 1-tap `AR ↔ EN` language switching plus Subscription/Wallet access inside the Account menu.
- **Smart Study Workspace Dashboard:** Priority next-action & resume hero (with secondary Daily Review CTA when due), compact 1-line contextual `Starmo` recommendation (`ContextualIntelligenceStrip` `limit={1}`), 1-click study tools strip (`Materials`, `Questions`, `Study Plan`, `Paper Workspace`), live offline-capable **Today's Study Plan** (`studyPlanV3Api.getToday`), **Due Review Queue**, **Real Subject Progress** bars, and `MyGroupCard` — all using existing Lock-in APIs with zero invented data and zero new recommendation engines.
- **Typography & RTL Polish:** Added self-hosted `LockinArabic` Sans Serif to `tokens.css` (0 bytes bundle increase) and mirrored the Notifications popover "View all" chevron in Arabic RTL.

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

## Open-source candidates — evaluation only (21 December 2026)

Based on the supplied repository shortlist. The current frontend directly declares React 18.3.1, PDF.js, Motion, Tailwind and Workbox; the backend declares Django 5.2.20 and pypdf. None of the new candidates below appears as a direct dependency in either manifest. Check transitive dependencies, maintained release status, license/SPDX, security advisories, peer dependencies, browser support and measured cost before adopting; the shortlist's license/size claims are not independently verified.

### First pilot — Focus Workspace ink (high value)

- [ ] Baseline existing ink rendering, pointer capture, Apple Pencil pressure, palm rejection, eraser, zoom/rotation, scroll, undo/redo, saved annotations, offline reload and export. Prototype [perfect-freehand](https://github.com/steveruizok/perfect-freehand) as a rendering-only adapter, not a replacement of annotation storage or the reader. Compare stroke quality, latency, memory and bundle size on real iPad/iPhone and desktop. Retain the original renderer and existing annotation schema unless a migration is approved.
- [ ] Evaluate [@cantoo/pdf-lib](https://www.npmjs.com/package/@cantoo/pdf-lib) only if current authorized PDF export has a measured gap. Reuse pypdf/PDF.js or existing export infrastructure where sufficient. Client-side export cannot bypass download permissions, content-protection rules or watermark requirements.

### Second pilot — mobile UI and performance

- [ ] Review [Sonner](https://github.com/emilkowalski/sonner) against existing notification/toast patterns; prefer one accessible feedback system. Payment feedback must reflect authoritative server results, not optimistic success.
- [ ] Assess [Vaul](https://github.com/emilkowalski/vaul) only for specific problematic drawers after verifying maintenance and existing Motion-based behavior. Test scroll locks, nested drawers, focus restoration, RTL, reduced motion and iOS/PWA; do not replace all drawers.
- [ ] Benchmark [TanStack Virtual](https://github.com/TanStack/virtual) on one genuinely long question/material list; preserve keyboard navigation, accessibility, scroll restoration, answer state and pagination.
- [ ] Compare [Fuse.js](https://github.com/krisk/Fuse) and [FlexSearch](https://github.com/nextapps-de/flexsearch) with current search using representative Arabic/English course titles, medical terms and typo queries. Pick at most one based on observed quality, latency, index memory and bundle impact. Never send restricted catalog data to unentitled clients for indexing.

### Conditional candidates — after measured need

| Candidate | Decision / acceptance criteria |
| --- | --- |
| [cmdk](https://github.com/pacocoursey/cmdk) | Defer command palette until search/navigation improvements are validated. |
| [number-flow](https://github.com/barvian/number-flow) | Optional polish; existing Motion may suffice. Never obscure exact wallet amounts; respect reduced motion. |
| [idb](https://github.com/jakearchibald/idb) / [Dexie](https://github.com/dexie/Dexie.js) | Evaluate only after mapping existing IndexedDB/Workbox and offline data lifecycle; use at most one wrapper. Preserve migrations, account isolation, logout cleanup, authorized content, and conflict-safe synchronization. |
| [uPlot](https://github.com/leeoniya/uPlot) / [Recharts](https://github.com/recharts/recharts) | Defer pending a concrete reporting requirement; existing chart code may suffice. Select at most one, lazy-load if needed, and preserve accurate financial/report data. |
| [py-fsrs](https://github.com/open-spaced-repetition/py-fsrs) / [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) | Research/pilot with existing review history, no production scheduling switch. Evaluate per-student retention/workload and scheduling consistency; prefer one authoritative backend implementation, no client/server drift. Separate rollout and approval. |
| [Django Silk](https://github.com/jazzband/django-silk) / [Django Debug Toolbar](https://github.com/django-commons/django-debug-toolbar) | Development/isolated staging only, after checking built-in instrumentation; no exposed profiling UI or capture of production secrets. |
| [django-axes](https://github.com/django-commons/django-axes) | Defer until current OAuth/account rate limits are audited; avoid duplicating protections or locking out students behind shared campus NAT. |
| [django-health-check](https://github.com/codingjoe/django-health-check) | Compare with existing health/ready, container checks and staging validators; prefer closing measured gaps without introducing redundant endpoints. |

### Dependency gates

- Existing release Package 1 authorization/reliability remains first overall priority; first optional feature pilot is ink. No dependency installation or repository imports are authorized by adding this shortlist.
- Keep the modular monolith and current deployment model; no new Redis/Celery/WebSocket service for these pilots.
- Benchmark the current implementation first; prefer native/existing code when it already solves the problem. Pin approved additions via the existing lockfile workflow, review licenses and vulnerability scans, report before/after bundle and runtime costs, and remove unsuccessful experiments.
- Submit isolated PRs targeting `0.1.7`; do not merge or deploy without normal owner-approved staging gates.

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
