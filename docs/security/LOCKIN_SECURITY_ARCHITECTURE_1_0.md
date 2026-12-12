# Lock-in security architecture 1.0

Keep enforcement in the modular monolith. The client requests operations. Django owns identity, object access, entitlements, ledger mutations and AI budget decisions. An offline grant is limited to its subject, asset and validity window. The edge terminates the trusted proxy chain and must never authorize a business operation. A build record alone conveys no deployment authority.

| Boundary | Observed or delivered | Verification remaining |
|---|---|---|
| Browser and edge | CSP including frame-ancestors, HSTS, no-referrer and nosniff in edge config. New build policy before asset split | Check headers on successful, redirected and error responses and CDN variants |
| Identity | Production DEBUG false, explicit CSRF origins, secure HttpOnly CSRF cookie, HTTPS redirect default | Verify effective settings, reset, revocation, privileged MFA recovery and fresh authorization |
| API | DRF default identity, feature and subscription permissions | Validate view overrides, object filtering and administrative capabilities |
| AI | Intelligence views reference IsAuthenticated and HasOperationalCapability | Bound input, output, tool scopes, per-account tokens and spend. Test tenant isolation and prompt data handling |
| Data | Separate owner and runtime secret references in Compose | Confirm grants, encryption, isolation, restore and actual role usage |
| Delivery | Pinned actions in two workflows. Staging requests build evidence | Authenticate artifacts and independently enforce release policy |

## Standards crosswalk

These are review targets, not certifications. No individual ASVS requirement has completed end-to-end verification.

- [ASVS 5.0.0](https://owasp.org/www-project-application-security-verification-standard/) L2, selected L3 for staff and ledger operations. V5 and V14 cover file and data handling, V6–V8 identity/session/access, V13 configuration, V16 logging.
- [OWASP Top 10 2025](https://owasp.org/Top10/2025/) A02 configuration and A03 supply chain map to build checks and action pinning. [API 2023](https://owasp.org/API-Security/) API1, API3, API5 and API9 guide the route matrix. API4 and API6 guide quota and payment tests.
- [NIST SSDF 1.1](https://csrc.nist.gov/projects/ssdf) PO.4 release criteria, PS.2 release integrity and PW.8 testing. [SLSA 1.2](https://slsa.dev/spec/v1.2/) Build track evidence pending, no level asserted.
- [CIS Docker 1.9.1](https://www.cisecurity.org/benchmark/docker) and [Ubuntu 24.04 LTS 2.0.0](https://www.cisecurity.org/benchmark/ubuntu_linux) are runtime review baselines. Apply zero trust by verifying each service and user operation regardless of network location.

## Phase II

The new admission command is an operator check. It is not enforced by the staging host. Identity recovery, provider budget limits and live role checks remain pending.

## Phase III

The local validation runner scopes tests to an internal Docker network with a temporary database and disposable credentials. It keeps test and release identities separate. No change to production identity policy or MFA enrollment.

## Phase IV

The provider intent now checks a replay against its payment method, subscription, price, amount and currency metadata inside the transaction. Runtime assets use one response policy for reads and writes. Offline verification authenticates the byte sequence the parser consumes. These scoped changes preserve the existing database schema. Owner enrollment, administrative recovery, AI spend controls and production delivery remain unverified.
