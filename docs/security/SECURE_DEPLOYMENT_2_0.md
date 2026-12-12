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
