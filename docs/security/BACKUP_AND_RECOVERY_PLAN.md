# Recovery exercise • pending

Objectives are at most 15 minutes of lost writes, service restored within 60 minutes and at least 30 days of recoverable history. No recovery measurements exist in this review.

1. Provision separate encrypted off-site storage with retention lock and versioned media. Give the uploader no delete authority. Keep restore credentials and key escrow separate from the host. Confirm deletion protection with a disposable fixture.
2. Use monitored continuous WAL archiving and scheduled physical base backups. Retain a usable base before the retention boundary and every dependent WAL segment. Include content versions and configuration separately. Alert before archive lag reaches the RPO. Check uploaded manifests and independent decryption.
3. In an isolated staging dataset create timed synthetic markers, record a recovery target and start the outage clock. Restore the base to a new empty volume on a compatible PostgreSQL instance with no outbound integrations. Replay WAL to the target. Never mount a live data directory.
4. Verify latest recovered marker, schema, constraints, role grants, media hashes, private file reads, ledger sums and synthetic login. Reject recovery if a future marker appears or any invariant fails.
5. Record UTC timestamps for simulated interruption, latest recovered write and successful application smoke test. Calculate loss and downtime separately. Include retrieval and key access time. Test recent and oldest retained points monthly and after storage or database changes. Keep a signed result and remediation owner.

A failed drill blocks promotion. Preserve existing backups and restore into a fresh target after correcting the cause.

## Phase II • unapplied pgBackRest template

Use scripts/security/staging only on a disposable PostgreSQL 18 staging clone with the pgBackRest binary installed inside the database environment. Replace the bucket, endpoint, region and actual PGDATA placeholders. Provide a dedicated staging S3 role via workload identity, TLS, immutable object retention, separate key escrow and an independently protected recovery role. Confirm expiration privileges are restricted to eligible objects. Validate available space for WAL accumulation and monitor archive failures. Keep the original configuration and existing backups untouched.

Install pgbackrest.conf under /etc/pgbackrest and include archive.conf from the staging PostgreSQL configuration. Supply the cipher passphrase through the mounted secret for every pgBackRest invocation including PostgreSQL archive_command via a protected service environment. Do not enable archiving until that environment is available. Restart only the disposable database. As postgres with the secret loaded, run

```sh
pgbackrest --stanza=lockin-staging stanza-create
pgbackrest --stanza=lockin-staging check
pgbackrest --stanza=lockin-staging --type=full backup
pgbackrest --stanza=lockin-staging verify
pgbackrest --stanza=lockin-staging info
```

Install backup.sh as /usr/local/sbin/lockin-staging-backup, root-owned mode 0755. Create the root-owned /etc/lockin-staging-backup.enabled marker only after validation. Install backup.cron only where postgres can access the same database files and socket. The 35-day full retention policy needs enough storage for the prior full and all intervening WAL.

On a separate isolated restore host with read-only backup access and an empty destination, record the outage start and restore a UTC marker time.

```sh
set -eu
test -d /srv/lockin-recovery
test -z "$(ls -A /srv/lockin-recovery)"
date -u
pgbackrest --stanza=lockin-staging --pg1-path=/srv/lockin-recovery \
  --type=time --target="${TARGET_UTC:?}" --target-action=promote restore
```

Use a socket-only test instance with archive_mode off and outbound application integrations disabled. Stop the clock after the application checks above. To roll back configuration, disable the schedule, restore the prior PostgreSQL configuration and restart only the disposable instance. Preserve WAL, bucket retention and keys. No timed exercise has occurred.

## Phase III

The database used by the independent test runner is disposable and has no production backup access. A test suite pass does not count as an isolated restore. A separate timed drill remains required.

## Phase IV

Blocked. Local PostgreSQL fixtures contain synthetic records only. No off-site repository, WAL retention history or recovery host was available. Before release the operator must demonstrate a restore to an isolated target, record the last recovered write, elapsed time and oldest recoverable timestamp, and compare with 15 minutes, 60 minutes and 30 days respectively.
