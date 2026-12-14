# Lock-in 0.1.6 — Gitleaks historical findings review

Review date: 2026-12-14. Candidate reviewed: `7ea554708fcb10dc57231e114327fc5e38a37ce4`. Source: [secret-scan run 49350766154](https://github.com/ramihamed20/lockin1/actions/runs/49350766154), job 151871101398. The scanner returned 37 generic-api-key findings, including repeated locations in different historical commits. This review inspected the original revisions and surrounding source context. No matched values are reproduced.

| Historical source | Findings | Review |
|---|---:|---|
| backend/apps/cosmetics/tests/test_store_v1_lock_coin.py | 2 | Test purchase request idempotency identifier |
| backend/apps/wallet2/test_libyana_autopay.py | 2 | One test idempotency identifier; one test-only privacy-key override on a PostgreSQL TransactionTestCase |
| backend/apps/payments/tests/test_lockin_codes.py | 4 | Test payment/review idempotency identifiers |
| backend/apps/intelligence/tests/test_google_ai_integration.py | 2 | Test feature identifiers passed to invoke_ai |
| backend/apps/intelligence/tests/test_p2_decision_engine_scenarios.py | 3 | Test assessment item identifiers |
| backend/apps/wallet2/test_accounting.py | 10 | Test transaction, claim, purchase, and renewal identifiers |
| backend/apps/entitlements/tests/test_questions_only_subscription.py | 3 | Test manual-payment idempotency identifiers |
| backend/config/settings/wallet2_test.py | 1 | Disabled wallet configuration; empty HMAC-key setting in the reported revision |
| frontend/content/public-knowledge.json | 6 | 64-character hexadecimal evidence digests, not authentication tokens |
| scripts/security/local_gate.py | 1 | Offline lease verification public key supplied to a local build |
| .github/workflows/seo-release-gate.yml | 2 | Offline lease verification public key supplied to isolated CI builds |
| backend/config/settings/staging.py | 1 | Disabled bank/gateway configuration; empty key maps and empty gateway privacy-key setting around the reported line |
| Total | 37 | Reviewed source context |

## Disposition

- 25 findings are test identifiers (idempotency, feature or item identifiers).
- 6 are evidence digests; 3 are public verification keys.
- 2 are empty/disabled settings. The remaining finding is a literal test-only privacy-key override. The surrounding test creates synthetic users and a generated test device key; it is not a live deployment setting.
- No live credential was identified by source inspection of these 37 alerts. This does not prove that the literal test key was never reused outside the repository: operational confirmation would be required to establish non-reuse. Do not attempt to authenticate with a flagged value.
- Historical Gitleaks still fails under the existing policy, which deliberately scans newly introduced commit history and disallows repository-controlled ignores. A later removal of a literal does not erase a historical finding. No scanner exception, force-push, history rewrite, credential rotation or production setting change was performed. Any future exception requires an independently reviewed, narrowly scoped disposition consistent with the security policy; do not suppress whole files or rules.

## Other release gates

The full frontend unit suite passed 1,076/1,076 on the reviewed candidate; initial JS 322.3 KiB remains above the 320 KiB budget. Ruff reported 454 violations before backend regression execution. The image-layer probe also failed due to an obsolete Django version expectation and missing public-site route generation inputs in its isolated context; the companion patch derives the expected version from the exact dependency pin and adds the two explicit JSON inputs. This patch needs a new CI run. Browser regressions and integrated release checks remain required. No production readiness or merge approval is implied by this report.
