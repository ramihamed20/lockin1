# Lock-in 2026.12 policy changelog

**Status** · Candidate for owner and legal approval. Publication date pending. Effective date pending.

## Changes

- Full paired Arabic and English candidate across Terms, Privacy, AI and Learning Data, Wallet and Payment, Refunds, Offline Storage, Account Deletion and Retention, Intellectual Property and Acceptable Use, and Contact and Complaints.
- Explicit learning data and provider disclosure, with a distinction between internal recommendation logic, separately approved external processing and model improvement. Documents current provider gates, offline behavior, wallet transaction and refund handling, and the limits of export and erasure.
- Preserves approved financial rules, older purchase protections, original student-work rights and complaint routes. Carries forward the existing 30-day processing aim and explains the response target and approval-gated completion.
- Reviews registration/acceptance and preserves the approved version/timestamp evidence. Candidate metadata and summary are ready for review. Configuration rejects accidental activation. Publication, notifications, renewal and separate optional AI consent require the approval and rollout work documented in the audit.
- Archived the exact 2026.10 PDF and web reading source. The candidate review entry and PDFs are outside the public build. Existing public policy references continue to serve 2026.10.

## Review and downloads

- [Arabic PDF](../frontend/src/lib/policies/Lockin_User_Policies_2026_12_ar.pdf)
- [English PDF](../frontend/src/lib/policies/Lockin_User_Policies_2026_12_en.pdf)
- [Paired policy source](../frontend/src/lib/policyCandidate202612.js)
- [Clause audit](LOCKIN_POLICY_2026_12_AUDIT.md)
- [Processing and retention matrix](LOCKIN_DATA_PROCESSING_AND_RETENTION_MATRIX.md)
- [Owner and legal approval checklist](LOCKIN_POLICY_2026_12_OWNER_APPROVAL.md)

For browser review, run `pnpm exec vite --host 127.0.0.1 --port 5087 --strictPort` from `frontend`. Open `http://127.0.0.1:5087/policy-review.html?lang=ar` or `?lang=en`. Run `node scripts/check-policy-candidate.mjs` with Chromium and WebKit installed. Add `--write-pdfs` to regenerate both tagged PDFs from the same review page.

## Verification evidence

- Chromium and WebKit rendered both languages at widths 360, 820 and 1440 pixels. The checks asserted locale/direction, all nine headings, navigation, language switching, no acceptance form, no horizontal overflow and PDF downloads. Printed PDFs were rendered through Poppler and inspected. Both are tagged and have the correct document language. The archived PDF matches the production-source PDF byte for byte.
- The existing Chromium acceptance test passed. Six frontend offline lease and motion unit checks passed. Targeted ESLint and both TypeScript checks passed. Django normal system checks and migration drift passed. The explicit 2026.12 configuration check stopped with the expected error.
- The offline behavior, session isolation, automatic downloads and Smart PDF Preloading suites passed all 68 tests. The candidate acceptance regression passed with historical evidence, idempotency, bundled AI rejection and access to privacy routes checked together.
- The wallet browser suite passed three synthetic cases each in Chromium and WebKit. The production Vite build contained the original 2026.10 PDF and excluded the candidate entry, PDFs and summary.
- The broad PostgreSQL 18.4 run passed 162 tests, with one failure in the exhaustive privacy registry. Running the assertion directly from the origin revision reproduced the same 11 unclassified models. The SQLite diagnostic also hit unsupported JSON collection lookups that passed on PostgreSQL.
- A focused rerun on PostgreSQL 18.4 and Django 5.2.20 passed all 90 selected tests, including the final acceptance regression. The independently reproduced registry check was excluded only from that confirmation run.
- The separate PostgreSQL 18.4 wallet settings run passed all 45 gateway, Libyana settlement, checkout and student wallet API tests.
- The candidate's production provider arrangements, live payment operations, authority/capacity review and backup restore procedures still require approval evidence. Tests used synthetic data and no real provider, payment, erasure request or student account.
