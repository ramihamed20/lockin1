# Final public knowledge validation

Public feature names are stable, without release-number suffixes. Release numbers
remain in changelogs and engineering notes. Public documentation is not a feature
activation mechanism. The five held registry entries remain excluded.

## Scope and reference review (2026-12-06)

- 16 published-in-code feature guides and 20 learning articles, each in Arabic
  and English. Their actual deployment and account availability still require validation.
- Eleven distinct original reference URLs were reviewed: nine opened directly;
  the Roediger/Karpicke and Dunlosky publications were confirmed via publication
  search records. Dunlosky now uses PubMed PMID 26173288 rather than the DOI
  redirect. Reference verification is not a clinical content review.
- The 208 bilingual evaluation cases are reference fixtures, not model scores.

## Founder identity (2026-12-06)

- The owner supplied the personal LinkedIn profile URL: https://www.linkedin.com/in/rami-hamad-0672b93a0.
- Both founder pages link to it and associate it with the Person node, not the
  Organization node. The public text exports include the link only when the
  corresponding founder page is visible.
- No company page, LinkedIn verification badge, or independent identity
  verification is claimed. Tracking parameters have been removed.
- Eight additional evaluation fixtures cover identity, dates, professional
  profile and the distinction between future vision and current availability.

## Run on the release checkout (no hosted CI)

1. Run the existing frontend generated-content check:
   `cd frontend && node scripts/build-public-knowledge.mjs --check`
2. With the project's normal local dependencies and PostgreSQL test configuration,
   run `cd backend && python -m pytest apps/public_site/tests/test_public_site.py -q`.
3. Build the frontend using the usual project build command (no hosted workflow).
4. Serve the complete backend + edge preview. From the repo root run:
   `python docs/knowledge/smoke_public_knowledge.py https://YOUR-PREVIEW-HOST`.
   For Basic Auth, set LOCKIN_PREVIEW_USER and LOCKIN_PREVIEW_PASSWORD locally.
   The smoke check is read-only and sends no application session cookie. It is
   intended for a default-content integrated preview; editorial withdrawals
   should be recorded and reconciled against the expected content before release.
5. Verify root login, Home/Card motion and PWA on mobile and desktop, real
   navigation/RTL, and public pages without an application login.
6. Evaluate the 208 fixtures with retrieved official content. Record the model,
   retrieval method, source citation, answer correctness, and unsupported claims.

Do not report a deployment or model benchmark as passed based on code checks.
Do not use the smoke test to enable any feature or to deploy production.
