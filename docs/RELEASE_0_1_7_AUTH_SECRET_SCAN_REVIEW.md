# Release 0.1.7 authentication secret-scan review (PR #175)

Run 50705039135 reported a private-key finding at backend/apps/accounts/tests/test_auth_reliability_regressions.py, line 37, commit 28b32f7e57e4dab1028516d3204dd287ef263ebb. Review of that exact revision confirms the PEM-shaped fixture contains only a fake placeholder. The test exercises the Apple OAuth start redirect without signing or exchanging a token, and does not contain a real private key. The current fixture uses a non-key placeholder. Only the exact historical rule/path/line/commit tuple is reviewed.

The authentication translation catalogue was shortened to satisfy the existing PWA precache budget. Its public evidence digest has been recomputed from the actual source bytes. The scanner verifies this specific source and the existing AuthPage source against the corresponding manifest entry at the scanned commit; wrong digests, unrelated files/rules, noncanonical entries and all other unreviewed matches are rejected. No file-wide or rule-wide exception, budget increase or security-check bypass is introduced.

Full CI verification is required.
