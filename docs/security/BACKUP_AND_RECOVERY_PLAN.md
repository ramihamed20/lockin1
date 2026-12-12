# Recovery exercise • pending

Objectives are at most 15 minutes of lost writes, service restored within 60 minutes and at least 30 days of recoverable history. No recovery measurements exist in this review.

1. Provision separate encrypted off-site storage with retention lock and versioned media. Give the uploader no delete authority. Keep restore credentials and key escrow separate from the host. Confirm deletion protection with a disposable fixture.
2. Use monitored continuous WAL archiving and scheduled physical base backups. Retain a usable base before the retention boundary and every dependent WAL segment. Include content versions and configuration separately. Alert before archive lag reaches the RPO. Check uploaded manifests and independent decryption.
3. In an isolated staging dataset create timed synthetic markers, record a recovery target and start the outage clock. Restore the base to a new empty volume on a compatible PostgreSQL instance with no outbound integrations. Replay WAL to the target. Never mount a live data directory.
4. Verify latest recovered marker, schema, constraints, role grants, media hashes, private file reads, ledger sums and synthetic login. Reject recovery if a future marker appears or any invariant fails.
5. Record UTC timestamps for simulated interruption, latest recovered write and successful application smoke test. Calculate loss and downtime separately. Include retrieval and key access time. Test recent and oldest retained points monthly and after storage or database changes. Keep a signed result and remediation owner.

A failed drill blocks promotion. Preserve existing backups and restore into a fresh target after correcting the cause.
