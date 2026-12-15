# Lock-in Financial System 3.0 MVP preview

`config.settings.wallet3_mvp` runs the existing Lock-in site against a loopback PostgreSQL database reserved for synthetic data. The MVP enables the student wallet, manually reviewed top-ups, individual Lock-in codes, subscription checkout with wallet balance, transaction history, the financial console and the double-entry ledger.

Automatic Libyana intake, signed bank statement intake, bank refund settlement, voucher batches, wallet installment checkout, trial conversion, renewal and upgrade experiments inherit the pilot's disabled defaults. The existing subscription and legacy payment code and data stay in place. The preview uses a separate database, email stays in memory, and external payment and messaging credentials are disabled.

## Start a disposable preview

1. Create a new PostgreSQL database on loopback. Name it `lockin_mvp_` followed by a lowercase test identifier. Never restore student or production data into it.
2. Set `DJANGO_SETTINGS_MODULE=config.settings.wallet3_mvp`, `LOCKIN_MVP_DB`, and `LOCKIN_MVP_DATA_DIR` to the absolute directory for synthetic media. Generate separate `LOCKIN_MVP_SECRET` and `LOCKIN_MVP_CODE_KEY` values of at least 32 characters. The default PostgreSQL port is `55438`. Set `LOCKIN_MVP_DB_PORT`, `LOCKIN_MVP_DB_USER`, and `LOCKIN_MVP_DB_PASSWORD` for a different local setup.
3. Run `manage.py check`, `manage.py migrate`, and `manage.py seed_demo` on that database only. Replace the demo passwords with random passwords, disable unused accounts, and give two different financial operators the required permissions. Mark synthetic student emails verified and record acceptance of the preview policy. Use an LYD test price and synthetic top-up references. Apply the runtime grants with the migration owner and serve the preview with a separate non-owner database role.
4. Build the frontend with `VITE_WALLET_PILOT=true` and serve the built assets. Bind the static and Django servers to loopback. Use a password-protected same-origin proxy for `/api/` and the site assets. Start Cloudflare Tunnel against that proxy, set `LOCKIN_MVP_TUNNEL_HOST` to the exact `trycloudflare.com` hostname, and pass the actual host and sanitized HTTPS indication to Django. Give testers the temporary URL, the proxy login, and the synthetic application accounts separately.
5. Test the student route `/#/wallet` and the finance console at `/#/operations/admin/wallet-finance`. Review and approve one manual top-up using different operators, redeem one funded code, buy a test subscription, and reconcile the transaction history and the trial balance. Stop the tunnel to end remote access.

Production activation requires a separate decision. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
