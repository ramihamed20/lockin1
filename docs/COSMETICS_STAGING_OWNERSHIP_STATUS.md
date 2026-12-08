# Staging ownership pilot

Base c57e12588c08ab98f28321bd64a589a06f3d2384. Previous extra collection image build succeeded (48046910962).

The isolated staging settings register the already tested cosmetics migrations
and API. The same existing staging_wallet_environment guard (PostgreSQL staging
database, isolated host, no external providers) gates requests. Production
settings are unchanged. No commerce, payments, prices or automatic grants.

Active superusers can list/create theme drafts at /api/v1/cosmetics/admin/theme-drafts,
publish with the existing versioned endpoint, and grant one published product
to a specified account via /api/v1/cosmetics/admin/grants. Grants use the
existing transaction and audit service. No seeded or real account data is
written by this change. New end-to-end API regression tests cover the flow.

Staging store exposes Published themes and My collection. The latter reads
actual account ownership and persists only a server-validated selected slot.
It does not apply premium CSS, modify settings, or persist private data locally.
An empty inventory is legitimate until an administrator grants a product.

Admin 3.0 UI, price/checkout design, account retention review, full rendering,
device conflict revision and browser checks remain outstanding. Deployment
and migration execution on VPS are not verified; CI must pass independently.
