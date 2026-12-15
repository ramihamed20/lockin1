# Free Google study assistance — controlled rollout

- Cloudflare Workers AI: existing written-question and written-exam grading.
- Lock-in Intelligence: private planning, progress, individual learning evidence,
  recommendations and periodic reports remain local.
- Google free-tier: optional general study guidance plus approved academic
  content features, subject to provider eligibility, model allowlists and flags.

The plan assistant first reads the current student's authorized local data.
Local replies explain the current plan, progress, exams, review and availability.
Only fixed public guidance topics and Arabic/English language labels are sent to
Google. No raw student question, task title, date, grade, history, private context
or prior reply enters the provider prompt. Account identity is used internally
for quota accounting only. Generic guidance is displayed separately from
personalized facts. No paid route, separate project or paid key is required.
If Google is disabled, unavailable, over quota or the student opts out, the local
assistant remains available under the existing plan entitlement and quota.

## Deployment gates

Keep the current secret-mounted Google API key. Confirm the project's free-tier
eligibility, verified model allowlist, permitted age/region, data-use terms and
privacy notice before enabling student calls:
https://ai.google.dev/gemini-api/terms

`GOOGLE_AI_ENABLED`, `GOOGLE_AI_STUDENT_APPROVED`, `google_ai_gateway`,
`google_ai_starmo`, and `GOOGLE_AI_FREE_MODELS` must be correctly configured
for optional external guidance. These gates do not prevent local plan answers.
A legacy private-context approval does not authorize sending private data.

## PDF approval (Admin 3.0)

Open AI Management and search for a published sheet or PDF. Enter a reason and
confirm processing rights for the exact checksum. Revoke approval at any time;
a changed file requires new approval. Export restrictions still apply.
Only current-page bounded text is sent, not whole PDF uploads. Confidential
files and scans without supported text must not be submitted.

## Verification

Test on staging before merging or deploying. Verify local personalization,
updated progress, opt-out, provider-off and quota fallback, public-only prompt
boundary, tenant isolation, confirmation/revision fences, PDF revocation, and
unchanged written grading. Check verified free models and provider quota rather
than assuming that API discovery implies free billing. The emergency Google
gateway switch stops external calls without disabling local plans.
