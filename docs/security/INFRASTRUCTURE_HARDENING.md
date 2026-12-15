# Infrastructure review and change sequence

Source observations only. Backend and edge use multi-stage builds and UID 10001. Production Compose includes read-only roots, dropped capabilities, no-new-privileges, temporary storage, memory ceilings and health checks for selected services. Database and application credentials have separate references. Validate the rendered service set, effective users, mounts, socket absence, seccomp, AppArmor, CPU and PID limits, log rotation and effective listeners on Staging. Limit sums are not reserved memory. The scanner alone has a 4 GiB ceiling, so do not assume space for overlapping deployments.

1. Record host owner, recovery console and a verified second key-based login. Review SSH policy, sudo membership, systemd timers, unattended updates, ownership and authentication logs. Require explicit approval and recovery access before production network changes.
2. Compare provider firewall, host listeners, Docker publishing and tunnel ingress with intended services. Verify private database access, runtime non-superuser grants, connection budget, backup role and volume encryption. Use RLS only after proving tenant context survives pooling safely.
3. Validate Cloudflare Access for preview, strict origin TLS where applicable, tunnel-only ingress where configured, overwritten forwarding headers and cache bypass for identity, files and APIs. Check cache behavior across accounts. Tune WAF and endpoint limits in observation mode before enforcement.
4. Review GitHub rulesets, reviews, required checks, force push and deletion restrictions, workflow ownership, collaborators, deploy keys, apps, registry visibility and pull token scopes. No provider state established. If required checks or edge controls are unavailable, require an independently reviewed release manifest and application-side enforcement.

Record configuration revisions before changes. Revert one layer at a time from the recovery console if probes fail. No server or provider configuration was modified here.

## Phase II • staging-only templates

Use scripts/security/staging/sshd.conf only after a recovery console and second session work. Confirm the target drop-in is absent and preserve existing login methods. On the isolated Ubuntu clone run

```sh
set -eu
dest=/etc/ssh/sshd_config.d/10-lockin-staging.conf
sudo test ! -e "$dest"
sudo install -m 0644 scripts/security/staging/sshd.conf "$dest"
sudo sshd -t
sudo sshd -T | grep -E 'maxauthtries|logingracetime|pubkeyauthentication|loglevel'
sudo systemctl reload ssh
```

Verify a new independent login. For rollback move only the new drop-in outside sshd_config.d and run sudo sshd -t followed by sudo systemctl reload ssh. No password or root login changes are authorized by this template.

Include edge-http.conf in the HTTP context and edge-private.conf in existing API and admin proxy locations. Use edge-login.conf in a dedicated login location only after trusted client addressing is validated. Test nginx -t in a disposable image before use. The limiter is observation-only. Restore the previous image to undo. At Cloudflare bypass caching for API and admin prefixes and authenticated requests, restrict preview by Access and confirm the tunnel is the only public path. Verify with an authorized synthetic request and inspect cache headers without logging cookies. Do not apply guessed ingress ranges. Review sudo ufw status verbose, sudo ss -lnt and docker compose ps against the actual network inventory first. No firewall or provider changes applied.

## Phase III

scripts/security/compose.test.yaml defines isolated PostgreSQL and test services with no published ports, bounded memory and CPUs, an internal network and temporary database storage. Local structural checks passed. No effective Docker or host configuration was verified. Approved digest injection applies to the disposable build only.

## Phase IV

Blocked. The supplemental PostgreSQL 19 server listened on loopback with password authentication and a disposable data directory. This Windows host does not satisfy the dedicated Linux worker requirement. The operator must validate the existing staging templates on a recovery-capable test host. No changes to SSH, firewall, CDN, Docker or production networking were applied.
