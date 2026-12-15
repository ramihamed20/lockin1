# Lock-in 0.1.6 — Full release handoff

Scope: a single public release, not a beta or a per-account PWA rollout. The human-facing version is 0.1.6. The deployable image identifier remains the immutable CI-published SHA/digest. This handoff does not approve deployment, merge into main, or change any live configuration.

## Candidate and merge
- Candidate before handoff: 241afbd14f64de7151af38b13d249e2b6395568d.
- Main synchronized by ancestry: db383c73e80d319cefc5b8c6ce01e49c892c8027. Its tree is identical to the merge-base tree (the four intervening commits have no net content difference). Preserve the integrated candidate tree plus the release wiring below.
- Store recovery, performance polish, and bilingual release notes are integrated.
- Recheck main before the eventual merge and test the exact resulting tree. Do not force-push.
- The earlier candidate has successful staging-image, SEO and isolated security workflows. They are not evidence that this new commit has passed, nor a substitute for the complete regression suite.

## Release configuration
- Production Store 1.0, Lock Coin rewards, paid themes, and curriculum discovery now have explicit Compose environment wiring, default OFF. The staging overlay retains default ON.
- An explicit boolean system-configuration database entry overrides the corresponding Django setting. Verify the effective values (not just the environment file) before activating.
- For the approved global rollout, enable the four Store/curriculum switches only after the release gates below pass. Keep no user allowlist for a feature intended for all eligible accounts, but preserve all entitlement/cohort checks.
- Review Study Plan V3's enabled flag and allowlist separately. Preserve the single-active-plan MVP and recommendation-only PlanPatch fences.
- Do not automatically activate live AI credentials, financial auto-credit, or other gated functionality. Lock-in Mode remains coming soon in the current feature registry. Motion 6 expressive variant is currently build-gated to staging; review release parity rather than silently changing motion behavior.
- No demo seeding against Production. Keep real financial and cosmetic balances separate.

## Required gate before merge and public cutover
- [ ] Run frontend lint, typecheck, complete unit tests, production build and bundle budget on the integrated candidate with the repository-required Node version.
- [ ] PostgreSQL 18.4: Django checks, migration consistency, regression and concurrent Store purchase/rewards tests. Reproduce and resolve or explicitly disposition the previously reported 7 entitlement failures and 1 offline Active Study failure. Do not treat old results as new passes.
- [ ] Validate production Compose and the staging overlay together; inspect migrations, including compatibility with the previously deployed image and rollback implications.
- [ ] Staging manual checks: login, access/payments, Study Plan, Intelligence, reading/annotations, offline reopening, PWA install/update, notifications, Store purchases and account isolation, theme persistence, curriculum visibility, Arabic/English release notes, admin/schedulers. Test on real iOS/Android devices. Ensure update prompt does not interrupt reading or unsaved work.
- [ ] Re-measure final entry JS, Workbox precache, cold startup and reader latency; the previous measurements did not include Store. Verify offline functionality and tablet startup.
- [ ] Review outstanding dependency/security findings and release-blocking failures. Record the owner's final decision.
- [ ] Obtain explicit owner approval to merge and deploy.

## Production execution after approval
Use the established procedure in docs/DEPLOYMENT.md and docs/DEPLOYMENT_CHECKLIST.md, not an ad hoc server build.
1. Merge to main, wait for successful CI publication, record immutable image tags/digests.
2. Back up PostgreSQL and verify restore readiness; keep the prior image tags/digests and configuration. Confirm schema compatibility with the old image.
3. Pull the exact images with scripts/production/pull-release.sh .env.production while the old release still serves. Stop on failed pulls.
4. Run the documented release and preflight services, then switch the application containers using compose.production.yaml. Preserve the existing data volumes and credentials.
5. Verify health, access control, payment safety, key student flows and PWA update delivery; explicitly activate approved feature flags for all eligible accounts. Monitor error rates and latency.
6. If the rollout fails, disable the affected feature flags and follow the documented rollback decision. Redeploy the previous immutable images only if schema compatibility has been verified. Never delete the database volume or reverse migrations blindly.

Status: prepared for integrated validation; not a Production GO. No live deployment performed.
