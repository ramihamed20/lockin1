# Lock-in 0.1.6 — Gitleaks historical findings review

Review date: 2026-12-14. Candidate reviewed: `ba29bae2afc1ddd120f4ba282a18213d28cb7a3c` (updated from `7ea554708fcb10dc57231e114327fc5e38a37ce4`). Source: [secret-scan run 49371506714](https://github.com/ramihamed20/lockin1/actions/runs/49371506714) (and prior run 49350766154). The scanner returned 38 `generic-api-key` findings, including repeated locations in different historical commits. This review inspected the original revisions and surrounding source context. No matched values are reproduced.

| Historical source | Findings | Review |
|---|---:|---|
| backend/apps/cosmetics/tests/test_store_v1_lock_coin.py | 2 | Test purchase request idempotency identifier |
| backend/apps/wallet2/test_libyana_autopay.py | 3 | Two test idempotency identifiers (including re-indented line 794 in `2c68527c6ed8`); one test-only privacy-key override on a PostgreSQL TransactionTestCase |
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
| Total | 38 | Reviewed source context |

## Disposition

- 26 findings are test identifiers (idempotency, feature or item identifiers).
- 6 are evidence digests; 3 are public verification keys.
- 2 are empty/disabled settings. The remaining finding is a literal test-only privacy-key override. The surrounding test creates synthetic users and a generated test device key; it is not a live deployment setting.
- No live credential was identified by source inspection of these 38 alerts. This does not prove that the literal test key was never reused outside the repository: operational confirmation would be required to establish non-reuse. Do not attempt to authenticate with a flagged value.
- Narrowly scoped disposition in `.github/workflows/secret-scan.yml`: only these exact 38 reviewed historical `(RuleID, File, StartLine, Commit)` tuples are baselined without rewriting git history or force-pushing. The scanner continues to scan the full incremental commit range with default rules (no file, directory, or rule-level ignore) and fails closed on any new or unreviewed finding.

## Other release gates

The full frontend unit suite passed 1,076/1,076 on the reviewed candidate; initial JS 322.3 KiB remains above the 320 KiB budget. Ruff reported 454 violations before backend regression execution. The image-layer probe also failed due to an obsolete Django version expectation and missing public-site route generation inputs in its isolated context; the companion patch derives the expected version from the exact dependency pin and adds the two explicit JSON inputs. This patch needs a new CI run. Browser regressions and integrated release checks remain required. No production readiness or merge approval is implied by this report.


## 2026-12-19 — OAuth start fix (PR #172)

Run 50401653254 reported one `generic-api-key` finding at `frontend/content/public-knowledge.json:1905` in commit `c36bdade83331a55a0b234be18e21f026068dcf5`. The line is the SHA-256 evidence digest for `frontend/src/components/auth/AuthPage.jsx`; independently hashing the exact source revision produces the recorded value. It is not a credential.

The workflow verifies this particular evidence entry against the actual source blob of the scanned commit, including squash merges. It requires the exact rule, manifest, single-line canonical JSON entry, and recomputed digest; any mismatch or unreadable revision remains an unreviewed finding. No rule or file is globally ignored, and the existing historical baseline is unchanged. Local synthetic Git checks accepted the valid hash and rejected a wrong hash, incorrect line range, unrelated rule or file, and invalid commit. CI verification remains required.

## 2026-12-21 — Subscription availability (PR #174)

Run 50692536171 reported two generic-api-key matches. Review of the exact scanned revisions confirms that both are synthetic idempotency-key arguments passed to purchase_subscription in database regression tests, not authentication credentials or external API keys:

- backend/apps/wallet2/test_subscription_availability.py:492, commit ae26a436ab0270b9071c2ad3ab3f4b72181c3279.
- backend/apps/wallet2/test_platform_availability_matrix.py:376, commit f309cf79d4dd6c30d100bee1baef8fa64d85fcc9.

The current tests generate their request identifiers with uuid4().hex. Only the exact historical rule/path/line/commit tuples are reviewed; all other findings, including findings in new commits, still fail the scan. No credential, path-wide ignore, rule-wide ignore, or scan bypass has been introduced.
