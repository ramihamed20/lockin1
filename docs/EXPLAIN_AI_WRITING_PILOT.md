# Explain Writing — optional AI feedback pilot (not a grading system)

The feature integrates into the existing **Explain** written-answer workflow, not the Starmo/Starsea companion. It is OFF by default and each sheet requires an explicit administrator opt-in (`StudyToolSettings.ai_evaluation_enabled=True`). Explain remains hidden in the normal product until both the provider and the sheet are enabled. No AI credentials, entitlement grants, or production rollout are included.

## Workflow

A student with access to the published document chooses an approved Explain question, writes and saves an answer, then voluntarily clicks “AI feedback” (after a provider disclosure). The AI classifies each approved rubric item as supported, missing, contradicted or uncertain and gives short guidance. It never awards XP, changes MCQ scoring, review mastery, reference answers, or self-ratings.

Only the **saved immutable attempt snapshot** is sent: question, student answer (max 3,500 characters), teacher-approved reference answer (up to 2,000 characters), approved essential points (up to 12), limited alternatives, and page range. Never send a complete PDF, student's identity, account history or unrelated material. Provider replies are untrusted and validated before display. AI results are private to the attempt owner, one result per attempt. Repeat calls do not re-run inference. Failures remain counted conservatively to prevent duplicate billing.

## Configuration (Staging only)

Set server-side environment variables (no browser keys) **and explicitly enable AI on the pilot sheet** using the `StudyToolSettings.ai_evaluation_enabled` switch (default False):

- `KNOWLEDGE_AI_ENABLED=true`
- `KNOWLEDGE_AI_ACCOUNT_ID=<Cloudflare account ID>`
- `KNOWLEDGE_AI_API_TOKEN=<Workers AI token>`
- `KNOWLEDGE_AI_MODEL=@cf/google/gemma-4-26b-a4b-it` (default)
- `KNOWLEDGE_AI_USER_DAILY_LIMIT=50`
- `KNOWLEDGE_AI_USER_WEEKLY_LIMIT=200` (rolling 7 days)
- `KNOWLEDGE_AI_SITE_DAILY_LIMIT=300`

Global and per-student quotas reserve **one provider request per saved attempt**. Quotas are independent of Cloudflare's **10,000 free Neurons/day** and are not a promise of unrestricted availability. Start with conservative caps, verify usage in Cloudflare dashboard and lower the site limit if answers are long. No paid overages should be enabled for the pilot.

Cloudflare Workers AI is a third-party service: explain to the student that pressing the button sends the written answer and prepared educational reference to Cloudflare for processing. Review current Cloudflare privacy/data-handling terms and the platform's consent and deletion policy **before** activating for real students. A feature flag alone does not signify approval of policy or AI quality.

## Important limitations and rollout

Existing published Explain questions need reviewed essential points; zero-point questions are not eligible. Explain is currently marked Coming Soon outside fixture tests, and becomes visible only when AI is actively configured. Do not deploy to production without teacher-labelled Arabic/English test cases, anti-hallucination checks, PostgreSQL concurrency tests, translation review, and a successful frontend device run.

The evaluation and quota state are stored in PostgreSQL and associated with private attempts; deleting the attempt cascades its AI result. The quota counter is kept as aggregate usage without student data. A provider error returns unavailable; the reference/self-review remains usable. The pilot does not support multi-turn chat, live document upload, auto grading, page screenshots, or staff moderation of private student answers.
