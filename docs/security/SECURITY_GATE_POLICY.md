# Release gate

Decision defaults to HOLD. This is proposed promotion policy. A staging build or a JSON flag alone cannot enforce it.

| Evidence | Current enforcement |
|---|---|
| Public build output | Node policy in edge and combined Docker builds, fixture tests in staging |
| Workflow integrity | Action references pinned in ci and staging-images. Local PyYAML unit tests, no branch rule verified |
| Authorization, finance, migrations | Existing CI includes backend and migration jobs. Require six-role negative tests and real PostgreSQL concurrency results for the exact revision |
| History and dependencies | Pending redacted Gitleaks history scan plus lock-aware pnpm and Python audits. Dependabot for reviewed updates |
| Static and infrastructure | Select Semgrep or CodeQL according to private repository entitlement. Use Trivy for image and configuration checks. Avoid duplicate Bandit or Checkov runs without demonstrated coverage gains |
| Release identity | Staging requests BuildKit SBOM and minimal provenance. Verify every digest independently. Require signatures and trusted build identity before admission |
| Operations | Require staging smoke, compatibility, performance, rollback and restore evidence |

Block on missing evidence, scanner errors, critical results or unacceptable high findings. Never upload raw scanner output containing sensitive values. Any exception needs owner, affected artifact, risk rationale, compensating control, test, UTC expiry and independent approval. Reject stale exceptions. No exceptions are granted here. Explicit owner release approval is separate.

## Phase II

The staging workflow now defines digest-specific Trivy scans and a separate OIDC signing job. The isolated PostgreSQL workflow is independent. Required check configuration, host admission and full-history secret scanning remain outstanding. Fail closed on missing evidence.

## Phase III • local validation

Run ./scripts/security/validate-all.sh from a dedicated checkout per SECURE_DEPLOYMENT_2_0.md. An unavailable mandatory automated check returns nonzero. A local automated pass does not clear the independent release hold. Read JSON status and each check, not just the shell exit code. The pnpm lockfile drives dependency auditing. npm audit is conditional on a real npm lockfile. Full application runs are isolated from the repository working tree. Development dependencies need to be preinstalled for the operator tools.

Do not treat the four mocked admission tests as real registry results. The independent OpenSSL fixture is a cryptographic unit test. Only the separate Cosign stage exercises offline signed image manifests. Complete authorization, independent passive HTTP review, device benchmarking, recovery and host admission remain manual release blockers. No active ZAP scan is wired into this gate.

## Phase IV

The gate now exercises an independent synthetic Cosign fixture and requires the wallet suite with config.settings.wallet2_test because default Django settings skip the wallet app. Windows subprocesses receive the OS directory and temporary path. Inventory comparison normalizes line endings. The Linux resource check, Docker tests and real bundle verification remain mandatory. On Windows a nonzero result is expected. Do not promote on selected test results.
