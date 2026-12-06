# Lock-in 0.1.6 local preview

The controller uses the isolated Windows preview under %LOCALAPPDATA%\Lockin016Tunnel. It fetches only the 0.1.6 branch of ramihamed20/lockin1 and builds from a clean detached worktree. The authoring checkout is independent of the running build.

| Command | Use |
|---|---|
| pwsh -File scripts/local-preview/sync.ps1 sync | Check GitHub and install a new release when the SHA changes |
| pwsh -File scripts/local-preview/sync.ps1 status | Show the current URL, SHA and services |
| pwsh -File scripts/local-preview/sync.ps1 reload | Restart the gateway, Django and workers after local preview configuration changes |
| pwsh -File scripts/local-preview/sync.ps1 manage check | Run a Django command against the active isolated preview |
| pwsh -File scripts/local-preview/sync.ps1 start-watch | Start the hidden two-minute sync loop |
| pwsh -File scripts/local-preview/sync.ps1 stop-watch | Stop automatic synchronization while keeping the current release online |

The current-user Windows task **Lock-in 0.1.6 Local Preview** starts the watcher at logon. The Quick Tunnel remains attached to the same loopback gateway during release changes. Cloudflare assigns another URL if the Quick Tunnel process has to be recreated. Read the current URL with the status command.

## Release lifecycle

1. Fetch the exact branch ref and build a detached checkout. The app's existing build metadata embeds its commit. The gateway exposes the branch, SHA and activation time at /__preview/ and /__preview/build.
2. Install the branch's frozen pnpm lockfile. Reuse the existing Python interpreter when its package versions match the branch pins, or provision a separate environment for changed dependencies.
3. Pause preview writes and stop the prior services briefly for a consistent PostgreSQL template copy. Apply migrations, Django checks and static collection against the candidate database and release. Retain the original database, media and release.
4. Serve the compiled frontend and proxy private API and dynamic public routes through one origin. Revalidate the app shell and service worker. Retain previous hashed assets while installed clients use the application's regular PWA update flow.
5. Require public readiness, SHA, public-content and worker-start checks before reopening writes. Resume the last successful release on a failed or interrupted promotion. During initial setup, the prior preview launcher is the fallback.

This setup uses the existing loopback PostgreSQL cluster, cloudflared, Node, pnpm, Python and preview-only configuration on this machine. Demo accounts, credentials and media stay in the local preview state directory. The application applies its ordinary session, CSRF, capability and entitlement rules. Local settings use filesystem storage and disable actual payment providers, external AI, Google OAuth, Telegram and Web Push. The branch's product availability registry controls features held for a later release.
