# Google-only study assistance — controlled rollout

Provider allocation:

- Cloudflare Workers AI: written-question / written-exam grading only. Do not copy
  its credentials into planning or reader services.
- Google free-tier gateway: approved public curriculum, reader chat, generation,
  decisions and embeddings, subject to the existing allowlist and compliance gates.
- Google private-plan transport: plan conversation and periodic analysis, **off
  by default**, independent billing-enabled project and separate consent/review.
- Deterministic Intelligence/planning: internal, no provider required.

## Why there are two Google routes

The current Google free-tier privacy contract prohibits transmitting personal,
confidential or sensitive information. Plan context includes individual progress,
availability, schedules, and learning evidence, even without account identifiers.
It is not public curriculum. Do not relabel private plan data as public curriculum
or reuse the free-tier key. Review current Google terms, permitted age/regions,
privacy notice, lawful processing, retention and billing before activation:
https://ai.google.dev/gemini-api/terms

No paid project is created and no billable request is made by this change alone.

## Deployment gates

The existing Google public-curriculum key remains mounted as
`GEMINI_API_KEY_FILE`. Independently verify the free-tier model list and project
eligibility; discovery only confirms model visibility/capability, not pricing.
`GOOGLE_AI_FREE_MODELS` is a comma-separated operator-approved list. Both
`GOOGLE_AI_ENABLED` and the `google_ai_gateway` flag must be enabled;
student calls also require `GOOGLE_AI_STUDENT_APPROVED=true` only after the
age, regional, provider and data-use review is complete. Reader chat also
requires `google_ai_starmo` and an approved PDF.

For private plan chat and analysis, do **not** enable the following until the
owner has expressly approved a billing-enabled Google project and student data
processing with that project. Set the exact supported structured-output model:

- `STUDY_PLAN_CONTEXT_AI_APPROVED=true`
- `STUDY_PLAN_GOOGLE_PAID_APPROVED=true`
- `STUDY_PLAN_GOOGLE_MODEL=<approved Gemini model ID>`
- `STUDY_PLAN_GOOGLE_API_KEY_FILE=/run/secrets/study_plan_google_api_key`

Mount the dedicated key read-only in backend and operations-scheduler using a
local Compose override. Do not store the key in Git or print it. The free-tier
key and Cloudflare keys must never be used as a fallback. The dedicated key
must differ from the free-tier key; this check cannot itself verify project
billing. The operator must confirm billing and data-processing eligibility.

Existing budget approval, cohort rollout, entitlement, per-student quota,
opt-out, site call limits and daily token ledger remain in force. Site token
and request counters are not a hard USD billing cap. Review model pricing and
set independent provider-side usage/billing controls before enabling this path.
Keep automatic analysis off during initial single-cohort validation.

## PDF approval (Admin 3.0)

Open AI Management, search the published sheet title or PDF filename, choose
the exact PDF, enter an audit reason and affirm processing rights before
approving. Do not approve confidential, export-restricted or unlicensed content.
Approval is keyed by SHA-256; replacing bytes requires new approval.
An explicit revocation takes precedence over the old environment allowlist.
Existing export restrictions remain enforced even for approved files.
Only the current physical page's bounded text is sent; no whole-file upload.
Scans without extracted/transcribed text remain unsupported.

## Verification / rollback

- Test with synthetic data and a consenting eligible pilot account.
- Verify the provider status, the model, quota accounting, follow-up questions,
  grounded responses, opt-out, and no cross-account access.
- Revoke PDF approval and verify the next request fails closed.
- Verify Cloudflare written grading is unchanged.
- Check public API health and image tag consistency.
- To stop external Google calls, turn off the Google gateway flags using the
  existing AI Management emergency switch, or remove deployment approval.
  The deterministic planner and local saved-plan explanation remain usable.

Do not merge or deploy until CI and the isolated staging checks pass. The paid
route is optional and blocked until separately approved; it is not a change
to the user's existing free-tier billing configuration.
