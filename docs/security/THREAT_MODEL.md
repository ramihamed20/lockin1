# Lock-in threat model • 0.1.6

Students and staff use an untrusted browser, sometimes offline. Cloudflare and the origin edge form separate boundaries. Only the trusted proxy may assert client identity. Django must bind every object to an account, cohort, entitlement and operation before touching PostgreSQL or file storage. Treat payment callbacks and model output as untrusted input. CI crosses from source to registry, then a separate host process selects a release.

| Asset and scenario | Required invariant | Evidence still needed |
|---|---|---|
| Student records, shared tablet changes users | No data persists into a different account's view | Offline switch and revocation tests |
| Exam answers, expired grant | Authorize every delivery including byte ranges, defer scoring data | Expiry and exam state fixtures |
| Balance, repeated payment event | One business effect per verified event | Two independent database connections and ledger reconciliation |
| Staff access, stolen session | Fresh MFA and audited actor for high-impact operations | Recovery drill and revoked session test |
| AI, untrusted sheet instructions | No authority inherited from model output, per-account budget | Tool allowlist and cost traces |
| Images, unauthorized publisher | Verify signed source, workflow and digest before startup | Independent admission test |
| Backups, compromised host | Separate deletion authority and decryption keys | Timed isolated restore |

Prioritize financial integrity, privileged identity and release integrity. Authorized readers can capture content. Quotas must accommodate normal PDF navigation and accessibility tools.

## Phase II

Include the interval between image publication and scan completion, a compromised mutable tag and disclosure of private workflow metadata through public signing. Require independent expected digests and an explicit disclosure decision.

## Phase III

Treat the build worker, approved base lock and signing authority as separate trust boundaries. A test key or a public key distributed beside the bundle is not an admission trust anchor. A valid signature on a test manifest must never authorize staging.

## Phase IV

A retry belongs to one account and one set of checkout terms. A shared runtime cache can outlive the policy that created an entry. A push binding needs both an owner and device marker. An offline manifest must retain identity between signature verification and parsing. None of these checks authenticates a production signing authority or proves offline session revocation.
