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

> This document defines the release direction. Specific features and fixes will be added as they are approved.
