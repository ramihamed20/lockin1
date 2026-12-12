# Production decision • HOLD

Scope is the security change series on 0.1.6. See the audit, test record and release gate in this directory. No production authorization requested or granted.

| Control | Status | Evidence boundary |
|---|---|---|
| Public-output policy function | Implemented and Verified | Ten synthetic cases only |
| Checkout settings and action pins | Implemented and Verified | Structural checks on two workflow definitions only |
| Docker enforcement and staging evidence | Implemented but Not Fully Verified | Requires clean CI, registry and runtime confirmation |
| API inventory | Implemented and Verified | Reproducible static list only |
| Existing identity, access, file, payment and container safeguards | Implemented but Not Fully Verified | Source observations only |
| Provider rules, SSH, firewall, CDN, registry privacy and effective database roles | Blocked by Infrastructure or Plan Limitations | No authenticated control-plane or host evidence |
| Staging deployment, restore, performance and device tests | Blocked by Infrastructure or Plan Limitations | No verified host, recovery target or device access |
| Production release | Requires Owner Approval | Separate approval after all gates |

Outstanding engineering work includes signed admission, common immutable release artifacts, automated scans, role tests, financial concurrency verification, MFA and recovery validation, monitoring, measured recovery and performance. No ASVS level or SLSA level claimed. No claim of clean dependency or repository history.

Owner actions are to provide scoped staging deployment and observability access, confirm recovery contacts, review provider plans, designate release reviewers and approve a protected restore target. Never submit raw credentials in chat. Confirm private registry permissions, GitHub rules and Cloudflare Access/WAF entitlements in their consoles.

Estimated new fixed subscription spend from this patch is USD 0 per month. Variable spend is unknown. Estimate monthly Actions minutes above allowance times runner rate plus incremental registry and backup GB-months times storage rates, restore transfer and selected plan upgrades. Billing data and retention volumes were unavailable. Follow SECURE_DEPLOYMENT_2_0.md for rollback.

## Phase II • superseding decision

HOLD. The eight original commits changed 24 files. Their local copies matched the GitHub blob IDs at 146b97da. The old green builds do not establish the current revision. GitHub reported an account payment or spending-limit block before the isolated runner started on 2abd0b76. No live application or infrastructure evidence was obtained.

| Control and location | Status | Evidence and risk | Owner action |
|---|---|---|---|
| Payment retry in backend/apps/payments/services.py | Implemented | Syntax checked. PostgreSQL interleaving remains untested | Restore Actions and require the concurrency job |
| API metadata and boundary fixtures in scripts/security | Implemented | Resolver and fixtures compiled only. No runtime role matrix | Restore Actions |
| Three existing workflows plus lockin-security.yml | Implemented and verified | Local SHA and credential persistence checks only across four available definitions. Other workflow coverage unknown | Verify repository rules and access |
| Staging image scan and signing in staging-images.yml | Configuration prepared but not applied | YAML parsed. No actual signatures or scan evidence | Review transparency disclosure and restore Actions |
| scripts/security/admission.py | Implemented and verified | Four mock tests only. No host integration, real cryptographic rejection or rollback evidence | Provide staging operator access |
| SSH, edge and backup templates in scripts/security/staging | Configuration prepared but not applied | Shell syntax and selected config values checked. No live validation | Provision isolated recovery target and backup identity |
| MFA, sessions, AI budgets, content isolation, wallet reconciliation and full authorization | Blocked | No end-to-end evidence. Additional implementation remains | Enable a disposable test environment and verify owner recovery before MFA enforcement |
| Production promotion, host hardening, CDN rules, history scan, restoration and device measurements | Blocked | No authenticated control-plane, history checkout, host or device measurements | Confirm access, retained digests, provider plans and recovery path |

No changes to main, production, owner MFA, real balances or database schema. A successful staging workflow alone cannot authorize promotion.

## Phase III

HOLD. The independent gate returned 1 in the partial workspace. See evidence/phase-iii-local.md and evidence/phase-iii-local.json. Implemented and verified locally only for policy fixtures, structural checks, inventory regeneration and a synthetic signature exercise. Configuration prepared for isolated builds and offline Cosign verification. Blocked for actual Docker, Django, browser, scanner, image, restore, performance and live staging evidence. Owner action is to provide a dedicated test host, independently approved base digests and a trusted signing authority. All outstanding Phase II application controls remain open. No billing action is required for this local path.

## Phase IV

HOLD. The independent gate at f28cebb6 recorded 7 passes, 2 failures and 27 blocked checks. Delivery policy and dedicated Linux isolation failed. The source check passed on a clean, non-shallow, blob-filtered checkout. No host admission, trusted bases, signed live images, timed restore, browser matrix or full method-by-role evidence. Staging deployment and running digests remain pending. No owner MFA enforcement or production action.
