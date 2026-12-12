# Deployment decision and rollback

Before any change, capture the running commit, resolved per-service digests, configuration revision, migration graph and healthy probes under a host lock. Preserve the previous images. If there is no verified fallback or migrations break the older reader, stop. This revision requires no schema, volume, firewall or SSH changes. For a build failure revert the scoped commits on 0.1.6 and rebuild. For a runtime failure pause the staging timer, retain logs, restore the previously verified digest set and matching configuration under the same lock, check readiness and synthetic login and PDF read, then resume. Never reverse migrations automatically.

## Target state • pending

1. Protect source and workflow changes. Run secret, SAST, dependency, migration, authorization and financial tests without registry write privileges.
2. Build once in isolation. Move environment-specific public configuration to validated runtime data first, including offline verification key, preview features and legal settings. Keep private signing keys server-side. Today staging images must never be promoted.
3. Scan each final image and bind SBOM, provenance, results, commit and workflow run to its immutable digest. Publish privately with separate write and pull identities. Include the scanner image for production.
4. Require Cosign verification against the approved workflow identity, GitHub Actions OIDC issuer, repository, protected ref and independently selected commit and digest. Validate attestation subjects and predicate content. Reject missing evidence, expired exceptions or an unapproved signer. Review private repository metadata disclosure before enabling public transparency logging.
5. Lock staging, preflight storage and migrations, deploy by digest, check readiness and smoke tests and record actual running digests. Require explicit owner approval tied to this exact manifest before production. A changed digest invalidates approval.

Prefer serial replacement on the shared 4 GiB host until peak memory measurements justify overlapping stacks. Use expand/backfill/contract across releases. Remove obsolete columns only after the rollback horizon.

## Phase II • staging evidence only

The scan matrix uses the two build output digests and rejects HIGH and CRITICAL findings. Signing follows those scans. Publishing still precedes scanning. The existing host timer has not been modified and must not be treated as an admission controller. The build manifest describes evidence at build time only. Require independent successful security and scan jobs for the same commit. Do not grant approval based on a mutable tag.

Public Sigstore transparency records may reveal private repository identity and artifact metadata. Signing fails closed unless the owner approves disclosure via LOCKIN_STAGING_PUBLIC_SIGSTORE_APPROVED=true. If disclosure is unacceptable, keep the hold and provision a private signing service. No signing key is stored in source.

On a trusted staging operator checkout install independently verified Cosign and Trivy binaries and authenticate to private GHCR with read-only access. Obtain COMMIT, BACKEND and EDGE digests from the approved build independently of the manifest. Run the following from the staging Compose project using the same project and configuration flags as the host.

```sh
set -eu
backend_id=$(docker compose ps -q backend)
edge_id=$(docker compose ps -q edge)
python3 scripts/security/admission.py staging-images.json "$COMMIT" \
  --backend "$BACKEND" --edge "$EDGE" \
  --backend-container "$backend_id" --edge-container "$edge_id"
```

The script first verifies signatures and rescans the two images, then compares local immutable image IDs with running containers and checks selected host settings. A denial requires operator review. A pass establishes neither database health nor rollback compatibility. No automatic deployment is wired to this command. Retain a prior approved digest pair and exercise the same checks on an isolated rollback stack before enabling automation. This process cannot promote the environment-specific frontend.

## Phase III • independent operator path

Use a dedicated, disposable Linux staging worker with a clean, non-shallow checkout of 0.1.6. Never run this build on the shared application VPS. Limit the entire worker including Docker to one or two CPUs and a bounded memory allocation, with at least 12 GiB free disk and 2.6 GiB available RAM before each build. Individual Compose tests are also limited. Require a non-root operator, local Docker socket, Python 3.11+, PyYAML, OpenSSL with Ed25519, Git, Node 24, pnpm matching package.json, Chromium matching Playwright, Docker Compose v2, Gitleaks, Semgrep, Bandit, pip-audit, Syft, Trivy and Cosign v2 compatible with offline blob signatures. Use verified installations. Enable network access only to reviewed dependency registries, scanner databases and public rulesets. Do not provision production secrets.

An independent reviewer must record trusted linux/amd64 base digests in a protected JSON object outside the checkout. Keys are python:3.13.14-slim, node:24.16.0-bookworm-slim, nginx:1.27-alpine and postgres:18.4-alpine. Each value is sha256 followed by a colon and 64 lowercase hex characters. Verify platform, release source and digest before enrollment. The gate rewrites only a disposable build copy and rejects absent pins.

```sh
export LOCKIN_ISOLATED_TEST_HOST=yes
export LOCKIN_APPROVED_BASES=/etc/lockin-staging/approved-bases.json
./scripts/security/validate-all.sh
```

The printed directory under ~/lockin-security-results holds results.json and report.md, and, where generated, route metadata, SBOMs, a test manifest and test signature. Diagnostic commands run sequentially. Only structured outcomes and exit codes are retained to limit disclosure. Check storage before starting. No global Docker prune or volume deletion is used. Clean up only the named test project if interrupted. Docker build cache requires lifecycle management on the disposable worker.

The ephemeral Cosign key signs a test manifest binding two Docker archive hashes, immutable image IDs, SPDX hashes, repository and commit. Offline fixture mode omits public transparency logging. Only test archives are removed at completion. Test signatures cannot authorize staging. A manual release must instead be built under an approved separate signing authority, after independent review of every mandatory check. The staging bundle must use purpose staging, production false, the same fields and the two original tar archives and SPDX files. The key must be provisioned independently and never taken from the bundle. On the trusted operator machine check the approved commit and signatures before any import.

```sh
python3 scripts/security/bundle.py "$BUNDLE" /etc/lockin-staging/trusted-cosign.pub "$APPROVED_COMMIT"
```

This check alone grants no deployment permission. Keep the release on hold unless host admission is integrated with the authorized deployment process, rollback digests are retained and preflight succeeds. Do not load test images on the shared host or edit the production timer. No live deployment or rollback was attempted.

## Phase IV

Implemented and Verified for synthetic inputs only. Cosign v2.6.1 signs without transparency-log upload and verifies offline against a separate ephemeral key. The verifier now parses the exact signed bytes read from disk. The gate rejected a different key, missing signature, modified manifest, staging use of a test bundle, changed archive and changed SPDX file. Real image verification remains a separate mandatory check. Keep original archives under a host lock through import and verify loaded image identities before promotion.

## Private image signing • owner-controlled transition

The preceding keyless signing configuration is superseded for staging image signatures. Use a verified Cosign v2.6.5 (or reviewed newer compatible patched release). Create the encrypted key pair on a trusted operator device outside the checkout, with `cosign generate-key-pair`. Keep the private key and password offline; provision its public key independently to /etc/lockin-staging/trusted-cosign.pub (root-owned). Do not trust a key obtained from an image, release manifest or mutable source branch. No public Rekor upload or Fulcio certificate is used. This deliberately loses public log auditability, not signature or digest verification.

While the repository is public, CI must not receive the private key; the owner can sign the exact approved images locally using `python3 scripts/security/private_sign.py COMMIT --backend BACKEND_DIGEST --edge EDGE_DIGEST --private-key /path/to/cosign.key --trusted-key /path/to/cosign.pub`. Authenticate with a short-lived package-write credential locally. Verify the same commit's successful independent security, build and both scan jobs before signing. Keep the repository private again as soon as possible. Never sign an unapproved digest or publish secrets. Local signing does not retroactively turn a failed GitHub job green.

Only after restoring private visibility and restricting workflow edits to trusted maintainers, the owner may provision GitHub Actions secrets LOCKIN_STAGING_COSIGN_KEY (encrypted private key file contents) and LOCKIN_STAGING_COSIGN_PASSWORD plus the independently checked variable LOCKIN_STAGING_COSIGN_PUBLIC_KEY. Use a restricted approval environment if available and remove credentials when no longer needed. CI signing explicitly fails closed on public repository events or missing configuration. The key is dedicated to staging, not production.

For independent pre-deployment verification, use the exact approved image manifest and digest pair with the current admission script: `python3 scripts/security/admission.py staging-images.json COMMIT --backend BACKEND_DIGEST --edge EDGE_DIGEST --trusted-key /etc/lockin-staging/trusted-cosign.pub --verify-only`. For post-deployment runtime checks omit --verify-only and supply the two container IDs as before. The signed claims bind digest, commit, repository, branch, environment and image role. This script must run from a trusted checkout and does not itself deploy or change the host timer. Never promote staging images. Real signature tests remain pending key provisioning.

## Temporary unsigned staging preview exception

The owner may temporarily skip CI signing only for branch 0.1.6 in this repository. Set the repository Actions variable `LOCKIN_STAGING_SIGNING_ENABLED` to `false` to skip signing or `true` to require signing. While the variable is unset, the temporary exception applies to public repository events only; private repository events require signing by default. An unrecognized nonempty value requires signing. Explicitly set true to end the public exception, and remove the temporary public-default exception after the transition.

Build, backend runtime smoke, and both strict HIGH/CRITICAL vulnerability scans remain mandatory. The unsigned-preview reporting job runs only after successful build and scans, has no signing credentials or package-write permissions, and states that the resulting images are unsigned and not approved for secure admission or production. A green build is not a signature or deployment approval. The build manifest remains unverified and promotion_allowed=false. The independent admission verifier still requires a real signature and does not read this variable. No host deployment, production workflow, keys or secrets are changed. Any manual unsigned preview is an owner-accepted temporary exception outside secure admission; restore signing before relying on the secure deployment path.
