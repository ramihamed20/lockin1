# Security baseline • e66249491dd9e3860b5211efad3da1797a64bd1c

Partial source review of private ramihamed20/lockin1. Inspected both application Dockerfiles, Compose production and staging settings, edge directives, production Django settings, DRF defaults, URL registrations, selected account, payment, entitlement, file and intelligence modules, worker fetch logic and CI and staging-images workflows. No complete clone, history scan, image inspection, provider console or live host evidence.

| Priority | Confirmed configuration evidence | Disposition |
|---|---|---|
| High | The two build workflows select external actions by movable version references, including in package-writing jobs | Pin reviewed workflow references and review updates |
| High | Separate builds use commit tags, with SBOM and provenance disabled in baseline. No signature admission demonstrated | Require authenticated digest evidence before promotion |
| Medium | Node, Nginx, Python and PostgreSQL bases selected by tag | Resolve platform digests through trusted registry and test refreshes |
| Informational | Staging embeds preview flags and a staging offline key | Keep artifacts isolated until runtime configuration is available |

These are control gaps, not demonstrated compromises. No critical or low issue established by this sample. Unknown coverage includes other workflows, historical CDN state, credentials, infrastructure, dependencies and runtime behavior. Do not infer absence of defects.

## Phase II

All 24 original blob identities matched. The public knowledge edit changed three evidence digests. It did not change API permissions or the validator. The old build pass did not test effective authorization. Current GitHub runner startup is blocked.

## Phase III

The independent run lacked a full Git checkout, Docker socket and scanner installations. See evidence/phase-iii-local.json. No repository history, dependency, image or live service clearance follows from this run.

## Phase IV

The branch moved from f1ce2ae7 to c11aac5a before this work. The independent delivery check fails on mutable action references in existing workflows, including device-preview.yml. Workflow edits were excluded. Keep the release on HOLD pending owner resolution and a clean run. No severity rating is inferred from a failed test.
