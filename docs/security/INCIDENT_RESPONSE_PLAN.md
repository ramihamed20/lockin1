# Incident response

Proposed • no alert transport activated. The on-call operator opens a restricted incident record in UTC with incident ID, environment, severity and evidence owner. Preserve redacted logs and immutable deployment records before containment. Escalate suspected data disclosure, financial inconsistency or unauthorized release immediately to the owner. Keep tokens, request bodies, student identifiers and payment details out of notifications.

| Signal | Contain and investigate | Resume when |
|---|---|---|
| Abnormal login failures or unexpected staff action | Revoke affected sessions, suspend sensitive permission and verify recovery identity | Fresh MFA and audit review complete |
| Leaked credential | Scope access, issue replacement, update dependents, revoke previous value and check usage | Old credential rejected and new health checks pass |
| Database exposure | Isolate affected route, preserve access records and involve privacy lead | Access scope documented and grants reviewed |
| Unapproved release or signature failure | Stop promotion, quarantine digest and revoke publisher access | Known verified release restored and build trust re-established |
| Abnormal content volume or repeated 429s | Scope by pseudonymous account and route, constrain abusive account, check legitimate range bursts | Normal reader sessions pass |
| Ledger mismatch | Hold affected settlements, reconcile verified events and ledger, require dual review | Reconciled compensating entries approved |
| Host compromise | Isolate with recovery access, preserve evidence, rebuild from trusted media and rotate host-accessible secrets | Clean restore and independent review |
| Rising 5xx, disk pressure or outage | Pause rollouts and optional tasks, check capacity and last change | Readiness and representative requests stable |

Aggregate 401/403/429, authentication failures, administrative changes, content bytes, ledger reconciliation failures, deployment decisions, configuration drift, backup lag and host saturation. Establish baselines on staging before paging. Deduplicate by incident and send only ID, environment, severity, category and UTC timestamp to a restricted channel. Test a synthetic event before enabling. Record timeline, impact, evidence retention, owner and regression test for every incident.

## Phase II

On scan or signature failure suspend staging consumption, preserve the digest and run ID, investigate the publisher and require independent reverification before restart. A billing-blocked job provides no clearance.

## Phase III

Local validation writes structured outcomes under the operator account with a restrictive umask. On failed signature, digest, resource or scanner checks preserve the private report and suspend release. Never forward raw command output, environment dumps or temporary keys.

## Phase IV

Prepared but Not Applied. For a checkout dispute, reconcile payment, subscription and transition identifiers in restricted records before any adjustment. Preserve the deployment digest and result of offline verification for signing incidents. No alert destination, real account or escalation procedure was exercised.
